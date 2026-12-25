/**
 * Benchmark harness (PHASE_0_PLAN T9.1, §7.2). For each bench: one unmeasured `setup`, then
 * `warmup` + `iterations` samples. Before every sample the harness runs a full GC when Node was
 * started with `--expose-gc`; during it, it counts GC events (`PerformanceObserver` `gc` entries)
 * and the heap delta. A sample times only what the bench wraps in `t.time(label, fn)`, so building
 * fixtures is never measured. Each sample also returns deterministic facts (hashes, counts), which
 * must be identical on every sample: a benchmark that changes simulation results is a bug.
 */
import { PerformanceObserver, performance } from 'node:perf_hooks';
import { summarize, type Stats } from './stats.js';

export type Fact = number | string | boolean;
export type Facts = Readonly<Record<string, Fact>>;

export interface SampleTimer {
  /** Times `fn` under `label` (ms). A label may be timed once per sample. */
  time<T>(label: string, fn: () => T): T;
  timeAsync<T>(label: string, fn: () => Promise<T>): Promise<T>;
  /** Records a time that the bench measured itself (ms), such as a percentile of many short calls. */
  record(label: string, ms: number): void;
}

/** A derived metric, computed from the median timings and the deterministic facts. */
export interface Derived {
  readonly value: number;
  readonly unit: string;
  /** `lower` (a time, a cost) or `higher` (a rate). */
  readonly better: 'lower' | 'higher';
}

export interface Sample {
  readonly facts: Facts;
  /** Machine-dependent extras reported but never compared (e.g. compressed sizes). */
  readonly info?: Readonly<Record<string, number>>;
  /** In MB. The result has the median as the derived metric `memory`. */
  readonly memory?: number;
}

export interface Bench<S = unknown> {
  readonly name: string;
  readonly description: string;
  /** The most samples that a long bench takes. */
  readonly atMost?: Method;
  /** The command line runs it in a process of its own, without `--expose-gc`: after other benches, a city takes two to three times as long. */
  readonly fresh?: boolean;
  setup(): S | Promise<S>;
  sample(state: S, t: SampleTimer): Sample | Promise<Sample>;
  derive?(medians: Readonly<Record<string, number>>, facts: Facts): Readonly<Record<string, Derived>>;
}

export interface Method {
  readonly warmup: number;
  readonly iterations: number;
}

export interface BenchResult {
  readonly description: string;
  readonly facts: Facts;
  readonly info: Readonly<Record<string, number>>;
  /** Label → statistics over the measured samples (ms), with the raw samples. */
  readonly timings: Readonly<Record<string, Stats & { readonly samples: readonly number[] }>>;
  readonly derived: Readonly<Record<string, Derived>>;
  /** GC events and heap growth per measured sample (median). */
  readonly gc: { readonly countMedian: number; readonly heapDeltaMedianBytes: number };
}

export class NondeterministicBench extends Error {
  constructor(bench: string, first: string, other: string) {
    super(`bench ${bench}: deterministic facts differ between samples: ${first} vs ${other}`);
    this.name = 'NondeterministicBench';
  }
}

type Gc = (() => void) | undefined;
const gcFn = (): Gc => (globalThis as { gc?: () => void }).gc;

/** True when Node was started with `--expose-gc`. */
export const gcExposed = (): boolean => typeof gcFn() === 'function';

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

class Timer implements SampleTimer {
  readonly laps: Record<string, number> = {};
  #check(label: string): void {
    if (Object.hasOwn(this.laps, label)) throw new RangeError(`label '${label}' timed twice in one sample`);
  }
  record(label: string, ms: number): void {
    this.#check(label);
    this.laps[label] = ms;
  }
  time<T>(label: string, fn: () => T): T {
    this.#check(label);
    const t0 = performance.now();
    const r = fn();
    this.laps[label] = performance.now() - t0;
    return r;
  }
  async timeAsync<T>(label: string, fn: () => Promise<T>): Promise<T> {
    this.#check(label);
    const t0 = performance.now();
    const r = await fn();
    this.laps[label] = performance.now() - t0;
    return r;
  }
}

export interface Progress {
  (bench: string, phase: 'setup' | 'warmup' | 'sample', i: number, n: number): void;
}

export async function runBench<S>(bench: Bench<S>, wanted: Method, progress?: Progress): Promise<BenchResult> {
  const { atMost = wanted } = bench;
  const method = { warmup: Math.min(wanted.warmup, atMost.warmup), iterations: Math.min(wanted.iterations, atMost.iterations) };
  if (!(Number.isInteger(method.iterations) && method.iterations >= 1)) throw new RangeError('iterations must be ≥ 1');
  if (!(Number.isInteger(method.warmup) && method.warmup >= 0)) throw new RangeError('warmup must be ≥ 0');
  progress?.(bench.name, 'setup', 0, 1);
  const state = await bench.setup();
  // GC entries arrive asynchronously; attribute them to a sample by their start time.
  const gcTimes: number[] = [];
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) gcTimes.push(e.startTime);
  });
  obs.observe({ entryTypes: ['gc'] });
  const laps: Record<string, number[]> = {};
  const gcs: number[] = [];
  const heaps: number[] = [];
  const memories: number[] = [];
  let facts: Facts | undefined;
  let factsText = '';
  let info: Readonly<Record<string, number>> = {};
  try {
    const total = method.warmup + method.iterations;
    for (let i = 0; i < total; i++) {
      const measured = i >= method.warmup;
      progress?.(bench.name, measured ? 'sample' : 'warmup', measured ? i - method.warmup + 1 : i + 1, measured ? method.iterations : method.warmup);
      gcFn()?.();
      await tick();
      const heap0 = process.memoryUsage().heapUsed;
      const t = new Timer();
      const start = performance.now();
      const s = await bench.sample(state, t);
      const end = performance.now();
      const heap1 = process.memoryUsage().heapUsed;
      await tick(); // let the observer deliver this sample's GC entries
      await tick();
      const text = JSON.stringify(s.facts);
      if (facts === undefined) {
        facts = s.facts;
        factsText = text;
      } else if (text !== factsText) {
        throw new NondeterministicBench(bench.name, factsText, text);
      }
      if (Object.keys(t.laps).length === 0) throw new RangeError(`bench ${bench.name}: a sample timed nothing`);
      if (!measured) continue;
      info = s.info ?? {};
      for (const [k, v] of Object.entries(t.laps)) (laps[k] ??= []).push(v);
      gcs.push(gcTimes.filter((x) => x >= start && x <= end).length);
      heaps.push(heap1 - heap0);
      if (s.memory !== undefined) memories.push(s.memory);
    }
  } finally {
    obs.disconnect();
  }
  const timings: Record<string, Stats & { samples: number[] }> = {};
  const medians: Record<string, number> = {};
  for (const [k, v] of Object.entries(laps)) {
    if (v.length !== method.iterations) throw new RangeError(`bench ${bench.name}: label '${k}' was not timed in every sample`);
    // To 10 ns: a wake-up of a citizen has a limit of 0.04 ms.
    const samples = v.map((x) => Math.round(x * 1e5) / 1e5);
    timings[k] = { ...summarize(samples), samples };
    medians[k] = timings[k].median;
  }
  const f = facts ?? {};
  return {
    description: bench.description,
    facts: f,
    info,
    timings,
    derived: { ...bench.derive?.(medians, f), ...(memories.length === 0 ? {} : { memory: { value: summarize(memories).median, unit: 'MB', better: 'lower' } }) },
    gc: { countMedian: summarize(gcs).median, heapDeltaMedianBytes: Math.round(summarize(heaps).median) },
  };
}
