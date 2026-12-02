/**
 * Imports the user's Navidrome play history into local listening history, so plays
 * from other clients and devices count in My Listening.
 *
 * Reads Navidrome's native `GET /api/scrobble` (0.64.0+, see SERVERS.md) oldest-first
 * from a persisted cursor and merges each row as a `CompletedScrobble` with id
 * `nd:<row id>`, so a re-import is a no-op. Read-only: plays are still submitted only
 * by `scrobbleService`, which means each of this install's own plays comes back here
 * too and is skipped against the local copy.
 */
import { getSongsByIds } from '../db/repository/songs';
import { authStore } from '../store/authStore';
import { completedScrobbleStore, type CompletedScrobble } from '../store/completedScrobbleStore';
import { getSongEnvelope } from '../store/musicCacheStore';
import {
  navidromeHistoryStore,
  type NavidromeHistoryCursor,
  type NavidromeHistoryStatus,
} from '../store/navidromeHistoryStore';
import { offlineModeStore } from '../store/offlineModeStore';
import { getDb } from '../store/persistence/db';
import {
  existingScrobbleIds,
  localPlaysBetween,
  mergeScrobbles,
} from '../store/persistence/scrobbleTable';
import { serverInfoStore } from '../store/serverInfoStore';
import { errMessage } from '../utils/errorMessage';
import { runPool } from '../utils/promisePool';
import { withTimeout } from '../utils/withTimeout';
import { shouldHoldScrobbles } from './navidromeReid/reidMarker';
import { getSongResult, normalizeServerUrl, type Child } from './subsonicService';

export const IMPORTED_ID_PREFIX = 'nd:';
export const PAGE_SIZE = 500;
const REQUEST_TIMEOUT_MS = 30_000;
const SONG_FETCH_CONCURRENCY = 4;

/** One row of `GET /api/scrobble`. `submissionTime` is Unix seconds. */
export interface ServerScrobble {
  id: number;
  mediaFileId: string;
  submissionTime: number;
}

interface Account {
  /** `server|username` — what the cursor belongs to. */
  key: string;
  base: string;
  username: string;
  password: string;
}

/** Native-API JWT, memory only: it is minted from the password authStore already holds. */
let session: { accountKey: string; token: string } | null = null;
let running: Promise<void> | null = null;

/* ------------------------------------------------------------------ */
/*  Cursor + dedupe (pure)                                             */
/* ------------------------------------------------------------------ */

/** Has an earlier page already handled this row? */
export function isProcessed(cursor: NavidromeHistoryCursor | null, row: ServerScrobble): boolean {
  if (!cursor) return false;
  return row.submissionTime < cursor.time
    || (row.submissionTime === cursor.time && cursor.ids.includes(row.id));
}

/** The cursor after handling `rows` (ascending by `submissionTime`). */
export function advanceCursor(
  cursor: NavidromeHistoryCursor | null,
  rows: readonly ServerScrobble[],
): NavidromeHistoryCursor | null {
  if (rows.length === 0) return cursor;
  const time = rows[rows.length - 1].submissionTime;
  const ids = rows.filter((r) => r.submissionTime === time).map((r) => r.id);
  if (cursor?.time === time) ids.push(...cursor.ids.filter((id) => !ids.includes(id)));
  return { time, ids };
}

const playKey = (songId: string, seconds: number): string => `${songId}|${seconds}`;

/* ------------------------------------------------------------------ */
/*  HTTP                                                               */
/* ------------------------------------------------------------------ */

async function timedFetch(url: string, init: RequestInit): Promise<Response> {
  const res = await withTimeout((signal) => fetch(url, { ...init, signal }), REQUEST_TIMEOUT_MS);
  if (res === 'timeout') throw new Error(`timed out: ${url}`);
  return res;
}

async function login(account: Account): Promise<string> {
  const res = await timedFetch(`${account.base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: account.username, password: account.password }),
  });
  if (!res.ok) throw new Error(`login: HTTP ${res.status}`);
  const body = (await res.json()) as { token?: unknown };
  if (typeof body.token !== 'string') throw new Error('login: no token');
  return body.token;
}

/** One page, oldest first. `'unsupported'` when the server has no such endpoint. */
async function fetchPage(
  account: Account,
  from: number | null,
  start: number,
): Promise<ServerScrobble[] | 'unsupported'> {
  const url = `${account.base}/api/scrobble?_sort=submission_time&_order=ASC`
    + `&_start=${start}&_end=${start + PAGE_SIZE}${from === null ? '' : `&from=${from}`}`;
  for (let attempt = 0; ; attempt++) {
    if (session?.accountKey !== account.key) {
      session = { accountKey: account.key, token: await login(account) };
    }
    const res = await timedFetch(url, { headers: { 'x-nd-authorization': `Bearer ${session.token}` } });
    // An expired token: log in again, once.
    if (res.status === 401 && attempt === 0) {
      session = null;
      continue;
    }
    if (res.status === 404) return 'unsupported';
    if (!res.ok) throw new Error(`scrobble page: HTTP ${res.status}`);
    const refreshed = res.headers.get('x-nd-authorization');
    if (refreshed) session = { accountKey: account.key, token: refreshed };
    const rows: unknown = await res.json();
    if (!Array.isArray(rows)) throw new Error('scrobble page: not an array');
    return rows as ServerScrobble[];
  }
}

/* ------------------------------------------------------------------ */
/*  Import                                                             */
/* ------------------------------------------------------------------ */

/** Songs by id: the library, then downloads, then `getSong`. Ids the server says are
 *  gone are absent from the map; any other failure throws. */
async function resolveSongs(ids: readonly string[]): Promise<Map<string, Child>> {
  const songs = new Map<string, Child>();
  const db = getDb();
  if (db) for (const song of await getSongsByIds(db, [...ids])) songs.set(song.id, song);
  const remote: string[] = [];
  for (const id of ids) {
    if (songs.has(id)) continue;
    const cached = getSongEnvelope(id);
    if (cached) songs.set(id, cached);
    else remote.push(id);
  }
  const { rejected } = await runPool(
    remote,
    async (id) => {
      const result = await getSongResult(id);
      if (result.status === 'failed') throw new Error(`getSong ${id} failed`);
      if (result.status === 'ok') songs.set(id, result.song);
    },
    { concurrency: SONG_FETCH_CONCURRENCY },
  );
  if (rejected.length > 0) throw rejected[0].error;
  return songs;
}

/** Merge new server rows; returns how many were added and how many were skipped as
 *  this install's own plays or songs that no longer exist. Already-imported rows are
 *  neither. */
export async function importRows(
  rows: readonly ServerScrobble[],
): Promise<{ added: number; skipped: number }> {
  const existing = await existingScrobbleIds(rows.map((r) => IMPORTED_ID_PREFIX + r.id));
  const fresh = rows.filter((r) => !existing.has(IMPORTED_ID_PREFIX + r.id));
  if (fresh.length === 0) return { added: 0, skipped: 0 };

  const times = fresh.map((r) => r.submissionTime);
  const ownPlays = await localPlaysBetween(Math.min(...times) * 1000, Math.max(...times) * 1000 + 999);
  // Plays persisted a moment ago may still be in flight to SQL; the store has them already.
  for (const s of completedScrobbleStore.getState().recentScrobbles) {
    if (!s.id.startsWith(IMPORTED_ID_PREFIX)) ownPlays.push({ song_id: s.song.id, time: s.time });
  }
  const local = new Set(ownPlays.map((p) => playKey(p.song_id, Math.floor(p.time / 1000))));

  let skipped = 0;
  const wanted = fresh.filter((r) => {
    const own = local.has(playKey(r.mediaFileId, r.submissionTime));
    if (own) skipped++;
    return !own;
  });
  const songs = await resolveSongs([...new Set(wanted.map((r) => r.mediaFileId))]);
  const scrobbles: CompletedScrobble[] = [];
  for (const r of wanted) {
    const song = songs.get(r.mediaFileId);
    if (song?.title) scrobbles.push({ id: IMPORTED_ID_PREFIX + r.id, song, time: r.submissionTime * 1000 });
    else skipped++;
  }
  if (scrobbles.length === 0) return { added: 0, skipped };
  const { added } = await mergeScrobbles(scrobbles);
  // Every row was checked absent above, so a short count is a failed write; the cursor
  // must not move past it.
  if (added !== scrobbles.length) throw new Error(`merge wrote ${added} of ${scrobbles.length}`);
  return { added, skipped };
}

/* ------------------------------------------------------------------ */
/*  Run                                                                */
/* ------------------------------------------------------------------ */

const kvHydrated = (): Promise<void> =>
  new Promise<void>((resolve) => {
    if (navidromeHistoryStore.persist.hasHydrated()) {
      resolve();
      return;
    }
    const unsubscribe = navidromeHistoryStore.persist.onFinishHydration(() => {
      unsubscribe();
      resolve();
    });
  });

function currentAccount(): Account | null {
  const { isLoggedIn, serverUrl, primaryServerUrl, username, password } = authStore.getState();
  if (!isLoggedIn || !serverUrl || !username || !password) return null;
  return {
    // Primary slot: a failover address is the same server.
    key: `${normalizeServerUrl(primaryServerUrl ?? serverUrl)}|${username}`,
    base: normalizeServerUrl(serverUrl),
    username,
    password,
  };
}

async function runSync(): Promise<void> {
  await kvHydrated();
  if (!navidromeHistoryStore.getState().enabled) return;
  if (offlineModeStore.getState().offlineMode) return;
  if (serverInfoStore.getState().serverType?.toLowerCase() !== 'navidrome') return;
  // During a pending Navidrome re-key the local song ids are not the server's, so the
  // own-play check would miss and double count.
  if (shouldHoldScrobbles()) return;
  const account = currentAccount();
  if (!account) return;

  const store = navidromeHistoryStore.getState;
  store().bindAccount(account.key);
  // A logout or account switch mid-run must not write into the next account's state.
  const stillCurrent = () => currentAccount()?.key === account.key && store().accountKey === account.key;
  const startCursor = store().cursor;
  let cursor = startCursor;
  let anyAdded = false;
  let status: NavidromeHistoryStatus = 'ok';
  try {
    for (let start = 0; ; start += PAGE_SIZE) {
      const page = await fetchPage(account, startCursor?.time ?? null, start);
      if (page === 'unsupported') {
        status = 'unsupported';
        break;
      }
      if (!stillCurrent()) return;
      const { added, skipped } = await importRows(page.filter((r) => !isProcessed(startCursor, r)));
      if (!stillCurrent()) return;
      anyAdded ||= added > 0;
      cursor = advanceCursor(cursor, page);
      if (cursor) store().recordPage(cursor, added, skipped);
      if (page.length < PAGE_SIZE) break;
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[navidromeHistory] sync failed:', errMessage(e));
    status = 'error';
  } finally {
    if (anyAdded) await completedScrobbleStore.getState().refreshFromDb();
  }
  if (stillCurrent()) store().finishRun(status);
}

/** Pull new server plays into local history. Single-flight; never rejects. */
export function syncNavidromeHistory(): Promise<void> {
  running ??= runSync()
    .catch((e) => {
      // eslint-disable-next-line no-console
      console.warn('[navidromeHistory] sync aborted:', errMessage(e));
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** Test-only: forget the module state. */
export function __resetForTests(): void {
  session = null;
  running = null;
}
