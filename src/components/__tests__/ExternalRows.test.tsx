jest.mock('../../store/persistence/kvStorage', () =>
  require('../../store/persistence/__mocks__/kvStorage'),
);
jest.mock('../CachedImage', () => ({ CachedImage: () => null }));
const mockPlayTrack = jest.fn();
jest.mock('../../services/playerService', () => ({ playTrack: (...a: unknown[]) => mockPlayTrack(...a) }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';

import { ExternalEntityRow, ExternalTrackRow, useOpenExternalAlbum } from '../ExternalRows';
import { addToPlaylistStore } from '../../store/addToPlaylistStore';
import { externalSourceStore } from '../../store/externalSourceStore';
import { moreOptionsStore } from '../../store/moreOptionsStore';

const track = { id: 't1', title: 'Ext Song', artist: 'A', durationSec: 125, coverUrl: 'https://c/1.jpg' };
const other = { id: 't2', title: 'Other', artist: 'B', libraryTrackId: 's2' };

beforeEach(() => {
  mockPlayTrack.mockClear();
  mockPush.mockClear();
  addToPlaylistStore.getState().hide();
  externalSourceStore.setState({
    baseUrl: 'https://ext.example.com',
    source: { name: 'Src', features: ['request'] },
    requests: {},
  });
});

describe('ExternalTrackRow', () => {
  it('plays the track with its list as the queue, library songs by their library id', () => {
    render(<ExternalTrackRow track={track} context={[track, other]} />);
    fireEvent.press(screen.getByText('Ext Song'));
    const [first, queue] = mockPlayTrack.mock.calls[0];
    expect(first.id).toBe('ext:t1');
    expect(queue.map((c: { id: string }) => c.id)).toEqual(['ext:t1', 's2']);
  });

  it('long press opens the song options for the playable item', () => {
    render(<ExternalTrackRow track={track} context={[]} />);
    fireEvent(screen.getByText('Ext Song'), 'longPress');
    expect(moreOptionsStore.getState().entity).toMatchObject({ type: 'song', item: { id: 'ext:t1' } });
  });

  it('add opens the add-to-library picker; hidden without the request feature', () => {
    const { unmount } = render(<ExternalTrackRow track={track} context={[]} />);
    fireEvent.press(screen.getByLabelText('Add to library'));
    expect(addToPlaylistStore.getState().target).toMatchObject({ type: 'external', tracks: [track] });
    unmount();
    externalSourceStore.setState({ source: { name: 'Src', features: [] } });
    render(<ExternalTrackRow track={track} context={[]} />);
    expect(screen.queryByLabelText('Add to library')).toBeNull();
  });

  it('shows the request state inline: working, failed with the message, done', () => {
    const r = render(<ExternalTrackRow track={track} context={[]} />);
    act(() => externalSourceStore.getState().upsertRequests([{ id: 'r', trackId: 't1', state: 'working', message: 'fetching', title: 'x' }]));
    expect(screen.getByLabelText('Adding to library')).toBeTruthy();
    expect(screen.getByText('fetching')).toBeTruthy();
    act(() => externalSourceStore.getState().upsertRequests([{ id: 'r', trackId: 't1', state: 'failed', message: 'No source', title: 'x' }]));
    expect(screen.getByText('No source')).toBeTruthy();
    expect(screen.getByLabelText('Retry')).toBeTruthy();
    act(() => externalSourceStore.getState().upsertRequests([{ id: 'r', trackId: 't1', state: 'done', libraryTrackId: 's9', title: 'x' }]));
    expect(screen.getByLabelText('In your library')).toBeTruthy();
    fireEvent.press(screen.getByText('Ext Song'));
    expect(mockPlayTrack.mock.calls[0][0].id).toBe('s9');
    r.unmount();
  });

  it('a queued request without a message shows the queued spinner; failed without one the generic copy', () => {
    render(<ExternalTrackRow track={{ ...track, durationSec: undefined, artist: '' }} context={[]} />);
    act(() => externalSourceStore.getState().upsertRequests([{ id: 'r', trackId: 't1', state: 'queued', title: 'x' }]));
    expect(screen.getByLabelText('Queued')).toBeTruthy();
    act(() => externalSourceStore.getState().upsertRequests([{ id: 'r', trackId: 't1', state: 'failed', title: 'x' }]));
    expect(screen.getByText("Couldn't add to library")).toBeTruthy();
  });
});

describe('ExternalEntityRow and useOpenExternalAlbum', () => {
  it('presses through when it has a handler', () => {
    const onPress = jest.fn();
    render(<ExternalEntityRow title="Album" subtitle="A" onPress={onPress} round />);
    fireEvent.press(screen.getByText('Album'));
    expect(onPress).toHaveBeenCalled();
  });

  it('opens the library album when linked, the external one otherwise', () => {
    const { result } = renderHook(() => useOpenExternalAlbum());
    result.current({ id: 'x/1', title: 'X', artist: 'A' });
    expect(mockPush).toHaveBeenLastCalledWith('/external-album/x%2F1');
    result.current({ id: 'x', title: 'X', artist: 'A', libraryAlbumId: 'al1' });
    expect(mockPush).toHaveBeenLastCalledWith('/album/al1');
  });
});
