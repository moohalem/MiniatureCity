/**
 * The facilities domain (PHASE_1_ARCHITECTURE.md §5.2): which buildings are open, and who is inside.
 * All types behave alike; what differs is data (ADR-017, Phase 1 amendment).
 *
 * It never moves anybody. When a place closes, it sends `facilityClosed`, and the domain that owns the
 * people inside calls `leave` for them in the same instant.
 */
import { commandKinds, CORE_PACK_ID, DOMAIN_ORDER, eventKinds, messageKinds, type DomainModule, type MessageSender } from '@cityscape/contracts';
import { defineSchema, KernelError, MAX_INDEX, requireRange, type SimTime, type Table } from '@cityscape/kernel';
import { CAPACITY_ROLES, type CapacityRole, type WorldView } from '@cityscape/world';
import { facilityTypesSchema, type FacilityType } from './facility-types.js';
import { isOpenAt, nextChange } from './hours.js';
import type { FacilitiesMessages, FacilitiesPorts } from './ports.js';

const NAME = 'facilities';

/** One row per facility, at its world index. `staff` to `student` count the people inside per role. */
const FACILITY_STATE = defineSchema({
  name: 'facilityState',
  version: 1,
  columns: { open: 'u8', staff: 'u32', visitor: 'u32', resident: 'u32', student: 'u32' },
} as const);
/** One row per traveller, at its index. `place` is 0 outside, or the facility's index + 1. */
const OCCUPANT = defineSchema({ name: 'occupant', version: 1, columns: { place: 'u32', role: 'u8' } } as const);

/** `hoursChange`: the facility opens or closes by its hours. Each one has a single such event pending. */
const EVENTS = eventKinds(NAME, { hoursChange: 3001 });
const MESSAGES = messageKinds<FacilitiesMessages>()(NAME, ['facilityClosed']);
/** Lasts until the facility's next `hoursChange`. */
export type SetFacilityOpen = { readonly k: 'setFacilityOpen'; readonly facility: number; readonly open: boolean };
const COMMANDS = commandKinds(NAME, ['setFacilityOpen']);

export function createFacilities(): DomainModule {
  let world!: WorldView;
  let types!: readonly FacilityType[];
  let states!: Table<typeof FACILITY_STATE, string>;
  let occupants!: Table<typeof OCCUPANT, string>;
  let messages!: MessageSender<FacilitiesMessages>;
  let start!: () => void;

  const isFacility = (f: unknown): f is number => Number.isInteger(f) && (f as number) >= 0 && (f as number) < world.facilityCount;
  const typeOf = (facility: number): FacilityType => {
    requireRange(isFacility(facility), `no facility ${facility}`);
    return types[world.facilityType(facility)] as FacilityType;
  };
  const isOpen = (facility: number): boolean => states.view().col('open').get(facility) === 1;
  const occupancy = (facility: number, role: CapacityRole): number => states.view().col(role).get(facility);
  /** The facility the traveller is in, or -1. */
  const placeOf = (traveller: number): number => {
    requireRange(Number.isInteger(traveller) && traveller >= 0 && traveller <= MAX_INDEX, `not a traveller: ${traveller}`);
    return traveller < occupants.count ? occupants.view().col('place').get(traveller) - 1 : -1;
  };
  const count = (facility: number, role: CapacityRole, by: 1 | -1): void => {
    states.col(role)[facility] = occupancy(facility, role) + by;
  };
  /** Every opening and closing goes through here, whatever caused it. */
  const setOpen = (facility: number, open: boolean): void => {
    if (isOpen(facility) === open) return;
    states.col('open')[facility] = open ? 1 : 0;
    if (!open) messages.send('facilityClosed', { facility });
  };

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
    placesFor: (activity) => (places[activity] ??= Object.freeze(Array.from({ length: world.facilityCount }, (_, f) => f).filter((f) => roleIn(typeOf(f), activity) === 'visitor'))),
  };
  const request: FacilitiesPorts['request'] = {
    requestEntry: (traveller, facility, activity) => {
      const type = typeOf(facility);
      const place = placeOf(traveller);
      if (place >= 0) throw new KernelError('state', `traveller ${traveller} cannot enter facility ${facility}: still inside ${place}`);
      const role = roleIn(type, activity);
      if (role === undefined) return 'notEligible';
      if (!isOpen(facility)) return 'closed';
      if (occupancy(facility, role) >= world.capacity(facility, role)) return 'full';
      while (occupants.count <= traveller) occupants.alloc();
      occupants.col('place')[traveller] = facility + 1;
      occupants.col('role')[traveller] = CAPACITY_ROLES.indexOf(role);
      count(facility, role, 1);
      return 'admitted';
    },
    leave: (traveller) => {
      const place = placeOf(traveller);
      if (place < 0) throw new KernelError('state', `traveller ${traveller} is inside no facility`);
      count(place, CAPACITY_ROLES[occupants.view().col('role').get(traveller)] as CapacityRole, -1);
      occupants.col('place')[traveller] = 0;
      occupants.col('role')[traveller] = 0;
    },
  };

  return {
    name: NAME,
    order: DOMAIN_ORDER.facilities,
    register(ctx) {
      world = ctx.world;
      types = facilityTypesSchema.parse(ctx.packs.get(CORE_PACK_ID)?.sections['facilityTypes']);
      states = ctx.createTable(FACILITY_STATE, { initialCapacity: world.facilityCount });
      occupants = ctx.createTable(OCCUPANT);
      messages = ctx.messages(MESSAGES);
      const { startDayOfWeek } = ctx.config;
      const scheduleNext = (facility: number, now: SimTime): void => {
        const t = nextChange(typeOf(facility).hours, now, startDayOfWeek);
        if (t !== undefined) ctx.scheduler.schedule(t, EVENTS.ids.hoursChange, facility);
      };
      ctx.events(EVENTS, ({ target, time }) => {
        setOpen(target, isOpenAt(typeOf(target).hours, time, startDayOfWeek));
        scheduleNext(target, time);
      });
      ctx.commands<SetFacilityOpen>(COMMANDS, ({ facility, open }) => {
        // Commands come from a client, so a bad one is ignored. So is closing a place that is always
        // open: nothing would open it again, and residents would have nowhere to go.
        if (!isFacility(facility) || typeof open !== 'boolean' || typeOf(facility).hours === 'always') return;
        setOpen(facility, open);
      });
      ctx.exposePorts<FacilitiesPorts['read'], FacilitiesPorts['request']>({ read, request });
      start = () => {
        const { now } = ctx.clock;
        for (let f = 0; f < world.facilityCount; f++) {
          states.alloc();
          states.col('open')[f] = isOpenAt(typeOf(f).hours, now, startDayOfWeek) ? 1 : 0;
          scheduleNext(f, now);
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
      inside.forEach((row, f) => {
        CAPACITY_ROLES.forEach((role, r) => {
          const n = occupancy(f, role);
          if (n !== row[r]) problems.push(`facility ${f} counts ${n} as ${role}, but ${row[r]} are inside`);
          if (n > world.capacity(f, role)) problems.push(`facility ${f} holds ${n} as ${role}, more than ${world.capacity(f, role)}`);
        });
      });
      return problems;
    },
  };
}

function roleIn(type: FacilityType, activity: string): CapacityRole | undefined {
  return Object.hasOwn(type.activities, activity) ? type.activities[activity] : undefined;
}
