import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { parseRunRecord, type Checkpoint } from '@cityscape/sim-host';
import { browserRecordText, cliRunArgs, rainLog, detailDifferences, districtHashes, generatedHashes, paramsFromEnv, type CityParams, type DistrictHashes, type HarnessParams } from '../src/index.js';

/**
 * T8.2 / SD-2 / P0-9: the toy simulation run in a headless Chromium Web Worker (through the same
 * WorkerHost as the browser shell) must produce exactly the minute hashes of the Node headless CLI.
 *
 * PR tier: 10 000 agents, 2 game hours (defaults). Nightly: CHROME_DETERMINISM_MINUTES=4320 (3 game
 * days). Needs `pnpm build` (headless CLI, determinism-diff and this harness's dist/app).
 *
 * On a mismatch the test keeps both records in its output folder, prints the determinism-diff
 * report, compares the final domain, store and column hashes with `cityscape probe`, and prints
 * the commands that reproduce each side. A self-test makes the browser run diverge on purpose and
 * checks that this report names the divergence.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url));
const app = join(root, 'tools/chrome-determinism/dist/app/');
const cli = join(root, 'apps/headless/dist/src/main.js');
const diffCli = join(root, 'tools/determinism-diff/dist/src/main.js');
const ORIGIN = 'http://cityscape.test';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.map': 'application/json' };

const params: HarnessParams = paramsFromEnv(process.env);
const timeoutMs = Number(process.env['CHROME_DETERMINISM_TIMEOUT_MS'] ?? 600_000);

function node(args: string[]): { status: number; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30 });
  return { status: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

interface Comparison {
  /** determinism-diff exit code (0 identical, 1 divergent, 3 incompatible or insufficient). */
  readonly status: number;
  /** Everything needed to diagnose a mismatch (empty when identical). */
  readonly report: string;
  readonly minutes: number;
  readonly errors: readonly string[];
}

/** Opens the built harness page, served from `dist/app`. */
async function openHarness(page: Page): Promise<void> {
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = normalize(join(app, path === '/' ? 'index.html' : path));
    if (!file.startsWith(app) || !existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => 'cityscapeRun' in window);
}

async function compare(page: Page, info: TestInfo, p: HarnessParams | CityParams, opts: { poke?: boolean } = {}): Promise<Comparison> {
  for (const f of [join(app, 'index.html'), cli, diffCli]) if (!existsSync(f)) throw new Error(`${f} is missing: run \`pnpm build\` first`);

  // Node side: the headless CLI writes its run record.
  const nodeFile = info.outputPath('node.ndjson');
  const runArgs = cliRunArgs(p);
  if ('city' in p && p.rain) {
    const log = info.outputPath('rain.ndjson');
    writeFileSync(log, rainLog(p.rain));
    runArgs.push('--log', log);
  }
  const n = node([cli, 'run', ...runArgs, '--record', nodeFile]);
  if (n.status !== 0) throw new Error(`cityscape run failed (exit ${n.status}):\n${n.stderr}`);
  const nodeRecord = parseRunRecord(readFileSync(nodeFile, 'utf8'));
  if (!nodeRecord.ok) throw new Error(`bad Node record: ${nodeRecord.error.message}`);

  // Browser side: the same run in a Chromium worker.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await openHarness(page);
  const run = await page.evaluate(
    ([q, o]) => (window as unknown as { cityscapeRun(p: unknown, o: unknown): Promise<Record<string, unknown>> }).cityscapeRun(q, o),
    [p as unknown as Record<string, unknown>, opts] as const,
  );
  const browserFile = info.outputPath('chrome.ndjson');
  writeFileSync(browserFile, browserRecordText(nodeRecord.value.header, run as never));
  console.log(`chrome worker: ${String(run['userAgent'])}; ${p.minutes} game minutes, ${'city' in p ? 'the city' : `${p.agents} agents`} in ${(Number(run['wallMs']) / 1000).toFixed(1)} s wall`);

  // Compare.
  const d = node([diffCli, nodeFile, browserFile]);
  await info.attach('determinism-diff report', { body: d.stdout + d.stderr, contentType: 'text/plain' });
  if (d.status === 0) return { status: 0, report: '', minutes: (run['checkpoints'] as unknown[]).length, errors };

  const until = p.minutes * 60_000;
  const probe = node([cli, 'probe', ...runArgs.filter((_, i, a) => a[i] !== '--minutes' && a[i - 1] !== '--minutes'), '--at', String(until), '--detail', 'columns']);
  let stores = `cityscape probe failed:\n${probe.stderr}`;
  if (probe.status === 0) {
    const pr = parseRunRecord(probe.stdout);
    const last = pr.ok ? pr.value.checkpoints[pr.value.checkpoints.length - 1] : undefined;
    const diff = last === undefined ? undefined : detailDifferences(last, run['finalDetail'] as Checkpoint);
    stores = diff === undefined ? 'cityscape probe printed no checkpoint' : `hashes that differ at the end (${until} ms): ${diff.join(', ') || '(none: the end states agree)'}`;
  }
  const reproduce = [
    `Node:   node apps/headless/dist/src/main.js run ${runArgs.join(' ')} --record node.ndjson`,
    `Chrome: ${'city' in p ? '' : `CHROME_DETERMINISM_SEED=${p.seed} CHROME_DETERMINISM_AGENTS=${p.agents} CHROME_DETERMINISM_MINUTES=${p.minutes} CHROME_DETERMINISM_MICRO=${p.micro ? 1 : 0} `}pnpm exec playwright test --project chrome-determinism`,
    `Diff:   node tools/determinism-diff/dist/src/main.js ${nodeFile} ${browserFile}`,
  ].join('\n');
  const report = `Chromium and Node runs differ (determinism-diff exit ${d.status}).\n\n${d.stdout}${d.stderr}\n${stores}\n\nRecords kept in ${info.outputDir}\n${reproduce}`;
  return { status: d.status, report, minutes: (run['checkpoints'] as unknown[]).length, errors };
}

test(`Chromium worker and Node produce identical minute hashes (seed ${params.seed}, ${params.agents} agents, ${params.minutes} game minutes)`, async ({ page }, info) => {
  test.setTimeout(timeoutMs);
  const c = await compare(page, info, params);
  if (c.status !== 0) throw new Error(c.report);
  expect(c.minutes).toBe(params.minutes);
  expect(c.errors).toEqual([]);
});

test('self-test: a deliberate browser-only divergence is reported with time, domain, store and column', async ({ page }, info) => {
  test.setTimeout(120_000);
  const c = await compare(page, info, { seed: 7, agents: 50, minutes: 5, micro: true }, { poke: true });
  expect(c.status).toBe(1);
  expect(c.report).toContain('DIVERGENT');
  expect(c.report).toMatch(/earliest divergent checkpoint: .*\(t=60000\)/);
  expect(c.report).toMatch(/domain +toy /);
  expect(c.report).toContain('toy/toyAgent#energy');
  expect(c.report).toContain('Records kept in');
  expect(c.errors).toEqual([]);
});

test('Chromium worker and Node have the same four days in the city, up to the end of the holiday, minute by minute', async ({ page }, info) => {
  test.setTimeout(120_000);
  const c = await compare(page, info, { city: true, seed: 1, minutes: 4 * 24 * 60 });
  if (c.status !== 0) throw new Error(c.report);
  expect(c.minutes).toBe(4 * 24 * 60);
  expect(c.errors).toEqual([]);
});

test('Chromium worker and Node have the same day in a town with cars, minute by minute', async ({ page }, info) => {
  test.setTimeout(120_000);
  const c = await compare(page, info, { city: true, generated: { character: 'garden-suburb', size: 'town' }, events: true, seed: 1, minutes: 24 * 60 });
  if (c.status !== 0) throw new Error(c.report);
  expect(c.minutes).toBe(24 * 60);
  expect(c.errors).toEqual([]);
});

test('Chromium worker and Node have the same morning in a city with several bus lines, a train and rain, minute by minute', async ({ page }, info) => {
  test.setTimeout(120_000);
  const c = await compare(page, info, { city: true, generated: { character: 'grid-city', size: 'city' }, seed: 1, minutes: 9 * 60, rain: [7 * 60 + 50, 8 * 60 + 50] });
  if (c.status !== 0) throw new Error(c.report);
  expect(c.minutes).toBe(9 * 60);
  expect(c.errors).toEqual([]);
});

test('Chromium and Node build the same city from the core pack', async ({ page }) => {
  const text = readFileSync(join(root, 'packs/core/pack.json'), 'utf8');
  await openHarness(page);
  const hashes = await page.evaluate((t) => (window as unknown as { cityscapeDistrictHashes(t: string): DistrictHashes }).cityscapeDistrictHashes(t), text);
  expect(hashes).toEqual(districtHashes(text));
});

test('Chromium and Node generate the same cities', async ({ page }) => {
  const [core, cities] = ['core', 'cities'].map((id) => readFileSync(join(root, `packs/${id}/pack.json`), 'utf8')) as [string, string];
  await openHarness(page);
  const hashes = await page.evaluate(([a, b]) => (window as unknown as { cityscapeGeneratedHashes: typeof generatedHashes }).cityscapeGeneratedHashes(a, b), [core, cities] as const);
  expect(hashes).toEqual(generatedHashes(core, cities));
});
