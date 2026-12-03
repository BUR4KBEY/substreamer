jest.mock('../../store/persistence/kvStorage', () => require('../../store/persistence/__mocks__/kvStorage'));
jest.mock('../FilterBar', () => ({ FilterBar: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { BottomTabHeaderProps } from 'expo-router/js-tabs';

import { listFilterStore } from '../../store/listFilterStore';
import { searchStore } from '../../store/searchStore';
import { SearchableHeader } from '../SearchableHeader';

const header = (routeName: string) => (
  <SearchableHeader {...({ route: { name: routeName } } as unknown as BottomTabHeaderProps)} />
);

beforeEach(() => {
  listFilterStore.setState({
    query: { library: '', favorites: '' },
    segment: { library: 'albums', favorites: 'songs' },
  });
  searchStore.getState().clear();
});

describe('SearchableHeader — Library and Favorites filter the list on screen', () => {
  it('names the segment it filters and follows segment switches', () => {
    render(header('library'));
    expect(screen.getByPlaceholderText('Filter albums')).toBeTruthy();
    act(() => listFilterStore.getState().setSegment('library', 'playlists'));
    expect(screen.getByPlaceholderText('Filter playlists')).toBeTruthy();
  });

  it('writes its own tab text and never opens the global results', () => {
    render(header('favorites'));
    fireEvent.changeText(screen.getByPlaceholderText('Filter songs'), 'jazz');
    expect(listFilterStore.getState().query).toEqual({ library: '', favorites: 'jazz' });
    expect(searchStore.getState()).toMatchObject({ query: '', isOverlayVisible: false });
  });

  it('keeps each tab and the global search apart', () => {
    act(() => {
      listFilterStore.getState().setQuery('library', 'rock');
      searchStore.getState().setQuery('pop');
    });
    const { unmount } = render(header('library'));
    expect(screen.getByDisplayValue('rock')).toBeTruthy();
    unmount();
    render(header('index'));
    expect(screen.getByDisplayValue('pop')).toBeTruthy();
  });

  it('stays the global search on the other tabs', () => {
    render(header('index'));
    fireEvent.changeText(screen.getByPlaceholderText('Search...'), 'jazz');
    expect(searchStore.getState()).toMatchObject({ query: 'jazz', isOverlayVisible: true });
    expect(listFilterStore.getState().query).toEqual({ library: '', favorites: '' });
  });
});
