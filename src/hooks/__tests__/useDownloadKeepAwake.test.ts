import { act, renderHook } from '@testing-library/react-native';

const mockActivate = jest.fn((_tag: string) => Promise.resolve());
const mockDeactivate = jest.fn((_tag: string) => Promise.resolve());

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: (tag: string) => mockActivate(tag),
  deactivateKeepAwake: (tag: string) => mockDeactivate(tag),
}));

jest.mock('../../store/persistence/kvStorage', () => require('../../store/persistence/__mocks__/kvStorage'));

import { musicCacheStore, type DownloadQueueItem } from '../../store/musicCacheStore';
import { offlineModeStore } from '../../store/offlineModeStore';
import { storageLimitStore } from '../../store/storageLimitStore';
import { useDownloadKeepAwake } from '../useDownloadKeepAwake';

function queueWith(status: DownloadQueueItem['status']) {
  musicCacheStore.setState({
    downloadQueue: [{ queueId: 'q1', status } as DownloadQueueItem],
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  musicCacheStore.setState({ downloadQueue: [] });
  offlineModeStore.setState({ offlineMode: false });
  storageLimitStore.setState({ isStorageFull: false });
});

describe('useDownloadKeepAwake', () => {
  it('keeps the screen awake while items are queued online', () => {
    queueWith('queued');
    renderHook(() => useDownloadKeepAwake());
    expect(mockActivate).toHaveBeenCalledWith('downloads');
  });

  it('keeps the screen awake while an item is downloading', () => {
    queueWith('downloading');
    renderHook(() => useDownloadKeepAwake());
    expect(mockActivate).toHaveBeenCalledWith('downloads');
  });

  it('does not hold the screen on for a queue parked by offline mode', () => {
    queueWith('queued');
    offlineModeStore.setState({ offlineMode: true });
    renderHook(() => useDownloadKeepAwake());
    expect(mockActivate).not.toHaveBeenCalled();
    expect(mockDeactivate).toHaveBeenCalledWith('downloads');
  });

  it('does not hold the screen on for a queue parked by a full storage budget', () => {
    queueWith('queued');
    storageLimitStore.setState({ isStorageFull: true });
    renderHook(() => useDownloadKeepAwake());
    expect(mockActivate).not.toHaveBeenCalled();
  });

  it('releases on going offline and re-acquires on coming back', () => {
    queueWith('queued');
    renderHook(() => useDownloadKeepAwake());
    expect(mockActivate).toHaveBeenCalledTimes(1);

    act(() => { offlineModeStore.setState({ offlineMode: true }); });
    expect(mockDeactivate).toHaveBeenCalledWith('downloads');

    act(() => { offlineModeStore.setState({ offlineMode: false }); });
    expect(mockActivate).toHaveBeenCalledTimes(2);
  });

  it('does nothing with an empty queue', () => {
    renderHook(() => useDownloadKeepAwake());
    expect(mockActivate).not.toHaveBeenCalled();
  });
});
