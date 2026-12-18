import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

/**
 * Snapshots in Chromium (PHASE_0_PLAN T4.1, SIMULATION §8.1): the committed golden snapshot, written
 * by Node, is read and restored in the browser into kernel objects of the same shape, and the state
 * hash recomputed in Chromium must equal the one Node stored in the header. Deflate snapshots written
 * by the browser's CompressionStream must read back in the browser. Serves packages/kernel/dist
 * (needs `pnpm build`).
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const dist = join(root, 'packages/kernel/dist/src');
const golden = readFileSync(join(root, 'packages/kernel/test/fixtures/snapshot-golden.cssnap'));
const ORIGIN = 'http://cityscape.test';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
  });
}

test('the golden snapshot restores in Chromium to the same state hash', async ({ page }) => {
  const served = new Map(files(dist).map((p) => [`/kernel/${relative(dist, p).split('\\').join('/')}`, readFileSync(p, 'utf8')]));
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>snapshot</title>' });
    if (path === '/golden.cssnap') return route.fulfill({ contentType: 'application/octet-stream', body: golden });
    const body = served.get(path);
    return body === undefined ? route.fulfill({ status: 404, body: 'not found' }) : route.fulfill({ contentType: 'text/javascript', body });
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${ORIGIN}/`);

  const result = await page.evaluate(async () => {
    const kernelUrl = '/kernel/index.js'; // served by the route above, resolved only in the browser
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const k = (await import(kernelUrl)) as any;
    const bytes = new Uint8Array(await (await fetch('/golden.cssnap')).arrayBuffer());

    // The same structure as packages/kernel/test/support/snapshot-scenario.ts (no handlers needed).
    const clock = new k.SimClock();
    const registry = new k.StoreRegistry();
    const toy = registry.registerDomain('toy', 50);
    const aux = registry.registerDomain('aux', 10);
    registry.createTable(toy, { name: 'agent', version: 1, columns: { energy: 'f64', pings: 'u32', ctr: 'u32', self: 'handle', pending: 'u32', mood: 'i32', level: 'u8', zone: 'u16', series: 'u32' } });
    registry.createArena(toy, 'trail', 'u32');
    registry.createTable(aux, { name: 'counter', version: 1, columns: { value: 'i32', tag: 'u8', weight: 'f64' } });
    registry.seal();
    const scheduler = k.createScheduler(clock);
    const bus = new k.MessageBus(clock);
    bus.register('ping', 'toy');
    bus.register('tally', 'toy');
    bus.seal();
    const commands = new k.CommandQueue({ kinds: ['poke', 'spawn', 'kill', 'pulse'] });
    const extras = [
      { name: 'scheduler', hash: () => scheduler.hash() },
      { name: 'bus', hash: () => bus.hash() },
      { name: 'commands', hash: () => commands.hash() },
      { name: 'clock', hash: () => k.xxhash32(k.f64leBytes([clock.now, clock.microSteps])) },
    ];
    const targets = { clock, registry, scheduler, bus, commands };
    const r = await k.restoreSnapshot(bytes, targets, { stateHash: () => k.hashState(registry, extras).global });
    const out: Record<string, unknown> = { restored: r.ok ? 'ok' : `${r.error.code}: ${r.error.message}` };
    if (!r.ok) return out;
    out['now'] = clock.now;
    out['headerHash'] = r.value.header.stateHash;
    out['browserHash'] = k.hashState(registry, extras).global;
    out['logLines'] = r.value.commandLog?.size ?? 0;

    // Re-capture with codec none: byte-identical to Node's file. With deflate: reads back.
    const meta = { config: r.value.header.config, dataPacks: r.value.header.dataPacks, worldHash: 0, seed: r.value.header.seed, stateHash: r.value.header.stateHash };
    const again = await k.captureSnapshot(targets, meta, { codec: 'none', commandLog: r.value.commandLog });
    out['identical'] = again.length === bytes.length && again.every((b: number, i: number) => b === bytes[i]);
    out['deflateAvailable'] = k.deflateAvailable();
    const z = await k.captureSnapshot(targets, meta, { codec: 'deflate' });
    const back = await k.readSnapshot(z);
    out['deflateSmaller'] = z.length < bytes.length;
    out['deflateReadsBack'] = back.ok;
    return out;
  });

  expect(errors).toEqual([]);
  expect(result['restored']).toBe('ok');
  expect(result['browserHash']).toBe(result['headerHash']);
  expect(result['identical']).toBe(true);
  expect(result['deflateAvailable']).toBe(true);
  expect(result['deflateSmaller']).toBe(true);
  expect(result['deflateReadsBack']).toBe(true);
  expect(result['logLines']).toBeGreaterThan(0);
});
