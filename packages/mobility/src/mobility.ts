/**
 * The mobility domain (PHASE_1_ARCHITECTURE.md §5.2, §7.1, §7.2; ADR-035): it takes people from one
 * facility to another, on foot, by bus and train, or by car. Cars and buses wait for each other at crossings (PHASE_4_PLAN.md §5.1, ADR-040, ADR-041).
 *
 * Somebody on a journey belongs to this domain from `start` until `enter` lets them in, and to
 * `facilities` otherwise, so everybody is always in exactly one place.
 */
import { commandKinds, CORE_PACK_ID, DOMAIN_ORDER, eventKinds, messageKinds, type DomainModule, type DomainScheduler, type MessageSender } from '@cityscape/contracts';
import type { CityEventsMessages, CityEventsPorts } from '@cityscape/cityevents/ports';
import type { FacilitiesPorts } from '@cityscape/facilities/ports';
import { DAY, defineSchema, dmath, KernelError, MINUTE, requireRange, simTime, type Duration, type SimTime, type Table } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { createDrives, trafficSchema, type Drives, type TrafficData } from './drive.js';
import { armTo, createJunctions, createLights, stopsByArm, streetsSchema, type Junction } from './junctions.js';
import { busSchema, createLines, transportSchema, type Line, type TransportData } from './lines.js';
import { atTime, createPavement, doorsOf, inFrontOfDoors, stopBeside, type Place, type Zebra } from './pavement.js';
import { createRain, hasUmbrella, HURRIES, LOOKS_FOR_ROOF, metresAt, WALKS } from './rain.js';
import { createDiary, timed, type Diary, type MovingState, type MovingThing } from './moves.js';
import type { Light, MobilityMessages, MobilityPorts } from './ports.js';
import { createParking, type Parking } from './parking.js';
import { createRescue, RESCUE, type Rescue } from './rescue.js';
import { createRoutes, pointAlong, walkingTime, type Route, type Routes } from './route.js';
import { createTraffic, placesOf, type Moving, type Traffic } from './traffic.js';
import { createVehicles, VEHICLE, type VehicleEvent, type Vehicles } from './vehicles.js';
import { createWays, type Way } from './ways.js';

const NAME = 'mobility';

const [NONE, WALK, ARRIVED, WAIT, RIDE, ALONG, TO_CAR, DRIVE] = [0, 1, 2, 3, 4, 5, 6, 7];
/**
 * One row per traveller, at its index. `leg` is NONE off a journey. On the way to `facility` it is WALK,
 * WAIT at a stop, RIDE on a bus or a train, on foot TO_CAR, DRIVE, or ARRIVED at the entrance. It is ALONG for a companion until they arrive: then the row
 * of their `leader` says where they are. `next` is 0 or the index + 1 of the next companion, in a list that begins at the leader.
 *
 * `start` and `end` are the times of the last walk, between the two nodes. Its path is not stored: the
 * world never changes, so the nodes always give the same one. In a world with streets, it also depends on the place where it began, `origin`: a facility, or the number of
 * facilities + the number of a stop, counted over all lines. Until somebody gets off, `board` and
 * `alight` are the stops of their ride on `line`; `alight` is 0 without a ride ahead, because nobody gets off at the
 * first stop. `vehicle` is the row of the bus or train they ride on.
 *
 * When the rain starts or stops, a new piece of the same walk begins: `start` is then that moment, `done` is how many metres are behind them, and `pace` is
 * how they go on, as in `rain.ts`. Until when they stand under a roof follows from these three.
 *
 * A drive goes from `fromNode` to `toNode`, one piece of a street after the other. The car leaves at `start`, after getting in or
 * waiting at the crossing, and is there at `end`, on the last piece with the time for parking. It came to `fromNode`
 * from `cameFrom`.
 *
 * `ticket` is 1 from the first boarding on, also for a companion. `began` is when they set off, `planned` when they thought then that they would arrive, and `arrived` when they did, 0 until then.
 * All four are for the whole journey, so they stay when somebody sets off again from a stop to the same place. Before the first journey, `planned` is 0.
 */
const JOURNEY = defineSchema({
  name: 'journey',
  version: 9,
  columns: { leg: 'u8', facility: 'u32', fromNode: 'u32', toNode: 'u32', start: 'f64', end: 'f64', board: 'u32', alight: 'u32', line: 'u32', vehicle: 'u32', leader: 'u32', next: 'u32', cameFrom: 'u32', origin: 'u32', done: 'f64', pace: 'u8', ticket: 'u8', began: 'f64', planned: 'f64', arrived: 'f64' },
} as const);

const [NO_CAR, ON_ROAD, AT] = [0, 1, 2];
/**
 * One row per traveller, at its index. `place`: NO_CAR, ON_ROAD while they drive, or AT + the facility for which it is parked. `park` is 0 or the facility + 1 of the car
 * park where its space is, and `space` the number of the space there. Without a space, it stands at `place` itself. From the start of a journey by car,
 * `nextPark` and `nextSpace` are kept for it at the goal, and when it drives off, they become `park` and `space`.
 */
const CAR = defineSchema({ name: 'car', version: 2, columns: { place: 'u32', park: 'u32', space: 'u32', nextPark: 'u32', nextSpace: 'u32' } } as const);
/** One row for each line of cars, which is each street at each crossing: from when on the next car can pass. */
const CROSSING = defineSchema({ name: 'crossing', version: 2, columns: { free: 'f64' } } as const);

/** One row: does it rain? */
const WEATHER = defineSchema({ name: 'weather', version: 1, columns: { raining: 'u8' } } as const);

/** The rain starts or stops. */
export type SetRain = { readonly k: 'setRain'; readonly raining: boolean };
const COMMANDS = commandKinds(NAME, ['setRain']);

/** `carComes`: the traveller `target` reaches the next point of their drive. Then come those of `VehicleEvent`. `rescueComes`: the fire engine `target` reaches the next point of its way. */
const EVENTS = eventKinds(NAME, { walkEnds: 6001, carComes: 6003, start: 6002, comes: 6004, opens: 6005, leaves: 6006, rescueComes: 6007 });
const VEHICLE_EVENTS: readonly VehicleEvent[] = ['start', 'comes', 'opens', 'leaves'];
const MESSAGES = messageKinds<MobilityMessages>()(NAME, ['journeyArrived', 'boardingDenied', 'boarded']);

export function createMobility(): DomainModule {
  let world!: WorldView;
  let routes!: Routes;
  let journeys!: Table<typeof JOURNEY, string>;
  let facilities!: FacilitiesPorts;
  let events!: CityEventsPorts;
  let messages!: MessageSender<MobilityMessages>;
  let now!: () => SimTime;
  let scheduler!: DomainScheduler;
  let transport!: TransportData;
  let lines!: Line[];
  let vehicles!: Vehicles;
  /** Only in a world with streets and a rescue station. */
  let rescue: () => Rescue | undefined = () => undefined;
  let bestWay!: ReturnType<typeof createWays>;
  let traffic!: TrafficData;
  let drives!: Drives;
  /** Only in a world with streets. */
  let streets: Traffic | undefined;
  /** How many times longer than on empty streets without lights people expect a drive to take. */
  let expectedDrive = 1;
  let cars!: Table<typeof CAR, string>;
  let parking!: Parking;
  let crossings!: Table<typeof CROSSING, string>;
  let vehicleTable!: Table<typeof VEHICLE, string>;
  /** How long people expect to walk, with the waits at the lights if there are any. */
  let expectedWalk!: (metres: number) => Duration;
  /** The points of a walk between two places with their times, in a world with streets. Without `done` and `pace`, it is the whole one at the usual speed. */
  let pavement: ((nodes: readonly number[], origin: number, goal: number, start: number, done?: number, pace?: number) => number[]) | undefined;
  let weather!: Table<typeof WEATHER, string>;
  /** In a world with streets: where people go in at each facility, and then where they wait at each stop. */
  let places: readonly Place[] = [];
  /** For each of them, how long its stairs take, in ms. Only the platforms of trains have some. */
  let stairs: readonly number[] = [];
  /** The points of the last walk of each traveller, for `positionOf`. Not saved: after loading, they are calculated again. */
  const walks: (number[] | undefined)[] = [];
  /** The nodes with traffic lights, and who has green at one of them now. */
  let lit: { readonly nodes: readonly number[]; readonly junctions: readonly Junction[]; readonly at: (node: number) => Light } | undefined;

  let diary!: Diary;

  /** The nodes of each facility's entrances. */
  let entranceNodes!: readonly (readonly number[])[];

  const entrances = (facility: number): readonly number[] => {
    requireRange(Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount, `no facility ${facility}`);
    return entranceNodes[facility]!;
  };
  const get = (traveller: number, column: keyof (typeof JOURNEY)['columns']): number => journeys.view().col(column).get(traveller);
  const legOf = (traveller: number): number => (traveller < journeys.count ? get(traveller, 'leg') : NONE);
  const today = (): number => Math.floor(now() / DAY);

  /** Who travels with them, in the order of `start`. */
  const companionsOf = (leader: number): number[] => {
    const out: number[] = [];
    for (let t = get(leader, 'next') - 1; t >= 0; t = get(t, 'next') - 1) out.push(t);
    return out;
  };
  const standsAt = (traveller: number): number | undefined => (legOf(traveller) === ARRIVED ? get(traveller, 'facility') : undefined);

  /** The nodes from which the traveller can set off to the facility. Throws if they cannot. */
  const startsOf = (traveller: number, to: number): readonly number[] => {
    requireRange(Number.isInteger(to) && to >= 0 && to < world.facilityCount, `no facility ${to}`);
    const wrong = (why: string): never => {
      throw new KernelError('state', `traveller ${traveller} cannot set off to facility ${to}: ${why}`);
    };
    const inside = facilities.read.placeOf(traveller);
    const leg = legOf(traveller);
    if (![NONE, WAIT, ARRIVED].includes(leg)) wrong('still on the way');
    if (inside === undefined && leg === NONE) wrong('they are nowhere');
    if (to === inside || (leg === ARRIVED && to === get(traveller, 'facility'))) wrong('already there');
    return inside === undefined ? [get(traveller, 'toNode')] : entrances(inside);
  };
  /** The number of a stop as a place. */
  const stopPlace = (line: number, stop: number): number => lines.slice(0, line).reduce((sum, { stops }) => sum + stops.length, world.facilityCount) + stop;
  const isRaining = (): boolean => weather.view().col('raining').get(0) === 1;
  /** How long the stairs of a stop take. Whoever is on them walks no metre in the meantime. */
  const stairsOf = (place: number): number => stairs[place] ?? 0;
  /** From when on the traveller can walk: whoever waits on a platform comes down first. */
  const isDownAt = (traveller: number): number => now() + (legOf(traveller) === WAIT ? stairsOf(stopPlace(get(traveller, 'line'), get(traveller, 'board'))) : 0);
  /** When a walk ends that goes on now. */
  const endOf = (line: readonly number[]): SimTime => simTime(Math.max(now() + 1, Math.ceil(line.at(-1)!)));
  const walk = (traveller: number, starts: readonly number[], ends: readonly number[], origin: number, goal: number): void => {
    const { nodes, length } = routes.find(starts, ends);
    const pace = isRaining() && !hasUmbrella(traveller) ? HURRIES : WALKS;
    walks[traveller] = pavement?.(nodes, origin, goal, now(), 0, pace);
    const end = pavement === undefined ? simTime(now() + walkingTime(length)) : endOf(walks[traveller]!);
    journeys.col('done')[traveller] = 0;
    journeys.col('pace')[traveller] = pace;
    journeys.col('origin')[traveller] = origin;
    journeys.col('leg')[traveller] = WALK;
    journeys.col('fromNode')[traveller] = nodes[0]!;
    journeys.col('toNode')[traveller] = nodes.at(-1)!;
    journeys.col('start')[traveller] = now();
    journeys.col('end')[traveller] = end;
    scheduler.schedule(end, EVENTS.ids.walkEnds, traveller);
    tell(traveller);
  };
  /** Walks from the place `origin` to the first stop of the way, or without one to the facility `goal`. */
  const walkFor = (traveller: number, starts: readonly number[], origin: number, goal: number, way: Way | undefined): void => {
    journeys.col('line')[traveller] = way?.line ?? 0;
    journeys.col('board')[traveller] = way?.board ?? 0;
    journeys.col('alight')[traveller] = way?.alight ?? 0;
    if (way) walk(traveller, starts, [lines[way.line]!.stops[way.board]!], origin, stopPlace(way.line, way.board));
    else walk(traveller, starts, entrances(goal), origin, goal);
  };
  /** They stand at an entrance of the facility to which they were on the way, and from here on, everybody is on their own. */
  const arrive = (traveller: number): void => {
    const facility = get(traveller, 'facility');
    for (const t of [...companionsOf(traveller), traveller]) {
      for (const column of ['facility', 'fromNode', 'toNode', 'start', 'end'] as const) journeys.col(column)[t] = get(traveller, column);
      journeys.col('leg')[t] = ARRIVED;
      journeys.col('next')[t] = 0;
      journeys.col('arrived')[t] = now();
      if (diary.isOpen()) diary.write(statesOf(t));
      messages.send('journeyArrived', { traveller: t, facility, began: get(t, 'began'), plannedArrival: get(t, 'planned'), actualArrival: now() });
    }
  };

  /** Where the car stands; `undefined` for none, or one on the road. */
  const carPlace = (traveller: number): number | undefined => {
    const place = traveller < cars.count ? cars.view().col('place').get(traveller) : NO_CAR;
    return place >= AT ? place - AT : undefined;
  };
  const carCell = (traveller: number, column: keyof (typeof CAR)['columns']): number => cars.view().col(column).get(traveller);
  /** Where the car itself stands, or will stand after the drive: in a car park, or at the building. */
  const standsIn = (traveller: number): number => (carCell(traveller, 'park') > 0 ? carCell(traveller, 'park') - 1 : (carPlace(traveller) ?? get(traveller, 'facility')));
  /** Cars use the first entrance of a building. */
  const gate = (facility: number): number => world.entrance(facility, 0);
  /** From getting in until the car is parked, as people expect it. */
  const driveTime = (from: number, to: number): Duration => (traffic.getIn * MINUTE + Math.ceil(drives.time(gate(from), gate(to)) * expectedDrive) + traffic.park * MINUTE) as Duration;
  /** The walk between a car and the building for which it is parked. */
  const walkBetween = (a: number, b: number): number => (a === b ? 0 : expectedWalk(routes.length(entrances(a), entrances(b))));
  /** Walks to the car, from where the traveller is, and drives to the free space nearest to `to`. */
  const wayByCar = (traveller: number, starts: readonly number[], car: number, to: number): Duration => {
    const [from, goal] = [standsIn(traveller), parking.nearest(to)?.park ?? to];
    return ((from === car && car === whereIs(traveller) ? 0 : expectedWalk(routes.length(starts, entrances(from)))) + driveTime(from, goal) + walkBetween(goal, to)) as Duration;
  };
  /** Where the car stands that the traveller can take to the facility. */
  const carTo = (traveller: number, to: number): number | undefined => {
    const place = carPlace(traveller);
    return place === to ? undefined : place;
  };
  /** All spaces that somebody has, or has kept. */
  const takenSpaces = (): (readonly [park: number, space: number])[] => {
    const out: (readonly [number, number])[] = [];
    for (let t = 0; t < cars.count; t++) for (const [park, space] of [['park', 'space'], ['nextPark', 'nextSpace']] as const) if (carCell(t, park) > 0) out.push([carCell(t, park) - 1, carCell(t, space)]);
    return out;
  };
  const whereIs = (traveller: number): number | undefined => facilities.read.placeOf(traveller) ?? standsAt(traveller);
  /** The next piece of the drive: the car leaves `from` at `start`. */
  const drive = (traveller: number, from: number, start: number): void => {
    const to = gate(standsIn(traveller));
    const { node, time } = drives.next(from, to);
    const end = simTime(start + time + (node === to ? traffic.park * MINUTE : 0));
    journeys.col('leg')[traveller] = DRIVE;
    journeys.col('fromNode')[traveller] = from;
    journeys.col('toNode')[traveller] = node;
    journeys.col('start')[traveller] = start;
    journeys.col('end')[traveller] = end;
    scheduler.schedule(end, EVENTS.ids.carComes, traveller);
    if (diary.isOpen()) diary.write(carStates(traveller));
  };
  const getIn = (traveller: number): void => {
    const from = gate(standsIn(traveller));
    if (carCell(traveller, 'park') > 0) parking.free(carCell(traveller, 'park') - 1, carCell(traveller, 'space'));
    cars.col('place')[traveller] = ON_ROAD;
    [cars.col('park')[traveller], cars.col('space')[traveller]] = [carCell(traveller, 'nextPark'), carCell(traveller, 'nextSpace')];
    [cars.col('nextPark')[traveller], cars.col('nextSpace')[traveller]] = [0, 0];
    journeys.col('cameFrom')[traveller] = from;
    drive(traveller, from, now() + traffic.getIn * MINUTE);
    tell(traveller);
  };
  /** The car is at a crossing and passes it as soon as it may, or it is parked at the end of the drive. */
  const carComes = (traveller: number): void => {
    const node = get(traveller, 'toNode');
    if (drives.crossingAt(node) === undefined) {
      const facility = get(traveller, 'facility');
      const stands = standsIn(traveller);
      cars.col('place')[traveller] = AT + facility;
      if (diary.isOpen()) diary.write([{ kind: 'car', id: traveller, from: now(), does: 'ends', facility: stands }]);
      if (stands === facility) arrive(traveller);
      else walkFor(traveller, entrances(stands), stands, facility, undefined);
      return;
    }
    const from = get(traveller, 'fromNode');
    const { node: next } = drives.next(node, gate(standsIn(traveller)));
    journeys.col('cameFrom')[traveller] = from;
    drive(traveller, node, streets!.pass(from, node, next, now()));
  };
  /** Every car, and every bus and train, with the place where it is. */
  const onRoad = (): { cars: ReturnType<MobilityPorts['read']['cars']>; vehicles: { vehicle: number; x: number; y: number }[] } => {
    const cars = withLeg(DRIVE).map((driver) => {
      const [cameFrom, from, to, start, end] = [get(driver, 'cameFrom'), get(driver, 'fromNode'), get(driver, 'toNode'), get(driver, 'start'), get(driver, 'end')];
      const waits = now() < start && drives.crossingAt(from) !== undefined;
      const joinsLine = drives.crossingAt(to) !== undefined;
      const driving = end - start - (joinsLine ? 0 : traffic.park * MINUTE);
      const moving: Moving = waits
        ? { waitsIn: streets!.lineAt(cameFrom, from), since: start }
        : { way: streets!.way(cameFrom, from, to), part: driving === 0 ? 0 : Math.max(0, Math.min(1, (now() - start) / driving)), ...(joinsLine ? { joins: streets!.lineAt(from, to), at: end } : {}) };
      return { waits, people: [driver, ...companionsOf(driver)], moving };
    });
    const pictures = vehicles.all().map((vehicle) => ({ vehicle, picture: vehicles.picture(vehicle) }));
    const onStreets = pictures.flatMap(({ vehicle, picture }) => ('x' in picture ? [] : [{ vehicle, picture }]));
    const places = placesOf([...cars.map((car) => car.moving), ...onStreets.map(({ picture }) => picture)]);
    return {
      cars: cars.map(({ waits, people }, i) => ({ ...places[i]!, waits, people })),
      vehicles: pictures.map(({ vehicle, picture }) => ({ vehicle, ...('x' in picture ? picture : places[cars.length + onStreets.findIndex((v) => v.vehicle === vehicle)]!) })),
    };
  };
  /** The points of the last walk with their times. */
  const walkOf = (traveller: number, goal: number): readonly number[] => {
    const [start, end] = [get(traveller, 'start'), get(traveller, 'end')];
    const { nodes } = routes.find([get(traveller, 'fromNode')], [get(traveller, 'toNode')]);
    if (pavement !== undefined) return pavement(nodes, get(traveller, 'origin'), goal, start, get(traveller, 'done'), get(traveller, 'pace'));
    return timed(nodes.map((node) => ({ x: world.nodeX(node), y: world.nodeY(node) })), start, end);
  };
  const lineOf = (traveller: number): readonly number[] => (walks[traveller] ??= walkOf(traveller, goalOf(traveller)) as number[]);
  /** Everybody on foot without an umbrella goes on in another way (PHASE_6_PLAN.md §5.4). Without streets, rain is only a look. */
  const setRain = (raining: boolean): void => {
    if (raining === isRaining()) return;
    weather.col('raining')[0] = raining ? 1 : 0;
    if (pavement === undefined) return;
    for (let t = 0; t < journeys.count; t++) {
      if (![WALK, TO_CAR].includes(get(t, 'leg')) || hasUmbrella(t) || get(t, 'end') <= now()) continue;
      // On the stairs of a station, nobody gets wet.
      if ((get(t, 'done') === 0 && now() < get(t, 'start') + stairsOf(get(t, 'origin'))) || now() >= get(t, 'end') - stairsOf(goalOf(t))) continue;
      const done = get(t, 'done') + metresAt(lineOf(t), now());
      journeys.col('start')[t] = now();
      journeys.col('done')[t] = done;
      journeys.col('pace')[t] = raining ? LOOKS_FOR_ROOF : WALKS;
      walks[t] = walkOf(t, goalOf(t)) as number[];
      const end = endOf(walks[t]!);
      journeys.col('end')[t] = end;
      // The event of the earlier end finds that this is not the end any more.
      scheduler.schedule(end, EVENTS.ids.walkEnds, t);
      tell(t);
    }
  };
  /** Somebody has come to the end of their walk. */
  const walkEnds = (traveller: number): void => {
    if (legOf(traveller) === TO_CAR) return getIn(traveller);
    if (get(traveller, 'alight') === 0) return arrive(traveller);
    journeys.col('leg')[traveller] = WAIT;
    if (diary.isOpen()) diary.write(statesOf(traveller));
    leaveIfNothingComes(traveller);
  };
  /** Because of the rain, somebody can come to a stop too late for the last one of the day. */
  const leaveIfNothingComes = (traveller: number): void => {
    if (!stillComes(get(traveller, 'line'), get(traveller, 'board'))) messages.send('boardingDenied', { traveller, facility: get(traveller, 'facility') });
  };
  /** Does a bus or a train come to this stop today? */
  const stillComes = (line: number, stop: number): boolean =>
    lines[line]!.timetable.nextTrip(today(), stop, now()) !== undefined || vehicles.all().some((v) => vehicles.lineOf(v) === line && vehicles.nextStop(v) <= stop);
  /** Where the last walk goes, as a place. */
  const goalOf = (traveller: number): number => {
    const leg = legOf(traveller);
    if (leg === TO_CAR) return standsIn(traveller);
    return leg !== ARRIVED && get(traveller, 'alight') > 0 ? stopPlace(get(traveller, 'line'), get(traveller, 'board')) : get(traveller, 'facility');
  };
  const vehicleThing = (vehicle: number): MovingThing => {
    const line = vehicles.lineOf(vehicle);
    return { kind: lines[line]!.kind, id: vehicleTable.view().col('start').get(vehicle) * lines.length + line };
  };
  /** What somebody does now, for `city.moves`. Since when somebody rides or drives is not known, so it is since now. */
  const statesOf = (traveller: number): MovingState[] => {
    const leader = legOf(traveller) === ALONG ? get(traveller, 'leader') : traveller;
    const who = { kind: 'person', id: traveller, ...(hasUmbrella(leader) ? ({ umbrella: true } as const) : {}) } as const;
    const leg = legOf(leader);
    if (leg === RIDE) return [{ ...who, from: now(), does: 'comes along', with: vehicleThing(get(leader, 'vehicle')) }];
    if (leg === DRIVE) return [{ ...who, from: now(), does: 'comes along', with: { kind: 'car', id: leader } }];
    if (leader !== traveller) return [{ ...who, from: now(), does: 'comes along', with: { kind: 'person', id: leader } }];
    const goal = goalOf(traveller);
    if (leg === WALK || leg === TO_CAR) return [{ ...who, from: get(traveller, 'start'), does: 'moves', line: lineOf(traveller) }];
    const node = get(traveller, 'toNode');
    const { x, y } = pavement === undefined ? { x: world.nodeX(node), y: world.nodeY(node) } : places[goal]!;
    return [{ ...who, from: get(traveller, 'end'), does: 'waits', x, y, at: leg === WAIT ? { line: get(traveller, 'line'), stop: get(traveller, 'board') } : { facility: goal } }];
  };
  /** Somebody and those who come along do something else now. */
  const tell = (traveller: number): void => {
    if (diary.isOpen()) for (const t of [traveller, ...companionsOf(traveller)]) diary.write(statesOf(t));
  };
  /** The present piece of a drive, with getting in before the first one, and parking after the last one. */
  const carStates = (driver: number): MovingState[] => {
    const [cameFrom, from, to, start, end] = [get(driver, 'cameFrom'), get(driver, 'fromNode'), get(driver, 'toNode'), get(driver, 'start'), get(driver, 'end')];
    const parks = drives.crossingAt(to) === undefined ? traffic.park * MINUTE : 0;
    const line = timed(streets!.way(cameFrom, from, to), start, end - parks);
    if (parks > 0) line.push(...line.slice(-3, -1), end);
    const begins = cameFrom === from ? start - traffic.getIn * MINUTE : start;
    if (begins < start) line.unshift(...line.slice(0, 2), begins);
    return [{ kind: 'car', id: driver, from: begins, does: 'moves', line }];
  };
  const vehicleStates = (vehicle: number): MovingState[] => {
    const { from, line } = vehicles.move(vehicle);
    return [{ ...vehicleThing(vehicle), ...(vehicles.isBroken(vehicle) ? { broken: true as const } : {}), from, does: 'moves', line }];
  };
  /** Whoever waits at a crossing already stands there. */
  const standing = (thing: MovingThing, way: readonly { readonly x: number; readonly y: number }[]): MovingState => ({ ...thing, from: now(), does: 'moves', line: timed(way.slice(-2), now(), now()) });
  /** Everybody and everything outside of the buildings. */
  const allStates = (): MovingState[] => {
    const states: MovingState[] = [];
    for (let t = 0; t < journeys.count; t++) {
      const leg = get(t, 'leg');
      if (leg === NONE) continue;
      states.push(...statesOf(t));
      if (leg !== DRIVE) continue;
      const [cameFrom, from] = [get(t, 'cameFrom'), get(t, 'fromNode')];
      if (now() < get(t, 'start') && cameFrom !== from) states.push(standing({ kind: 'car', id: t }, streets!.lineAt(cameFrom, from).way));
      states.push(...carStates(t));
    }
    for (const vehicle of vehicles.all()) {
      const { waitsAt } = vehicles.move(vehicle);
      if (waitsAt !== undefined) states.push(standing(vehicleThing(vehicle), waitsAt));
      states.push(...vehicleStates(vehicle));
    }
    states.push(...(rescue()?.states() ?? []));
    return states;
  };

  /** Travellers with this leg, in the order of their index. */
  const withLeg = (leg: number): number[] => {
    const out: number[] = [];
    const legs = journeys.view().col('leg');
    for (let t = 0; t < journeys.count; t++) if (legs.get(t) === leg) out.push(t);
    return out;
  };

  const breaksDown = (line: number, stop: number, opens: number): SimTime | undefined => {
    const event = events.read.waitingAt('busOutOfService', line, stop, opens);
    return event === undefined ? undefined : events.request.vehicleComes(event, opens);
  };
  /** The trip of a broken bus ends at `stop`: nobody gets on, and whoever waits on the rest of its way for the last one of the day hears that nothing comes. */
  const tellThoseWhoWait = (line: number, stop: number): void => {
    for (const t of withLeg(WAIT)) if (get(t, 'line') === line && get(t, 'board') >= stop) leaveIfNothingComes(t);
  };
  /** A vehicle opens its doors: people get off, others get on while there is room, and the rest hear that it is full. All get off a broken one, and look for another way. */
  const stopAt = (vehicle: number, line: number, stop: number): void => {
    const [aboard, queue, justCame]: [number[], number[], number[]] = [[], [], []];
    const rows = journeys.view();
    const [legs, ends, lineOf, boards, on] = [rows.col('leg'), rows.col('end'), rows.col('line'), rows.col('board'), rows.col('vehicle')];
    for (let t = 0; t < journeys.count; t++) {
      const leg = legs.get(t);
      if (leg === RIDE && on.get(t) === vehicle) aboard.push(t);
      // Who comes in the same moment takes the next one.
      else if (leg === WAIT && lineOf.get(t) === line && boards.get(t) === stop) (ends.get(t) < now() ? queue : justCame).push(t);
    }
    const leaving = aboard.filter((t) => vehicles.isBroken(vehicle) || get(t, 'alight') === stop);
    const here = [lines[line]!.stops[stop]!];
    for (const t of leaving) {
      // They look again: this vehicle can be late, or there is another line to take.
      const doors = entrances(get(t, 'facility'));
      const way = bestWay(here, doors, now() + stairsOf(stopPlace(line, stop)));
      walkFor(t, here, stopPlace(line, stop), get(t, 'facility'), way !== undefined && way.time < expectedWalk(routes.length(here, doors)) ? way : undefined);
    }
    if (vehicles.isBroken(vehicle)) return tellThoseWhoWait(line, stop);
    queue.sort((a, b) => get(a, 'end') - get(b, 'end') || a - b);
    const seats = (travellers: readonly number[]): number => travellers.reduce((sum, t) => sum + 1 + companionsOf(t).length, 0);
    let room = lines[line]!.capacity - (seats(aboard) - seats(leaving));
    queue.forEach((t) => {
      if (seats([t]) <= room) {
        room -= seats([t]);
        journeys.col('leg')[t] = RIDE;
        journeys.col('vehicle')[t] = vehicle;
        for (const rider of [t, ...companionsOf(t)]) {
          if (get(rider, 'ticket') === 1) continue;
          journeys.col('ticket')[rider] = 1;
          messages.send('boarded', { traveller: rider, line });
        }
        tell(t);
      } else messages.send('boardingDenied', { traveller: t, facility: get(t, 'facility') });
    });
    justCame.forEach(leaveIfNothingComes);
  };

  const positionOf: MobilityPorts['read']['positionOf'] = (traveller) => {
    const leg = legOf(traveller);
    if (leg === NONE) return undefined;
    if (leg === ALONG) return positionOf(get(traveller, 'leader'));
    if (leg === RIDE || leg === DRIVE) {
      const { cars, vehicles } = onRoad();
      const { x, y } = leg === DRIVE ? cars.find(({ people }) => people[0] === traveller)! : vehicles.find(({ vehicle }) => vehicle === get(traveller, 'vehicle'))!;
      return { x, y };
    }
    const [start, end] = [get(traveller, 'start'), get(traveller, 'end')];
    const goal = goalOf(traveller);
    if (pavement !== undefined && (leg === ARRIVED || leg === WAIT)) return { x: places[goal]!.x, y: places[goal]!.y };
    if (pavement !== undefined) return atTime(lineOf(traveller), now());
    const way: Route = routes.find([get(traveller, 'fromNode')], [get(traveller, 'toNode')]);
    return pointAlong(world, way, way.length * Math.min(1, (now() - start) / (end - start)));
  };

  const read: MobilityPorts['read'] = {
    walkTime: (from, to) => {
      const [starts, ends] = [entrances(from), entrances(to)];
      return from === to ? (0 as Duration) : expectedWalk(routes.length(starts, ends));
    },
    options: (traveller, to) => {
      const [starts, ends] = [startsOf(traveller, to), entrances(to)];
      const down = isDownAt(traveller) - now();
      const walk = (down + expectedWalk(routes.length(starts, ends))) as Duration;
      // A shorter walk cannot save enough.
      const mustSave = Math.max(1, transport.mustSave * MINUTE);
      const ride = walk > mustSave ? bestWay(starts, ends, now() + down) : undefined;
      const car = carTo(traveller, to);
      return { walk, ...(ride && walk - down - ride.time >= mustSave ? { ride: (down + ride.time) as Duration } : {}), ...(car === undefined ? {} : { drive: wayByCar(traveller, starts, car, to) }) };
    },
    driveTime: (from, to) => (from === to ? (0 as Duration) : ((parking.usualWalk(from) + driveTime(from, to) + parking.usualWalk(to)) as Duration)),
    carOf: (traveller) => (traveller < cars.count && cars.view().col('place').get(traveller) === ON_ROAD ? 'road' : carPlace(traveller)),
    carStands: (traveller) => (carPlace(traveller) === undefined ? undefined : carCell(traveller, 'park') > 0 ? { facility: carCell(traveller, 'park') - 1, space: carCell(traveller, 'space') } : { facility: carPlace(traveller)! }),
    carComesTo: (traveller) => (traveller < cars.count && cars.view().col('place').get(traveller) === ON_ROAD && carCell(traveller, 'park') > 0 ? { facility: carCell(traveller, 'park') - 1, space: carCell(traveller, 'space') } : undefined),
    cars: () => onRoad().cars,
    moves: (since) => {
      const states = diary.since(since);
      return { now: now(), raining: isRaining(), complete: states === undefined, states: states ?? allStates() };
    },
    positionOf,
    standsAt,
    journeyTimes: (traveller) => {
      const planned = traveller < journeys.count ? get(traveller, 'planned') : 0;
      const arrived = planned === 0 ? 0 : get(traveller, 'arrived');
      return planned === 0 ? undefined : { began: get(traveller, 'began'), plannedArrival: planned, ...(arrived === 0 ? {} : { actualArrival: arrived }) };
    },
    lineOf: (traveller) => {
      const leader = legOf(traveller) === ALONG ? get(traveller, 'leader') : traveller;
      return [WALK, WAIT, RIDE].includes(legOf(leader)) && get(leader, 'alight') > 0 ? get(leader, 'line') : undefined;
    },
    waiting: () => {
      const stops = lines.map(({ stops: { length } }) => Array.from({ length }, () => 0));
      for (const t of withLeg(WAIT)) stops[get(t, 'line')]![get(t, 'board')]! += 1 + companionsOf(t).length;
      return stops;
    },
    rescue: () => rescue()?.all() ?? [],
    busStops: () =>
      lit === undefined
        ? []
        : [...stopsByArm(world).values()].map(({ node, to, calls }) => {
            const { stand } = lit!.junctions[node]!.arms[armTo(lit!.junctions[node]!, to)]!;
            const { x, y } = places![stopPlace(calls[0]!.line, calls[0]!.stop)]!;
            return { x, y, angle: dmath.atan2(stand.y, stand.x), calls };
          }),
    nextAt: (line, stop) => {
      const { nextTrip, timeAt } = lines[line]!.timetable;
      const trip = nextTrip(today(), stop, now());
      return trip === undefined ? timeAt(today() + 1, 0, stop) : timeAt(today(), trip, stop);
    },
    crossings: () => (lit?.nodes ?? []).map((node) => ({ streets: lit!.junctions[node]!.arms.map(({ left, right, phase }) => ({ zebra: [left, right] as const, direction: phase })) })),
    lights: () => (lit?.nodes ?? []).map((node) => lit!.at(node)),
    leaderOf: (traveller) => (legOf(traveller) === ALONG ? get(traveller, 'leader') : undefined),
    isRaining,
    isUnderUmbrella: (traveller) => isRaining() && hasUmbrella(legOf(traveller) === ALONG ? get(traveller, 'leader') : traveller),
    vehicles: () => {
      const riders: number[][] = [];
      for (const t of withLeg(RIDE)) (riders[get(t, 'vehicle')] ??= []).push(t, ...companionsOf(t));
      const rows = vehicleTable.view();
      return onRoad().vehicles.map(({ vehicle, x, y }) => ({ line: vehicles.lineOf(vehicle), start: rows.col('start').get(vehicle), x, y, late: rows.col('late').get(vehicle), ...(vehicles.isBroken(vehicle) ? { broken: true as const } : {}), riders: riders[vehicle] ?? [] }));
    },
  };
  const request: MobilityPorts['request'] = {
    goOutside: (traveller) => {
      const facility = facilities.read.placeOf(traveller);
      if (facility === undefined) throw new KernelError('state', `traveller ${traveller} is inside no facility`);
      facilities.request.leave(traveller);
      while (journeys.count <= traveller) journeys.alloc();
      const node = entrances(facility)[0]!;
      for (const [column, value] of [['leg', ARRIVED], ['facility', facility], ['fromNode', node], ['toNode', node], ['start', now()], ['end', now()], ['alight', 0], ['next', 0]] as const) journeys.col(column)[traveller] = value;
      if (diary.isOpen()) diary.write(statesOf(traveller));
    },
    start: (traveller, to, by, companions = []) => {
      const [starts, ends] = [startsOf(traveller, to), entrances(to)];
      const ride = by === 'ride' ? bestWay(starts, ends, isDownAt(traveller)) : undefined;
      if (by === 'ride' && ride === undefined) throw new KernelError('state', `traveller ${traveller} cannot take a line to facility ${to}: none comes any more today`);
      const car = by === 'drive' ? carTo(traveller, to) : undefined;
      if (by === 'drive' && car === undefined) throw new KernelError('state', `traveller ${traveller} has no car that could take them to facility ${to}`);
      // As in `options`.
      const expected = car !== undefined ? wayByCar(traveller, starts, car, to) : isDownAt(traveller) - now() + (ride?.time ?? expectedWalk(routes.length(starts, ends)));
      const place = whereIs(traveller);
      const origin = place ?? stopPlace(get(traveller, 'line'), get(traveller, 'board'));

      companions.forEach((t, i) => {
        if (whereIs(t) === undefined || whereIs(t) !== place || t === traveller || companions.indexOf(t) !== i) throw new KernelError('state', `traveller ${t} cannot come along with ${traveller}`);
      });
      for (const t of [traveller, ...companions]) {
        if (facilities.read.placeOf(t) !== undefined) facilities.request.leave(t);
        while (journeys.count <= t) journeys.alloc();
      }
      const goesOn = get(traveller, 'leg') === WAIT && get(traveller, 'facility') === to;
      // From a stop, the companions stay the same.
      if (get(traveller, 'leg') !== WAIT) {
        let last = traveller;
        for (const t of companions) {
          journeys.col('next')[last] = t + 1;
          journeys.col('leg')[t] = ALONG;
          journeys.col('leader')[t] = traveller;
          last = t;
        }
        journeys.col('next')[last] = 0;
      }
      if (!goesOn) {
        for (const t of [traveller, ...companionsOf(traveller)]) {
          journeys.col('ticket')[t] = 0;
          journeys.col('began')[t] = now();
          journeys.col('planned')[t] = now() + expected;
          journeys.col('arrived')[t] = 0;
        }
      }
      journeys.col('facility')[traveller] = to;
      if (car === undefined) walkFor(traveller, starts, origin, to, ride);
      else {
        // The space at the goal is theirs from now on, and nobody has to search.
        const found = parking.nearest(to);
        if (found !== undefined) {
          parking.take(found.park, found.space);
          [cars.col('nextPark')[traveller], cars.col('nextSpace')[traveller]] = [found.park + 1, found.space];
        }
        const stands = standsIn(traveller);
        if (stands === place) {
          journeys.col('alight')[traveller] = 0;
          getIn(traveller);
          return;
        }
        walkFor(traveller, starts, origin, stands, undefined);
        journeys.col('leg')[traveller] = TO_CAR;
      }
    },
    giveCar: (traveller, facility) => {
      requireRange(Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount, `no facility ${facility}`);
      if (world.streetCount === 0) throw new KernelError('state', 'a world without streets has no cars');
      while (cars.count <= traveller) cars.alloc();
      if (cars.view().col('place').get(traveller) !== NO_CAR) throw new KernelError('state', `traveller ${traveller} has a car already`);
      cars.col('place')[traveller] = AT + facility;
      const found = parking.nearest(facility);
      if (found === undefined) return;
      parking.take(found.park, found.space);
      [cars.col('park')[traveller], cars.col('space')[traveller]] = [found.park + 1, found.space];
    },
    enter: (traveller, activity, companions = []) => {
      const people = [traveller, ...companions];
      const facility = standsAt(traveller);
      if (facility === undefined) throw new KernelError('state', `traveller ${traveller} has not arrived anywhere`);
      for (const t of companions) if (standsAt(t) !== facility) throw new KernelError('state', `traveller ${t} does not stand where ${traveller} does`);
      const result = facilities.request.requestEntry(traveller, facility, activity, companions);
      if (result === 'admitted') {
        for (const t of people) journeys.col('leg')[t] = NONE;
        if (diary.isOpen()) diary.write(people.map((id) => ({ kind: 'person', id, from: now(), does: 'ends', facility })));
      }
      return result;
    },
  };

  return {
    name: NAME,
    order: DOMAIN_ORDER.mobility,
    requires: ['cityevents', 'facilities'],
    register(ctx) {
      world = ctx.world;
      routes = createRoutes(world);
      entranceNodes = Array.from({ length: world.facilityCount }, (_, f) => Array.from({ length: world.entranceCount(f) }, (_, i) => world.entrance(f, i)));
      now = () => ctx.clock.now;
      scheduler = ctx.scheduler;
      diary = createDiary(now);
      const sizes = transportSchema.parse(ctx.packs.get('cities')?.sections['transport'] ?? []);
      transport = sizes.find(({ size }) => ctx.config.city !== undefined && size === ctx.config.sizePreset) ?? { mustSave: 0, bus: busSchema.parse(ctx.packs.get(CORE_PACK_ID)?.sections['bus']) };
      const rules = world.streetCount === 0 ? undefined : streetsSchema.parse(ctx.packs.get('cities')?.sections['streets']);
      expectedWalk = (metres) => walkingTime(metres * (rules?.expected.walk ?? 1));
      expectedDrive = rules?.expected.drive ?? 1;
      lines = createLines(world, transport, (day) => ctx.clock.dayKindOf(day), rules?.expected.bus);
      const stairsOn = lines.map(({ kind }) => (rules !== undefined && kind === 'train' ? (transport.stairs ?? 0) * 1000 : 0));
      stairs = [...Array.from({ length: world.facilityCount }, () => 0), ...lines.flatMap(({ stops }, line) => stops.map(() => stairsOn[line]!))];
      bestWay = createWays(lines, routes, expectedWalk, (rules?.expected.early ?? 0) * 1000, stairsOn);
      traffic = trafficSchema.parse(ctx.packs.get(CORE_PACK_ID)?.sections['traffic']);
      drives = createDrives(world, traffic.speed);
      journeys = ctx.createTable(JOURNEY);
      cars = ctx.createTable(CAR);
      crossings = ctx.createTable(CROSSING);
      vehicleTable = ctx.createTable(VEHICLE);
      weather = ctx.createTable(WEATHER);
      const rescueTable = ctx.createTable(RESCUE);
      const junctions = rules && createJunctions(world, rules);
      if (rules !== undefined && junctions !== undefined) {
        const lights = createLights(rules);
        const way = createPavement(world, junctions, lights);
        lit = { nodes: junctions.flatMap(({ hasLights }, node) => (hasLights ? [node] : [])), junctions, at: (node) => lights.at(node, now()) };
        places = [...doorsOf(world), ...lines.flatMap(({ stops }, line) => stops.map((node, stop) => stopBeside(world, junctions[node]!, line, stop)))];
        const rain = createRain(places, inFrontOfDoors(world, places.slice(0, world.facilityCount), junctions), lights);
        const onGround = (nodes: readonly number[], origin: number, goal: number, start: number, done: number, pace: number): number[] => {
          if (done === 0 && pace === WALKS) return way(nodes, places[origin]!, places[goal]!, start);
          const zebras: Zebra[] = [];
          return rain.onward(way(nodes, places[origin]!, places[goal]!, start, zebras), zebras, start, done, pace);
        };
        // For the time on the stairs, they stand at the stop below. The picture leads them over the stairs.
        pavement = (nodes, origin, goal, start, done = 0, pace = WALKS) => {
          const [down, up] = [done === 0 ? stairsOf(origin) : 0, stairsOf(goal)];
          const line = onGround(nodes, origin, goal, start + down, done, pace);
          if (down > 0) line.unshift(line[0]!, line[1]!, start);
          if (up > 0) line.push(line.at(-3)!, line.at(-2)!, line.at(-1)! + up);
          return line;
        };
        const free = { get: (line: number) => crossings.view().col('free').get(line), set: (line: number, time: number) => void (crossings.col('free')[line] = time) };
        streets = createTraffic(world, drives, junctions, lights, rules, free);
      }
      events = ctx.portsOf<CityEventsPorts>('cityevents');
      const onStreets = streets && junctions && { traffic: streets, junctions, speed: traffic.speed };
      vehicles = createVehicles(world, lines, drives, vehicleTable, now, (at, event, target, arg = 0) => void scheduler.schedule(at, EVENTS.ids[event], target, arg), onStreets, stopAt, breaksDown, (vehicle, ended) => {
        if (diary.isOpen()) diary.write(ended ? [{ ...vehicleThing(vehicle), from: now(), does: 'ends' }] : vehicleStates(vehicle));
      });
      ctx.commands<SetRain>(COMMANDS, ({ raining }) => {
        // Commands come from a client, so a bad one is ignored.
        if (typeof raining === 'boolean') setRain(raining);
      });
      facilities = ctx.portsOf<FacilitiesPorts>('facilities');
      parking = createParking(world, (facility) => facilities.read.carsAt(facility) === undefined, expectedWalk, traffic.walk, takenSpaces);
      messages = ctx.messages(MESSAGES);
      let known: Rescue | undefined;
      // The station is looked up when it is needed first, because nobody answers questions before the run starts.
      rescue = () => {
        const station = known === undefined && streets !== undefined ? Array.from({ length: world.facilityCount }, (_, f) => f).find((f) => facilities.read.carsAt(f) === 'rescue') : undefined;
        if (station !== undefined) known = createRescue(station, gate, rescueTable, drives, streets!, (traffic.getIn * MINUTE) as Duration, now, (at, vehicle) => void scheduler.schedule(at, EVENTS.ids.rescueComes, vehicle), events.request, (states) => {
          if (diary.isOpen()) diary.write(states);
        });
        return known;
      };
      ctx.subscribe<CityEventsMessages, 'buildingCloses'>('buildingCloses', ({ payload: { event, facility, latest } }) => rescue()?.send(event, facility, latest));
      ctx.events(EVENTS, ({ kind, target, arg }) => {
        const event = VEHICLE_EVENTS.find((name) => kind === EVENTS.ids[name]);
        if (event !== undefined) vehicles.handle(event, target, arg);
        else if (kind === EVENTS.ids.carComes) carComes(target);
        else if (kind === EVENTS.ids.rescueComes) rescue()!.comes(target);
        else if ([WALK, TO_CAR].includes(legOf(target)) && get(target, 'end') === now()) walkEnds(target);
      });
      ctx.exposePorts<MobilityPorts['read'], MobilityPorts['request']>({ read, request });
    },
    init: () => {
      weather.alloc();
      for (let line = 0; line < (streets?.lineCount ?? 0); line++) crossings.alloc();
      vehicles.init();
    },
    checkInvariants(ctx) {
      const problems: string[] = [];
      const all = vehicles.all();
      for (let t = 0; t < journeys.count; t++) {
        const leg = get(t, 'leg');
        if (leg === NONE) continue;
        const inside = facilities.read.placeOf(t);
        if (inside !== undefined) problems.push(`traveller ${t} is on a journey and inside facility ${inside}`);
        if (leg === ALONG) {
          const leader = get(t, 'leader');
          if (![WALK, WAIT, RIDE, TO_CAR, DRIVE].includes(legOf(leader)) || !companionsOf(leader).includes(t)) problems.push(`traveller ${t} is along with ${leader}, who does not take them`);
        } else if (get(t, 'next') > 0 && legOf(get(t, 'next') - 1) !== ALONG) problems.push(`traveller ${t} takes ${get(t, 'next') - 1} along, who is not on the way`);
        if ([WALK, TO_CAR, DRIVE].includes(leg) && get(t, 'end') < ctx.now) problems.push(`the ${leg === DRIVE ? 'drive' : 'walk'} of traveller ${t} should have ended at ${get(t, 'end')}`);
        const [line, vehicle] = [get(t, 'line'), get(t, 'vehicle')];
        if (leg === WAIT && !stillComes(line, get(t, 'board'))) problems.push(`traveller ${t} waits at stop ${get(t, 'board')} of line ${line}, but nothing comes any more today`);
        if (leg === RIDE && !(all.includes(vehicle) && vehicles.lineOf(vehicle) === line && vehicles.nextStop(vehicle) <= get(t, 'alight'))) problems.push(`traveller ${t} rides past stop ${get(t, 'alight')} of line ${line}`);
      }
      const inSpaces = takenSpaces().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      inSpaces.forEach(([park, space], i) => {
        if (inSpaces[i - 1]?.[0] === park && inSpaces[i - 1]![1] === space) problems.push(`two cars have space ${space} of facility ${park}`);
      });
      for (let t = 0; t < cars.count; t++) {
        const place = cars.view().col('place').get(t);
        if ((place === ON_ROAD) !== (legOf(t) === DRIVE)) problems.push(`the car of traveller ${t} is ${place === ON_ROAD ? 'on the road without them' : 'not on the road, but they drive'}`);
        for (const [park, space] of [['park', 'space'], ['nextPark', 'nextSpace']] as const) {
          if (carCell(t, park) === 0) continue;
          const [facility, number] = [carCell(t, park) - 1, carCell(t, space)];
          if (number >= world.spaces(facility)) problems.push(`the car of traveller ${t} has space ${number} of facility ${facility}, which has ${world.spaces(facility)}`);
        }
        if (legOf(t) !== TO_CAR && carCell(t, 'nextPark') > 0) problems.push(`traveller ${t} keeps a space, but is not on the way to their car`);
        if (legOf(t) === TO_CAR && place < AT) problems.push(`traveller ${t} walks to a car that stands nowhere`);
      }
      const riders = withLeg(RIDE).flatMap((t) => [t, ...companionsOf(t)].map(() => get(t, 'vehicle')));
      for (const vehicle of all) {
        const n = riders.filter((other) => other === vehicle).length;
        const { capacity } = lines[vehicles.lineOf(vehicle)]!;
        if (n > capacity) problems.push(`vehicle ${vehicle} has ${n} riders, more than ${capacity}`);
        const arrives = vehicleTable.view().col('arrives').get(vehicle);
        if (arrives > 0 && arrives < ctx.now) problems.push(`vehicle ${vehicle} should have come to its next point at ${arrives}`);
      }
      return problems;
    },
  };
}
