/**
 * The facilities domain (PHASE_1_ARCHITECTURE.md §5.2): which buildings are open, and who is inside.
 * All types behave alike; what differs is data (ADR-017, Phase 1 amendment).
 *
 * A place with staff opens when its hours have begun and somebody of the staff is inside, and stays open
 * until its hours end. Every other place opens with its hours.
 *
 * Visitors can wait in front of a full place. Whoever came first goes in first.
 *
 * It never moves anybody. When a place closes, it sends `facilityClosed`, and the domain that owns the
 * people inside and in the queue calls `leave` and `leaveQueue` for them in the same instant.
 */
import { commandKinds, CORE_PACK_ID, DOMAIN_ORDER, eventKinds, messageKinds, type DomainModule, type MessageSender } from '@cityscape/contracts';
import type { CityEventsMessages, CityEventsPorts } from '@cityscape/cityevents/ports';
import { defineSchema, KernelError, MAX_INDEX, MINUTE, requireRange, simTime, type Table } from '@cityscape/kernel';
import { CAPACITY_ROLES, type CapacityRole, type WorldView } from '@cityscape/world';
import { facilityTypesSchema, type FacilityType } from './facility-types.js';
import { isOpenAt, nextChange } from './hours.js';
import type { FacilitiesMessages, FacilitiesPorts } from './ports.js';

const NAME = 'facilities';

/**
 * One row per facility, at its world index. `staff` to `student` count the people inside per role.
 * `waiting` is the length of the queue. `first` and `last` are the ends of it, 0 or the traveller's index + 1.
 * `open` is `CLOSED`, `OPEN`, or `SHUT`: closed by command, so that staff cannot open it before the next `hoursChange`.
 */
const FACILITY_STATE = defineSchema({
  name: 'facilityState',
  version: 2,
  columns: { open: 'u8', staff: 'u32', visitor: 'u32', resident: 'u32', student: 'u32', waiting: 'u32', first: 'u32', last: 'u32' },
} as const);
/**
 * One row per traveller, at its index. `place` is 0 outside, or the facility's index + 1, and so is `waitsAt` for a queue.
 * `next` is who waits behind them: 0 or the traveller's index + 1.
 */
const OCCUPANT = defineSchema({ name: 'occupant', version: 2, columns: { place: 'u32', role: 'u8', waitsAt: 'u32', next: 'u32' } } as const);

const CLOSED = 0, OPEN = 1, SHUT = 2;
/** Staff can go in this long before the hours begin. */
const STAFF_EARLY = 30 * MINUTE;

/** `hoursChange`: the facility's hours begin or end. Each one has a single such event pending. */
const EVENTS = eventKinds(NAME, { hoursChange: 3001 });
const MESSAGES = messageKinds<FacilitiesMessages>()(NAME, ['facilityClosed', 'facilityAlarm', 'placeFree']);
/** Lasts until the facility's next `hoursChange`. */
export type SetFacilityOpen = { readonly k: 'setFacilityOpen'; readonly facility: number; readonly open: boolean };
const COMMANDS = commandKinds(NAME, ['setFacilityOpen']);

export function createFacilities(): DomainModule {
  let world!: WorldView;
  let types!: readonly FacilityType[];
  let states!: Table<typeof FACILITY_STATE, string>;
  let occupants!: Table<typeof OCCUPANT, string>;
  let messages!: MessageSender<FacilitiesMessages>;
  let now!: () => number;
  let withinHours!: (facility: number, time: number) => boolean;
  let start!: () => void;
  let events!: CityEventsPorts;

  const isFacility = (f: unknown): f is number => Number.isInteger(f) && (f as number) >= 0 && (f as number) < world.facilityCount;
  const typeOf = (facility: number): FacilityType => {
    requireRange(isFacility(facility), `no facility ${facility}`);
    return types[world.facilityType(facility)] as FacilityType;
  };
  const isOpen = (facility: number): boolean => states.view().col('open').get(facility) === OPEN;
  const occupancy = (facility: number, role: CapacityRole): number => states.view().col(role).get(facility);
  const cell = (traveller: number, column: 'place' | 'waitsAt'): number => {
    requireRange(Number.isInteger(traveller) && traveller >= 0 && traveller <= MAX_INDEX, `not a traveller: ${traveller}`);
    return traveller < occupants.count ? occupants.view().col(column).get(traveller) - 1 : -1;
  };
  /** The facility the traveller is in, or -1. */
  const placeOf = (traveller: number): number => cell(traveller, 'place');
  /** The facility in whose queue the traveller waits, or -1. */
  const waitsAt = (traveller: number): number => cell(traveller, 'waitsAt');
  /** The first or last one in the queue, or -1. */
  const endOf = (facility: number, end: 'first' | 'last'): number => states.view().col(end).get(facility) - 1;
  /** Is there room for `people` in all? An event can make room for more visitors. It is only asked when the normal room is full, because this is asked very often. */
  const isRoomFor = (facility: number, role: CapacityRole, people: number, isLeaving = false): boolean =>
    people <= world.capacity(facility, role) || (role === 'visitor' && people <= (events.read.roomIn(facility, isLeaving) ?? 0));
  const hasRoom = (facility: number, role: CapacityRole, people = 1): boolean => isRoomFor(facility, role, occupancy(facility, role) + people);
  const createRow = (traveller: number): void => {
    while (occupants.count <= traveller) occupants.alloc();
  };
  const count = (facility: number, role: CapacityRole, by: number): void => {
    states.col(role)[facility] = occupancy(facility, role) + by;
  };
  /** Every opening and closing goes through here, whatever caused it. */
  const setState = (facility: number, state: number): void => {
    const wasOpen = isOpen(facility);
    states.col('open')[facility] = state;
    if (wasOpen && state !== OPEN) messages.send('facilityClosed', { facility });
  };
  const nextVisitor = (facility: number): number | undefined => {
    const first = endOf(facility, 'first');
    return first >= 0 && isOpen(facility) && hasRoom(facility, 'visitor') ? first : undefined;
  };
  const removeFromQueue = (traveller: number, facility: number): void => {
    const next = occupants.col('next');
    let before = -1;
    for (let t = endOf(facility, 'first'); t !== traveller; t = next[t]! - 1) before = t;
    if (before < 0) states.col('first')[facility] = next[traveller]!;
    else next[before] = next[traveller]!;
    if (next[traveller] === 0) states.col('last')[facility] = before + 1;
    next[traveller] = 0;
    occupants.col('waitsAt')[traveller] = 0;
    states.col('waiting')[facility]! -= 1;
  };
  /** Opens it during its hours, if it needs no staff or has some. */
  const openIfReady = (facility: number): void => {
    if (withinHours(facility, now()) && events.read.closedSince(facility) === undefined && (world.capacity(facility, 'staff') === 0 || occupancy(facility, 'staff') > 0)) setState(facility, OPEN);
  };
  const staffMayEnter = (facility: number): boolean =>
    states.view().col('open').get(facility) !== SHUT && events.read.closedSince(facility) === undefined && (withinHours(facility, now()) || withinHours(facility, now() + STAFF_EARLY));

  /** For each activity that somebody asked about. The type of a facility never changes. Not saved. */
  const places = Object.create(null) as Record<string, readonly number[]>;
  const read: FacilitiesPorts['read'] = {
    isOpen: (facility) => {
      typeOf(facility);
      return isOpen(facility);
    },
    occupancy: (facility, role) => {
      typeOf(facility);
      return occupancy(facility, role);
    },
    placeOf: (traveller) => {
      const place = placeOf(traveller);
      return place < 0 ? undefined : place;
    },
    waitsAt: (traveller) => {
      const place = waitsAt(traveller);
      return place < 0 ? undefined : place;
    },
    waiting: (facility) => {
      typeOf(facility);
      return states.view().col('waiting').get(facility);
    },
    nextVisitor: (facility) => {
      typeOf(facility);
      return nextVisitor(facility);
    },
    carsAt: (facility) => typeOf(facility).cars,
    alarmSince: (facility) => {
      typeOf(facility);
      return events.read.closedSince(facility);
    },
    placesFor: (activity) => (places[activity] ??= Object.freeze(Array.from({ length: world.facilityCount }, (_, f) => f).filter((f) => roleIn(typeOf(f), activity) === 'visitor'))),
  };
  const request: FacilitiesPorts['request'] = {
    requestEntry: (traveller, facility, activity, companions = []) => {
      const type = typeOf(facility);
      const people = [traveller, ...companions];
      people.forEach((t, i) => {
        const wrong = placeOf(t) >= 0 ? `still inside ${placeOf(t)}` : waitsAt(t) >= 0 && (waitsAt(t) !== facility || t !== traveller) ? `still waiting at ${waitsAt(t)}` : people.indexOf(t) !== i ? 'twice in the group' : undefined;
        if (wrong !== undefined) throw new KernelError('state', `traveller ${t} cannot enter facility ${facility}: ${wrong}`);
      });
      const role = roleIn(type, activity);
      if (role === undefined) return 'notEligible';
      if (!isOpen(facility) && !(role === 'staff' && staffMayEnter(facility))) return 'closed';
      if (!hasRoom(facility, role, people.length) || (role === 'visitor' && ![-1, traveller].includes(endOf(facility, 'first')))) return 'full';
      if (waitsAt(traveller) === facility) removeFromQueue(traveller, facility);
      for (const t of people) {
        createRow(t);
        occupants.col('place')[t] = facility + 1;
        occupants.col('role')[t] = CAPACITY_ROLES.indexOf(role);
      }
      count(facility, role, people.length);
      if (!isOpen(facility)) openIfReady(facility);
      return 'admitted';
    },
    leave: (traveller) => {
      const place = placeOf(traveller);
      if (place < 0) throw new KernelError('state', `traveller ${traveller} is inside no facility`);
      count(place, CAPACITY_ROLES[occupants.view().col('role').get(traveller)] as CapacityRole, -1);
      occupants.col('place')[traveller] = 0;
      occupants.col('role')[traveller] = 0;
      if (nextVisitor(place) !== undefined) messages.send('placeFree', { facility: place });
    },
    joinQueue: (traveller, facility) => {
      typeOf(facility);
      if (placeOf(traveller) >= 0 || waitsAt(traveller) >= 0) throw new KernelError('state', `traveller ${traveller} is inside a facility or waits already`);
      const last = endOf(facility, 'last');
      if (!isOpen(facility) || world.capacity(facility, 'visitor') === 0 || (last < 0 && hasRoom(facility, 'visitor'))) throw new KernelError('state', `facility ${facility} is not full`);
      createRow(traveller);
      if (last < 0) states.col('first')[facility] = traveller + 1;
      else occupants.col('next')[last] = traveller + 1;
      states.col('last')[facility] = traveller + 1;
      occupants.col('waitsAt')[traveller] = facility + 1;
      states.col('waiting')[facility]! += 1;
    },
    leaveQueue: (traveller) => {
      const place = waitsAt(traveller);
      if (place < 0) throw new KernelError('state', `traveller ${traveller} waits nowhere`);
      removeFromQueue(traveller, place);
    },
  };

  return {
    name: NAME,
    order: DOMAIN_ORDER.facilities,
    requires: ['cityevents'],
    register(ctx) {
      world = ctx.world;
      types = facilityTypesSchema.parse(ctx.packs.get(CORE_PACK_ID)?.sections['facilityTypes']);
      states = ctx.createTable(FACILITY_STATE, { initialCapacity: world.facilityCount });
      occupants = ctx.createTable(OCCUPANT);
      messages = ctx.messages(MESSAGES);
      events = ctx.portsOf<CityEventsPorts>('cityevents');
      ctx.subscribe<CityEventsMessages, 'buildingCloses'>('buildingCloses', ({ payload: { facility } }) => {
        if (isOpen(facility)) states.col('open')[facility] = CLOSED;
        messages.send('facilityAlarm', { facility });
      });
      ctx.subscribe<CityEventsMessages, 'buildingOpens'>('buildingOpens', ({ payload: { facility } }) => {
        if (states.view().col('open').get(facility) === CLOSED) openIfReady(facility);
      });
      ctx.subscribe<CityEventsMessages, 'moreRoom'>('moreRoom', ({ payload: { facility } }) => {
        if (nextVisitor(facility) !== undefined) messages.send('placeFree', { facility });
      });
      now = () => ctx.clock.now;
      const dayKindOf = (day: number) => ctx.clock.dayKindOf(day);
      withinHours = (facility, time) => isOpenAt(typeOf(facility).hours, simTime(time), dayKindOf);
      const scheduleNext = (facility: number): void => {
        const t = nextChange(typeOf(facility).hours, ctx.clock.now, dayKindOf);
        if (t !== undefined) ctx.scheduler.schedule(t, EVENTS.ids.hoursChange, facility);
      };
      ctx.events(EVENTS, ({ target }) => {
        // A place that a command opened earlier stays open when its hours begin.
        if (!isOpen(target) || !withinHours(target, now())) setState(target, CLOSED);
        openIfReady(target);
        scheduleNext(target);
      });
      ctx.commands<SetFacilityOpen>(COMMANDS, ({ facility, open }) => {
        // Commands come from a client, so a bad one is ignored. So is closing a place that is always
        // open: nothing would open it again, and residents would have nowhere to go.
        if (!isFacility(facility) || typeof open !== 'boolean' || typeOf(facility).hours === 'always') return;
        if (open && events.read.closedSince(facility) !== undefined) return;
        setState(facility, open ? OPEN : SHUT);
      });
      ctx.exposePorts<FacilitiesPorts['read'], FacilitiesPorts['request']>({ read, request });
      start = () => {
        for (let f = 0; f < world.facilityCount; f++) {
          states.alloc();
          openIfReady(f);
          scheduleNext(f);
        }
      };
    },
    init: () => start(),
    checkInvariants() {
      const problems: string[] = [];
      const inside = Array.from({ length: world.facilityCount }, () => CAPACITY_ROLES.map(() => 0));
      for (let i = 0; i < occupants.count; i++) {
        const row = inside[placeOf(i)];
        const role = occupants.view().col('role').get(i);
        if (row !== undefined) row[role] = (row[role] ?? 0) + 1;
      }
      let queued = 0;
      inside.forEach((row, f) => {
        const waiting = states.view().col('waiting').get(f);
        let [last, length] = [-1, 0];
        // A queue that never ends is longer than its number says.
        for (let t = endOf(f, 'first'); t >= 0 && length <= waiting; t = occupants.view().col('next').get(t) - 1) {
          if (waitsAt(t) !== f || placeOf(t) >= 0) problems.push(`traveller ${t} is in the queue of facility ${f}, but does not wait there`);
          last = t;
          length += 1;
        }
        queued += length;
        if (length !== waiting || last !== endOf(f, 'last')) problems.push(`the queue of facility ${f} has ${length} people and ends with ${last}, not ${waiting} and ${endOf(f, 'last')}`);
        if (last >= 0 && (!isOpen(f) || hasRoom(f, 'visitor'))) problems.push(`people wait in front of facility ${f}, which is ${isOpen(f) ? 'not full' : 'closed'}`);
        CAPACITY_ROLES.forEach((role, r) => {
          const n = occupancy(f, role);
          if (n !== row[r]) problems.push(`facility ${f} counts ${n} as ${role}, but ${row[r]} are inside`);
          if (!isRoomFor(f, role, n, true)) problems.push(`facility ${f} holds ${n} as ${role}, more than it has room for`);
        });
      });
      let waiting = 0;
      for (let t = 0; t < occupants.count; t++) if (waitsAt(t) >= 0) waiting += 1;
      if (waiting !== queued) problems.push(`${waiting} people wait, but ${queued} are in queues`);
      return problems;
    },
  };
}

function roleIn(type: FacilityType, activity: string): CapacityRole | undefined {
  return Object.hasOwn(type.activities, activity) ? type.activities[activity] : undefined;
}
