jest.mock('../subsonicService');
jest.mock('../navidromeReid/reidMarker', () => ({
  ...jest.requireActual('../navidromeReid/reidMarker'),
  shouldHoldScrobbles: () => false,
  shouldBlockLibraryWrites: () => false,
}));
jest.mock('../../store/persistence/kvStorage', () => require('../../store/persistence/__mocks__/kvStorage'));

import type { Child } from 'subsonic-api';

import { upsertSongs } from '../../db/repository/songs';
import { authStore } from '../../store/authStore';
import { completedScrobbleStore } from '../../store/completedScrobbleStore';
import { navidromeHistoryStore } from '../../store/navidromeHistoryStore';
import { offlineModeStore } from '../../store/offlineModeStore';
import { getDb } from '../../store/persistence/db';
import { insertScrobble } from '../../store/persistence/scrobbleTable';
import { serverInfoStore } from '../../store/serverInfoStore';
import {
  __resetForTests,
  advanceCursor,
  isProcessed,
  PAGE_SIZE,
  syncNavidromeHistory,
  type ServerScrobble,
} from '../navidromeHistoryService';
import { getSongResult } from '../subsonicService';

const mockGetSongResult = getSongResult as jest.Mock;

const BASE = 'https://nd.test';
const T0 = 1_779_694_512;

const song = (id: string): Child => ({ id, title: `Song ${id}`, artist: 'Artist', album: 'Album', isDir: false });

/* ------------------------------------------------------------------ */
/*  A fake Navidrome: /auth/login + /api/scrobble                      */
/* ------------------------------------------------------------------ */

let serverRows: ServerScrobble[] = [];
let validTokens = new Set(['t1']);
let loginToken = 't1';
let scrobbleStatus = 200;
let refreshedToken: string | null = null;
const fetchMock = jest.fn();

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
  };
}

function handle(url: string, init: RequestInit = {}) {
  const u = new URL(url);
  if (u.pathname === '/auth/login') {
    validTokens.add(loginToken);
    return response(200, { token: loginToken });
  }
  if (u.pathname === '/api/scrobble') {
    const auth = (init.headers as Record<string, string>)['x-nd-authorization'];
    if (!validTokens.has(auth.replace('Bearer ', ''))) return response(401, {});
    if (scrobbleStatus !== 200) return response(scrobbleStatus, {});
    const from = Number(u.searchParams.get('from') ?? 0);
    const start = Number(u.searchParams.get('_start'));
    const end = Number(u.searchParams.get('_end'));
    const rows = serverRows
      .filter((r) => r.submissionTime >= from)
      .sort((a, b) => a.submissionTime - b.submissionTime)
      .slice(start, end);
    return response(200, rows, refreshedToken ? { 'x-nd-authorization': refreshedToken } : {});
  }
  return response(404, {});
}

const scrobbleCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/scrobble')).map(([url]) => new URL(url));

const importedIds = (): string[] =>
  getDb()!
    .getAllSync<{ id: string }>("SELECT id FROM scrobble_events WHERE id LIKE 'nd:%' ORDER BY id")
    .map((r) => r.id);

const row = (id: number, mediaFileId: string, submissionTime: number): ServerScrobble => ({
  id,
  mediaFileId,
  submissionTime,
});

beforeAll(() => {
  global.fetch = ((url: string, init?: RequestInit) => {
    fetchMock(url, init);
    return Promise.resolve(handle(url, init));
  }) as unknown as typeof fetch;
});

beforeEach(async () => {
  __resetForTests();
  fetchMock.mockClear();
  mockGetSongResult.mockReset().mockResolvedValue({ status: 'not-found' });
  serverRows = [];
  validTokens = new Set(['t1']);
  loginToken = 't1';
  scrobbleStatus = 200;
  refreshedToken = null;
  const db = getDb()!;
  db.runSync('DELETE FROM scrobble_events');
  db.runSync('DELETE FROM songs');
  await upsertSongs(db, [song('a'), song('b')]);
  authStore.setState({
    isLoggedIn: true,
    serverUrl: BASE,
    primaryServerUrl: BASE,
    username: 'me',
    password: 'pw',
  });
  serverInfoStore.setState({ serverType: 'navidrome' });
  offlineModeStore.setState({ offlineMode: false });
  completedScrobbleStore.setState({ recentScrobbles: [] });
  navidromeHistoryStore.setState(navidromeHistoryStore.getInitialState(), true);
});

/* ------------------------------------------------------------------ */
/*  Cursor                                                             */
/* ------------------------------------------------------------------ */

describe('cursor', () => {
  it('treats rows before the cursor, and seen rows at it, as processed', () => {
    const cursor = { time: T0, ids: [7] };
    expect(isProcessed(null, row(1, 'a', T0))).toBe(false);
    expect(isProcessed(cursor, row(1, 'a', T0 - 1))).toBe(true);
    expect(isProcessed(cursor, row(7, 'a', T0))).toBe(true);
    expect(isProcessed(cursor, row(8, 'a', T0))).toBe(false);
    expect(isProcessed(cursor, row(2, 'a', T0 + 1))).toBe(false);
  });

  it('keeps the ids at the last second, merging with a cursor already at it', () => {
    expect(advanceCursor(null, [])).toBeNull();
    expect(advanceCursor(null, [row(1, 'a', T0), row(2, 'a', T0 + 5), row(3, 'b', T0 + 5)])).toEqual({
      time: T0 + 5,
      ids: [2, 3],
    });
    expect(advanceCursor({ time: T0, ids: [1] }, [row(4, 'a', T0)])).toEqual({ time: T0, ids: [4, 1] });
    expect(advanceCursor({ time: T0, ids: [1] }, [row(4, 'a', T0 + 1)])).toEqual({ time: T0 + 1, ids: [4] });
  });
});

/* ------------------------------------------------------------------ */
/*  Sync                                                               */
/* ------------------------------------------------------------------ */

describe('syncNavidromeHistory', () => {
  it('backfills everything as nd:<row id> plays with the library song and ms time', async () => {
    serverRows = [row(1, 'a', T0), row(2, 'b', T0 + 10), row(3, 'a', T0 + 20)];
    await syncNavidromeHistory();

    expect(importedIds()).toEqual(['nd:1', 'nd:2', 'nd:3']);
    const stored = getDb()!.getFirstSync<{ song_id: string; time: number }>(
      "SELECT song_id, time FROM scrobble_events WHERE id = 'nd:2'",
    );
    expect(stored).toEqual({ song_id: 'b', time: (T0 + 10) * 1000 });
    expect(navidromeHistoryStore.getState()).toMatchObject({
      cursor: { time: T0 + 20, ids: [3] },
      importedCount: 3,
      skippedCount: 0,
      lastStatus: 'ok',
      accountKey: `${BASE}|me`,
    });
    expect(completedScrobbleStore.getState().stats.totalPlays).toBe(3);
    // Logged in with the stored credentials, no `from` on the first run.
    const login = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/auth/login'));
    expect(JSON.parse(login![1].body)).toEqual({ username: 'me', password: 'pw' });
    expect(scrobbleCalls()[0].searchParams.get('from')).toBeNull();
  });

  it("skips a row matching this install's own play of the same song in the same second", async () => {
    await insertScrobble({ id: 'local-1', song: song('a'), time: T0 * 1000 + 456 });
    serverRows = [row(1, 'a', T0), row(2, 'a', T0 + 1), row(3, 'b', T0)];
    await syncNavidromeHistory();

    expect(importedIds()).toEqual(['nd:2', 'nd:3']);
    expect(navidromeHistoryStore.getState()).toMatchObject({ importedCount: 2, skippedCount: 1 });
  });

  it('also dedupes against a play that is in the store but not yet in SQL', async () => {
    completedScrobbleStore.setState({ recentScrobbles: [{ id: 'local-2', song: song('b'), time: T0 * 1000 + 999 }] });
    serverRows = [row(1, 'b', T0)];
    await syncNavidromeHistory();

    expect(importedIds()).toEqual([]);
    expect(navidromeHistoryStore.getState().skippedCount).toBe(1);
  });

  it('resumes from the cursor and never re-imports or recounts a row', async () => {
    serverRows = [row(1, 'a', T0), row(2, 'b', T0 + 20)];
    await syncNavidromeHistory();
    serverRows.push(row(3, 'a', T0 + 20), row(4, 'b', T0 + 30));
    fetchMock.mockClear();
    await syncNavidromeHistory();

    expect(scrobbleCalls()[0].searchParams.get('from')).toBe(String(T0 + 20));
    expect(importedIds()).toEqual(['nd:1', 'nd:2', 'nd:3', 'nd:4']);
    expect(navidromeHistoryStore.getState()).toMatchObject({
      importedCount: 4,
      skippedCount: 0,
      cursor: { time: T0 + 30, ids: [4] },
    });
  });

  it('starts over for a different account', async () => {
    navidromeHistoryStore.setState({ accountKey: 'other|x', cursor: { time: T0 + 100, ids: [] }, importedCount: 9 });
    serverRows = [row(1, 'a', T0)];
    await syncNavidromeHistory();

    expect(importedIds()).toEqual(['nd:1']);
    expect(navidromeHistoryStore.getState()).toMatchObject({ accountKey: `${BASE}|me`, importedCount: 1 });
  });

  it('fetches songs missing from the library and skips the ones the server no longer has', async () => {
    mockGetSongResult.mockImplementation(async (id: string) =>
      id === 'remote' ? { status: 'ok', song: song('remote') } : { status: 'not-found' },
    );
    serverRows = [row(1, 'remote', T0), row(2, 'gone', T0 + 1), row(3, 'remote', T0 + 2)];
    await syncNavidromeHistory();

    expect(importedIds()).toEqual(['nd:1', 'nd:3']);
    expect(mockGetSongResult).toHaveBeenCalledTimes(2);
    expect(navidromeHistoryStore.getState()).toMatchObject({ importedCount: 2, skippedCount: 1, lastStatus: 'ok' });
  });

  it('stops without moving the cursor when a song fetch fails', async () => {
    mockGetSongResult.mockResolvedValue({ status: 'failed' });
    serverRows = [row(1, 'a', T0), row(2, 'remote', T0 + 1)];
    await syncNavidromeHistory();

    expect(importedIds()).toEqual([]);
    expect(navidromeHistoryStore.getState()).toMatchObject({ cursor: null, importedCount: 0, lastStatus: 'error' });
  });

  it('pages oldest first and saves the cursor after each page', async () => {
    serverRows = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => row(i + 1, i % 2 ? 'a' : 'b', T0 + i));
    await syncNavidromeHistory();

    expect(scrobbleCalls().map((u) => [u.searchParams.get('_start'), u.searchParams.get('_end')])).toEqual([
      ['0', String(PAGE_SIZE)],
      [String(PAGE_SIZE), String(PAGE_SIZE * 2)],
    ]);
    expect(scrobbleCalls()[0].searchParams.get('_sort')).toBe('submission_time');
    expect(scrobbleCalls()[0].searchParams.get('_order')).toBe('ASC');
    expect(navidromeHistoryStore.getState()).toMatchObject({
      importedCount: PAGE_SIZE + 1,
      cursor: { time: T0 + PAGE_SIZE, ids: [PAGE_SIZE + 1] },
    });
  });

  it('logs in again on an expired token and keeps the refreshed one', async () => {
    serverRows = [row(1, 'a', T0)];
    refreshedToken = 't2';
    await syncNavidromeHistory();
    // t1 expires; the server's refreshed t2 is used next and still valid.
    validTokens = new Set(['t2']);
    serverRows.push(row(2, 'b', T0 + 1));
    fetchMock.mockClear();
    await syncNavidromeHistory();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/auth/login'))).toBe(false);

    // Now every token expires: one login, then the retry succeeds.
    validTokens = new Set();
    loginToken = 't3';
    serverRows.push(row(3, 'b', T0 + 2));
    await syncNavidromeHistory();
    expect(importedIds()).toEqual(['nd:1', 'nd:2', 'nd:3']);
  });

  it('reports a server without the endpoint as unsupported', async () => {
    scrobbleStatus = 404;
    await syncNavidromeHistory();
    expect(navidromeHistoryStore.getState()).toMatchObject({ lastStatus: 'unsupported', cursor: null });
  });

  it('reports a failed login as an error', async () => {
    global.fetch = (async () => response(401, {})) as unknown as typeof fetch;
    try {
      await syncNavidromeHistory();
    } finally {
      global.fetch = ((url: string, init?: RequestInit) => {
        fetchMock(url, init);
        return Promise.resolve(handle(url, init));
      }) as unknown as typeof fetch;
    }
    expect(navidromeHistoryStore.getState().lastStatus).toBe('error');
  });

  it.each([
    ['another server type', () => serverInfoStore.setState({ serverType: 'gonic' })],
    ['offline mode', () => offlineModeStore.setState({ offlineMode: true })],
    ['the toggle off', () => navidromeHistoryStore.getState().setEnabled(false)],
    ['no session', () => authStore.setState({ isLoggedIn: false })],
  ])('does nothing with %s', async (_label, arrange) => {
    arrange();
    serverRows = [row(1, 'a', T0)];
    await syncNavidromeHistory();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(navidromeHistoryStore.getState().lastStatus).toBeNull();
  });

  it('runs once for overlapping calls', async () => {
    serverRows = [row(1, 'a', T0)];
    await Promise.all([syncNavidromeHistory(), syncNavidromeHistory()]);
    expect(scrobbleCalls()).toHaveLength(1);
  });
});
