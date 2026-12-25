/**
 * The mobility domain (PHASE_1_ARCHITECTURE.md §5.2, §7.1, §7.2; ADR-035): it takes people from one
 * facility to another, on foot, by bus or by car. Cars wait for each other at crossings (PHASE_4_PLAN.md §5.1, ADR-040).
 *
 * Somebody on a journey belongs to this domain from `start` until `enter` lets them in, and to
 * `facilities` otherwise, so everybody is always in exactly one place.
 */
import { CORE_PACK_ID, DOMAIN_ORDER, eventKinds, messageKinds, type DomainModule, type DomainScheduler, type MessageSender } from '@cityscape/contracts';
import type { FacilitiesPorts } from '@cityscape/facilities/ports';
import { DAY, defineSchema, DetMap, KernelError, MINUTE, requireRange, simTime, type Duration, type SimTime, type Table } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { bestRide, busPosition, busSchema, createTimetable, LINE, stopCount, type BusData, type Timetable } from './bus.js';
import { createDrives, lineLength, onTheRight, trafficSchema, type Drives, type TrafficData } from './drive.js';
import type { MobilityMessages, MobilityPorts } from './ports.js';
import { createRoutes, pointAlong, walkingTime, type Routes } from './route.js';

const NAME = 'mobility';

const [NONE, WALK, ARRIVED, WAIT, RIDE, ALONG, TO_CAR, DRIVE] = [0, 1, 2, 3, 4, 5, 6, 7];
/**
 * One row per traveller, at its index. `leg` is NONE off a journey. On the way to `facility` it is WALK,
 * WAIT at a stop, RIDE on a bus, on foot TO_CAR, DRIVE, or ARRIVED at the entrance. It is ALONG for a companion until they arrive: then the row
 * of their `leader` says where they are. `next` is 0 or the index + 1 of the next companion, in a list that begins at the leader.
 *
 * `start` and `end` are the times of the last walk, between the two nodes. Its path is not stored: the
 * world never changes, so the nodes always give the same one. Until somebody gets off a bus, `board` and
 * `alight` are the stops of their ride; `alight` is 0 without a bus ahead, because nobody gets off at the
 * first stop. `trip` is the trip they ride on, by its number of the day.
 *
 * A drive goes from `fromNode` to `toNode`, one piece of a street after the other. The car leaves at `start`, after getting in or
 * waiting at the crossing, and is there at `end`, on the last piece with the time for parking. It came to `fromNode`
 * from `cameFrom`.
 */
const JOURNEY = defineSchema({
  name: 'journey',
  version: 4,
  columns: { leg: 'u8', facility: 'u32', fromNode: 'u32', toNode: 'u32', start: 'f64', end: 'f64', board: 'u32', alight: 'u32', trip: 'u32', leader: 'u32', next: 'u32', cameFrom: 'u32' },
} as const);

const [NO_CAR, ON_ROAD, AT] = [0, 1, 2];
/** One row per traveller, at its index: NO_CAR, ON_ROAD while they drive, or AT + the facility where it stands. */
const CAR = defineSchema({ name: 'car', version: 1, columns: { place: 'u32' } } as const);
/** One row per crossing, by its number: from when on the next car can pass. */
const CROSSING = defineSchema({ name: 'crossing', version: 1, columns: { free: 'f64' } } as const);

/** The place of a waiting car, with the gap to the one in front, in metres. */
const CAR_LENGTH = 7.5;

/** `busStops`: the trip `arg` of the day reaches the stop `target`. `carComes`: the traveller `target` reaches the next point of their drive. */
const EVENTS = eventKinds(NAME, { walkEnds: 6001, busStops: 6002, carComes: 6003 });
const MESSAGES = messageKinds<MobilityMessages>()(NAME, ['journeyArrived', 'boardingDenied']);

export function createMobility(): DomainModule {
  let world!: WorldView;
  let routes!: Routes;
  let journeys!: Table<typeof JOURNEY, string>;
  let facilities!: FacilitiesPorts;
  let messages!: MessageSender<MobilityMessages>;
  let now!: () => SimTime;
  let scheduler!: DomainScheduler;
  let bus!: BusData;
  let timetable!: Timetable;
  let traffic!: TrafficData;
  let drives!: Drives;
  let cars!: Table<typeof CAR, string>;
  let crossings!: Table<typeof CROSSING, string>;

  const entrances = (facility: number): number[] => {
    requireRange(Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount, `no facility ${facility}`);
    return Array.from({ length: world.entranceCount(facility) }, (_, i) => world.entrance(facility, i));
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
  const startsOf = (traveller: number, to: number): number[] => {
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
  const walk = (traveller: number, starts: readonly number[], ends: readonly number[]): void => {
    const { nodes, length } = routes.find(starts, ends);
    const end = simTime(now() + walkingTime(length));
    journeys.col('leg')[traveller] = WALK;
    journeys.col('fromNode')[traveller] = nodes[0]!;
    journeys.col('toNode')[traveller] = nodes.at(-1)!;
    journeys.col('start')[traveller] = now();
    journeys.col('end')[traveller] = end;
    scheduler.schedule(end, EVENTS.ids.walkEnds, traveller);
  };
  /** They stand at an entrance of the facility to which they were on the way, and from here on, everybody is on their own. */
  const arrive = (traveller: number): void => {
    const facility = get(traveller, 'facility');
    for (const t of [...companionsOf(traveller), traveller]) {
      for (const column of ['facility', 'fromNode', 'toNode', 'start', 'end'] as const) journeys.col(column)[t] = get(traveller, column);
      journeys.col('leg')[t] = ARRIVED;
      journeys.col('next')[t] = 0;
      messages.send('journeyArrived', { traveller: t, facility });
    }
  };

  /** Where the car stands; `undefined` for none, or one on the road. */
  const carPlace = (traveller: number): number | undefined => {
    const place = traveller < cars.count ? cars.view().col('place').get(traveller) : NO_CAR;
    return place >= AT ? place - AT : undefined;
  };
  /** Cars use the first entrance of a building. */
  const gate = (facility: number): number => world.entrance(facility, 0);
  /** From getting in until the car is parked, on empty streets. */
  const driveTime = (from: number, to: number): Duration => (traffic.getIn * MINUTE + drives.time(gate(from), gate(to)) + traffic.park * MINUTE) as Duration;
  /** Where the car stands that the traveller can take to the facility. */
  const carTo = (traveller: number, to: number): number | undefined => {
    const place = carPlace(traveller);
    return place === to ? undefined : place;
  };
  const whereIs = (traveller: number): number | undefined => facilities.read.placeOf(traveller) ?? standsAt(traveller);
  /** The next piece of the drive: the car leaves `from` at `start`. */
  const drive = (traveller: number, from: number, start: number): void => {
    const to = gate(get(traveller, 'facility'));
    const { node, time } = drives.next(from, to);
    const end = simTime(start + time + (node === to ? traffic.park * MINUTE : 0));
    journeys.col('leg')[traveller] = DRIVE;
    journeys.col('fromNode')[traveller] = from;
    journeys.col('toNode')[traveller] = node;
    journeys.col('start')[traveller] = start;
    journeys.col('end')[traveller] = end;
    scheduler.schedule(end, EVENTS.ids.carComes, traveller);
  };
  const getIn = (traveller: number): void => {
    const from = gate(carPlace(traveller)!);
    cars.col('place')[traveller] = ON_ROAD;
    journeys.col('cameFrom')[traveller] = from;
    drive(traveller, from, now() + traffic.getIn * MINUTE);
  };
  /** The car is at a crossing and passes it as soon as it is free, or it is parked at the end of the drive. */
  const carComes = (traveller: number): void => {
    const node = get(traveller, 'toNode');
    const crossing = drives.crossingAt(node);
    if (crossing === undefined) {
      cars.col('place')[traveller] = AT + get(traveller, 'facility');
      arrive(traveller);
      return;
    }
    const passes = Math.max(now(), crossings.view().col('free').get(crossing));
    crossings.col('free')[crossing] = passes + traffic.gap * 1000;
    journeys.col('cameFrom')[traveller] = get(traveller, 'fromNode');
    drive(traveller, node, passes);
  };
  /**
   * Every car on the road. Those that wait at a crossing stand one behind the other, back from it, at most to the start of the
   * street. A car that comes stops behind them.
   */
  const carsOnRoad: MobilityPorts['read']['cars'] = () => {
    const all = withLeg(DRIVE).map((driver) => {
      const [from, to, start, end] = [get(driver, 'fromNode'), get(driver, 'toNode'), get(driver, 'start'), get(driver, 'end')];
      return { driver, from, to, start, end, waits: now() < start && drives.crossingAt(from) !== undefined };
    });
    /** How many cars wait in each line, by its crossing and the node before it. */
    const lines = new DetMap<number, number>();
    const lineAt = (street: readonly number[]): number => street.at(-2)! * world.nodeCount + street.at(-1)!;
    const points = new DetMap<number, { x: number; y: number }>();
    for (const { driver, from } of all.filter((car) => car.waits).sort((a, b) => a.start - b.start)) {
      const street = drives.streetTo(get(driver, 'cameFrom'), from);
      const before = lines.get(lineAt(street)) ?? 0;
      lines.set(lineAt(street), before + 1);
      points.set(driver, onTheRight(world, street, Math.max(0, lineLength(world, street) - before * CAR_LENGTH)));
    }
    return all.map(({ driver, from, to, start, end, waits }) => {
      const people = [driver, ...companionsOf(driver)];
      if (waits) return { ...points.get(driver)!, waits, people };
      const way = drives.along(from, to);
      const length = lineLength(world, way);
      const toCrossing = drives.crossingAt(to) !== undefined;
      const driving = end - start - (toCrossing ? 0 : traffic.park * MINUTE);
      const metres = driving === 0 ? 0 : length * Math.max(0, Math.min(1, (now() - start) / driving));
      const inFront = toCrossing ? (lines.get(lineAt(way)) ?? 0) : 0;
      return { ...onTheRight(world, way, Math.max(0, Math.min(metres, length - inFront * CAR_LENGTH))), waits, people };
    });
  };
  /** Travellers with this leg, in the order of their index. */
  const withLeg = (leg: number): number[] => {
    const out: number[] = [];
    const legs = journeys.view().col('leg');
    for (let t = 0; t < journeys.count; t++) if (legs.get(t) === leg) out.push(t);
    return out;
  };

  /** The trip reaches the stop: people get off, others get on while there is room, and the rest hear that it is full. */
  const stopAt = (stop: number, trip: number): void => {
    const aboard = withLeg(RIDE).filter((t) => get(t, 'trip') === trip);
    const leaving = aboard.filter((t) => get(t, 'alight') === stop);
    for (const t of leaving) {
      journeys.col('alight')[t] = 0;
      walk(t, [world.stopNode(LINE, stop)], entrances(get(t, 'facility')));
    }
    // Who comes at the same time as the bus takes the next one.
    const queue = withLeg(WAIT).filter((t) => get(t, 'board') === stop && get(t, 'end') < now());
    queue.sort((a, b) => get(a, 'end') - get(b, 'end') || a - b);
    const seats = (travellers: readonly number[]): number => travellers.reduce((sum, t) => sum + 1 + companionsOf(t).length, 0);
    let room = bus.capacity - (seats(aboard) - seats(leaving));
    queue.forEach((t) => {
      if (seats([t]) <= room) {
        room -= seats([t]);
        journeys.col('leg')[t] = RIDE;
        journeys.col('trip')[t] = trip;
      } else messages.send('boardingDenied', { traveller: t, facility: get(t, 'facility') });
    });
  };

  const positionOf: MobilityPorts['read']['positionOf'] = (traveller) => {
    const leg = legOf(traveller);
    if (leg === NONE) return undefined;
    if (leg === ALONG) return positionOf(get(traveller, 'leader'));
    if (leg === RIDE) return positionOfBus(get(traveller, 'trip'));
    if (leg === DRIVE) {
      const { x, y } = carsOnRoad().find(({ people }) => people[0] === traveller)!;
      return { x, y };
    }
    const route = routes.find([get(traveller, 'fromNode')], [get(traveller, 'toNode')]);
    const [start, end] = [get(traveller, 'start'), get(traveller, 'end')];
    return pointAlong(world, route, route.length * Math.min(1, (now() - start) / (end - start)));
  };
  const positionOfBus = (trip: number) => busPosition(world, timetable, bus.dwell, now() - timetable.timeAt(today(), trip, 0));

  const read: MobilityPorts['read'] = {
    walkTime: (from, to) => {
      const [starts, ends] = [entrances(from), entrances(to)];
      return from === to ? (0 as Duration) : walkingTime(routes.length(starts, ends));
    },
    options: (traveller, to) => {
      const [starts, ends] = [startsOf(traveller, to), entrances(to)];
      const walk = walkingTime(routes.length(starts, ends));
      const ride = bestRide(world, routes, timetable, starts, ends, now());
      const car = carTo(traveller, to);
      const toCar = car === undefined || car === whereIs(traveller) ? 0 : walkingTime(routes.length(starts, entrances(car)));
      return { walk, ...(ride && { bus: ride.time }), ...(car === undefined ? {} : { drive: (toCar + driveTime(car, to)) as Duration }) };
    },
    driveTime: (from, to) => (from === to ? (0 as Duration) : driveTime(from, to)),
    carOf: (traveller) => (traveller < cars.count && cars.view().col('place').get(traveller) === ON_ROAD ? 'road' : carPlace(traveller)),
    cars: carsOnRoad,
    positionOf,
    standsAt,
    leaderOf: (traveller) => (legOf(traveller) === ALONG ? get(traveller, 'leader') : undefined),
    buses: () => {
      const riders = withLeg(RIDE);
      return timetable.onRoad(now()).map((trip) => ({ trip, ...positionOfBus(trip), riders: riders.filter((t) => get(t, 'trip') === trip).flatMap((t) => [t, ...companionsOf(t)]) }));
    },
  };
  const request: MobilityPorts['request'] = {
    start: (traveller, to, by, companions = []) => {
      const [starts, ends] = [startsOf(traveller, to), entrances(to)];
      const ride = by === 'bus' ? bestRide(world, routes, timetable, starts, ends, now()) : undefined;
      if (by === 'bus' && ride === undefined) throw new KernelError('state', `traveller ${traveller} cannot take a bus to facility ${to}: none comes any more today`);
      const car = by === 'drive' ? carTo(traveller, to) : undefined;
      if (by === 'drive' && car === undefined) throw new KernelError('state', `traveller ${traveller} has no car that could take them to facility ${to}`);
      const place = whereIs(traveller);

      companions.forEach((t, i) => {
        if (whereIs(t) === undefined || whereIs(t) !== place || t === traveller || companions.indexOf(t) !== i) throw new KernelError('state', `traveller ${t} cannot come along with ${traveller}`);
      });
      for (const t of [traveller, ...companions]) {
        if (facilities.read.placeOf(t) !== undefined) facilities.request.leave(t);
        while (journeys.count <= t) journeys.alloc();
      }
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
      journeys.col('facility')[traveller] = to;
      journeys.col('board')[traveller] = ride?.board ?? 0;
      journeys.col('alight')[traveller] = ride?.alight ?? 0;
      if (car === undefined) walk(traveller, starts, ride ? [world.stopNode(LINE, ride.board)] : ends);
      else if (car === place) getIn(traveller);
      else {
        walk(traveller, starts, entrances(car));
        journeys.col('leg')[traveller] = TO_CAR;
      }
    },
    giveCar: (traveller, facility) => {
      requireRange(Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount, `no facility ${facility}`);
      if (world.streetCount === 0) throw new KernelError('state', 'a world without streets has no cars');
      while (cars.count <= traveller) cars.alloc();
      if (cars.view().col('place').get(traveller) !== NO_CAR) throw new KernelError('state', `traveller ${traveller} has a car already`);
      cars.col('place')[traveller] = AT + facility;
    },
    enter: (traveller, activity, companions = []) => {
      const people = [traveller, ...companions];
      const facility = standsAt(traveller);
      if (facility === undefined) throw new KernelError('state', `traveller ${traveller} has not arrived anywhere`);
      for (const t of companions) if (standsAt(t) !== facility) throw new KernelError('state', `traveller ${t} does not stand where ${traveller} does`);
      const result = facilities.request.requestEntry(traveller, facility, activity, companions);
      if (result === 'admitted') for (const t of people) journeys.col('leg')[t] = NONE;
      return result;
    },
  };

  const scheduleStop = (day: number, trip: number, stop: number): void => void scheduler.schedule(simTime(timetable.timeAt(day, trip, stop)), EVENTS.ids.busStops, stop, trip);

  return {
    name: NAME,
    order: DOMAIN_ORDER.mobility,
    requires: ['facilities'],
    register(ctx) {
      world = ctx.world;
      routes = createRoutes(world);
      now = () => ctx.clock.now;
      scheduler = ctx.scheduler;
      bus = busSchema.parse(ctx.packs.get(CORE_PACK_ID)?.sections['bus']);
      timetable = createTimetable(bus, world, (day) => ctx.clock.dayKindOf(day));
      if (!timetable.endsBeforeMidnight) throw new KernelError('range', 'the last bus does not reach the last stop before midnight');
      traffic = trafficSchema.parse(ctx.packs.get(CORE_PACK_ID)?.sections['traffic']);
      drives = createDrives(world, traffic.speed);
      journeys = ctx.createTable(JOURNEY);
      cars = ctx.createTable(CAR);
      crossings = ctx.createTable(CROSSING);
      facilities = ctx.portsOf<FacilitiesPorts>('facilities');
      messages = ctx.messages(MESSAGES);
      ctx.events(EVENTS, ({ kind, target, arg }) => {
        if (kind === EVENTS.ids.busStops) {
          if (target === 0) {
            const next = timetable.following(today(), arg);
            scheduleStop(next.day, next.trip, 0);
          }
          if (target + 1 < stopCount(world)) scheduleStop(today(), arg, target + 1);
          stopAt(target, arg);
        } else if (kind === EVENTS.ids.carComes) carComes(target);
        else if (legOf(target) === TO_CAR) getIn(target);
        else if (get(target, 'alight') > 0) journeys.col('leg')[target] = WAIT;
        else arrive(target);
      });
      ctx.exposePorts<MobilityPorts['read'], MobilityPorts['request']>({ read, request });
    },
    init: () => {
      drives.crossings.forEach(() => crossings.alloc());
      // Without a line there are no stops, and so no trips and no rides.
      if (world.lineCount > 0) scheduleStop(0, 0, 0);
    },
    checkInvariants(ctx) {
      const problems: string[] = [];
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
        if (leg === WAIT && timetable.nextTrip(today(), get(t, 'board'), ctx.now) === undefined) problems.push(`traveller ${t} waits at stop ${get(t, 'board')}, but no bus comes any more today`);
        if (leg === RIDE && timetable.timeAt(today(), get(t, 'trip'), get(t, 'alight')) <= ctx.now) problems.push(`traveller ${t} rides past stop ${get(t, 'alight')}`);
      }
      for (let t = 0; t < cars.count; t++) {
        const place = cars.view().col('place').get(t);
        if ((place === ON_ROAD) !== (legOf(t) === DRIVE)) problems.push(`the car of traveller ${t} is ${place === ON_ROAD ? 'on the road without them' : 'not on the road, but they drive'}`);
        if (legOf(t) === TO_CAR && place < AT) problems.push(`traveller ${t} walks to a car that stands nowhere`);
      }
      const riders = withLeg(RIDE).flatMap((t) => [t, ...companionsOf(t)].map(() => get(t, 'trip')));
      riders.forEach((trip, i) => {
        const n = riders.filter((other) => other === trip).length;
        if (n > bus.capacity && riders.indexOf(trip) === i) problems.push(`trip ${trip} has ${n} riders, more than ${bus.capacity}`);
      });
      return problems;
    },
  };
}
