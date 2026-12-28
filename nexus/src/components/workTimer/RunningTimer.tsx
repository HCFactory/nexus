'use client';

import { Square } from 'lucide-react';
import { useId, useState, useSyncExternalStore } from 'react';

import { addTimerTask, stopTimer, switchTimer } from '@/app/actions/workTimer';
import { Button, Input, Label } from '@/components/ui';
import { readContactText, saveContact, subscribeToContact } from '@/lib/workTimer/contact';
import { countedSeconds, formatClock, formatTime, projectLabel } from '@/lib/workTimer/format';
import type { WorkEntry } from '@/lib/workTimer/types';

import { ProjectPicker, type ProjectProps } from './ProjectPicker';
import type { Act } from './useAct';

export function RunningTimer({
  entry,
  away,
  serverNow,
  busy,
  act,
  ...projectProps
}: ProjectProps & { entry: WorkEntry; away: boolean; serverNow: number; busy: boolean; act: Act }) {
  const segment = entry.segments[entry.segments.length - 1];
  const taskId = useId();
  const [task, setTask] = useState('');
  const [switching, setSwitching] = useState(false);
  const [nextProject, setNextProject] = useState<string | null>(null);
  const startedHere = useSyncExternalStore(subscribeToContact, readContactText, () => null)?.includes(entry.id) ?? false;

  const needsTask = segment.tasks.length === 0 && !task.trim();

  return (
    <section aria-label="Running timer" className="space-y-5 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-foreground-muted">{away ? 'Paused: you are away' : 'Working on'}</p>
          <p className="text-lg font-semibold text-foreground">{projectLabel(segment.project_name)}</p>
          <p className="text-sm text-foreground-muted">
            Since {formatTime(segment.started_at)}
            {entry.segments.length > 1 && `, timer started ${formatTime(entry.started_at)}`}
          </p>
        </div>
        <p role="timer" aria-label="Time on this project" className="text-3xl font-semibold tabular-nums text-foreground">
          {formatClock(countedSeconds(entry, segment, serverNow))}
        </p>
      </div>
      {!startedHere && (
        <p className="rounded-md bg-info-subtle px-4 py-3 text-sm text-foreground">This browser is not keeping this timer running. If you started it on another computer or browser, keep Nexus open there. If not, it stops within 10 minutes: stop it here and start again.</p>
      )}

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => addTimerTask(segment.id, task)).then((ok) => ok && setTask(''));
        }}
      >
        <Label htmlFor={taskId}>What are you working on?</Label>
        {segment.tasks.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
            {segment.tasks.map((t, i) => (
              <li key={i} className="break-words">{t}</li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <Input id={taskId} value={task} maxLength={500} placeholder="Describe the task" onChange={(e) => setTask(e.target.value)} />
          <Button type="submit" variant="outline" disabled={busy || !task.trim()}>
            Add task
          </Button>
        </div>
      </form>

      {switching && (
        <div className="space-y-3 rounded-md border border-border p-4">
          <ProjectPicker label="Switch to" value={nextProject} onChange={setNextProject} busy={busy} act={act} {...projectProps} />
          <div className="flex gap-2">
            <Button disabled={busy || needsTask || nextProject === segment.project_id} onClick={() => void act(() => switchTimer(nextProject, task))}>
              Switch
            </Button>
            <Button variant="ghost" onClick={() => setSwitching(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="destructive" size="lg" disabled={busy || needsTask} onClick={() => void act(() => stopTimer(task), () => saveContact(null))}>
          <Square /> Stop
        </Button>
        {!switching && (
          <Button variant="outline" size="lg" onClick={() => setSwitching(true)}>
            Switch project
          </Button>
        )}
        {needsTask && <p className="text-sm text-foreground-muted">Describe the task before you stop or switch.</p>}
      </div>
    </section>
  );
}
