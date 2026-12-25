/**
 * The mobility domain (PHASE_1_ARCHITECTURE.md §5.2, §7.1, §7.2; ADR-035): it takes people from one
 * facility to another, on foot or by bus.
 *
 * Somebody on a journey belongs to this domain from `start` until `enter` lets them in, and to
 * `facilities` otherwise, so everybody is always in exactly one place.
 */
import { CORE_PACK_ID, DOMAIN_ORDER, eventKinds, messageKinds, type DomainModule, type DomainScheduler, type MessageSender } from '@cityscape/contracts';
import type { FacilitiesPorts } from '@cityscape/facilities/ports';
import { DAY, defineSchema, KernelError, requireRange, simTime, type Duration, type SimTime, type Table } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { bestRide, busPosition, busSchema, createTimetable, type BusData, type Timetable } from './bus.js';
import type { MobilityMessages, MobilityPorts } from './ports.js';
import { createRoutes, pointAlong, walkingTime, type Routes } from './route.js';

const NAME = 'mobility';

const [NONE, WALK, ARRIVED, WAIT, RIDE] = [0, 1, 2, 3, 4];
/**
 * One row per traveller, at its index. `leg` is NONE off a journey. On the way to `facility` it is WALK,
 * WAIT at a stop, RIDE on a bus, or ARRIVED at the entrance.
 *
 * `start` and `end` are the times of the last walk, between the two nodes. Its path is not stored: the
 * world never changes, so the nodes always give the same one. Until somebody gets off a bus, `board` and
 * `alight` are the stops of their ride; `alight` is 0 without a bus ahead, because nobody gets off at the
 * first stop. `trip` is the trip they ride on, by its number of the day.
 */
const JOURNEY = defineSchema({
  name: 'journey',
  version: 2,
  columns: { leg: 'u8', facility: 'u32', fromNode: 'u32', toNode: 'u32', start: 'f64', end: 'f64', board: 'u32', alight: 'u32', trip: 'u32' },
} as const);

/** `busStops`: the trip `arg` of the day reaches the stop `target`. */
const EVENTS = eventKinds(NAME, { walkEnds: 6001, busStops: 6002 });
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

  const entrances = (facility: number): number[] => {
    requireRange(Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount, `no facility ${facility}`);
    return Array.from({ length: world.entranceCount(facility) }, (_, i) => world.entrance(facility, i));
  };
  const get = (traveller: number, column: keyof (typeof JOURNEY)['columns']): number => journeys.view().col(column).get(traveller);
  const legOf = (traveller: number): number => (traveller < journeys.count ? get(traveller, 'leg') : NONE);
  const today = (): number => Math.floor(now() / DAY);

  /** The nodes from which the traveller can set off to the facility. Throws if they cannot. */
  const startsOf = (traveller: number, to: number): number[] => {
    requireRange(Number.isInteger(to) && to >= 0 && to < world.facilityCount, `no facility ${to}`);
    const wrong = (why: string): never => {
      throw new KernelError('state', `traveller ${traveller} cannot set off to facility ${to}: ${why}`);
    };
    const inside = facilities.read.placeOf(traveller);
    const leg = legOf(traveller);
    if (leg === WALK || leg === RIDE) wrong('still on the way');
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
      walk(t, [world.stopNode(stop)], entrances(get(t, 'facility')));
    }
    // Who comes at the same time as the bus takes the next one.
    const queue = withLeg(WAIT).filter((t) => get(t, 'board') === stop && get(t, 'end') < now());
    queue.sort((a, b) => get(a, 'end') - get(b, 'end') || a - b);
    const room = bus.capacity - (aboard.length - leaving.length);
    queue.forEach((t, i) => {
      if (i < room) {
        journeys.col('leg')[t] = RIDE;
        journeys.col('trip')[t] = trip;
      } else messages.send('boardingDenied', { traveller: t, facility: get(t, 'facility') });
    });
  };

  const positionOfBus = (trip: number) => busPosition(world, timetable, bus.dwell, now() - timetable.timeAt(today(), trip, 0));

  const read: MobilityPorts['read'] = {
    walkTime: (from, to) => {
      const [starts, ends] = [entrances(from), entrances(to)];
      return from === to ? (0 as Duration) : walkingTime(routes.find(starts, ends).length);
    },
    options: (traveller, to) => {
      const [starts, ends] = [startsOf(traveller, to), entrances(to)];
      const walk = walkingTime(routes.find(starts, ends).length);
      const ride = bestRide(world, routes, timetable, starts, ends, now());
      return ride === undefined ? { walk } : { walk, bus: ride.time };
    },
    positionOf: (traveller) => {
      const leg = legOf(traveller);
      if (leg === NONE) return undefined;
      if (leg === RIDE) return positionOfBus(get(traveller, 'trip'));
      const route = routes.find([get(traveller, 'fromNode')], [get(traveller, 'toNode')]);
      const [start, end] = [get(traveller, 'start'), get(traveller, 'end')];
      return pointAlong(world, route, route.length * Math.min(1, (now() - start) / (end - start)));
    },
    buses: () => {
      const riders = withLeg(RIDE);
      return timetable.onRoad(now()).map((trip) => ({ trip, ...positionOfBus(trip), riders: riders.filter((t) => get(t, 'trip') === trip) }));
    },
  };
  const request: MobilityPorts['request'] = {
    start: (traveller, to, by) => {
      const [starts, ends] = [startsOf(traveller, to), entrances(to)];
      const ride = by === 'bus' ? bestRide(world, routes, timetable, starts, ends, now()) : undefined;
      if (by === 'bus' && ride === undefined) throw new KernelError('state', `traveller ${traveller} cannot take a bus to facility ${to}: none comes any more today`);

      if (facilities.read.placeOf(traveller) !== undefined) facilities.request.leave(traveller);
      while (journeys.count <= traveller) journeys.alloc();
      journeys.col('facility')[traveller] = to;
      journeys.col('board')[traveller] = ride?.board ?? 0;
      journeys.col('alight')[traveller] = ride?.alight ?? 0;
      walk(traveller, starts, ride ? [world.stopNode(ride.board)] : ends);
    },
    enter: (traveller, activity) => {
      if (legOf(traveller) !== ARRIVED) throw new KernelError('state', `traveller ${traveller} has not arrived anywhere`);
      const result = facilities.request.requestEntry(traveller, get(traveller, 'facility'), activity);
      if (result === 'admitted') journeys.col('leg')[traveller] = NONE;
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
      timetable = createTimetable(bus, world, ctx.config.startDayOfWeek);
      if (!timetable.endsBeforeMidnight) throw new KernelError('range', 'the last bus does not reach the last stop before midnight');
      journeys = ctx.createTable(JOURNEY);
      facilities = ctx.portsOf<FacilitiesPorts>('facilities');
      messages = ctx.messages(MESSAGES);
      ctx.events(EVENTS, ({ kind, target, arg }) => {
        if (kind === EVENTS.ids.busStops) {
          if (target === 0) {
            const next = timetable.following(today(), arg);
            scheduleStop(next.day, next.trip, 0);
          }
          if (target + 1 < world.stopCount) scheduleStop(today(), arg, target + 1);
          stopAt(target, arg);
        } else if (get(target, 'alight') > 0) journeys.col('leg')[target] = WAIT;
        else {
          journeys.col('leg')[target] = ARRIVED;
          messages.send('journeyArrived', { traveller: target, facility: get(target, 'facility') });
        }
      });
      ctx.exposePorts<MobilityPorts['read'], MobilityPorts['request']>({ read, request });
    },
    init: () => {
      // Without a route there are no stops, and so no trips and no rides.
      if (world.stopCount > 0) scheduleStop(0, 0, 0);
    },
    checkInvariants(ctx) {
      const problems: string[] = [];
      for (let t = 0; t < journeys.count; t++) {
        const leg = get(t, 'leg');
        if (leg === NONE) continue;
        const inside = facilities.read.placeOf(t);
        if (inside !== undefined) problems.push(`traveller ${t} is on a journey and inside facility ${inside}`);
        if (leg === WALK && get(t, 'end') < ctx.now) problems.push(`the walk of traveller ${t} should have ended at ${get(t, 'end')}`);
        if (leg === WAIT && timetable.nextTrip(today(), get(t, 'board'), ctx.now) === undefined) problems.push(`traveller ${t} waits at stop ${get(t, 'board')}, but no bus comes any more today`);
        if (leg === RIDE && timetable.timeAt(today(), get(t, 'trip'), get(t, 'alight')) <= ctx.now) problems.push(`traveller ${t} rides past stop ${get(t, 'alight')}`);
      }
      const riders = withLeg(RIDE).map((t) => get(t, 'trip'));
      riders.forEach((trip, i) => {
        const n = riders.filter((other) => other === trip).length;
        if (n > bus.capacity && riders.indexOf(trip) === i) problems.push(`trip ${trip} has ${n} riders, more than ${bus.capacity}`);
      });
      return problems;
    },
  };
}
