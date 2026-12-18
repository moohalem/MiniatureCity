/**
 * Machine fingerprint (PHASE_0_PLAN §7.2): commit SHA, Node and V8 versions, OS, CPU model, core
 * count, memory, power source and a `machineId` label. It never records paths, user or host names,
 * or environment variables: a reference result file is shared publicly.
 */
import { execFileSync } from 'node:child_process';
import { arch, cpus, platform, release, totalmem } from 'node:os';

export type PowerSource = 'ac' | 'battery' | 'unknown';

export interface MachineInfo {
  readonly machineId: string;
  readonly node: string;
  readonly v8: string;
  readonly platform: string;
  readonly osRelease: string;
  readonly arch: string;
  readonly cpuModel: string;
  readonly cores: number;
  readonly memoryGiB: number;
  readonly power: PowerSource;
}

export interface CommitInfo {
  /** Full SHA of HEAD, or `unknown` outside a git checkout. */
  readonly sha: string;
  /** Uncommitted changes to tracked or untracked files (ignored files excluded). */
  readonly dirty: boolean;
}

export const MACHINE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

type Exec = (cmd: string, args: readonly string[]) => string;

const run: Exec = (cmd, args) => execFileSync(cmd, args as string[], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 });

/** Power source from `pmset -g batt` (macOS); `unknown` elsewhere or when it cannot be read. */
export function powerSource(os: string = platform(), exec: Exec = run): PowerSource {
  if (os !== 'darwin') return 'unknown';
  try {
    const out = exec('pmset', ['-g', 'batt']);
    if (out.includes("'AC Power'")) return 'ac';
    if (out.includes("'Battery Power'")) return 'battery';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export function commitInfo(cwd: string, exec: (cmd: string, args: readonly string[], cwd: string) => string = (c, a, d) => execFileSync(c, a as string[], { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })): CommitInfo {
  try {
    const sha = exec('git', ['rev-parse', 'HEAD'], cwd).trim();
    const dirty = exec('git', ['status', '--porcelain'], cwd).trim() !== '';
    return { sha, dirty };
  } catch {
    return { sha: 'unknown', dirty: true };
  }
}

export function machineInfo(machineId: string): MachineInfo {
  if (!MACHINE_ID_PATTERN.test(machineId)) throw new RangeError(`machine id must match ${MACHINE_ID_PATTERN}: '${machineId}'`);
  const c = cpus();
  return {
    machineId,
    node: process.version,
    v8: process.versions.v8,
    platform: platform(),
    osRelease: release(),
    arch: arch(),
    cpuModel: (c[0]?.model ?? 'unknown').trim().replace(/\s+/g, ' '),
    cores: c.length,
    memoryGiB: Math.round((totalmem() / 2 ** 30) * 10) / 10,
    power: powerSource(),
  };
}

/** Machines whose timings can be compared: same CPU model, cores, OS, architecture and Node major. */
export function comparableKey(m: MachineInfo): string {
  return [m.cpuModel, m.cores, m.platform, m.arch, m.node.split('.')[0]].join(' | ');
}
