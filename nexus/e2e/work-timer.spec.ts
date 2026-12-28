import { expect, test, type Page } from '@playwright/test';

import { asComputer, db, idOf, login, reset, type Device } from './local';

let device: Device;

const running = (page: Page) => page.getByRole('region', { name: 'Running timer' });
const stop = (page: Page) => page.getByRole('button', { name: 'Stop' });
const task = (page: Page) => page.getByLabel('What are you working on?');
const beats = (page: Page) => page.waitForResponse((r) => r.url().endsWith('/api/work-timer/heartbeat') && r.status() === 200);

async function start(page: Page) {
  await page.goto('/timer');
  const contact = beats(page);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(running(page)).toBeVisible();
  await contact;
}

test.beforeEach(async ({ page }, info) => {
  reset();
  await login(page, 'tracker');
  device = await asComputer(page, info.project.name === 'edge' ? 'Microsoft Edge' : 'Google Chrome');
});
test.afterAll(reset);

test('stop and switch need a task, and switching leaves no gap', async ({ page }) => {
  await start(page);
  await expect(stop(page)).toBeDisabled();
  await task(page).fill('Emails');
  await page.getByRole('button', { name: 'Switch project' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('New project name').fill('Holiday labels');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByLabel('Switch to')).toHaveValue(/.+/);
  await page.getByRole('button', { name: 'Switch', exact: true }).click();
  await expect(page.getByLabel('Switch to')).toBeHidden();
  await expect(running(page)).toContainText('Holiday labels');
  await task(page).fill('Front panel');
  await stop(page).click();
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  expect(db(`select count(*), bool_and(s.started_at = coalesce(previous, e.started_at)), max(s.ended_at) = max(e.ended_at)
    from (select *, lag(ended_at) over (order by started_at) as previous from public.work_segments) s
    join public.work_entries e on e.id = s.entry_id where e.user_id = '${idOf('tracker')}'`)).toBe('2|t|t');
});

test('time away pauses until the screen is unlocked, and keeping it needs a reason', async ({ page }) => {
  await start(page);
  await device.set('idle', 'locked');
  await expect(page.getByText('Paused: you are away')).toBeVisible({ timeout: 20_000 });
  const contact = beats(page);
  await device.set('active', 'locked');
  expect((await contact).request().postDataJSON().state).toBe('idle');
  expect(db('select count(*) from public.work_idle_blocks where ended_at is null')).toBe('1');

  await device.set('active', 'unlocked');
  await expect(page.getByRole('heading', { name: 'Keep or discard?' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Keep' })).toBeDisabled();
  await page.getByLabel('Reason to keep this time').fill('Client call');
  await page.getByRole('button', { name: 'Keep' }).click();
  await expect(page.getByRole('heading', { name: 'Keep or discard?' })).toBeHidden();
  expect(db('select decision, reason from public.work_idle_blocks')).toBe('keep|Client call');
});

test('any Nexus page keeps the timer running, and a permission change does not restart it', async ({ page }) => {
  await start(page);
  const contact = beats(page);
  await page.goto('/artwork');
  await contact;

  let restarted = 0;
  page.on('request', (r) => { if (r.url().endsWith('/heartbeat')) restarted += 1; });
  const refreshed = page.waitForResponse((r) => r.url().includes('_rsc'));
  db(`update public.users set permissions_version = permissions_version + 1, permissions_updated_at = now() where email = 'tracker@example.test'`);
  await refreshed;
  expect(restarted).toBe(0);
});

test('a frozen tab does not stop another tab from reporting', async ({ page, context }, info) => {
  await start(page);
  await device.cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  const other = await context.newPage();
  const otherDevice = await asComputer(other, info.project.name === 'edge' ? 'Microsoft Edge' : 'Google Chrome');
  await other.clock.install();
  const first = beats(other);
  await other.goto('/artwork');
  await first;
  const next = beats(other);
  await other.clock.runFor(30_000);
  await next;
  await otherDevice.cdp.detach();
});

test('closing every tab ends the entry at the last contact, and a late report does not revive it', async ({ page, context }, info) => {
  await start(page);
  await page.close();
  db(`begin;
    update public.work_segments set started_at = started_at - interval '40 minutes' where ended_at is null;
    update public.work_entries set started_at = started_at - interval '40 minutes', last_contact_at = last_contact_at - interval '15 minutes' where ended_at is null;
    commit;`);
  const later = await context.newPage();
  await asComputer(later, info.project.name === 'edge' ? 'Microsoft Edge' : 'Google Chrome');
  const refused = later.waitForResponse((r) => r.url().endsWith('/heartbeat') && r.status() === 409);
  await later.goto('/timer');
  await refused;
  await expect(later.getByText('Stopped: lost contact')).toBeVisible();
  expect(db('select end_reason, ended_at = last_contact_at from public.work_entries')).toBe('lost_contact|t');

  await later.getByLabel('Missing task').fill('Proofs');
  await later.getByRole('button', { name: 'Save' }).click();
  await expect(later.getByRole('heading', { name: 'Needs a task' })).toBeHidden();
  await expect(later.getByText('Proofs')).toBeVisible();
});

test('another device can stop the timer, and the computer notices', async ({ page, browser }) => {
  await start(page);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await phone.addInitScript(() => { delete window.IdleDetector; });
  const small = await phone.newPage();
  await login(small, 'tracker');
  await small.goto('/timer');
  await task(small).fill('Done for today');
  await stop(small).click();
  await expect(small.getByText('Chrome or Edge on a computer')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible({ timeout: 20_000 });
  await phone.close();
});

test('with tracking turned off, a running timer can be finished and then the page closes', async ({ page }) => {
  await start(page);
  db(`update public.users set permissions = jsonb_set(permissions, '{functionalRoles,tracksTime}', 'false') where email = 'tracker@example.test'`);
  await page.goto('/timer');
  await expect(page.getByText('Time tracking was turned off for you')).toBeVisible();
  await task(page).fill('Wrap up');
  await stop(page).click();
  await expect(page).not.toHaveURL(/\/timer/);
  await page.goto('/timer');
  await expect(page).not.toHaveURL(/\/timer/);
  expect((await page.request.get('/api/work-timer/state')).status()).toBe(403);
});

test('an approved request changes the hours, and the CSV matches the screen', async ({ page, browser }) => {
  const day = db(`select (now() at time zone 'Pacific/Honolulu')::date - 1`);
  db(`with e as (
      insert into public.work_entries (organization_id, user_id, source, started_at, ended_at, end_reason)
      select organization_id, id, 'manual', '${day}T08:00-10', '${day}T12:00-10', 'manual' from public.users where email = 'tracker@example.test' returning id
    ), s as (insert into public.work_segments (entry_id, started_at, ended_at) select id, '${day}T08:00-10', '${day}T12:00-10' from e returning id)
    insert into public.work_tasks (segment_id, description) select id, 'Layouts' from s;`);
  await page.goto('/timer');
  await expect(page.getByText('Total: 4 h 0 min')).toBeVisible();
  await page.getByRole('button', { name: 'Request a change' }).click();
  await page.getByLabel(/^End \(/).fill(`${day}T11:00`);
  await page.getByLabel('Reason').fill('Left early');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Waiting for an admin')).toBeVisible();
  await expect(page.getByText('Total: 4 h 0 min')).toBeVisible();

  const office = await browser.newContext();
  const admin = await office.newPage();
  await login(admin, 'admin');
  await admin.goto('/hours');
  await admin.getByRole('button', { name: 'Approve' }).click();
  await expect(admin.getByText('Total: 3 h 0 min')).toBeVisible();
  const download = admin.waitForEvent('download');
  await admin.getByRole('link', { name: 'Download CSV' }).click();
  const csv = await (await (await download).createReadStream()).toArray();
  expect(Buffer.concat(csv).toString()).toContain(`Tracker,${day},Internal work,${day} 08:00:00,${day} 11:00:00,10800,3,Layouts,manual,`);
  await office.close();
});

test('people without the switch, admins included, cannot open the timer', async ({ browser }) => {
  for (const person of ['nontracker', 'admin']) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await login(page, person);
    await page.goto('/timer');
    await expect(page).not.toHaveURL(/\/timer/);
    await expect(page.getByRole('link', { name: 'Timer' })).toHaveCount(0);
    await context.close();
  }
});
