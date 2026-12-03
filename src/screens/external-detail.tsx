import Ionicons from '@react-native-vector-icons/ionicons/static';
import { useLocalSearchParams } from 'expo-router';
import { HeaderHeightContext } from 'expo-router/react-navigation';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { BottomChrome } from '../components/BottomChrome';
import { CachedImage } from '../components/CachedImage';
import { EmptyState } from '../components/EmptyState';
import {
  ExternalEntityRow,
  ExternalTrackRow,
  playExternalTrack,
  useOpenExternalAlbum,
} from '../components/ExternalRows';
import { GradientBackground } from '../components/GradientBackground';
import { useTheme } from '../hooks/useTheme';
import { getExternalAlbum, getExternalArtist } from '../services/externalSourceService';
import { addToPlaylistStore } from '../store/addToPlaylistStore';
import { externalSourceStore, hasExternalFeature, isPendingRequest } from '../store/externalSourceStore';
import { type ExternalAlbumDetail, type ExternalArtistDetail } from '../types/externalSource';

/** Load one external entity by the route's `id`; `undefined` while loading, `null` on failure. */
function useExternalEntity<T>(load: (id: string) => Promise<T | null>): T | null | undefined {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [entity, setEntity] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setEntity(undefined);
    void load(id ?? '').then((e) => {
      if (alive) setEntity(e);
    });
    return () => {
      alive = false;
    };
  }, [id, load]);
  return entity;
}

function DetailScaffold({
  entity,
  coverUrl,
  round,
  title,
  subtitle,
  actions,
  children,
}: {
  entity: unknown;
  coverUrl?: string;
  round?: boolean;
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const headerHeight = useContext(HeaderHeightContext) ?? 0;
  const sourceName = externalSourceStore((s) => s.source?.name);

  let body: ReactNode;
  if (entity === undefined) {
    body = <ActivityIndicator style={styles.loading} color={colors.primary} />;
  } else if (entity === null) {
    body = (
      <EmptyState
        icon="cloud-offline-outline"
        title={t('externalSourceUnavailable')}
        subtitle={t('externalSourceUnavailableHint')}
      />
    );
  } else {
    body = (
      <>
        <View style={styles.hero}>
          <CachedImage
            coverArtId={coverUrl}
            size={600}
            style={[styles.heroImage, round && styles.heroRound]}
            resizeMode="cover"
          />
        </View>
        <View style={styles.info}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
          {subtitle ? (
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>{subtitle}</Text>
          ) : null}
          {sourceName ? (
            <Text style={[styles.source, { color: colors.textSecondary }]}>
              {t('fromExternalSource', { name: sourceName })}
            </Text>
          ) : null}
          {actions ? <View style={styles.actions}>{actions}</View> : null}
        </View>
        {children}
      </>
    );
  }

  return (
    <GradientBackground scrollable>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: headerHeight }]}>
        {body}
      </ScrollView>
      <BottomChrome withSafeAreaPadding />
    </GradientBackground>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  primary = false,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  const { colors } = useTheme();
  const fg = primary ? '#fff' : colors.primary;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        primary ? { backgroundColor: colors.primary } : { borderColor: colors.primary, borderWidth: 1 },
        pressed && styles.pressed,
      ]}
    >
      <Ionicons name={icon} size={18} color={fg} />
      <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

function SectionHeading({ children }: { children: string }) {
  const { colors } = useTheme();
  return <Text style={[styles.section, { color: colors.label }]}>{children}</Text>;
}

export function ExternalAlbumScreen() {
  const { t } = useTranslation();
  const album = useExternalEntity<ExternalAlbumDetail>(getExternalAlbum);
  const canRequest = externalSourceStore((s) => hasExternalFeature(s, 'request'));
  const requests = externalSourceStore((s) => s.requests);

  const tracks = album?.tracks ?? [];
  // Tracks neither in the library nor already on their way there.
  const missing = tracks.filter((tr) => {
    const r = requests[tr.id];
    return !tr.libraryTrackId && r?.state !== 'done' && !isPendingRequest(r);
  });

  const actions = album && tracks.length > 0 ? (
    <>
      <ActionButton
        primary
        icon="play"
        label={t('playAll')}
        onPress={() => playExternalTrack(tracks[0], tracks)}
      />
      {canRequest && missing.length > 0 && (
        <ActionButton
          icon="add-circle-outline"
          label={t('addAlbumToLibrary')}
          onPress={() =>
            addToPlaylistStore.getState().showExternal({
              tracks: missing,
              title: album.title,
              artist: album.artist,
              coverUrl: album.coverUrl,
            })
          }
        />
      )}
    </>
  ) : null;

  return (
    <DetailScaffold
      entity={album}
      coverUrl={album?.coverUrl}
      title={album?.title}
      subtitle={[album?.artist, album?.year].filter(Boolean).join(' · ')}
      actions={actions}
    >
      {tracks.map((track) => (
        <ExternalTrackRow key={track.id} track={track} context={tracks} />
      ))}
    </DetailScaffold>
  );
}

export function ExternalArtistScreen() {
  const { t } = useTranslation();
  const artist = useExternalEntity<ExternalArtistDetail>(getExternalArtist);
  const canOpenAlbums = externalSourceStore((s) => hasExternalFeature(s, 'albums'));
  const openAlbum = useOpenExternalAlbum();
  const topTracks = artist?.topTracks ?? [];

  return (
    <DetailScaffold
      entity={artist}
      coverUrl={artist?.coverUrl}
      round
      title={artist?.name}
      actions={
        topTracks.length > 0 ? (
          <ActionButton
            primary
            icon="play"
            label={t('playAll')}
            onPress={() => playExternalTrack(topTracks[0], topTracks)}
          />
        ) : null
      }
    >
      {topTracks.length > 0 && <SectionHeading>{t('topSongs')}</SectionHeading>}
      {topTracks.map((track) => (
        <ExternalTrackRow key={track.id} track={track} context={topTracks} />
      ))}
      {(artist?.albums.length ?? 0) > 0 && <SectionHeading>{t('albums')}</SectionHeading>}
      {artist?.albums.map((album) => (
        <ExternalEntityRow
          key={album.id}
          title={album.title}
          subtitle={[album.artist, album.year].filter(Boolean).join(' · ')}
          coverUrl={album.coverUrl}
          onPress={canOpenAlbums || album.libraryAlbumId ? () => openAlbum(album) : undefined}
        />
      ))}
    </DetailScaffold>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: 32,
  },
  loading: {
    marginTop: 48,
  },
  hero: {
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    paddingHorizontal: 32,
    paddingTop: 16,
  },
  heroImage: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 8,
  },
  heroRound: {
    borderRadius: 999,
  },
  info: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 8,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 16,
    marginTop: 4,
  },
  source: {
    fontSize: 13,
    marginTop: 4,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 16,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.6,
  },
  section: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 20,
    marginBottom: 4,
    marginHorizontal: 16,
  },
});
