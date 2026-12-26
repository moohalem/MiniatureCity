import { defineConfig, devices } from '@playwright/test';

// Playwright (PHASE_0_PLAN.md T0.4, ADR-026). Project `chromium`: apps/web e2e (kernel in Chromium,
// the A0-5 browser-shell test). Project `chrome-determinism`: the T8.2 Node-vs-Chromium worker
// comparison (short run on PRs; the nightly sets CHROME_DETERMINISM_* for 3 game days). Both serve
// built output, so run `pnpm build` first.
const executablePath = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE'];

export default defineConfig({
  testDir: 'apps/web/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'off' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // The 3D view is drawn by the processor, because the test machines have no graphics chip.
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], ...(executablePath ? { executablePath } : {}) },
      },
    },
    {
      name: 'chrome-determinism',
      testDir: 'tools/chrome-determinism/e2e',
      use: {
        ...devices['Desktop Chrome'],
        ...(executablePath ? { launchOptions: { executablePath } } : {}),
      },
    },
  ],
});
