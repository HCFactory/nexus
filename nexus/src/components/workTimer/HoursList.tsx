import { Badge } from '@/components/ui';
import { FLAG_LABELS, formatDay, formatDuration, formatTime, projectLabel } from '@/lib/workTimer/format';
import type { HoursReport } from '@/lib/workTimer/types';

export type HoursRow = HoursReport['rows'][number];

/** Finished time by day, newest first. `extra` adds controls or details under a row. */
export function HoursList({ rows, showPerson = false, extra }: { rows: HoursRow[]; showPerson?: boolean; extra: (row: HoursRow) => React.ReactNode }) {
  if (rows.length === 0) return <p className="text-sm text-foreground-muted">No finished time in these dates.</p>;
  const days = [...new Set(rows.map((r) => r.date))].sort().reverse();
  return days.map((day) => {
    const ofDay = rows.filter((r) => r.date === day);
    return (
      <div key={day}>
        <h3 className="flex justify-between border-b border-border pb-1 text-sm font-medium text-foreground">
          <span>{formatDay(day)}</span>
          <span className="tabular-nums">{formatDuration(ofDay.reduce((sum, r) => sum + r.seconds, 0))}</span>
        </h3>
        <ul>
          {ofDay.map((r) => (
            <li key={`${r.segment_id}-${r.date}`} className="space-y-2 py-2 text-sm">
              <div className="flex justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="text-foreground">
                    {showPerson && <span className="font-medium">{r.person}: </span>}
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
              </div>
              {extra(r)}
            </li>
          ))}
        </ul>
      </div>
    );
  });
}
