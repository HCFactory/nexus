import { expect, test } from '@playwright/test';

import { login, reset } from './local';

test.beforeEach(reset);

test('a browser without idle detection has no Start button and says what to use', async ({ page }) => {
  await login(page, 'tracker');
  await page.goto('/timer');
  await expect(page.getByText('Start one in Chrome or Edge on a computer')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start' })).toHaveCount(0);
});
