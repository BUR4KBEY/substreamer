const mockToggleStar = jest.fn();
jest.mock('../../services/moreOptionsService', () => ({
  toggleStar: (...a: unknown[]) => mockToggleStar(...a),
}));
let mockStarred = false;
jest.mock('../../hooks/useIsStarred', () => ({ useIsStarred: () => mockStarred }));

import { fireEvent, render, screen } from '@testing-library/react-native';

import { FavoriteButton } from '../FavoriteButton';
import { offlineModeStore } from '../../store/offlineModeStore';

beforeEach(() => {
  mockToggleStar.mockClear();
  mockStarred = false;
  offlineModeStore.setState({ offlineMode: false });
});

describe('FavoriteButton', () => {
  it('stars a library song', () => {
    render(<FavoriteButton trackId="s1" />);
    fireEvent.press(screen.getByRole('button'));
    expect(mockToggleStar).toHaveBeenCalledWith('song', 's1');
  });

  it('shows the starred state and gives press feedback', () => {
    mockStarred = true;
    render(<FavoriteButton trackId="s1" />);
    const button = screen.getByRole('button');
    expect(button.props.accessibilityLabel).toBe('Remove from Favorites');
    fireEvent(button, 'pressIn');
    fireEvent(button, 'pressOut');
  });

  it('is disabled for an external track', () => {
    render(<FavoriteButton trackId="ext:t1" />);
    expect(screen.getByRole('button')).toBeDisabled();
    fireEvent.press(screen.getByRole('button'));
    expect(mockToggleStar).not.toHaveBeenCalled();
  });

  it('is disabled offline', () => {
    offlineModeStore.setState({ offlineMode: true });
    render(<FavoriteButton trackId="s1" />);
    expect(screen.getByRole('button')).toBeDisabled();
  });
});
