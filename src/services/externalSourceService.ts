/**
 * Client for an external source (EXTERNAL_SOURCES.md, protocol version 1): a separate HTTP
 * service that lets the app browse and play music outside the Subsonic library and ask for
 * tracks to be added to it. Every request carries the same Subsonic auth query params the
 * app sends to its server. Plain async functions; failures come back as null (or as an
 * `{ ok: false, error }` result where the caller shows the error).
 */

import i18n from '../i18n/i18n';
import {
  externalSourceStore,
  hasExternalFeature,
  type ExternalRequestEntry,
} from '../store/externalSourceStore';
import {
  type ExternalAlbum,
  type ExternalAlbumDetail,
  type ExternalArtist,
  type ExternalArtistDetail,
  type ExternalFeature,
  type ExternalRequest,
  type ExternalSearchResults,
  type ExternalSourceInfo,
  type ExternalTrack,
} from '../types/externalSource';
import { EXTERNAL_ID_PREFIX } from '../utils/externalIds';
import { withTimeout } from '../utils/withTimeout';
import {
  ensureCoverArtAuth,
  getAlbum,
  getSong,
  getUrlAuthParams,
  type AlbumWithSongsID3,
  type Child,
} from './subsonicService';

import type { SearchResults } from './searchService';

const REQUEST_TIMEOUT_MS = 15_000;
const SEARCH_LIMIT = 20;
const KNOWN_FEATURES: readonly ExternalFeature[] = ['search', 'albums', 'artists', 'stream', 'request'];

export type ExternalResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Trimmed, scheme defaulted to https, no trailing slash. */
export function normalizeExternalBaseUrl(url: string): string {
  let base = url.trim();
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  return base.replace(/\/+$/, '');
}

/** `base + path` with the Subsonic auth params (and `query`) appended; null without auth. */
export function buildExternalUrl(
  base: string,
  path: string,
  query?: Record<string, string>,
): string | null {
  const params = getUrlAuthParams();
  if (!params) return null;
  for (const [key, value] of Object.entries(query ?? {})) params.set(key, value);
  return `${base}${path}?${params.toString()}`;
}

async function call<T>(
  base: string,
  method: 'GET' | 'POST',
  path: string,
  opts: { query?: Record<string, string>; body?: unknown } = {},
): Promise<ExternalResult<T>> {
  await ensureCoverArtAuth();
  const url = buildExternalUrl(base, path, opts.query);
  if (!url) return { ok: false, error: i18n.t('connectionFailed') };
  try {
    const res = await withTimeout(
      (signal) =>
        fetch(url, {
          method,
          signal,
          headers: opts.body === undefined ? undefined : { 'Content-Type': 'application/json' },
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        }),
      REQUEST_TIMEOUT_MS,
    );
    if (res === 'timeout') return { ok: false, error: i18n.t('externalSourceTimedOut') };
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const message = (json as { error?: unknown } | null)?.error;
      return { ok: false, error: typeof message === 'string' ? message : `HTTP ${res.status}` };
    }
    if (json === null || typeof json !== 'object') {
      return { ok: false, error: i18n.t('externalSourceInvalidResponse') };
    }
    return { ok: true, data: json as T };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : i18n.t('connectionFailed') };
  }
}

/** The configured base URL, or null when the feature is off. */
function configuredBase(): string | null {
  return externalSourceStore.getState().baseUrl;
}

/* ------------------------------------------------------------------ */
/*  Response validation (the service is a trust boundary)              */
/* ------------------------------------------------------------------ */

/** The array's entries that are objects passing `keep`; anything else in the payload is dropped. */
function list<T>(v: unknown, keep: (item: Record<string, unknown>) => boolean): T[] {
  if (!Array.isArray(v)) return [];
  return v.filter((i) => typeof i === 'object' && i !== null && keep(i as Record<string, unknown>)) as T[];
}

const hasId = (i: Record<string, unknown>) => typeof i.id === 'string' && i.id !== '';
const isTrack = (i: Record<string, unknown>) => hasId(i) && typeof i.title === 'string';
const isAlbum = isTrack;
const isArtist = (i: Record<string, unknown>) => hasId(i) && typeof i.name === 'string';
const isRequest = (i: Record<string, unknown>) =>
  hasId(i) &&
  typeof i.trackId === 'string' &&
  ['queued', 'working', 'done', 'failed'].includes(i.state as string);

/* ------------------------------------------------------------------ */
/*  Endpoints                                                          */
/* ------------------------------------------------------------------ */

/** `GET /v1/capabilities` against `base` (not necessarily the saved one). */
export async function fetchCapabilities(base: string): Promise<ExternalResult<ExternalSourceInfo>> {
  const res = await call<Record<string, unknown>>(base, 'GET', '/v1/capabilities');
  if (!res.ok) return res;
  const { name, version, features } = res.data;
  if (version !== 1) return { ok: false, error: i18n.t('externalSourceUnsupportedVersion') };
  if (typeof name !== 'string' || !Array.isArray(features)) {
    return { ok: false, error: i18n.t('externalSourceInvalidResponse') };
  }
  return {
    ok: true,
    data: { name, features: KNOWN_FEATURES.filter((f) => features.includes(f)) },
  };
}

/**
 * Save the external source URL. Empty input turns the feature off. Otherwise the URL is kept
 * and the source is enabled only when its capabilities answer, so a failed check leaves the
 * feature invisible.
 */
export async function configureExternalSource(
  input: string,
): Promise<ExternalResult<ExternalSourceInfo | null>> {
  if (!input.trim()) {
    externalSourceStore.getState().configure(null, null);
    return { ok: true, data: null };
  }
  const base = normalizeExternalBaseUrl(input);
  const res = await fetchCapabilities(base);
  externalSourceStore.getState().configure(base, res.ok ? res.data : null);
  return res;
}

/** Re-read the saved source's capabilities; keeps the last known answer on failure. */
export async function refreshExternalCapabilities(): Promise<void> {
  const base = configuredBase();
  if (!base) return;
  const res = await fetchCapabilities(base);
  if (res.ok && configuredBase() === base) externalSourceStore.getState().setSource(res.data);
}

/**
 * The source decides what is in the library. A finished request for a track the source no
 * longer links means the song was deleted since, so it is dropped and the track can be
 * requested and streamed again. `before` is the store as the call started: a request that
 * finished while the answer was in flight is kept.
 */
function forgetDeletedRequests(tracks: ExternalTrack[], before: Record<string, ExternalRequestEntry>): void {
  const stale = tracks.flatMap((t) => {
    const r = before[t.id];
    return !t.libraryTrackId && r?.state === 'done' ? [r] : [];
  });
  if (stale.length > 0) externalSourceStore.getState().removeRequests(stale);
}

export async function searchExternal(query: string): Promise<ExternalSearchResults | null> {
  const base = configuredBase();
  if (!base) return null;
  const before = externalSourceStore.getState().requests;
  const res = await call<Record<string, unknown>>(base, 'GET', '/v1/search', {
    query: { q: query, limit: String(SEARCH_LIMIT) },
  });
  if (!res.ok) return null;
  const tracks = list<ExternalTrack>(res.data.tracks, isTrack);
  forgetDeletedRequests(tracks, before);
  return {
    tracks,
    albums: list<ExternalAlbum>(res.data.albums, isAlbum),
    artists: list<ExternalArtist>(res.data.artists, isArtist),
  };
}

export async function getExternalAlbum(id: string): Promise<ExternalAlbumDetail | null> {
  const base = configuredBase();
  if (!base) return null;
  const before = externalSourceStore.getState().requests;
  const res = await call<Record<string, unknown>>(base, 'GET', `/v1/albums/${encodeURIComponent(id)}`);
  if (!res.ok || !isAlbum(res.data)) return null;
  const tracks = list<ExternalTrack>(res.data.tracks, isTrack);
  forgetDeletedRequests(tracks, before);
  return { ...(res.data as unknown as ExternalAlbum), tracks };
}

export async function getExternalArtist(id: string): Promise<ExternalArtistDetail | null> {
  const base = configuredBase();
  if (!base) return null;
  const before = externalSourceStore.getState().requests;
  const res = await call<Record<string, unknown>>(base, 'GET', `/v1/artists/${encodeURIComponent(id)}`);
  if (!res.ok || !isArtist(res.data)) return null;
  const topTracks = list<ExternalTrack>(res.data.topTracks, isTrack);
  forgetDeletedRequests(topTracks, before);
  return {
    ...(res.data as unknown as ExternalArtist),
    topTracks,
    albums: list<ExternalAlbum>(res.data.albums, isAlbum),
  };
}

export async function postExternalRequests(
  trackIds: string[],
  playlistId?: string,
): Promise<ExternalResult<ExternalRequest[]>> {
  const base = configuredBase();
  if (!base) return { ok: false, error: i18n.t('connectionFailed') };
  const res = await call<Record<string, unknown>>(base, 'POST', '/v1/requests', {
    body: playlistId ? { trackIds, playlistId } : { trackIds },
  });
  if (!res.ok) return res;
  return { ok: true, data: list<ExternalRequest>(res.data.requests, isRequest) };
}

export async function getExternalRequests(ids: string[]): Promise<ExternalRequest[] | null> {
  const base = configuredBase();
  if (!base) return null;
  const res = await call<Record<string, unknown>>(base, 'GET', '/v1/requests', {
    query: { ids: ids.join(',') },
  });
  return res.ok ? list<ExternalRequest>(res.data.requests, isRequest) : null;
}

/**
 * The authenticated stream URL for an external track id (without the `ext:` prefix). Built
 * on demand from the current credentials, never stored. Null when no source is configured,
 * it does not list `stream`, or the auth token is not minted yet.
 */
export function getExternalStreamUrl(trackId: string): string | null {
  const state = externalSourceStore.getState();
  if (!trackId || !hasExternalFeature(state, 'stream')) return null;
  return buildExternalUrl(state.baseUrl!, `/v1/tracks/${encodeURIComponent(trackId)}/stream`);
}

/* ------------------------------------------------------------------ */
/*  Mapping onto the player's `Child`                                  */
/* ------------------------------------------------------------------ */

/** An external track as a queue item: prefixed id, cover URL in `coverArt`, no library ids. */
export function toExternalChild(track: ExternalTrack): Child {
  return {
    id: `${EXTERNAL_ID_PREFIX}${track.id}`,
    isDir: false,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.durationSec,
    coverArt: track.coverUrl,
  };
}

/**
 * What tapping an external track plays: the library song when the source says it is in the
 * library (or a finished request put it there), so every server action uses the real
 * Subsonic id; otherwise the external stream.
 */
export function toPlayableChild(track: ExternalTrack, request?: ExternalRequest): Child {
  const libraryId =
    track.libraryTrackId ?? (request?.state === 'done' ? request.libraryTrackId : undefined);
  const child = toExternalChild(track);
  return libraryId ? { ...child, id: libraryId } : child;
}

/* ------------------------------------------------------------------ */
/*  Search merge                                                       */
/* ------------------------------------------------------------------ */

/**
 * Split an external search answer against the library results. Items the source marks as
 * already in the library are shown as the library item: dropped when the library results
 * already hold them, otherwise fetched from the server and appended to the library
 * sections. Everything else stays in the external section, minus albums and artists the
 * source cannot open (`albums`/`artists` not listed).
 */
export async function mergeExternalSearch(
  external: ExternalSearchResults,
  library: SearchResults,
  features: readonly ExternalFeature[],
): Promise<{ library: SearchResults; external: ExternalSearchResults }> {
  const songIds = new Set(library.songs.map((s) => s.id));
  const albumIds = new Set(library.albums.map((a) => a.id));
  const fetchSongIds: string[] = [];
  const fetchAlbumIds: string[] = [];

  const tracks = external.tracks.filter((t) => {
    if (!t.libraryTrackId) return true;
    if (!songIds.has(t.libraryTrackId)) {
      songIds.add(t.libraryTrackId);
      fetchSongIds.push(t.libraryTrackId);
    }
    return false;
  });
  const albums = external.albums.filter((a) => {
    if (!a.libraryAlbumId) return features.includes('albums');
    if (!albumIds.has(a.libraryAlbumId)) {
      albumIds.add(a.libraryAlbumId);
      fetchAlbumIds.push(a.libraryAlbumId);
    }
    return false;
  });
  const artists = features.includes('artists') ? external.artists : [];

  const [songs, fetchedAlbums] = await Promise.all([
    Promise.all(fetchSongIds.map(getSong)),
    Promise.all(fetchAlbumIds.map(getAlbum)),
  ]);
  return {
    library: {
      ...library,
      songs: [...library.songs, ...songs.filter((s): s is Child => s !== null)],
      albums: [...library.albums, ...fetchedAlbums.filter((a): a is AlbumWithSongsID3 => a !== null)],
    },
    external: { tracks, albums, artists },
  };
}
