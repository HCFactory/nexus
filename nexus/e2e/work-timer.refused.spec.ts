import { devices, expect, test } from '@playwright/test';

import { db, login, reset, setIdlePermission } from './local';

const entries = () => db('select count(*) from public.work_entries');

test.beforeEach(reset);

test('the server refuses a phone, even with idle detection', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL });
  const page = await context.newPage();
  await login(page, 'tracker');
  await setIdlePermission(await context.newCDPSession(page), 'granted');
  await page.goto('/timer');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'on a computer' })).toBeVisible();
  expect(entries()).toBe('0');
  await context.close();
});

test('Chrome without permission to detect idle time cannot start', async ({ page, context }) => {
  await login(page, 'tracker');
  await setIdlePermission(await context.newCDPSession(page), 'denied');
  await page.goto('/timer');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Chrome is blocking this' })).toBeVisible();
  expect(entries()).toBe('0');
});
