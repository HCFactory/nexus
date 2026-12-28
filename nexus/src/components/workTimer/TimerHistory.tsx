'use client';

import { useEffect, useId, useState } from 'react';

import { getHours } from '@/app/actions/workHours';
import { Badge, Input, Label } from '@/components/ui';
import { FLAG_LABELS, formatDay, formatDuration, formatTime, hawaiiDay, projectLabel } from '@/lib/workTimer/format';
import type { HoursReport } from '@/lib/workTimer/types';

/** The person's own finished time. `revision` changes when it should reload. */
export function TimerHistory({ userId, revision }: { userId: string; revision: string }) {
  const id = useId();
  const [from, setFrom] = useState(() => hawaiiDay(new Date(), 6));
  const [to, setTo] = useState(() => hawaiiDay(new Date()));
  const [report, setReport] = useState<HoursReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    if (!from || !to) return;
    getHours(userId, from, to).then(
      (result) => {
        if (!live) return;
        setReport(result.ok ? result.data : null);
        setError(result.ok ? null : result.error);
      },
      () => live && setError('Could not load your hours. Reload the page.'),
    );
    return () => {
      live = false;
    };
  }, [userId, from, to, revision]);

  const days = [...new Set(report?.rows.map((r) => r.date))].sort().reverse();

  return (
    <section className="space-y-4 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Your hours</h2>
          {report && <p className="text-sm text-foreground-muted">Total: {formatDuration(report.total_seconds)}</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          <div className="space-y-1">
            <Label htmlFor={`${id}-from`}>From</Label>
            <Input id={`${id}-from`} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-to`}>To</Label>
            <Input id={`${id}-to`} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {report && days.length === 0 && <p className="text-sm text-foreground-muted">No finished time in these dates.</p>}
      {days.map((day) => {
        const rows = report!.rows.filter((r) => r.date === day);
        return (
          <div key={day}>
            <h3 className="flex justify-between border-b border-border pb-1 text-sm font-medium text-foreground">
              <span>{formatDay(day)}</span>
              <span className="tabular-nums">{formatDuration(rows.reduce((sum, r) => sum + r.seconds, 0))}</span>
            </h3>
            <ul>
              {rows.map((r) => (
                <li key={`${r.segment_id}-${r.date}`} className="flex justify-between gap-4 py-2 text-sm">
                  <div className="min-w-0 space-y-1">
                    <p className="text-foreground">
                      {projectLabel(r.project_name)}{' '}
                      <span className="text-foreground-muted">
                        {formatTime(r.started_at)} to {formatTime(r.ended_at)}
                      </span>
                    </p>
                    {r.tasks.length > 0 && <p className="break-words text-foreground-muted">{r.tasks.join('; ')}</p>}
                    {r.flags.length > 0 && (
                      <p className="flex flex-wrap gap-1">
                        {r.flags.map((flag) => (
                          <Badge key={flag} variant="secondary">
                            {FLAG_LABELS[flag]}
                          </Badge>
                        ))}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 tabular-nums text-foreground">{formatDuration(r.seconds)}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
