jest.mock('../../../store/persistence/kvStorage', () =>
  require('../../../store/persistence/__mocks__/kvStorage'),
);
const mockConfigure = jest.fn();
jest.mock('../../../services/externalSourceService', () => ({
  configureExternalSource: (...a: unknown[]) => mockConfigure(...a),
}));

import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ExternalSourceCard } from '../ExternalSourceCard';
import { externalSourceStore } from '../../../store/externalSourceStore';

beforeEach(() => {
  mockConfigure.mockReset();
  externalSourceStore.setState({ baseUrl: null, source: null, requests: {} });
});

describe('ExternalSourceCard', () => {
  it('shows nothing but the empty field when unset', () => {
    render(<ExternalSourceCard />);
    expect(screen.getByLabelText('External source').props.value).toBe('');
    expect(screen.queryByText(/Connected to/)).toBeNull();
  });

  it('saves, then shows the source name', async () => {
    mockConfigure.mockImplementation(async () => {
      externalSourceStore.setState({ baseUrl: 'https://ext.example.com', source: { name: 'Src', features: [] } });
      return { ok: true, data: { name: 'Src', features: [] } };
    });
    render(<ExternalSourceCard />);
    fireEvent.changeText(screen.getByLabelText('External source'), 'ext.example.com');
    await act(async () => {
      fireEvent.press(screen.getByText('Save'));
    });
    expect(mockConfigure).toHaveBeenCalledWith('ext.example.com');
    expect(screen.getByText('Connected to Src')).toBeTruthy();
    expect(screen.getByLabelText('External source').props.value).toBe('https://ext.example.com');
  });

  it('shows the error when the source does not answer', async () => {
    mockConfigure.mockImplementation(async () => {
      externalSourceStore.setState({ baseUrl: 'https://ext.example.com', source: null });
      return { ok: false, error: 'HTTP 502' };
    });
    render(<ExternalSourceCard />);
    await act(async () => {
      fireEvent.press(screen.getByText('Save'));
    });
    expect(screen.getByText('The external source did not answer: HTTP 502')).toBeTruthy();
  });

  it('a saved source that has not answered says so', () => {
    externalSourceStore.setState({ baseUrl: 'https://ext.example.com', source: null });
    render(<ExternalSourceCard />);
    expect(screen.getByText('The external source has not answered yet')).toBeTruthy();
  });

  it('shows progress while saving and saves from the keyboard', async () => {
    let finish!: (v: unknown) => void;
    mockConfigure.mockReturnValue(new Promise((r) => { finish = r; }));
    render(<ExternalSourceCard />);
    fireEvent(screen.getByLabelText('External source'), 'submitEditing');
    expect(screen.getByText('Testing…')).toBeTruthy();
    await act(async () => finish({ ok: true, data: null }));
    expect(screen.getByText('Save')).toBeTruthy();
  });
});
