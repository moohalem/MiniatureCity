/**
 * Three test-only domains that exercise ports and request scopes (Phase 1 PR 1, ADR-032). They are
 * not city domains.
 *
 * - `venue` owns the occupancy of a few spots. Read port `count`; request ports `enter`, `leave`.
 * - `courier` requires `venue` and counts trips. Read port `active`; request port `depart`, which
 *   calls `venue.leave`: a request inside a request.
 * - `visitor` requires both. Every visitor moves between spots at keyed-random times: it reads
 *   `venue.count`, then requests `courier.depart` and `venue.enter`. `init` places the visitors
 *   through `venue.enter`.
 *
 * Options plant one breach each, to prove that the host and the audit catch it.
 */
import { eventKinds, streamIds } from '@cityscape/contracts';
import { defineSchema, MINUTE, rand, simTime, type ScheduledEvent, type Table } from '@cityscape/kernel';
import { defaultSimConfig, type DomainModule, type SimConfig } from '@cityscape/sim-host';

export const REQUEST_SPOTS = 6;
export const REQUEST_VISITORS = 40;
/** A spot this full turns visitors away (they try again later). */
const SPOT_CAPACITY = 12;

const SPOT = defineSchema({ name: 'venueSpot', version: 1, columns: { occupancy: 'u32', entries: 'u32' } } as const);
const TRIP = defineSchema({ name: 'courierTrip', version: 1, columns: { trips: 'u32' } } as const);
const VISITOR = defineSchema({ name: 'visitorRow', version: 1, columns: { spot: 'u32', moves: 'u32', rngCtr: 'u32' } } as const);
const EVENTS = eventKinds('visitor', { move: 1 });
const STREAMS = streamIds('visitor', { move: 1 });

export type VenuePorts = {
  read: { count(spot: number): number };
  request: { enter(spot: number): void; leave(spot: number): void };
};
export type CourierPorts = {
  read: { active(): number };
  request: { depart(spot: number, onLeft?: () => void): void };
};

/**
 * - `inner`: `courier.depart` writes a `visitor` store.
 * - `outer`: a `visitor` handler writes a `venue` store, in a dispatch that does not enter `venue`
 *   (the audit skips the stores of domains the same call enters, ADR-032).
 * - `readOwn`: `venue.count` writes its own store.
 * - `readRequest`: `courier.active` calls `venue.enter`.
 * - `retained`: `venue.count` writes through a column it kept from `register`.
 * - `retainedThrow`: the same, then throws.
 */
export type RequestViolation = 'inner' | 'outer' | 'readOwn' | 'readRequest' | 'retained' | 'retainedThrow';

export interface RequestFixtureOptions {
  readonly seed?: number;
  readonly violate?: RequestViolation;
  /** `visitor` hands `courier.depart` a callback that calls `courier.depart` again. */
  readonly reenter?: boolean;
}

/** Call counts since construction (telemetry, not state). */
export interface RequestFixtureStats {
  reads: number;
  requests: number;
  /** `venue.leave` calls made from inside `courier.depart`. */
  nested: number;
}

export interface RequestFixture {
  readonly config: SimConfig;
  /** Construction order: `venue`, `courier`, `visitor`. One list per simulation. */
  readonly modules: readonly DomainModule[];
  readonly stats: RequestFixtureStats;
}

export function createRequestFixture(opts: RequestFixtureOptions = {}): RequestFixture {
  const seed = opts.seed ?? 7;
  const stats: RequestFixtureStats = { reads: 0, requests: 0, nested: 0 };
  let spots!: Table<typeof SPOT, string>;
  let trips!: Table<typeof TRIP, string>;
  let visitors!: Table<typeof VISITOR, string>;
  const add = (col: { [i: number]: number }, i: number, by: number): void => {
    col[i] = (col[i] ?? 0) + by;
  };

  const venue: DomainModule = {
    name: 'venue',
    order: 10,
    register(ctx) {
      spots = ctx.createTable(SPOT, { initialCapacity: REQUEST_SPOTS });
      const kept = spots.col('occupancy');
      ctx.exposePorts<VenuePorts['read'], VenuePorts['request']>({
        read: {
          count: (spot) => {
            stats.reads += 1;
            if (opts.violate === 'readOwn') add(spots.col('occupancy'), spot, 1);
            if (opts.violate === 'retained' || opts.violate === 'retainedThrow') add(kept, spot, 1);
            if (opts.violate === 'retainedThrow') throw new RangeError('planted failure');
            return spots.view().col('occupancy').get(spot);
          },
        },
        request: {
          enter: (spot) => {
            stats.requests += 1;
            add(spots.col('occupancy'), spot, 1);
            add(spots.col('entries'), spot, 1);
          },
          leave: (spot) => {
            stats.requests += 1;
            add(spots.col('occupancy'), spot, -1);
          },
        },
      });
    },
    init() {
      for (let i = 0; i < REQUEST_SPOTS; i++) spots.alloc();
    },
    checkInvariants: () => {
      let sum = 0;
      spots.forEachLive((i) => (sum += spots.view().col('occupancy').get(i)));
      return sum === REQUEST_VISITORS ? [] : [`occupancy sums to ${sum}, expected ${REQUEST_VISITORS}`];
    },
  };

  const courier: DomainModule = {
    name: 'courier',
    order: 20,
    requires: ['venue'],
    register(ctx) {
      trips = ctx.createTable(TRIP, { initialCapacity: 1 });
      const to = ctx.portsOf<VenuePorts>('venue');
      ctx.exposePorts<CourierPorts['read'], CourierPorts['request']>({
        read: {
          active: () => {
            stats.reads += 1;
            if (opts.violate === 'readRequest') to.request.enter(0);
            return trips.view().col('trips').get(0);
          },
        },
        request: {
          depart: (spot, onLeft) => {
            stats.requests += 1;
            add(trips.col('trips'), 0, 1);
            to.request.leave(spot);
            stats.nested += 1;
            if (opts.violate === 'inner') add(visitors.col('moves'), 0, 1);
            onLeft?.();
          },
        },
      });
    },
    init: () => void trips.alloc(),
    checkInvariants: () => [],
  };

  let placeAll!: () => void;
  const visitor: DomainModule = {
    name: 'visitor',
    order: 30,
    requires: ['venue', 'courier'],
    register(ctx) {
      visitors = ctx.createTable(VISITOR, { initialCapacity: REQUEST_VISITORS });
      const v = ctx.portsOf<VenuePorts>('venue');
      const c = ctx.portsOf<CourierPorts>('courier');
      const sched = ctx.scheduler;
      const draw = (i: number): number => {
        const ctr = visitors.col('rngCtr');
        const n = ctr[i] ?? 0;
        ctr[i] = n + 1;
        return rand(seed, STREAMS.ids.move, i, n);
      };
      const next = (i: number, now: number): void => {
        sched.schedule(simTime(now + 5 * MINUTE + Math.floor(draw(i) * 55 * MINUTE)), EVENTS.ids.move, i);
      };
      ctx.streams(STREAMS);
      ctx.events(EVENTS, (e: ScheduledEvent) => {
        const i = e.target;
        const from = visitors.col('spot')[i] ?? 0;
        const to = (from + 1 + Math.floor(draw(i) * (REQUEST_SPOTS - 1))) % REQUEST_SPOTS;
        if (opts.violate === 'outer') {
          add(spots.col('occupancy'), 0, 1);
          return;
        }
        if (v.read.count(to) < SPOT_CAPACITY) {
          c.request.depart(from, opts.reenter === true ? () => c.request.depart(from) : undefined);
          v.request.enter(to);
          visitors.col('spot')[i] = to;
          visitors.col('moves')[i] = c.read.active();
        }
        next(i, e.time);
      });
      placeAll = () => {
        for (let i = 0; i < REQUEST_VISITORS; i++) {
          visitors.alloc();
          const spot = i % REQUEST_SPOTS;
          v.request.enter(spot);
          visitors.col('spot')[i] = spot;
          next(i, 0);
        }
      };
    },
    init: () => placeAll(),
    checkInvariants: () => [],
  };

  return { config: defaultSimConfig(seed), modules: [venue, courier, visitor], stats };
}
