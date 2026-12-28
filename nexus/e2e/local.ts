import { execFileSync } from 'node:child_process';

import { expect, type CDPSession, type Page } from '@playwright/test';

const CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_nexus-timer-local';
const ORIGIN = 'http://localhost:3100';

/** Runs SQL in the local test database, as its owner. */
export const db = (sql: string) =>
  execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'], {
    input: sql,
    encoding: 'utf8',
  }).trim();

export const idOf = (person: string) => db(`select id from public.users where email = '${person}@example.test'`);

/** Removes the made-up people's timer data and turns their switches back to normal. */
export function reset(): void {
  const people = `(select id from public.users where email like '%@example.test')`;
  const entries = `(select id from public.work_entries where user_id in ${people})`;
  db(`begin;
    delete from public.work_audit_log where user_id in ${people};
    delete from public.work_edit_requests where user_id in ${people};
    delete from public.work_idle_blocks where entry_id in ${entries};
    delete from public.work_segments where entry_id in ${entries};
    delete from public.work_entries where user_id in ${people};
    delete from public.work_projects where owner_user_id in ${people};
    update public.users set permissions = jsonb_set(permissions, '{functionalRoles,tracksTime}', to_jsonb(email in ('tracker@example.test', 'admin-tracker@example.test')))
    where id in ${people};
    commit;`);
}

export async function login(page: Page, person: string): Promise<void> {
  await page.goto('/login');
  await expect(async () => {
    await page.getByLabel('Email').fill(`${person}@example.test`);
    await page.getByLabel('Password').fill('local-only-password');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 5_000 });
  }).toPass();
}

export interface Device {
  cdp: CDPSession;
  set: (user: 'active' | 'idle', screen?: 'unlocked' | 'locked') => Promise<void>;
}

/** Each test has its own browser context; without its id the setting goes to the default one. */
export async function setIdlePermission(cdp: CDPSession, setting: 'granted' | 'denied'): Promise<void> {
  const { targetInfo } = await cdp.send('Target.getTargetInfo');
  await cdp.send('Browser.setPermission', {
    origin: ORIGIN,
    permission: { name: 'idle-detection' },
    setting,
    browserContextId: targetInfo.browserContextId,
  });
}

/**
 * Lets the page detect idle time, starting active and unlocked. Without a
 * window the browser calls itself "Headless", so its normal name is restored.
 */
export async function asComputer(page: Page, brand: 'Google Chrome' | 'Microsoft Edge'): Promise<Device> {
  const cdp = await page.context().newCDPSession(page);
  const userAgent = (await page.evaluate(() => navigator.userAgent)).replace('Headless', '');
  const version = /Chrome\/(\d+)/.exec(userAgent)![1];
  await cdp.send('Emulation.setUserAgentOverride', {
    userAgent,
    userAgentMetadata: {
      brands: [{ brand, version }, { brand: 'Chromium', version }],
      platform: 'macOS', platformVersion: '14.0.0', architecture: 'arm', model: '', mobile: false,
    },
  });
  await setIdlePermission(cdp, 'granted');
  const set: Device['set'] = async (user, screen = 'unlocked') => {
    await cdp.send('Emulation.setIdleOverride', { isUserActive: user === 'active', isScreenUnlocked: screen === 'unlocked' });
  };
  await set('active');
  return { cdp, set };
}
