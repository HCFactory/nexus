'use client';

import { useState } from 'react';

import { addTimerTask, answerIdleTime } from '@/app/actions/workTimer';
import { Button, Input } from '@/components/ui';
import { formatDay, formatDuration, formatTime, hawaiiDay, projectLabel } from '@/lib/workTimer/format';
import type { TimerState } from '@/lib/workTimer/types';

import type { Act } from './TimerPage';

const period = (start: string, end: string) =>
  `${formatDay(hawaiiDay(new Date(start)))}, ${formatTime(start)} to ${formatTime(end)} (${formatDuration((Date.parse(end) - Date.parse(start)) / 1000)})`;

function IdleQuestion({ block, busy, act }: { block: TimerState['idle_questions'][number]; busy: boolean; act: Act }) {
  const [reason, setReason] = useState('');
  return (
    <li className="space-y-2">
      <p className="text-sm font-medium text-foreground">You were away {period(block.started_at, block.ended_at)}</p>
      <div className="flex flex-wrap gap-2">
        <Input
          className="min-w-48 flex-1"
          aria-label="Reason to keep this time"
          placeholder="Reason, if you were working"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Button variant="outline" disabled={busy || !reason.trim()} onClick={() => void act(() => answerIdleTime(block.block_id, 'keep', reason))}>
          Keep
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void act(() => answerIdleTime(block.block_id, 'discard', reason))}>
          Discard
        </Button>
      </div>
    </li>
  );
}

function MissingTask({ segment, busy, act }: { segment: TimerState['needs_task'][number]; busy: boolean; act: Act }) {
  const [task, setTask] = useState('');
  return (
    <li>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => addTimerTask(segment.segment_id, task));
        }}
      >
        <p className="text-sm font-medium text-foreground">
          {projectLabel(segment.project_name)}: {period(segment.started_at, segment.ended_at)}
        </p>
        <div className="flex gap-2">
          <Input aria-label="Missing task" placeholder="What did you work on?" maxLength={500} value={task} onChange={(e) => setTask(e.target.value)} />
          <Button type="submit" variant="outline" disabled={busy || !task.trim()}>
            Save
          </Button>
        </div>
      </form>
    </li>
  );
}

/** Idle time to keep or discard, and finished time without a task. */
export function UnfinishedTime({ state, busy, act }: { state: TimerState; busy: boolean; act: Act }) {
  return (
    <>
      {state.idle_questions.length > 0 && (
        <section className="space-y-4 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
          <div>
            <h2 className="text-lg font-semibold text-foreground">Keep or discard?</h2>
            <p className="text-sm text-foreground-muted">Time away is not counted unless you keep it.</p>
          </div>
          <ul className="space-y-4">
            {state.idle_questions.map((block) => (
              <IdleQuestion key={block.block_id} block={block} busy={busy} act={act} />
            ))}
          </ul>
        </section>
      )}
      {state.needs_task.length > 0 && (
        <section className="space-y-4 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
          <h2 className="text-lg font-semibold text-foreground">Needs a task</h2>
          <ul className="space-y-4">
            {state.needs_task.map((segment) => (
              <MissingTask key={segment.segment_id} segment={segment} busy={busy} act={act} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
