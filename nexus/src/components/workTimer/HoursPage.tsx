'use client';

import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';

import { editEntryAsAdmin, getEntryHistory, getHours, listPendingRequests, listTrackers } from '@/app/actions/workHours';
import { listProjectsFor } from '@/app/actions/workProjects';
import { Button, Label } from '@/components/ui';
import { formatDuration, formatTime } from '@/lib/workTimer/format';
import type { EditRequest, EntryChange, HoursReport } from '@/lib/workTimer/types';
import type { WorkProject } from '@/types/database';

import { ApprovalQueue } from './ApprovalQueue';
import { DateRange, useDateRange } from './DateRange';
import { EntryEditor } from './EntryEditor';
import { EntrySummary } from './EntrySummary';
import { HoursList, type HoursRow } from './HoursList';
import { TimerSettings } from './TimerSettings';
import { useAct, type Act } from './useAct';

const ACTIONS: Record<EntryChange['action'], string> = {
  task_added: 'added the missing task',
  idle_answered: 'answered time away',
  edit_requested: 'asked for a change',
  edit_approved: 'approved the change',
  edit_rejected: 'did not approve the change',
  admin_edited: 'changed the entry',
};

function EntryHistory({ entryId }: { entryId: string }) {
  const [changes, setChanges] = useState<EntryChange[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    getEntryHistory(entryId).then((c) => live && setChanges(c), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [entryId]);

  if (failed) return <p role="alert" className="text-destructive">Could not load the history. Reload the page.</p>;
  if (!changes) return <p className="text-foreground-muted">Loading...</p>;
  if (changes.length === 0) return <p className="text-foreground-muted">This entry has not been changed.</p>;
  return (
    <ul className="space-y-3 rounded-md border border-border p-4">
      {changes.map((c) => (
        <li key={c.id} className="space-y-2">
          <p className="break-words text-foreground">
            {c.actor} {ACTIONS[c.action]} <span className="text-foreground-muted">{new Date(c.created_at).toLocaleDateString('en-US', { timeZone: 'Pacific/Honolulu' })} {formatTime(c.created_at)}</span>
            {c.reason && `: ${c.reason}`}
          </p>
          {/* A request only shows what was asked for; the approval shows what changed. */}
          {c.action !== 'edit_requested' && c.after?.ended_at && (
            <div className="flex flex-wrap gap-2">
              {c.before?.ended_at && <EntrySummary title="Before" entry={c.before} />}
              <EntrySummary title="After" entry={c.after} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function RowControls({ row, isOwn, busy, act }: { row: HoursRow; isOwn: boolean; busy: boolean; act: Act }) {
  const [open, setOpen] = useState<'edit' | 'history' | null>(null);
  const [projects, setProjects] = useState<WorkProject[] | null>(null);

  const edit = () =>
    act(
      async () => ({ ok: true, data: await listProjectsFor(row.user_id) }),
      (found) => {
        setProjects(found);
        setOpen('edit');
      },
    );

  if (open === 'edit') {
    return (
      <EntryEditor
        entryId={row.entry_id}
        projects={projects!}
        submitLabel="Save change"
        busy={busy}
        onCancel={() => setOpen(null)}
        onSubmit={(proposed, reason, version) =>
          void act(() => editEntryAsAdmin(row.user_id, row.entry_id, version, proposed, reason)).then((ok) => ok && setOpen(null))
        }
      />
    );
  }
  return (
    <div className="space-y-2">
      <div className="-ml-3 flex">
        {!isOwn && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void edit()}>
            Edit
          </Button>
        )}
        <Button variant="ghost" size="sm" aria-expanded={open === 'history'} onClick={() => setOpen(open ? null : 'history')}>
          History
        </Button>
      </div>
      {open === 'history' && <EntryHistory entryId={row.entry_id} />}
    </div>
  );
}

export function HoursPage({ adminId }: { adminId: string }) {
  const range = useDateRange();
  const { from, to } = range;
  const [person, setPerson] = useState('');
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  /** Everyone seen in a report, because people who no longer track time can still have hours. */
  const [reported, setReported] = useState<Record<string, string>>({});
  const [report, setReport] = useState<HoursReport | null>(null);
  const [requests, setRequests] = useState<EditRequest[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const { act, busy, error: actError } = useAct(() => setRevision((r) => r + 1));
  const error = actError ?? loadError;
  const former = Object.entries(reported).filter(([id]) => !people.some((p) => p.id === id));

  useEffect(() => {
    let live = true;
    if (!from || !to) return;
    Promise.all([getHours(person || null, from, to), listPendingRequests()]).then(
      ([result, pending]) => {
        if (!live) return;
        setReport(result.ok ? result.data : null);
        setLoadError(result.ok ? null : result.error);
        setRequests(pending);
        if (result.ok) setReported((seen) => ({ ...seen, ...Object.fromEntries(result.data.rows.map((r) => [r.user_id, r.person])) }));
      },
      () => {
        if (!live) return;
        setReport(null);
        setLoadError('Could not load the hours. Reload the page.');
      },
    );
    return () => {
      live = false;
    };
  }, [person, from, to, revision]);

  useEffect(() => {
    listTrackers().then(setPeople, () => setLoadError('Could not load the list of people. Reload the page.'));
  }, []);

  return (
    <main className="flex-1 overflow-y-auto p-4 lg:p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <h1 className="text-xl font-bold text-foreground lg:text-2xl">Hours</h1>
        {error && (
          <p role="alert" className="rounded-md bg-destructive-subtle px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <ApprovalQueue requests={requests} adminId={adminId} busy={busy} act={act} />
        <section className="space-y-4 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
          <div className="flex flex-wrap items-end gap-4">
            <div className="min-w-48 flex-1 space-y-1">
              <Label htmlFor="hours-person">Person</Label>
              <select
                id="hours-person"
                value={person}
                onChange={(e) => setPerson(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="">Everyone</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                {former.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name} (no longer tracking)
                  </option>
                ))}
              </select>
            </div>
            <DateRange {...range} />
            {from && to && (
              <Button asChild variant="outline">
                <a href={`/api/work-timer/export?${new URLSearchParams({ user: person, from, to })}`} download>
                  <Download /> Download CSV
                </a>
              </Button>
            )}
          </div>
          {from && to && report && (
            <>
              <p className="text-sm text-foreground">Total: {formatDuration(report.total_seconds)}</p>
              {report.running.length > 0 && (
                <p className="text-sm text-foreground-muted">
                  Running now, not counted yet: {report.running.map((r) => `${r.person} since ${formatTime(r.started_at)}`).join(', ')}
                </p>
              )}
              <HoursList rows={report.rows} showPerson={!person} extra={(r) => <RowControls row={r} isOwn={r.user_id === adminId} busy={busy} act={act} />} />
            </>
          )}
        </section>
        <TimerSettings people={people} />
      </div>
    </main>
  );
}
