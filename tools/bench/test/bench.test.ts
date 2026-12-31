import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createSimulation } from '@cityscape/sim-host';
import {
  advanceEquivalenceBench,
  advanceSparseBench,
  hashBench,
  rngBench,
  schedBench,
  snapshotBench,
  toyBench,
  commitInfo,
  bestOf,
  confirmed,
  comparableKey,
  compareResults,
  createChainDomain,
  createWideDomain,
  CHARACTERS,
  cityBenches,
  eventsBench,
  generatedCityBench,
  loadLarge,
  loadMedium,
  townBenches,
  evaluateGates,
  findBaseline,
  formatComparison,
  GATES,
  machineInfo,
  main,
  median,
  metricValue,
  NondeterministicBench,
  parseBenchFile,
  powerSource,
  quantile,
  referencePreflight,
  resultFileName,
  runBench,
  stabilityReport,
  summarize,
  suite,
  wideRawBytes,
  type Bench,
  type BenchFile,
  type BenchResult,
  type Io,
  type MachineInfo,
} from '../src/index.js';

const MACHINE: MachineInfo = { machineId: 'test', node: 'v24.24.0', v8: '13', platform: 'linux', osRelease: '6', arch: 'x64', cpuModel: 'Test CPU', cores: 4, memoryGiB: 16, power: 'unknown' };

function io(over: Partial<Io> = {}): Io & { o: string[]; e: string[] } {
  const o: string[] = [];
  const e: string[] = [];
  return { o, e, out: (s) => o.push(s), err: (s) => e.push(s), cwd: process.cwd(), machine: (id) => ({ ...MACHINE, machineId: id }), commit: () => ({ sha: 'abcdef1234567890', dirty: false }), now: () => new Date('2026-12-18T10:00:00Z'), gcExposed: () => true, ...over };
}

function result(timing: Record<string, number>, derived: Record<string, { value: number; better: 'lower' | 'higher' }> = {}, facts = { x: 1 }): BenchResult {
  const timings: Record<string, never> = {};
  for (const [k, v] of Object.entries(timing)) timings[k] = { ...summarize([v]), samples: [v] } as never;
  const dv: Record<string, { value: number; unit: string; better: 'lower' | 'higher' }> = {};
  for (const [k, v] of Object.entries(derived)) dv[k] = { ...v, unit: 'u' };
  return { description: 'd', facts, info: {}, timings, derived: dv, gc: { countMedian: 0, heapDeltaMedianBytes: 0 } };
}

function file(benches: Record<string, BenchResult>, over: Partial<BenchFile> = {}): BenchFile {
  return { kind: 'cityscape.bench-result', format: 1, suite: 'g0', createdAt: '2026-12-18T10:00:00.000Z', commit: { sha: 'abcdef1234567890', dirty: false }, machine: MACHINE, method: { warmup: 0, iterations: 1, gcBeforeSample: true }, benches, gates: [], ...over };
}

const tmp = mkdtempSync(join(tmpdir(), 'bench-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('stats', () => {
  it('computes min, median, nearest-rank p95, mean and cv', () => {
    const xs = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(summarize(xs)).toEqual({ n: 20, min: 1, median: 10.5, p95: 19, max: 20, mean: 10.5, cv: 0.5634 });
    expect(summarize([5])).toEqual({ n: 1, min: 5, median: 5, p95: 5, max: 5, mean: 5, cv: 0 });
    expect(median([3, 1, 2])).toBe(2);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(summarize([0, 0]).cv).toBe(0);
    expect(() => summarize([])).toThrow(RangeError);
    expect(() => median([])).toThrow(RangeError);
    expect(() => quantile([], 0.5)).toThrow(RangeError);
  });
});

describe('harness', () => {
  const counter = (facts: () => Record<string, number>): Bench<{ n: number }> => ({
    name: 'b',
    description: 'test bench',
    setup: () => ({ n: 0 }),
    sample(s, t) {
      t.time('work', () => {
        s.n += 1;
      });
      return { facts: facts(), info: { n: s.n } };
    },
    derive: (m, f) => ({ twice: { value: (m['work'] ?? 0) * 2, unit: 'ms', better: 'lower' }, k: { value: f['k'] as number, unit: '', better: 'higher' } }),
  });

  it('runs warm-up and measured samples, and summarizes', async () => {
    const r = await runBench(counter(() => ({ k: 7 })), { warmup: 2, iterations: 3 });
    expect(r.timings['work']?.samples).toHaveLength(3);
    expect(r.facts).toEqual({ k: 7 });
    expect(r.info).toEqual({ n: 5 });
    expect(r.derived['k']?.value).toBe(7);
    expect(r.gc.countMedian).toBeGreaterThanOrEqual(0);
  });

  it('takes fewer samples of a long bench, and keeps the median of the memory', async () => {
    const memory = [900, 30, 10, 20];
    const long: Bench<null> = { name: 'l', description: '', atMost: { warmup: 1, iterations: 3 }, setup: () => null, sample: (_s, t) => (t.record('work', 1), { facts: {}, memory: memory.shift()! }) };
    const r = await runBench(long, { warmup: 3, iterations: 10 });
    expect(r.timings['work']?.samples).toHaveLength(3);
    expect(r.derived).toEqual({ memory: { value: 20, unit: 'MB', better: 'lower' } });
    memory.push(5);
    expect((await runBench(long, { warmup: 0, iterations: 1 })).derived['memory']?.value).toBe(5);
  });

  it('refuses nondeterministic facts, double labels, empty samples and bad methods', async () => {
    let i = 0;
    await expect(runBench(counter(() => ({ k: i++ })), { warmup: 0, iterations: 2 })).rejects.toBeInstanceOf(NondeterministicBench);
    const twice: Bench<null> = { name: 't', description: '', setup: () => null, sample: (_s, t) => (t.time('a', () => 1), t.time('a', () => 1), { facts: {} }) };
    await expect(runBench(twice, { warmup: 0, iterations: 1 })).rejects.toThrow("label 'a' timed twice");
    const twiceAsync: Bench<null> = { name: 't', description: '', setup: () => null, sample: async (_s, t) => (await t.timeAsync('a', async () => 1), await t.timeAsync('a', async () => 1), { facts: {} }) };
    await expect(runBench(twiceAsync, { warmup: 0, iterations: 1 })).rejects.toThrow('timed twice');
    const none: Bench<null> = { name: 'n', description: '', setup: () => null, sample: () => ({ facts: {} }) };
    await expect(runBench(none, { warmup: 0, iterations: 1 })).rejects.toThrow('timed nothing');
    let k = 0;
    const partial: Bench<null> = { name: 'p', description: '', setup: () => null, sample: (_s, t) => (k++ === 0 ? t.time('a', () => 1) : t.time('b', () => 1), { facts: {} }) };
    await expect(runBench(partial, { warmup: 0, iterations: 2 })).rejects.toThrow('not timed in every sample');
    await expect(runBench(none, { warmup: 0, iterations: 0 })).rejects.toThrow('iterations');
    await expect(runBench(none, { warmup: -1, iterations: 1 })).rejects.toThrow('warmup');
  });
});

describe('machine', () => {
  it('reads the power source from pmset on macOS only', () => {
    expect(powerSource('linux', () => 'x')).toBe('unknown');
    expect(powerSource('darwin', () => "Now drawing from 'AC Power'")).toBe('ac');
    expect(powerSource('darwin', () => "Now drawing from 'Battery Power'")).toBe('battery');
    expect(powerSource('darwin', () => 'other')).toBe('unknown');
    expect(
      powerSource('darwin', () => {
        throw new Error('no pmset');
      }),
    ).toBe('unknown');
  });

  it('reads the commit and dirty flag', () => {
    expect(commitInfo('/x', (_c, a) => (a[0] === 'rev-parse' ? 'abc\n' : ''))).toEqual({ sha: 'abc', dirty: false });
    expect(commitInfo('/x', (_c, a) => (a[0] === 'rev-parse' ? 'abc\n' : ' M f\n'))).toEqual({ sha: 'abc', dirty: true });
    expect(
      commitInfo('/x', () => {
        throw new Error('no git');
      }),
    ).toEqual({ sha: 'unknown', dirty: true });
    expect(commitInfo(process.cwd()).sha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('fingerprints this machine without personal data', () => {
    const m = machineInfo('ci-ubuntu');
    expect(Object.keys(m).sort()).toEqual(['arch', 'cores', 'cpuModel', 'machineId', 'memoryGiB', 'node', 'osRelease', 'platform', 'power', 'v8']);
    expect(m.cores).toBeGreaterThan(0);
    expect(() => machineInfo('Bad Id')).toThrow(RangeError);
    expect(comparableKey(MACHINE)).toBe('Test CPU | 4 | linux | x64 | v24');
  });
});

describe('gates and comparison', () => {
  it('evaluates the gates', () => {
    const benches = { 'sched-1e6': result({ total: 1400 }), 'advance-sparse': result({ advance: 1 }, { perInstantUs: { value: 2.5, better: 'lower' } }) };
    const g = evaluateGates(benches, true);
    expect(g.map((x) => [x.id, x.value, x.pass, x.decisive])).toEqual([
      ['G0-sched', 1400, true, true],
      ['G0-instant', 2.5, false, true],
      ['G0-save', null, null, true],
      ['G0-load', null, null, true],
      ['G1s-day', null, null, true],
      ['G1s-week', null, null, true],
      ...Array.from({ length: 3 }, () => ['A2-town-day', 'G2-create', 'G2-day', 'G2-save', 'G2-load', 'G2-memory', 'G2-person', 'G2-wakeUp', 'G2-plan', 'G3-drive', 'G4-ride', 'P6-rain', 'EV-7'].map((id) => [id, null, null, true])).flat(),
      ...Array.from({ length: 3 }, () => ['M15-create', 'M15-day', 'M15-hour', 'M15-memory', 'M15-save', 'M15-load', 'M15-wakeUp', 'M15-plan', 'M15-rain'].map((id) => [id, null, null, false])).flat(),
    ]);
    expect(evaluateGates({ 'g1s-day-100': result({ advance: 501 }), 'g1s-week-100': result({ advance: 3000 }) }, true).slice(4, 6).map((x) => x.pass)).toEqual([false, true]);
    const city = result({ create: 10_001, day: 10_001, save: 1001, load: 2000, wakeUpP95: 0.041, planP95: 0.05, driveP95: 2.1, rideP95: 5, rainStarts: 51 }, { memory: { value: 250.1, better: 'lower' }, perPerson: { value: 0.81, better: 'lower' } });
    expect(evaluateGates({ 'g2-city-old-town': city }, true).filter((x) => x.value !== null).map((x) => [x.id, x.bench, x.pass])).toEqual([
      ['G2-create', 'g2-city-old-town', false],
      ['G2-day', 'g2-city-old-town', false],
      ['G2-save', 'g2-city-old-town', false],
      ['G2-load', 'g2-city-old-town', true],
      ['G2-memory', 'g2-city-old-town', false],
      ['G2-person', 'g2-city-old-town', false],
      ['G2-wakeUp', 'g2-city-old-town', false],
      ['G2-plan', 'g2-city-old-town', true],
      ['G3-drive', 'g2-city-old-town', false],
      ['G4-ride', 'g2-city-old-town', true],
      ['P6-rain', 'g2-city-old-town', false],
    ]);
    expect(GATES).toHaveLength(72);
    expect(metricValue(undefined, 'timings.total.median')).toBeUndefined();
    expect(metricValue(result({ total: 1 }), 'nonsense')).toBeUndefined();
    expect(metricValue(result({ total: 1 }), 'timings.total.p95')).toBe(1);
  });

  it('flags regressions over the threshold in the worse direction only', () => {
    const base = file({ a: result({ t: 100 }, { rate: { value: 1000, better: 'higher' }, cost: { value: 10, better: 'lower' } }) });
    const same = compareResults(file({ a: result({ t: 109 }, { rate: { value: 920, better: 'higher' }, cost: { value: 10.5, better: 'lower' } }), extra: result({ t: 1 }) }), base);
    expect(same.verdict).toBe('pass');
    expect(same.missing).toEqual([]);
    expect(same.notes).toEqual(['extra: not in the baseline']);
    const worse = compareResults(file({ a: result({ t: 120 }, { rate: { value: 800, better: 'higher' }, cost: { value: 5, better: 'lower' } }) }), base);
    expect(worse.verdict).toBe('regression');
    expect(worse.deltas.map((x) => [x.metric, x.regression])).toEqual([
      ['timings.t.median', true],
      ['derived.rate', true],
      ['derived.cost', false],
    ]);
    expect(formatComparison(worse)).toContain('REGRESSION');
    expect(compareResults(file({}, { suite: 'smoke' }), base).verdict).toBe('not-comparable');
    expect(compareResults(file({}, { machine: { ...MACHINE, cpuModel: 'Other' } }), base).verdict).toBe('not-comparable');
    expect(() => compareResults(base, base, 0)).toThrow(RangeError);
  });

  it('is not-comparable unless every baseline metric was compared (review: zero-overlap must not pass)', () => {
    const base = file({ a: result({ t: 100 }, { rate: { value: 1000, better: 'higher' } }), b: result({ u: 50 }) });
    // disjoint bench sets: nothing compared
    const disjoint = compareResults(file({ x: result({ t: 100 }), y: result({ u: 50 }) }), base);
    expect(disjoint.verdict).toBe('not-comparable');
    expect(disjoint.deltas).toEqual([]);
    expect(disjoint.notes).toContain('no metric was compared');
    // shared benches, no overlapping metric names
    const noOverlap = compareResults(file({ a: result({ other: 100 }, { speed: { value: 1, better: 'higher' } }), b: result({ v: 50 }) }), base);
    expect(noOverlap.verdict).toBe('not-comparable');
    expect(noOverlap.deltas).toEqual([]);
    expect(noOverlap.missing).toEqual(['a timings.t.median', 'a derived.rate', 'b timings.u.median']);
    expect(noOverlap.notes).toContain('a timings.other.median: not in the baseline');
    // partial coverage: everything compared is fine, but a baseline bench / metric is missing
    const partialBench = compareResults(file({ a: result({ t: 100 }, { rate: { value: 1000, better: 'higher' } }) }), base);
    expect(partialBench.verdict).toBe('not-comparable');
    expect(partialBench.missing).toEqual(['b timings.u.median']);
    expect(partialBench.notes).toContain('b: in the baseline but not run');
    const partialMetric = compareResults(file({ a: result({ t: 100 }), b: result({ u: 50 }) }), base);
    expect(partialMetric.verdict).toBe('not-comparable');
    expect(partialMetric.missing).toEqual(['a derived.rate']);
    // unusable values count as not compared
    const zero = compareResults(file({ a: result({ t: 0 }, { rate: { value: 1000, better: 'higher' } }), b: result({ u: 50 }) }), base);
    expect(zero.missing).toEqual(['a timings.t.median']);
    expect(zero.verdict).toBe('not-comparable');
    // a regression among the compared metrics still wins over incomplete coverage
    const regressedPartial = compareResults(file({ a: result({ t: 200 }) }), base);
    expect(regressedPartial.verdict).toBe('regression');
    expect(formatComparison(disjoint)).toContain('NOT-COMPARABLE');
  });

  it('compares the best of several runs, and with `changedToo` also a city that does other things', () => {
    const run = (t: number, rate: number, x = 1): BenchFile => file({ a: result({ t }, { rate: { value: rate, better: 'higher' } }, { x }) });
    const best = bestOf([run(100, 50), run(90, 40), run(120, 60)]);
    expect([best.benches['a']!.timings['t']!.median, best.benches['a']!.derived['rate']!.value]).toEqual([90, 60]);
    expect(compareResults(run(98, 60, 2), best, 0.1, true).verdict).toBe('pass');
    expect(compareResults(run(100, 60, 2), best, 0.1, true).verdict).toBe('regression');
    expect(compareResults(run(98, 60, 2), best).verdict).toBe('not-comparable');
    // Too slow once by chance, and too slow each time.
    const slower = compareResults(run(100, 50), best).deltas.filter((x) => x.regression);
    expect(slower.map((x) => x.metric)).toEqual(['timings.t.median', 'derived.rate']);
    expect(confirmed(slower, compareResults(run(100, 59), best)).map((x) => x.metric)).toEqual(['timings.t.median']);
  });

  it('a bench whose deterministic facts changed is not compared (review)', () => {
    const base = file({ a: result({ t: 100 }, { rate: { value: 1000, better: 'higher' } }), b: result({ u: 50 }) });
    // facts differ, timings identical or faster: must not pass
    for (const t of [100, 50]) {
      const c = compareResults(file({ a: result({ t }, { rate: { value: 2000, better: 'higher' } }, { x: 2 }), b: result({ u: 50 }) }), base);
      expect(c.verdict).toBe('not-comparable');
      expect(c.deltas.map((x) => `${x.bench} ${x.metric}`)).toEqual(['b timings.u.median']);
      expect(c.missing).toEqual(['a timings.t.median', 'a derived.rate']);
      expect(c.notes.join('\n')).toContain('a: deterministic facts changed since the baseline (the workload differs; not compared)');
    }
    // a slower changed bench cannot produce a regression either; a regression in a comparable bench still wins
    expect(compareResults(file({ a: result({ t: 500 }, {}, { x: 2 }), b: result({ u: 50 }) }), base).verdict).toBe('not-comparable');
    expect(compareResults(file({ a: result({ t: 50 }, {}, { x: 2 }), b: result({ u: 80 }) }), base).verdict).toBe('regression');
  });

  it('derived metrics compare only when unit and better direction match the baseline (review)', () => {
    const derived = (value: number, unit: string, better: 'lower' | 'higher'): BenchResult => ({ ...result({ t: 100 }), derived: { thr: { value, unit, better } } });
    const base = file({ a: derived(100, 'items/s', 'higher') });
    expect(compareResults(file({ a: derived(100, 'items/s', 'higher') }), base).verdict).toBe('pass');
    const unit = compareResults(file({ a: derived(100, 'items/min', 'higher') }), base);
    expect(unit.verdict).toBe('not-comparable');
    expect(unit.missing).toEqual(['a derived.thr']);
    expect(unit.deltas.map((x) => x.metric)).toEqual(['timings.t.median']);
    expect(unit.notes.join('\n')).toContain('a derived.thr: incompatible with the baseline (items/s, higher is better → items/min, higher is better)');
    const dir = compareResults(file({ a: derived(100, 'items/s', 'lower') }), base);
    expect(dir.verdict).toBe('not-comparable');
    expect(dir.missing).toEqual(['a derived.thr']);
    const both = compareResults(file({ a: derived(100, 'items/min', 'lower') }), base);
    expect(both.verdict).toBe('not-comparable');
    // an established regression elsewhere still wins
    const slow = compareResults(file({ a: { ...derived(100, 'items/min', 'lower'), timings: result({ t: 200 }).timings } }), base);
    expect(slow.verdict).toBe('regression');
  });

  it('cli compare exits 3 for zero-overlap and partial baselines', async () => {
    const base = file({ a: result({ t: 100 }, { rate: { value: 1000, better: 'higher' } }), b: result({ u: 50 }) });
    const bp = join(tmp, 'cov-base.json');
    writeFileSync(bp, JSON.stringify(base));
    const cases: [string, BenchFile, number][] = [
      ['disjoint', file({ x: result({ t: 100 }) }), 3],
      ['no-overlap', file({ a: result({ other: 100 }), b: result({ v: 50 }) }), 3],
      ['partial', file({ a: result({ t: 100 }, { rate: { value: 1000, better: 'higher' } }) }), 3],
      ['unit-mismatch', file({ a: { ...result({ t: 100 }), derived: { rate: { value: 1000, unit: 'other', better: 'higher' } } }, b: result({ u: 50 }) }), 3],
      ['better-mismatch', file({ a: result({ t: 100 }, { rate: { value: 1000, better: 'lower' } }), b: result({ u: 50 }) }), 3],
      ['facts-changed', file({ a: result({ t: 90 }, { rate: { value: 1100, better: 'higher' } }, { x: 2 }), b: result({ u: 50 }) }), 3],
      ['complete', file({ a: result({ t: 101 }, { rate: { value: 990, better: 'higher' } }), b: result({ u: 51 }) }), 0],
    ];
    for (const [name, f, code] of cases) {
      const p = join(tmp, `cov-${name}.json`);
      writeFileSync(p, JSON.stringify(f));
      const x = io();
      expect(await main(['compare', p, bp], x), name).toBe(code);
      if (code === 3) expect(x.o.join(''), name).toContain('NOT-COMPARABLE');
    }
  });
});

describe('result files', () => {
  it('names and parses result files', () => {
    expect(resultFileName(file({}))).toBe('2026-12-18-abcdef1.json');
    expect(resultFileName(file({}, { commit: { sha: 'abcdef1234', dirty: true } }))).toBe('2026-12-18-abcdef1-dirty.json');
    const f = file({ a: result({ t: 1 }) });
    expect(parseBenchFile(JSON.stringify(f))).toEqual(f);
    expect(() => parseBenchFile('{')).toThrow('not JSON');
    expect(() => parseBenchFile('{}')).toThrow('not a cityscape.bench-result');
    expect(() => parseBenchFile(JSON.stringify({ ...f, format: 2 }))).toThrow('format 2');
    expect(() => parseBenchFile(JSON.stringify({ ...f, benches: 1 }))).toThrow('missing');
    expect(() => parseBenchFile(JSON.stringify({ ...f, benches: { a: { facts: {} } } }))).toThrow('no timings');
    expect(() => parseBenchFile(JSON.stringify({ ...f, benches: { a: { facts: {}, timings: { t: {} } } } }))).toThrow('no median');
  });

  it('finds the newest comparable baseline in a directory', () => {
    const dir = join(tmp, 'baselines');
    const cur = file({ a: result({ t: 1 }) });
    expect(findBaseline(dir, cur)).toBeUndefined();
    const write = (n: string, f: BenchFile | string): void => {
      writeFileSync(join(dir, n), typeof f === 'string' ? f : JSON.stringify(f));
    };
    mkdirSync(dir, { recursive: true });
    write('2026-01-01-a.json', cur);
    write('2026-02-01-b.json', file({}, { machine: { ...MACHINE, cores: 2 } }));
    write('2026-03-01-c.json', 'junk');
    write('notes.txt', 'x');
    expect(findBaseline(dir, cur)).toBe(join(dir, '2026-01-01-a.json'));
    write('2026-01-15-d.json', cur);
    expect(findBaseline(dir, cur)).toBe(join(dir, '2026-01-15-d.json'));
  });

  it('reports stability across runs', () => {
    const a = file({ x: result({ t: 100 }, { r: { value: 10, better: 'higher' } }) });
    const b = file({ x: result({ t: 104 }, { r: { value: 10.2, better: 'higher' } }) });
    expect(stabilityReport([a, b], 0.05).stable).toBe(true);
    const c = file({ x: result({ t: 130 }, { r: { value: 10, better: 'higher' } }) });
    const r = stabilityReport([a, c], 0.05);
    expect(r.stable).toBe(false);
    expect(r.text).toContain('UNSTABLE x timings.t.median');
    expect(stabilityReport([a, file({})], 0.05).stable).toBe(false); // a metric missing in one run
  });

  it('refuses a reference run off the reference machine, on battery, dirty or without --expose-gc', () => {
    const mac: MachineInfo = { ...MACHINE, platform: 'darwin', arch: 'arm64', power: 'ac' };
    expect(referencePreflight(mac, { sha: 'a', dirty: false }, true)).toEqual([]);
    expect(referencePreflight(MACHINE, { sha: 'unknown', dirty: true }, false)).toHaveLength(4);
    expect(referencePreflight({ ...mac, power: 'battery' }, { sha: 'a', dirty: true }, true)).toEqual(['running on battery: connect mains power', 'the working tree has uncommitted changes: use a fresh clone at the commit to measure']);
  });
});

describe('fixtures and suites', () => {
  it('every G0 bench runs on tiny sizes with consistent facts', async () => {
    const m = { warmup: 1, iterations: 2 };
    const sched = await runBench(schedBench(1000), m);
    expect(sched.facts['drained']).toBe(1000);
    const sparse = await runBench(advanceSparseBench(200), m);
    expect(sparse.facts['events']).toBeGreaterThanOrEqual(200);
    expect(sparse.derived['perInstantUs']?.unit).toBe('µs/instant');
    const grid = await runBench(advanceEquivalenceBench(200), m);
    expect(grid.facts['instants'] as number).toBeGreaterThan(sparse.facts['instants'] as number); // the forced grid adds instants
    const snap = await runBench(snapshotBench(50), m);
    expect(Object.keys(snap.timings)).toEqual(['save', 'load', 'saveRaw', 'loadRaw']);
    expect(snap.info['deflateBytes']).toBeGreaterThan(0);
    const hash = await runBench(hashBench(50), m);
    expect(hash.facts['stateHash']).toBe(snap.facts['stateHash']);
    expect((await runBench(rngBench(1000), m)).derived['randPerSecond']?.better).toBe('higher');
    const toy = await runBench(toyBench(10, 2), m);
    expect(toy.facts['stateHash']).toMatch(/^[0-9a-f]{8}$/);
  }, 60_000);

  it('the benches of the city run the same days, and measure each wake-up', async () => {
    const results: Record<string, BenchResult> = {};
    for (const b of cityBenches as unknown as Bench[]) results[b.name] = await runBench(b, { warmup: 0, iterations: 1 });
    const { 'g1s-day-100': day, 'g1s-week-100': week, 'g1s-snapshot-100': snap, 'g1s-decision': decision } = results;
    // The state that `living-day.test.ts` expects. The week is the same with and without the stopwatch.
    expect(day!.facts).toMatchObject({ worldHash: '59587ac4', stateHash: '3ea16181' });
    expect(decision!.facts).toMatchObject(week!.facts);
    expect(decision!.facts['wakeUps']).toBeGreaterThan(7 * 100);
    expect(decision!.timings['p95']!.median).toBeGreaterThan(decision!.timings['p50']!.median);
    expect(Object.keys(snap!.timings)).toEqual(['save', 'load']);
    expect(evaluateGates(results, false).filter((g) => g.value !== null).map((g) => g.id)).toEqual(['G1s-day', 'G1s-week']);
  }, 60_000);

  it('the benches of the generated towns run the Monday that the other tests know', async () => {
    const hashes: unknown[] = [];
    for (const b of townBenches as unknown as Bench[]) hashes.push((await runBench(b, { warmup: 0, iterations: 1 })).facts['stateHash']);
    expect(hashes).toEqual(['4953becc', 'fadc3174', 'c36cff09']);
  }, 60_000);

  it('the bench of a city measures all that has a limit, here with a town for a day', async () => {
    const name = 'g2-city-old-town';
    const r = await runBench(generatedCityBench('old-town', 'town', 1), { warmup: 3, iterations: 10 });
    expect(r.facts).toMatchObject({ stateHash: 'fadc3174' });
    expect(r.facts['wakeUps']).toBeGreaterThan(3000);
    expect(r.timings['create']!.samples).toHaveLength(1);
    expect(r.timings['planP95']!.median).toBeGreaterThan(r.timings['planP50']!.median);
    expect(r.derived['memory']!.value).toBeGreaterThan(1);
    expect(evaluateGates({ [name]: r }, false).filter((g) => g.value !== null)).toHaveLength(11);
  }, 60_000);

  it('the bench of the events has 20 of them at work', async () => {
    const r = await runBench(eventsBench('grid-city'), { warmup: 0, iterations: 1 });
    expect(r.facts['active']).toBe(20);
    expect(evaluateGates({ 'ev7-events-grid-city': r }, false).filter((g) => g.value !== null)).toHaveLength(1);
  }, 120_000);

  it('the city with 50,000 people can still be created, although its bench runs only at night and on the reference machine', () => {
    const { config, modules, simulation } = loadLarge();
    expect(config).toMatchObject({ sizePreset: 'large' });
    expect(() => createSimulation(config, modules(), simulation)).not.toThrow();
  }, 180_000);

  it('the city with 15,000 people is there in all three characters', () => {
    for (const character of CHARACTERS) {
      const { config, modules, simulation } = loadMedium(character);
      const sim = createSimulation(config, modules(), simulation);
      expect(sim.stores.table('citizen').count).toBeGreaterThan(14_900);
      expect(sim.world!.lineCount).toBeGreaterThan(2);
    }
  }, 180_000);

  it('defines the G0 and smoke suites with the same benches, and the large cities in G0 only', () => {
    const smoke = ['sched-1e6', 'advance-sparse', 'advance-equivalence-cost', 'snapshot-50k', 'hash-50k', 'rng-throughput', 'toy-day', 'g1s-day-100', 'g1s-week-100', 'g1s-snapshot-100', 'g1s-decision', 'a2-town-grid-city', 'a2-town-old-town', 'a2-town-garden-suburb'];
    expect(suite('smoke').map((b) => b.name)).toEqual(smoke);
    expect(suite('g0').map((b) => b.name)).toEqual([...smoke, 'g2-city-grid-city', 'g2-city-old-town', 'g2-city-garden-suburb', 'm15-city-grid-city', 'm15-city-old-town', 'm15-city-garden-suburb', 'ev7-events-grid-city', 'ev7-events-old-town', 'ev7-events-garden-suburb', 'g2-day-50000']);
    expect(wideRawBytes(50_000) / 2 ** 20).toBeGreaterThan(25);
    expect(wideRawBytes(50_000) / 2 ** 20).toBeLessThan(30);
    expect(() => createChainDomain(0, 1)).toThrow(RangeError);
    expect(() => createWideDomain(0)).toThrow(RangeError);
  });
});

describe('cli', () => {
  it('runs a suite subset, writes the result file and prints a summary', async () => {
    const x = io();
    const out = join(tmp, 'r.json');
    expect(await main(['run', '--suite', 'smoke', '--only', 'rng-throughput,hash-50k', '--iterations', '2', '--warmup', '0', '--out', out], x)).toBe(0);
    const f = parseBenchFile(readFileSync(out, 'utf8'));
    expect(Object.keys(f.benches)).toEqual(['hash-50k', 'rng-throughput']);
    expect(f.gates).toEqual([]);
    expect(f.machine.machineId).toBe('local');
    expect(x.o.join('')).toContain('gates: not evaluated (smoke sizes)');

    const g = io();
    const dir = join(tmp, 'out');
    expect(await main(['run', '--suite', 'g0', '--only', 'sched-1e6', '--iterations', '1', '--warmup', '0', '--machine-id', 'ci-test', '--out-dir', dir], g)).toBe(0);
    expect(readdirSync(join(dir, 'ci-test'))).toEqual(['2026-12-18-abcdef1.json']);
    expect(g.o.join('')).toMatch(/(PASS|FAIL) G0-sched/); // timing depends on the machine
    expect(g.o.join('')).toContain('n/a  G0-instant');

    // compare against itself: pass; against a directory: finds it
    const res = join(dir, 'ci-test', '2026-12-18-abcdef1.json');
    const c = io();
    expect(await main(['compare', res, res], c)).toBe(0);
    expect(await main(['compare', res, '--baseline-dir', join(dir, 'ci-test')], io())).toBe(0);
    const none = io();
    expect(await main(['compare', res, '--baseline-dir', join(tmp, 'nothing')], none)).toBe(3);
    expect(none.o.join('')).toContain('NOT-COMPARABLE');
    const slow = parseBenchFile(readFileSync(res, 'utf8'));
    const doubled = { ...slow, benches: { 'sched-1e6': { ...slow.benches['sched-1e6'], timings: { total: { ...slow.benches['sched-1e6']?.timings['total'], median: (slow.benches['sched-1e6']?.timings['total']?.median ?? 0) * 2 } } } } };
    writeFileSync(join(tmp, 'slow.json'), JSON.stringify(doubled));
    expect(await main(['compare', join(tmp, 'slow.json'), res, '--json'], io())).toBe(1);
    const other = { ...slow, machine: { ...slow.machine, cores: 99 } };
    writeFileSync(join(tmp, 'other.json'), JSON.stringify(other));
    expect(await main(['compare', join(tmp, 'other.json'), res], io())).toBe(3);
  }, 120_000);

  it('reference: preflight refuses here, check-only passes on a faked reference machine', async () => {
    const x = io({ machine: (id) => ({ ...MACHINE, machineId: id }) });
    expect(await main(['reference'], x)).toBe(1);
    expect(x.o.join('')).toContain('refused');
    const ok = io({ machine: (id) => ({ ...MACHINE, machineId: id, platform: 'darwin', arch: 'arm64', power: 'ac' }) });
    expect(await main(['reference', '--check-only'], ok)).toBe(0);
    expect(ok.o.join('')).toContain('preflight ok');
  });

  it('gives a bench of a city a process of its own (needs pnpm build)', async () => {
    const out = join(tmp, 'fresh.json');
    expect(await main(['run', '--suite', 'smoke', '--only', 'hash-50k,a2-town-old-town', '--iterations', '1', '--warmup', '0', '--out', out], io())).toBe(0);
    const { benches } = parseBenchFile(readFileSync(out, 'utf8'));
    expect(Object.keys(benches)).toEqual(['hash-50k', 'a2-town-old-town']);
    expect(benches['a2-town-old-town']!.facts['stateHash']).toBe('fadc3174');
  }, 120_000);

  it('stability: runs the suite in separate processes (needs pnpm build)', async () => {
    const x = io();
    expect(await main(['stability', '--suite', 'smoke', '--only', 'hash-50k', '--runs', '2', '--iterations', '1', '--warmup', '0', '--tolerance', '9'], x)).toBe(0);
    expect(x.o.join('')).toContain('STABLE');
    const bad = io();
    expect(await main(['stability', '--suite', 'smoke', '--only', 'hash-50k', '--runs', '2', '--iterations', '0'], bad)).toBe(1);
    expect(bad.o.join('')).toContain('run 1 failed');
  }, 120_000);

  it('reports usage errors with exit 2', async () => {
    const cases = [
      [],
      ['nope'],
      ['run', '--suite', 'big'],
      ['run', 'x'],
      ['run', '--iterations', '0'],
      ['run', '--only', 'nope'],
      ['run', '--out', 'a', '--out-dir', 'b'],
      ['run', '--machine-id', 'reference-m1pro'],
      ['run', '--bogus'],
      ['compare'],
      ['compare', 'a.json', 'b.json', '--threshold', 'x'],
      ['reference', 'x'],
      ['stability', '--runs', '1'],
      ['stability', '--tolerance', '0'],
      ['stability', 'x'],
    ];
    for (const a of cases) expect([a, await main(a, io())]).toEqual([a, 2]);
    expect(await main(['run', '--machine-id', 'Bad Id', '--only', 'hash-50k', '--suite', 'smoke'], io({ machine: machineInfo }))).toBe(2);
    const h = io();
    expect(await main(['help'], h)).toBe(0);
    expect(h.o.join('')).toContain('cityscape-bench <command>');
    const l = io();
    expect(await main(['list'], l)).toBe(0);
    expect(l.o.join('')).toContain('snapshot-50k');
    const outside = io({ cwd: '/' });
    expect(await main(['run', '--suite', 'smoke', '--only', 'hash-50k'], outside)).toBe(2);
  });
});
