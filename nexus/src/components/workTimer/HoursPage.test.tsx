import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getHours: vi.fn() }));
vi.mock('@/app/actions/workHours', () => ({
  getHours: mocks.getHours,
  listPendingRequests: async () => [],
  listTrackers: async () => [{ id: 'u1', name: 'Leilani' }],
}));
vi.mock('@/app/actions/workProjects', () => ({ listProjectsFor: async () => [] }));
vi.mock('./TimerSettings', () => ({ TimerSettings: () => null }));

import { HoursPage } from './HoursPage';

const row = {
  entry_id: 'e', segment_id: 's', user_id: 'u2', person: 'Kai', date: '2026-03-02', project_id: null, project_name: null,
  started_at: '2026-03-02T18:00:00Z', ended_at: '2026-03-02T19:00:00Z', seconds: 3600, hours: 1,
  kept_idle_seconds: 0, unanswered_idle_seconds: 0, tasks: ['Labels'], source: 'timer', version: 1, flags: [],
};

beforeEach(() => {
  mocks.getHours.mockResolvedValue({ ok: true, data: { rows: [row], total_seconds: 3600, running: [] } });
});
afterEach(cleanup);

describe('HoursPage', () => {
  it('can select someone who has hours but no longer tracks time', async () => {
    render(<HoursPage adminId="admin" />);
    await screen.findByRole('option', { name: 'Kai (no longer tracking)' });
    fireEvent.change(screen.getByLabelText('Person'), { target: { value: 'u2' } });
    await vi.waitFor(() => expect(mocks.getHours).toHaveBeenLastCalledWith('u2', expect.any(String), expect.any(String)));
    expect(screen.getByLabelText('Person')).toHaveValue('u2');
  });

  it('removes the old hours when loading new ones fails', async () => {
    render(<HoursPage adminId="admin" />);
    await screen.findByText(/^Total:/);
    mocks.getHours.mockRejectedValue(new Error('offline'));
    fireEvent.change(screen.getByLabelText('Person'), { target: { value: 'u1' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the hours');
    expect(screen.queryByText(/^Total:/)).not.toBeInTheDocument();
  });

  it('shows no hours and no download without both dates', async () => {
    render(<HoursPage adminId="admin" />);
    await screen.findByText(/^Total:/);
    expect(screen.getByRole('link', { name: 'Download CSV' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
    expect(screen.queryByRole('link', { name: 'Download CSV' })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Total:/)).not.toBeInTheDocument();
  });
});
