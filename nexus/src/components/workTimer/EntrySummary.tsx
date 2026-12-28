import { countedSeconds, formatDay, formatDuration, formatTime, hawaiiDay, projectLabel } from '@/lib/workTimer/format';
import type { WorkEntry } from '@/lib/workTimer/types';

const DECISIONS = { keep: 'kept', discard: 'discarded' };

/** One version of a finished entry, for comparing before and after. */
export function EntrySummary({ title, entry }: { title: string; entry: WorkEntry }) {
  const counted = entry.segments.reduce((sum, s) => sum + countedSeconds(entry, s, Date.parse(entry.ended_at!)), 0);
  return (
    <div className="min-w-0 flex-1 space-y-1 rounded-md border border-border p-3 text-sm">
      <p className="font-medium text-foreground">
        {title}: {formatDuration(counted)}
      </p>
      <p className="text-foreground-muted">
        {formatDay(hawaiiDay(new Date(entry.started_at)))}, {formatTime(entry.started_at)} to {formatTime(entry.ended_at!)}
      </p>
      <ul className="space-y-1 text-foreground-muted">
        {entry.segments.map((s) => (
          <li key={s.id} className="break-words">
            <span className="text-foreground">{projectLabel(s.project_name)}</span> {formatTime(s.started_at)} to {formatTime(s.ended_at!)}
            {s.tasks.length > 0 && `: ${s.tasks.join('; ')}`}
          </li>
        ))}
        {entry.idle_blocks.map((b) => (
          <li key={b.id} className="break-words">
            Away {formatTime(b.started_at)} to {formatTime(b.ended_at!)}, {b.decision ? DECISIONS[b.decision] : 'not answered'}
            {b.reason && `: ${b.reason}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
