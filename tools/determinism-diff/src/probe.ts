/**
 * Probers that re-run one side of a comparison in a child process. The probe contract: a command
 * that, given a run record's `reproduce` arguments plus `--at <t1,t2,…>`, prints a run record with
 * one checkpoint per requested time (`cityscape probe` implements it). Children are killed on
 * timeout and when this process exits.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { parseRunRecord, type Checkpoint } from '@cityscape/sim-host';
import type { Prober } from './bisect.js';

const live = new Set<ChildProcess>();
let hooked = false;

/** Pids of probe processes still running. */
export const liveProbes = (): number[] => [...live].map((c) => c.pid ?? -1);

export class ProbeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProbeError';
  }
}

function run(cmd: readonly string[], timeoutMs: number): Promise<string> {
  if (!hooked) {
    process.once('exit', () => {
      for (const c of live) c.kill('SIGKILL');
    });
    hooked = true;
  }
  const [file, ...args] = cmd;
  if (file === undefined) return Promise.reject(new ProbeError('empty probe command'));
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    live.add(child);
    let out = '';
    let errText = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (errText += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    let settled = false;
    const finish = (code: number | null, error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      live.delete(child);
      if (error !== undefined) reject(new ProbeError(`probe failed to start: ${error.message}`));
      else if (timedOut) reject(new ProbeError(`probe timed out after ${timeoutMs} ms`));
      else if (code !== 0) reject(new ProbeError(`probe exited with ${code ?? 'a signal'}: ${errText.trim().slice(0, 500)}`));
      else resolve(out);
    };
    child.once('error', (e) => finish(null, e));
    child.once('close', (code) => finish(code));
  });
}

/** A prober running `command ... --at <times> --detail columns`. */
export function commandProber(label: string, command: readonly string[], timeoutMs: number): Prober {
  return {
    label,
    async probe(times: readonly number[]): Promise<Checkpoint[]> {
      const out = await run([...command, '--at', times.join(','), '--detail', 'columns'], timeoutMs);
      const rec = parseRunRecord(out);
      if (!rec.ok) throw new ProbeError(`${label}: probe output line ${rec.error.line}: ${rec.error.message}`);
      return [...rec.value.checkpoints];
    },
  };
}
