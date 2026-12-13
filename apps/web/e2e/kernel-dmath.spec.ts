import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

/**
 * Node vs Chrome bit-equality for kernel/dmath (PHASE_0_PLAN.md T1.3, ADR-009).
 * Serves the built kernel (packages/kernel/dist) to headless Chromium, evaluates every golden input,
 * and requires the exact committed output bits, which the Node test checks too. Needs `pnpm build`.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const dist = join(root, 'packages/kernel/dist/src');
const golden = readFileSync(join(root, 'packages/kernel/test/fixtures/dmath-golden.json'), 'utf8');
const ORIGIN = 'http://cityscape.test';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
  });
}

test('dmath produces the golden bits in Chromium', async ({ page }) => {
  const served = new Map(files(dist).map((p) => [`/kernel/${relative(dist, p).split('\\').join('/')}`, readFileSync(p, 'utf8')]));
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>dmath</title>' });
    if (path === '/golden.json') return route.fulfill({ contentType: 'application/json', body: golden });
    const body = served.get(path);
    return body === undefined ? route.fulfill({ status: 404, body: 'not found' }) : route.fulfill({ contentType: 'text/javascript', body });
  });
  await page.goto(`${ORIGIN}/`);

  const result = await page.evaluate(async () => {
    const kernelUrl = '/kernel/index.js'; // served by the route above, resolved only in the browser
    const { dmath } = (await import(kernelUrl)) as { dmath: Record<string, (...a: number[]) => number> };
    const g = (await (await fetch('/golden.json')).json()) as {
      unary: Record<string, [string, string][]>;
      binary: Record<string, [string, string, string][]>;
    };
    const b = new BigInt64Array(1);
    const f = new Float64Array(b.buffer);
    const toHex = (x: number) => {
      f[0] = x;
      return BigInt.asUintN(64, b[0] ?? 0n).toString(16).padStart(16, '0');
    };
    const fromHex = (h: string) => {
      b[0] = BigInt.asIntN(64, BigInt(`0x${h}`));
      return f[0] ?? 0;
    };
    const mismatches: string[] = [];
    let checked = 0;
    for (const [fn, rows] of Object.entries(g.unary)) {
      for (const [x, y] of rows) {
        const got = toHex(dmath[fn]!(fromHex(x)));
        if (got !== y) mismatches.push(`${fn}(${x}) = ${got}, golden ${y}`);
        checked++;
      }
    }
    for (const [fn, rows] of Object.entries(g.binary)) {
      for (const [x, y, z] of rows) {
        const got = toHex(dmath[fn]!(fromHex(x), fromHex(y)));
        if (got !== z) mismatches.push(`${fn}(${x}, ${y}) = ${got}, golden ${z}`);
        checked++;
      }
    }
    return { checked, mismatches: mismatches.slice(0, 20) };
  });

  expect(result.mismatches).toEqual([]);
  expect(result.checked).toBeGreaterThan(2000);
});
