jest.mock('../persistence/kvStorage', () => require('../persistence/__mocks__/kvStorage'));

// Explicit factory mock (not automock): searchService's transitive imports pull
// in the SQLite layer, which the automock can't shape cleanly here.
const mockSearchLibrary = jest.fn();
jest.mock('../../services/searchService', () => ({
  searchLibrary: (...a: unknown[]) => mockSearchLibrary(...a),
}));
const mockSearchExternal = jest.fn();
const mockMergeExternalSearch = jest.fn();
jest.mock('../../services/externalSourceService', () => ({
  searchExternal: (...a: unknown[]) => mockSearchExternal(...a),
  mergeExternalSearch: (...a: unknown[]) => mockMergeExternalSearch(...a),
}));

import { connectivityStore } from '../connectivityStore';
import { externalSourceStore } from '../externalSourceStore';
import { offlineModeStore } from '../offlineModeStore';

import { searchStore } from '../searchStore';

beforeEach(() => {
  mockSearchLibrary.mockReset();
  searchStore.getState().clear();
  mockSearchLibrary.mockResolvedValue({ albums: [], artists: [], songs: [] });
});

describe('searchStore', () => {
  describe('setQuery', () => {
    it('updates query text', () => {
      searchStore.getState().setQuery('radiohead');
      expect(searchStore.getState().query).toBe('radiohead');
    });
  });

  describe('performSearch — empty query', () => {
    it('clears results and does not call the search service', async () => {
      searchStore.setState({ query: '   ' });
      await searchStore.getState().performSearch();
      expect(mockSearchLibrary).not.toHaveBeenCalled();
      expect(searchStore.getState().results).toEqual({
        albums: [],
        artists: [],
        songs: [],
      });
    });
  });

  describe('performSearch', () => {
    it('delegates to searchLibrary (with a stale-check) and stores results', async () => {
      const results = {
        albums: [{ id: 'a1', name: 'Album' }],
        artists: [{ id: 'ar1', name: 'Artist' }],
        songs: [{ id: 's1', title: 'Song' }],
      };
      mockSearchLibrary.mockResolvedValue(results as any);
      searchStore.setState({ query: 'test' });

      await searchStore.getState().performSearch();

      expect(mockSearchLibrary).toHaveBeenCalledWith(
        'test',
        expect.objectContaining({
          shouldAbort: expect.any(Function),
          onLocalResults: expect.any(Function),
        }),
      );
      expect(searchStore.getState().results).toEqual(results);
      expect(searchStore.getState().loading).toBe(false);
    });

    it('renders local results immediately via onLocalResults, ahead of the merged final', async () => {
      const local = { albums: [], artists: [], songs: [{ id: 'loc', title: 'Local' }] };
      const merged = {
        albums: [],
        artists: [],
        songs: [{ id: 'loc', title: 'Local' }, { id: 'srv', title: 'Server' }],
      };
      mockSearchLibrary.mockImplementation(async (_q: string, opts: any) => {
        opts.onLocalResults(local); // partial-sync path surfaces local first
        return merged;
      });
      searchStore.setState({ query: 'test' });
      const seen: string[][] = [];
      const unsub = searchStore.subscribe((s) => seen.push(s.results.songs.map((x: any) => x.id)));
      await searchStore.getState().performSearch();
      unsub();
      expect(seen).toContainEqual(['loc']); // local surfaced before the merge
      expect(searchStore.getState().results).toEqual(merged);
    });

    it('sets error on failure', async () => {
      mockSearchLibrary.mockRejectedValue(new Error('Network error'));
      searchStore.setState({ query: 'test' });

      await searchStore.getState().performSearch();

      expect(searchStore.getState().error).toBe('Network error');
      expect(searchStore.getState().loading).toBe(false);
    });

    it('sets generic error for non-Error throws', async () => {
      mockSearchLibrary.mockRejectedValue('string');
      searchStore.setState({ query: 'test' });
      await searchStore.getState().performSearch();
      expect(searchStore.getState().error).toBe('Search failed');
    });

    it('reconciles ratings from search results', async () => {
      const results = {
        albums: [{ id: 'a1', name: 'Album', userRating: 4 }],
        artists: [{ id: 'ar1', name: 'Artist' }],
        songs: [{ id: 's1', title: 'Song', userRating: 5 }],
      };
      mockSearchLibrary.mockResolvedValue(results as any);
      searchStore.setState({ query: 'test' });

      const { ratingStore } = require('../ratingStore');
      const reconcileSpy = jest.spyOn(ratingStore.getState(), 'reconcileRatings');

      await searchStore.getState().performSearch();

      expect(reconcileSpy).toHaveBeenCalledWith([
        { id: 'a1', serverRating: 4 },
        { id: 'ar1', serverRating: 0 },
        { id: 's1', serverRating: 5 },
      ]);
      reconcileSpy.mockRestore();
    });

    it('ignores a stale response when the query changed mid-flight', async () => {
      // searchLibrary resolves for the ORIGINAL query, but the user has since
      // typed further — the store must not overwrite state with the stale hit.
      mockSearchLibrary.mockResolvedValue({
        albums: [],
        artists: [],
        songs: [{ id: 's1', title: 'Stale' }],
      } as any);
      searchStore.setState({ query: 'old' });
      const p = searchStore.getState().performSearch();
      searchStore.setState({ query: 'new' });
      await p;
      expect(searchStore.getState().results.songs).toEqual([]);
    });
  });

  describe('overlay and header', () => {
    it('showOverlay sets isOverlayVisible', () => {
      searchStore.getState().showOverlay();
      expect(searchStore.getState().isOverlayVisible).toBe(true);
    });

    it('hideOverlay clears isOverlayVisible', () => {
      searchStore.setState({ isOverlayVisible: true });
      searchStore.getState().hideOverlay();
      expect(searchStore.getState().isOverlayVisible).toBe(false);
    });

    it('setHeaderHeight updates height', () => {
      searchStore.getState().setHeaderHeight(64);
      expect(searchStore.getState().headerHeight).toBe(64);
    });
  });

  describe('clear', () => {
    it('resets all search state', () => {
      searchStore.setState({
        query: 'test',
        results: { albums: [{ id: 'a1' }] as any, artists: [], songs: [] },
        loading: true,
        error: 'err',
        isOverlayVisible: true,
      });
      searchStore.getState().clear();
      const state = searchStore.getState();
      expect(state.query).toBe('');
      expect(state.results).toEqual({ albums: [], artists: [], songs: [] });
      expect(state.loading).toBe(false);
      expect(state.error).toBeNull();
      expect(state.isOverlayVisible).toBe(false);
    });
  });
});

describe('searchStore — external source', () => {
  const local = { albums: [], artists: [], songs: [{ id: 's1', title: 'Local', isDir: false }] };
  const external = {
    tracks: [{ id: 't1', title: 'Ext', artist: 'A' }],
    albums: [],
    artists: [],
  };

  beforeEach(() => {
    mockSearchExternal.mockReset();
    mockMergeExternalSearch.mockReset();
    mockMergeExternalSearch.mockImplementation(async (ext, lib) => ({ library: lib, external: ext }));
    mockSearchLibrary.mockResolvedValue(local);
    externalSourceStore.setState({
      baseUrl: 'https://ext.example.com',
      source: { name: 'Src', features: ['search'] },
    });
    offlineModeStore.setState({ offlineMode: false });
    connectivityStore.setState({ hasConnection: true });
  });

  afterEach(() => {
    externalSourceStore.setState({ baseUrl: null, source: null });
  });

  it('is never asked when unset, without `search`, offline or without a connection', async () => {
    const cases: Array<() => void> = [
      () => externalSourceStore.setState({ baseUrl: null, source: null }),
      () => externalSourceStore.setState({ source: null }),
      () => externalSourceStore.setState({ source: { name: 'Src', features: ['stream'] } }),
      () => offlineModeStore.setState({ offlineMode: true }),
      () => connectivityStore.setState({ hasConnection: false }),
    ];
    for (const apply of cases) {
      apply();
      searchStore.setState({ query: 'q' });
      await searchStore.getState().performSearch();
      expect(searchStore.getState()).toMatchObject({ externalResults: null, externalLoading: false });
      externalSourceStore.setState({ baseUrl: 'https://ext.example.com', source: { name: 'Src', features: ['search'] } });
      offlineModeStore.setState({ offlineMode: false });
      connectivityStore.setState({ hasConnection: true });
    }
    expect(mockSearchExternal).not.toHaveBeenCalled();
  });

  it('shows library results first, then merges the external answer', async () => {
    let answer!: (v: typeof external) => void;
    mockSearchExternal.mockReturnValue(new Promise((r) => { answer = r; }));
    searchStore.setState({ query: 'q' });
    const done = searchStore.getState().performSearch();
    await new Promise(setImmediate);
    expect(searchStore.getState()).toMatchObject({ results: local, loading: false, externalLoading: true });

    answer(external);
    await done;
    expect(mockMergeExternalSearch).toHaveBeenCalledWith(external, local, ['search']);
    expect(searchStore.getState()).toMatchObject({ externalResults: external, externalLoading: false });
  });

  it('a failed external search leaves the library results alone', async () => {
    mockSearchExternal.mockResolvedValue(null);
    searchStore.setState({ query: 'q' });
    await searchStore.getState().performSearch();
    expect(searchStore.getState()).toMatchObject({ results: local, externalResults: null, externalLoading: false });
    expect(mockMergeExternalSearch).not.toHaveBeenCalled();
  });

  it('drops a superseded external answer', async () => {
    mockSearchExternal.mockImplementation(async () => {
      searchStore.setState({ query: 'newer' });
      return external;
    });
    searchStore.setState({ query: 'q' });
    await searchStore.getState().performSearch();
    expect(mockMergeExternalSearch).not.toHaveBeenCalled();
    expect(searchStore.getState().externalResults).toBeNull();
  });

  it('drops a merge that finishes after a newer query', async () => {
    mockSearchExternal.mockResolvedValue(external);
    mockMergeExternalSearch.mockImplementation(async (ext, lib) => {
      searchStore.setState({ query: 'newer' });
      return { library: lib, external: ext };
    });
    searchStore.setState({ query: 'q' });
    await searchStore.getState().performSearch();
    expect(searchStore.getState().externalResults).toBeNull();
  });

  it('a library failure ends the external spinner too', async () => {
    mockSearchExternal.mockResolvedValue(external);
    mockSearchLibrary.mockRejectedValue(new Error('db'));
    searchStore.setState({ query: 'q' });
    await searchStore.getState().performSearch();
    expect(searchStore.getState()).toMatchObject({ error: 'db', externalLoading: false });
  });
});
