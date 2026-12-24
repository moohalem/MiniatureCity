/** The city's domains on the real `core` pack, or on an edited copy, with a script that plays the people. */
import { readFileSync } from 'node:fs';
import { loadPack, type LoadedPack, type SectionSchemas } from '@cityscape/data';
import type { FacilitiesMessages, FacilitiesPorts, FacilityType } from '@cityscape/facilities';
import { DAY, HOUR, MINUTE, unwrap } from '@cityscape/kernel';
import { corePackSchema, createCityModules, createSimulation, restoreSimulation, validateSimConfig, type MinuteRecord, type SimConfig, type Simulation, type SimulationOptions } from '../src/index.js';
import { config, createScript } from './support.js';

export const CORE_TEXT = readFileSync(new URL('../../../packs/core/pack.json', import.meta.url), 'utf8');
export const loadCore = (text = CORE_TEXT) => unwrap(loadPack(text, corePackSchema));
export type CorePack = ReturnType<typeof loadCore>;

export const pinned = (pack: LoadedPack<SectionSchemas>): SimConfig =>
  unwrap(validateSimConfig({ ...config(), dataPacks: [{ id: pack.manifest.id, version: pack.manifest.version, hash: pack.hash }] }));

/** A copy of the core pack after `edit`. */
export function editedCore(edit: (sections: { facilityTypes: Record<string, unknown>[]; district: { facilities: Record<string, unknown>[] } }) => void): CorePack {
  const pack = JSON.parse(CORE_TEXT) as { sections: Parameters<typeof edit>[0] };
  edit(pack.sections);
  return loadCore(JSON.stringify(pack));
}

/** `clock(1, 7, 30)`: day 1 (a Tuesday) at 07:30. */
export const clock = (day: number, hour: number, minute = 0): number => day * DAY + hour * HOUR + minute * MINUTE;

const WEEK_MINUTES = 7 * 24 * 60;
/** For each minute of a week from Monday 00:00: is a place with these hours open? Written without the domain's code. */
export function openMinutes(hours: FacilityType['hours']): boolean[] {
  const open = Array<boolean>(WEEK_MINUTES).fill(hours === 'always');
  if (hours === 'always') return open;
  const minute = (hhmm: string): number => Number(hhmm.split(':')[0]) * 60 + Number(hhmm.split(':')[1]);
  for (let day = 0; day < 7; day++) {
    const window = day < 5 ? hours.weekday : hours.weekend;
    if (window === null) continue;
    const [from, to] = [minute(window[0]), minute(window[1])];
    for (let m = from; m !== to; m = (m + 1) % 1440) open[(day * 1440 + m + (m < from ? 1440 : 0)) % WEEK_MINUTES] = true;
  }
  return open;
}

export interface City {
  readonly sim: Simulation;
  readonly facilities: FacilitiesPorts;
  /** Every `facilityClosed` message: `[time, facility]`. */
  readonly closed: [number, number][];
  readonly minutes: number[];
}

/**
 * A run of the city. When a place closes, the script sends everybody inside away, as `citizens` will.
 * `steps` gets the ports of `facilities`; each step runs at its time, inside a handler.
 */
function build(pack: CorePack, steps: (f: FacilitiesPorts) => [number, () => void][], start: (modules: ReturnType<typeof createCityModules>, opts: SimulationOptions) => Simulation | Promise<Simulation>) {
  let facilities!: FacilitiesPorts;
  const closed: [number, number][] = [];
  const minutes: number[] = [];
  const script = createScript(['facilities'], (ctx) => {
    facilities = ctx.portsOf<FacilitiesPorts>('facilities');
    ctx.subscribe<FacilitiesMessages, 'facilityClosed'>('facilityClosed', ({ payload: { facility } }) => {
      closed.push([ctx.clock.now, facility]);
      const occupants = ctx.stores.table('occupant');
      const inside: number[] = [];
      occupants.forEachLive((i) => {
        if (occupants.col('place').get(i) === facility + 1) inside.push(i);
      });
      inside.forEach((traveller) => facilities.request.leave(traveller));
    });
    script.steps = steps(facilities);
  });
  const opts: SimulationOptions = {
    packs: [pack],
    audit: 'always',
    invariants: { everyMinutes: 1, onViolation: 'throw' },
    onMinute: (m: MinuteRecord) => minutes.push(m.hash),
  };
  const sim = start([...createCityModules(), script], opts);
  return { sim, facilities, closed, minutes };
}

export function createCity(pack: CorePack, steps: Parameters<typeof build>[1] = () => [], more: SimulationOptions = {}): City {
  const city = build(pack, steps, (modules, opts) => createSimulation(pinned(pack), modules, { ...opts, ...more }));
  return { ...city, sim: city.sim as Simulation };
}

export async function restoreCity(bytes: Uint8Array, pack: CorePack, steps: Parameters<typeof build>[1]): Promise<City> {
  const city = build(pack, steps, async (modules, opts) => unwrap(await restoreSimulation(bytes, pinned(pack), modules, opts)));
  return { ...city, sim: await city.sim };
}
