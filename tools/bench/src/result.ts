/**
 * Result files (PHASE_0_PLAN §7.2): `bench-results/<machineId>/<YYYY-MM-DD>-<short-sha>.json`.
 * A file holds the machine fingerprint, the commit, the method and per-bench results; nothing that
 * identifies a person or a path.
 */
import type { BenchResult, Method } from './harness.js';
import type { CommitInfo, MachineInfo } from './machine.js';
import type { GateResult } from './gates.js';

export const RESULT_KIND = 'cityscape.bench-result';
export const RESULT_FORMAT = 1;

export interface BenchFile {
  readonly kind: typeof RESULT_KIND;
  readonly format: typeof RESULT_FORMAT;
  readonly suite: string;
  /** ISO 8601 UTC time the run finished. */
  readonly createdAt: string;
  readonly commit: CommitInfo;
  readonly machine: MachineInfo;
  readonly method: Method & { readonly gcBeforeSample: boolean };
  readonly benches: Readonly<Record<string, BenchResult>>;
  /** G0 gates [T] evaluated on this machine; decisive only on the reference machine. */
  readonly gates: readonly GateResult[];
}

/** `YYYY-MM-DD-<sha7>.json` (`-dirty` when the tree had changes). */
export function resultFileName(f: Pick<BenchFile, 'createdAt' | 'commit'>): string {
  return `${f.createdAt.slice(0, 10)}-${f.commit.sha.slice(0, 7)}${f.commit.dirty ? '-dirty' : ''}.json`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parses and checks the parts of a result file that comparison relies on. Throws `RangeError`. */
export function parseBenchFile(text: string, label = 'result'): BenchFile {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    throw new RangeError(`${label}: not JSON (${e instanceof Error ? e.message : String(e)})`, { cause: e });
  }
  if (!isObj(v) || v['kind'] !== RESULT_KIND) throw new RangeError(`${label}: not a ${RESULT_KIND} file`);
  if (v['format'] !== RESULT_FORMAT) throw new RangeError(`${label}: format ${String(v['format'])} is not supported (expected ${RESULT_FORMAT})`);
  if (typeof v['suite'] !== 'string' || !isObj(v['machine']) || !isObj(v['commit']) || !isObj(v['benches'])) throw new RangeError(`${label}: missing suite, machine, commit or benches`);
  for (const [name, b] of Object.entries(v['benches'])) {
    if (!isObj(b) || !isObj(b['timings']) || !isObj(b['facts'])) throw new RangeError(`${label}: bench ${name} has no timings or facts`);
    for (const [k, s] of Object.entries(b['timings'])) {
      if (!isObj(s) || typeof s['median'] !== 'number' || !Number.isFinite(s['median'])) throw new RangeError(`${label}: ${name}.${k} has no median`);
    }
  }
  return v as unknown as BenchFile;
}
