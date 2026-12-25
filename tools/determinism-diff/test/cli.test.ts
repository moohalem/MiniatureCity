/**
 * End to end: real run records from the headless CLI (separate Node processes), an injected
 * divergence, and bisection with real probe processes. Needs the build (`pnpm build`).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { liveProbes, main, type Io } from '../src/index.js';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const CLI = join(ROOT, 'apps', 'headless', 'dist', 'src', 'main.js');
const SLOW = 300_000;

let dir: string;
const io = (): Io & { text: string; errors: string } => {
  const o = { text: '', errors: '', cwd: dir, out: (s: string) => void (o.text += s), err: (s: string) => void (o.errors += s) };
  return o;
};
const headless = (...args: string[]): string => execFileSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const FAULT = '1234567:toyAgent.energy@17';
const SPEC = ['--agents', '1000', '--minutes', '40'];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'determinism-diff-test-'));
  headless('run', ...SPEC, '--record', 'a.ndjson', '--detail', 'columns', '--detail-every', '10');
  headless('run', ...SPEC, '--record', 'a2.ndjson', '--detail', 'columns', '--detail-every', '10');
  headless('run', ...SPEC, '--record', 'b.ndjson', '--detail', 'columns', '--detail-every', '10', '--inject', FAULT);
  headless('run', ...SPEC, '--record', 'd.ndjson', '--inject', FAULT);
  headless('run', ...SPEC, '--seed', '7', '--record', 's7.ndjson');
}, SLOW);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('determinism-diff CLI', () => {
  it('two separate processes give identical records (exit 0)', async () => {
    const o = io();
    expect(await main(['a.ndjson', 'a2.ndjson'], o)).toBe(0);
    expect(o.text).toContain('IDENTICAL');
    expect(o.text).toContain('common checkpoints compared: 40');
  });

  it('finds an injected divergence to the minute, then bisects to the instant and the column (exit 1)', async () => {
    const o = io();
    expect(await main(['a.ndjson', 'b.ndjson', '--bisect', '--cli', CLI, '--json'], o)).toBe(1);
    const r = JSON.parse(o.text) as { diagnosis: { verdict: string; earliest: { t: number }; lastEqual: number; localisation: { level: string; t: number; store: { name: string }; column: { name: string } } }; bisect: { status: string; t: number; lastEqual: number; localisation: { level: string; domains: { name: string }[]; store: { name: string }; column: { name: string } } } };
    // The fault fires at the toy's first event at or after 00:20:34.567, inside minute 21.
    expect(r.diagnosis.verdict).toBe('divergent');
    expect(r.diagnosis.earliest.t).toBe(21 * 60_000);
    expect(r.diagnosis.lastEqual).toBe(20 * 60_000);
    // Columns are recorded every 10 minutes: the record alone localises at 00:30.
    expect(r.diagnosis.localisation).toMatchObject({ level: 'column', t: 30 * 60_000, store: { name: 'toy/toyAgent' } });
    const fired = JSON.parse(headless('run', ...SPEC, '--inject', FAULT)) as { fault: { firedAt: number } };
    expect(r.bisect.status).toBe('found');
    expect(r.bisect.t).toBe(fired.fault.firedAt);
    expect(r.bisect.lastEqual).toBe(fired.fault.firedAt - 1);
    expect(r.bisect.localisation).toMatchObject({ level: 'column', domains: [{ name: 'toy' }], store: { name: 'toy/toyAgent' }, column: { name: 'energy' } });
    expect(liveProbes()).toEqual([]);
    const text = io();
    expect(await main(['a.ndjson', 'b.ndjson'], text)).toBe(1);
    expect(text.text).toContain('earliest divergent checkpoint: d1 00:21:00.000');
  }, SLOW);

  it('names the column of a fault in the city, whose probes run with --city', async () => {
    const city = ['--city', '--seed', '1', '--hours', '10'];
    headless('run', ...city, '--record', 'city-a.ndjson');
    headless('run', ...city, '--record', 'city-b.ndjson', '--inject', '25200000:citizen.hunger@7');
    const o = io();
    expect(await main(['city-a.ndjson', 'city-b.ndjson', '--bisect', '--cli', CLI], o)).toBe(1);
    expect(o.text).toMatch(/column +hunger/);
  }, SLOW);

  it('stays at the domain without column data, and says what to record', async () => {
    const o = io();
    expect(await main(['a.ndjson', 'd.ndjson'], o)).toBe(1);
    expect(o.text).toContain('localised to: domain');
    expect(o.text).toContain('per-store hashes were not recorded');
  });

  it('a truncated record is not reported identical (exit 3)', async () => {
    const lines = readFileSync(join(dir, 'a2.ndjson'), 'utf8').split('\n');
    writeFileSync(join(dir, 'cut.ndjson'), `${lines.slice(0, 11).join('\n')}\n`);
    const o = io();
    expect(await main(['a.ndjson', 'cut.ndjson'], o)).toBe(3);
    expect(o.text).toContain('EQUAL WHERE COMPARED (insufficient coverage)');
    expect(o.text).toContain('all 10 common checkpoints are equal');
  });

  it('different seeds are not comparable (exit 3)', async () => {
    const o = io();
    expect(await main(['a.ndjson', 's7.ndjson'], o)).toBe(3);
    expect(o.text).toContain('NOT COMPARABLE');
  });

  it('detects a probe that does not reproduce its record', async () => {
    // B's record, but with the fault removed from its reproduce arguments.
    const lines = readFileSync(join(dir, 'b.ndjson'), 'utf8').split('\n');
    const h = JSON.parse(lines[0] ?? '{}') as { reproduce: string[] };
    h.reproduce = h.reproduce.filter((x, i, all) => x !== '--inject' && all[i - 1] !== '--inject');
    writeFileSync(join(dir, 'b-noinject.ndjson'), [JSON.stringify(h), ...lines.slice(1)].join('\n'));
    const o = io();
    expect(await main(['a.ndjson', 'b-noinject.ndjson', '--bisect', '--cli', CLI], o)).toBe(1);
    expect(o.text).toContain('bad-probe');
    expect(o.text).toContain('does not reproduce this record');
    const broken = io();
    expect(await main(['a.ndjson', 'b.ndjson', '--bisect', '--probe-b', JSON.stringify([process.execPath, '-e', 'process.exit(3)', '--'])], broken)).toBe(1);
    expect(broken.text).toContain('probe exited with 3');
  }, SLOW);

  it('rejects bad usage and bad input (exit 2)', async () => {
    writeFileSync(join(dir, 'junk.ndjson'), '{"kind":"other"}\n');
    const cases: [string[], string][] = [
      [['a.ndjson'], 'expected two run records'],
      [['a.ndjson', 'missing.ndjson'], 'cannot read record B'],
      [['a.ndjson', 'junk.ndjson'], 'record B'],
      [['a.ndjson', 'b.ndjson', '--nope'], "Unknown option '--nope'"],
      [['a.ndjson', 'b.ndjson', '--bisect', '--fanout', '0'], '--fanout must be in 1..1000'],
      [['a.ndjson', 'b.ndjson', '--bisect', '--probe-a', 'node x'], '--probe-a must be a JSON array'],
      [['a.ndjson', 'b.ndjson', '--bisect', '--probe-a', '[]'], 'non-empty JSON array'],
    ];
    for (const [args, msg] of cases) {
      const o = io();
      expect(await main(args, o)).toBe(2);
      expect(o.errors).toContain(msg);
    }
    const help = io();
    expect(await main(['--help'], help)).toBe(0);
    expect(help.text).toContain('determinism-diff <a.ndjson> <b.ndjson>');
  });
});
