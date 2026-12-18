/**
 * `determinism-diff <a.ndjson> <b.ndjson> [options]` (PHASE_0_PLAN T7.2). Exit codes: 0 identical;
 * 1 divergent; 2 usage or unreadable input; 3 not comparable or not enough data.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseRunRecord, type RunRecord } from '@cityscape/sim-host';
import { bisectTime, type BisectResult } from './bisect.js';
import { diagnose, type Diagnosis } from './diagnose.js';
import { commandProber, ProbeError } from './probe.js';
import { formatReport } from './report.js';

export const USAGE = `determinism-diff <a.ndjson> <b.ndjson> [options]

Compares two run records (cityscape run --record): earliest divergent checkpoint, then the
domain, store and column, as far as the recorded detail allows.

  --bisect              re-run both sides with probes to find the first differing instant
                        between the last equal and the first divergent checkpoint
  --cli <path>          headless CLI used for probes (default: the repository's
                        apps/headless/dist/src/main.js); probes run
                        node <cli> probe <record reproduce args> --at <times>
  --probe-a <json>      probe command for A as a JSON array (overrides --cli), e.g.
                        '["node","cli.js","probe","--seed","42"]'
  --probe-b <json>      the same for B
  --fanout <n>          probe times per side per round (default 15)
  --timeout <seconds>   per probe run (default 600)
  --json                print the result as JSON`;

export interface Io {
  out(s: string): void;
  err(s: string): void;
  readonly cwd: string;
}

class Usage extends Error {}

function readRecord(path: string, label: string): RunRecord {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new Usage(`cannot read ${label} ${path}: ${(e as Error).message}`);
  }
  const r = parseRunRecord(text);
  if (!r.ok) throw new Usage(`${label} ${path} line ${r.error.line}: ${r.error.message}`);
  return r.value;
}

function defaultCli(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // dist/src/cli.js or src/cli.ts → <repo>/apps/headless/dist/src/main.js
  for (const up of [join(here, '..', '..', '..', '..'), join(here, '..', '..', '..')]) {
    const p = join(up, 'apps', 'headless', 'dist', 'src', 'main.js');
    if (existsSync(p)) return p;
  }
  throw new Usage('cannot find the headless CLI; build it (pnpm build) or pass --cli <path>');
}

function probeCommand(raw: string | undefined, record: RunRecord, cli: () => string, label: string): string[] {
  if (raw !== undefined) {
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      throw new Usage(`--probe-${label} must be a JSON array of strings`);
    }
    if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === 'string')) throw new Usage(`--probe-${label} must be a non-empty JSON array of strings`);
    return v as string[];
  }
  return [process.execPath, cli(), 'probe', ...record.header.reproduce];
}

const exitCode = (d: Diagnosis): number => (d.verdict === 'identical' ? 0 : d.verdict === 'divergent' ? 1 : d.earliest !== undefined ? 1 : 3);

export async function main(argv: readonly string[], io: Io): Promise<number> {
  try {
    const { values: v, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        bisect: { type: 'boolean' },
        cli: { type: 'string' },
        'probe-a': { type: 'string' },
        'probe-b': { type: 'string' },
        fanout: { type: 'string' },
        timeout: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean' },
      },
    });
    if (v.help === true) {
      io.out(`${USAGE}\n`);
      return 0;
    }
    if (positionals.length !== 2) throw new Usage('expected two run records');
    const names = [resolve(io.cwd, positionals[0] ?? ''), resolve(io.cwd, positionals[1] ?? '')] as const;
    const a = readRecord(names[0], 'record A');
    const b = readRecord(names[1], 'record B');
    const d = diagnose(a, b);
    let bis: BisectResult | undefined;
    if (v.bisect === true && d.earliest !== undefined) {
      const num = (raw: string | undefined, name: string, dflt: number): number => {
        if (raw === undefined) return dflt;
        const n = Number(raw);
        if (!/^\d+$/.test(raw) || n < 1 || n > 1000) throw new Usage(`--${name} must be in 1..1000`);
        return n;
      };
      const timeoutMs = num(v.timeout, 'timeout', 600) * 1000;
      const cliPath = (): string => (v.cli === undefined ? defaultCli() : resolve(io.cwd, v.cli));
      const pa = commandProber('A', probeCommand(v['probe-a'], a, cliPath, 'a'), timeoutMs);
      const pb = commandProber('B', probeCommand(v['probe-b'], b, cliPath, 'b'), timeoutMs);
      const recorded = (r: RunRecord): Map<number, number> => new Map(r.checkpoints.map((c) => [c.t, c.global]));
      try {
        bis = await bisectTime(pa, pb, d.lastEqual ?? 0, d.earliest.t, { fanout: num(v.fanout, 'fanout', 15), recorded: { a: recorded(a), b: recorded(b) }, loKnownEqual: d.lastEqual !== undefined });
      } catch (e) {
        if (!(e instanceof ProbeError)) throw e;
        bis = { status: 'bad-probe', rounds: 0, probes: 0, message: e.message };
      }
    }
    io.out(v.json === true ? `${JSON.stringify({ a: names[0], b: names[1], diagnosis: d, ...(bis === undefined ? {} : { bisect: bis }) }, null, 2)}\n` : formatReport(names, d, bis));
    return exitCode(d);
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (e instanceof Usage || (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS_'))) {
      io.err(`determinism-diff: ${(e as Error).message}\n\n${USAGE}\n`);
      return 2;
    }
    throw e;
  }
}
