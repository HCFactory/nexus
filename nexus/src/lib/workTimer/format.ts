import type { HoursFlag, WorkEntry } from './types';

const HAWAII = 'Pacific/Honolulu';

export const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', { timeZone: HAWAII, hour: 'numeric', minute: '2-digit' });

/** YYYY-MM-DDTHH:MM in Hawaii, for a date and time field. */
export const toHawaiiInput = (iso: string) =>
  new Date(iso).toLocaleString('sv-SE', { timeZone: HAWAII, dateStyle: 'short', timeStyle: 'short' }).replace(' ', 'T');

/** Hawaii has no daylight saving time, so its offset is always the same. */
export const fromHawaiiInput = (value: string) => `${value}:00-10:00`;

/** YYYY-MM-DD in Hawaii, `daysAgo` days before `date`. */
export const hawaiiDay = (date: Date, daysAgo = 0) =>
  new Date(date.getTime() - daysAgo * 86_400_000).toLocaleDateString('en-CA', { timeZone: HAWAII });

/** For a YYYY-MM-DD day, which has no time zone of its own. */
export const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });

export const formatDuration = (seconds: number) => {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

export const formatClock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
};

/** For the running clock only. Saved hours always come from the database, by the same rule: idle time counts only if kept. */
export function countedSeconds(entry: WorkEntry, segment: WorkEntry['segments'][number], now: number): number {
  const start = Date.parse(segment.started_at);
  const end = segment.ended_at ? Date.parse(segment.ended_at) : now;
  const idle = entry.idle_blocks
    .filter((b) => b.decision !== 'keep')
    .map((b) => Math.min(b.ended_at ? Date.parse(b.ended_at) : now, end) - Math.max(Date.parse(b.started_at), start))
    .reduce((sum, ms) => sum + Math.max(0, ms), 0);
  return (end - start - idle) / 1000;
}

export const projectLabel = (name: string | null) => name ?? 'Internal work';

export const FLAG_LABELS: Record<HoursFlag, string> = {
  lost_contact: 'Stopped: lost contact',
  needs_task: 'Needs a task',
  idle_unanswered: 'Idle time to answer',
  idle_kept: 'Idle time kept',
  pending_request: 'Change requested',
};
