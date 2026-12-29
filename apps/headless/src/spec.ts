/**
 * Run specifications: the options that define a reproducible headless run, how they are parsed
 * from and written back to command-line arguments, and how a run is built from them.
 *
 * A spec fixes everything that decides the run's state: seed, the city or the toy with its settings,
 * synthetic stores, the replayed command log and an optional injected fault. Duration and output options are not part of
 * it. `specArgs(spec)` gives the arguments that rebuild the same spec (`reproduce` in run records).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  commandLogFromNdjson,
  createSimulation,
  HOUR,
  loadCity,
  MINUTE,
  simConfigIdentity,
  type CommandLog,
  type DomainModule,
  type MinuteRecord,
  type SimConfig,
  type Simulation,
  type SimulationOptions,
} from '@cityscape/sim-host';
import { DEFAULT_TOY_SETTINGS, TOY_COMMANDS, toyConfig, toyModules, type ToyRunOptions } from '@cityscape/testkit';
import { UsageError } from './errors.js';
import { injectFault, parseFault, type Fault, type FaultSpec } from './fault.js';

export { UsageError };

export interface RunSpec {
  readonly seed: number;
  /** The city of `packs/core` instead of the toy. The toy's settings then have no effect. */
  readonly city: boolean;
  /** A generated city of `packs/cities` instead of the authored district. */
  readonly generated?: { readonly character: string; readonly size: string };
  /** Random city events happen, such as a bus that breaks down. */
  readonly events?: true;
  readonly agents: number;
  /** Toy micro windows on (default) or off (an all-meso run). */
  readonly micro: boolean;
  /** Rows of the synthetic store domain (0: none). */
  readonly syntheticRows: number;
  /** Absolute path of an NDJSON command log to replay. */
  readonly logFile?: string;
  readonly fault?: FaultSpec;
  /** Sample invariants every this many game minutes and stop on a violation (0: off). */
  readonly invariantsEvery: number;
}

/** Options shared by every command that builds a run (`node:util` parseArgs format). */
export const SPEC_OPTIONS = {
  city: { type: 'boolean' },
  character: { type: 'string' },
  size: { type: 'string' },
  events: { type: 'boolean' },
  seed: { type: 'string' },
  agents: { type: 'string' },
  'no-micro': { type: 'boolean' },
  'synthetic-rows': { type: 'string' },
  log: { type: 'string' },
  inject: { type: 'string' },
  invariants: { type: 'string' },
} as const;

export const DEFAULT_SEED = 42;

export const SPEC_HELP = `Run options:
  --seed <u32>            seed (default ${DEFAULT_SEED})
  --city                  run the city (packs/core/pack.json) instead of the toy; not together with
                          --agents, --no-micro or --synthetic-rows
  --character <id> --size <id>
                          with --city: a generated city of packs/cities/pack.json, such as
                          --character old-town --size town
  --events                with --city: random events happen, such as a bus that breaks down
  --agents <n>            toy agents, 1..1000000 (default ${DEFAULT_TOY_SETTINGS.agents})
  --no-micro              no toy micro windows (all-meso run)
  --synthetic-rows <n>    add the synthetic store domain with n rows (default 0: none)
  --log <file>            replay an NDJSON command log
  --inject <t>:<store>.<column>[@<row>]
                          debug: add 1 to one cell at the owning domain's first event at or after
                          game ms t, to create a known divergence
  --invariants <minutes>  check invariants every n game minutes; stop on a violation`;

/** Parses a non-negative integer option. */
export function intOption(raw: string | undefined, name: string, dflt: number, min: number, max: number): number {
  if (raw === undefined) return dflt;
  if (!/^\d+$/.test(raw)) throw new UsageError(`--${name} must be a whole number: '${raw}'`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new UsageError(`--${name} must be in ${min}..${max}: ${raw}`);
  return n;
}

type SpecValues = { [K in keyof typeof SPEC_OPTIONS]?: (typeof SPEC_OPTIONS)[K]['type'] extends 'boolean' ? boolean : string };

const TOY_ONLY = ['agents', 'no-micro', 'synthetic-rows'] as const;
/** What a visitor can do in the city. */
const CITY_COMMANDS = ['setFacilityOpen', 'setRain', 'startEvent'];

export function parseSpec(v: SpecValues, cwd: string): RunSpec {
  const toyOnly = v.city === true ? TOY_ONLY.find((name) => v[name] !== undefined) : undefined;
  if (toyOnly !== undefined) throw new UsageError(`--${toyOnly} is for the toy, not for --city`);
  const { character, size } = v;
  if ((character === undefined) !== (size === undefined)) throw new UsageError('--character and --size only work together');
  if (character !== undefined && v.city !== true) throw new UsageError('--character and --size need --city');
  if (v.events === true && v.city !== true) throw new UsageError('--events needs --city');
  const fault = v.inject === undefined ? undefined : parseFault(v.inject);
  return {
    city: v.city === true,
    ...(character === undefined || size === undefined ? {} : { generated: { character, size } }),
    seed: intOption(v.seed, 'seed', DEFAULT_SEED, 0, 0xffff_ffff),
    ...(v.events === true ? { events: true } : {}),
    agents: intOption(v.agents, 'agents', DEFAULT_TOY_SETTINGS.agents, 1, 1_000_000),
    micro: v['no-micro'] !== true,
    syntheticRows: intOption(v['synthetic-rows'], 'synthetic-rows', 0, 0, 1_000_000),
    ...(v.log === undefined ? {} : { logFile: resolve(cwd, v.log) }),
    ...(fault === undefined ? {} : { fault }),
    invariantsEvery: intOption(v.invariants, 'invariants', 0, 0, 1_000_000),
  };
}

/** Arguments that rebuild `spec` (always explicit, in a fixed order). */
export function specArgs(spec: RunSpec): string[] {
  const a = spec.city ? ['--city', '--seed', String(spec.seed)] : ['--seed', String(spec.seed), '--agents', String(spec.agents)];
  if (spec.generated !== undefined) a.push('--character', spec.generated.character, '--size', spec.generated.size);
  if (spec.events === true) a.push('--events');
  if (!spec.micro) a.push('--no-micro');
  if (spec.syntheticRows > 0) a.push('--synthetic-rows', String(spec.syntheticRows));
  if (spec.logFile !== undefined) a.push('--log', spec.logFile);
  if (spec.fault !== undefined) a.push('--inject', spec.fault.text);
  if (spec.invariantsEvery > 0) a.push('--invariants', String(spec.invariantsEvery));
  return a;
}

/** Parses `--hours` / `--minutes` into game ms (exactly one may be given; default `dfltMinutes`). */
export function parseDuration(v: { hours?: string | undefined; minutes?: string | undefined }, dfltMinutes: number): number {
  if (v.hours !== undefined && v.minutes !== undefined) throw new UsageError('give --hours or --minutes, not both');
  if (v.hours !== undefined) return intOption(v.hours, 'hours', 0, 1, 24 * 365) * HOUR;
  return intOption(v.minutes, 'minutes', dfltMinutes, 1, 60 * 24 * 365) * MINUTE;
}

export const DURATION_OPTIONS = { hours: { type: 'string' }, minutes: { type: 'string' } } as const;

const toyOptions = (spec: RunSpec): ToyRunOptions => ({
  seed: spec.seed,
  toy: spec.micro ? { agents: spec.agents } : { agents: spec.agents, windows: [] },
  synthetic: spec.syntheticRows > 0 ? { rows: spec.syntheticRows } : false,
});

/** The text of a pack, seen from this module's source or from its build in `dist/src`. */
function packText(id: 'core' | 'cities'): string {
  const path = ['../../../', '../../../../'].map((up) => fileURLToPath(new URL(`${up}packs/${id}/pack.json`, import.meta.url))).find((p) => existsSync(p));
  if (path === undefined) throw new UsageError(`--city: cannot find packs/${id}/pack.json`);
  return readFileSync(path, 'utf8');
}

/** What a run of `spec` is built from. */
export function specRun(spec: RunSpec): { readonly config: SimConfig; readonly modules: () => DomainModule[]; readonly simulation: SimulationOptions } {
  if (spec.city) return loadCity(packText('core'), spec.seed, spec.generated && { packText: packText('cities'), ...spec.generated }, spec.events);
  return { config: toyConfig(toyOptions(spec)), modules: () => toyModules(toyOptions(spec)), simulation: {} };
}

/** Reads and parses the spec's command log (or undefined). Throws `UsageError` for a bad file. */
export function readCommandLog(spec: RunSpec): CommandLog | undefined {
  if (spec.logFile === undefined) return undefined;
  let text: string;
  try {
    text = readFileSync(spec.logFile, 'utf8');
  } catch (e) {
    throw new UsageError(`cannot read --log ${spec.logFile}: ${(e as Error).message}`);
  }
  const log = commandLogFromNdjson(text, spec.city ? CITY_COMMANDS : TOY_COMMANDS.names);
  if (!log.ok) throw new UsageError(`--log ${spec.logFile} line ${log.error.line}: ${log.error.message}`);
  return log.value;
}

export interface BuiltRun {
  readonly sim: Simulation;
  readonly config: SimConfig;
  readonly configId: number;
  readonly fault: Fault | undefined;
}

/** `modules` with the fault wrapper of `spec` (already fired at `firedAt` when restoring). */
export function withFault(modules: DomainModule[], spec: RunSpec, firedAt?: number): { modules: DomainModule[]; fault: Fault | undefined } {
  if (spec.fault === undefined) return { modules, fault: undefined };
  return injectFault(modules, spec.fault, { firedAt });
}

/** Builds a fresh run for `spec`. */
export function buildRun(spec: RunSpec, onMinute?: (r: MinuteRecord, sim: Simulation) => void): BuiltRun {
  const { config, modules: fresh, simulation } = specRun(spec);
  const { modules, fault } = withFault(fresh(), spec);
  const replay = readCommandLog(spec);
  const holder: { sim?: Simulation } = {};
  const sim = createSimulation(config, modules, {
    ...simulation,
    ...(replay === undefined ? {} : { replay }),
    ...(spec.invariantsEvery > 0 ? { invariants: { everyMinutes: spec.invariantsEvery, onViolation: 'throw' as const } } : {}),
    ...(onMinute === undefined ? {} : { onMinute: (r: MinuteRecord) => onMinute(r, holder.sim as Simulation) }),
  });
  holder.sim = sim;
  if (fault !== undefined && fault.domain === undefined) throw new UsageError(`--inject: no table named '${fault.spec.store}'`);
  return { sim, config, configId: simConfigIdentity(config), fault };
}
