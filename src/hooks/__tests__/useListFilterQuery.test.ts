import { act, renderHook } from '@testing-library/react-native';

import { listFilterStore } from '../../store/listFilterStore';
import { useListFilterQuery } from '../useListFilterQuery';

beforeEach(() => {
  jest.useFakeTimers();
  listFilterStore.setState({ query: { library: '', favorites: '' } });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useListFilterQuery', () => {
  it('applies typing after a pause, and only for its own tab', () => {
    const { result } = renderHook(() => useListFilterQuery('library'));
    act(() => listFilterStore.getState().setQuery('library', 'jaz'));
    act(() => listFilterStore.getState().setQuery('library', 'jazz'));
    expect(result.current).toBe('');
    act(() => jest.advanceTimersByTime(250));
    expect(result.current).toBe('jazz');

    act(() => listFilterStore.getState().setQuery('favorites', 'rock'));
    act(() => jest.advanceTimersByTime(250));
    expect(result.current).toBe('jazz');
  });

  it('clears at once, and treats text with nothing to match on as empty', () => {
    const { result } = renderHook(() => useListFilterQuery('favorites'));
    act(() => listFilterStore.getState().setQuery('favorites', 'rock'));
    act(() => jest.advanceTimersByTime(250));
    expect(result.current).toBe('rock');

    act(() => listFilterStore.getState().setQuery('favorites', ''));
    expect(result.current).toBe('');

    act(() => listFilterStore.getState().setQuery('favorites', ' ?! '));
    act(() => jest.advanceTimersByTime(250));
    expect(result.current).toBe('');
  });
});
