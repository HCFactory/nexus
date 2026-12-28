import { projectLabel } from './format';
import type { HoursReport } from './types';

const HEADER = ['Person', 'Date', 'Project', 'Start', 'End', 'Seconds', 'Hours', 'Tasks', 'Source', 'Flags'];

const hawaiiDateTime = (iso: string) => new Date(iso).toLocaleString('sv-SE', { timeZone: 'Pacific/Honolulu' });

function cell(value: string | number): string {
  // A spreadsheet would run text that starts like a formula.
  const text = typeof value === 'string' && /^\s*[=+\-@]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Without this mark, Excel can garble names with kahako and okina. */
const UTF8_MARK = '\uFEFF';

/** One line per project segment per Hawaii day, straight from the report, so it always matches the screen. */
export function hoursCsv(report: HoursReport): string {
  const lines = report.rows.map((r) => [
    r.person, r.date, projectLabel(r.project_name), hawaiiDateTime(r.started_at), hawaiiDateTime(r.ended_at),
    r.seconds, r.hours, r.tasks.join('; '), r.source, r.flags.join('; '),
  ]);
  return UTF8_MARK + [HEADER, ...lines].map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}
