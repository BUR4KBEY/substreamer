jest.mock('@/store/persistence/kvStorage', () => require('@/store/persistence/__mocks__/kvStorage'));

jest.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    theme: 'dark',
    colors: {
      background: '#000000',
      card: '#1e1e1e',
      textPrimary: '#ffffff',
      textSecondary: '#888888',
      primary: '#ff6600',
      red: '#ff0000',
    },
  }),
}));

jest.mock('@/hooks/useImagePalette', () => ({
  useImagePalette: () => ({ primary: null, gradientOpacity: { value: 1 } }),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock('expo-linear-gradient', () => {
  const { View } = require('react-native');
  return { LinearGradient: (props: object) => <View {...props} /> };
});

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View },
    useAnimatedStyle: (fn: () => object) => fn(),
  };
});

jest.mock('@/components/CachedImage', () => {
  const { View } = require('react-native');
  return { CachedImage: () => <View testID="cover" /> };
});

const mockMarqueeRenders = { count: 0 };
jest.mock('@/components/MarqueeText', () => {
  const { Text } = require('react-native');
  return {
    MarqueeText: ({ children }: { children: React.ReactNode }) => {
      mockMarqueeRenders.count++;
      return <Text>{children}</Text>;
    },
  };
});

jest.mock('@/services/playerService', () => ({
  skipToNext: jest.fn(),
  togglePlayPause: jest.fn(),
}));

import React from 'react';
import { act, render } from '@testing-library/react-native';

import { playerStore } from '@/store/playerStore';
import { type Child } from '@/services/subsonicService';
import { PlayerPhoneMini } from '../PlayerPhoneMini';

const TRACK = { id: 't1', title: 'Song', artist: 'Artist', isDir: false, parent: '' } as Child;

beforeEach(() => {
  mockMarqueeRenders.count = 0;
  playerStore.setState({
    currentTrack: TRACK,
    currentTrackIndex: 0,
    queue: [TRACK],
    queueLoading: false,
    playbackState: 'playing',
    position: 0,
    duration: 200,
    bufferedPosition: 0,
    error: null,
  });
});

describe('PlayerPhoneMini progress', () => {
  it('advances the fill on a position tick without re-rendering the rest', () => {
    const { toJSON } = render(<PlayerPhoneMini />);
    const marqueeBefore = mockMarqueeRenders.count;

    act(() => {
      playerStore.getState().setProgress(50, 200, 50);
    });

    expect(mockMarqueeRenders.count).toBe(marqueeBefore);
    expect(JSON.stringify(toJSON())).toContain('"width":"25%"');
  });
});
