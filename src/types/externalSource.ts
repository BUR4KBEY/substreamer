/** Protocol objects of an external source, version 1. See EXTERNAL_SOURCES.md. */

export type ExternalFeature = 'search' | 'albums' | 'artists' | 'stream' | 'request';

export interface ExternalSourceInfo {
  name: string;
  features: ExternalFeature[];
}

export interface ExternalTrack {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  durationSec?: number;
  coverUrl?: string;
  isrc?: string;
  libraryTrackId?: string;
}

export interface ExternalAlbum {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  year?: number;
  coverUrl?: string;
  trackCount?: number;
  libraryAlbumId?: string;
}

export interface ExternalArtist {
  id: string;
  name: string;
  coverUrl?: string;
}

export type ExternalRequestState = 'queued' | 'working' | 'done' | 'failed';

export interface ExternalRequest {
  id: string;
  trackId: string;
  state: ExternalRequestState;
  message?: string;
  libraryTrackId?: string;
}

export interface ExternalSearchResults {
  tracks: ExternalTrack[];
  albums: ExternalAlbum[];
  artists: ExternalArtist[];
}

export interface ExternalAlbumDetail extends ExternalAlbum {
  tracks: ExternalTrack[];
}

export interface ExternalArtistDetail extends ExternalArtist {
  topTracks: ExternalTrack[];
  albums: ExternalAlbum[];
}
