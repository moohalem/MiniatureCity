import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * A0-5 (PHASE_0_PLAN §6.2 "Browser"): the built browser shell (apps/web/dist/app, from `pnpm build`)
 * boots its simulation worker; the clock advances at 1×, 5× and 600× with achieved-speed telemetry
 * within ±10% of the requested speed; pause stops game time; resume continues; no console errors.
 * The page is served by request interception, so no server is needed.
 */
const app = fileURLToPath(new URL('../dist/app/', import.meta.url));
const ORIGIN = 'http://cityscape.test';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.map': 'application/json' };

async function open(page: Page): Promise<string[]> {
  if (!existsSync(join(app, 'index.html'))) throw new Error('apps/web/dist/app is missing: run `pnpm build` first');
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = normalize(join(app, path === '/' ? 'index.html' : path));
    if (!file.startsWith(app) || !existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
  });
  await page.goto(`${ORIGIN}/`);
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'running');
  return problems;
}

const now = (page: Page): Promise<number> => page.locator('#clock').getAttribute('data-now').then(Number);
const achieved = (page: Page): Promise<number> => page.locator('#achieved').getAttribute('data-speed').then(Number);

/** Game ms advanced per wall ms over `ms` of wall time, measured in the page. */
async function measured(page: Page, ms: number): Promise<number> {
  return page.evaluate(async (wait) => {
    const read = (): number => Number(document.getElementById('clock')?.dataset['now']);
    const t0 = performance.now();
    const g0 = read();
    await new Promise((r) => setTimeout(r, wait));
    return (read() - g0) / (performance.now() - t0);
  }, ms);
}

test('the simulation runs in the worker, not on the page thread', () => {
  const assets = join(app, 'assets');
  const js = readdirSync(assets).filter((f) => f.endsWith('.js'));
  const page = js.filter((f) => f.startsWith('index-'));
  const worker = js.filter((f) => f.startsWith('worker-'));
  expect(page).toHaveLength(1);
  expect(worker).toHaveLength(1);
  // A string from Simulation's constructor marks the simulation code.
  const marker = 'a simulation needs at least one domain module';
  expect(readFileSync(join(assets, page[0] ?? ''), 'utf8')).not.toContain(marker);
  expect(readFileSync(join(assets, worker[0] ?? ''), 'utf8')).toContain(marker);
});

test('A0-5: clock, speeds 1×/5×/600× with achieved speed within ±10%, pause and resume', async ({ page }) => {
  test.setTimeout(60_000);
  const problems = await open(page);
  await expect(page.locator('#requested')).toHaveText('5×');

  for (const speed of [1, 5, 600] as const) {
    await page.locator(`#speed-${speed}`).click();
    await expect(page.locator('#requested')).toHaveAttribute('data-speed', String(speed));
    await expect(page.locator(`#speed-${speed}`)).toHaveAttribute('aria-pressed', 'true');
    // The achieved speed is averaged over one wall second; wait for the window to fill.
    await expect.poll(() => achieved(page), { timeout: 10_000, intervals: [250] }).toBeGreaterThanOrEqual(speed * 0.9);
    await expect.poll(() => achieved(page), { timeout: 10_000, intervals: [250] }).toBeLessThanOrEqual(speed * 1.1);
    // Independent check from the page's own clock: game time really advances at about that rate.
    const rate = await measured(page, 1500);
    expect(rate, `game ms per wall ms at ${speed}×`).toBeGreaterThan(speed * 0.8);
    expect(rate, `game ms per wall ms at ${speed}×`).toBeLessThan(speed * 1.2);
  }

  await page.locator('#pause').click();
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'paused');
  await expect(page.locator('#achieved')).toHaveAttribute('data-speed', '0');
  const paused = await now(page);
  await page.waitForTimeout(1000);
  expect(await now(page)).toBe(paused);

  await page.locator('#speed-5').click();
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'running');
  await expect.poll(() => now(page), { timeout: 5000 }).toBeGreaterThan(paused);
  const rate = await measured(page, 1000);
  expect(rate).toBeGreaterThan(5 * 0.7);
  expect(rate).toBeLessThan(5 * 1.3);
  await expect(page.locator('#clock')).toHaveText(/^Day 1 · \d\d:\d\d:\d\d$/);
  expect(problems).toEqual([]);
});
