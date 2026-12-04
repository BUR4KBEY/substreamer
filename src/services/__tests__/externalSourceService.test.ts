jest.mock('../../store/persistence/kvStorage', () =>
  require('../../store/persistence/__mocks__/kvStorage'),
);
jest.mock('../subsonicService');

import { externalSourceStore } from '../../store/externalSourceStore';
import {
  buildExternalUrl,
  configureExternalSource,
  fetchCapabilities,
  getExternalAlbum,
  getExternalArtist,
  getExternalRequests,
  getExternalStreamUrl,
  mergeExternalSearch,
  normalizeExternalBaseUrl,
  postExternalRequests,
  refreshExternalCapabilities,
  searchExternal,
  toExternalChild,
  toPlayableChild,
} from '../externalSourceService';
import { ensureCoverArtAuth, getAlbum, getSong, getUrlAuthParams, type AlbumID3, type Child } from '../subsonicService';

const BASE = 'https://music.example.com/ext';
const AUTH = 'u=me&t=tok&s=salt&v=1.15.0&c=app';
const mockFetch = jest.fn();

function answer(body: unknown, status = 200) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
}

function configure(features: string[] = ['search', 'albums', 'artists', 'stream', 'request']) {
  externalSourceStore.setState({
    baseUrl: BASE,
    source: { name: 'Src', features: features as never },
    requests: {},
  });
}

beforeEach(() => {
  global.fetch = mockFetch as unknown as typeof fetch;
  mockFetch.mockReset();
  (getUrlAuthParams as jest.Mock).mockImplementation(
    () => new URLSearchParams({ u: 'me', t: 'tok', s: 'salt', v: '1.15.0', c: 'app' }),
  );
  (getSong as jest.Mock).mockResolvedValue(null);
  (getAlbum as jest.Mock).mockResolvedValue(null);
  externalSourceStore.setState({ baseUrl: null, source: null, requests: {} });
});

describe('URL building', () => {
  it('normalizes the base URL', () => {
    expect(normalizeExternalBaseUrl('  music.example.com/ext// ')).toBe(BASE);
    expect(normalizeExternalBaseUrl('http://h:8080/')).toBe('http://h:8080');
  });

  it('appends the same Subsonic auth params the stream URLs carry, plus the query', () => {
    expect(buildExternalUrl(BASE, '/v1/search', { q: 'a b', limit: '20' })).toBe(
      `${BASE}/v1/search?${AUTH}&q=a+b&limit=20`,
    );
  });

  it('returns null without minted auth (legacy p= auth passes through as given)', () => {
    (getUrlAuthParams as jest.Mock).mockReturnValue(null);
    expect(buildExternalUrl(BASE, '/v1/capabilities')).toBeNull();
    (getUrlAuthParams as jest.Mock).mockReturnValue(new URLSearchParams({ u: 'me', p: 'enc:70', v: '1', c: 'x' }));
    expect(buildExternalUrl(BASE, '/v1/capabilities')).toBe(`${BASE}/v1/capabilities?u=me&p=enc%3A70&v=1&c=x`);
  });

  it('builds the stream URL only when the source lists stream', () => {
    expect(getExternalStreamUrl('a/b')).toBeNull();
    configure(['search']);
    expect(getExternalStreamUrl('a/b')).toBeNull();
    configure();
    expect(getExternalStreamUrl('a/b')).toBe(`${BASE}/v1/tracks/a%2Fb/stream?${AUTH}`);
    expect(getExternalStreamUrl('')).toBeNull();
  });
});

describe('capabilities', () => {
  it('mints the auth token, calls /v1/capabilities and keeps only known features', async () => {
    mockFetch.mockReturnValueOnce(answer({ name: 'Src', version: 1, features: ['search', 'bogus', 'stream'] }));
    await expect(fetchCapabilities(BASE)).resolves.toEqual({
      ok: true,
      data: { name: 'Src', features: ['search', 'stream'] },
    });
    expect(ensureCoverArtAuth).toHaveBeenCalled();
    expect(mockFetch.mock.calls[0][0]).toBe(`${BASE}/v1/capabilities?${AUTH}`);
    expect(mockFetch.mock.calls[0][1]).toMatchObject({ method: 'GET' });
  });

  it('reports the service error message, the HTTP status, bad payloads and versions', async () => {
    mockFetch.mockReturnValueOnce(answer({ error: 'bad login' }, 401));
    await expect(fetchCapabilities(BASE)).resolves.toEqual({ ok: false, error: 'bad login' });
    mockFetch.mockReturnValueOnce(Promise.resolve({ ok: false, status: 502, json: () => Promise.reject(new Error('html')) }));
    await expect(fetchCapabilities(BASE)).resolves.toEqual({ ok: false, error: 'HTTP 502' });
    mockFetch.mockReturnValueOnce(answer({ name: 'Src', version: 2, features: [] }));
    expect((await fetchCapabilities(BASE)).ok).toBe(false);
    mockFetch.mockReturnValueOnce(answer({ version: 1, features: [] }));
    expect((await fetchCapabilities(BASE)).ok).toBe(false);
    mockFetch.mockReturnValueOnce(answer('nope'));
    expect((await fetchCapabilities(BASE)).ok).toBe(false);
    mockFetch.mockReturnValueOnce(Promise.reject(new Error('Network request failed')));
    await expect(fetchCapabilities(BASE)).resolves.toEqual({ ok: false, error: 'Network request failed' });
  });

  it('fails without auth and never calls the service', async () => {
    (getUrlAuthParams as jest.Mock).mockReturnValue(null);
    expect((await fetchCapabilities(BASE)).ok).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('times out a hanging service', async () => {
    jest.useFakeTimers();
    mockFetch.mockReturnValueOnce(new Promise(() => {}));
    const pending = fetchCapabilities(BASE);
    await jest.advanceTimersByTimeAsync(15_000);
    expect((await pending).ok).toBe(false);
    jest.useRealTimers();
  });
});

describe('configureExternalSource (feature gating)', () => {
  it('empty input turns the feature off', async () => {
    configure();
    await expect(configureExternalSource('  ')).resolves.toEqual({ ok: true, data: null });
    expect(externalSourceStore.getState()).toMatchObject({ baseUrl: null, source: null });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('a source that answers is enabled; one that fails is kept but invisible', async () => {
    mockFetch.mockReturnValueOnce(answer({ name: 'Src', version: 1, features: ['search'] }));
    expect((await configureExternalSource('music.example.com/ext/')).ok).toBe(true);
    expect(externalSourceStore.getState()).toMatchObject({ baseUrl: BASE, source: { name: 'Src' } });

    mockFetch.mockReturnValueOnce(answer({ error: 'down' }, 503));
    expect(await configureExternalSource(BASE)).toEqual({ ok: false, error: 'down' });
    expect(externalSourceStore.getState()).toMatchObject({ baseUrl: BASE, source: null });
    // Nothing external without an answered source.
    expect(getExternalStreamUrl('x')).toBeNull();
    await expect(searchExternal('q')).resolves.toBeNull();
  });

  it('refresh keeps the last answer on failure and skips an unset source', async () => {
    await refreshExternalCapabilities();
    expect(mockFetch).not.toHaveBeenCalled();
    configure(['search']);
    mockFetch.mockReturnValueOnce(answer({ error: 'x' }, 500));
    await refreshExternalCapabilities();
    expect(externalSourceStore.getState().source?.features).toEqual(['search']);
    mockFetch.mockReturnValueOnce(answer({ name: 'New', version: 1, features: ['stream'] }));
    await refreshExternalCapabilities();
    expect(externalSourceStore.getState().source).toEqual({ name: 'New', features: ['stream'] });
  });
});

describe('endpoints', () => {
  it('search drops malformed entries', async () => {
    configure();
    mockFetch.mockReturnValueOnce(
      answer({
        tracks: [{ id: 't1', title: 'T', artist: 'A' }, { id: 't2' }, null, 'x'],
        albums: [{ id: 'a1', title: 'Al', artist: 'A' }],
        artists: [{ id: 'r1', name: 'R' }, { name: 'no id' }],
      }),
    );
    await expect(searchExternal('q')).resolves.toEqual({
      tracks: [{ id: 't1', title: 'T', artist: 'A' }],
      albums: [{ id: 'a1', title: 'Al', artist: 'A' }],
      artists: [{ id: 'r1', name: 'R' }],
    });
    expect(mockFetch.mock.calls[0][0]).toBe(`${BASE}/v1/search?${AUTH}&q=q&limit=20`);
    mockFetch.mockReturnValueOnce(answer({}, 500));
    await expect(searchExternal('q')).resolves.toBeNull();
  });

  it('album and artist detail', async () => {
    expect(await getExternalAlbum('a1')).toBeNull();
    configure();
    mockFetch.mockReturnValueOnce(answer({ id: 'a1', title: 'Al', artist: 'A', tracks: [{ id: 't1', title: 'T', artist: 'A' }] }));
    expect((await getExternalAlbum('a 1'))?.tracks).toHaveLength(1);
    expect(mockFetch.mock.calls[0][0]).toBe(`${BASE}/v1/albums/a%201?${AUTH}`);
    mockFetch.mockReturnValueOnce(answer({ title: 'no id' }));
    expect(await getExternalAlbum('a1')).toBeNull();

    mockFetch.mockReturnValueOnce(answer({ id: 'r1', name: 'R', topTracks: 'bad', albums: [{ id: 'a1', title: 'Al', artist: 'R' }] }));
    expect(await getExternalArtist('r1')).toEqual({
      id: 'r1',
      name: 'R',
      topTracks: [],
      albums: [{ id: 'a1', title: 'Al', artist: 'R' }],
    });
    mockFetch.mockReturnValueOnce(answer({ id: 'r1' }));
    expect(await getExternalArtist('r1')).toBeNull();
    externalSourceStore.setState({ baseUrl: null });
    expect(await getExternalArtist('r1')).toBeNull();
  });

  it('drops a finished request once the source no longer links the track (song deleted)', async () => {
    configure();
    const done = (trackId: string) => ({ id: `r-${trackId}`, trackId, state: 'done' as const, libraryTrackId: `s-${trackId}`, title: trackId });
    const gone = done('gone');
    const linked = done('linked');
    const pending = { id: 'r-p', trackId: 'p', state: 'working' as const, title: 'p' };
    externalSourceStore.setState({ requests: { gone, linked, p: pending } });
    const tracks = [
      { id: 'gone', title: 'G', artist: 'A' },
      { id: 'linked', title: 'L', artist: 'A', libraryTrackId: 's-linked' },
      { id: 'p', title: 'P', artist: 'A' },
    ];
    mockFetch.mockReturnValueOnce(answer({ tracks, albums: [], artists: [] }));
    await searchExternal('q');
    expect(externalSourceStore.getState().requests).toEqual({ linked, p: pending });
    expect(toPlayableChild(tracks[0], externalSourceStore.getState().requests.gone).id).toBe('ext:gone');

    externalSourceStore.setState({ requests: { gone } });
    mockFetch.mockReturnValueOnce(answer({ id: 'a1', title: 'Al', artist: 'A', tracks: [tracks[0]] }));
    await getExternalAlbum('a1');
    expect(externalSourceStore.getState().requests).toEqual({});

    externalSourceStore.setState({ requests: { gone } });
    mockFetch.mockReturnValueOnce(answer({ id: 'r1', name: 'R', topTracks: [tracks[0]], albums: [] }));
    await getExternalArtist('r1');
    expect(externalSourceStore.getState().requests).toEqual({});
  });

  it('keeps a request that finished while the answer was in flight', async () => {
    configure();
    const queued = { id: 'r1', trackId: 't1', state: 'queued' as const, title: 'T' };
    const finished = { ...queued, state: 'done' as const, libraryTrackId: 's1' };
    externalSourceStore.setState({ requests: { t1: queued } });
    mockFetch.mockImplementationOnce(() => {
      externalSourceStore.getState().upsertRequests([finished]);
      return answer({ tracks: [{ id: 't1', title: 'T', artist: 'A' }] });
    });
    await searchExternal('q');
    expect(externalSourceStore.getState().requests).toEqual({ t1: finished });
  });

  it('requests: POST body, playlist, and polling by ids', async () => {
    expect((await postExternalRequests(['t1'])).ok).toBe(false);
    expect(await getExternalRequests(['r1'])).toBeNull();
    configure();
    mockFetch.mockReturnValueOnce(answer({ requests: [{ id: 'r1', trackId: 't1', state: 'queued' }, { id: 'bad', state: 'nope' }] }, 202));
    expect(await postExternalRequests(['t1'], 'pl1')).toEqual({
      ok: true,
      data: [{ id: 'r1', trackId: 't1', state: 'queued' }],
    });
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(`${BASE}/v1/requests?${AUTH}`);
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
    expect(JSON.parse(init.body)).toEqual({ trackIds: ['t1'], playlistId: 'pl1' });

    mockFetch.mockReturnValueOnce(answer({ requests: [] }, 202));
    await postExternalRequests(['t1']);
    expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({ trackIds: ['t1'] });

    mockFetch.mockReturnValueOnce(answer({ error: 'quota' }, 429));
    expect(await postExternalRequests(['t1'])).toEqual({ ok: false, error: 'quota' });

    mockFetch.mockReturnValueOnce(answer({ requests: [{ id: 'r1', trackId: 't1', state: 'done', libraryTrackId: 's9' }] }));
    expect(await getExternalRequests(['r1', 'r2'])).toEqual([{ id: 'r1', trackId: 't1', state: 'done', libraryTrackId: 's9' }]);
    expect(mockFetch.mock.calls[3][0]).toBe(`${BASE}/v1/requests?${AUTH}&ids=r1%2Cr2`);
    mockFetch.mockReturnValueOnce(answer({}, 500));
    expect(await getExternalRequests(['r1'])).toBeNull();
  });
});

describe('mapping onto the queue', () => {
  const track = { id: 't1', title: 'T', artist: 'A', album: 'Al', durationSec: 200, coverUrl: 'https://c/x.jpg' };

  it('prefixes the id, carries the cover URL and no library ids', () => {
    expect(toExternalChild(track)).toEqual({
      id: 'ext:t1',
      isDir: false,
      title: 'T',
      artist: 'A',
      album: 'Al',
      duration: 200,
      coverArt: 'https://c/x.jpg',
    });
  });

  it('plays the library song when the source or a finished request names one', () => {
    expect(toPlayableChild(track).id).toBe('ext:t1');
    expect(toPlayableChild({ ...track, libraryTrackId: 's1' }).id).toBe('s1');
    expect(toPlayableChild(track, { id: 'r', trackId: 't1', state: 'done', libraryTrackId: 's2' }).id).toBe('s2');
    expect(toPlayableChild(track, { id: 'r', trackId: 't1', state: 'working' }).id).toBe('ext:t1');
  });
});

describe('mergeExternalSearch', () => {
  const lib = (id: string) => ({ id, title: id, isDir: false }) as Child;
  const libAlbum = (id: string) => ({ id, name: id }) as AlbumID3;

  it('keeps unlinked items external, drops linked ones already shown, fetches the rest', async () => {
    (getSong as jest.Mock).mockImplementation(async (id: string) => (id === 's2' ? lib('s2') : null));
    (getAlbum as jest.Mock).mockImplementation(async (id: string) => libAlbum(id));
    const merged = await mergeExternalSearch(
      {
        tracks: [
          { id: 't1', title: 'T1', artist: 'A' },
          { id: 't2', title: 'T2', artist: 'A', libraryTrackId: 's1' },
          { id: 't3', title: 'T3', artist: 'A', libraryTrackId: 's2' },
          { id: 't4', title: 'T4', artist: 'A', libraryTrackId: 's2' },
          { id: 't5', title: 'T5', artist: 'A', libraryTrackId: 'gone' },
        ],
        albums: [
          { id: 'a1', title: 'A1', artist: 'A' },
          { id: 'a2', title: 'A2', artist: 'A', libraryAlbumId: 'al1' },
          { id: 'a3', title: 'A3', artist: 'A', libraryAlbumId: 'al2' },
        ],
        artists: [{ id: 'r1', name: 'R' }],
      },
      { songs: [lib('s1')], albums: [libAlbum('al1')], artists: [] },
      ['search', 'albums', 'artists'],
    );
    expect(merged.external.tracks.map((t) => t.id)).toEqual(['t1']);
    expect(merged.external.albums.map((a) => a.id)).toEqual(['a1']);
    expect(merged.external.artists).toHaveLength(1);
    expect(merged.library.songs.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(merged.library.albums.map((a) => a.id)).toEqual(['al1', 'al2']);
    expect(getSong).toHaveBeenCalledTimes(2);
    expect(getAlbum).toHaveBeenCalledTimes(1);
  });

  it('hides albums and artists the source cannot open', async () => {
    const merged = await mergeExternalSearch(
      { tracks: [], albums: [{ id: 'a1', title: 'A1', artist: 'A' }], artists: [{ id: 'r1', name: 'R' }] },
      { songs: [], albums: [], artists: [] },
      ['search'],
    );
    expect(merged.external).toEqual({ tracks: [], albums: [], artists: [] });
  });
});
