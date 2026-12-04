import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

// Synchronous adapter: `childToTrack` reads the base URL while the cold-start queue
// restore builds stream URLs, which can run before an async hydration would land.
import { kvStorageSync } from './persistence';
import {
  type ExternalFeature,
  type ExternalRequest,
  type ExternalSourceInfo,
} from '../types/externalSource';

/** A submitted "add to library" request, with the title the notification names. */
export interface ExternalRequestEntry extends ExternalRequest {
  title: string;
}

interface ExternalSourceState {
  /** Base URL as the user entered it (trimmed, no trailing slash). Null = feature off. */
  baseUrl: string | null;
  /** What the source answered at `/v1/capabilities`; null until it answers. */
  source: ExternalSourceInfo | null;
  /** Add-to-library requests, keyed by external track id. */
  requests: Record<string, ExternalRequestEntry>;

  /** Replace the configuration. Requests belong to the previous source, so they go. */
  configure: (baseUrl: string | null, source: ExternalSourceInfo | null) => void;
  setSource: (source: ExternalSourceInfo) => void;
  upsertRequests: (requests: ExternalRequestEntry[]) => void;
  /** Remove `entries`; an entry replaced since it was read is kept. */
  removeRequests: (entries: ExternalRequestEntry[]) => void;
}

export const externalSourceStore = create<ExternalSourceState>()(
  persist(
    (set) => ({
      baseUrl: null,
      source: null,
      requests: {},

      configure: (baseUrl, source) => set({ baseUrl: baseUrl || null, source, requests: {} }),
      setSource: (source) => set({ source }),
      upsertRequests: (entries) =>
        set((s) => {
          const requests = { ...s.requests };
          for (const r of entries) requests[r.trackId] = r;
          return { requests };
        }),
      removeRequests: (entries) =>
        set((s) => {
          const requests = { ...s.requests };
          for (const r of entries) if (requests[r.trackId] === r) delete requests[r.trackId];
          return { requests };
        }),
    }),
    {
      name: 'substreamer-external-source',
      storage: createJSONStorage(() => kvStorageSync),
      partialize: (s) => ({ baseUrl: s.baseUrl, source: s.source, requests: s.requests }),
    },
  ),
);

/** Whether the configured source answered and lists `feature`. */
export function hasExternalFeature(
  state: Pick<ExternalSourceState, 'baseUrl' | 'source'>,
  feature: ExternalFeature,
): boolean {
  return state.baseUrl != null && state.source != null && state.source.features.includes(feature);
}

export function isPendingRequest(r: ExternalRequest | undefined): boolean {
  return r?.state === 'queued' || r?.state === 'working';
}
