/**
 * The people as they are now: the saved tables of `citizens`, the data that it uses, and the questions about somebody that
 * more than one of its parts asks. The parts are planning the day (`plan.ts`), moving in (`settle.ts`) and deciding what to do (`citizens.ts`).
 */
import { CORE_PACK_ID, streamIds, type RegisterContext } from '@cityscape/contracts';
import type { CityEventsPorts } from '@cityscape/cityevents/ports';
import type { EconomyPorts } from '@cityscape/economy/ports';
import type { FacilitiesPorts } from '@cityscape/facilities/ports';
import { DAY, dailyCounter, defineSchema, KernelError, MINUTE, rand, type DayKind } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility/ports';
import type { CapacityRole } from '@cityscape/world';
import { z } from 'zod';
import { choiceSchema, portionsSchema } from './choice.js';
import { activitiesSchema, ACTIVITIES, dayTemplatesSchema, msOfDay, needsSchema, rushHourSchema, type Activity, type DayPlan, type DayTemplates } from './day.js';
import { householdsSchema, LIFE_STAGES, settingsSchema, type LifeStage } from './households.js';
import { levelAfter, percent } from './hunger.js';
import { leisureSchema } from './leisure.js';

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

/** `car` is by household, and `job` by citizen and business. */
const STREAMS = streamIds('citizens', { day: 5001, car: 5002, job: 5003 });

/** People choose among this many of the nearest places. */
export const NEAREST = 12;
/** This long before they leave for an outing without food, people eat at home if their hunger level is at `PECKISH` or below. */
export const SNACK = 45 * MINUTE;
export const PECKISH = percent(50);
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
const drivingSchema = z.object({ mustSave: z.int() });

export type People = ReturnType<typeof createPeople>;

export function createPeople(ctx: RegisterContext) {
  const { world } = ctx;
  const sections = ctx.packs.get(CORE_PACK_ID)?.sections;
  const kinds = householdsSchema.parse(sections?.['households']);
  const { householdLists, cars } = settingsSchema.parse(ctx.settings);
  const types = facilityTypeIds.parse(sections?.['facilityTypes']);
  const { hunger } = needsSchema.parse(sections?.['needs']);
  const [hungerAtStart, URGENT] = [percent(hunger.start), percent(hunger.urgent)];
  const activities = activitiesSchema.parse(sections?.['activities']);
  /** The name of each activity, by its stored number. */
  const names: readonly Activity[] = [...ACTIVITIES, ...Object.keys(activities).filter((name) => !(ACTIVITIES as readonly string[]).includes(name))];
  const leisure = leisureSchema.parse(sections?.['leisure']);
  for (const name of leisure.activities) if (!names.includes(name)) throw new KernelError('range', `the outing '${name}' is no activity`);
  const portions = portionsSchema.parse(sections?.['portions']);
  const weights = choiceSchema.parse(sections?.['choice']);
  const templates = dayTemplatesSchema.parse(sections?.['dayTemplates']);
  // Without streets, there are no lines of cars.
  const rushHour = world.streetCount === 0 ? { leave: 0, school: 0 } : rushHourSchema.parse(ctx.packs.get('cities')?.sections['rushHour']);
  const { mustSave } = drivingSchema.parse(sections?.['traffic']);
  const households = ctx.createTable(HOUSEHOLD);
  const citizens = ctx.createTable(CITIZEN);
  const outings = ctx.createTable(OUTING);
  const facilities = ctx.portsOf<FacilitiesPorts>('facilities');
  const economy = ctx.portsOf<EconomyPorts>('economy');
  const mobility = ctx.portsOf<MobilityPorts>('mobility');
  const cityevents = ctx.portsOf<CityEventsPorts>('cityevents');
  ctx.streams(STREAMS);

  /** The capacity for `role` of every facility. */
  const room = (role: CapacityRole): number[] => Array.from({ length: world.facilityCount }, (_, f) => world.capacity(f, role));
  /** The shifts at a business. `economy` refuses one without any. */
  const shiftsAt = (facility: number): DayTemplates['work'][string] => templates.work[types[world.facilityType(facility)]!.id]!;

  const activityOf = (c: number): Activity => names[citizens.view().col('activity').get(c)]!;
  const get = (citizen: number, column: 'household' | 'stage' | 'school' | 'activity' | 'since' | 'hunger' | 'goal' | 'out' | 'take' | 'fetch' | 'wake' | keyof DayPlan): number => citizens.view().col(column).get(citizen);
  /** On the way, or in a queue. */
  const isComing = (c: number): boolean => ['walk', 'queue'].includes(activityOf(c));
  const goalOf = (c: number): Activity => names[get(c, 'goal')]!;
  const homeOf = (c: number): number => households.view().col('home').get(get(c, 'household'));
  const portionsOf = (household: number): number => households.view().col('portions').get(household);
  const hungerNow = (c: number): number => levelAfter(get(c, 'hunger'), activities[activityOf(c)]!.hunger, ctx.clock.now - get(c, 'since'));
  const randomOf = (c: number, slot: number): number => rand(ctx.config.seed, STREAMS.ids.day, c, dailyCounter(ctx.clock.day, slot));
  /** For creating the city: has the household a car, do people look for work in the whole city, and how early does somebody look at a business? */
  const hasCar = (household: number): boolean => 100 * rand(ctx.config.seed, STREAMS.ids.car, household, 0) < cars;
  const worksAnywhere = ctx.config.city !== undefined;
  const jobOrder = (citizen: number, business: number): number => rand(ctx.config.seed, STREAMS.ids.job, citizen, business);

  const stageOf = (c: number): LifeStage => LIFE_STAGES[get(c, 'stage')]!;
  const isAdult = (c: number): boolean => stageOf(c) === 'adult';
  /** Of people who go somewhere together, who takes the others along: a parent goes first. The driver of a household is the first of all its members by this rule. */
  const leaderOf = (people: readonly number[]): number => people.find(isAdult) ?? people.find((m) => stageOf(m) === 'retiree') ?? people[0]!;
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
  /** The school of the small children in the family. */
  const schoolOf = (c: number): number => get(familyOf(c).children[0]!, 'school') - 1;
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

  /** Does a drive of this length save enough time? The bus does not count, because at 03:00 nobody knows which one will come. */
  const isWorthIt = (walk: number, drive: number): boolean => walk - drive >= mustSave * MINUTE;
  /** The way between two facilities, on empty streets: by car if it stands at the first one and saves enough time, and on foot otherwise. */
  const travelTime = (c: number, from: number, to: number, car = mobility.read.carOf(c)): number => {
    const walk = mobility.read.walkTime(from, to);
    if (car !== from) return walk;
    const drive = mobility.read.driveTime(from, to);
    return isWorthIt(walk, drive) ? drive : walk;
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
  /** Who of the family goes on the same outing, with the citizen. Nobody without an outing. */
  const partyOf = (c: number): number[] => (get(c, 'out') > 0 ? familyOf(c).members.filter((m) => get(m, 'out') > 0 && outing(m, 'host') === outing(c, 'host')) : []);
  /** Those of the family who are now in or in front of `at` and on the same outing. Small children need a parent. */
  const partyAt = (c: number, at: number): number[] => {
    const there = partyOf(c).filter((m) => whereIs(m) === at);
    return there.some(isAdult) ? there : there.filter((m) => stageOf(m) !== 'child');
  };
  /** When they have to be at home again, to leave for work, school or an outing. Food for the family is worth more than their own snack before it. */
  const nextLeaving = (c: number, activity: Activity): number => {
    const { now } = ctx.clock;
    const [leave, out] = [get(c, 'leave'), get(c, 'out')];
    const snack = out > 0 && activity !== 'shop' && outingActivity(c) !== 'eat' && out - SNACK > now ? out - SNACK : out;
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

  return {
    world, kinds, householdLists, hasCar, worksAnywhere, jobOrder, room, shiftsAt, hungerAtStart, URGENT, activities, names, leisure, portions, weights, templates, rushHour,
    households, citizens, outings, facilities, economy, mobility, cityevents,
    get, activityOf, isComing, goalOf, homeOf, portionsOf, hungerNow, randomOf, stageOf, isAdult, leaderOf, familyOf,
    schoolOf, whereIs, isNeeded, dutyOf, dutyToday, today, dutyEnds, dutyNow,
    isWorthIt, travelTime, placesNear, outing, outingActivity, dropOuting, isOuting, partyOf, partyAt, nextLeaving, friendsOf,
  };
}
