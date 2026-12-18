/**
 * `cityscape bench`: the headless benchmark entry point (SIMULATION §10, PERFORMANCE §8). Phase 0
 * PR H ships the command, its JSON output and a small suite registry on the toy domain; the G0
 * suite, warm-up/GC methodology, machine fingerprinting and baseline comparison come with
 * `tools/bench` in PR J, which adds suites here without changing the command interface.
 *
 * The output keeps simulation results (`deterministic`: hashes and counts, identical on every
 * iteration and machine) apart from measurements (`timing`: wall-clock ms, machine-dependent).
 */
import { writeFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { MINUTE, simTime } from '@cityscape/sim-host';
import { UsageError } from './errors.js';
import type { Io } from './io.js';
import { hex } from './record.js';
import { buildRun, DEFAULT_SEED, intOption, type RunSpec } from './spec.js';

export interface BenchSuite {
  readonly description: string;
  readonly spec: RunSpec;
  readonly minutes: number;
}

const toy = (agents: number, micro: boolean): RunSpec => ({ seed: DEFAULT_SEED, agents, micro, syntheticRows: 0, invariantsEvery: 0 });

/** Suites by name. PR J adds the G0 suite (PHASE_0_PLAN §7.1) here. */
export const BENCH_SUITES: Readonly<Record<string, BenchSuite>> = {
  'toy-hour': { description: '10k toy agents, game hour 00:00–01:00 headless', spec: toy(10_000, true), minutes: 60 },
  'toy-day': { description: '10k toy agents, 1 game day headless (PHASE_0_PLAN §7.1 toy-day)', spec: toy(10_000, true), minutes: 24 * 60 },
  'toy-meso-hour': { description: '10k toy agents, 1 game hour, no micro windows (all meso)', spec: toy(10_000, false), minutes: 60 },
  'toy-smoke': { description: '1k toy agents, 10 game minutes (CI smoke)', spec: toy(1_000, true), minutes: 10 },
};

export const BENCH_HELP = `cityscape bench [--suite <name>] [--iterations <n>] [--warmup <n>] [--out <file>]

Runs a benchmark suite and prints JSON: "deterministic" (state hash and counts, checked equal on
every iteration) and "timing" (wall-clock measurements, machine-dependent).

  --suite <name>          ${Object.keys(BENCH_SUITES).join(' | ')} (default toy-hour)
  --iterations <n>        measured iterations (default 3)
  --warmup <n>            unmeasured iterations first (default 1)
  --out <file>            also write the JSON to a file
  --list                  list suites`;

export const BENCH_OPTIONS = {
  suite: { type: 'string' },
  iterations: { type: 'string' },
  warmup: { type: 'string' },
  out: { type: 'string' },
  list: { type: 'boolean' },
} as const;

/** Median of a non-empty sample. */
export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

interface Iteration {
  readonly wallMs: number;
  readonly deterministic: Record<string, unknown>;
}

function iterate(suite: BenchSuite): Iteration {
  // Times advanceTo only; building and init are not measured.
  const run = buildRun(suite.spec);
  const t0 = performance.now();
  run.sim.advanceTo(simTime(suite.minutes * MINUTE));
  const wallMs = performance.now() - t0;
  const tm = run.sim.telemetry();
  return {
    wallMs,
    deterministic: { stateHash: hex(run.sim.stateHash().global), now: run.sim.now, events: tm.events, messages: tm.messages, microSteps: tm.microSteps, minutes: tm.minutes },
  };
}

export function cmdBench(args: string[], io: Io): number {
  const { values: v, positionals } = parseArgs({ args, options: BENCH_OPTIONS, allowPositionals: true, strict: true });
  if (positionals.length > 0) throw new UsageError(`unexpected argument '${positionals[0] ?? ''}'`);
  if (v.list === true) {
    for (const [name, s] of Object.entries(BENCH_SUITES)) io.out(`${name.padEnd(14)} ${s.description}\n`);
    return 0;
  }
  const name = v.suite ?? 'toy-hour';
  const suite = BENCH_SUITES[name];
  if (suite === undefined) throw new UsageError(`unknown suite '${name}' (have ${Object.keys(BENCH_SUITES).join(', ')})`);
  const iterations = intOption(v.iterations, 'iterations', 3, 1, 1000);
  const warmup = intOption(v.warmup, 'warmup', 1, 0, 1000);
  for (let i = 0; i < warmup; i++) iterate(suite);
  const runs: Iteration[] = [];
  for (let i = 0; i < iterations; i++) runs.push(iterate(suite));
  const first = JSON.stringify(runs[0]?.deterministic);
  const consistent = runs.every((r) => JSON.stringify(r.deterministic) === first);
  const samples = runs.map((r) => Math.round(r.wallMs * 1000) / 1000);
  const med = median(samples);
  const cpu = cpus();
  const out = {
    bench: 'cityscape.headless-bench',
    format: 1,
    suite: name,
    description: suite.description,
    spec: { ...suite.spec, gameMinutes: suite.minutes },
    deterministic: { ...runs[0]?.deterministic, consistentAcrossIterations: consistent },
    timing: {
      note: 'wall-clock measurements; machine-dependent, never part of simulation state',
      warmup,
      iterations,
      samplesMs: samples,
      medianMs: med,
      minMs: Math.min(...samples),
      maxMs: Math.max(...samples),
      gameMsPerWallMs: med > 0 ? Math.round(((suite.minutes * MINUTE) / med) * 10) / 10 : null,
    },
    machine: { node: process.version, platform: platform(), arch: arch(), cpus: cpu.length, cpuModel: cpu[0]?.model ?? 'unknown' },
  };
  const text = `${JSON.stringify(out, null, 2)}\n`;
  if (v.out !== undefined) writeFileSync(resolve(io.cwd, v.out), text);
  io.out(text);
  if (!consistent) {
    io.err('bench: iterations produced different simulation results (non-deterministic)\n');
    return 1;
  }
  return 0;
}
