import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';

import { musicCacheStore } from '../store/musicCacheStore';
import { offlineModeStore } from '../store/offlineModeStore';
import { storageLimitStore } from '../store/storageLimitStore';

const TAG = 'downloads';

export function useDownloadKeepAwake() {
  const hasQueuedDownloads = musicCacheStore((s) =>
    s.downloadQueue.some((q) => q.status === 'queued' || q.status === 'downloading')
  );
  // Offline mode and a full storage budget park the queue (processQueue claims nothing),
  // so queued items alone must not hold the screen on.
  const offlineMode = offlineModeStore((s) => s.offlineMode);
  const isStorageFull = storageLimitStore((s) => s.isStorageFull);
  const hasActiveDownloads = hasQueuedDownloads && !offlineMode && !isStorageFull;

  useEffect(() => {
    if (hasActiveDownloads) {
      activateKeepAwakeAsync(TAG).catch(() => { /* activity may be unavailable */ });
    } else {
      deactivateKeepAwake(TAG).catch(() => { /* activity may be unavailable */ });
    }
    return () => {
      deactivateKeepAwake(TAG).catch(() => { /* activity may be unavailable during backgrounding */ });
    };
  }, [hasActiveDownloads]);
}
