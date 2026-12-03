import { create } from 'zustand';

import { type AlbumID3, type Child } from '../services/subsonicService';
import { type ExternalTrack } from '../types/externalSource';
import { isExternalTrack } from '../utils/externalIds';

export type AddToPlaylistTarget =
  | { type: 'song'; item: Child }
  | { type: 'album'; item: AlbumID3 }
  | { type: 'queue'; songs: Child[] }
  /** "Add to library" for an external source: the playlist is optional. */
  | { type: 'external'; tracks: ExternalTrack[]; title: string; artist: string; coverUrl?: string };

interface AddToPlaylistState {
  visible: boolean;
  target: AddToPlaylistTarget | null;

  showSong: (song: Child) => void;
  showAlbum: (album: AlbumID3) => void;
  showQueue: (songs: Child[]) => void;
  showExternal: (target: Omit<Extract<AddToPlaylistTarget, { type: 'external' }>, 'type'>) => void;
  hide: () => void;
}

export const addToPlaylistStore = create<AddToPlaylistState>()((set) => ({
  visible: false,
  target: null,

  // External tracks are not server songs, so they can never go into a Subsonic playlist.
  showSong: (song) => {
    if (!isExternalTrack(song)) set({ visible: true, target: { type: 'song', item: song } });
  },
  showAlbum: (album) => set({ visible: true, target: { type: 'album', item: album } }),
  showQueue: (all) => {
    const songs = all.filter((s) => !isExternalTrack(s));
    if (songs.length > 0) set({ visible: true, target: { type: 'queue', songs } });
  },
  showExternal: (target) => set({ visible: true, target: { type: 'external', ...target } }),
  hide: () => set({ visible: false, target: null }),
}));
