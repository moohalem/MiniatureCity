/**
 * The citizens domain (PHASE_1_ARCHITECTURE.md §5.2, §6).
 *
 * When a run starts, it creates the people: every household gets a home and its savings, every student
 * a school seat and every adult a job. Nothing here is random, so a pack always gives the same people.
 *
 * Then they live, for now at home. At 03:00 each of them plans the day. They get up, relax, eat when
 * they are hungry, and go to bed. Each citizen has one pending event, for the next thing that happens.
 *
 * Jobs and money belong to `economy`, and who is inside a building to `facilities`.
 */
import { CORE_PACK_ID, DOMAIN_ORDER, eventKinds, streamIds, type DomainModule, type DomainScheduler } from '@cityscape/contracts';
import type { EconomyPorts } from '@cityscape/economy/ports';
import type { FacilitiesPorts } from '@cityscape/facilities/ports';
import type { MobilityPorts } from '@cityscape/mobility/ports';
import { DAY, dailyCounter, defineSchema, HOUR, KernelError, MINUTE, rand, simTime, type EventHandle, type Table } from '@cityscape/kernel';
import type { CapacityRole, WorldView } from '@cityscape/world';
import { z } from 'zod';
import { activitiesSchema, ACTIVITIES, dayTemplatesSchema, needsSchema, planDay, type Activity, type DayPlan } from './day.js';
import { FULL, levelAfter, percent, timeUntil } from './hunger.js';
import { householdsSchema, LIFE_STAGES } from './households.js';

const NAME = 'citizens';

/** `home` is a facility. Rows are never freed (ADR-033), so indexes are stable, here and in `citizen`. */
const HOUSEHOLD = defineSchema({ name: 'household', version: 1, columns: { home: 'u32' } } as const);
/**
 * `stage` is an index into `LIFE_STAGES`. `school` is 0 without a seat, or the facility's index + 1.
 * They have done `activity`, an index into `ACTIVITIES`, since the time `since`, when their level was
 * `hunger`. `getUp`, `leave` and `bedtime` are the plan of the day (`DayPlan`). `wake` is their event.
 */
const CITIZEN = defineSchema({
  name: 'citizen',
  version: 2,
  columns: {
    household: 'u32', stage: 'u8', school: 'u32',
    activity: 'u8', since: 'f64', hunger: 'u32',
    getUp: 'f64', leave: 'f64', bedtime: 'f64', wake: 'handle',
  },
} as const);

const EVENTS = eventKinds(NAME, { wake: 5001 });
const STREAMS = streamIds(NAME, { day: 5001 });

/** Why a citizen wakes up. The number is the event's `arg`; of two at the same time, the first one wins. */
const REASONS = ['plan', 'activityEnd', 'getUp', 'bedtime', 'hungry'] as const;
/** What they do then. After planning, they go on with what they were doing. */
const NEXT: Readonly<Record<Exclude<(typeof REASONS)[number], 'plan'>, Activity>> = { activityEnd: 'relax', getUp: 'relax', bedtime: 'sleep', hungry: 'eat' };
const PLAN_TIME = 3 * HOUR;

/** Of the sections of other packages, only what citizens need. */
const facilityTypeIds = z.array(z.object({ id: z.string() }));

export function createCitizens(): DomainModule {
  let world!: WorldView;
  let households!: Table<typeof HOUSEHOLD, string>;
  let citizens!: Table<typeof CITIZEN, string>;
  let createPeople!: () => void;
  let scheduler!: DomainScheduler;

  /** The capacity for `role` of every facility. */
  const room = (role: CapacityRole): number[] => Array.from({ length: world.facilityCount }, (_, f) => world.capacity(f, role));
  /** Facilities with room for `role`, in world order. */
  const placesWith = (role: CapacityRole): number[] => room(role).flatMap((n, f) => (n > 0 ? [f] : []));
  /** `places` from the nearest to the farthest in a straight line; ties go to the lower index. */
  const nearestFirst = (from: number, places: readonly number[]): number[] => {
    const distance = (to: number): number => {
      const [a, b] = [world.entrance(from, 0), world.entrance(to, 0)];
      const [dx, dy] = [world.nodeX(a) - world.nodeX(b), world.nodeY(a) - world.nodeY(b)];
      return dx * dx + dy * dy;
    };
    return places.toSorted((a, b) => distance(a) - distance(b) || a - b);
  };
  /** People per facility, counted from the stored rows: who lives there, or who has a seat there. */
  const countPeople = (role: 'resident' | 'student'): number[] => {
    const counts = Array.from({ length: world.facilityCount }, () => 0);
    const [household, school] = [citizens.view().col('household'), citizens.view().col('school')];
    const home = households.view().col('home');
    for (let c = 0; c < citizens.count; c++) {
      const place = role === 'resident' ? home.get(household.get(c)) : school.get(c) - 1;
      if (place >= 0) counts[place]! += 1;
    }
    return counts;
  };

  return {
    name: NAME,
    order: DOMAIN_ORDER.citizens,
    requires: ['facilities', 'economy', 'mobility'],
    register(ctx) {
      world = ctx.world;
      scheduler = ctx.scheduler;
      const sections = ctx.packs.get(CORE_PACK_ID)?.sections;
      const kinds = householdsSchema.parse(sections?.['households']);
      const types = facilityTypeIds.parse(sections?.['facilityTypes']);
      const { hunger } = needsSchema.parse(sections?.['needs']);
      const activities = activitiesSchema.parse(sections?.['activities']);
      const templates = dayTemplatesSchema.parse(sections?.['dayTemplates']);
      households = ctx.createTable(HOUSEHOLD);
      citizens = ctx.createTable(CITIZEN);
      const facilities = ctx.portsOf<FacilitiesPorts>('facilities');
      const economy = ctx.portsOf<EconomyPorts>('economy');
      const mobility = ctx.portsOf<MobilityPorts>('mobility');

      /** When people start to work at the facility, if its type has working hours. */
      const workStarts = (facility: number): string | undefined => {
        const { id } = types[world.facilityType(facility)] as { id: string };
        return Object.hasOwn(templates.work, id) ? templates.work[id]![0] : undefined;
      };

      const get = (citizen: number, column: 'household' | 'stage' | 'school' | 'activity' | 'since' | 'hunger' | keyof DayPlan): number => citizens.view().col(column).get(citizen);
      const hungerNow = (c: number): number => levelAfter(get(c, 'hunger'), activities[ACTIVITIES[get(c, 'activity')]!].hunger, ctx.clock.now - get(c, 'since'));
      const begin = (c: number, activity: Activity): void => {
        const level = hungerNow(c);
        citizens.col('hunger')[c] = level;
        citizens.col('activity')[c] = ACTIVITIES.indexOf(activity);
        citizens.col('since')[c] = ctx.clock.now;
      };

      /** Where the citizen works or studies on a workday, and when that starts. */
      const dutyOf = (c: number): { place: number; starts: string } | undefined => {
        const school = get(c, 'school');
        if (school > 0) return { place: school - 1, starts: templates.study[0] };
        const job = economy.read.positionOf(c);
        return job && { place: job.facility, starts: workStarts(job.facility)! };
      };
      const plan = (c: number): void => {
        const { day, dayKind } = ctx.clock;
        const home = households.view().col('home').get(get(c, 'household'));
        const duty = dayKind === 'weekday' ? dutyOf(c) : undefined;
        const today = planDay(templates, day, LIFE_STAGES[get(c, 'stage')]!, duty && { starts: duty.starts, walk: mobility.read.walkTime(home, duty.place) }, (slot) =>
          rand(ctx.config.seed, STREAMS.ids.day, c, dailyCounter(day, slot)),
        );
        for (const column of ['getUp', 'leave', 'bedtime'] as const) citizens.col(column)[c] = today[column];
      };

      /** Sets the citizen's one event, to the first thing that happens next. A time that has passed counts as now. */
      const setWake = (c: number): void => {
        const { now, day, timeOfDay } = ctx.clock;
        const [activity, since] = [ACTIVITIES[get(c, 'activity')]!, get(c, 'since')];
        const times: Record<(typeof REASONS)[number], number> = { plan: (timeOfDay < PLAN_TIME ? day : day + 1) * DAY + PLAN_TIME, activityEnd: Infinity, getUp: Infinity, bedtime: Infinity, hungry: Infinity };
        if (activity === 'eat') times.activityEnd = since + activities.eat.minutes * MINUTE;
        // An earlier `getUp` is from the plan of the day that is ending.
        if (activity === 'sleep' && get(c, 'getUp') > since) times.getUp = get(c, 'getUp');
        if (activity === 'relax') {
          const [level, urgent] = [hungerNow(c), percent(hunger.urgent)];
          times.bedtime = get(c, 'bedtime');
          times.hungry = level <= urgent ? now : now + timeUntil(level, activities.relax.hunger, urgent);
        }
        const reason = REASONS.reduce((first, r) => (Math.max(times[r], now) < Math.max(times[first], now) ? r : first));
        citizens.col('wake')[c] = scheduler.schedule(simTime(Math.max(times[reason], now)), EVENTS.ids.wake, c, REASONS.indexOf(reason));
      };

      ctx.streams(STREAMS);
      ctx.events(EVENTS, ({ target, arg }) => {
        const reason = REASONS[arg]!;
        if (reason === 'plan') plan(target);
        else begin(target, NEXT[reason]);
        setWake(target);
      });

      createPeople = () => {
        const [homes, schools, businesses] = [placesWith('resident'), placesWith('student'), placesWith('staff')];
        const [beds, seats] = [room('resident'), room('student')];
        /** The home at which the next household starts to look, so that homes take turns. */
        let turn = 0;
        for (const { id, count, members, savings } of kinds) {
          for (let n = 0; n < count; n++) {
            const household = households.count;
            const fail = (what: string): never => {
              throw new KernelError('range', `household ${household} ('${id}') does not fit in the district: ${what}`);
            };

            const home = [...homes.slice(turn), ...homes.slice(0, turn)].find((f) => beds[f]! >= members.length) ?? fail('no home has enough room');
            beds[home]! -= members.length;
            turn = homes.indexOf(home) + 1;
            households.alloc();
            households.col('home')[household] = home;
            economy.request.openHousehold(household, savings);

            for (const stage of members) {
              const citizen = citizens.count;
              citizens.alloc();
              citizens.col('household')[citizen] = household;
              citizens.col('stage')[citizen] = LIFE_STAGES.indexOf(stage);
              if (stage === 'student') {
                const school = nearestFirst(home, schools).find((f) => seats[f]! > 0) ?? fail('no school has a free seat');
                seats[school]! -= 1;
                citizens.col('school')[citizen] = school + 1;
              }
              citizens.col('activity')[citizen] = ACTIVITIES.indexOf('sleep');
              citizens.col('hunger')[citizen] = percent(hunger.start);
              if (stage === 'adult' && !nearestFirst(home, businesses).some((f) => economy.request.hire(citizen, household, f) === 'hired')) fail('no business has a vacancy');
              const job = economy.read.positionOf(citizen);
              if (job && workStarts(job.facility) === undefined) fail(`facility ${job.facility} has no working hours`);
              const entry = facilities.request.requestEntry(citizen, home, 'sleep');
              if (entry !== 'admitted') fail(`citizen ${citizen} cannot sleep at home (${entry})`);
              setWake(citizen);
            }
          }
        }
      };
    },
    init: () => createPeople(),
    checkInvariants() {
      const problems: string[] = [];
      for (const table of [households, citizens]) if (table.count !== table.highWater) problems.push(`'${table.schema.name}' freed a row`);
      for (const role of ['resident', 'student'] as const) {
        countPeople(role).forEach((n, f) => {
          if (n > world.capacity(f, role)) problems.push(`facility ${f} has ${n} as ${role}, more than ${world.capacity(f, role)}`);
        });
      }
      for (let c = 0; c < citizens.count; c++) {
        if (!scheduler.isPending(citizens.view().col('wake').get(c) as EventHandle)) problems.push(`citizen ${c} has no pending wake-up`);
        const level = citizens.view().col('hunger').get(c);
        if (level > FULL) problems.push(`citizen ${c} has a hunger level of ${level}`);
      }
      return problems;
    },
  };
}
