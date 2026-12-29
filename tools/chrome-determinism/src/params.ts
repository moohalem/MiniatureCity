/**
 * Run parameters of the Chrome determinism harness. They name the same toy run as the headless
 * CLI's `--seed --agents [--no-micro]` options, or the same city as `--city --seed`, so both sides
 * build an identical `SimConfig`.
 */
import { toyConfig, toyModules, type ToyRunOptions } from '@cityscape/testkit';
import { MINUTE, type DomainModule, type SimConfig } from '@cityscape/sim-host';

/** A run of the city, or of a generated one. */
export interface CityParams {
  readonly city: true;
  readonly generated?: { readonly character: string; readonly size: string };
  /** Random events happen. */
  readonly events?: true;
  readonly seed: number;
  readonly minutes: number;
  /** When the rain starts and stops, in game minutes. */
  readonly rain?: readonly [number, number];
}

/** The commands for the rain, as a file for `--log`. */
export const rainLog = ([from, to]: readonly [number, number]): string =>
  [from, to].map((minute, cseq) => `${JSON.stringify({ applyAt: minute * MINUTE, cmd: { k: 'setRain', raining: minute === from }, cseq })}\n`).join('');

/** A run of the toy. */
export interface HarnessParams {
  readonly seed: number;
  readonly agents: number;
  /** Game minutes to simulate (the run ends at `minutes × 60 000` ms). */
  readonly minutes: number;
  /** Toy micro windows on (the CLI default) or off (`--no-micro`). */
  readonly micro: boolean;
}

export const DEFAULT_PARAMS: HarnessParams = Object.freeze({ seed: 42, agents: 10_000, minutes: 120, micro: true });

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;

/** Validates parameters (from JSON or the environment). Throws `RangeError` with the field name. */
export function checkParams(v: unknown): HarnessParams {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new RangeError('harness parameters must be an object');
  const o = v as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !['seed', 'agents', 'minutes', 'micro'].includes(k));
  if (extra.length > 0) throw new RangeError(`unknown harness parameter(s): ${extra.sort().join(', ')}`);
  if (!isInt(o['seed'], 0, 0xffff_ffff)) throw new RangeError('seed must be a u32');
  if (!isInt(o['agents'], 1, 1_000_000)) throw new RangeError('agents must be in 1..1000000');
  if (!isInt(o['minutes'], 1, 60 * 24 * 365)) throw new RangeError('minutes must be in 1..525600');
  if (typeof o['micro'] !== 'boolean') throw new RangeError('micro must be a boolean');
  return Object.freeze({ seed: o['seed'], agents: o['agents'], minutes: o['minutes'], micro: o['micro'] });
}

/** Parameters from `CHROME_DETERMINISM_{SEED,AGENTS,MINUTES,MICRO}`, over the defaults. */
export function paramsFromEnv(env: Readonly<Record<string, string | undefined>>): HarnessParams {
  const num = (name: string, dflt: number): number => {
    const raw = env[`CHROME_DETERMINISM_${name}`];
    if (raw === undefined || raw === '') return dflt;
    if (!/^\d+$/.test(raw)) throw new RangeError(`CHROME_DETERMINISM_${name} must be a whole number: '${raw}'`);
    return Number(raw);
  };
  const micro = env['CHROME_DETERMINISM_MICRO'];
  if (micro !== undefined && micro !== '' && micro !== '0' && micro !== '1') throw new RangeError(`CHROME_DETERMINISM_MICRO must be 0 or 1: '${micro}'`);
  return checkParams({
    seed: num('SEED', DEFAULT_PARAMS.seed),
    agents: num('AGENTS', DEFAULT_PARAMS.agents),
    minutes: num('MINUTES', DEFAULT_PARAMS.minutes),
    micro: micro === undefined || micro === '' ? DEFAULT_PARAMS.micro : micro === '1',
  });
}

const toyOptions = (p: HarnessParams): ToyRunOptions => ({ seed: p.seed, toy: p.micro ? { agents: p.agents } : { agents: p.agents, windows: [] }, synthetic: false });

export const harnessConfig = (p: HarnessParams): SimConfig => toyConfig(toyOptions(p));
export const harnessModules = (p: HarnessParams): DomainModule[] => toyModules(toyOptions(p));

/** `cityscape run` arguments for the same run (the Node side of the comparison). */
export function cliRunArgs(p: HarnessParams | CityParams): string[] {
  if ('city' in p) return ['--city', '--seed', String(p.seed), ...(p.generated ? ['--character', p.generated.character, '--size', p.generated.size] : []), ...(p.events ? ['--events'] : []), '--minutes', String(p.minutes)];
  return ['--seed', String(p.seed), '--agents', String(p.agents), ...(p.micro ? [] : ['--no-micro']), '--minutes', String(p.minutes)];
}
