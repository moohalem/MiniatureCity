/**
 * The `cityscape` command line (SIMULATION_DESIGN.md §10, PHASE_0_PLAN.md T7.1). `main` runs
 * in-process (tests call it directly); `main.ts` is the Node entry.
 *
 * Exit codes: 0 success; 1 a check failed or the simulation stopped with an error; 2 usage error.
 */
import { BENCH_HELP, cmdBench } from './cmd-bench.js';
import { cmdProbe, PROBE_HELP } from './cmd-probe.js';
import { cmdRun, RUN_HELP } from './cmd-run.js';
import { cmdVerify, VERIFY_HELP } from './cmd-verify.js';
import { UsageError } from './errors.js';
import type { Io } from './io.js';

export const HELP = `cityscape <command> [options]   (the toy domain, or the city with --city)

Commands:
  run      run the simulation headless; prints a deterministic JSON summary, optional run record
  verify   verify --determinism: same process, separate processes, save/load (A0-1)
  bench    quick toy-scenario benchmarks (the G0 suite is tools/bench)
  probe    print hash detail at given game times (used by tools/determinism-diff to bisect)
  help     help for a command: cityscape help <command>
`;

const HELPS: Readonly<Record<string, string>> = { run: RUN_HELP, verify: VERIFY_HELP, bench: BENCH_HELP, probe: PROBE_HELP };

export async function main(argv: readonly string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'run':
        return await cmdRun(rest, io);
      case 'verify':
        return await cmdVerify(rest, io);
      case 'bench':
        return cmdBench(rest, io);
      case 'probe':
        return cmdProbe(rest, io);
      case undefined:
      case 'help':
      case '--help':
      case '-h': {
        const topic = rest[0];
        io.out(topic !== undefined && HELPS[topic] !== undefined ? `${HELPS[topic]}\n` : HELP);
        return command === undefined ? 2 : 0;
      }
      default:
        throw new UsageError(`unknown command '${command}'`);
    }
  } catch (e) {
    if (e instanceof UsageError || isParseArgsError(e)) {
      io.err(`cityscape: ${(e as Error).message}\nrun 'cityscape help${command !== undefined && HELPS[command] !== undefined ? ` ${command}` : ''}' for usage\n`);
      return 2;
    }
    io.err(`cityscape: simulation error: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}\n`);
    return 1;
  }
}

/** `node:util` parseArgs throws TypeErrors with ERR_PARSE_ARGS_* codes for bad options. */
function isParseArgsError(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS_');
}
