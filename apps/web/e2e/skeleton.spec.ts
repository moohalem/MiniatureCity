import { expect, test } from '@playwright/test';

// Harness check only: no application code exists yet (apps/web arrives in PR I).
// Verifies that headless Chromium starts, loads a page from an http origin, runs a module Web
// Worker (ADR-003) and reports no console errors, which later smoke tests rely on.
// Both files are served by request interception, so no server is needed yet.
const ORIGIN = 'http://cityscape.test';

const PAGE = `<!doctype html><meta charset="utf-8"><title>cityscape-e2e-skeleton</title>
<script type="module">
  const worker = new Worker('/worker.js', { type: 'module' });
  worker.onmessage = (e) => { window.__reply = e.data; };
  worker.postMessage(42);
</script>`;

const WORKER = `self.onmessage = (e) => self.postMessage({ echo: e.data, inWorker: typeof WorkerGlobalScope === 'function' });`;

test('browser harness runs a module worker without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.route(`${ORIGIN}/**`, (route) => {
    const isWorker = new URL(route.request().url()).pathname === '/worker.js';
    return route.fulfill({
      status: 200,
      contentType: isWorker ? 'text/javascript' : 'text/html',
      body: isWorker ? WORKER : PAGE,
    });
  });

  await page.goto(`${ORIGIN}/`);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __reply?: unknown }).__reply)).toEqual({
    echo: 42,
    inWorker: true,
  });
  expect(errors).toEqual([]);
});
