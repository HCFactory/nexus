import { defineConfig } from '@playwright/test';

// Needs the LOCAL test database and Nexus running against it on port 3100 (see
// HANDOFF.md). The address is fixed so these tests can never reach live data.
export default defineConfig({
  testDir: '.',
  outputDir: '../node_modules/.cache/playwright-results',
  // The tests share the made-up people, and each person can run one timer.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL: 'http://localhost:3100', timezoneId: 'America/New_York', actionTimeout: 10_000 },
  projects: [
    { name: 'chrome', testMatch: 'work-timer.spec.ts', use: { channel: 'chrome' } },
    { name: 'edge', testMatch: 'work-timer.spec.ts', use: { channel: 'msedge' } },
    { name: 'refused', testMatch: 'work-timer.refused.spec.ts', use: { channel: 'chrome' } },
    { name: 'firefox', testMatch: 'work-timer.unsupported.spec.ts', use: { browserName: 'firefox' } },
    { name: 'webkit', testMatch: 'work-timer.unsupported.spec.ts', use: { browserName: 'webkit' } },
  ],
});
