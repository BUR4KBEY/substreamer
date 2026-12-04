import Ionicons from '@react-native-vector-icons/ionicons/static';
import { useRouter } from 'expo-router';
import { memo, useCallback } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { CachedImage } from './CachedImage';
import { useTheme } from '../hooks/useTheme';
import { toPlayableChild } from '../services/externalSourceService';
import { playTrack } from '../services/playerService';
import { addToPlaylistStore } from '../store/addToPlaylistStore';
import {
  externalSourceStore,
  hasExternalFeature,
  isPendingRequest,
} from '../store/externalSourceStore';
import { moreOptionsStore } from '../store/moreOptionsStore';
import { playerStore } from '../store/playerStore';
import { type ExternalAlbum, type ExternalTrack } from '../types/externalSource';
import { formatTrackDuration } from '../utils/formatters';

/** Play `track` with `context` (the list it was tapped in) as the queue. */
export function playExternalTrack(track: ExternalTrack, context: readonly ExternalTrack[]): void {
  const { requests } = externalSourceStore.getState();
  const queue = (context.length > 0 ? context : [track]).map((t) => toPlayableChild(t, requests[t.id]));
  void playTrack(toPlayableChild(track, requests[track.id]), queue);
}

/** Open an external album: the library album when the source says it is in the library. */
export function useOpenExternalAlbum(): (album: ExternalAlbum) => void {
  const router = useRouter();
  return useCallback(
    (album: ExternalAlbum) =>
      router.push(
        album.libraryAlbumId
          ? `/album/${album.libraryAlbumId}`
          : `/external-album/${encodeURIComponent(album.id)}`,
      ),
    [router],
  );
}

/**
 * One external track. Tap plays it (as the library song when the source says it is in the
 * library); long press opens the queue options. The trailing slot shows the add-to-library
 * state: an add button, a spinner while the request is queued or working, the server's
 * message when it failed, or a check once the song is in the library.
 */
export const ExternalTrackRow = memo(function ExternalTrackRow({
  track,
  context,
}: {
  track: ExternalTrack;
  /** The list the row belongs to, played as the queue on tap. */
  context: readonly ExternalTrack[];
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const request = externalSourceStore((s) => s.requests[track.id]);
  const canRequest = externalSourceStore((s) => hasExternalFeature(s, 'request'));
  const playableId = toPlayableChild(track, request).id;
  const isActive = playerStore((s) => s.currentTrack?.id === playableId);

  const inLibrary = Boolean(track.libraryTrackId) || request?.state === 'done';
  const pending = isPendingRequest(request);
  const failed = request?.state === 'failed';

  const handlePress = useCallback(() => playExternalTrack(track, context), [track, context]);
  const handleLongPress = useCallback(() => {
    const { requests } = externalSourceStore.getState();
    moreOptionsStore.getState().show({ type: 'song', item: toPlayableChild(track, requests[track.id]) });
  }, [track]);
  const handleAdd = useCallback(() => {
    addToPlaylistStore.getState().showExternal({
      tracks: [track],
      title: track.title,
      artist: track.artist,
      coverUrl: track.coverUrl,
    });
  }, [track]);

  const titleColor = isActive ? colors.primary : colors.textPrimary;

  return (
    <Pressable
      onPress={handlePress}
      onLongPress={handleLongPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <CachedImage coverArtId={track.coverUrl} size={150} style={styles.cover} resizeMode="cover" />
      <View style={styles.text}>
        <Text style={[styles.title, { color: titleColor }]} numberOfLines={1}>
          {track.title}
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>
          {track.artist || t('unknownArtist')}
          {track.durationSec != null ? `  ·  ${formatTrackDuration(track.durationSec)}` : ''}
        </Text>
        {failed && (
          <Text style={[styles.subtitle, { color: colors.red }]} numberOfLines={2}>
            {request?.message || t('addToLibraryFailedShort')}
          </Text>
        )}
        {pending && request?.message ? (
          <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>
            {request.message}
          </Text>
        ) : null}
      </View>
      {inLibrary ? (
        <Ionicons
          name="checkmark-circle"
          size={22}
          color={colors.primary}
          accessibilityLabel={t('inYourLibrary')}
        />
      ) : pending ? (
        <ActivityIndicator
          size="small"
          color={colors.primary}
          accessibilityLabel={request?.state === 'working' ? t('addingToLibrary') : t('queued')}
        />
      ) : canRequest ? (
        <Pressable
          onPress={handleAdd}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={failed ? t('retry') : t('addToLibrary')}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Ionicons
            name={failed ? 'refresh-circle-outline' : 'add-circle-outline'}
            size={24}
            color={failed ? colors.red : colors.primary}
          />
        </Pressable>
      ) : null}
    </Pressable>
  );
});

/** An external album or artist: cover, name, subtitle; tap opens it. */
export const ExternalEntityRow = memo(function ExternalEntityRow({
  title,
  subtitle,
  coverUrl,
  round = false,
  onPress,
}: {
  title: string;
  subtitle?: string;
  coverUrl?: string;
  /** Artist rows use a round cover, like the library's artist rows. */
  round?: boolean;
  onPress?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <CachedImage
        coverArtId={coverUrl}
        size={150}
        style={[styles.cover, round && styles.round]}
        resizeMode="cover"
      />
      <View style={styles.text}>
        <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {onPress && <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 12,
  },
  pressed: {
    opacity: 0.6,
  },
  cover: {
    width: 56,
    height: 56,
    borderRadius: 8,
  },
  round: {
    borderRadius: 28,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 14,
    marginTop: 2,
  },
});
