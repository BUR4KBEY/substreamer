import { useCallback, useEffect, useRef } from 'react';

import { getDb } from '../store/persistence/db';
import { favoritesStore } from '../store/favoritesStore';
import { listAllStarredArtists, starredArtistsPage, starredItemOf } from '../db/repository/favorites';
import { useKeysetList } from '../hooks/useKeysetList';
import { useLoadedRows } from '../hooks/useLoadedRows';
import { rankByRelevance } from '../services/searchService';
import type { Cursor } from '../db/repository/core';
import type { ArtistID3 } from '../services/subsonicService';
import { ArtistListView, artistIdentity, type ArtistLayout } from './ArtistListView';

const PAGE = 120;

export interface StarredArtistListProps {
  layout?: ArtistLayout;
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  refreshing?: boolean;
  emptyMessage?: string;
  emptySubtitle?: string;
  emptyIcon?: React.ComponentProps<typeof ArtistListView>['emptyIcon'];
  contentInsetTop?: number;
  /** The header filter text: '' pages the list; otherwise the whole set, best match first. */
  query?: string;
}

/** The Favourites tab's artist list — see `StarredSongList` for the shape.
 *
 *  Takes no downloaded filter: artists cannot be downloaded, so the Favourites tab
 *  hides the Artists segment under that filter rather than narrowing this list. */
export function StarredArtistList({
  layout = 'list',
  loading = false,
  error = null,
  onRefresh,
  refreshing = false,
  emptyMessage,
  emptySubtitle,
  emptyIcon,
  contentInsetTop = 0,
  query = '',
}: StarredArtistListProps) {
  const version = favoritesStore((s) => s.version);

  const loadPage = useCallback(async (cursor: Cursor | null) => {
    const db = getDb();
    if (!db) return { rows: [] as ArtistID3[], nextCursor: null };
    const page = await starredArtistsPage(db, { cursor, limit: PAGE });
    return { rows: page.rows.map((e) => e.item), nextCursor: page.nextCursor };
  }, []);

  const { rows, initialLoading, loadMore, reload } = useKeysetList<ArtistID3>(loadPage);

  const seenVersionRef = useRef(version);
  useEffect(() => {
    if (version === seenVersionRef.current) return;
    seenVersionRef.current = version;
    reload();
  }, [version, reload]);

  const searched = useLoadedRows(async () => {
    const db = getDb();
    if (!query || !db) return [];
    const all = await listAllStarredArtists(db);
    return rankByRelevance(all.map(starredItemOf), query, (a) => [a.name]);
  }, `${query}:${version}`);

  return (
    <ArtistListView
      items={query ? searched.rows : rows}
      toArtist={artistIdentity}
      layout={layout}
      loading={(query ? searched.loading : initialLoading) || loading}
      error={error}
      onRefresh={onRefresh}
      refreshing={refreshing}
      onEndReached={query ? undefined : loadMore}
      emptyMessage={emptyMessage}
      emptySubtitle={emptySubtitle}
      emptyIcon={emptyIcon}
      contentInsetTop={contentInsetTop}
      scrollToTopTrigger={query}
    />
  );
}
