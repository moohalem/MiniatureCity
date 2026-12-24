/** The city's domains on the real `core` pack, or on an edited copy, with or without a script that plays the people. */
import { readFileSync } from 'node:fs';
import { loadPack, type LoadedPack, type SectionSchemas } from '@cityscape/data';
import type { DomainModule } from '@cityscape/contracts';
import { createEconomy, POSTING_REASONS, type EconomyPorts } from '@cityscape/economy';
import { createFacilities, type FacilitiesMessages, type FacilitiesPorts, type FacilityType } from '@cityscape/facilities';
import { DAY, HOUR, KernelError, MINUTE, unwrap } from '@cityscape/kernel';
import { corePackSchema, createCityModules, createSimulation, restoreSimulation, validateSimConfig, type MinuteRecord, type SimConfig, type Simulation, type SimulationOptions, type StoreViews } from '../src/index.js';
import { config, createScript } from './support.js';

export const CORE_TEXT = readFileSync(new URL('../../../packs/core/pack.json', import.meta.url), 'utf8');
export const loadCore = (text = CORE_TEXT) => unwrap(loadPack(text, corePackSchema));
export type CorePack = ReturnType<typeof loadCore>;

export const pinned = (pack: LoadedPack<SectionSchemas>, startDayOfWeek = 0): SimConfig =>
  unwrap(validateSimConfig({ ...config(), startDayOfWeek, dataPacks: [{ id: pack.manifest.id, version: pack.manifest.version, hash: pack.hash }] }));

/** A copy of the core pack after `edit`. */
export function editedCore(edit: (sections: { facilityTypes: Record<string, unknown>[]; economy: { reserve: number; prices: Record<string, number>; wages: Record<string, number> }; households: Record<string, unknown>[]; district: { facilities: Record<string, unknown>[] } }) => void): CorePack {
  const pack = JSON.parse(CORE_TEXT) as { sections: Parameters<typeof edit>[0] };
  edit(pack.sections);
  return loadCore(JSON.stringify(pack));
}

/** The world index of a facility, by its name in the pack. */
export function placeIn(pack: CorePack, id: string): number {
  const i = pack.sections.district.facilities.findIndex((f) => f.id === id);
  if (i < 0) throw new Error(`no facility '${id}'`);
  return i;
}

/** The code of the `KernelError` that `fn` throws, or 'no error'. */
export function errorCode(fn: () => unknown): string {
  try {
    fn();
    return 'no error';
  } catch (e) {
    return e instanceof KernelError ? e.code : String(e);
  }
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

export interface Posting {
  readonly time: number;
  /** Account numbers: 0 is the external account, 1 + f belongs to facility f, and households follow. */
  readonly from: number;
  readonly to: number;
  readonly amount: number;
  readonly reason: string;
}

export interface City {
  readonly sim: Simulation;
  readonly facilities: FacilitiesPorts;
  readonly economy: EconomyPorts;
  /** Every `facilityClosed` message: `[time, facility]`. */
  readonly closed: [number, number][];
  readonly minutes: number[];
  readonly stores: StoreViews;
  /** The whole ledger so far. */
  postings(): Posting[];
  /** All balances, by account number. */
  balances(): number[];
}

/**
 * A run of the city. When a place closes, the script sends everybody inside away, as `citizens` will.
 * `steps` gets the ports of `facilities` and `economy`; each step runs at its time, inside a handler.
 */
function build(pack: CorePack, steps: (f: FacilitiesPorts, e: EconomyPorts) => [number, () => void][], domains: DomainModule[], start: (modules: DomainModule[], opts: SimulationOptions) => Simulation | Promise<Simulation>) {
  let facilities!: FacilitiesPorts;
  let economy!: EconomyPorts;
  let stores!: StoreViews;
  const closed: [number, number][] = [];
  const minutes: number[] = [];
  const script = createScript(['facilities', 'economy'], (ctx) => {
    facilities = ctx.portsOf<FacilitiesPorts>('facilities');
    stores = ctx.stores;
    economy = ctx.portsOf<EconomyPorts>('economy');
    ctx.subscribe<FacilitiesMessages, 'facilityClosed'>('facilityClosed', ({ payload: { facility } }) => {
      closed.push([ctx.clock.now, facility]);
      const occupants = ctx.stores.table('occupant');
      const inside: number[] = [];
      occupants.forEachLive((i) => {
        if (occupants.col('place').get(i) === facility + 1) inside.push(i);
      });
      inside.forEach((traveller) => facilities.request.leave(traveller));
    });
    script.steps = steps(facilities, economy);
  });
  const opts: SimulationOptions = {
    packs: [pack],
    audit: 'always',
    invariants: { everyMinutes: 1, onViolation: 'throw' },
    onMinute: (m: MinuteRecord) => minutes.push(m.hash),
  };
  const sim = start([...domains, script], opts);
  const postings = (): Posting[] => {
    const t = stores.table('posting');
    const at = (column: string, i: number): number => t.col(column as never).get(i);
    return Array.from({ length: t.count }, (_, i) => ({
      time: at('time', i), from: at('from', i), to: at('to', i), amount: at('amount', i), reason: POSTING_REASONS[at('reason', i)]!,
    }));
  };
  const balances = (): number[] => {
    const t = stores.table('account');
    return Array.from({ length: t.count }, (_, i) => t.col('balance' as never).get(i));
  };
  return { sim, facilities, economy, closed, minutes, stores, postings, balances };
}

/** The domains that a script can act on. There are no citizens, because the script plays them. */
const scripted = (): DomainModule[] => [createFacilities(), createEconomy()];

export function createCity(pack: CorePack, steps: Parameters<typeof build>[1] = () => [], more: SimulationOptions = {}, startDayOfWeek = 0): City {
  const city = build(pack, steps, scripted(), (modules, opts) => createSimulation(pinned(pack, startDayOfWeek), modules, { ...opts, ...more }));
  return { ...city, sim: city.sim as Simulation };
}

export async function restoreCity(bytes: Uint8Array, pack: CorePack, steps: Parameters<typeof build>[1], domains = scripted()): Promise<City> {
  const city = build(pack, steps, domains, async (modules, opts) => unwrap(await restoreSimulation(bytes, pinned(pack), modules, opts)));
  return { ...city, sim: await city.sim };
}

/** The city with its real citizens. */
export function createDistrict(pack: CorePack): City {
  const city = build(pack, () => [], createCityModules(), (modules, opts) => createSimulation(pinned(pack), modules, opts));
  return { ...city, sim: city.sim as Simulation };
}
export const restoreDistrict = (bytes: Uint8Array, pack: CorePack): Promise<City> => restoreCity(bytes, pack, () => [], createCityModules());
