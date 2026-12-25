/**
 * `cityscape run`: one headless run of the toy domain or the city. Stdout carries a deterministic JSON summary
 * (same spec and duration ⇒ byte-identical output); wall-clock timing goes to stderr, so it can
 * never be mistaken for simulation state.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { DETAIL_LEVELS, PacedHost, simTime, SYSTEM_WALL_CLOCK, type DetailLevel, type Simulation } from '@cityscape/sim-host';
import { UsageError } from './errors.js';
import type { Io } from './io.js';
import { recordHeader, recordText, TrailRecorder, hex } from './record.js';
import { buildRun, DURATION_OPTIONS, intOption, parseDuration, parseSpec, SPEC_HELP, SPEC_OPTIONS, specArgs, specRun, type BuiltRun, type RunSpec } from './spec.js';

export const RUN_HELP = `cityscape run [run options] [--hours <n> | --minutes <n>] [output options]

Runs the toy or the city headless from game time 0 and prints a deterministic JSON summary.

${SPEC_HELP}
Duration:
  --hours <n> | --minutes <n>   game time to simulate (default 60 minutes)
Output:
  --record <file>         write the run record (NDJSON hash history) for tools/determinism-diff
  --detail <level>        domains | stores | columns: detail of record checkpoints (default domains)
  --detail-every <n>      detailed checkpoint every n game minutes (default 1)
  --speed <preset>        pace against the wall clock at 1, 5, 30, 120 or 600× (default: as fast as
                          possible); never changes results`;

export const RUN_OPTIONS = {
  ...SPEC_OPTIONS,
  ...DURATION_OPTIONS,
  record: { type: 'string' },
  detail: { type: 'string' },
  'detail-every': { type: 'string' },
  speed: { type: 'string' },
} as const;

export function parseDetail(raw: string | undefined, dflt: DetailLevel): DetailLevel {
  if (raw === undefined) return dflt;
  if (!DETAIL_LEVELS.includes(raw as DetailLevel)) throw new UsageError(`--detail must be one of ${DETAIL_LEVELS.join(', ')}: '${raw}'`);
  return raw as DetailLevel;
}

const SPEEDS = [1, 5, 30, 120, 600] as const;
type Speed = (typeof SPEEDS)[number];

/** Deterministic facts about a finished run (no wall-clock values). */
export function runSummary(spec: RunSpec, run: BuiltRun, until: number): Record<string, unknown> {
  const sim = run.sim;
  const h = sim.stateHash();
  const tm = sim.telemetry();
  const perDomain: Record<string, string> = {};
  for (const [d, v] of h.perDomain.entries()) perDomain[d] = hex(v);
  return {
    seed: spec.seed,
    ...(spec.city ? { city: true, ...spec.generated } : { agents: spec.agents }),
    configId: hex(run.configId),
    until,
    now: sim.now,
    stateHash: hex(h.global),
    perDomain,
    telemetry: { events: tm.events, messages: tm.messages, microSteps: tm.microSteps, commandsApplied: tm.commandsApplied, minutes: tm.minutes, sameTimeOverflows: tm.sameTimeOverflows },
    ...(run.fault === undefined ? {} : { fault: { inject: run.fault.spec.text, domain: run.fault.domain ?? null, firedAt: run.fault.firedAt ?? null } }),
  };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Paces `sim` against the wall clock until it is within one backlog of `until`, then finishes exactly at `until`. */
async function paced(sim: Simulation, spec: RunSpec, speed: Speed, until: number): Promise<{ achievedSpeed: number; speedLimited: boolean }> {
  const host = new PacedHost(sim, { wall: SYSTEM_WALL_CLOCK, modules: specRun(spec).modules, speed });
  let achieved = 0;
  let limited = false;
  while (until - sim.now > host.pacer.maxBacklog) {
    await sleep(8);
    const r = host.tick();
    limited ||= r.limited;
    achieved = host.pacer.achievedSpeed();
  }
  sim.advanceTo(simTime(until));
  return { achievedSpeed: achieved, speedLimited: limited };
}

export async function cmdRun(args: string[], io: Io): Promise<number> {
  const { values: v, positionals } = parseArgs({ args, options: RUN_OPTIONS, allowPositionals: true, strict: true });
  if (positionals.length > 0) throw new UsageError(`unexpected argument '${positionals[0] ?? ''}'`);
  const spec = parseSpec(v, io.cwd);
  const until = parseDuration(v, 60);
  const detail = parseDetail(v.detail, 'domains');
  const detailEvery = intOption(v['detail-every'], 'detail-every', 1, 1, 1_000_000);
  const speed = v.speed === undefined ? undefined : (intOption(v.speed, 'speed', 5, 1, 600) as Speed);
  if (speed !== undefined && !SPEEDS.includes(speed)) throw new UsageError(`--speed must be one of ${SPEEDS.join(', ')}: ${v.speed ?? ''}`);
  const recorder = new TrailRecorder(detail, detailEvery);
  const run = buildRun(spec, v.record === undefined ? undefined : recorder.onMinute);
  const t0 = performance.now();
  const pace = speed === undefined ? undefined : await paced(run.sim, spec, speed, until);
  if (speed === undefined) run.sim.advanceTo(simTime(until));
  const wallMs = performance.now() - t0;
  let recordPath: string | undefined;
  if (v.record !== undefined) {
    recordPath = resolve(io.cwd, v.record);
    const header = recordHeader({ config: run.config, configId: run.configId, until, detail, detailEvery, reproduce: specArgs(spec) });
    writeFileSync(recordPath, recordText(header, recorder.checkpoints, run.sim.now));
  }
  io.out(`${JSON.stringify({ command: 'run', ...runSummary(spec, run, until), ...(recordPath === undefined ? {} : { record: recordPath }) }, null, 2)}\n`);
  const timing = pace === undefined ? `timing (wall clock, not simulation state): ${wallMs.toFixed(0)} ms` : `timing (wall clock, not simulation state): ${wallMs.toFixed(0)} ms at ${speed ?? 0}×, achieved ${pace.achievedSpeed.toFixed(1)}×${pace.speedLimited ? ', speed limited' : ''}`;
  io.err(`${timing}\n`);
  return 0;
}
