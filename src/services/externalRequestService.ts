/**
 * "Add to library" requests against the external source: submit, then poll
 * `GET /v1/requests?ids=` while any is queued or working and the app is in the foreground.
 * The poll starts at 5 s and doubles (to 60 s) while nothing changes; a change resets it.
 * A finished request toasts and refreshes the new song's album from the server, the same
 * path an album pull-to-refresh takes, so the song shows up in the library.
 */

import i18n from '../i18n/i18n';
import { appStateStore } from '../store/appStateStore';
import {
  externalSourceStore,
  isPendingRequest,
  type ExternalRequestEntry,
} from '../store/externalSourceStore';
import { playbackToastStore } from '../store/playbackToastStore';
import { syncStatusStore } from '../store/syncStatusStore';
import { type ExternalRequest, type ExternalTrack } from '../types/externalSource';
import { fetchAlbumDetail } from './detailFetchService';
import {
  getExternalRequests,
  postExternalRequests,
  refreshExternalCapabilities,
} from './externalSourceService';
import { getSong } from './subsonicService';

export const POLL_MIN_MS = 5_000;
export const POLL_MAX_MS = 60_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let delay = POLL_MIN_MS;
let inFlight = false;
let unsubscribeAppState: (() => void) | null = null;

function pendingRequests(): ExternalRequestEntry[] {
  return Object.values(externalSourceStore.getState().requests).filter(isPendingRequest);
}

function stopTimer(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

function scheduleNext(): void {
  stopTimer();
  if (!appStateStore.getState().isActive || pendingRequests().length === 0) return;
  timer = setTimeout(() => void pollOnce(), delay);
}

/** Start (or restart at the shortest interval) polling for pending requests. */
export function startRequestPolling(): void {
  delay = POLL_MIN_MS;
  scheduleNext();
}

/** Re-fetch the new song's album so it appears in the library, search and lists. */
async function refreshLibrarySong(libraryTrackId: string | undefined): Promise<void> {
  if (!libraryTrackId) return;
  const song = await getSong(libraryTrackId);
  if (song?.albumId) await fetchAlbumDetail(song.albumId, { force: true, prefetchCovers: false });
  syncStatusStore.getState().bumpLibraryUpdated();
}

/**
 * Merge server answers into the store. Answers for requests the store no longer tracks
 * (logout or a new source mid-poll) are dropped. Returns whether any state changed.
 */
function applyUpdates(updates: ExternalRequest[]): boolean {
  const { requests, upsertRequests } = externalSourceStore.getState();
  const merged: ExternalRequestEntry[] = [];
  for (const r of updates) {
    const prev = requests[r.trackId];
    if (!prev || prev.id !== r.id) continue;
    if (prev.state === r.state && prev.message === r.message) continue;
    merged.push({ ...r, title: prev.title });
    if (r.state === 'done') {
      playbackToastStore.getState().flashSuccess(i18n.t('addedToLibraryToast', { title: prev.title }));
      void refreshLibrarySong(r.libraryTrackId).catch(() => {
        /* the song is in the library either way; the next sync picks it up */
      });
    } else if (r.state === 'failed') {
      playbackToastStore.getState().flashError(
        r.message ? i18n.t('addToLibraryFailedWithMessage', { title: prev.title, message: r.message })
          : i18n.t('addToLibraryFailed', { title: prev.title }),
      );
    }
  }
  if (merged.length > 0) upsertRequests(merged);
  return merged.length > 0;
}

async function pollOnce(): Promise<void> {
  timer = null;
  if (inFlight) return;
  const pending = pendingRequests();
  if (pending.length === 0) return;
  inFlight = true;
  try {
    const answer = await getExternalRequests(pending.map((r) => r.id));
    const changed = answer !== null && applyUpdates(answer);
    delay = changed ? POLL_MIN_MS : Math.min(delay * 2, POLL_MAX_MS);
  } finally {
    inFlight = false;
  }
  scheduleNext();
}

/**
 * Ask the source to add `tracks` to the library, optionally into a Subsonic playlist.
 * Returns whether the source accepted the request; a refusal is shown as a toast.
 */
export async function requestAddToLibrary(
  tracks: ExternalTrack[],
  playlistId?: string,
): Promise<boolean> {
  if (tracks.length === 0) return false;
  const res = await postExternalRequests(tracks.map((t) => t.id), playlistId);
  if (!res.ok) {
    playbackToastStore.getState().flashError(res.error);
    return false;
  }
  const titles = new Map(tracks.map((t) => [t.id, t.title]));
  // Seed with a placeholder state so `applyUpdates` reports a finished-on-arrival request too.
  const seeded = res.data.map((r) => ({ ...r, state: 'queued' as const, title: titles.get(r.trackId) ?? '' }));
  externalSourceStore.getState().upsertRequests(seeded);
  playbackToastStore.getState().flashSuccess(i18n.t('addToLibraryRequested', { count: res.data.length }));
  applyUpdates(res.data);
  startRequestPolling();
  return true;
}

/**
 * Boot hook: refresh the source's capabilities, resume polling persisted pending requests,
 * and pause/resume polling with the app's foreground state. Idempotent.
 */
export function initExternalSource(): void {
  if (unsubscribeAppState) return;
  void refreshExternalCapabilities();
  startRequestPolling();
  unsubscribeAppState = appStateStore.subscribe((state, prev) => {
    if (state.isActive && !prev.isActive) startRequestPolling();
    else if (!state.isActive) stopTimer();
  });
}

/** Test seam: forget module state between tests. */
export function resetExternalRequestPolling(): void {
  stopTimer();
  unsubscribeAppState?.();
  unsubscribeAppState = null;
  delay = POLL_MIN_MS;
  inFlight = false;
}
