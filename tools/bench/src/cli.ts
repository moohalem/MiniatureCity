/**
 * `cityscape-bench` (PHASE_0_PLAN T9.1, T9.2, §7.2, §7.3).
 *
 *   run        run a suite, write a result file, print a summary
 *   compare    compare a result with a baseline (relative gate, default +10%)
 *   against    compare with another checkout, both run here in turns (the nightly gate)
 *   reference  the owner's M1 Pro reference run (`pnpm bench:reference`)
 *   stability  run a suite in n separate processes and check medians agree within ±5%
 *   list       list suites and benches
 *
 * Exit codes: 0 ok; 1 regression, unstable, nondeterministic bench or refused preflight;
 * 2 usage; 3 not comparable (no baseline for this machine).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { bestOf, compareResults, DEFAULT_THRESHOLD, formatComparison, type Comparison, type MetricDelta } from './compare.js';
import { evaluateGates, REFERENCE_MACHINE_ID } from './gates.js';
import { gcExposed, runBench, type BenchResult, type Method } from './harness.js';
import { commitInfo, comparableKey, machineInfo, type CommitInfo, type MachineInfo } from './machine.js';
import { parseBenchFile, RESULT_FORMAT, RESULT_KIND, resultFileName, type BenchFile } from './result.js';
import { LARGE } from './suites/city.js';
import { suite, SUITE_NAMES, type SuiteName } from './suites/g0.js';

export class UsageError extends Error {}

export interface Io {
  out(s: string): void;
  err(s: string): void;
  readonly cwd: string;
  /** Overridable for tests. */
  readonly machine?: (id: string) => MachineInfo;
  readonly commit?: (root: string) => CommitInfo;
  readonly now?: () => Date;
  readonly gcExposed?: () => boolean;
}

export const HELP = `cityscape-bench <command> [options]

Commands:
  run --suite g0|smoke [--machine-id <id>] [--iterations <n>] [--warmup <n>] [--only <a,b>]
      [--out <file> | --out-dir <dir>]
                    run a suite; write bench-results/<machine-id>/<date>-<sha>.json by default
                    (machine id default: local, which git ignores)
  compare <result> (<baseline> | --baseline-dir <dir>) [--threshold 0.10]
                    relative gate: exit 1 if any metric is more than the threshold worse;
                    exit 3 if no baseline was recorded on a comparable machine
  against <checkout> [--suite g0|smoke] [--rounds 3] [--threshold 0.10] [--only <a,b>]
                    relative gate without a stored time: runs the built bench of that checkout and this one
                    in turns, and compares the best value of each metric. A bench that is too slow has to be too
                    slow twice more; exit codes as for compare
  reference [--check-only]
                    the M1 Pro reference run (PHASE_0_PLAN §7.3): refuses unless macOS arm64,
                    on mains power, a clean git tree and node --expose-gc; writes exactly one file
                    bench-results/reference-m1pro/<date>-<sha>.json and prints PASS/FAIL per gate
  stability [--suite g0|smoke] [--runs 5] [--tolerance 0.05] [--only <a,b>]
                    T9.1: run the suite in separate processes; every median within ±tolerance
  list              list suites and benches

Run with node --expose-gc (the package scripts do) so a full GC precedes every sample.`;

function repoRoot(start: string): string {
  let d = resolve(start);
  for (;;) {
    if (existsSync(join(d, 'pnpm-workspace.yaml'))) return d;
    const up = dirname(d);
    if (up === d) throw new UsageError('not inside the cityscape repository (no pnpm-workspace.yaml above the working directory)');
    d = up;
  }
}

function intOpt(raw: string | undefined, name: string, dflt: number, min: number, max: number): number {
  if (raw === undefined) return dflt;
  if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) throw new UsageError(`--${name} must be an integer in ${min}..${max}: '${raw}'`);
  return Number(raw);
}

function numOpt(raw: string | undefined, name: string, dflt: number): number {
  if (raw === undefined) return dflt;
  const n = Number(raw);
  if (!/^\d*\.?\d+$/.test(raw) || !(n > 0 && n < 10)) throw new UsageError(`--${name} must be a number in (0, 10): '${raw}'`);
  return n;
}

function suiteOpt(raw: string | undefined, dflt: SuiteName): SuiteName {
  const s = raw ?? dflt;
  if (!(SUITE_NAMES as readonly string[]).includes(s)) throw new UsageError(`--suite must be one of ${SUITE_NAMES.join(', ')}: '${s}'`);
  return s as SuiteName;
}

function onlyOpt(raw: string | undefined, s: SuiteName): string[] | undefined {
  if (raw === undefined) return undefined;
  const names = suite(s).map((b) => b.name);
  const list = raw.split(',').filter((x) => x !== '');
  for (const n of list) if (!names.includes(n)) throw new UsageError(`unknown bench '${n}' (have ${names.join(', ')})`);
  return list;
}

const defaultMethod = (s: SuiteName): Method => (s === 'g0' ? { warmup: 3, iterations: 10 } : { warmup: 1, iterations: 3 });

/** Runs `run` in a new process, and gives its result, or its exit code if it fails. */
function runApart(io: Io, dir: string, s: SuiteName, node: string[], extra: string[], root = repoRoot(io.cwd)): BenchFile | number | null {
  const main = join(root, 'tools/bench/dist/src/main.js');
  if (!existsSync(main)) throw new UsageError(`${main} is missing: run pnpm build first`);
  const out = join(dir, 'result.json');
  const r = spawnSync(process.execPath, [...node, main, 'run', '--suite', s, '--machine-id', 'apart', '--out', out, ...extra], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  return r.status === 0 ? parseBenchFile(readFileSync(out, 'utf8'), out) : r.status;
}

/** Calls `fn` with a directory for the results of other processes. */
function withTemporary<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'cityscape-bench-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Runs a suite and builds the result file (not written). A bench with `fresh` gets a process of its own, unless this is that one (`apart`). */
export async function runSuite(io: Io, s: SuiteName, machineId: string, method: Method, only?: readonly string[], apart = false): Promise<BenchFile> {
  const root = repoRoot(io.cwd);
  const machine = (io.machine ?? machineInfo)(machineId);
  const commit = (io.commit ?? commitInfo)(root);
  const benches: Record<string, BenchResult> = {};
  for (const b of suite(s)) {
    if (only !== undefined && !only.includes(b.name)) continue;
    if (b.fresh === true && !apart) {
      const r = withTemporary((dir) => runApart(io, dir, s, [], ['--apart', '--only', b.name, '--iterations', String(method.iterations), '--warmup', String(method.warmup)]));
      const result = typeof r === 'object' ? r?.benches[b.name] : undefined;
      if (result === undefined) throw new Error(`bench ${b.name} failed in its own process`);
      benches[b.name] = result;
      continue;
    }
    benches[b.name] = await runBench(b, method, (name, phase, i, n) => io.err(`\r${name}: ${phase} ${i}/${n}        `));
    io.err(`\r${b.name}: done${' '.repeat(24)}\n`);
  }
  const decisive = machineId === REFERENCE_MACHINE_ID && s === 'g0' && only === undefined;
  return {
    kind: RESULT_KIND,
    format: RESULT_FORMAT,
    suite: s,
    createdAt: (io.now ?? (() => new Date()))().toISOString(),
    commit,
    machine,
    method: { ...method, gcBeforeSample: (io.gcExposed ?? gcExposed)() },
    benches,
    // Gates apply to the full sizes only; the smoke suite runs smaller inputs.
    gates: s === 'g0' ? evaluateGates(benches, decisive) : [],
  };
}

const fmt = (x: number): string => (Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 1 ? x.toFixed(2) : x.toPrecision(3));

/** One-screen summary: medians, p95, derived metrics and gates. */
export function summary(f: BenchFile): string {
  const lines = [`suite ${f.suite} · ${f.machine.machineId} · ${f.machine.cpuModel} (${f.machine.cores} cores) · node ${f.machine.node} · commit ${f.commit.sha.slice(0, 7)}${f.commit.dirty ? ' (dirty)' : ''}`];
  lines.push(`method: ${f.method.warmup} warm-up + ${f.method.iterations} samples, GC before each sample: ${f.method.gcBeforeSample ? 'yes' : 'NO (run with node --expose-gc)'}`);
  for (const [name, b] of Object.entries(f.benches)) {
    const t = Object.entries(b.timings).map(([k, s]) => `${k} ${fmt(s.median)} ms (p95 ${fmt(s.p95)}, cv ${(s.cv * 100).toFixed(1)}%)`);
    const dv = Object.entries(b.derived).map(([k, x]) => `${k} ${fmt(x.value)} ${x.unit}`);
    lines.push(`  ${name.padEnd(25)} ${[...t, ...dv].join(' · ')} · GC ${b.gc.countMedian}`);
  }
  if (f.gates.length === 0) lines.push('gates: not evaluated (smoke sizes)');
  else lines.push('gates [T]' + (f.gates.some((g) => g.decisive) ? ' (decisive: reference machine)' : ' (informational: not the reference machine)') + ':');
  for (const g of f.gates) lines.push(`  ${g.pass === null ? 'n/a ' : g.pass ? 'PASS' : 'FAIL'} ${g.id.padEnd(11)} ${g.bench} ${g.metric} = ${g.value === null ? '—' : fmt(g.value)} ${g.unit} (limit ${g.limit} ${g.unit}${g.id.startsWith('M15') ? ', for comparison only' : ''})`);
  return `${lines.join('\n')}\n`;
}

function write(file: string, f: BenchFile): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(f, null, 2)}\n`);
}

async function cmdRun(args: string[], io: Io): Promise<number> {
  const { values: v, positionals } = parseArgs({ args, options: { suite: { type: 'string' }, 'machine-id': { type: 'string' }, iterations: { type: 'string' }, warmup: { type: 'string' }, only: { type: 'string' }, out: { type: 'string' }, 'out-dir': { type: 'string' }, apart: { type: 'boolean' } }, allowPositionals: true, strict: true });
  if (positionals.length > 0) throw new UsageError(`unexpected argument '${positionals[0] ?? ''}'`);
  if (v.out !== undefined && v['out-dir'] !== undefined) throw new UsageError('give --out or --out-dir, not both');
  const s = suiteOpt(v.suite, 'g0');
  const d = defaultMethod(s);
  const method = { warmup: intOpt(v.warmup, 'warmup', d.warmup, 0, 100), iterations: intOpt(v.iterations, 'iterations', d.iterations, 1, 1000) };
  const machineId = v['machine-id'] ?? 'local';
  if (machineId === REFERENCE_MACHINE_ID) throw new UsageError(`use 'cityscape-bench reference' for the ${REFERENCE_MACHINE_ID} run`);
  const f = await runSuite(io, s, machineId, method, onlyOpt(v.only, s), v.apart);
  const root = repoRoot(io.cwd);
  const file = v.out !== undefined ? resolve(io.cwd, v.out) : join(v['out-dir'] !== undefined ? resolve(io.cwd, v['out-dir']) : join(root, 'bench-results'), machineId, resultFileName(f));
  write(file, f);
  io.out(summary(f));
  io.out(`result: ${file}\n`);
  return 0;
}

/** Newest file in `dir` (by name: date first) whose machine is comparable with `m`. */
export function findBaseline(dir: string, current: BenchFile): string | undefined {
  if (!existsSync(dir)) return undefined;
  const key = comparableKey(current.machine);
  const files = readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort()
    .reverse();
  for (const n of files) {
    try {
      const b = parseBenchFile(readFileSync(join(dir, n), 'utf8'), n);
      if (b.suite === current.suite && comparableKey(b.machine) === key) return join(dir, n);
    } catch {
      // not a result file: skip
    }
  }
  return undefined;
}

const exitCode = (c: Comparison): number => (c.verdict === 'pass' ? 0 : c.verdict === 'regression' ? 1 : 3);

function cmdCompare(args: string[], io: Io): number {
  const { values: v, positionals } = parseArgs({ args, options: { threshold: { type: 'string' }, 'baseline-dir': { type: 'string' }, json: { type: 'boolean' } }, allowPositionals: true, strict: true });
  const threshold = numOpt(v.threshold, 'threshold', DEFAULT_THRESHOLD);
  const [curPath, basePath, extra] = positionals;
  if (curPath === undefined || extra !== undefined || (basePath === undefined) === (v['baseline-dir'] === undefined)) throw new UsageError('compare <result> (<baseline> | --baseline-dir <dir>)');
  const current = parseBenchFile(readFileSync(resolve(io.cwd, curPath), 'utf8'), curPath);
  let baseFile = basePath === undefined ? undefined : resolve(io.cwd, basePath);
  if (baseFile === undefined) {
    const dir = resolve(io.cwd, v['baseline-dir'] ?? '');
    baseFile = findBaseline(dir, current);
    if (baseFile === undefined) {
      io.out(`bench compare: NOT-COMPARABLE\n  note: no ${current.suite} baseline in ${dir} recorded on a comparable machine (${comparableKey(current.machine)}); record one by committing a result from this machine type\n`);
      return 3;
    }
  }
  const c = compareResults(current, parseBenchFile(readFileSync(baseFile, 'utf8'), baseFile), threshold);
  io.out(v.json === true ? `${JSON.stringify({ baseline: baseFile, ...c }, null, 2)}\n` : `baseline: ${baseFile}\n${formatComparison(c)}`);
  return exitCode(c);
}

/** How often a slower bench has to be slower again. */
const AGAIN = 2;

/** The metrics of `slower` that are too slow in `next` as well. */
export const confirmed = (slower: readonly MetricDelta[], next: Comparison): MetricDelta[] => slower.filter((x) => next.deltas.some((y) => y.regression && y.bench === x.bench && y.metric === x.metric));

/** The gate against another checkout, for machines that differ from night to night: both run on this one. */
function cmdAgainst(args: string[], io: Io): number {
  const { values: v, positionals } = parseArgs({ args, options: { suite: { type: 'string' }, rounds: { type: 'string' }, threshold: { type: 'string' }, only: { type: 'string' } }, allowPositionals: true, strict: true });
  const [other, extra] = positionals;
  if (other === undefined || extra !== undefined) throw new UsageError('against <checkout>');
  const s = suiteOpt(v.suite, 'g0');
  const rounds = intOpt(v.rounds, 'rounds', 3, 1, 20);
  const threshold = numOpt(v.threshold, 'threshold', DEFAULT_THRESHOLD);
  // The city with 50,000 people takes longer than all others together, and is for information only.
  const mine = onlyOpt(v.only, s) ?? suite(s).map((b) => b.name).filter((name) => name !== LARGE);
  const [here, there] = [repoRoot(io.cwd), repoRoot(resolve(io.cwd, other))];
  const list = spawnSync(process.execPath, [join(there, 'tools/bench/dist/src/main.js'), 'list'], { encoding: 'utf8' });
  if (list.status !== 0) throw new UsageError(`the bench of ${there} does not run: build it first`);
  const known = new Set(list.stdout.split('\n').map((line) => line.trim().split(' ')[0]));
  const theirs = mine.filter((name) => known.has(name));
  if (theirs.length === 0) throw new UsageError('the other checkout has none of these benches');
  /** The best of all rounds with these benches, compared. The two checkouts take turns in being first. */
  const measure = (dir: string, names: readonly string[]): { c: Comparison; baseline: BenchFile; current: BenchFile } => {
    const runs = new Map<string, BenchFile[]>([[there, []], [here, []]]);
    for (let i = 0; i < rounds; i++)
      for (const root of i % 2 === 0 ? [there, here] : [here, there]) {
        io.err(`against: round ${i + 1}/${rounds}, ${root === here ? 'this checkout' : 'the baseline'}\n`);
        const r = runApart(io, dir, s, ['--expose-gc'], ['--only', names.filter((n) => root === here || known.has(n)).join(',')], root);
        if (r === null || typeof r === 'number') throw new Error(`the bench of ${root} failed (exit ${String(r)})`);
        runs.get(root)!.push(r);
      }
    const [baseline, current] = [bestOf(runs.get(there)!), bestOf(runs.get(here)!)];
    return { c: compareResults(current, baseline, threshold, true), baseline, current };
  };
  return withTemporary((dir) => {
    const { c, baseline, current } = measure(dir, mine);
    io.out(`baseline: ${baseline.commit.sha.slice(0, 7)}, current: ${current.commit.sha.slice(0, 7)}, best of ${rounds} on ${comparableKey(current.machine)}\n${formatComparison(c)}`);
    // Of a hundred metrics, a few are slower by chance. A slowdown is slower each time.
    let slower = c.deltas.filter((x) => x.regression);
    for (let again = 1; again <= AGAIN && slower.length > 0; again++) {
      const next = measure(dir, [...new Set(slower.map((x) => x.bench))]).c;
      io.out(`the slower benches once more (${again} of ${AGAIN}):\n${formatComparison(next)}`);
      slower = confirmed(slower, next);
    }
    if (slower.length === 0) return c.missing.length > 0 || c.deltas.length === 0 ? 3 : 0;
    io.out(`SLOWER EACH TIME: ${slower.map((x) => `${x.bench} ${x.metric}`).join(', ')}\n`);
    return 1;
  });
}

/** Preflight of the reference run (§7.3). Returns the reasons to refuse (empty: go). */
export function referencePreflight(m: MachineInfo, c: CommitInfo, gc: boolean): string[] {
  const why: string[] = [];
  if (m.platform !== 'darwin' || m.arch !== 'arm64') why.push(`the reference run is for the Apple M1 Pro (macOS arm64); this is ${m.platform} ${m.arch}`);
  if (m.power !== 'ac') why.push(m.power === 'battery' ? 'running on battery: connect mains power' : 'could not confirm mains power (pmset -g batt)');
  if (c.sha === 'unknown') why.push('not a git checkout');
  else if (c.dirty) why.push('the working tree has uncommitted changes: use a fresh clone at the commit to measure');
  if (!gc) why.push('node was started without --expose-gc (use pnpm bench:reference)');
  return why;
}

async function cmdReference(args: string[], io: Io): Promise<number> {
  const { values: v, positionals } = parseArgs({ args, options: { 'check-only': { type: 'boolean' } }, allowPositionals: true, strict: true });
  if (positionals.length > 0) throw new UsageError(`unexpected argument '${positionals[0] ?? ''}'`);
  const root = repoRoot(io.cwd);
  const m = (io.machine ?? machineInfo)(REFERENCE_MACHINE_ID);
  const c = (io.commit ?? commitInfo)(root);
  const why = referencePreflight(m, c, (io.gcExposed ?? gcExposed)());
  io.out(`reference preflight: ${m.cpuModel}, ${m.cores} cores, ${m.memoryGiB} GiB, ${m.platform} ${m.osRelease} ${m.arch}, node ${m.node}, power ${m.power}, commit ${c.sha.slice(0, 7)}${c.dirty ? ' (dirty)' : ''}\n`);
  if (why.length > 0) {
    io.out(`refused:\n${why.map((w) => `  - ${w}`).join('\n')}\n`);
    return 1;
  }
  if (v['check-only'] === true) {
    io.out('preflight ok\n');
    return 0;
  }
  const f = await runSuite(io, 'g0', REFERENCE_MACHINE_ID, defaultMethod('g0'));
  const file = join(root, 'bench-results', REFERENCE_MACHINE_ID, resultFileName(f));
  write(file, f);
  io.out(summary(f));
  io.out(`\nWrote ${file}\nHand back that one file: attach it to the pull request that asks for it.\n`);
  return 0;
}

function cmdStability(args: string[], io: Io): number {
  const { values: v, positionals } = parseArgs({ args, options: { suite: { type: 'string' }, runs: { type: 'string' }, tolerance: { type: 'string' }, only: { type: 'string' }, iterations: { type: 'string' }, warmup: { type: 'string' } }, allowPositionals: true, strict: true });
  if (positionals.length > 0) throw new UsageError(`unexpected argument '${positionals[0] ?? ''}'`);
  const s = suiteOpt(v.suite, 'g0');
  const runs = intOpt(v.runs, 'runs', 5, 2, 50);
  const tolerance = numOpt(v.tolerance, 'tolerance', 0.05);
  onlyOpt(v.only, s);
  const files: BenchFile[] = [];
  const failed = withTemporary((dir) => {
    for (let i = 0; i < runs; i++) {
      io.err(`stability: run ${i + 1}/${runs}\n`);
      const extra = [...(v.only === undefined ? [] : ['--only', v.only]), ...(v.iterations === undefined ? [] : ['--iterations', v.iterations]), ...(v.warmup === undefined ? [] : ['--warmup', v.warmup])];
      const r = runApart(io, dir, s, ['--expose-gc'], extra);
      if (r === null || typeof r === 'number') {
        io.out(`stability: run ${i + 1} failed (exit ${String(r)})\n`);
        return true;
      }
      files.push(r);
    }
    return false;
  });
  if (failed) return 1;
  const r = stabilityReport(files, tolerance);
  io.out(r.text);
  return r.stable ? 0 : 1;
}

/** Spread of every median (and derived metric) across runs: max |x / mean − 1|. */
export function stabilityReport(files: readonly BenchFile[], tolerance: number): { stable: boolean; text: string } {
  const series = new Map<string, number[]>();
  for (const f of files) {
    for (const [name, b] of Object.entries(f.benches)) {
      for (const [k, s] of Object.entries(b.timings)) series.set(`${name} timings.${k}.median`, [...(series.get(`${name} timings.${k}.median`) ?? []), s.median]);
      for (const [k, d] of Object.entries(b.derived)) series.set(`${name} derived.${k}`, [...(series.get(`${name} derived.${k}`) ?? []), d.value]);
    }
  }
  const lines = [`stability over ${files.length} runs (tolerance ±${(tolerance * 100).toFixed(0)}%):`];
  let stable = true;
  for (const [k, xs] of series) {
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const spread = mean > 0 ? Math.max(...xs.map((x) => Math.abs(x / mean - 1))) : 0;
    const ok = spread <= tolerance && xs.length === files.length;
    stable &&= ok;
    lines.push(`  ${ok ? 'ok      ' : 'UNSTABLE'} ${k.padEnd(52)} ±${(spread * 100).toFixed(1)}%  [${xs.map(fmt).join(', ')}]`);
  }
  lines.push(stable ? 'STABLE' : 'UNSTABLE');
  return { stable, text: `${lines.join('\n')}\n` };
}

function cmdList(io: Io): number {
  for (const s of SUITE_NAMES) {
    io.out(`${s}:\n`);
    for (const b of suite(s)) io.out(`  ${b.name.padEnd(25)} ${b.description}\n`);
  }
  return 0;
}

export async function main(argv: readonly string[], io: Io): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case 'run':
        return await cmdRun(rest, io);
      case 'compare':
        return cmdCompare(rest, io);
      case 'against':
        return cmdAgainst(rest, io);
      case 'reference':
        return await cmdReference(rest, io);
      case 'stability':
        return cmdStability(rest, io);
      case 'list':
        return cmdList(io);
      case undefined:
      case 'help':
      case '--help':
        io.out(`${HELP}\n`);
        return cmd === undefined ? 2 : 0;
      default:
        throw new UsageError(`unknown command '${cmd}'`);
    }
  } catch (e) {
    if (e instanceof UsageError || (e instanceof TypeError && 'code' in e && String(e.code).startsWith('ERR_PARSE_ARGS'))) {
      io.err(`cityscape-bench: ${e.message}\n\n${HELP}\n`);
      return 2;
    }
    if (e instanceof RangeError) {
      io.err(`cityscape-bench: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
}
