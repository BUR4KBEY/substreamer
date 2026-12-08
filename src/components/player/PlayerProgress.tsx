import { memo } from 'react';

import { PlayerProgressBar } from '@/components/PlayerProgressBar';
import { type ThemeColors } from '@/constants/theme';
import { usePlaybackState } from '@/hooks/usePlaybackState';
import { retryPlayback } from '@/services/playerService';
import { playerStore } from '@/store/playerStore';

/**
 * The full player's progress bar, bound to playerStore. Owns the position subscription so
 * the 2 Hz progress ticks re-render only the bar, not the player surface around it.
 */
export const PlayerProgress = memo(function PlayerProgress({
  colors,
  onSeek,
}: {
  colors: ThemeColors;
  onSeek: (seconds: number) => void;
}) {
  const position = playerStore((s) => s.position);
  const duration = playerStore((s) => s.duration);
  const bufferedPosition = playerStore((s) => s.bufferedPosition);
  const { isBuffering } = usePlaybackState();
  const error = playerStore((s) => s.error);
  const retrying = playerStore((s) => s.retrying);

  return (
    <PlayerProgressBar
      position={position}
      duration={duration}
      bufferedPosition={bufferedPosition}
      colors={colors}
      onSeek={onSeek}
      isBuffering={isBuffering}
      error={error}
      retrying={retrying}
      onRetry={retryPlayback}
    />
  );
});
