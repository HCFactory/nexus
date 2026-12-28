'use client';

import { useEffect, useState } from 'react';

import { getMyHours, listMyRequests, requestEdit } from '@/app/actions/workHours';
import { Badge, Button } from '@/components/ui';
import { formatDay, formatDuration, formatTime, hawaiiDay } from '@/lib/workTimer/format';
import type { EditRequest, HoursReport, ProposedEdit } from '@/lib/workTimer/types';
import type { WorkProject } from '@/types/database';

import { DateRange, useDateRange } from './DateRange';
import { EntryEditor } from './EntryEditor';
import { HoursList } from './HoursList';
import type { Act } from './useAct';

const STATUS = { pending: 'Waiting for an admin', approved: 'Approved', rejected: 'Not approved', replaced: 'Replaced by a newer request' };

/** The person's own finished time, with requests to change it. `revision` changes when it should reload. */
export function TimerHistory({
  organizationId,
  projects,
  revision,
  busy,
  act,
}: {
  organizationId: string | null;
  projects: WorkProject[];
  revision: string;
  busy: boolean;
  act: Act;
}) {
  const range = useDateRange();
  const { from, to } = range;
  const [report, setReport] = useState<HoursReport | null>(null);
  const [requests, setRequests] = useState<EditRequest[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** The row being changed, or 'new' for missed time. */
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    if (!from || !to) return;
    Promise.all([getMyHours(from, to), listMyRequests()]).then(
      ([result, own]) => {
        if (!live) return;
        setReport(result.ok ? result.data : null);
        setError(result.ok ? null : result.error);
        setRequests(own);
      },
      () => {
        if (!live) return;
        setReport(null);
        setError('Could not load your hours. Reload the page.');
      },
    );
    return () => {
      live = false;
    };
  }, [from, to, revision]);

  const editor = (entryId: string | null) => (
    <EntryEditor
      entryId={entryId}
      projects={entryId ? projects : projects.filter((p) => p.organization_id === organizationId)}
      submitLabel="Send request"
      busy={busy}
      onCancel={() => setEditing(null)}
      onSubmit={(proposed: ProposedEdit, reason, version) =>
        void act(() => requestEdit(entryId, version, proposed, reason)).then((ok) => ok && setEditing(null))
      }
    />
  );

  return (
    <section className="space-y-4 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Your hours</h2>
          {report && <p className="text-sm text-foreground-muted">Total: {formatDuration(report.total_seconds)}</p>}
        </div>
        <DateRange {...range} />
      </div>
      {editing === 'new' ? editor(null) : <Button variant="outline" onClick={() => setEditing('new')}>Add missed time</Button>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {report && (
        <HoursList
          rows={report.rows}
          extra={(r) => {
            const key = `${r.segment_id}-${r.date}`;
            if (editing === key) return editor(r.entry_id);
            return (
              <Button variant="ghost" size="sm" className="-ml-3" onClick={() => setEditing(key)}>
                Request a change
              </Button>
            );
          }}
        />
      )}
      {requests.length > 0 && (
        <div className="space-y-2">
          <h3 className="border-b border-border pb-1 text-sm font-medium text-foreground">Your requests</h3>
          <ul className="space-y-2 text-sm">
            {requests.map((r) => (
              <li key={r.id} className="space-y-1">
                <p className="text-foreground">
                  {r.before ? 'Change' : 'Add'} {formatDay(hawaiiDay(new Date(r.after.started_at)))}, {formatTime(r.after.started_at)} to {formatTime(r.after.ended_at!)}{' '}
                  <Badge variant="secondary">{STATUS[r.status]}</Badge>
                </p>
                <p className="break-words text-foreground-muted">
                  {r.reason}
                  {r.decision_note && `. Admin: ${r.decision_note}`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
