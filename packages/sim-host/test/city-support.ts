/** The city's domains on the real `core` pack, or on an edited copy, with or without a script that plays the people. */
import { readFileSync } from 'node:fs';
import { loadPack, type LoadedPack, type SectionSchemas } from '@cityscape/data';
import { createCityEvents } from '@cityscape/cityevents';
import type { DomainModule } from '@cityscape/contracts';
import { createEconomy, POSTING_REASONS, type EconomyPorts, type HouseholdTerms } from '@cityscape/economy';
import { createFacilities, type FacilitiesMessages, type FacilitiesPorts, type FacilityType } from '@cityscape/facilities';
import { createMobility, type MobilityMessages, type MobilityPorts } from '@cityscape/mobility';
import { DAY, HOUR, KernelError, MINUTE, unwrap } from '@cityscape/kernel';
import { corePackSchema, createCityModules, createSimulation, loadCity, restoreSimulation, validateSimConfig, type MinuteRecord, type SimConfig, type Simulation, type SimulationOptions, type StoreViews } from '../src/index.js';
import { config, createScript } from './support.js';

export const CORE_TEXT = readFileSync(new URL('../../../packs/core/pack.json', import.meta.url), 'utf8');
export const loadCore = (text = CORE_TEXT) => unwrap(loadPack(text, corePackSchema));
export type CorePack = ReturnType<typeof loadCore>;

export const pinned = (pack: LoadedPack<SectionSchemas>, startDayOfWeek = 0, seed = 1): SimConfig =>
  unwrap(validateSimConfig({ ...config(seed), startDayOfWeek, dataPacks: [{ id: pack.manifest.id, version: pack.manifest.version, hash: pack.hash }] }));

/** A copy of the core pack after `edit`. */
export function editedCore(edit: (sections: { facilityTypes: Record<string, unknown>[]; economy: { reserve: number; prices: Record<string, number>; wages: Record<string, number>; costs: Record<string, number>; pension: number }; households: Record<string, unknown>[]; dayTemplates: { work: Record<string, { days: string; hours: string[] }[]> }; portions: { start: number; low: number }; leisure: Record<string, unknown>; bus: Record<string, unknown>; district: { facilities: Record<string, unknown>[] } }) => void): CorePack {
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

/** The accounts of a city, by number: 0 is the world outside, 1 + f belongs to facility f, then the city, the companies and the households. */
export function accountsOf({ sections: { economy, facilityTypes, district } }: CorePack, facilityCount = district.facilities.length) {
  const city = 1 + facilityCount;
  const companies = facilityTypes.map(({ id }) => id).filter((id) => id in economy.costs);
  return { business: (facility: number) => 1 + facility, city, company: (type: string) => city + 1 + companies.indexOf(type), household: (h: number) => city + 1 + companies.length + h };
}
/** One person without a rent, a pension, children or a car. */
export const ALONE: HouseholdTerms = { people: 1, retired: 0, children: 0, rent: 0, car: false };

/** Walking times in ms between all facilities with one entrance each, calculated without the domain's code (Floyd and Warshall). */
export function walkTimes(pack: CorePack): number[][] {
  const { nodes, edges, facilities } = pack.sections.district;
  const index = (id: string): number => nodes.findIndex((n) => n.id === id);
  const d = nodes.map((_, i) => nodes.map((_, j) => (i === j ? 0 : Infinity)));
  for (const [a, b] of edges.map((e) => e.map(index) as [number, number])) d[a]![b] = d[b]![a] = Math.hypot(nodes[a]!.x - nodes[b]!.x, nodes[a]!.y - nodes[b]!.y);
  nodes.forEach((_, via) => d.forEach((row) => row.forEach((_, j) => (row[j] = Math.min(row[j]!, row[via]! + d[via]![j]!)))));
  const door = facilities.map((f) => index(f.entrances[0]!));
  return door.map((a, f) => door.map((b, g) => (f === g ? 0 : Math.max(1, Math.ceil(d[a]![b]! / 1.35)) * 1000)));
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

/** Somebody of the staff, who is not part of the story, goes into each place, so that it opens. */
export const staff = (f: FacilitiesPorts, ...places: number[]): void => places.forEach((place, i) => f.request.requestEntry(50 + i, place, 'work'));

/** The first Thursday is a holiday. */
export const kindOfDay = (day: number): 'weekday' | 'weekend' => (day === 3 || (day + 7) % 7 >= 5 ? 'weekend' : 'weekday');

/** For each minute from Monday 00:00: is it within these hours? Written without the domain's code. */
export function openMinutes(hours: FacilityType['hours'], days = 7): boolean[] {
  const open = Array<boolean>(days * 1440).fill(hours === 'always');
  if (hours === 'always') return open;
  const minute = (hhmm: string): number => Number(hhmm.split(':')[0]) * 60 + Number(hhmm.split(':')[1]);
  // The night before the first day can still be running.
  for (let day = -1; day < days; day++) {
    const window = hours[kindOfDay(day)];
    if (window === null) continue;
    const [from, to] = [minute(window[0]), minute(window[1])];
    for (let m = from; m < (to > from ? to : to + 1440); m++) if (day * 1440 + m >= 0 && day * 1440 + m < open.length) open[day * 1440 + m] = true;
  }
  return open;
}

export interface Posting {
  readonly time: number;
  /** Account numbers, as in `accountsOf`. */
  readonly from: number;
  readonly to: number;
  readonly amount: number;
  readonly reason: string;
}

export interface Denied {
  readonly time: number;
  readonly traveller: number;
  /** When they last set off, and whether it is to a bus again. */
  readonly start: number;
  readonly byBus: boolean;
}

export interface City {
  readonly sim: Simulation;
  readonly facilities: FacilitiesPorts;
  readonly economy: EconomyPorts;
  readonly mobility: MobilityPorts;
  /** Every `facilityClosed` message: `[time, facility]`. */
  readonly closed: [number, number][];
  /** Everybody left behind by a full bus, and how they went on in the same instant. */
  readonly denied: Denied[];
  readonly minutes: number[];
  readonly stores: StoreViews;
  /** The whole ledger so far. After a restore, only since the last payday before it. */
  postings(): Posting[];
  /** All balances, by account number. */
  balances(): number[];
}

/** What the script does at given times, and how the people answer the domains. */
interface Play {
  readonly steps: [number, () => void][];
  /** For the first one in a queue who can go in. Whoever waits when the place closes leaves the queue. */
  readonly onFree?: (traveller: number, facility: number) => void;
  /** For each person inside a place that closes. Without it, they leave. */
  readonly onClosed?: (traveller: number, facility: number) => void;
  readonly onArrived?: (traveller: number, facility: number) => void;
  readonly onDenied?: (traveller: number, facility: number) => void;
}

/**
 * A run of the city. The script plays the people, as `citizens` will.
 * `play` gets the ports of the domains; each step runs at its time, inside a handler.
 */
function build(pack: CorePack, play: (f: FacilitiesPorts, e: EconomyPorts, m: MobilityPorts) => Play | Play['steps'], domains: DomainModule[], start: (modules: DomainModule[], opts: SimulationOptions) => Simulation | Promise<Simulation>) {
  let facilities!: FacilitiesPorts;
  let economy!: EconomyPorts;
  let mobility!: MobilityPorts;
  let stores!: StoreViews;
  const closed: [number, number][] = [];
  const denied: Denied[] = [];
  const minutes: number[] = [];
  const script = createScript(['facilities', 'economy', 'mobility'], (ctx) => {
    facilities = ctx.portsOf<FacilitiesPorts>('facilities');
    stores = ctx.stores;
    economy = ctx.portsOf<EconomyPorts>('economy');
    mobility = ctx.portsOf<MobilityPorts>('mobility');
    const plan = play(facilities, economy, mobility);
    const { steps, onFree, onClosed, onArrived, onDenied }: Play = Array.isArray(plan) ? { steps: plan } : plan;
    script.steps = steps;
    ctx.subscribe<MobilityMessages, 'journeyArrived'>('journeyArrived', ({ payload }) => onArrived?.(payload.traveller, payload.facility));
    ctx.subscribe<MobilityMessages, 'boardingDenied'>('boardingDenied', ({ payload: { traveller, facility } }) => {
      onDenied?.(traveller, facility);
      const journey = (column: string): number => ctx.stores.table('journey').col(column as never).get(traveller);
      denied.push({ time: ctx.clock.now, traveller, start: journey('start'), byBus: journey('alight') > 0 });
    });
    ctx.subscribe<FacilitiesMessages, 'placeFree'>('placeFree', ({ payload: { facility } }) => {
      for (let who = facilities.read.nextVisitor(facility); who !== undefined && onFree; who = facilities.read.nextVisitor(facility)) onFree(who, facility);
    });
    ctx.subscribe<FacilitiesMessages, 'facilityClosed'>('facilityClosed', ({ payload: { facility } }) => {
      closed.push([ctx.clock.now, facility]);
      const occupants = ctx.stores.table('occupant');
      const inside: number[] = [];
      const waiting: number[] = [];
      occupants.forEachLive((i) => {
        if (occupants.col('place').get(i) === facility + 1) inside.push(i);
        if (facilities.read.waitsAt(i) === facility) waiting.push(i);
      });
      inside.forEach((traveller) => (onClosed ? onClosed(traveller, facility) : facilities.request.leave(traveller)));
      waiting.forEach((traveller) => facilities.request.leaveQueue(traveller));
    });
  });
  const opts: SimulationOptions = {
    packs: [pack],
    audit: 'always',
    invariants: { everyMinutes: 1, onViolation: 'throw' },
    onMinute: (m: MinuteRecord) => minutes.push(m.hash),
  };
  /** Payday clears its payments and those of the week before it, so each of them is copied as it goes. The last one goes first. */
  const cleared: Posting[] = [];
  const going: Posting[] = [];
  const copying = domains.map((module): DomainModule => module.name !== 'economy' ? module : {
    ...module,
    register: (ctx) => {
      const events: typeof ctx.events = (kinds, handler) =>
        ctx.events(kinds, (event) => {
          handler(event);
          cleared.push(...going.splice(0).reverse());
        });
      const createTable: typeof ctx.createTable = (schema) => {
        const table = ctx.createTable(schema);
        if (schema.name !== 'posting') return table;
        const free = table.free.bind(table);
        table.free = (row) => {
          going.push(postingAt(table.count - 1));
          free(row);
        };
        return table;
      };
      module.register(Object.create(ctx, { events: { value: events }, createTable: { value: createTable } }) as typeof ctx);
    },
  });
  const sim = start([...copying, script], opts);
  /** Its rows are always the first ones, in the order of time. */
  const postingAt = (i: number): Posting => {
    const at = (column: string): number => stores.table('posting').col(column as never).get(i);
    return { time: at('time'), from: at('from'), to: at('to'), amount: at('amount'), reason: POSTING_REASONS[at('reason')]! };
  };
  const sinceLastPayday = (): Posting[] => Array.from({ length: stores.table('posting').count }, (_, i) => postingAt(i));
  const postings = (): Posting[] => [...cleared, ...sinceLastPayday()];
  const balances = (): number[] => {
    const t = stores.table('account');
    return Array.from({ length: t.count }, (_, i) => t.col('balance' as never).get(i));
  };
  return { sim, facilities, economy, mobility, closed, denied, minutes, stores, postings, balances };
}

/** The domains that a script can act on. There are no citizens, because the script plays them. */
const scripted = (): DomainModule[] => [createCityEvents(), createFacilities(), createEconomy(), createMobility()];

export function createCity(pack: CorePack, play: Parameters<typeof build>[1] = () => [], more: SimulationOptions = {}, startDayOfWeek = 0): City {
  const city = build(pack, play, scripted(), (modules, opts) => createSimulation(pinned(pack, startDayOfWeek), modules, { ...opts, ...more }));
  return { ...city, sim: city.sim as Simulation };
}

export async function restoreCity(bytes: Uint8Array, pack: CorePack, play: Parameters<typeof build>[1], domains = scripted(), more: SimulationOptions = {}, startDayOfWeek = 0): Promise<City> {
  const city = build(pack, play, domains, async (modules, opts) => unwrap(await restoreSimulation(bytes, pinned(pack, startDayOfWeek), modules, { ...opts, ...more })));
  return { ...city, sim: await city.sim };
}

/** A generated grid with seed 1, for journeys by car, which the district does not have. A city also has several lines and a train. */
export const grid = (size: 'town' | 'city', coreText = CORE_TEXT) => loadCity(coreText, 1, { packText: readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8'), character: 'grid-city', size });
export function createTown(play: Parameters<typeof build>[1], more: SimulationOptions = {}, { config, simulation }: ReturnType<typeof loadCity> = grid('town'), domains = scripted()): City {
  const city = build(loadCore(), play, domains, (modules, opts) => createSimulation(config, modules, { ...opts, ...simulation, ...more }));
  return { ...city, sim: city.sim as Simulation };
}
export async function restoreTown(bytes: Uint8Array, play: Parameters<typeof build>[1], { config, simulation }: ReturnType<typeof loadCity> = grid('town')): Promise<City> {
  const city = build(loadCore(), play, scripted(), async (modules, opts) => unwrap(await restoreSimulation(bytes, config, modules, { ...opts, ...simulation })));
  return { ...city, sim: await city.sim };
}

/** The real citizens leave a closing place before the script hears of it. */
const nobodyLeft = (): ReturnType<Parameters<typeof build>[1]> => ({
  steps: [],
  onClosed: (traveller, facility) => {
    throw new Error(`citizen ${traveller} is still inside facility ${facility}, which closed`);
  },
});

/** The domains with the real citizens, who do not hear of the travellers that a script adds to them, from the number `count` on. */
export const withStrangers = (count: number): DomainModule[] =>
  createCityModules().map((module) =>
    module.name !== 'citizens'
      ? module
      : {
          ...module,
          register: (ctx) => {
            const subscribe = (kind: string, handler: (message: { payload: { traveller?: number } }) => void): void =>
              ctx.subscribe<Record<string, { traveller?: number }>, string>(kind, (message) => {
                if ((message.payload.traveller ?? 0) < count) handler(message);
              });
            module.register(Object.create(ctx, { subscribe: { value: subscribe } }) as typeof ctx);
          },
        },
  );

/** The city with its real citizens. */
export function createDistrict(pack: CorePack, more: SimulationOptions = {}, startDayOfWeek = 0, seed = 1): City {
  const city = build(pack, nobodyLeft, createCityModules(), (modules, opts) => createSimulation(pinned(pack, startDayOfWeek, seed), modules, { ...opts, ...more }));
  return { ...city, sim: city.sim as Simulation };
}
export const restoreDistrict = (bytes: Uint8Array, pack: CorePack, more: SimulationOptions = {}, startDayOfWeek = 0): Promise<City> =>
  restoreCity(bytes, pack, nobodyLeft, createCityModules(), more, startDayOfWeek);
