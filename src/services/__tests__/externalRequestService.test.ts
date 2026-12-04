jest.mock('../../store/persistence/kvStorage', () =>
  require('../../store/persistence/__mocks__/kvStorage'),
);
jest.mock('../subsonicService');
jest.mock('../detailFetchService', () => ({
  fetchAlbumDetail: jest.fn().mockResolvedValue(null),
}));
jest.mock('../externalSourceService', () => ({
  getExternalRequests: jest.fn(),
  postExternalRequests: jest.fn(),
  refreshExternalCapabilities: jest.fn().mockResolvedValue(undefined),
}));

import { appStateStore } from '../../store/appStateStore';
import { externalSourceStore } from '../../store/externalSourceStore';
import { kvStorageSync } from '../../store/persistence';
import { playbackToastStore } from '../../store/playbackToastStore';
import { syncStatusStore } from '../../store/syncStatusStore';
import { type ExternalRequest } from '../../types/externalSource';
import { fetchAlbumDetail } from '../detailFetchService';
import {
  POLL_MAX_MS,
  POLL_MIN_MS,
  initExternalSource,
  requestAddToLibrary,
  resetExternalRequestPolling,
  startRequestPolling,
} from '../externalRequestService';
import {
  getExternalRequests,
  postExternalRequests,
  refreshExternalCapabilities,
} from '../externalSourceService';
import { getSong } from '../subsonicService';

const mockGet = getExternalRequests as jest.Mock;
const mockPost = postExternalRequests as jest.Mock;
const track = { id: 't1', title: 'Song One', artist: 'A' };
const req = (state: ExternalRequest['state'], extra: Partial<ExternalRequest> = {}): ExternalRequest => ({
  id: 'r1',
  trackId: 't1',
  state,
  ...extra,
});

/** Let the poll's awaited fetch settle after a timer fired. */
async function tick(ms: number) {
  await jest.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  jest.useFakeTimers();
  resetExternalRequestPolling();
  mockGet.mockReset();
  mockPost.mockReset();
  (getSong as jest.Mock).mockReset().mockResolvedValue(null);
  (fetchAlbumDetail as jest.Mock).mockClear();
  appStateStore.setState({ isActive: true });
  playbackToastStore.getState().hide();
  externalSourceStore.setState({
    baseUrl: 'https://ext.example.com',
    source: { name: 'Src', features: ['request'] },
    requests: {},
  });
});

afterEach(() => {
  resetExternalRequestPolling();
  jest.useRealTimers();
});

describe('requestAddToLibrary', () => {
  it('posts, stores the request with its title and confirms', async () => {
    mockPost.mockResolvedValue({ ok: true, data: [req('queued')] });
    await expect(requestAddToLibrary([track], 'pl1')).resolves.toBe(true);
    expect(mockPost).toHaveBeenCalledWith(['t1'], 'pl1');
    expect(externalSourceStore.getState().requests.t1).toEqual({ ...req('queued'), title: 'Song One' });
    expect(playbackToastStore.getState()).toMatchObject({ status: 'success', successLabel: 'Requested 1 track' });
  });

  it('shows the source refusal and stores nothing', async () => {
    mockPost.mockResolvedValue({ ok: false, error: 'quota reached' });
    await expect(requestAddToLibrary([track])).resolves.toBe(false);
    expect(externalSourceStore.getState().requests).toEqual({});
    expect(playbackToastStore.getState()).toMatchObject({ status: 'error', errorLabel: 'quota reached' });
  });

  it('does nothing for no tracks', async () => {
    await expect(requestAddToLibrary([])).resolves.toBe(false);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('handles a request that is already done on arrival', async () => {
    mockPost.mockResolvedValue({ ok: true, data: [req('done', { libraryTrackId: 's9' })] });
    await requestAddToLibrary([track]);
    expect(externalSourceStore.getState().requests.t1.state).toBe('done');
    expect(playbackToastStore.getState().successLabel).toBe('Song One is in your library');
  });
});

describe('polling lifecycle', () => {
  async function submit() {
    mockPost.mockResolvedValue({ ok: true, data: [req('queued')] });
    await requestAddToLibrary([track]);
  }

  it('queued -> working -> done: toasts and refreshes the album the new song is in', async () => {
    const bump = jest.spyOn(syncStatusStore.getState(), 'bumpLibraryUpdated');
    (getSong as jest.Mock).mockResolvedValue({ id: 's9', albumId: 'al9', title: 'Song One', isDir: false });
    await submit();

    mockGet.mockResolvedValueOnce([req('working', { message: 'fetching' })]);
    await tick(POLL_MIN_MS);
    expect(mockGet).toHaveBeenLastCalledWith(['r1']);
    expect(externalSourceStore.getState().requests.t1).toMatchObject({ state: 'working', message: 'fetching' });

    mockGet.mockResolvedValueOnce([req('done', { libraryTrackId: 's9' })]);
    await tick(POLL_MIN_MS);
    expect(externalSourceStore.getState().requests.t1).toMatchObject({ state: 'done', libraryTrackId: 's9' });
    expect(playbackToastStore.getState().successLabel).toBe('Song One is in your library');
    expect(getSong).toHaveBeenCalledWith('s9');
    expect(fetchAlbumDetail).toHaveBeenCalledWith('al9', { force: true, prefetchCovers: false });
    expect(syncStatusStore.getState().libraryLastUpdatedAt).toBeGreaterThan(0);
    bump.mockRestore();

    // Nothing pending: polling stops.
    await tick(POLL_MAX_MS * 2);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('failed: shows the server message and stops polling', async () => {
    await submit();
    mockGet.mockResolvedValueOnce([req('failed', { message: 'No lossless source found' })]);
    await tick(POLL_MIN_MS);
    expect(externalSourceStore.getState().requests.t1).toMatchObject({ state: 'failed', message: 'No lossless source found' });
    expect(playbackToastStore.getState().errorLabel).toBe("Couldn't add Song One: No lossless source found");
    await tick(POLL_MAX_MS * 2);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('failed without a message uses the generic copy', async () => {
    await submit();
    mockGet.mockResolvedValueOnce([req('failed')]);
    await tick(POLL_MIN_MS);
    expect(playbackToastStore.getState().errorLabel).toBe("Couldn't add Song One");
  });

  it('backs off while nothing changes (and on errors), resets on a change', async () => {
    await submit();
    mockGet.mockResolvedValue([req('queued')]);
    await tick(POLL_MIN_MS); // 1st poll at 5s, next in 10s
    expect(mockGet).toHaveBeenCalledTimes(1);
    await tick(POLL_MIN_MS * 2 - 1);
    expect(mockGet).toHaveBeenCalledTimes(1);
    await tick(1); // 2nd poll at +10s, next in 20s
    expect(mockGet).toHaveBeenCalledTimes(2);
    mockGet.mockResolvedValueOnce(null); // an error backs off too
    await tick(POLL_MIN_MS * 4); // 3rd poll at +20s, next in 40s
    expect(mockGet).toHaveBeenCalledTimes(3);
    await tick(POLL_MIN_MS * 8); // 4th at +40s, next capped at 60s
    expect(mockGet).toHaveBeenCalledTimes(4);
    await tick(POLL_MAX_MS - 1);
    expect(mockGet).toHaveBeenCalledTimes(4);
    mockGet.mockResolvedValueOnce([req('working')]);
    await tick(1); // 5th at +60s: a change -> back to 5s
    expect(mockGet).toHaveBeenCalledTimes(5);
    await tick(POLL_MIN_MS);
    expect(mockGet).toHaveBeenCalledTimes(6);
  });

  it('polls only in the foreground and resumes on return', async () => {
    initExternalSource();
    expect(refreshExternalCapabilities).toHaveBeenCalled();
    await submit();
    mockGet.mockResolvedValue([req('queued')]);
    appStateStore.setState({ isActive: false });
    await tick(POLL_MAX_MS * 3);
    expect(mockGet).not.toHaveBeenCalled();
    appStateStore.setState({ isActive: true });
    await tick(POLL_MIN_MS);
    expect(mockGet).toHaveBeenCalledTimes(1);
    initExternalSource(); // idempotent
  });

  it('ignores answers for requests the store no longer tracks (logout mid-poll)', async () => {
    await submit();
    let resolve!: (v: ExternalRequest[]) => void;
    mockGet.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    await tick(POLL_MIN_MS);
    externalSourceStore.setState(externalSourceStore.getInitialState(), true);
    resolve([req('done', { libraryTrackId: 's9' })]);
    await tick(0);
    expect(externalSourceStore.getState().requests).toEqual({});
    expect(getSong).not.toHaveBeenCalled();
  });

  it('pending requests survive a reload and resume polling at boot', async () => {
    await submit();
    const persisted = kvStorageSync.getItem('substreamer-external-source') as string;
    expect(JSON.parse(persisted).state.requests.t1).toMatchObject({ id: 'r1', state: 'queued', title: 'Song One' });

    // A fresh launch: memory gone, the KV row still there.
    externalSourceStore.setState({ requests: {} });
    kvStorageSync.setItem('substreamer-external-source', persisted);
    await externalSourceStore.persist.rehydrate();
    expect(externalSourceStore.getState().requests.t1.state).toBe('queued');

    resetExternalRequestPolling();
    mockGet.mockResolvedValueOnce([req('done', { libraryTrackId: 's9' })]);
    initExternalSource();
    await tick(POLL_MIN_MS);
    expect(mockGet).toHaveBeenCalledWith(['r1']);
    expect(externalSourceStore.getState().requests.t1.state).toBe('done');
  });

  it('startRequestPolling with nothing pending schedules nothing', async () => {
    startRequestPolling();
    await tick(POLL_MAX_MS);
    expect(mockGet).not.toHaveBeenCalled();
  });
});
