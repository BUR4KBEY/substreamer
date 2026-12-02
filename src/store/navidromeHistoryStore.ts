import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { kvStorage } from './persistence';

/** Where the next pull resumes: every server row at or before `time` (Unix seconds) is
 *  done, except rows AT `time` whose id is not in `ids`. */
export interface NavidromeHistoryCursor {
  time: number;
  ids: number[];
}

export type NavidromeHistoryStatus = 'ok' | 'unsupported' | 'error';

export interface NavidromeHistoryState {
  enabled: boolean;
  /** `server|username` the cursor and counts belong to. */
  accountKey: string | null;
  cursor: NavidromeHistoryCursor | null;
  importedCount: number;
  skippedCount: number;
  lastSyncAt: number | null;
  lastStatus: NavidromeHistoryStatus | null;

  setEnabled: (enabled: boolean) => void;
  /** Start over when the account changed since the last run. */
  bindAccount: (accountKey: string) => void;
  recordPage: (cursor: NavidromeHistoryCursor, imported: number, skipped: number) => void;
  finishRun: (status: NavidromeHistoryStatus) => void;
}

const PERSIST_KEY = 'substreamer-navidrome-history';

const EMPTY_PROGRESS = {
  accountKey: null,
  cursor: null,
  importedCount: 0,
  skippedCount: 0,
  lastSyncAt: null,
  lastStatus: null,
} as const;

export const navidromeHistoryStore = create<NavidromeHistoryState>()(
  persist(
    (set, get) => ({
      enabled: true,
      ...EMPTY_PROGRESS,

      setEnabled: (enabled) => set({ enabled }),

      bindAccount: (accountKey) => {
        if (get().accountKey !== accountKey) set({ ...EMPTY_PROGRESS, accountKey });
      },

      recordPage: (cursor, imported, skipped) =>
        set((s) => ({
          cursor,
          importedCount: s.importedCount + imported,
          skippedCount: s.skippedCount + skipped,
        })),

      finishRun: (lastStatus) => set({ lastStatus, lastSyncAt: Date.now() }),
    }),
    {
      name: PERSIST_KEY,
      storage: createJSONStorage(() => kvStorage),
      partialize: (state) => ({
        enabled: state.enabled,
        accountKey: state.accountKey,
        cursor: state.cursor,
        importedCount: state.importedCount,
        skippedCount: state.skippedCount,
        lastSyncAt: state.lastSyncAt,
        lastStatus: state.lastStatus,
      }),
    },
  ),
);
