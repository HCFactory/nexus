/**
 * Contact between the computer running a timer and the server. Start stores a
 * contact in this browser; every open Nexus tab then reports whether the
 * person is active or idle, until the server says it no longer counts.
 */

export interface Contact {
  token: string;
  userId: string;
  entryId: string;
  idleLimitMinutes: number;
}

export type ContactProblem = 'no_permission' | 'signed_out' | 'offline' | 'tracking_off';

interface IdleDetector extends EventTarget {
  readonly userState: 'active' | 'idle' | null;
  readonly screenState: 'locked' | 'unlocked' | null;
  start(options: { threshold: number; signal: AbortSignal }): Promise<void>;
}

declare global {
  interface Window {
    IdleDetector?: { new (): IdleDetector; requestPermission(): Promise<PermissionState> };
  }
}

const CONTACT_KEY = 'nexus.work-timer.contact';
const LAST_SENT_KEY = 'nexus.work-timer.last-sent';
const CHANGED = 'nexus-work-timer-contact';

const TICK_MS = 30_000;
/** A hidden tab stays quiet if any tab in this browser reported this recently. */
const QUIET_MS = 45_000;
/** After a longer gap than this the tab was frozen or asleep, so the detector may hold an old state. */
const FROZEN_MS = 120_000;
const REPLY_TIMEOUT_MS = 15_000;

/** The stored text, so React can compare it between renders. */
export const readContactText = () => localStorage.getItem(CONTACT_KEY);

export function saveContact(contact: Contact | null): void {
  if (contact) localStorage.setItem(CONTACT_KEY, JSON.stringify(contact));
  else localStorage.removeItem(CONTACT_KEY);
  window.dispatchEvent(new Event(CHANGED));
}

export function subscribeToContact(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** Reports until the returned function is called. `onProblem(null)` means contact is working. */
export function keepContact(contact: Contact, onProblem: (problem: ContactProblem | null) => void): () => void {
  const stopping = new AbortController();
  const { signal } = stopping;
  let detector: IdleDetector | null = null;
  let detecting = new AbortController();
  let idle = false;
  let lastRun = Date.now();
  let queue = Promise.resolve();

  // Chrome sometimes reports "active" on a locked, untouched computer, so idle
  // lasts until the screen is unlocked. Locking alone does not count as idle.
  const note = (d: IdleDetector) => {
    idle = d.userState === 'idle' || (idle && d.screenState === 'locked');
  };

  const listen = async () => {
    detecting.abort();
    detecting = new AbortController();
    detector = null;
    if (!window.IdleDetector) throw new Error('No idle detection');
    const next = new window.IdleDetector();
    next.addEventListener('change', () => {
      if (detector !== next) return;
      note(next);
      report();
    });
    await next.start({ threshold: contact.idleLimitMinutes * 60_000, signal: detecting.signal });
    detector = next;
    note(next);
  };

  const post = async () => {
    let problem: ContactProblem | null = null;
    try {
      const reply = await fetch('/api/work-timer/heartbeat', {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: contact.token, state: idle ? 'idle' : 'active' }),
        signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
      });
      // Signed out, the request is redirected to the login page, which answers 200.
      if (reply.redirected || reply.status === 401) problem = 'signed_out';
      else if (reply.ok) localStorage.setItem(LAST_SENT_KEY, String(Date.now()));
      else if (reply.status !== 409) problem = 'offline';
      else if ((await reply.json()).reason === 'tracking_off') problem = 'tracking_off';
      else if (readContactText()?.includes(contact.token)) saveContact(null);
    } catch {
      problem = 'offline';
    }
    if (!signal.aborted) onProblem(problem);
  };

  const run = async (always: boolean) => {
    const now = Date.now();
    const frozen = now - lastRun > FROZEN_MS;
    lastRun = now;
    const permission = await navigator.permissions.query({ name: 'idle-detection' as PermissionName });
    if (permission.state !== 'granted') detector = null;
    if (!detector || frozen) {
      try {
        await listen();
      } catch {
        if (!signal.aborted) onProblem('no_permission');
        return;
      }
    }
    if (signal.aborted) return;
    // Negative if the computer's clock was set back, which must not silence the tab.
    const sinceSent = now - Number(localStorage.getItem(LAST_SENT_KEY));
    if (!always && document.hidden && sinceSent >= 0 && sinceSent < QUIET_MS) return;
    await post();
  };

  // One at a time, so a report never goes out while the detector restarts.
  const enqueue = (always: boolean) => {
    queue = queue.then(() => (signal.aborted ? undefined : run(always))).catch((error) => console.error('Work timer contact failed:', error));
  };
  const report = () => enqueue(true);

  const interval = setInterval(() => enqueue(false), TICK_MS);
  document.addEventListener('visibilitychange', () => !document.hidden && report(), { signal });
  document.addEventListener('resume', report, { signal });
  window.addEventListener('online', report, { signal });
  window.addEventListener('pagehide', () => detector && void post(), { signal });
  // A held lock discourages browsers from putting the tab to sleep.
  navigator.locks
    ?.request(`nexus-work-timer-${contact.token}-${Math.random()}`, { signal }, () => new Promise<void>((release) => signal.addEventListener('abort', () => release())))
    .catch(() => undefined);
  report();

  return () => {
    clearInterval(interval);
    stopping.abort();
    detecting.abort();
  };
}
