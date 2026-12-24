/**
 * `cityscape probe`: reruns a spec and prints hash detail at chosen game times as a run record
 * (NDJSON). This is the contract `tools/determinism-diff` uses to bisect within a minute: any CLI
 * that accepts a record's `reproduce` arguments plus `--at` can be probed the same way.
 */
import { parseArgs } from 'node:util';
import { detailCheckpoint, simTime, type Checkpoint } from '@cityscape/sim-host';
import { UsageError } from './errors.js';
import type { Io } from './io.js';
import { recordHeader, recordText } from './record.js';
import { parseDetail } from './cmd-run.js';
import { buildRun, parseSpec, SPEC_HELP, SPEC_OPTIONS, specArgs } from './spec.js';

export const PROBE_HELP = `cityscape probe [run options] --at <t1,t2,…> [--detail <level>]

Reruns the toy or the city and prints its hashes at the given game times (ms, increasing) as an
NDJSON run record. A checkpoint at t is the state after the whole instant t (as advanceTo(t)).

${SPEC_HELP}
  --at <list>             comma-separated game times in ms, strictly increasing
  --detail <level>        domains | stores | columns (default columns)`;

export const PROBE_OPTIONS = { ...SPEC_OPTIONS, at: { type: 'string' }, detail: { type: 'string' } } as const;

export function parseTimes(raw: string | undefined): number[] {
  if (raw === undefined || raw === '') throw new UsageError('probe needs --at <t1,t2,…>');
  const times = raw.split(',').map((s) => {
    if (!/^\d+$/.test(s)) throw new UsageError(`--at times must be whole game ms: '${s}'`);
    const n = Number(s);
    if (!Number.isSafeInteger(n)) throw new UsageError(`--at time out of range: ${s}`);
    return n;
  });
  for (let i = 1; i < times.length; i++) if ((times[i] ?? 0) <= (times[i - 1] ?? 0)) throw new UsageError('--at times must be strictly increasing');
  return times;
}

export function cmdProbe(args: string[], io: Io): number {
  const { values: v, positionals } = parseArgs({ args, options: PROBE_OPTIONS, allowPositionals: true, strict: true });
  if (positionals.length > 0) throw new UsageError(`unexpected argument '${positionals[0] ?? ''}'`);
  const spec = parseSpec(v, io.cwd);
  const times = parseTimes(v.at);
  const detail = parseDetail(v.detail, 'columns');
  const run = buildRun(spec);
  const checkpoints: Checkpoint[] = [];
  for (const t of times) {
    run.sim.advanceTo(simTime(t));
    checkpoints.push(detailCheckpoint(run.sim.hashDetail(), detail));
  }
  const until = times[times.length - 1] ?? 0;
  const header = recordHeader({ config: run.config, configId: run.configId, until, detail, detailEvery: 1, reproduce: specArgs(spec) });
  io.out(recordText(header, checkpoints, run.sim.now));
  return 0;
}
