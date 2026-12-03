import { useCallback, useEffect, useRef } from 'react';

import { getDb } from '../store/persistence/db';
import { favoritesStore } from '../store/favoritesStore';
import { musicCacheStore } from '../store/musicCacheStore';
import { listAllStarredAlbums, starredAlbumsPage, starredItemOf } from '../db/repository/favorites';
import { useKeysetList } from '../hooks/useKeysetList';
import { useLoadedRows } from '../hooks/useLoadedRows';
import { albumFilterFields, rankByRelevance } from '../services/searchService';
import type { Cursor } from '../db/repository/core';
import type { AlbumID3 } from '../services/subsonicService';
import { AlbumListView, albumIdentity, type AlbumLayout } from './AlbumListView';

const PAGE = 120;

export interface StarredAlbumListProps {
  layout?: AlbumLayout;
  downloadedOnly: boolean;
  includePartial: boolean;
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  refreshing?: boolean;
  emptyMessage?: string;
  emptySubtitle?: string;
  emptyIcon?: React.ComponentProps<typeof AlbumListView>['emptyIcon'];
  contentInsetTop?: number;
  /** The header filter text: '' pages the list; otherwise the whole set, best match first. */
  query?: string;
}

/** The Favourites tab's album list — see `StarredSongList` for the shape. */
export function StarredAlbumList({
  layout = 'list',
  downloadedOnly,
  includePartial,
  loading = false,
  error = null,
  onRefresh,
  refreshing = false,
  emptyMessage,
  emptySubtitle,
  emptyIcon,
  contentInsetTop = 0,
  query = '',
}: StarredAlbumListProps) {
  const version = favoritesStore((s) => s.version);
  // See `StarredSongList` — `downloadedOnly` narrows the SQL, and SQL has no Zustand
  // subscription, so a completing download must reach this list through `revision`.
  const revision = musicCacheStore((s) => s.revision);

  const loadPage = useCallback(
    async (cursor: Cursor | null) => {
      const db = getDb();
      if (!db) return { rows: [] as AlbumID3[], nextCursor: null };
      const page = await starredAlbumsPage(db, {
        cursor,
        limit: PAGE,
        downloadedOnly,
        includePartial,
      });
      return { rows: page.rows.map((e) => e.item), nextCursor: page.nextCursor };
    },
    [downloadedOnly, includePartial],
  );

  const { rows, initialLoading, loadMore, reload } = useKeysetList<AlbumID3>(loadPage);

  const seenRef = useRef(`${version}:${revision}`);
  const changeKey = `${version}:${revision}`;
  useEffect(() => {
    if (changeKey === seenRef.current) return;
    seenRef.current = changeKey;
    reload();
  }, [changeKey, reload]);

  const searched = useLoadedRows(async () => {
    const db = getDb();
    if (!query || !db) return [];
    const all = await listAllStarredAlbums(db, { downloadedOnly, includePartial });
    return rankByRelevance(all.map(starredItemOf), query, albumFilterFields);
  }, `${query}:${downloadedOnly}:${includePartial}:${changeKey}`);

  return (
    <AlbumListView
      items={query ? searched.rows : rows}
      toAlbum={albumIdentity}
      layout={layout}
      loading={(query ? searched.loading : initialLoading) || loading}
      error={error}
      onRefresh={onRefresh}
      refreshing={refreshing}
      onEndReached={query ? undefined : loadMore}
      emptyMessage={emptyMessage}
      emptySubtitle={emptySubtitle}
      emptyIcon={emptyIcon}
      scrollToTopTrigger={`${downloadedOnly}:${query}`}
      contentInsetTop={contentInsetTop}
    />
  );
}
