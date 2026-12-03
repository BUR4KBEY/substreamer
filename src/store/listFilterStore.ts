import { create } from 'zustand';

/** Tabs whose header bar filters the list on screen instead of searching everything. */
export type ListFilterScope = 'library' | 'favorites';
export type ListFilterSegment = 'songs' | 'albums' | 'artists' | 'playlists';

export interface ListFilterState {
  /** The text in the header bar, per tab — kept across segment switches. */
  query: Record<ListFilterScope, string>;
  /** The segment on screen, per tab — the header names it in its placeholder. */
  segment: Record<ListFilterScope, ListFilterSegment>;
  setQuery: (scope: ListFilterScope, query: string) => void;
  setSegment: (scope: ListFilterScope, segment: ListFilterSegment) => void;
}

export const listFilterStore = create<ListFilterState>()((set) => ({
  query: { library: '', favorites: '' },
  segment: { library: 'albums', favorites: 'songs' },
  setQuery: (scope, query) => set((s) => ({ query: { ...s.query, [scope]: query } })),
  setSegment: (scope, segment) => set((s) => ({ segment: { ...s.segment, [scope]: segment } })),
}));

/** The filter scope a tab route owns, or null for the routes that search globally. */
export const listFilterScopeOf = (routeName: string): ListFilterScope | null =>
  routeName === 'library' || routeName === 'favorites' ? routeName : null;
