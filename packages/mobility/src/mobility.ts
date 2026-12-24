/**
 * The mobility domain (PHASE_1_ARCHITECTURE.md §5.2, §7.1; ADR-035): it takes people from one
 * facility to another, for now on foot.
 *
 * Somebody on a journey belongs to this domain from `start` until `enter` lets them in, and to
 * `facilities` otherwise, so everybody is always in exactly one place.
 */
import { DOMAIN_ORDER, eventKinds, messageKinds, type DomainModule, type MessageSender } from '@cityscape/contracts';
import type { FacilitiesPorts } from '@cityscape/facilities/ports';
import { defineSchema, KernelError, requireRange, type Duration, type SimTime, type Table } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import type { MobilityMessages, MobilityPorts } from './ports.js';
import { findRoute, pointAlong } from './route.js';

const NAME = 'mobility';

/** Metres per second, for everybody (SIMULATION_DESIGN.md). */
const WALKING_SPEED = 1.35;
const SECOND = 1000;

const [NONE, WALK, ARRIVED] = [0, 1, 2];
/**
 * One row per traveller, at its index. `leg` is NONE off a journey, WALK on the way to `facility`, or
 * ARRIVED at its entrance. `start` and `end` are the times of the walk between the two nodes. Its path
 * is not stored: the world never changes, so the nodes always give the same one.
 */
const JOURNEY = defineSchema({
  name: 'journey',
  version: 1,
  columns: { leg: 'u8', facility: 'u32', fromNode: 'u32', toNode: 'u32', start: 'f64', end: 'f64' },
} as const);

const EVENTS = eventKinds(NAME, { walkEnds: 6001 });
const MESSAGES = messageKinds<MobilityMessages>()(NAME, ['journeyArrived']);

/** In whole seconds, and at least one, so that time passes on every journey. */
const walkingTime = (metres: number): Duration => (Math.max(1, Math.ceil(metres / WALKING_SPEED)) * SECOND) as Duration;

export function createMobility(): DomainModule {
  let world!: WorldView;
  let journeys!: Table<typeof JOURNEY, string>;
  let facilities!: FacilitiesPorts;
  let messages!: MessageSender<MobilityMessages>;
  let now!: () => SimTime;
  let schedule!: (time: SimTime, traveller: number) => void;

  const entrances = (facility: number): number[] => {
    requireRange(Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount, `no facility ${facility}`);
    return Array.from({ length: world.entranceCount(facility) }, (_, i) => world.entrance(facility, i));
  };
  const get = (traveller: number, column: 'leg' | 'facility' | 'fromNode' | 'toNode' | 'start' | 'end'): number => journeys.view().col(column).get(traveller);
  const legOf = (traveller: number): number => (traveller < journeys.count ? get(traveller, 'leg') : NONE);

  const read: MobilityPorts['read'] = {
    walkTime: (from, to) => {
      const [starts, ends] = [entrances(from), entrances(to)];
      return from === to ? (0 as Duration) : walkingTime(findRoute(world, starts, ends).length);
    },
    positionOf: (traveller) => {
      if (legOf(traveller) === NONE) return undefined;
      const route = findRoute(world, [get(traveller, 'fromNode')], [get(traveller, 'toNode')]);
      const [start, end] = [get(traveller, 'start'), get(traveller, 'end')];
      return pointAlong(world, route, route.length * Math.min(1, (now() - start) / (end - start)));
    },
  };
  const request: MobilityPorts['request'] = {
    start: (traveller, to) => {
      const ends = entrances(to);
      const wrong = (why: string): never => {
        throw new KernelError('state', `traveller ${traveller} cannot set off to facility ${to}: ${why}`);
      };
      const inside = facilities.read.placeOf(traveller);
      const leg = legOf(traveller);
      if (leg === WALK) wrong('still walking');
      if (inside === undefined && leg === NONE) wrong('they are nowhere');
      if (to === (inside ?? get(traveller, 'facility'))) wrong('already there');

      const { nodes, length } = findRoute(world, inside === undefined ? [get(traveller, 'toNode')] : entrances(inside), ends);
      if (inside !== undefined) facilities.request.leave(traveller);
      while (journeys.count <= traveller) journeys.alloc();
      const end = (now() + walkingTime(length)) as SimTime;
      journeys.col('leg')[traveller] = WALK;
      journeys.col('facility')[traveller] = to;
      journeys.col('fromNode')[traveller] = nodes[0]!;
      journeys.col('toNode')[traveller] = nodes.at(-1)!;
      journeys.col('start')[traveller] = now();
      journeys.col('end')[traveller] = end;
      schedule(end, traveller);
    },
    enter: (traveller, activity) => {
      if (legOf(traveller) !== ARRIVED) throw new KernelError('state', `traveller ${traveller} has not arrived anywhere`);
      const result = facilities.request.requestEntry(traveller, get(traveller, 'facility'), activity);
      if (result === 'admitted') journeys.col('leg')[traveller] = NONE;
      return result;
    },
  };

  return {
    name: NAME,
    order: DOMAIN_ORDER.mobility,
    requires: ['facilities'],
    register(ctx) {
      world = ctx.world;
      now = () => ctx.clock.now;
      journeys = ctx.createTable(JOURNEY);
      facilities = ctx.portsOf<FacilitiesPorts>('facilities');
      messages = ctx.messages(MESSAGES);
      schedule = (time, traveller) => void ctx.scheduler.schedule(time, EVENTS.ids.walkEnds, traveller);
      ctx.events(EVENTS, ({ target }) => {
        journeys.col('leg')[target] = ARRIVED;
        messages.send('journeyArrived', { traveller: target, facility: get(target, 'facility') });
      });
      ctx.exposePorts<MobilityPorts['read'], MobilityPorts['request']>({ read, request });
    },
    init: () => undefined,
    checkInvariants(ctx) {
      const problems: string[] = [];
      for (let t = 0; t < journeys.count; t++) {
        if (get(t, 'leg') === NONE) continue;
        const inside = facilities.read.placeOf(t);
        if (inside !== undefined) problems.push(`traveller ${t} is on a journey and inside facility ${inside}`);
        if (get(t, 'leg') === WALK && get(t, 'end') < ctx.now) problems.push(`the walk of traveller ${t} should have ended at ${get(t, 'end')}`);
      }
      return problems;
    },
  };
}
