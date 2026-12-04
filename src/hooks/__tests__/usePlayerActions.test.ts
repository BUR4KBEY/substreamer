jest.mock('../../services/playerService', () => ({
  clearQueue: jest.fn(),
  seekTo: jest.fn(),
  skipToTrack: jest.fn(),
}));
const mockConfirm = jest.fn();
jest.mock('../useThemedAlert', () => ({ useThemedAlert: () => ({ confirm: mockConfirm }) }));

import { renderHook } from '@testing-library/react-native';

import { seekTo, skipToTrack } from '../../services/playerService';
import { createShareStore } from '../../store/createShareStore';
import { moreOptionsStore } from '../../store/moreOptionsStore';
import { playerStore } from '../../store/playerStore';
import { usePlayerActions } from '../usePlayerActions';

const song = (id: string) => ({ id, title: id, isDir: false });

describe('usePlayerActions.handleShareQueue', () => {
  beforeEach(() => createShareStore.getState().hide());

  it('shares only the server songs of a mixed queue', () => {
    playerStore.setState({ queue: [song('s1'), song('ext:t1'), song('s2')] });
    const { result } = renderHook(() => usePlayerActions({ source: 'player-phone-portrait' }));
    result.current.handleShareQueue();
    expect(createShareStore.getState()).toMatchObject({ visible: true, songIds: ['s1', 's2'] });
  });

  it('opens nothing for a queue of external tracks only', () => {
    playerStore.setState({ queue: [song('ext:t1')] });
    const { result } = renderHook(() => usePlayerActions({ source: 'player-phone-portrait' }));
    result.current.handleShareQueue();
    expect(createShareStore.getState().visible).toBe(false);
    result.current.handleClearQueue();
    expect(mockConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ destructive: true }));
  });
});

describe('usePlayerActions — the other handlers', () => {
  it('seeks, skips, opens the options with its source and confirms a clear', () => {
    const onClearConfirmed = jest.fn();
    const { result } = renderHook(() =>
      usePlayerActions({ source: 'player-tablet-portrait', onClearConfirmed }),
    );
    result.current.handleSeek(12);
    expect(seekTo).toHaveBeenCalledWith(12);
    result.current.handleQueueItemPress(2);
    expect(skipToTrack).toHaveBeenCalledWith(2);
    result.current.handleQueueItemLongPress(song('ext:t1'));
    expect(moreOptionsStore.getState()).toMatchObject({ source: 'player-tablet-portrait', entity: { type: 'song' } });
    result.current.handleClearQueue();
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ onConfirm: onClearConfirmed }));
  });
});
