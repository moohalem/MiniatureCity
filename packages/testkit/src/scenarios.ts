/**
 * Helpers for host + toy tests and the headless CLI (PR H): configs, module lists and runs that
 * collect minute hashes. Test-only.
 */
import { MINUTE, simTime, type JsonValue, type SimTime } from '@cityscape/kernel';
import { createSimulation, defaultSimConfig, type MinuteRecord, type SimConfig, type Simulation, type SimulationOptions, type DomainModule } from '@cityscape/sim-host';
import { createToyDomain, type ToyDomain, type ToySettings } from './toy-domain.js';
import { createSyntheticDomain, type SyntheticOptions } from './synthetic-stores.js';

export interface ToyRunOptions {
  readonly seed?: number;
  readonly toy?: Partial<ToySettings>;
  readonly synthetic?: SyntheticOptions | false;
}

/** A canonical config for the toy domain (and optional synthetic stores). */
export function toyConfig(o: ToyRunOptions = {}): SimConfig {
  const domains: Record<string, JsonValue> = { toy: (o.toy ?? {}) as unknown as JsonValue };
  if (o.synthetic !== undefined && o.synthetic !== false) domains['synthetic'] = { rows: o.synthetic.rows ?? 50_000 };
  return defaultSimConfig(o.seed ?? 42, domains);
}

/** Fresh modules for `toyConfig(o)` (call once per simulation). */
export function toyModules(o: ToyRunOptions = {}): DomainModule[] {
  const mods: DomainModule[] = [createToyDomain()];
  if (o.synthetic !== undefined && o.synthetic !== false) mods.push(createSyntheticDomain(o.synthetic));
  return mods;
}

export interface ToyRun {
  readonly sim: Simulation;
  readonly toy: ToyDomain;
  readonly minutes: MinuteRecord[];
}

/** Creates a toy simulation that records every minute hash. */
export function createToyRun(o: ToyRunOptions = {}, opts: Omit<SimulationOptions, 'onMinute'> = {}): ToyRun {
  const minutes: MinuteRecord[] = [];
  const modules = toyModules(o);
  const sim = createSimulation(toyConfig(o), modules, { ...opts, onMinute: (r) => minutes.push(r) });
  return { sim, toy: modules[0] as ToyDomain, minutes };
}

/** `(time, hash)` pairs, for comparisons. */
export function hashTrail(minutes: readonly MinuteRecord[]): [number, number][] {
  return minutes.map((m) => [m.time, m.hash]);
}

/** Game time after `n` minutes. */
export const minutes = (n: number): SimTime => simTime(n * MINUTE);
