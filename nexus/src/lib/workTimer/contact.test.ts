import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { keepContact, readContactText, saveContact, type Contact, type ContactProblem } from './contact';

const contact: Contact = { token: 'token-1', userId: 'u1', entryId: 'e1', idleLimitMinutes: 10 };

type UserState = 'active' | 'idle';
type ScreenState = 'locked' | 'unlocked';
let detectors: FakeDetector[];
let device: { user: UserState; screen: ScreenState };
let permission: PermissionState;
let hidden: boolean;
let reply: () => Response;
let sent: string[];
let problems: (ContactProblem | null)[];
let stop: () => void;

class FakeDetector extends EventTarget {
  userState: UserState | null = null;
  screenState: ScreenState | null = null;
  threshold = 0;
  async start({ threshold }: { threshold: number }) {
    if (permission !== 'granted') throw new DOMException('no', 'NotAllowedError');
    this.threshold = threshold;
    this.read();
    detectors.push(this);
  }
  read() {
    this.userState = device.user;
    this.screenState = device.screen;
  }
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const change = async (next: Partial<typeof device>) => {
  Object.assign(device, next);
  const current = detectors.at(-1)!;
  current.read();
  current.dispatchEvent(new Event('change'));
  await settle();
};
const begin = async () => {
  stop = keepContact(contact, (p) => problems.push(p));
  await settle();
};
const accepted = () => Response.json({ accepted: true });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-03-02T20:00:00Z') });
  localStorage.clear();
  detectors = [];
  device = { user: 'active', screen: 'unlocked' };
  permission = 'granted';
  hidden = false;
  reply = accepted;
  sent = [];
  problems = [];
  vi.stubGlobal('IdleDetector', FakeDetector);
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string).state);
    return reply();
  }));
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: async () => ({ state: permission }) } });
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  saveContact(contact);
});

afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('keepContact', () => {
  it('reports at once, then every 30 seconds, using the entry\'s idle limit', async () => {
    await begin();
    expect(sent).toEqual(['active']);
    expect(detectors[0].threshold).toBe(600_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual(['active', 'active', 'active']);
  });

  it('reports idle and active changes at once', async () => {
    await begin();
    await change({ user: 'idle' });
    await change({ user: 'active' });
    expect(sent).toEqual(['active', 'idle', 'active']);
  });

  it('stays idle through a false "active" until the screen is unlocked', async () => {
    await begin();
    await change({ user: 'idle', screen: 'locked' });
    await change({ user: 'active' });
    expect(sent.at(-1)).toBe('idle');
    await change({ screen: 'unlocked' });
    expect(sent.at(-1)).toBe('active');
  });

  it('locking alone is not idle', async () => {
    await begin();
    await change({ screen: 'locked' });
    expect(sent.at(-1)).toBe('active');
  });

  it('a hidden tab is quiet while another tab reports, and speaks up when none does', async () => {
    await begin();
    hidden = true;
    localStorage.setItem('nexus.work-timer.last-sent', String(Date.now() + 20_000));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toHaveLength(2);
  });

  it('a hidden tab still reports after the clock is set back', async () => {
    await begin();
    hidden = true;
    localStorage.setItem('nexus.work-timer.last-sent', String(Date.now() + 3_600_000));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toHaveLength(2);
  });

  it('restarts the detector after a long freeze, and does not report the old state', async () => {
    await begin();
    await change({ user: 'idle' });
    device.user = 'active';
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(detectors).toHaveLength(2);
    expect(sent).toEqual(['active', 'idle', 'active']);
  });

  it('sends nothing without permission, says so, and recovers', async () => {
    await begin();
    permission = 'denied';
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toHaveLength(1);
    expect(problems.at(-1)).toBe('no_permission');
    permission = 'granted';
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toHaveLength(2);
    expect(problems.at(-1)).toBeNull();
  });

  it('a redirect to the login page is signed out, not success', async () => {
    reply = () => Object.defineProperty(new Response('<html>', { status: 200 }), 'redirected', { value: true });
    await begin();
    expect(problems).toEqual(['signed_out']);
  });

  it('says when Nexus cannot be reached, and keeps trying', async () => {
    reply = () => { throw new TypeError('Failed to fetch'); };
    await begin();
    expect(problems).toEqual(['offline']);
    reply = accepted;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(problems.at(-1)).toBeNull();
  });

  it('forgets the contact when the timer has ended, but not when tracking is off', async () => {
    reply = () => Response.json({ accepted: false, reason: 'tracking_off' }, { status: 409 });
    await begin();
    expect(problems).toEqual(['tracking_off']);
    expect(readContactText()).not.toBeNull();
    reply = () => Response.json({ accepted: false, reason: 'not_running' }, { status: 409 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(readContactText()).toBeNull();
  });

  it('sends nothing after it is stopped', async () => {
    await begin();
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sent).toHaveLength(1);
  });
});
