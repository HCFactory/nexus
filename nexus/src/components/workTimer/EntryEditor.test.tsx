import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkEntry } from '@/lib/workTimer/types';

const entry: WorkEntry = {
  id: 'e1', organization_id: 'org-1', user_id: 'u1', source: 'timer', started_at: '2026-03-02T18:00:12.5Z', ended_at: '2026-03-02T22:00:34.25Z',
  end_reason: 'stopped', idle_limit_minutes: 10, version: 3,
  segments: [{ id: 's1', project_id: 'p1', project_name: 'Labels', started_at: '2026-03-02T18:00:12.5Z', ended_at: '2026-03-02T22:00:34.25Z', tasks: ['x'] }],
  idle_blocks: [{ id: 'b1', started_at: '2026-03-02T19:00:00Z', ended_at: '2026-03-02T19:20:00Z', decision: 'discard', reason: null }],
};
const twoParts: WorkEntry = {
  ...entry,
  id: 'e2',
  segments: [entry.segments[0], { ...entry.segments[0], id: 's2', project_id: 'p2', project_name: 'Boxes' }],
};
vi.mock('@/app/actions/workHours', () => ({ getEntry: async (id: string) => (id === 'e2' ? twoParts : entry) }));

import { EntryEditor } from './EntryEditor';

const project = (id: string, organization_id: string) => ({ id, organization_id, owner_user_id: 'u1', name: id, created_by: 'u1', created_at: '' });
const onSubmit = vi.fn();
const show = (entryId: string | null) =>
  render(<EntryEditor entryId={entryId} projects={[project('p1', 'org-1'), project('p2', 'org-1'), project('p9', 'org-2')]} submitLabel="Send" busy={false} onSubmit={onSubmit} onCancel={vi.fn()} />);
const set = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send' }));

afterEach(() => {
  cleanup();
  onSubmit.mockClear();
});

describe('EntryEditor', () => {
  it('changes one time and leaves the other exactly as it was', async () => {
    show('e1');
    expect(await screen.findByLabelText(/^Start/)).toHaveValue('2026-03-02T08:00');
    set(/^End/, '2026-03-02T11:00');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    set(/^Reason/, 'Left early');
    send();
    expect(onSubmit).toHaveBeenCalledWith({ kind: 'change_times', started_at: entry.started_at, ended_at: '2026-03-02T11:00:00-10:00' }, 'Left early', 3);
  });

  it('offers only projects from the entry\'s organization', async () => {
    show('e1');
    await screen.findByLabelText(/^What to change/);
    set(/^What to change/, 'change_project');
    expect([...(screen.getByLabelText('Project') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['', 'p1', 'p2']);
    set(/^Project/, '');
    set(/^Reason/, 'Wrong project');
    send();
    expect(onSubmit).toHaveBeenCalledWith({ kind: 'change_project', segment_id: 's1', project_id: null }, 'Wrong project', 3);
  });

  it('choosing another part starts from that part\'s own project', async () => {
    show('e2');
    await screen.findByLabelText(/^What to change/);
    set(/^What to change/, 'change_project');
    set(/^Which part/, 's2');
    expect(screen.getByLabelText('Project')).toHaveValue('p2');
  });

  it('changes an idle answer', async () => {
    show('e1');
    await screen.findByLabelText(/^What to change/);
    set(/^What to change/, 'change_idle');
    set(/^Reason/, 'Was in a meeting');
    send();
    expect(onSubmit).toHaveBeenCalledWith({ kind: 'change_idle', block_id: 'b1', decision: 'keep' }, 'Was in a meeting', 3);
  });

  it('adds missed time, which needs a task', () => {
    show(null);
    set(/^Start/, '2026-03-02T08:00');
    set(/^End/, '2026-03-02T09:00');
    set(/^Reason/, 'Forgot to start');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    set(/^Task/, 'Photos');
    send();
    expect(onSubmit).toHaveBeenCalledWith(
      { kind: 'add_entry', started_at: '2026-03-02T08:00:00-10:00', ended_at: '2026-03-02T09:00:00-10:00', project_id: null, tasks: ['Photos'] },
      'Forgot to start',
      null,
    );
  });
});
