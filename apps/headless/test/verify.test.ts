/**
 * `verify --determinism` (A0-1): the three checks pass on the default 10,000-agent toy domain over
 * two game hours, and each check detects an injected divergence at the right minute. The
 * cross-process check launches real Node processes (needs `pnpm build`).
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOUR, MINUTE } from '@cityscape/sim-host';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatReport, liveChildren, main, parseSpec, verifyDeterminism, type ChildResult, type Io, type VerifyOptions } from '../src/index.js';

const SLOW = 600_000;
let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'cityscape-verify-test-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const small = (over: Partial<VerifyOptions> = {}): VerifyOptions => ({
  spec: parseSpec({ agents: '1000' }, dir),
  until: 20 * MINUTE,
  saveAt: 10 * MINUTE + 12_345,
  processes: 2,
  timeoutMs: 120_000,
  cwd: dir,
  ...over,
});

/** The fault fires at the toy's first event at or after 00:07:30.000 → first divergent minute 00:08. */
const FAULT = '450000:toyAgent.energy@17';

describe('verify --determinism', () => {
  it(
    'passes all three checks on the default 10,000-agent toy domain over 2 game hours (A0-1, PR tier)',
    async () => {
      const children: ChildResult[] = [];
      const report = await verifyDeterminism({
        spec: parseSpec({}, dir),
        until: 2 * HOUR,
        saveAt: HOUR + 12_345,
        processes: 2,
        timeoutMs: 300_000,
        cwd: dir,
        onChild: (c) => children.push(c),
      });
      expect(report.pass).toBe(true);
      expect(report).toMatchObject({ seed: 42, agents: 10_000, durationMinutes: 120, saveAtMinute: 60, final: { t: 2 * HOUR } });
      expect(report.configId).toMatch(/^[0-9a-f]{8}$/);
      expect(report.checks.map((c) => [c.name, c.pass, c.compared])).toEqual([
        ['same-process', true, 120],
        ['cross-process', true, 240],
        ['save-load', true, 120],
      ]);
      // Genuinely separate processes, all exited, none left behind.
      expect(children).toHaveLength(2);
      expect(new Set(children.map((c) => c.pid)).size).toBe(2);
      expect(children.every((c) => c.pid !== process.pid && c.code === 0)).toBe(true);
      expect(liveChildren()).toEqual([]);
      expect(report.checks[2]?.details).toMatchObject({ minutesAfterLoad: 60 });
    },
    SLOW,
  );

  it('the CLI prints a stable report and exits 0', async () => {
    const o = { text: '', errors: '', cwd: dir } as Io & { text: string; errors: string };
    o.out = (s) => void (o.text += s);
    o.err = (s) => void (o.errors += s);
    const code = await main(['verify', '--determinism', '--agents', '500', '--minutes', '6', '--save-at', '2', '--json'], o);
    expect(code).toBe(0);
    const r = JSON.parse(o.text) as { pass: boolean; saveAt: number; checks: { name: string; pass: boolean }[] };
    expect(r.pass).toBe(true);
    expect(r.saveAt).toBe(2 * MINUTE + 12_345);
    expect(o.errors).toContain('timing (wall clock, not simulation state)');
    const text = { ...o, text: '' };
    text.out = (s) => void (text.text += s);
    expect(await main(['verify', '--determinism', '--agents', '500', '--minutes', '6'], text)).toBe(0);
    expect(text.text).toContain('determinism verification: PASS');
    expect(text.text).toContain('[pass] cross-process: 2 separate Node processes vs run A (12 minute hashes compared)');
  }, SLOW);

  it('passes for the city, over a morning and over a fault before the save', async () => {
    const report = await verifyDeterminism(small({ spec: parseSpec({ city: true, seed: '1', inject: '25200000:citizen.hunger@7' }, dir), until: 9 * HOUR, saveAt: 8 * HOUR + 12_345 }));
    expect(report.checks.map((c) => [c.name, c.pass, c.compared])).toEqual([['same-process', true, 540], ['cross-process', true, 1080], ['save-load', true, 540]]);
    expect(report).not.toHaveProperty('agents');
    expect(formatReport(report)).toContain('seed 1, the city, config');
  }, SLOW);

  it('passes for a generated town', async () => {
    const report = await verifyDeterminism(small({ spec: parseSpec({ city: true, seed: '1', character: 'grid-city', size: 'town' }, dir) }));
    expect(report.pass).toBe(true);
    expect(formatReport(report)).toContain('seed 1, grid-city town, config');
  }, SLOW);

  it('detects an injected divergence in the same process, at the first divergent minute', async () => {
    const r = await verifyDeterminism(small({ sameProcessVariant: parseSpec({ agents: '1000', inject: FAULT }, dir) }));
    expect(r.pass).toBe(false);
    const c = r.checks[0];
    expect(c?.pass).toBe(false);
    expect(c?.divergence).toMatchObject({ t: 8 * MINUTE, lastEqual: 7 * MINUTE, domains: ['toy'], sides: ['run A', 'run B'] });
    expect(r.checks[1]?.pass).toBe(true);
    const text = formatReport(r);
    expect(text).toContain('determinism verification: FAIL');
    expect(text).toContain('first divergence at d1 00:08:00.000 (t=480000)');
    expect(text).toContain('differing domains: toy');
    expect(text).toContain('cityscape run --seed 42 --agents 1000 --minutes 20 --record a.ndjson --detail columns');
  }, SLOW);

  it('detects a divergence in one child process, keeps its records and says how to diagnose it', async () => {
    const r = await verifyDeterminism(small({ lastProcessExtraArgs: ['--inject', FAULT] }));
    const c = r.checks[1];
    expect(c?.pass).toBe(false);
    expect(c?.divergence).toMatchObject({ t: 8 * MINUTE, domains: ['toy'], sides: ['run A (in-process)', 'process 2'] });
    expect(c?.divergence?.reproduce.at(-1)).toBe('determinism-diff a.ndjson b.ndjson --bisect');
    expect(c?.divergence?.reproduce[1]).toContain(`--inject ${FAULT}`);
    const kept = c?.details?.['directory'] as string;
    expect(existsSync(join(kept, 'process-2.ndjson'))).toBe(true);
    expect(formatReport(r)).toContain(`child records kept in ${kept}`);
    rmSync(kept, { recursive: true, force: true });
    expect(liveChildren()).toEqual([]);
  }, SLOW);

  it('detects a restore that does not continue the saved run', async () => {
    // The restored modules carry a fault the saved run never had: hashes after the load differ.
    const r = await verifyDeterminism(small({ restoreVariant: parseSpec({ agents: '1000', inject: '700000:toyAgent.energy@3' }, dir) }));
    const c = r.checks[2];
    expect(c?.pass).toBe(false);
    expect(c?.divergence).toMatchObject({ t: 12 * MINUTE, lastEqual: 11 * MINUTE, sides: ['run A (uninterrupted)', 'saved and restored run'] });
    // A fault that fired before the save is not repeated after the restore.
    const ok = await verifyDeterminism(small({ spec: parseSpec({ agents: '1000', inject: FAULT }, dir) }));
    expect(ok.checks.map((x) => x.pass)).toEqual([true, true, true]);
  }, SLOW);

  it('reports failing and hanging child processes without leaving any behind', async () => {
    const crashed = await verifyDeterminism(small({ lastProcessExtraArgs: ['--agents', '0'] }));
    expect(crashed.checks[1]?.error).toMatch(/^process 2 exited with 2: cityscape: --agents must be in/);
    const hung = await verifyDeterminism(small({ timeoutMs: 1 }));
    expect(hung.checks[1]?.pass).toBe(false);
    expect(hung.checks[1]?.error).toContain('timed out after 1 ms');
    expect(liveChildren()).toEqual([]);
    for (const r of [crashed, hung]) rmSync(r.checks[1]?.details?.['directory'] as string, { recursive: true, force: true });
  }, SLOW);
});
