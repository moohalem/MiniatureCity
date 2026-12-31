/**
 * What a page can ask about a city: the map, where everybody is now, and how one citizen is doing
 * (ADR-036). The answers come from the read ports of the domains, so a question changes nothing.
 * Coordinates are in metres. Facilities are world indexes, and citizens row indexes.
 */
import type { CitizensPorts, CitizenState } from '@cityscape/citizens';
import type { CityEventsPorts } from '@cityscape/cityevents';
import type { EconomyPorts, LastWeek } from '@cityscape/economy';
import type { FacilitiesPorts } from '@cityscape/facilities';
import { DAY, KernelError } from '@cityscape/kernel';
import type { Light, MobilityPorts, Moves, StreetsData } from '@cityscape/mobility';
import type { QueryArgs } from '@cityscape/protocol';
import { CAPACITY_ROLES, type LineKind } from '@cityscape/world';
import { measureCity, type CityMeasurements } from '@cityscape/worldgen';
import type { Simulation } from './simulation.js';
import { unknownArguments } from './worker-host.js';

export type MapPoint = { readonly x: number; readonly y: number };

/** The answer to `city.map`. It never changes during a run. */
export type CityMap = {
  /** The two ends of each. */
  readonly footways: readonly (readonly [MapPoint, MapPoint])[];
  /** `type` is the id of the facility type in the `core` pack, and `people` is how many people it holds. A car park has `spaces` for cars instead. */
  readonly facilities: readonly { readonly type: string; readonly people: number; readonly spaces?: number; readonly footprint: readonly MapPoint[] }[];
  /** The streets for cars, from crossing to crossing. Only a generated city has them. */
  readonly streets: readonly { readonly path: readonly MapPoint[]; readonly main: boolean }[];
  /** How wide a road is, and the pavement on each side of it, in metres. Only of a generated city. */
  readonly widths?: { readonly mainRoad: number; readonly otherRoad: number; readonly pavement: number };
  /** The crossings with traffic lights, and for each of their streets the two ends of the zebra crossing and its direction. */
  readonly crossings: readonly { readonly streets: readonly { readonly zebra: readonly [MapPoint, MapPoint]; readonly direction: 0 | 1 }[] }[];
  /** The lines of public transport, the way there and back. */
  readonly lines: readonly { readonly kind: LineKind; readonly path: readonly MapPoint[]; readonly stops: readonly MapPoint[] }[];
  /** Every place where buses stop: the middle of the pavement where people wait, and the direction in which the buses drive on. `calls`: which lines stop here, at which of their stops. Only a generated city has them. */
  readonly busStops: readonly { readonly x: number; readonly y: number; readonly angle: number; readonly calls: readonly { readonly line: number; readonly stop: number }[] }[];
  /** The outlines of the building lots. The side between the first two points is the front, on a street. Only a generated city has them. */
  readonly lots: readonly (readonly MapPoint[])[];
  /** Only of a generated city. */
  readonly measurements?: CityMeasurements;
};

export type ParkedCar = { readonly space: number; readonly citizen: number; readonly comes?: true };

/** The answer to `city.now`. */
export type CityNow = {
  /** Game time in ms. */
  readonly now: number;
  /** Is today a holiday? */
  readonly holiday: boolean;
  readonly raining: boolean;
  /** `inside` is the number of people, `awake` how many of them do not sleep, `waiting` how many stand in the queue in front of it, and `cars` how many cars stand there. A car park says which citizen's car is in which space, or `comes` there. */
  readonly facilities: readonly { readonly open: boolean; readonly inside: number; readonly awake: number; readonly waiting: number; readonly cars: number; readonly parked?: readonly ParkedCar[] }[];
  /** Everybody on a journey or in a queue, those in buses, trains and cars included. `child` is there for small children only, and `umbrella` for those under one in the rain. */
  readonly travellers: readonly { readonly citizen: number; readonly x: number; readonly y: number; readonly child?: true; readonly umbrella?: true }[];
  /** Every bus and train on the road. `line` is a place in the lines of the map, `start` when its trip started, `late` in ms, and `riders` are citizens. */
  readonly vehicles: readonly { readonly line: number; readonly start: number; readonly x: number; readonly y: number; readonly late: number; readonly broken?: true; readonly riders: readonly number[] }[];
  /** What has happened in the city today, in the order in which it began: the id of the event type in the `core` pack, where, and from when until when, in game time in ms. `facility` is the building, if it is in one. */
  readonly events: readonly { readonly type: string; readonly facility?: number; readonly x: number; readonly y: number; readonly from: number; readonly until: number }[];
  /** Every fire engine on its way, or in front of a building. */
  readonly rescue: readonly { readonly x: number; readonly y: number }[];
  /** How many people wait at each stop of each line, in the order of the map. */
  readonly waiting: readonly (readonly number[])[];
  /** Who has green at each crossing of the map: the cars of a direction, people on foot, or nobody. */
  readonly lights: readonly Light[];
  /** Every car on the road, and the citizens in it, the driver first. `waits`: it stands at a crossing. */
  readonly cars: readonly { readonly x: number; readonly y: number; readonly waits: boolean; readonly people: readonly number[] }[];
};

/** The answer to `city.moves {since}`, with the `now` of the last answer, or 0 for everybody and everything. */
export type CityMoves = Moves;

/** The answer to `city.citizen {citizen}`. */
export type CityCitizen = Omit<CitizenState, 'household'> & {
  /** The facility they are in. Missing during a journey and in a queue. */
  readonly place?: number;
  /** The facility in front of which they wait. */
  readonly waitsAt?: number;
  /** The facility where their car stands, or `'road'` while they drive. Missing without a car: only the driver of a household has it. */
  readonly car?: number | 'road';
  /** The line that they ride on, wait for or walk to. */
  readonly line?: number;
  /** When they set off, for the journey they are on or the last one. Missing before the first one. */
  readonly began?: number;
  /** When they thought they would arrive, for the journey they are on or the last one. Missing before the first one. */
  readonly plannedArrival?: number;
  /** When they stood at the entrance. Missing on the way. */
  readonly actualArrival?: number;
  /** What the household has, in cents. */
  readonly money: number;
  /** What the household got and paid in the last full week, from payday to payday, in cents. */
  readonly week: LastWeek;
  /** Who of the family is on the way with them. */
  readonly company: readonly number[];
};

/** The answer to `city.money`, about the city itself, or with `{facility}` about a business: what it has, and its last full week, in cents. */
export type CityMoney = { readonly money: number; readonly week: LastWeek };

/** The answer to `city.stop {stop}`, with the place of the stop in the `busStops` of the map. */
export type CityStop = {
  /** For each of its `calls`: when the next bus should come by the timetable, in game time in ms. After the last one of a day, it is the first one of the next day. */
  readonly next: readonly number[];
};

/** The answer to a question, or a text that says what is wrong with its arguments. */
type Answer<T> = (sim: Simulation, args: QueryArgs) => T | string;

const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** The questions for `WorkerHostOptions.queries`. `pack` is the `core` pack of the run, and `streets` the section of the `cities` pack for a generated city. */
export function cityQueries(pack: { readonly sections: { readonly facilityTypes: readonly { readonly id: string }[] } }, streets?: StreetsData): {
  readonly 'city.map': Answer<CityMap>;
  readonly 'city.now': Answer<CityNow>;
  readonly 'city.moves': Answer<CityMoves>;
  readonly 'city.citizen': Answer<CityCitizen>;
  readonly 'city.money': Answer<CityMoney>;
  readonly 'city.stop': Answer<CityStop>;
} {
  const map = (sim: Simulation): CityMap => {
    const { world, config } = sim;
    if (world === undefined) throw new KernelError('state', 'this run has no world');
    const node = (n: number): MapPoint => ({ x: world.nodeX(n), y: world.nodeY(n) });
    const footways: [MapPoint, MapPoint][] = [];
    for (const a of upTo(world.nodeCount)) world.forEachNeighbour(a, (b) => a < b && footways.push([node(a), node(b)]));
    return {
      footways,
      facilities: upTo(world.facilityCount).map((f) => ({
        type: pack.sections.facilityTypes[world.facilityType(f)]!.id,
        people: CAPACITY_ROLES.reduce((sum, role) => sum + world.capacity(f, role), 0),
        ...(world.spaces(f) > 0 ? { spaces: world.spaces(f) } : {}),
        footprint: upTo(world.footprintPointCount(f)).map((i) => ({ x: world.footprintX(f, i), y: world.footprintY(f, i) })),
      })),
      streets: upTo(world.streetCount).map((street) => ({
        path: upTo(world.streetNodeCount(street)).map((i) => node(world.streetNode(street, i))),
        main: world.isMainStreet(street),
      })),
      ...(streets === undefined ? {} : { widths: { mainRoad: streets.road.mainStreet, otherRoad: streets.road.otherStreets, pavement: streets.pavement } }),
      crossings: sim.readPorts<MobilityPorts['read']>('mobility').crossings(),
      lines: upTo(world.lineCount).map((line) => ({
        kind: world.lineKind(line),
        path: upTo(world.linePointCount(line)).map((i) => ({ x: world.lineX(line, i), y: world.lineY(line, i) })),
        stops: upTo(world.stopCount(line)).map((stop) => node(world.stopNode(line, stop))),
      })),
      busStops: sim.readPorts<MobilityPorts['read']>('mobility').busStops(),
      lots: upTo(world.lotCount).map((lot) => upTo(world.lotPointCount(lot)).map((i) => ({ x: world.lotX(lot, i), y: world.lotY(lot, i) }))),
      ...(config.city === undefined ? {} : { measurements: measureCity(world, pack.sections.facilityTypes) }),
    };
  };

  const now = (sim: Simulation): CityNow => {
    const facilities = sim.readPorts<FacilitiesPorts['read']>('facilities');
    const mobility = sim.readPorts<MobilityPorts['read']>('mobility');
    const { count, isAwake, isChild } = sim.readPorts<CitizensPorts['read']>('citizens');
    const cars = mobility.cars();
    const vehicles = mobility.vehicles();
    /** By citizen. `positionOf` would look at every car for each of them. */
    const inside: (MapPoint | undefined)[] = [];
    for (const { x, y, people } of cars) for (const c of people) inside[c] = { x, y };
    for (const { x, y, riders } of vehicles) for (const c of riders) inside[c] = { x, y };
    const places = upTo(sim.world?.facilityCount ?? 0);
    const [awake, standing] = [places.map(() => 0), places.map(() => 0)];
    const parked = places.map((f): ParkedCar[] | undefined => (sim.world!.spaces(f) > 0 ? [] : undefined));
    for (let c = count() - 1; c >= 0; c--) {
      const [place, car] = [facilities.placeOf(c), mobility.carStands(c)];
      if (place !== undefined && isAwake(c)) awake[place]!++;
      const goal = car === undefined ? mobility.carComesTo(c) : undefined;
      if (goal !== undefined) parked[goal.facility]!.push({ space: goal.space, citizen: c, comes: true });
      if (car === undefined) continue;
      standing[car.facility]!++;
      if (car.space !== undefined) parked[car.facility]!.push({ space: car.space, citizen: c });
    }
    const events = sim.readPorts<CityEventsPorts['read']>('cityevents');
    const invitations = events.invitations();
    return {
      now: sim.now,
      raining: mobility.isRaining(),
      holiday: sim.clock.isHoliday(sim.clock.day),
      facilities: places.map((f) => ({
        open: facilities.isOpen(f),
        inside: CAPACITY_ROLES.reduce((sum, role) => sum + facilities.occupancy(f, role), 0),
        awake: awake[f]!,
        waiting: facilities.waiting(f),
        cars: standing[f]!,
        ...(parked[f] === undefined ? {} : { parked: parked[f] }),
      })),
      travellers: upTo(count()).flatMap((citizen) => {
        const position = inside[citizen] ?? mobility.positionOf(citizen);
        return position === undefined ? [] : [{ citizen, ...position, ...(isChild(citizen) ? { child: true as const } : {}), ...(mobility.isUnderUmbrella(citizen) ? { umbrella: true as const } : {}) }];
      }),
      vehicles,
      events: events.list().flatMap(({ type, at, begins, comes, ends }) => {
        // Nobody sees a breakdown before its bus is there, or an alarm before it begins. Everybody knows of a concert on its day.
        const from = 'facility' in at ? begins : (comes ?? Infinity);
        const known = invitations.some(({ facility, begins: later }) => 'facility' in at && at.facility === facility && later === begins);
        if ((from > sim.now && !known) || ends <= sim.clock.day * DAY) return [];
        const node = 'facility' in at ? sim.world!.entrance(at.facility, 0) : sim.world!.stopNode(at.line, at.stop);
        return [{ type, ...('facility' in at ? { facility: at.facility } : {}), x: sim.world!.nodeX(node), y: sim.world!.nodeY(node), from, until: ends }];
      }),
      rescue: mobility.rescue().map(({ x, y }) => ({ x, y })),
      waiting: mobility.waiting(),
      lights: mobility.lights(),
      cars,
    };
  };

  const citizen = (sim: Simulation, { citizen: c }: QueryArgs): CityCitizen | string => {
    const citizens = sim.readPorts<CitizensPorts['read']>('citizens');
    if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= citizens.count()) return `citizen must be a whole number below ${citizens.count()}`;
    const { household, ...state } = citizens.describe(c);
    const facilities = sim.readPorts<FacilitiesPorts['read']>('facilities');
    const { leaderOf, carOf, carStands, lineOf, journeyTimes } = sim.readPorts<MobilityPorts['read']>('mobility');
    const { balance, lastWeek } = sim.readPorts<EconomyPorts['read']>('economy');
    const leader = leaderOf(c) ?? c;
    const company = state.family.filter((m) => m === leader || leaderOf(m) === leader);
    const [place, waitsAt, car, line] = [facilities.placeOf(c), facilities.waitsAt(c), carStands(c)?.facility ?? carOf(c), lineOf(c)];
    return { ...state, ...(place === undefined ? {} : { place }), ...(waitsAt === undefined ? {} : { waitsAt }), ...(car === undefined ? {} : { car }), ...(line === undefined ? {} : { line }), ...journeyTimes(c), money: balance(household), week: lastWeek(household), company };
  };

  const money = (sim: Simulation, { facility }: QueryArgs): CityMoney | string => {
    const world = sim.world!;
    if (facility !== undefined && !(typeof facility === 'number' && Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount && world.capacity(facility, 'staff') > 0)) return 'facility must be the number of a building where people work';
    const { balance, week } = sim.readPorts<EconomyPorts['read']>('economy').accountOf(facility === undefined ? 'city' : { business: facility });
    return { money: balance, week };
  };

  return {
    'city.map': (sim, args) => unknownArguments(args, []) ?? map(sim),
    'city.now': (sim, args) => unknownArguments(args, []) ?? now(sim),
    'city.moves': (sim, args) => {
      const wrong = unknownArguments(args, ['since']);
      if (wrong !== undefined) return wrong;
      const { since } = args;
      if (typeof since !== 'number' || since < 0) return 'since must be 0 or the time of the last answer';
      return sim.readPorts<MobilityPorts['read']>('mobility').moves(since);
    },
    'city.citizen': (sim, args) => unknownArguments(args, ['citizen']) ?? citizen(sim, args),
    'city.money': (sim, args) => unknownArguments(args, ['facility']) ?? money(sim, args),
    'city.stop': (sim, args) => {
      const wrong = unknownArguments(args, ['stop']);
      if (wrong !== undefined) return wrong;
      const { busStops, nextAt } = sim.readPorts<MobilityPorts['read']>('mobility');
      const calls = typeof args['stop'] === 'number' ? busStops()[args['stop']]?.calls : undefined;
      return calls === undefined ? 'stop must be the place of a stop in the busStops of the map' : { next: calls.map(({ line, stop }) => nextAt(line, stop)) };
    },
  };
}
