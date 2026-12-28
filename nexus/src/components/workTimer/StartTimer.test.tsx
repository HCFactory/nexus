import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readContactText } from '@/lib/workTimer/contact';

const mocks = vi.hoisted(() => ({ startTimer: vi.fn(), answer: 'granted' as PermissionState }));
vi.mock('@/app/actions/workTimer', () => ({ startTimer: mocks.startTimer }));
vi.mock('@/app/actions/workProjects', () => ({ createProject: vi.fn() }));

import { StartTimer } from './StartTimer';
import type { Act } from './TimerPage';

const act: Act = async (action, done) => {
  const result = await action();
  if (result.ok) done?.(result.data);
  return result.ok;
};
const onError = vi.fn();
const show = () => render(<StartTimer busy={false} act={act} onError={onError} projects={[]} userId="u1" onProjectCreated={vi.fn()} />);

beforeEach(() => {
  localStorage.clear();
  onError.mockClear();
  mocks.answer = 'granted';
  mocks.startTimer.mockReset().mockResolvedValue({ ok: true, data: { contact_token: 't1', entry: { id: 'e1', user_id: 'u1', idle_limit_minutes: 7 } } });
  vi.stubGlobal('IdleDetector', { requestPermission: async () => mocks.answer });
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => ({ state: 'prompt' }) } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('StartTimer', () => {
  it('starts and keeps the contact in this browser', async () => {
    show();
    expect(await screen.findByText(/Choose Allow/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(JSON.parse(readContactText()!)).toEqual({ token: 't1', userId: 'u1', entryId: 'e1', idleLimitMinutes: 7 }));
  });

  it('does not start without idle permission, and says what to do', async () => {
    mocks.answer = 'denied';
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringMatching(/allow/)));
    expect(mocks.startTimer).not.toHaveBeenCalled();
  });

  it('has no Start button on phones and other browsers', () => {
    vi.stubGlobal('IdleDetector', undefined);
    show();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/Chrome or Edge on a computer/)).toBeInTheDocument();
  });
});
