/**
 * `cityscape verify --determinism` (ROADMAP A0-1, SIMULATION §7.4 (a)–(c), PHASE_0_PLAN §6.2):
 *
 * 1. same-process: two fresh runs of the same spec in this process → identical minute hashes;
 * 2. cross-process: N separate Node processes (`run --record`) → identical minute hashes, equal to
 *    run 1;
 * 3. save/load: a third run saves at `--save-at`, the snapshot is restored into freshly built
 *    modules and continues → identical minute hashes after the save point (and before it).
 *
 * On a mismatch the report names the first divergent game minute, the hashes, the domains that
 * differ and the commands that reproduce the two sides and diagnose them with determinism-diff.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { MINUTE, parseRunRecord, restoreSimulation, simConfigIdentity, simTime, type Checkpoint, type MinuteRecord, type Simulation } from '@cityscape/sim-host';
import { cliEntry, runNode, type ChildResult } from './children.js';
import { UsageError } from './errors.js';
import type { Io } from './io.js';
import { clock, compareTrails, hex, TrailRecorder, type TrailDivergence } from './record.js';
import { buildRun, DURATION_OPTIONS, intOption, parseDuration, parseSpec, SPEC_HELP, SPEC_OPTIONS, specArgs, specRun, withFault, type RunSpec } from './spec.js';

export const VERIFY_HELP = `cityscape verify --determinism [run options] [--hours <n> | --minutes <n>] [options]

Checks determinism (A0-1) on the toy domain or the city: same process, separate Node processes, save/load.
Exit code 0 when every check passes, 1 when one fails.

${SPEC_HELP}
  --hours <n> | --minutes <n>   game time per run (default 2 hours, the PR tier)
  --save-at <minute>      save/load check: save 12.345 s into this game minute (default: half way)
  --processes <n>         separate Node processes for the cross-process check (default 2, min 2)
  --timeout <seconds>     per child process (default 600)
  --json                  print the report as JSON`;

/** Where in the save minute the snapshot is taken. */
export const SAVE_OFFSET_MS = 12_345;

export const VERIFY_OPTIONS = {
  ...SPEC_OPTIONS,
  ...DURATION_OPTIONS,
  determinism: { type: 'boolean' },
  'save-at': { type: 'string' },
  processes: { type: 'string' },
  timeout: { type: 'string' },
  json: { type: 'boolean' },
} as const;

export interface CheckDivergence extends TrailDivergence {
  /** Which runs were compared, e.g. "run A (in-process)" vs "process 2". */
  readonly sides: readonly [string, string];
  readonly reproduce: readonly string[];
}

export interface CheckResult {
  readonly name: 'same-process' | 'cross-process' | 'save-load';
  readonly pass: boolean;
  readonly description: string;
  /** Minute checkpoints compared. */
  readonly compared: number;
  readonly divergence?: CheckDivergence;
  readonly error?: string;
  readonly details?: Record<string, unknown>;
}

export interface VerifyReport {
  readonly verify: 'determinism';
  readonly pass: boolean;
  readonly seed: number;
  /** Of the toy; the city has its own people. */
  readonly agents?: number;
  readonly generated?: RunSpec['generated'];
  readonly configId: string;
  readonly config: unknown;
  readonly durationMinutes: number;
  readonly saveAtMinute: number;
  /** Game ms of the save point. */
  readonly saveAt: number;
  readonly final: { readonly t: number; readonly stateHash: string };
  readonly checks: readonly CheckResult[];
}

/** Programmatic options; the `*Variant` fields exist so tests can inject a divergence on one side. */
export interface VerifyOptions {
  readonly spec: RunSpec;
  readonly until: number;
  readonly saveAt: number;
  readonly processes: number;
  readonly timeoutMs: number;
  readonly cwd: string;
  /** Spec for run B of the same-process check (default `spec`). */
  readonly sameProcessVariant?: RunSpec;
  /** Extra arguments for the last child process (default none). */
  readonly lastProcessExtraArgs?: readonly string[];
  /** Spec used to rebuild modules for the restore (default `spec`). */
  readonly restoreVariant?: RunSpec;
  /** Called with every child result (tests check that each exited). */
  readonly onChild?: (r: ChildResult) => void;
}

interface Trail {
  readonly sim: Simulation;
  readonly checkpoints: Checkpoint[];
  readonly firedAt: number | undefined;
}

function inProcess(spec: RunSpec, until: number): Trail {
  const rec = new TrailRecorder();
  const run = buildRun(spec, rec.onMinute);
  run.sim.advanceTo(simTime(until));
  return { sim: run.sim, checkpoints: rec.checkpoints, firedAt: run.fault?.firedAt };
}

const runArgs = (spec: RunSpec, until: number, record: string): string[] => ['run', ...specArgs(spec), '--minutes', String(until / MINUTE), '--record', record];

function divergence(d: TrailDivergence | undefined, sides: [string, string], reproduce: string[]): CheckDivergence | undefined {
  return d === undefined ? undefined : { ...d, sides, reproduce };
}

async function crossProcess(o: VerifyOptions, reference: readonly Checkpoint[]): Promise<CheckResult> {
  const description = `${o.processes} separate Node processes vs run A`;
  const entry = cliEntry();
  const dir = mkdtempSync(join(tmpdir(), 'cityscape-verify-'));
  let keep = false;
  try {
    const runs = Array.from({ length: o.processes }, (_, i) => {
      const record = join(dir, `process-${i + 1}.ndjson`);
      const extra = i === o.processes - 1 ? (o.lastProcessExtraArgs ?? []) : [];
      const args = [...runArgs(o.spec, o.until, record), ...extra];
      return { record, args, result: runNode(entry, args, { cwd: o.cwd, timeoutMs: o.timeoutMs }) };
    });
    const results = await Promise.all(runs.map((r) => r.result));
    for (const r of results) o.onChild?.(r);
    const pids = results.map((r) => r.pid ?? -1);
    for (const [i, r] of results.entries()) {
      if (r.code !== 0) {
        keep = true;
        const why = r.timedOut ? `timed out after ${o.timeoutMs} ms` : `exited with ${r.code ?? r.signal ?? 'error'}`;
        return { name: 'cross-process', pass: false, description, compared: 0, error: `process ${i + 1} ${why}: ${r.stderr.trim().slice(0, 500)}`, details: { pids, directory: dir } };
      }
    }
    let compared = 0;
    for (const [i, run] of runs.entries()) {
      const parsed = parseRunRecord(readFileSync(run.record, 'utf8'));
      if (!parsed.ok) {
        keep = true;
        return { name: 'cross-process', pass: false, description, compared, error: `process ${i + 1} wrote a bad record (line ${parsed.error.line}): ${parsed.error.message}`, details: { pids, directory: dir } };
      }
      const d = compareTrails(reference, parsed.value.checkpoints);
      compared += parsed.value.checkpoints.length;
      if (d !== undefined) {
        keep = true;
        const reproduce = [
          `cityscape ${runArgs(o.spec, o.until, 'a.ndjson').join(' ')} --detail columns`,
          `cityscape ${run.args.join(' ').replace(run.record, 'b.ndjson')} --detail columns`,
          'determinism-diff a.ndjson b.ndjson --bisect',
        ];
        return { name: 'cross-process', pass: false, description, compared, divergence: divergence(d, ['run A (in-process)', `process ${i + 1}`], reproduce) as CheckDivergence, details: { pids, directory: dir, records: runs.map((r) => r.record) } };
      }
    }
    return { name: 'cross-process', pass: true, description, compared, details: { pids } };
  } finally {
    if (!keep) rmSync(dir, { recursive: true, force: true });
  }
}

async function saveLoad(o: VerifyOptions, reference: readonly Checkpoint[]): Promise<CheckResult> {
  const description = `save at ${clock(o.saveAt)}, restore into fresh modules, continue to ${clock(o.until)}`;
  const before = new TrailRecorder();
  const run = buildRun(o.spec, before.onMinute);
  run.sim.advanceTo(simTime(o.saveAt));
  const bytes = await run.sim.save({ includeLog: true });
  const variant = o.restoreVariant ?? o.spec;
  const { config, modules: fresh, simulation } = specRun(variant);
  const { modules } = withFault(fresh(), variant, run.fault?.firedAt);
  const restoredRec = new TrailRecorder();
  const holder: { sim?: Simulation } = {};
  const restored = await restoreSimulation(bytes, config, modules, { ...simulation, onMinute: (r: MinuteRecord) => restoredRec.onMinute(r, holder.sim as Simulation) });
  if (!restored.ok) return { name: 'save-load', pass: false, description, compared: 0, error: `restore failed: ${restored.error.code}: ${restored.error.message}` };
  holder.sim = restored.value;
  if (restored.value.stateHash().global !== run.sim.stateHash().global) {
    return { name: 'save-load', pass: false, description, compared: 0, error: 'the restored state hash differs from the saved one' };
  }
  restored.value.advanceTo(simTime(o.until));
  const after = [...before.checkpoints, ...restoredRec.checkpoints];
  const d = compareTrails(reference, after);
  const reproduce = [`cityscape verify --determinism ${specArgs(o.spec).join(' ')} --minutes ${o.until / MINUTE} --save-at ${Math.floor(o.saveAt / MINUTE)}`];
  return {
    name: 'save-load',
    pass: d === undefined,
    description,
    compared: after.length,
    ...(d === undefined ? {} : { divergence: divergence(d, ['run A (uninterrupted)', 'saved and restored run'], reproduce) as CheckDivergence }),
    details: { snapshotBytes: bytes.length, minutesAfterLoad: restoredRec.checkpoints.length },
  };
}

/** Runs the three checks. Never throws for a failed check; throws for usage errors and crashes. */
export async function verifyDeterminism(o: VerifyOptions): Promise<VerifyReport> {
  const a = inProcess(o.spec, o.until);
  const b = inProcess(o.sameProcessVariant ?? o.spec, o.until);
  const dSame = compareTrails(a.checkpoints, b.checkpoints);
  const same: CheckResult = {
    name: 'same-process',
    pass: dSame === undefined,
    description: 'two fresh runs in this process',
    compared: a.checkpoints.length,
    ...(dSame === undefined ? {} : { divergence: divergence(dSame, ['run A', 'run B'], [`cityscape run ${specArgs(o.spec).join(' ')} --minutes ${o.until / MINUTE} --record a.ndjson --detail columns`]) as CheckDivergence }),
  };
  const cross = await crossProcess(o, a.checkpoints);
  const sl = await saveLoad(o, a.checkpoints);
  const checks = [same, cross, sl];
  const { config } = a.sim;
  const h = a.sim.stateHash();
  return {
    verify: 'determinism',
    pass: checks.every((c) => c.pass),
    seed: o.spec.seed,
    ...(o.spec.city ? {} : { agents: o.spec.agents }),
    ...(o.spec.generated === undefined ? {} : { generated: o.spec.generated }),
    configId: hex(simConfigIdentity(config)),
    config,
    durationMinutes: o.until / MINUTE,
    saveAtMinute: Math.floor(o.saveAt / MINUTE),
    saveAt: o.saveAt,
    final: { t: a.sim.now, stateHash: hex(h.global) },
    checks,
  };
}

export function formatReport(r: VerifyReport): string {
  const city = r.generated === undefined ? 'the city' : `${r.generated.character} ${r.generated.size}`;
  const lines = [
    `determinism verification: ${r.pass ? 'PASS' : 'FAIL'}`,
    `  seed ${r.seed}, ${r.agents === undefined ? city : `${r.agents} toy agents`}, config ${r.configId}, ${r.durationMinutes} game minutes, save in minute ${r.saveAtMinute}`,
    `  final state (run A) at ${clock(r.final.t)}: ${r.final.stateHash}`,
  ];
  for (const c of r.checks) {
    lines.push(`  [${c.pass ? 'pass' : 'FAIL'}] ${c.name}: ${c.description} (${c.compared} minute hashes compared)`);
    if (c.error !== undefined) lines.push(`         ${c.error}`);
    const d = c.divergence;
    if (d !== undefined) {
      const fmt = (h: number | undefined): string => (h === undefined ? '(missing)' : hex(h));
      lines.push(`         first divergence at ${clock(d.t)} (t=${d.t}): ${d.sides[0]} ${fmt(d.expected)} vs ${d.sides[1]} ${fmt(d.actual)}`);
      lines.push(`         last equal minute: ${d.lastEqual < 0 ? 'none' : `${clock(d.lastEqual)} (t=${d.lastEqual})`}; differing domains: ${d.domains.length === 0 ? '(none: host state or a missing minute)' : d.domains.join(', ')}`);
      lines.push('         reproduce:');
      for (const cmd of d.reproduce) lines.push(`           ${cmd}`);
    }
    const dir = c.details?.['directory'];
    if (!c.pass && typeof dir === 'string') lines.push(`         child records kept in ${dir}`);
  }
  return `${lines.join('\n')}\n`;
}

export async function cmdVerify(args: string[], io: Io): Promise<number> {
  const { values: v, positionals } = parseArgs({ args, options: VERIFY_OPTIONS, allowPositionals: true, strict: true });
  if (positionals.length > 0) throw new UsageError(`unexpected argument '${positionals[0] ?? ''}'`);
  if (v.determinism !== true) throw new UsageError('verify needs --determinism (the only verification in Phase 0)');
  const spec = parseSpec(v, io.cwd);
  const until = parseDuration(v, 120);
  const minutes = until / MINUTE;
  if (minutes < 2) throw new UsageError('verify needs at least 2 game minutes');
  const saveAtMinute = intOption(v['save-at'], 'save-at', Math.floor(minutes / 2), 1, minutes - 1);
  const t0 = performance.now();
  const report = await verifyDeterminism({
    spec,
    until,
    // Mid-minute, between two arbitrary instants: the restored run must produce the next minute hash.
    saveAt: saveAtMinute * MINUTE + SAVE_OFFSET_MS,
    processes: intOption(v.processes, 'processes', 2, 2, 16),
    timeoutMs: intOption(v.timeout, 'timeout', 600, 1, 86_400) * 1000,
    cwd: io.cwd,
  });
  io.out(v.json === true ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report));
  io.err(`timing (wall clock, not simulation state): ${(performance.now() - t0).toFixed(0)} ms\n`);
  return report.pass ? 0 : 1;
}
