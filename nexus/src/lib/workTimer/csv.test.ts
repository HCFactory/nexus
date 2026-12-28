import { describe, expect, it } from 'vitest';

import { hoursCsv } from './csv';
import type { HoursReport } from './types';

const row = (over: Partial<HoursReport['rows'][number]>): HoursReport['rows'][number] => ({
  entry_id: 'e', segment_id: 's', user_id: 'u', person: 'Leilani', date: '2026-03-02', project_id: null, project_name: null,
  started_at: '2026-03-02T18:00:00Z', ended_at: '2026-03-02T19:30:15Z', seconds: 5415, hours: 1.5,
  kept_idle_seconds: 0, unanswered_idle_seconds: 0, tasks: ['Labels'], source: 'timer', version: 1, flags: [], ...over,
});
const lines = (rows: HoursReport['rows']) => hoursCsv({ rows, total_seconds: 0, running: [] }).split('\r\n');

describe('hoursCsv', () => {
  it('writes one line per row, in Hawaii time, with the report\'s own seconds', () => {
    expect(lines([row({ tasks: ['Labels', 'Proofs'], flags: ['lost_contact', 'idle_kept'] })])).toEqual([
      '\uFEFFPerson,Date,Project,Start,End,Seconds,Hours,Tasks,Source,Flags',
      'Leilani,2026-03-02,Internal work,2026-03-02 08:00:00,2026-03-02 09:30:15,5415,1.5,Labels; Proofs,timer,lost_contact; idle_kept',
      '',
    ]);
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(lines([row({ project_name: 'Boxes, "gift"', tasks: ['a\nb'] })])[1]).toContain('"Boxes, ""gift""",');
    expect(hoursCsv({ rows: [row({ tasks: ['a\nb'] })], total_seconds: 0, running: [] })).toContain('"a\nb"');
  });

  it('keeps typed text from running as a spreadsheet formula', () => {
    for (const text of ['=1+1', '+1', '-1', '@SUM(A1)', ' =1']) {
      expect(lines([row({ project_name: text })])[1]).toContain(`,'${text},`);
    }
  });
});
