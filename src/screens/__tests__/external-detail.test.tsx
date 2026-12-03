jest.mock('../../store/persistence/kvStorage', () =>
  require('../../store/persistence/__mocks__/kvStorage'),
);
let mockId = 'a1';
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: mockId }),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock('expo-router/react-navigation', () => {
  const React = require('react');
  return { HeaderHeightContext: React.createContext(0) };
});
jest.mock('../../components/BottomChrome', () => ({ BottomChrome: () => null }));
jest.mock('../../components/CachedImage', () => ({ CachedImage: () => null }));
jest.mock('../../components/GradientBackground', () => ({
  GradientBackground: ({ children }: { children: React.ReactNode }) => children,
}));
const mockPlayExternalTrack = jest.fn();
const mockOpenAlbum = jest.fn();
jest.mock('../../components/ExternalRows', () => {
  const { Text } = require('react-native');
  const React = require('react');
  return {
    ExternalTrackRow: ({ track }: { track: { title: string } }) => React.createElement(Text, null, track.title),
    ExternalEntityRow: ({ title, onPress }: { title: string; onPress?: () => void }) =>
      React.createElement(Text, { onPress, testID: `entity:${title}` }, title),
    playExternalTrack: (...a: unknown[]) => mockPlayExternalTrack(...a),
    useOpenExternalAlbum: () => mockOpenAlbum,
  };
});
const mockGetAlbum = jest.fn();
const mockGetArtist = jest.fn();
jest.mock('../../services/externalSourceService', () => ({
  getExternalAlbum: (...a: unknown[]) => mockGetAlbum(...a),
  getExternalArtist: (...a: unknown[]) => mockGetArtist(...a),
}));

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { ExternalAlbumScreen, ExternalArtistScreen } from '../external-detail';
import { addToPlaylistStore } from '../../store/addToPlaylistStore';
import { externalSourceStore } from '../../store/externalSourceStore';

const t1 = { id: 't1', title: 'One', artist: 'A' };
const t2 = { id: 't2', title: 'Two', artist: 'A', libraryTrackId: 's2' };
const t3 = { id: 't3', title: 'Three', artist: 'A' };

beforeEach(() => {
  mockPlayExternalTrack.mockClear();
  addToPlaylistStore.getState().hide();
  externalSourceStore.setState({
    baseUrl: 'https://ext.example.com',
    source: { name: 'Src', features: ['albums', 'request'] },
    requests: { t3: { id: 'r3', trackId: 't3', state: 'working', title: 'Three' } },
  });
});

describe('ExternalAlbumScreen', () => {
  it('loads the album, plays it and adds only the tracks not yet in or on their way to the library', async () => {
    mockGetAlbum.mockResolvedValue({ id: 'a1', title: 'Album', artist: 'A', year: 2020, tracks: [t1, t2, t3] });
    render(<ExternalAlbumScreen />);
    expect(await screen.findByText('Album')).toBeTruthy();
    expect(screen.getByText('A · 2020')).toBeTruthy();
    expect(screen.getByText('From Src')).toBeTruthy();
    expect(screen.getByText('Two')).toBeTruthy();
    fireEvent.press(screen.getByText('Play all'));
    expect(mockPlayExternalTrack).toHaveBeenCalledWith(t1, [t1, t2, t3]);
    fireEvent.press(screen.getByText('Add album to library'));
    expect(addToPlaylistStore.getState().target).toMatchObject({ type: 'external', tracks: [t1], title: 'Album' });
  });

  it('shows an error state when the source cannot load it', async () => {
    mockGetAlbum.mockResolvedValue(null);
    render(<ExternalAlbumScreen />);
    expect(await screen.findByText("Couldn't load this from the external source")).toBeTruthy();
  });
});

describe('ExternalArtistScreen', () => {
  it('shows top songs and albums; albums open only when the source can open them', async () => {
    mockId = 'r1';
    const album = { id: 'xa', title: 'Ext Album', artist: 'R' };
    const linked = { id: 'xb', title: 'Lib Album', artist: 'R', libraryAlbumId: 'al1' };
    mockGetArtist.mockResolvedValue({ id: 'r1', name: 'Artist', topTracks: [t1], albums: [album, linked] });
    const r = render(<ExternalArtistScreen />);
    expect(await screen.findByText('Artist')).toBeTruthy();
    expect(screen.getByText('Top Songs')).toBeTruthy();
    fireEvent.press(screen.getByText('Play all'));
    expect(mockPlayExternalTrack).toHaveBeenCalledWith(t1, [t1]);
    screen.getByTestId('entity:Ext Album').props.onPress();
    expect(mockOpenAlbum).toHaveBeenCalledWith(album);
    r.unmount();

    externalSourceStore.setState({ source: { name: 'Src', features: [] } });
    render(<ExternalArtistScreen />);
    await screen.findByText('Artist');
    expect(screen.getByTestId('entity:Ext Album').props.onPress).toBeUndefined();
    expect(screen.getByTestId('entity:Lib Album').props.onPress).toBeDefined();
  });
});
