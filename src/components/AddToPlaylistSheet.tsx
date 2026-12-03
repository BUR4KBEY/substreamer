import Ionicons from "@react-native-vector-icons/ionicons/static";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  runOnJS,
  Easing,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { BottomSheet } from './BottomSheet';
import { CachedImage } from './CachedImage';
import { type CoverSubject } from '../services/imageCacheService';
import { useTheme } from '../hooks/useTheme';
import { coverArtForAlbum } from '../utils/coverArtId';
import { syncCachedItemTracks } from '../services/musicCacheService';
import {
  addToPlaylist,
  createNewPlaylist,
  getAlbum,
} from '../services/subsonicService';
import {
  addToPlaylistStore,
  type AddToPlaylistTarget,
} from '../store/addToPlaylistStore';
import { musicCacheStore } from '../store/musicCacheStore';
import { fetchPlaylistDetail } from '../services/detailFetchService';
import { requestAddToLibrary } from '../services/externalRequestService';
import { refreshPlaylistLibrary } from '../services/normalizedLibrarySync';
import { getDb } from '../store/persistence/db';
import { listAllPlaylists, playlistBrowseRowToPlaylist } from '../db/repository/playlists';
import { processingOverlayStore, runWithOverlay } from '../store/processingOverlayStore';

import type { Playlist } from '../services/subsonicService';

const CONTENT_DELAY_MS = 750;
const CONTENT_ANIMATE_DURATION = 1000;
const SPINNER_HEIGHT = 48;

/**
 * Resolve the song IDs to add from a target.
 * For songs this is immediate; for albums we fetch the full track list.
 */
async function resolveSongIds(target: AddToPlaylistTarget): Promise<string[] | null> {
  if (target.type === 'song') return [target.item.id];
  if (target.type === 'queue') {
    if (target.songs.length === 0) return null;
    return target.songs.map((s) => s.id);
  }
  // External tracks are not server songs; their playlist is the source's job (see the sheet).
  if (target.type === 'external') return null;
  const full = await getAlbum(target.item.id);
  if (!full?.song?.length) return null;
  return full.song.map((s) => s.id);
}

/** What the target's cover resolves from: a song (or the queue's first) also carries its album. */
function getTargetCover(target: AddToPlaylistTarget): CoverSubject | undefined {
  if (target.type === 'song') return { coverArt: target.item.coverArt, albumId: target.item.albumId };
  if (target.type === 'album') return { coverArt: coverArtForAlbum(target.item) };
  if (target.type === 'external') return { coverArt: target.coverUrl };
  const first = target.songs[0];
  return first ? { coverArt: first.coverArt, albumId: first.albumId } : undefined;
}

function getSubtitleText(target: AddToPlaylistTarget, t: (key: string, options?: Record<string, unknown>) => string): string {
  if (target.type === 'song') {
    const title = target.item.title ?? t('unknownSong');
    const artist = target.item.artist ?? t('unknownArtist');
    return `${title} — ${artist}`;
  }
  if (target.type === 'queue') {
    const count = target.songs.length;
    return t('tracksFromQueue', { count });
  }
  if (target.type === 'external') return `${target.title} — ${target.artist || t('unknownArtist')}`;
  const name = target.item.name ?? t('unknownAlbum');
  const artist = target.item.artist ?? t('unknownArtist');
  return `${name} — ${artist}`;
}

export function AddToPlaylistSheet() {
  const visible = addToPlaylistStore((s) => s.visible);
  const target = addToPlaylistStore((s) => s.target);
  const hide = addToPlaylistStore((s) => s.hide);
  // The pickable playlists come from the normalized `playlists` table (bounded read),
  // seeded from cache then refreshed from the server on open.
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playlistsLoading, setPlaylistsLoading] = useState(false);
  const [playlistsFetchError, setPlaylistsFetchError] = useState(false);

  const { colors } = useTheme();
  const { t } = useTranslation();

  // Reveal runs 'loading' → 'measuring' → 'ready':
  //   'loading'   — spinner at SPINNER_HEIGHT while the sheet animates in
  //   'measuring' — content mounted off-screen to capture its natural height
  //   'ready'     — height animates SPINNER_HEIGHT → measured, content fades in
  const [phase, setPhase] = useState<'loading' | 'measuring' | 'ready'>('loading');
  const hasMeasured = useRef(false);
  const animatedHeight = useSharedValue(SPINNER_HEIGHT);
  const contentOpacity = useSharedValue(0);

  useEffect(() => {
    if (!visible) return undefined;
    setPhase('loading');
    hasMeasured.current = false;
    animatedHeight.value = SPINNER_HEIGHT;
    contentOpacity.value = 0;
    let alive = true;
    const timer = setTimeout(async () => {
      const db = getDb();
      // Seed with the cached playlists first so the reveal animation measures real
      // content, THEN measure, THEN refresh from the server (dual-writes normalized).
      if (db) {
        const cached = (await listAllPlaylists(db)).map(playlistBrowseRowToPlaylist);
        if (!alive) return;
        if (cached.length) setPlaylists(cached);
      }
      setPhase('measuring');
      setPlaylistsLoading(true);
      setPlaylistsFetchError(false);
      try {
        await refreshPlaylistLibrary();
        if (db && alive) {
          setPlaylists((await listAllPlaylists(db)).map(playlistBrowseRowToPlaylist));
        }
      } catch {
        if (alive) setPlaylistsFetchError(true);
      } finally {
        if (alive) setPlaylistsLoading(false);
      }
    }, CONTENT_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [visible, animatedHeight, contentOpacity]);

  const transitionToReady = useCallback(() => {
    setPhase('ready');
  }, []);

  const handleContentLayout = useCallback((e: LayoutChangeEvent) => {
    if (hasMeasured.current) return;
    hasMeasured.current = true;
    const targetHeight = e.nativeEvent.layout.height;
    animatedHeight.value = withTiming(targetHeight, {
      duration: CONTENT_ANIMATE_DURATION,
      easing: Easing.out(Easing.cubic),
    }, (finished) => {
      if (finished) {
        runOnJS(transitionToReady)();
      }
    });
    contentOpacity.value = withTiming(1, {
      duration: CONTENT_ANIMATE_DURATION,
      easing: Easing.out(Easing.cubic),
    });
  }, [animatedHeight, contentOpacity, transitionToReady]);

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    height: animatedHeight.value,
    overflow: 'hidden' as const,
  }));

  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  const [mode, setMode] = useState<'pick' | 'create'>('pick');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = useCallback(() => {
    hide();
    setMode('pick');
    setName('');
    setBusy(false);
    setError(null);
  }, [hide]);

  const handleSelectPlaylist = useCallback(
    async (playlist: Playlist) => {
      if (!target) return;
      handleClose();
      // External: the source adds the tracks to the library, then to this playlist.
      if (target.type === 'external') {
        await requestAddToLibrary(target.tracks, playlist.id);
        return;
      }
      await runWithOverlay(
        async () => {
          const songIds = await resolveSongIds(target);
          if (!songIds) throw new Error('Could not resolve songs');

          const success = await addToPlaylist(playlist.id, songIds);
          if (!success) throw new Error('API returned false');

          // Only downloaded playlists need a re-fetch here — to re-sync the on-disk
          // tracks with the added songs. Non-downloaded playlists re-fetch lazily when
          // their detail screen next opens (local-first).
          if (playlist.id in musicCacheStore.getState().cachedItems) {
            const updated = await fetchPlaylistDetail(playlist.id, { force: true });
            if (updated) syncCachedItemTracks(playlist.id, updated.entry ?? []);
          }

          void refreshPlaylistLibrary();
        },
        { loading: t('adding'), success: t('addedToPlaylist'), error: t('failedToAddToPlaylist') },
      );
    },
    [target, handleClose],
  );

  const handleNoPlaylist = useCallback(async () => {
    if (target?.type !== 'external') return;
    handleClose();
    await requestAddToLibrary(target.tracks);
  }, [target, handleClose]);

  const handleCreatePlaylist = useCallback(async () => {
    if (!target || busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('pleaseEnterPlaylistName'));
      return;
    }
    setBusy(true);
    setError(null);

    try {
      const songIds = await resolveSongIds(target);
      if (!songIds) throw new Error('Could not resolve songs');

      const success = await createNewPlaylist(trimmed, songIds);
      if (!success) throw new Error('API returned false');

      handleClose();
      void refreshPlaylistLibrary();
      processingOverlayStore.getState().show(t('creating'));
      processingOverlayStore.getState().showSuccess(t('playlistCreated'));
    } catch {
      setBusy(false);
      setError(t('failedToCreatePlaylist'));
    }
  }, [target, busy, name, handleClose]);

  const handleShowCreate = useCallback(() => {
    setMode('create');
    setError(null);
  }, []);

  const handleBackToPick = useCallback(() => {
    setMode('pick');
    setName('');
    setError(null);
  }, []);

  const dynamicStyles = useMemo(
    () =>
      StyleSheet.create({
        title: { color: colors.textPrimary },
        subtitle: { color: colors.textSecondary },
        input: {
          backgroundColor: colors.inputBg,
          color: colors.textPrimary,
          borderColor: colors.border,
        },
        createButton: { backgroundColor: colors.primary },
        errorText: { color: colors.red },
        playlistName: { color: colors.textPrimary },
        playlistCount: { color: colors.textSecondary },
        newPlaylistLabel: { color: colors.primary },
        separator: { backgroundColor: colors.border },
      }),
    [colors],
  );

  const subtitle = target ? getSubtitleText(target, t) : '';
  const isExternal = target?.type === 'external';
  const cover = target ? getTargetCover(target) : undefined;

  return (
    <BottomSheet visible={visible} onClose={handleClose} maxHeight="70%" scrollable={false}>
      <View style={styles.header}>
        {(cover?.coverArt || cover?.albumId) && (
          <CachedImage
            coverArtId={cover.coverArt ?? undefined}
            albumId={cover.albumId}
            size={150}
            style={styles.coverArt}
            resizeMode="cover"
          />
        )}
        <View style={styles.headerText}>
          <Text style={[styles.title, dynamicStyles.title]} numberOfLines={1}>
            {isExternal ? t('addToLibrary') : t('addToPlaylist')}
          </Text>
          <Text style={[styles.subtitle, dynamicStyles.subtitle]} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </View>

      {mode === 'create' ? (
        // The create form must stay OUTSIDE the measuring container: that container is
        // overflow:'hidden' at the pick-list's measured height, which clips the create
        // button. Its own scroll view renders at natural height so the button reflows
        // above the keyboard, and it isn't the node handleContentLayout measures, so
        // the pick-list reveal animation is unaffected.
        <ScrollView
          style={styles.flexContainer}
          contentContainerStyle={styles.formSection}
          bounces={false}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Back arrow */}
          <Pressable onPress={handleBackToPick} style={styles.backButton}>
            <Ionicons name="arrow-back" size={20} color={colors.primary} />
            <Text style={[styles.backLabel, { color: colors.primary }]}>{t('back')}</Text>
          </Pressable>

          <Text style={[styles.label, dynamicStyles.subtitle]}>{t('playlistName')}</Text>
          <TextInput
            style={[styles.input, dynamicStyles.input]}
            value={name}
            onChangeText={setName}
            placeholder={t('enterPlaylistNamePlaceholder')}
            placeholderTextColor={colors.textSecondary}
            returnKeyType="done"
            autoFocus
            editable={!busy}
            onSubmitEditing={handleCreatePlaylist}
          />

          {error && (
            <Text style={[styles.errorText, dynamicStyles.errorText]}>{error}</Text>
          )}

          <Pressable
            onPress={handleCreatePlaylist}
            disabled={busy}
            style={({ pressed }) => [
              styles.createButton,
              dynamicStyles.createButton,
              pressed && styles.buttonPressed,
              busy && styles.buttonDisabled,
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <>
                <Ionicons name="add-outline" size={18} color="#fff" />
                <Text style={styles.createButtonText}>{t('createPlaylist')}</Text>
              </>
            )}
          </Pressable>
        </ScrollView>
      ) : (
        <Animated.View style={[styles.flexContainer, phase !== 'ready' && containerAnimatedStyle]}>
          {phase === 'loading' ? (
            <ActivityIndicator style={styles.loadingIndicator} color={colors.textSecondary} />
          ) : (
            <Animated.View
              style={[
                styles.flexContainer,
                contentAnimatedStyle,
                // During 'measuring', render absolutely positioned and off-screen
                // so the content can report its natural height without affecting layout
                phase === 'measuring' && styles.measuring,
              ]}
              onLayout={phase === 'measuring' ? handleContentLayout : undefined}
            >
              <ScrollView
                style={styles.listContainer}
                contentContainerStyle={styles.listContent}
                bounces={false}
                showsVerticalScrollIndicator={false}
              >
                {/* New Playlist row, or "don't add to a playlist" when adding to the library */}
                {isExternal ? (
                  // Adding to the library needs no playlist; a new playlist is not offered
                  // because the server does not return the id of the one it creates.
                  <Pressable
                    onPress={handleNoPlaylist}
                    style={({ pressed }) => [
                      styles.playlistRow,
                      pressed && styles.rowPressed,
                    ]}
                  >
                    <Ionicons name="library-outline" size={24} color={colors.primary} />
                    <Text style={[styles.newPlaylistLabel, dynamicStyles.newPlaylistLabel]}>
                      {t('dontAddToPlaylist')}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={handleShowCreate}
                    style={({ pressed }) => [
                      styles.playlistRow,
                      pressed && styles.rowPressed,
                    ]}
                  >
                    <Ionicons name="add-circle-outline" size={24} color={colors.primary} />
                    <Text style={[styles.newPlaylistLabel, dynamicStyles.newPlaylistLabel]}>
                      {t('newPlaylist')}
                    </Text>
                  </Pressable>
                )}

                <View style={[styles.separator, dynamicStyles.separator]} />

                {playlists.map((playlist) => (
                  <Pressable
                    key={playlist.id}
                    onPress={() => handleSelectPlaylist(playlist)}
                    disabled={busy}
                    style={({ pressed }) => [
                      styles.playlistRow,
                      pressed && styles.rowPressed,
                    ]}
                  >
                    <Ionicons name="list-outline" size={22} color={colors.textSecondary} />
                    <View style={styles.playlistInfo}>
                      <Text
                        style={[styles.playlistName, dynamicStyles.playlistName]}
                        numberOfLines={1}
                      >
                        {playlist.name}
                      </Text>
                      <Text style={[styles.playlistCount, dynamicStyles.playlistCount]}>
                        {t('trackWithCount', { count: playlist.songCount ?? 0 })}
                      </Text>
                    </View>
                  </Pressable>
                ))}

                {playlists.length === 0 && playlistsLoading && (
                  <ActivityIndicator style={styles.loadingIndicator} color={colors.textSecondary} />
                )}

                {playlists.length === 0 && !playlistsLoading && !playlistsFetchError && (
                  <Text style={[styles.emptyText, dynamicStyles.playlistCount]}>
                    {t('noPlaylistsYet')}
                  </Text>
                )}

                {playlistsFetchError && playlists.length === 0 && !playlistsLoading && (
                  <Text style={[styles.emptyText, dynamicStyles.errorText]}>
                    {t('failedToLoadPlaylists')}
                  </Text>
                )}

                {playlists.length > 0 && playlistsLoading && (
                  <ActivityIndicator style={styles.loadingIndicator} size="small" color={colors.textSecondary} />
                )}
              </ScrollView>
            </Animated.View>
          )}
        </Animated.View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    marginBottom: 16,
  },
  coverArt: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: 'rgba(128,128,128,0.12)',
    marginRight: 12,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 2,
  },
  subtitle: {
    fontSize: 14,
    fontWeight: '400',
  },
  flexContainer: {
    flexShrink: 1,
  },
  listContainer: {
    flexShrink: 1,
  },
  listContent: {
    paddingHorizontal: 4,
    paddingBottom: 8,
  },
  playlistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    gap: 12,
  },
  rowPressed: {
    opacity: 0.6,
  },
  playlistInfo: {
    flex: 1,
    minWidth: 0,
  },
  playlistName: {
    fontSize: 16,
    fontWeight: '500',
  },
  playlistCount: {
    fontSize: 14,
    marginTop: 1,
  },
  newPlaylistLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 20,
  },
  loadingIndicator: {
    paddingVertical: 16,
  },
  formSection: {
    paddingHorizontal: 4,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 16,
  },
  backLabel: {
    fontSize: 16,
    fontWeight: '500',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  input: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  errorText: {
    fontSize: 14,
    marginTop: 12,
  },
  createButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 20,
    marginBottom: 8,
  },
  createButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  buttonPressed: {
    opacity: 0.8,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  measuring: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
});
