/**
 * The citizens domain (PHASE_1_ARCHITECTURE.md §5.2, §6).
 *
 * When a run starts, it creates the people: every household gets a home and its savings, every student
 * a school seat and every adult a job with a shift. Nothing here is random, so a pack always gives the same people.
 *
 * Then they live. At 03:00 each of them plans the day. They go to work and school, eat when they are
 * hungry, buy groceries, go out in their free time, relax and sleep. Parents take their small children to school and fetch
 * them, and one of them stays at home while a child is there. `decide` says what comes next. Each citizen has one pending
 * event, for the next time that something happens by itself.
 *
 * Jobs and money belong to `economy`, and who is inside a building to `facilities`.
 */
import { CORE_PACK_ID, DOMAIN_ORDER, eventKinds, streamIds, type DomainModule, type DomainScheduler } from '@cityscape/contracts';
import type { EconomyPorts } from '@cityscape/economy/ports';
import type { FacilitiesMessages, FacilitiesPorts } from '@cityscape/facilities/ports';
import type { MobilityMessages, MobilityPorts } from '@cityscape/mobility/ports';
import { DAY, dailyCounter, defineSchema, HOUR, KernelError, MINUTE, rand, simTime, type DayKind, type EventHandle, type Table } from '@cityscape/kernel';
import type { CapacityRole, WorldView } from '@cityscape/world';
import { z } from 'zod';
import { choiceSchema, choose, portionsSchema, type Candidate } from './choice.js';
import { activitiesSchema, ACTIVITIES, dayTemplatesSchema, DRAWS, msOfDay, needsSchema, planDay, type Activity, type DayPlan, type DayTemplates } from './day.js';
import { FULL, levelAfter, percent, timeUntil } from './hunger.js';
import { householdsSchema, LIFE_STAGES, settingsSchema, type LifeStage } from './households.js';
import { isFree, leisureSchema, outingStart } from './leisure.js';
import type { CitizensPorts } from './ports.js';

const NAME = 'citizens';

/** `home` is a facility, `portions` the meals in store. Rows are never freed (ADR-033), so indexes are stable, here and in `citizen`. */
const HOUSEHOLD = defineSchema({ name: 'household', version: 2, columns: { home: 'u32', portions: 'u32' } } as const);
/**
 * `stage` is an index into `LIFE_STAGES`. `school` is 0 without a seat, or the facility's index + 1.
 * The members of a household stand next to each other.
 * They have done `activity`, by its stored number (`names`), since the time `since`, when their level was
 * `hunger`. Who is on the way (`walk`, also by bus) or waits in front of a full place (`queue`) will do `goal` there. `getUp`, `leave` and `bedtime` are the plan of the day (`DayPlan`).
 * `out` is when they leave for today's outing, or 0 without one. `take` and `fetch` are when a parent leaves home with the children for
 * school, and when they set off to fetch them; 0 if somebody else does it, or when it is done. `wake` is their event.
 */
const CITIZEN = defineSchema({
  name: 'citizen',
  version: 5,
  columns: {
    household: 'u32', stage: 'u8', school: 'u32',
    activity: 'u8', since: 'f64', hunger: 'u32', goal: 'u8',
    getUp: 'f64', leave: 'f64', bedtime: 'f64', out: 'f64', take: 'f64', fetch: 'f64', wake: 'handle',
  },
} as const);

/**
 * One row for each citizen: their outing of today, if their `out` is not 0. `place` is a facility, and `activity` as in `citizen`.
 * `host` is the citizen who planned it: the same for all who come, and themselves if they planned it.
 */
const OUTING = defineSchema({ name: 'outing', version: 2, columns: { place: 'u32', activity: 'u8', start: 'f64', end: 'f64', host: 'u32' } } as const);

const EVENTS = eventKinds(NAME, { wake: 5001 });
const STREAMS = streamIds(NAME, { day: 5001 });

/**
 * Why a citizen wakes up. The number is the event's `arg`; of two at the same time, the first one wins.
 * After `plan` they go on with what they were doing, and after every other reason they decide.
 */
const REASONS = ['plan', 'activityEnd', 'getUp', 'take', 'fetch', 'leave', 'out', 'snack', 'bedtime', 'hungry'] as const;
type Reason = (typeof REASONS)[number];
const PLAN_TIME = 3 * HOUR;
/** Somebody who is hungry and finds nothing to eat tries again after this time. */
const TRY_AGAIN = 30 * MINUTE;
const HALF_HOUR = 30 * MINUTE;
/** People choose among this many of the nearest places. */
const NEAREST = 12;
/** Nobody waits longer in a queue. */
const PATIENCE = 15 * MINUTE;
/** A visit to a café or shop: the queue, and 30 minutes inside. */
const VISIT = PATIENCE + 30 * MINUTE;
/** An outing is dropped if somebody cannot set off within this time after its start. */
const LATEST = 30 * MINUTE;
/** This long before they leave for an outing without food, people eat at home if their hunger level is at `PECKISH` or below. */
const SNACK = 45 * MINUTE;
const PECKISH = percent(50);
/** Retired people within a square of this many metres can be friends. */
const NEIGHBOURHOOD = 400;

/** Row indexes. The parents are the adults of a household with small children; without any, there are none. */
interface Family {
  readonly members: number[];
  readonly parents: readonly number[];
  readonly children: readonly number[];
}

/** Of the sections of other packages, only what citizens need. */
const facilityTypeIds = z.array(z.object({ id: z.string() }));

export function createCitizens(): DomainModule {
  let world!: WorldView;
  let households!: Table<typeof HOUSEHOLD, string>;
  let citizens!: Table<typeof CITIZEN, string>;
  let outings!: Table<typeof OUTING, string>;
  /** The name of each activity, by its stored number. */
  let names: readonly Activity[] = ACTIVITIES;
  let facilities!: FacilitiesPorts;
  let mobility!: MobilityPorts;
  let createPeople!: () => void;
  let scheduler!: DomainScheduler;

  const activityOf = (c: number): Activity => names[citizens.view().col('activity').get(c)]!;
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
      const { householdLists } = settingsSchema.parse(ctx.settings);
      const types = facilityTypeIds.parse(sections?.['facilityTypes']);
      const { hunger } = needsSchema.parse(sections?.['needs']);
      const URGENT = percent(hunger.urgent);
      const activities = activitiesSchema.parse(sections?.['activities']);
      names = [...ACTIVITIES, ...Object.keys(activities).filter((name) => !(ACTIVITIES as readonly string[]).includes(name))];
      const leisure = leisureSchema.parse(sections?.['leisure']);
      for (const name of leisure.activities) if (!names.includes(name)) throw new KernelError('range', `the outing '${name}' is no activity`);
      const portions = portionsSchema.parse(sections?.['portions']);
      const weights = choiceSchema.parse(sections?.['choice']);
      const templates = dayTemplatesSchema.parse(sections?.['dayTemplates']);
      households = ctx.createTable(HOUSEHOLD);
      citizens = ctx.createTable(CITIZEN);
      outings = ctx.createTable(OUTING);
      facilities = ctx.portsOf<FacilitiesPorts>('facilities');
      const economy = ctx.portsOf<EconomyPorts>('economy');
      mobility = ctx.portsOf<MobilityPorts>('mobility');

      /** The shifts at a business. `economy` refuses one without any. */
      const shiftsAt = (facility: number): DayTemplates['work'][string] => templates.work[types[world.facilityType(facility)]!.id]!;

      const get = (citizen: number, column: 'household' | 'stage' | 'school' | 'activity' | 'since' | 'hunger' | 'goal' | 'out' | 'take' | 'fetch' | 'wake' | keyof DayPlan): number => citizens.view().col(column).get(citizen);
      /** On the way, or in a queue. */
      const isComing = (c: number): boolean => ['walk', 'queue'].includes(activityOf(c));
      const goalOf = (c: number): Activity => names[get(c, 'goal')]!;
      const homeOf = (c: number): number => households.view().col('home').get(get(c, 'household'));
      const portionsOf = (household: number): number => households.view().col('portions').get(household);
      const hungerNow = (c: number): number => levelAfter(get(c, 'hunger'), activities[activityOf(c)]!.hunger, ctx.clock.now - get(c, 'since'));
      const randomOf = (c: number, slot: number): number => rand(ctx.config.seed, STREAMS.ids.day, c, dailyCounter(ctx.clock.day, slot));

      const stageOf = (c: number): LifeStage => LIFE_STAGES[get(c, 'stage')]!;
      /** By household. They never change. Not saved. */
      let families: Family[] | undefined;
      const familyOf = (c: number): Family => {
        if (families === undefined) {
          const members: number[][] = [];
          for (let m = 0; m < citizens.count; m++) (members[get(m, 'household')] ??= []).push(m);
          families = members.map((all) => {
            const children = all.filter((m) => stageOf(m) === 'child');
            return { members: all, children, parents: children.length > 0 ? all.filter((m) => stageOf(m) === 'adult') : [] };
          });
        }
        return families[get(c, 'household')]!;
      };
      /** The facility they are in, or at whose entrance they have just arrived. A family arrives together, but goes in one by one at home. */
      const whereIs = (c: number): number | undefined => facilities.read.placeOf(c) ?? mobility.read.standsAt(c);
      /** Is a small child of theirs at home, without another parent who stays there? Then this parent cannot leave, and goes straight home from elsewhere. */
      const isNeeded = (c: number): boolean => {
        const { parents, children } = familyOf(c);
        const atHome = (m: number): boolean => whereIs(m) === homeOf(c);
        const isLeaving = (p: number): boolean => dutyNow(p) !== undefined || (get(p, 'out') > 0 && ctx.clock.now >= get(p, 'out'));
        return parents.includes(c) && children.some(atHome) && !parents.some((p) => p !== c && atHome(p) && !isLeaving(p));
      };

      /** Where the citizen works or studies, on which days, and from when to when. */
      const dutyOf = (c: number): { place: number; days: DayKind; hours: readonly [string, string] } | undefined => {
        const school = get(c, 'school');
        if (school > 0) return { place: school - 1, days: 'weekday', hours: templates.study };
        const job = economy.read.positionOf(c);
        return job && { place: job.facility, ...shiftsAt(job.facility)[job.shift]! };
      };
      /** Work or school, if it is today. */
      const dutyToday = (c: number): ReturnType<typeof dutyOf> => {
        const duty = dutyOf(c);
        return duty?.days === ctx.clock.dayKind ? duty : undefined;
      };
      const today = (hhmm: string): number => ctx.clock.day * DAY + msOfDay(hhmm);
      /** When work or school ends on the day of `leave`. */
      const dutyEnds = (c: number): number => Math.floor(get(c, 'leave') / DAY) * DAY + msOfDay(dutyOf(c)!.hours[1]);
      /** The place of work or school during its hours, the walk there included. */
      const dutyNow = (c: number): number | undefined => {
        const leave = get(c, 'leave');
        return leave > 0 && ctx.clock.now >= leave && ctx.clock.now < dutyEnds(c) ? dutyOf(c)!.place : undefined;
      };

      /** For each activity and building, the nearest places on foot, and all shops. Neither ever changes. Not saved. */
      const nearest = Object.create(null) as Record<Activity, (readonly number[])[]>;
      const placesNear = (base: number, activity: Activity): readonly number[] => {
        const known = (nearest[activity] ??= []);
        return (known[base] ??= facilities.read
          .placesFor(activity)
          .map((place) => ({ place, walk: mobility.read.walkTime(base, place) }))
          .sort((a, b) => a.walk - b.walk || a.place - b.place)
          .slice(0, activity === 'shop' ? undefined : NEAREST)
          .map(({ place }) => place));
      };

      const outing = (c: number, column: 'place' | 'activity' | 'start' | 'end' | 'host'): number => outings.view().col(column).get(c);
      const outingActivity = (c: number): Activity => names[outing(c, 'activity')]!;
      const dropOuting = (c: number): void => {
        citizens.col('out')[c] = 0;
      };
      /** Did the citizen set off for their outing at `since`, or begin it then? `place` and `activity` say what they do. */
      const isOuting = (c: number, place: number | undefined, activity: Activity, since: number): boolean => {
        const out = get(c, 'out');
        return out > 0 && since >= out && since < outing(c, 'end') && place === outing(c, 'place') && activity === outingActivity(c);
      };
      const isAdult = (c: number): boolean => stageOf(c) === 'adult';
      /** Who of the family goes on the same outing, with the citizen. Nobody without an outing. */
      const partyOf = (c: number): number[] => (get(c, 'out') > 0 ? familyOf(c).members.filter((m) => get(m, 'out') > 0 && outing(m, 'host') === outing(c, 'host')) : []);
      /** Those of the family who are now in or in front of `at` and on the same outing. Small children need a parent. */
      const partyAt = (c: number, at: number): number[] => {
        const there = partyOf(c).filter((m) => whereIs(m) === at);
        return there.some(isAdult) ? there : there.filter((m) => stageOf(m) !== 'child');
      };
      /** When they have to be at home again, to leave for work, school or an outing. */
      const nextLeaving = (c: number): number => {
        const { now } = ctx.clock;
        const [leave, out] = [get(c, 'leave'), get(c, 'out')];
        const snack = out > 0 && outingActivity(c) !== 'eat' && out - SNACK > now ? out - SNACK : out;
        const times = [leave, snack, get(c, 'take'), get(c, 'fetch')];
        // Unless all small children are at school, they have to be back before the other parent leaves. One who is out can come home before that.
        const { parents, children } = familyOf(c);
        if (parents.includes(c) && children.some((child) => whereIs(child) !== get(child, 'school') - 1)) {
          for (const p of parents) if (p !== c) times.push(get(p, 'leave'), get(p, 'out'));
        }
        return Math.min(...times.filter((t) => t > now));
      };
      /** By citizen: those next to them in the circle of their workplace, school or neighbourhood. They never change. Not saved. */
      let friends: number[][] | undefined;
      const friendsOf = (c: number): readonly number[] => {
        if (friends === undefined) {
          const circles = Object.create(null) as Record<string, number[]>;
          for (let m = 0; m < citizens.count; m++) {
            const stage = stageOf(m);
            const door = world.entrance(homeOf(m), 0);
            const square = (metres: number): number => Math.floor(metres / NEIGHBOURHOOD);
            if (stage !== 'child') (circles[`${stage} ${dutyOf(m)?.place ?? `${square(world.nodeX(door))},${square(world.nodeY(door))}`}`] ??= []).push(m);
          }
          friends = Array.from({ length: citizens.count }, () => []);
          for (const circle of Object.values(circles)) {
            circle.forEach((m, i) => {
              const next = [-2, -1, 1, 2].map((step) => circle.at((i + step) % circle.length)!);
              friends![m] = next.filter((f, n) => next.indexOf(f) === n && get(f, 'household') !== get(m, 'household'));
            });
          }
        }
        return friends[c]!;
      };

      const planOuting = (c: number): void => {
        const { day, dayKind } = ctx.clock;
        const isPlanned = (p: number): boolean => get(p, 'out') > 0 && outing(p, 'start') >= day * DAY;
        // Somebody has asked them already.
        if (isPlanned(c)) return;
        dropOuting(c);
        if (stageOf(c) === 'child') return;
        if (100 * randomOf(c, DRAWS.outing) >= leisure.chance[dayKind]) return;
        const start = outingStart(leisure, day, dayKind, randomOf(c, DRAWS.outingStart));
        const end = start + leisure.minutes * MINUTE;
        const hasTime = (p: number): boolean => {
          const duty = dutyToday(p);
          return duty === undefined || isFree(start, end, today(duty.hours[0]), today(duty.hours[1]));
        };
        const canCome = (p: number): boolean => !isPlanned(p) && hasTime(p);
        if (!canCome(c)) return;
        const activity = leisure.activities[Math.floor(randomOf(c, DRAWS.outingActivity) * leisure.activities.length)]!;
        const canPay = (p: number, people: number): boolean => economy.read.discretionaryBudget(get(p, 'household')) >= people * economy.read.price(activity);
        if (!canPay(c, 1)) return;
        const home = homeOf(c);
        const choice = choose(placesNear(home, activity).map((place) => ({ place, walk: 2 * mobility.read.walkTime(home, place), cost: 0 })), weights, randomOf(c, DRAWS.outingPlace));
        if (choice === undefined) return;

        /** Is `p` back before the other parent leaves for work, however early that is? Nobody waits at home when it is time for work. */
        const isBackFor = (p: number, other: number): boolean => {
          const duty = dutyToday(other);
          if (duty === undefined || today(duty.hours[0]) < start) return true;
          return end + mobility.read.walkTime(choice.place, homeOf(p)) <= today(duty.hours[0]) - mobility.read.walkTime(homeOf(p), duty.place) - templates.early * MINUTE;
        };
        /** The other parent stays with the children, so it depends on their day too. */
        const canLeaveFamily = (p: number): boolean => {
          const { parents } = familyOf(p);
          return !parents.includes(p) || parents.every((o) => o === p || (hasTime(o) && isBackFor(p, o) && (!isPlanned(o) || isFree(start, end, outing(o, 'start'), outing(o, 'end')))));
        };

        const family = familyOf(c).members.filter((m) => m === c || canCome(m));
        const party = family.some(isAdult) ? family : family.filter((m) => stageOf(m) !== 'child');
        const join = (p: number): void => {
          outings.col('place')[p] = choice.place;
          outings.col('activity')[p] = names.indexOf(activity);
          outings.col('start')[p] = start;
          outings.col('end')[p] = end;
          outings.col('host')[p] = c;
          citizens.col('out')[p] = start - mobility.read.walkTime(homeOf(p), choice.place);
        };
        if (dayKind === 'weekend' && 100 * randomOf(c, DRAWS.company) < leisure.family && party.length > 1 && canPay(c, party.length)) return party.forEach(join);
        if (!canLeaveFamily(c)) return;
        join(c);
        // One after the other, because of two parents who are both asked, only one can come.
        friendsOf(c).forEach((f, i) => {
          if (100 * randomOf(c, DRAWS.friend + i) < leisure.friend && canCome(f) && canLeaveFamily(f) && canPay(f, 1)) join(f);
        });
      };

      /** The school of the small children in the family. */
      const schoolOf = (c: number): number => get(familyOf(c).children[0]!, 'school') - 1;
      /** The parent whose work starts latest takes the children to school, and the one whose work ends earliest fetches them. */
      const planSchool = (c: number): void => {
        const { parents, children } = familyOf(c);
        const [getUp, take, fetch] = [citizens.col('getUp'), citizens.col('take'), citizens.col('fetch')];
        take[c] = fetch[c] = 0;
        if (ctx.clock.dayKind !== 'weekday' || ![...parents, ...children].includes(c)) return;
        const [home, school] = [homeOf(c), schoolOf(c)];
        const { walkTime } = mobility.read;
        // Hours compare as text. Of two shifts that end together, the one that started first counts as the earlier.
        const [startOf, endOf] = [(p: number) => dutyToday(p)?.hours[0] ?? '24:00', (p: number) => dutyToday(p)?.hours.toReversed().join() ?? ''];
        const taker = parents.reduce((a, b) => (startOf(b) > startOf(a) ? b : a));
        const fetcher = parents.reduce((a, b) => (endOf(b) < endOf(a) ? b : a));
        const leaves = today(templates.study[0]) - walkTime(home, school) - Math.floor(randomOf(taker, DRAWS.escort) * (60 * templates.early + 1)) * 1000;
        if (c === taker) {
          take[c] = leaves;
          // Work comes after school, even if it starts too soon for that.
          const leave = citizens.col('leave');
          if (leave[c]! > 0) leave[c] = Math.max(leave[c]!, leaves);
        }
        if (c === taker || children.includes(c)) getUp[c] = Math.min(getUp[c]!, leaves - templates.morning * MINUTE);
        if (c !== fetcher) return;
        const [ends, duty] = [today(templates.study[1]), dutyToday(c)];
        const fromWork = duty === undefined ? Infinity : ends - walkTime(duty.place, school);
        fetch[c] = duty && today(duty.hours[0]) <= fromWork && fromWork < today(duty.hours[1]) ? fromWork : ends - walkTime(home, school);
      };

      const plan = (c: number): void => {
        // Children leave when their parent does.
        const duty = stageOf(c) === 'child' ? undefined : dutyToday(c);
        const times = planDay(templates, ctx.clock.day, stageOf(c), duty && { starts: duty.hours[0], walk: mobility.read.walkTime(homeOf(c), duty.place) }, (slot) => randomOf(c, slot));
        for (const column of ['getUp', 'leave', 'bedtime'] as const) citizens.col(column)[c] = times[column];
        planSchool(c);
        planOuting(c);
      };

      /** Sets the citizen's one event, to the first thing that happens next. A time that has passed counts as now. They must have no other event. */
      const setWake = (c: number): void => {
        const { now, day, timeOfDay } = ctx.clock;
        const [activity, since, isChild] = [activityOf(c), get(c, 'since'), stageOf(c) === 'child'];
        const times: Record<Reason, number> = { plan: (timeOfDay < PLAN_TIME ? day : day + 1) * DAY + PLAN_TIME, activityEnd: Infinity, getUp: Infinity, take: Infinity, fetch: Infinity, leave: Infinity, out: Infinity, snack: Infinity, bedtime: Infinity, hungry: Infinity };
        if (isOuting(c, facilities.read.placeOf(c), activity, since)) times.activityEnd = outing(c, 'end');
        else if (activity === 'eat' || activity === 'shop') times.activityEnd = since + activities[activity].minutes * MINUTE;
        if (activity === 'work' || activity === 'study') times.activityEnd = isChild ? today(templates.study[1]) : dutyEnds(c);
        // At work, only the time to fetch the children can come: they take them before.
        if (activity === 'relax' || activity === 'work') for (const reason of ['take', 'fetch'] as const) if (get(c, reason) > since) times[reason] = get(c, reason);
        if (activity === 'queue') times.activityEnd = since + PATIENCE;
        // An earlier `getUp` is from the plan of the day that is ending.
        if (activity === 'sleep' && get(c, 'getUp') > since) times.getUp = get(c, 'getUp');
        if (activity === 'relax') {
          if (get(c, 'leave') > since) times.leave = get(c, 'leave');
          const out = get(c, 'out');
          // Children leave when their parent does.
          if (out > since && !isChild) times.out = out;
          if (out - SNACK > since && outingActivity(c) !== 'eat') times.snack = out - SNACK;
          times.bedtime = get(c, 'bedtime');
        }
        if (activity === 'relax' || activity === 'work' || activity === 'study') {
          const level = get(c, 'hunger');
          times.hungry = since + (level <= URGENT ? TRY_AGAIN : timeUntil(level, activities[activity].hunger, URGENT));
        }
        const reason = REASONS.reduce((first, r) => (Math.max(times[r], now) < Math.max(times[first], now) ? r : first));
        citizens.col('wake')[c] = scheduler.schedule(simTime(Math.max(times[reason], now)), EVENTS.ids.wake, c, REASONS.indexOf(reason));
      };

      const begin = (c: number, activity: Activity): void => {
        const level = hungerNow(c);
        citizens.col('hunger')[c] = level;
        citizens.col('activity')[c] = names.indexOf(activity);
        citizens.col('since')[c] = ctx.clock.now;
        // An arrival or a closing place comes while the last event is still pending.
        const last = get(c, 'wake') as EventHandle;
        if (scheduler.isPending(last)) scheduler.cancel(last);
        setWake(c);
      };
      const eatPortion = (c: number): void => {
        const household = get(c, 'household');
        households.col('portions')[household] = portionsOf(household) - 1;
        begin(c, 'eat');
      };
      /** Takes the bus if that is faster than walking the whole way. */
      const setOff = (c: number, place: number, companions?: readonly number[]): void => {
        const { walk, bus } = mobility.read.options(c, place);
        mobility.request.start(c, place, bus !== undefined && bus < walk ? 'bus' : 'walk', companions);
      };
      const setGoal = (c: number, goal: Activity): void => {
        citizens.col('goal')[c] = names.indexOf(goal);
      };
      /** Does it at `place`, or sets off to it. `at` is where they are, or at whose entrance they stand. */
      const go = (c: number, at: number, place: number, goal: Activity): void => {
        if (facilities.read.placeOf(c) === place) {
          if (goal === 'eat') eatPortion(c);
          else begin(c, goal);
          return;
        }
        setGoal(c, goal);
        // A teacher who brings a child to school is there already.
        if (at === place) return arrive(c, place);
        setOff(c, place);
        begin(c, 'walk');
      };
      /** Several people of a family set off together. A parent goes first. */
      const goTogether = (people: readonly number[], place: number, goalFor: (c: number) => Activity): void => {
        const first = people.find(isAdult) ?? people[0]!;
        setOff(first, place, people.filter((m) => m !== first));
        for (const m of people) {
          setGoal(m, goalFor(m));
          begin(m, 'walk');
        }
      };
      const goHome = (people: readonly number[]): void => goTogether(people, homeOf(people[0]!), () => 'relax');

      /** Goes to eat or shop at one of the places where that is possible, if there is any. `at` is the facility they are in or at. */
      const goOut = (c: number, activity: 'eat' | 'shop', at: number): boolean => {
        const household = get(c, 'household');
        const base = dutyNow(c) ?? homeOf(c);
        const price = economy.read.price(activity);
        const budget = activity === 'eat' ? economy.read.discretionaryBudget(household) : economy.read.balance(household);
        const { walkTime } = mobility.read;
        const timeLeft = nextLeaving(c) - ctx.clock.now;
        const staysIn = isNeeded(c);
        const candidates: Candidate[] = [];
        if (activity === 'eat' && portionsOf(household) > 0) candidates.push({ place: base, walk: walkTime(at, base), cost: 0 });
        if (budget >= price && !staysIn) {
          // If the nearest shops are closed, others are near enough: a family without food may have no other time to go.
          for (const place of placesNear(base, activity).filter((p) => facilities.read.isOpen(p)).slice(0, NEAREST)) {
            // Somebody whose base is a café has their own food there.
            if (place === base || place === at) continue;
            if (facilities.read.occupancy(place, 'visitor') >= world.capacity(place, 'visitor')) continue;
            const walk = walkTime(at, place) + walkTime(place, base);
            if (walk + VISIT > timeLeft) continue;
            candidates.push({ place, walk, cost: activity === 'eat' ? (100 * price) / budget : 0 });
          }
        }
        const choice = choose(candidates, weights, randomOf(c, DRAWS.place + Math.floor(ctx.clock.timeOfDay / HALF_HOUR)));
        if (choice !== undefined) go(c, at, choice.place, activity);
        return choice !== undefined;
      };

      /** Is the citizen's household short of food, without anybody else getting more? */
      const needsGroceries = (self: number): boolean => {
        const { members } = familyOf(self);
        if (members.some((c) => c !== self && (activityOf(c) === 'shop' || (isComing(c) && goalOf(c) === 'shop')))) return false;
        return portionsOf(get(self, 'household')) < portions.low * members.length;
      };

      /** Takes the children to school, fetches them, or takes them home from a closed school, if it is time. */
      const escort = (c: number, at: number): boolean => {
        const { parents, children } = familyOf(c);
        if (!parents.includes(c)) return false;
        const { now } = ctx.clock;
        const [take, fetch, home, school] = [get(c, 'take'), get(c, 'fetch'), homeOf(c), schoolOf(c)];
        const outside = children.filter((child) => mobility.read.standsAt(child) === at);
        const inside = children.filter((child) => facilities.read.placeOf(child) === at);
        if (outside.length > 0 && at !== home) {
          // The school is closed. This parent stays at home today.
          for (const column of ['leave', 'fetch'] as const) citizens.col(column)[c] = 0;
          goHome([c, ...outside]);
          return true;
        }
        if (take > 0 && now >= take) {
          if (at !== home) go(c, at, home, 'relax');
          else {
            citizens.col('take')[c] = 0;
            // The parent only comes along to school, and that is the goal `walk`.
            goTogether([c, ...inside], school, (m) => (m === c ? 'walk' : 'study'));
          }
          return true;
        }
        if (fetch === 0 || now < fetch) return false;
        if (!children.some((child) => facilities.read.placeOf(child) === school)) {
          citizens.col('fetch')[c] = 0;
          return false;
        }
        // Work is over for today.
        citizens.col('leave')[c] = 0;
        if (at !== school) go(c, at, school, 'walk');
        else {
          citizens.col('fetch')[c] = 0;
          goHome([c, ...inside]);
        }
        return true;
      };

      /** Is it so soon before an outing without food that they eat at home now? */
      const wantsSnack = (c: number): boolean => {
        const [{ now }, out] = [ctx.clock, get(c, 'out')];
        return out > now && now >= out - SNACK && outingActivity(c) !== 'eat' && hungerNow(c) <= PECKISH && portionsOf(get(c, 'household')) > 0;
      };

      /** A small child stays where they are, until a parent takes them along. They eat what the family has. */
      const decideChild = (c: number, breakfast = false): void => {
        const { now, dayKind } = ctx.clock;
        const place = facilities.read.placeOf(c)!;
        if ((breakfast || hungerNow(c) <= URGENT) && now < get(c, 'bedtime') && portionsOf(get(c, 'household')) > 0) eatPortion(c);
        else if (now >= get(c, 'bedtime')) begin(c, 'sleep');
        else if (wantsSnack(c)) eatPortion(c);
        else if (place !== homeOf(c) && dayKind === 'weekday' && facilities.read.isOpen(place) && now < today(templates.study[1])) begin(c, 'study');
        else begin(c, 'relax');
      };

      /** Friends go on their own. Everybody of the family who is here sets off together. */
      const goOnOuting = (c: number, at: number): void => {
        const party = partyAt(c, at);
        if (party.length > 1) goTogether(party, outing(c, 'place'), () => outingActivity(c));
        else go(c, at, outing(c, 'place'), outingActivity(c));
      };

      /** A family has arrived together for an outing. All go in, or they go home: they do not wait in the queue. */
      const arriveTogether = (party: readonly number[], place: number): void => {
        const [first, activity] = [party[0]!, outingActivity(party[0]!)];
        const household = get(first, 'household');
        const inTime = ctx.clock.now < outing(first, 'end') && economy.read.balance(household) >= party.length * economy.read.price(activity);
        if (inTime && mobility.request.enter(first, activity, party.slice(1)) === 'admitted') {
          for (const m of party) {
            if (economy.read.price(activity) > 0) economy.request.purchase(household, place, activity);
            begin(m, activity);
          }
          return;
        }
        party.forEach(dropOuting);
        goHome(party);
      };

      /**
       * What to do next: the first of these that applies. `at` is the facility that the citizen is in, or at whose entrance they stand.
       * Whoever waits there gives up.
       */
      const decide = (c: number, at: number, breakfast = false): void => {
        const { now } = ctx.clock;
        // The outing with the family is over, or the place closes. The first one who decides takes everybody home.
        if (get(c, 'out') > 0 && now >= get(c, 'out') && facilities.read.placeOf(c) === outing(c, 'place')) {
          const party = partyAt(c, at);
          if (party.length > 1) {
            party.forEach(dropOuting);
            return goHome(party);
          }
        }
        if (stageOf(c) === 'child') return decideChild(c, breakfast);
        const bedtime = get(c, 'bedtime');
        if (facilities.read.waitsAt(c) !== undefined) facilities.request.leaveQueue(c);
        if (escort(c, at)) return;
        // It is over, or it is too late to set off.
        if (get(c, 'out') > 0 && (now > outing(c, 'start') + LATEST || (now >= get(c, 'out') && isNeeded(c) && !partyAt(c, at).some((m) => stageOf(m) === 'child')))) dropOuting(c);
        const out = get(c, 'out');
        const outingNow = out > 0 && now >= out;
        // They were not let in, could not pay, or are there already: it is over.
        if (outingNow && at === outing(c, 'place')) dropOuting(c);
        else if (outingNow && outingActivity(c) === 'eat') return goOnOuting(c, at);
        if ((breakfast || hungerNow(c) <= URGENT) && now < bedtime && goOut(c, 'eat', at)) return;
        const duty = dutyNow(c);
        const student = get(c, 'school') > 0;
        if (duty !== undefined) go(c, at, duty, student ? 'study' : 'work');
        else if (outingNow && get(c, 'out') > 0) goOnOuting(c, at);
        else if (now >= bedtime) go(c, at, homeOf(c), 'sleep');
        else if (wantsSnack(c)) go(c, at, homeOf(c), 'eat');
        else if (student || !needsGroceries(c) || !goOut(c, 'shop', at)) go(c, at, homeOf(c), 'relax');
      };

      /** Somebody stands at the entrance of `place`: they go in and do what they came for, or join the queue. */
      const arrive = (c: number, place: number): void => {
        const [household, goal, home] = [get(c, 'household'), goalOf(c), homeOf(c)];
        const out = isOuting(c, place, goal, get(c, 'since'));
        const party = out ? partyAt(c, place).filter((m) => mobility.read.standsAt(m) === place) : [];
        if (party.length > 1) return arriveTogether(party, place);
        if (stageOf(c) === 'child') {
          // In front of a closed school, they wait for their parent, who arrives in the same instant.
          if (mobility.request.enter(c, goal) === 'admitted') decideChild(c);
          return;
        }
        // They brought children, or come to fetch them.
        if (goal === 'walk') return decide(c, place);
        if (out && ctx.clock.now >= outing(c, 'end')) return decide(c, place);
        const visiting = place !== (dutyNow(c) ?? home) && facilities.read.placesFor(goal).includes(place);
        const entry = visiting ? goal : place === home ? 'relax' : get(c, 'school') > 0 ? 'study' : 'work';
        const result = mobility.request.enter(c, entry);
        if (visiting && result === 'full') {
          facilities.request.joinQueue(c, place);
          begin(c, 'queue');
        } else if (result !== 'admitted') {
          // Work or school is closed, so it is over for today.
          if (!visiting) citizens.col('leave')[c] = 0;
          decide(c, place);
        } else if (visiting) {
          if (economy.read.price(goal) > 0 && economy.request.purchase(household, place, goal) !== 'paid') return decide(c, place);
          if (goal === 'shop') households.col('portions')[household] = portionsOf(household) + portions.purchase;
          begin(c, goal);
        } else if (goal === 'eat' && portionsOf(household) > 0) eatPortion(c);
        else if (goal === 'work' || goal === 'study') begin(c, goal);
        else decide(c, place);
      };

      const describe: CitizensPorts['read']['describe'] = (c) => {
        const [activity, household, duty] = [activityOf(c), get(c, 'household'), dutyOf(c)];
        const others = (people: readonly number[]): number[] => people.filter((m) => m !== c);
        const host = outing(c, 'host');
        const hasOuting = get(c, 'out') > 0 && ctx.clock.now < outing(c, 'end');
        const comes = (m: number): boolean => get(m, 'out') > 0 && outing(m, 'host') === host;
        return {
          stage: LIFE_STAGES[get(c, 'stage')]!,
          activity,
          ...(isComing(c) && goalOf(c) !== 'walk' ? { goal: goalOf(c) } : {}),
          hunger: hungerNow(c) / percent(1),
          home: homeOf(c),
          ...(duty === undefined ? {} : { duty: duty.place }),
          household,
          portions: portionsOf(household),
          family: others(familyOf(c).members),
          friends: friendsOf(c),
          ...(hasOuting ? { outing: { activity: outingActivity(c), place: outing(c, 'place'), start: outing(c, 'start'), end: outing(c, 'end'), with: others([...familyOf(host).members, ...friendsOf(host)].filter(comes)) } } : {}),
        };
      };

      ctx.exposePorts<CitizensPorts['read'], CitizensPorts['request']>({ read: { count: () => citizens.count, describe, isChild: (c) => stageOf(c) === 'child' }, request: {} });
      ctx.streams(STREAMS);
      ctx.events(EVENTS, ({ target, arg }) => {
        const reason = REASONS[arg]!;
        if (reason === 'plan') {
          plan(target);
          setWake(target);
        } else decide(target, facilities.read.placeOf(target) ?? facilities.read.waitsAt(target)!, reason === 'getUp');
      });
      ctx.subscribe<MobilityMessages, 'journeyArrived'>('journeyArrived', ({ payload: { traveller, facility } }) => {
        // The first one of a family decides for all.
        if (mobility.read.standsAt(traveller) === facility) arrive(traveller, facility);
      });
      ctx.subscribe<FacilitiesMessages, 'placeFree'>('placeFree', ({ payload: { facility } }) => {
        // Everybody goes in or leaves the queue, so it ends.
        for (let c = facilities.read.nextVisitor(facility); c !== undefined; c = facilities.read.nextVisitor(facility)) arrive(c, facility);
      });
      // The bus was full. They wait for the next one if that is still faster, and walk otherwise.
      ctx.subscribe<MobilityMessages, 'boardingDenied'>('boardingDenied', ({ payload: { traveller, facility } }) => setOff(traveller, facility));
      ctx.subscribe<FacilitiesMessages, 'facilityClosed'>('facilityClosed', ({ payload: { facility } }) => {
        const there: number[] = [];
        for (let c = 0; c < citizens.count; c++) if ((facilities.read.placeOf(c) ?? facilities.read.waitsAt(c)) === facility) there.push(c);
        for (const c of there) {
          // A family leaves together.
          if ((facilities.read.placeOf(c) ?? facilities.read.waitsAt(c)) !== facility) continue;
          // Children stay in the school until a parent comes, also if it is closed.
          if (dutyOf(c)?.place === facility) citizens.col('leave')[c] = 0;
          decide(c, facility);
        }
      });

      /** One parent is there for the small children on days off, and one starts work after they are at school. */
      const clashes = (a: { days: DayKind; hours: readonly [string, string] }, b: typeof a): boolean =>
        a.days === b.days && (a.days === 'weekend' || [a, b].every(({ hours }) => hours[0] < templates.study[0]));

      createPeople = () => {
        const [homes, schools, businesses] = [placesWith('resident'), placesWith('student'), placesWith('staff')];
        const [beds, seats] = [room('resident'), room('student')];
        /** The shifts of each facility that nobody has yet. With fewer jobs than shifts, the last ones stay unused. */
        const empty = room('staff').map((jobs, f) => (jobs > 0 ? shiftsAt(f).slice(0, jobs).map((_, shift) => shift) : []));
        /** The home at which the next household starts to look, so that homes take turns. */
        let turn = 0;
        /** Families with small children choose first, because not every two jobs suit the parents. */
        const lists = Array.from({ length: householdLists }, () => kinds).flat().sort((a, b) => Number(b.members.includes('child')) - Number(a.members.includes('child')));
        for (const { id, count, members, savings } of lists) {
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
            households.col('portions')[household] = portions.start * members.length;
            economy.request.openHousehold(household, savings);

            const pupils = members.filter((stage) => stage === 'student' || stage === 'child').length;
            /** The job of the first adult. */
            let partner: ReturnType<typeof dutyOf>;
            let school: number | undefined;
            for (const stage of members) {
              const citizen = citizens.count;
              citizens.alloc();
              outings.alloc();
              citizens.col('household')[citizen] = household;
              citizens.col('stage')[citizen] = LIFE_STAGES.indexOf(stage);
              if (stage === 'student' || stage === 'child') {
                // All of a household go to the same school.
                school ??= nearestFirst(home, schools).find((f) => seats[f]! >= pupils) ?? fail('no school has enough free seats');
                seats[school]! -= 1;
                citizens.col('school')[citizen] = school + 1;
              }
              citizens.col('activity')[citizen] = ACTIVITIES.indexOf('sleep');
              citizens.col('hunger')[citizen] = percent(hunger.start);
              if (stage === 'adult') {
                // First, one person for each shift: a place without staff does not open.
                const possible = (f: number): number[] => shiftsAt(f).flatMap((shift, i) => (members.includes('child') && partner && clashes(partner, shift) ? [] : [i]));
                const waiting = businesses.filter((f) => possible(f).some((shift) => empty[f]!.includes(shift)));
                const hired =
                  waiting.length > 0
                    ? nearestFirst(home, waiting).some((f) => economy.request.hire(citizen, household, f, possible(f).filter((shift) => empty[f]!.includes(shift))) === 'hired')
                    : nearestFirst(home, businesses).some((f) => economy.request.hire(citizen, household, f, possible(f)) === 'hired');
                if (!hired) fail('no business has a vacancy');
                const { facility, shift } = economy.read.positionOf(citizen)!;
                partner ??= dutyOf(citizen);
                empty[facility] = empty[facility]!.filter((s) => s !== shift);
              }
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
      const { leaderOf } = mobility.read;
      for (let c = 0; c < citizens.count; c++) {
        const [household, stage] = [citizens.view().col('household'), citizens.view().col('stage')];
        if (LIFE_STAGES[stage.get(c)] === 'child') {
          const [at, leader] = [facilities.read.placeOf(c), leaderOf(c)];
          const isParent = (p: number): boolean => household.get(p) === household.get(c) && LIFE_STAGES[stage.get(p)] === 'adult';
          let isSafe = at === undefined ? leader !== undefined && isParent(leader) : [households.view().col('home').get(household.get(c)), citizens.view().col('school').get(c) - 1].includes(at);
          // The members of a household stand next to each other.
          for (const step of [-1, 1]) for (let p = c + step; at !== undefined && !isSafe && p >= 0 && p < citizens.count && household.get(p) === household.get(c); p += step) isSafe = isParent(p) && facilities.read.placeOf(p) === at;
          if (!isSafe) problems.push(`the small child ${c} is ${at === undefined ? 'on the way' : `in facility ${at}`} without a parent`);
        }
        if (!scheduler.isPending(citizens.view().col('wake').get(c) as EventHandle)) problems.push(`citizen ${c} has no pending wake-up`);
        const place = facilities.read.placeOf(c);
        // Nobody waits inside a facility, which `facilities` checks.
        const waitsAt = place === undefined ? facilities.read.waitsAt(c) : undefined;
        if ((activityOf(c) === 'queue') !== (waitsAt !== undefined)) problems.push(`citizen ${c} does '${activityOf(c)}', but their place in a queue is ${waitsAt}`);
        if (['walk', 'queue'].includes(activityOf(c)) !== (place === undefined)) problems.push(`citizen ${c} does '${activityOf(c)}' ${place === undefined ? 'inside no facility' : `in facility ${place}`}`);
        const level = citizens.view().col('hunger').get(c);
        if (level > FULL) problems.push(`citizen ${c} has a hunger level of ${level}`);
      }
      return problems;
    },
  };
}
