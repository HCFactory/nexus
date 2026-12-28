'use client';

import { useEffect, useId, useState } from 'react';

import { getEntry } from '@/app/actions/workHours';
import { Button, Input, Label } from '@/components/ui';
import { formatTime, fromHawaiiInput, hawaiiDay, projectLabel, toHawaiiInput } from '@/lib/workTimer/format';
import type { IdleDecision, ProposedEdit, WorkEntry } from '@/lib/workTimer/types';
import type { WorkProject } from '@/types/database';

const FIELD = 'h-9 w-full min-w-0 rounded-md border border-border bg-surface px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary';

function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-48 flex-1 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}

/** Builds one change to a finished entry, or a new entry when `entryId` is null. */
export function EntryEditor({
  entryId,
  projects,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  entryId: string | null;
  projects: WorkProject[];
  submitLabel: string;
  busy: boolean;
  onSubmit: (proposed: ProposedEdit, reason: string, version: number | null) => void;
  onCancel: () => void;
}) {
  const [entry, setEntry] = useState<WorkEntry | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!entryId) return;
    let live = true;
    getEntry(entryId).then((e) => live && setEntry(e), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [entryId]);

  if (failed) return <p role="alert" className="text-sm text-destructive">Could not load this entry. Reload the page.</p>;
  if (entryId && !entry) return <p className="text-sm text-foreground-muted">Loading...</p>;
  return <EditorForm key={entry?.id} entry={entry} {...{ projects, submitLabel, busy, onSubmit, onCancel }} />;
}

type Kind = ProposedEdit['kind'];

function EditorForm({
  entry,
  projects,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  entry: WorkEntry | null;
  projects: WorkProject[];
  submitLabel: string;
  busy: boolean;
  onSubmit: (proposed: ProposedEdit, reason: string, version: number | null) => void;
  onCancel: () => void;
}) {
  const today = hawaiiDay(new Date());
  const firstStart = entry ? toHawaiiInput(entry.started_at) : `${today}T08:00`;
  const firstEnd = entry ? toHawaiiInput(entry.ended_at!) : `${today}T09:00`;
  const [kind, setKind] = useState<Kind>(entry ? 'change_times' : 'add_entry');
  const [start, setStart] = useState(firstStart);
  const [end, setEnd] = useState(firstEnd);
  const [segmentId, setSegmentId] = useState(entry?.segments[0].id ?? '');
  const [projectId, setProjectId] = useState(entry?.segments[0].project_id ?? '');
  const [blockId, setBlockId] = useState(entry?.idle_blocks[0]?.id ?? '');
  const [decision, setDecision] = useState<IdleDecision>('keep');
  const [task, setTask] = useState('');
  const [reason, setReason] = useState('');

  // A field left alone keeps its exact time, seconds included.
  const times = {
    started_at: entry && start === firstStart ? entry.started_at : fromHawaiiInput(start),
    ended_at: entry && end === firstEnd ? entry.ended_at! : fromHawaiiInput(end),
  };
  const proposals: Record<Kind, ProposedEdit> = {
    add_entry: { kind: 'add_entry', ...times, project_id: projectId || null, tasks: [task] },
    change_times: { kind: 'change_times', ...times },
    change_project: { kind: 'change_project', segment_id: segmentId, project_id: projectId || null },
    change_idle: { kind: 'change_idle', block_id: blockId, decision },
  };
  const ready = Boolean(reason.trim() && start && end && (kind !== 'add_entry' || task.trim()));
  const showTimes = kind === 'add_entry' || kind === 'change_times';
  const showProject = kind === 'add_entry' || kind === 'change_project';
  const usable = entry ? projects.filter((p) => p.organization_id === entry.organization_id) : projects;

  return (
    <form
      aria-label={entry ? 'Change entry' : 'Add missed time'}
      className="space-y-4 rounded-md border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(proposals[kind], reason, entry?.version ?? null);
      }}
    >
      {entry && (
        <Field label="What to change">
          {(id) => (
            <select id={id} className={FIELD} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="change_times">Start and end time</option>
              <option value="change_project">Project</option>
              {entry.idle_blocks.length > 0 && <option value="change_idle">Time away: keep or discard</option>}
            </select>
          )}
        </Field>
      )}
      {showTimes && (
        <div className="flex flex-wrap gap-3">
          <Field label="Start (Hawaii time)">
            {(id) => <Input id={id} type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />}
          </Field>
          <Field label="End (Hawaii time)">
            {(id) => <Input id={id} type="datetime-local" required value={end} onChange={(e) => setEnd(e.target.value)} />}
          </Field>
        </div>
      )}
      {kind === 'change_project' && entry!.segments.length > 1 && (
        <Field label="Which part">
          {(id) => (
            <select
              id={id}
              className={FIELD}
              value={segmentId}
              onChange={(e) => {
                setSegmentId(e.target.value);
                setProjectId(entry!.segments.find((s) => s.id === e.target.value)?.project_id ?? '');
              }}
            >
              {entry!.segments.map((s) => (
                <option key={s.id} value={s.id}>
                  {projectLabel(s.project_name)}, {formatTime(s.started_at)} to {formatTime(s.ended_at!)}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {showProject && (
        <Field label="Project">
          {(id) => (
            <select id={id} className={FIELD} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Internal work (no project)</option>
              {usable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {kind === 'change_idle' && (
        <div className="flex flex-wrap gap-3">
          <Field label="Time away">
            {(id) => (
              <select id={id} className={FIELD} value={blockId} onChange={(e) => setBlockId(e.target.value)}>
                {entry!.idle_blocks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {formatTime(b.started_at)} to {formatTime(b.ended_at!)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Decision">
            {(id) => (
              <select id={id} className={FIELD} value={decision} onChange={(e) => setDecision(e.target.value as IdleDecision)}>
                <option value="keep">Keep: count it as work</option>
                <option value="discard">Discard</option>
              </select>
            )}
          </Field>
        </div>
      )}
      {kind === 'add_entry' && (
        <Field label="Task">{(id) => <Input id={id} value={task} maxLength={500} placeholder="What was done" onChange={(e) => setTask(e.target.value)} />}</Field>
      )}
      <Field label="Reason">{(id) => <Input id={id} value={reason} placeholder="Why this change is needed" onChange={(e) => setReason(e.target.value)} />}</Field>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy || !ready}>
          {submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
