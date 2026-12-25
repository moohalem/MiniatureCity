import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MINUTE, parseRunRecord, simTime } from '@cityscape/sim-host';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRun, BENCH_SUITES, cliEntry, clock, compareTrails, hex, injectFault, main, median, parseFault, parseSpec, parseTimes, runNode, specArgs, specRun, UsageError, type Io } from '../src/index.js';

const SLOW = 300_000;
let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'cityscape-cli-test-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const io = (): Io & { text: string; errors: string } => {
  const o = { text: '', errors: '', cwd: dir, out: (s: string) => void (o.text += s), err: (s: string) => void (o.errors += s) };
  return o;
};
async function cli(...args: string[]): Promise<{ code: number; text: string; errors: string }> {
  const o = io();
  const code = await main(args, o);
  return { code, text: o.text, errors: o.errors };
}
const json = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;
const SMALL = ['--agents', '1000', '--minutes', '30'];

describe('cityscape run', () => {
  it('prints a deterministic summary: same spec → byte-identical stdout; timing only on stderr', async () => {
    const a = await cli('run', ...SMALL);
    const b = await cli('run', ...SMALL);
    expect(a.code).toBe(0);
    expect(a.text).toBe(b.text);
    expect(a.errors).toMatch(/^timing \(wall clock, not simulation state\): \d+ ms\n$/);
    const s = json(a.text);
    expect(s).toMatchObject({ command: 'run', seed: 42, agents: 1000, until: 30 * MINUTE, now: 30 * MINUTE, telemetry: { minutes: 30 } });
    expect(s['stateHash']).toMatch(/^[0-9a-f]{8}$/);
    expect(a.text).not.toMatch(/wall|ms"/);
  });

  it('different seeds give different states; the same seed in-process gives the same', async () => {
    const s1 = json((await cli('run', ...SMALL, '--seed', '1')).text);
    const s2 = json((await cli('run', ...SMALL, '--seed', '2')).text);
    expect(s1['stateHash']).not.toBe(s2['stateHash']);
    expect(s1['configId']).not.toBe(s2['configId']);
    const run = buildRun(parseSpec({ seed: '1', agents: '1000' }, dir));
    run.sim.advanceTo(simTime(30 * MINUTE));
    expect(hex(run.sim.stateHash().global)).toBe(s1['stateHash']);
  });

  it('writes a run record that the parser accepts, with detail where asked', async () => {
    const r = await cli('run', ...SMALL, '--record', 'r.ndjson', '--detail', 'stores', '--detail-every', '10');
    expect(json(r.text)['record']).toBe(join(dir, 'r.ndjson'));
    const rec = parseRunRecord(readFileSync(join(dir, 'r.ndjson'), 'utf8'));
    if (!rec.ok) throw new Error(rec.error.message);
    expect(rec.value.complete).toBe(true);
    expect(rec.value.header).toMatchObject({ detail: 'stores', detailEvery: 10, until: 30 * MINUTE, reproduce: ['--seed', '42', '--agents', '1000'] });
    expect(rec.value.checkpoints).toHaveLength(30);
    expect(rec.value.checkpoints.filter((c) => c.stores !== undefined).map((c) => c.t)).toEqual([10, 20, 30].map((m) => m * MINUTE));
    expect(rec.value.checkpoints[9]?.stores?.['toy/toyAgent']?.segments).toBeUndefined();
    expect(rec.value.checkpoints[29]?.global).toBe(parseInt(json(r.text)['stateHash'] as string, 16));
  });

  it('replays a command log (--log) exactly like the live run', async () => {
    const live = buildRun(parseSpec({ agents: '1000' }, dir));
    for (const [t, agent] of [[MINUTE, 3], [5 * MINUTE + 7, 999]] as const) {
      live.sim.advanceTo(simTime(t));
      live.sim.submit({ k: 'poke', agent });
    }
    live.sim.advanceTo(simTime(30 * MINUTE));
    writeFileSync(join(dir, 'cmds.ndjson'), live.sim.commandLog.toNdjson());
    const r = json((await cli('run', ...SMALL, '--log', 'cmds.ndjson')).text);
    expect(r['stateHash']).toBe(hex(live.sim.stateHash().global));
    expect(r['telemetry']).toMatchObject({ commandsApplied: 2 });
    const plain = json((await cli('run', ...SMALL)).text);
    expect(plain['stateHash']).not.toBe(r['stateHash']);
  });

  it('pacing (--speed) changes timing, never the result', async () => {
    const fast = json((await cli('run', '--agents', '200', '--minutes', '3')).text);
    const paced = await cli('run', '--agents', '200', '--minutes', '3', '--speed', '600');
    expect(json(paced.text)['stateHash']).toBe(fast['stateHash']);
    expect(paced.errors).toMatch(/at 600×, achieved [\d.]+×/);
  }, SLOW);

  it('injects a fault where asked and reports when it fired', async () => {
    const r = json((await cli('run', ...SMALL, '--inject', '600000:toyAgent.energy@5')).text);
    expect(r['fault']).toMatchObject({ inject: '600000:toyAgent.energy@5', domain: 'toy' });
    const firedAt = (r['fault'] as { firedAt: number }).firedAt;
    expect(firedAt).toBeGreaterThanOrEqual(600_000);
    expect(firedAt).toBeLessThan(601_000);
    const never = json((await cli('run', '--agents', '10', '--minutes', '1', '--inject', '99999999:toyAgent.energy')).text);
    expect(never['fault']).toMatchObject({ firedAt: null });
    expect(() => parseFault('x')).toThrow(UsageError);
    expect(() => parseFault('1:a.b@99999999999999999999')).toThrow('out of range');
    const spec = parseSpec({ agents: '10', inject: '0:toyAgent.energy@50' }, dir);
    const bad = injectFault(specRun(spec).modules(), parseFault('0:toyAgent.energy@50'));
    expect(bad.fault.spec.row).toBe(50);
    expect(specArgs(spec)).toEqual(['--seed', '42', '--agents', '10', '--inject', '0:toyAgent.energy@50']);
  });

  it('runs the city (--city), where a fault changes the result', async () => {
    const day = json((await cli('run', '--city', '--seed', '1', '--hours', '24')).text);
    expect(day).toMatchObject({ city: true, seed: 1, stateHash: '84428967', telemetry: { microSteps: 0, minutes: 1440 } });
    expect(day).not.toHaveProperty('agents');
    // One more meal in a household's kitchen.
    const hurt = json((await cli('run', '--city', '--seed', '1', '--hours', '24', '--invariants', '60', '--inject', '36000000:household.portions@2')).text);
    expect(hurt['fault']).toMatchObject({ domain: 'citizens' });
    expect(hurt['stateHash']).not.toBe(day['stateHash']);
  }, SLOW);

  it('runs a generated city, and refuses a character or a size that the pack does not have', async () => {
    const town = ['--city', '--seed', '1', '--character', 'old-town', '--size', 'town'];
    expect(specArgs(parseSpec({ city: true, seed: '1', character: 'old-town', size: 'town' }, dir))).toEqual(['--city', '--seed', '1', '--character', 'old-town', '--size', 'town']);
    expect(json((await cli('run', ...town, '--hours', '1')).text)).toMatchObject({ city: true, character: 'old-town', size: 'town' });
    for (const [args, message] of [
      [['--character', 'new-town', '--size', 'town'], "no character 'new-town'"],
      [['--character', 'old-town', '--size', 'village'], "no size 'village'"],
    ] as const) {
      const r = await cli('run', '--city', ...args, '--hours', '1');
      expect(r.code).toBe(1);
      expect(r.errors).toContain(message);
    }
  }, SLOW);

  it('runs a Monday of a city of 10,000 people of each character', async () => {
    // Without a home, and work or a school, for everybody, no run starts. The built program is much faster than this instrumented one.
    const results = await Promise.all(
      ['grid-city', 'old-town', 'garden-suburb'].map((character) => runNode(cliEntry(), ['run', '--city', '--seed', '1', '--character', character, '--size', 'city', '--hours', '24', '--invariants', '60'], { cwd: dir, timeoutMs: SLOW })),
    );
    expect(results.map(({ code, stdout, stderr }) => (code === 0 ? (json(stdout) as { stateHash: string }).stateHash : stderr))).toEqual(['c2cbd219', '029ef394', '6da8f5a6']);
  }, SLOW);

  it('reports simulation errors with exit code 1 (invariants broken by an injected fault)', async () => {
    const r = await cli('run', ...SMALL, '--inject', '60000:toyAgent.pings@1', '--invariants', '1');
    expect(r.code).toBe(1);
    expect(r.errors).toContain('simulation error: InvariantError');
    const row = await cli('run', '--agents', '10', '--minutes', '30', '--inject', '0:toyAgent.energy@50');
    expect(row.code).toBe(2);
    expect(row.errors).toContain('row 50 is beyond');
  });

  it('rejects invalid arguments with exit code 2 and a usage hint', async () => {
    writeFileSync(join(dir, 'bad.ndjson'), 'nope\n');
    const cases: [string[], string][] = [
      [['frobnicate'], "unknown command 'frobnicate'"],
      [['run', '--agents', '0'], '--agents must be in 1..1000000'],
      [['run', '--agents', '1e3'], '--agents must be a whole number'],
      [['run', '--seed', '4294967296'], '--seed must be in 0..4294967295'],
      [['run', '--hours', '1', '--minutes', '5'], 'not both'],
      [['run', '--hours', '0'], '--hours must be in'],
      [['run', '--detail', 'all'], '--detail must be one of'],
      [['run', '--speed', '7'], '--speed must be one of'],
      [['run', '--bogus'], "Unknown option '--bogus'"],
      [['run', 'extra'], "unexpected argument 'extra'"],
      [['run', '--city', '--agents', '5'], '--agents is for the toy, not for --city'],
      [['verify', '--determinism', '--city', '--no-micro'], '--no-micro is for the toy'],
      [['probe', '--city', '--at', '1', '--synthetic-rows', '5'], '--synthetic-rows is for the toy'],
      [['run', '--city', '--log', 'x.ndjson'], '--log is for the toy'],
      [['run', '--city', '--character', 'old-town'], '--character and --size only work together'],
      [['verify', '--determinism', '--city', '--size', 'town'], '--character and --size only work together'],
      [['run', '--character', 'old-town', '--size', 'town'], '--character and --size need --city'],
      [['run', '--log', 'missing.ndjson'], 'cannot read --log'],
      [['run', '--log', 'bad.ndjson'], 'line 1'],
      [['run', '--inject', 'soon:x'], '--inject must look like'],
      [['run', '--agents', '5', '--inject', '1:nope.energy'], "no table named 'nope'"],
      [['run', '--agents', '5', '--inject', '1:toyAgent.nope'], "has no column 'nope'"],
      [['verify'], 'verify needs --determinism'],
      [['verify', '--determinism', '--minutes', '1'], 'at least 2 game minutes'],
      [['verify', '--determinism', '--minutes', '10', '--save-at', '10'], '--save-at must be in 1..9'],
      [['verify', '--determinism', '--processes', '1'], '--processes must be in 2..16'],
      [['probe'], 'probe needs --at'],
      [['probe', '--at', '5,3'], 'strictly increasing'],
      [['probe', '--at', '1,x'], 'whole game ms'],
      [['bench', '--suite', 'nope'], "unknown suite 'nope'"],
      [['bench', 'x'], "unexpected argument 'x'"],
      [['verify', '--determinism', 'x'], "unexpected argument 'x'"],
      [['probe', '--at', '1', 'x'], "unexpected argument 'x'"],
    ];
    for (const [args, msg] of cases) {
      const r = await cli(...args);
      expect(r.code, args.join(' ')).toBe(2);
      expect(r.errors).toContain(msg);
      expect(r.errors).toContain("run 'cityscape help");
    }
    expect(() => parseTimes('9007199254740993')).toThrow('out of range');
  });

  it('prints help', async () => {
    expect((await cli()).code).toBe(2);
    const h = await cli('help');
    expect(h.code).toBe(0);
    expect(h.text).toContain('verify   verify --determinism');
    for (const c of ['run', 'verify', 'bench', 'probe']) expect((await cli('help', c)).text).toContain(`cityscape ${c}`);
    expect((await cli('--help')).code).toBe(0);
  });
});

describe('cityscape probe', () => {
  it('prints hash detail at the asked times, equal to the run record at minute times', async () => {
    const r = await cli('probe', '--agents', '1000', '--at', '0,59999,60000,90001');
    expect(r.code).toBe(0);
    const rec = parseRunRecord(r.text);
    if (!rec.ok) throw new Error(rec.error.message);
    expect(rec.value.checkpoints.map((c) => c.t)).toEqual([0, 59_999, 60_000, 90_001]);
    expect(rec.value.header.detail).toBe('columns');
    expect(Object.keys(rec.value.checkpoints[0]?.stores?.['toy/toyAgent']?.segments ?? {})).toContain('energy');
    await cli('run', '--agents', '1000', '--minutes', '2', '--record', 'p.ndjson');
    const run = parseRunRecord(readFileSync(join(dir, 'p.ndjson'), 'utf8'));
    expect(run.ok && run.value.checkpoints[0]?.global).toBe(rec.value.checkpoints[2]?.global);
    const dom = parseRunRecord((await cli('probe', '--agents', '10', '--at', '5', '--detail', 'domains')).text);
    expect(dom.ok && dom.value.checkpoints[0]?.stores).toBeUndefined();
  });
});

describe('cityscape bench', () => {
  it('separates deterministic results from timing, and checks iterations agree', async () => {
    const r = await cli('bench', '--suite', 'toy-smoke', '--iterations', '2', '--warmup', '0', '--out', 'bench.json');
    expect(r.code).toBe(0);
    const b = json(r.text);
    expect(b).toMatchObject({ bench: 'cityscape.headless-bench', format: 1, suite: 'toy-smoke', deterministic: { consistentAcrossIterations: true, now: 10 * MINUTE } });
    expect((b['timing'] as { samplesMs: number[] }).samplesMs).toHaveLength(2);
    expect(b['machine']).toMatchObject({ node: process.version });
    expect(readFileSync(join(dir, 'bench.json'), 'utf8')).toBe(r.text);
    const again = json((await cli('bench', '--suite', 'toy-smoke', '--iterations', '1', '--warmup', '1')).text);
    expect(again['deterministic']).toEqual(b['deterministic']);
    const list = await cli('bench', '--list');
    for (const name of Object.keys(BENCH_SUITES)) expect(list.text).toContain(name);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});

describe('helpers', () => {
  it('formats game times and compares trails', () => {
    expect(clock(0)).toBe('d1 00:00:00.000');
    expect(clock(86_400_000 + 3_723_004)).toBe('d2 01:02:03.004');
    const t = (n: number, g: number) => ({ t: n, global: g, domains: { toy: g } });
    expect(compareTrails([t(1, 1), t(2, 2)], [t(1, 1), t(2, 2)])).toBeUndefined();
    expect(compareTrails([t(1, 1), t(2, 2)], [t(1, 1), t(2, 9)])).toEqual({ t: 2, expected: 2, actual: 9, domains: ['toy'], lastEqual: 1 });
    expect(compareTrails([t(1, 1), t(2, 2)], [t(1, 1)])).toEqual({ t: 2, expected: 2, actual: undefined, domains: [], lastEqual: 1 });
    expect(compareTrails([t(1, 1)], [t(2, 1)])).toEqual({ t: 1, expected: 1, actual: undefined, domains: [], lastEqual: -1 });
  });
});
