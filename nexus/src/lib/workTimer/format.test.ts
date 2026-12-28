import { describe, expect, it } from 'vitest';

import { countedSeconds, formatClock, formatDay, formatDuration, formatTime, fromHawaiiInput, hawaiiDay, toHawaiiInput } from './format';
import type { WorkEntry } from './types';

const at = (time: string) => `2026-03-02T${time}:00-10:00`;
const block = (start: string, end: string | null, decision: 'keep' | 'discard' | null = null) => ({
  id: start, started_at: at(start), ended_at: end && at(end), decision, reason: null,
});
const entry = (idle_blocks: WorkEntry['idle_blocks']): WorkEntry => ({
  id: 'e', organization_id: 'o', user_id: 'u', source: 'timer', started_at: at('08:00'), ended_at: null, end_reason: null,
  idle_limit_minutes: 10, version: 1, idle_blocks,
  segments: [{ id: 's', project_id: null, project_name: null, started_at: at('09:00'), ended_at: null, tasks: [] }],
});
const minutes = (blocks: WorkEntry['idle_blocks']) => {
  const e = entry(blocks);
  return countedSeconds(e, e.segments[0], Date.parse(at('10:00'))) / 60;
};

describe('countedSeconds', () => {
  it('leaves out idle time in this segment unless it was kept', () => {
    expect(minutes([])).toBe(60);
    expect(minutes([block('08:30', '09:10'), block('09:20', '09:30', 'discard'), block('09:40', '09:45', 'keep')])).toBe(40);
  });

  it('stands still while the person is away', () => {
    expect(minutes([block('09:15', null)])).toBe(15);
  });
});

describe('formatting', () => {
  it('uses Hawaii time and days, whatever the computer\'s time zone', () => {
    expect(formatTime('2026-03-03T09:30:00Z')).toBe('11:30 PM');
    expect(hawaiiDay(new Date('2026-03-03T09:30:00Z'))).toBe('2026-03-02');
    expect(hawaiiDay(new Date('2026-03-03T09:30:00Z'), 6)).toBe('2026-02-24');
    expect(formatDay('2026-03-02')).toBe('Mon, Mar 2');
  });

  it('fills and reads date and time fields in Hawaii time', () => {
    expect(toHawaiiInput('2026-03-03T09:30:45Z')).toBe('2026-03-02T23:30');
    expect(new Date(fromHawaiiInput('2026-03-02T23:30')).toISOString()).toBe('2026-03-03T09:30:00.000Z');
  });

  it('shows lengths', () => {
    expect([formatDuration(59), formatDuration(3540), formatDuration(3660)]).toEqual(['0 min', '59 min', '1 h 1 min']);
    expect([formatClock(-1), formatClock(36_061)]).toEqual(['00:00:00', '10:01:01']);
  });
});
