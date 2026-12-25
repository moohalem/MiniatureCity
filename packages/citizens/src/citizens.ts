/**
 * The citizens domain (PHASE_1_ARCHITECTURE.md §5.2, §6).
 *
 * When a run starts, it creates the people: every household gets a home and its savings, every student
 * a school seat and every adult a job with a shift. Nothing here is random, so a pack always gives the same people.
 *
 * Then they live. At 03:00 each of them plans the day. They go to work and school, eat when they are
 * hungry, buy groceries, go out in their free time, relax and sleep. `decide` says what comes next. Each citizen has one pending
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
import { householdsSchema, LIFE_STAGES, settingsSchema } from './households.js';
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
 * `out` is when they leave for today's outing, or 0 without one. `wake` is their event.
 */
const CITIZEN = defineSchema({
  name: 'citizen',
  version: 4,
  columns: {
    household: 'u32', stage: 'u8', school: 'u32',
    activity: 'u8', since: 'f64', hunger: 'u32', goal: 'u8',
    getUp: 'f64', leave: 'f64', bedtime: 'f64', out: 'f64', wake: 'handle',
  },
} as const);

/** One row for each citizen: their outing of today, if their `out` is not 0. `place` is a facility, and `activity` as in `citizen`. */
const OUTING = defineSchema({ name: 'outing', version: 1, columns: { place: 'u32', activity: 'u8', start: 'f64', end: 'f64' } } as const);

const EVENTS = eventKinds(NAME, { wake: 5001 });
const STREAMS = streamIds(NAME, { day: 5001 });

/**
 * Why a citizen wakes up. The number is the event's `arg`; of two at the same time, the first one wins.
 * After `plan` they go on with what they were doing, and after every other reason they decide.
 */
const REASONS = ['plan', 'activityEnd', 'getUp', 'leave', 'out', 'snack', 'bedtime', 'hungry'] as const;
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
      const mobility = ctx.portsOf<MobilityPorts>('mobility');

      /** The shifts at a business. `economy` refuses one without any. */
      const shiftsAt = (facility: number): DayTemplates['work'][string] => templates.work[types[world.facilityType(facility)]!.id]!;

      const get = (citizen: number, column: 'household' | 'stage' | 'school' | 'activity' | 'since' | 'hunger' | 'goal' | 'out' | 'wake' | keyof DayPlan): number => citizens.view().col(column).get(citizen);
      /** On the way, or in a queue. */
      const isComing = (c: number): boolean => ['walk', 'queue'].includes(activityOf(c));
      const goalOf = (c: number): Activity => names[get(c, 'goal')]!;
      const homeOf = (c: number): number => households.view().col('home').get(get(c, 'household'));
      const portionsOf = (household: number): number => households.view().col('portions').get(household);
      const hungerNow = (c: number): number => levelAfter(get(c, 'hunger'), activities[activityOf(c)]!.hunger, ctx.clock.now - get(c, 'since'));
      const randomOf = (c: number, slot: number): number => rand(ctx.config.seed, STREAMS.ids.day, c, dailyCounter(ctx.clock.day, slot));

      /** Where the citizen works or studies, on which days, and from when to when. */
      const dutyOf = (c: number): { place: number; days: DayKind; hours: readonly [string, string] } | undefined => {
        const school = get(c, 'school');
        if (school > 0) return { place: school - 1, days: 'weekday', hours: templates.study };
        const job = economy.read.positionOf(c);
        return job && { place: job.facility, ...shiftsAt(job.facility)[job.shift]! };
      };
      /** When work or school ends on the day of `leave`. */
      const dutyEnds = (c: number): number => Math.floor(get(c, 'leave') / DAY) * DAY + msOfDay(dutyOf(c)!.hours[1]);
      /** The place of work or school during its hours, the walk there included. */
      const dutyNow = (c: number): number | undefined => {
        const leave = get(c, 'leave');
        return leave > 0 && ctx.clock.now >= leave && ctx.clock.now < dutyEnds(c) ? dutyOf(c)!.place : undefined;
      };

      /** For each activity and building, the nearest places on foot. Neither ever changes. Not saved. */
      const nearest = Object.create(null) as Record<Activity, (readonly number[])[]>;
      const placesNear = (base: number, activity: Activity): readonly number[] => {
        const known = (nearest[activity] ??= []);
        return (known[base] ??= facilities.read
          .placesFor(activity)
          .map((place) => ({ place, walk: mobility.read.walkTime(base, place) }))
          .sort((a, b) => a.walk - b.walk || a.place - b.place)
          .slice(0, NEAREST)
          .map(({ place }) => place));
      };

      const outing = (c: number, column: 'place' | 'activity' | 'start' | 'end'): number => outings.view().col(column).get(c);
      const outingActivity = (c: number): Activity => names[outing(c, 'activity')]!;
      const dropOuting = (c: number): void => {
        citizens.col('out')[c] = 0;
      };
      /** Did the citizen set off for their outing at `since`, or begin it then? `place` and `activity` say what they do. */
      const isOuting = (c: number, place: number | undefined, activity: Activity, since: number): boolean => {
        const out = get(c, 'out');
        return out > 0 && since >= out && since < outing(c, 'end') && place === outing(c, 'place') && activity === outingActivity(c);
      };
      /** When they have to be at home again, to leave for work, school or an outing. */
      const nextLeaving = (c: number): number => {
        const { now } = ctx.clock;
        const [leave, out] = [get(c, 'leave'), get(c, 'out')];
        const snack = out > 0 && outingActivity(c) !== 'eat' && out - SNACK > now ? out - SNACK : out;
        return Math.min(leave > now ? leave : Infinity, snack > now ? snack : Infinity);
      };
      /** `duty` is today's work or school, if any. */
      const planOuting = (c: number, duty: readonly [string, string] | undefined): void => {
        const { day, dayKind } = ctx.clock;
        dropOuting(c);
        if (100 * randomOf(c, DRAWS.outing) >= leisure.chance[dayKind]) return;
        const start = outingStart(leisure, day, dayKind, randomOf(c, DRAWS.outingStart));
        const end = start + leisure.minutes * MINUTE;
        if (duty && !isFree(start, end, day * DAY + msOfDay(duty[0]), day * DAY + msOfDay(duty[1]))) return;
        const activity = leisure.activities[Math.floor(randomOf(c, DRAWS.outingActivity) * leisure.activities.length)]!;
        if (economy.read.discretionaryBudget(get(c, 'household')) < economy.read.price(activity)) return;
        const home = homeOf(c);
        const choice = choose(placesNear(home, activity).map((place) => ({ place, walk: 2 * mobility.read.walkTime(home, place), cost: 0 })), weights, randomOf(c, DRAWS.outingPlace));
        if (choice === undefined) return;
        outings.col('place')[c] = choice.place;
        outings.col('activity')[c] = names.indexOf(activity);
        outings.col('start')[c] = start;
        outings.col('end')[c] = end;
        citizens.col('out')[c] = start - choice.walk / 2;
      };

      const plan = (c: number): void => {
        const { day, dayKind } = ctx.clock;
        const duty = dutyOf(c);
        const today = planDay(templates, day, LIFE_STAGES[get(c, 'stage')]!, duty?.days === dayKind ? { starts: duty.hours[0], walk: mobility.read.walkTime(homeOf(c), duty.place) } : undefined, (slot) => randomOf(c, slot));
        for (const column of ['getUp', 'leave', 'bedtime'] as const) citizens.col(column)[c] = today[column];
        planOuting(c, duty?.days === dayKind ? duty.hours : undefined);
      };

      /** Sets the citizen's one event, to the first thing that happens next. A time that has passed counts as now. They must have no other event. */
      const setWake = (c: number): void => {
        const { now, day, timeOfDay } = ctx.clock;
        const [activity, since] = [activityOf(c), get(c, 'since')];
        const times: Record<Reason, number> = { plan: (timeOfDay < PLAN_TIME ? day : day + 1) * DAY + PLAN_TIME, activityEnd: Infinity, getUp: Infinity, leave: Infinity, out: Infinity, snack: Infinity, bedtime: Infinity, hungry: Infinity };
        if (isOuting(c, facilities.read.placeOf(c), activity, since)) times.activityEnd = outing(c, 'end');
        else if (activity === 'eat' || activity === 'shop') times.activityEnd = since + activities[activity].minutes * MINUTE;
        if (activity === 'work' || activity === 'study') times.activityEnd = dutyEnds(c);
        if (activity === 'queue') times.activityEnd = since + PATIENCE;
        // An earlier `getUp` is from the plan of the day that is ending.
        if (activity === 'sleep' && get(c, 'getUp') > since) times.getUp = get(c, 'getUp');
        if (activity === 'relax') {
          if (get(c, 'leave') > since) times.leave = get(c, 'leave');
          const out = get(c, 'out');
          if (out > since) times.out = out;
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
      const setOff = (c: number, place: number): void => {
        const { walk, bus } = mobility.read.options(c, place);
        mobility.request.start(c, place, bus !== undefined && bus < walk ? 'bus' : 'walk');
      };
      /** Does it at `place`, or sets off to it. */
      const go = (c: number, place: number, goal: Activity): void => {
        if (facilities.read.placeOf(c) === place) {
          if (goal === 'eat') eatPortion(c);
          else begin(c, goal);
          return;
        }
        setOff(c, place);
        citizens.col('goal')[c] = names.indexOf(goal);
        begin(c, 'walk');
      };

      /** Goes to eat or shop at one of the places where that is possible, if there is any. `at` is the facility they are in or at. */
      const goOut = (c: number, activity: 'eat' | 'shop', at: number): boolean => {
        const household = get(c, 'household');
        const base = dutyNow(c) ?? homeOf(c);
        const price = economy.read.price(activity);
        const budget = activity === 'eat' ? economy.read.discretionaryBudget(household) : economy.read.balance(household);
        const { walkTime } = mobility.read;
        const timeLeft = nextLeaving(c) - ctx.clock.now;
        const candidates: Candidate[] = [];
        if (activity === 'eat' && portionsOf(household) > 0) candidates.push({ place: base, walk: walkTime(at, base), cost: 0 });
        if (budget >= price) {
          for (const place of placesNear(base, activity)) {
            // Somebody whose base is a café has their own food there.
            if (place === base || place === at) continue;
            if (!facilities.read.isOpen(place) || facilities.read.occupancy(place, 'visitor') >= world.capacity(place, 'visitor')) continue;
            const walk = walkTime(at, place) + walkTime(place, base);
            if (walk + VISIT > timeLeft) continue;
            candidates.push({ place, walk, cost: activity === 'eat' ? (100 * price) / budget : 0 });
          }
        }
        const choice = choose(candidates, weights, randomOf(c, DRAWS.place + Math.floor(ctx.clock.timeOfDay / HALF_HOUR)));
        if (choice !== undefined) go(c, choice.place, activity);
        return choice !== undefined;
      };

      /** Is the citizen's household short of food, without anybody else getting more? */
      const needsGroceries = (self: number): boolean => {
        const household = get(self, 'household');
        let first = self;
        while (first > 0 && get(first - 1, 'household') === household) first -= 1;
        let members = 0;
        for (let c = first; c < citizens.count && get(c, 'household') === household; c++) {
          members += 1;
          if (c !== self && (activityOf(c) === 'shop' || (isComing(c) && goalOf(c) === 'shop'))) return false;
        }
        return portionsOf(household) < portions.low * members;
      };

      /**
       * What to do next: the first of these that applies. `at` is the facility that the citizen is in, or at whose entrance they stand.
       * Whoever waits there gives up.
       */
      const decide = (c: number, at: number, breakfast = false): void => {
        const { now } = ctx.clock;
        const bedtime = get(c, 'bedtime');
        if (facilities.read.waitsAt(c) !== undefined) facilities.request.leaveQueue(c);
        // It is over, or it is too late to set off.
        if (get(c, 'out') > 0 && now > outing(c, 'start') + LATEST) dropOuting(c);
        const out = get(c, 'out');
        const outingNow = out > 0 && now >= out;
        // They were not let in, could not pay, or are there already: it is over.
        if (outingNow && at === outing(c, 'place')) dropOuting(c);
        else if (outingNow && outingActivity(c) === 'eat') return go(c, outing(c, 'place'), 'eat');
        if ((breakfast || hungerNow(c) <= URGENT) && now < bedtime && goOut(c, 'eat', at)) return;
        const duty = dutyNow(c);
        const student = get(c, 'school') > 0;
        if (duty !== undefined) go(c, duty, student ? 'study' : 'work');
        else if (outingNow && get(c, 'out') > 0) go(c, outing(c, 'place'), outingActivity(c));
        else if (now >= bedtime) go(c, homeOf(c), 'sleep');
        else if (out > now && now >= out - SNACK && outingActivity(c) !== 'eat' && hungerNow(c) <= PECKISH && portionsOf(get(c, 'household')) > 0) go(c, homeOf(c), 'eat');
        else if (student || !needsGroceries(c) || !goOut(c, 'shop', at)) go(c, homeOf(c), 'relax');
      };

      /** Somebody stands at the entrance of `place`: they go in and do what they came for, or join the queue. */
      const arrive = (c: number, place: number): void => {
        const [household, goal, home] = [get(c, 'household'), goalOf(c), homeOf(c)];
        const out = isOuting(c, place, goal, get(c, 'since'));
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
        return {
          stage: LIFE_STAGES[get(c, 'stage')]!,
          activity,
          ...(isComing(c) ? { goal: goalOf(c) } : {}),
          hunger: hungerNow(c) / percent(1),
          home: homeOf(c),
          ...(duty === undefined ? {} : { duty: duty.place }),
          household,
          portions: portionsOf(household),
        };
      };

      ctx.exposePorts<CitizensPorts['read'], CitizensPorts['request']>({ read: { count: () => citizens.count, describe }, request: {} });
      ctx.streams(STREAMS);
      ctx.events(EVENTS, ({ target, arg }) => {
        const reason = REASONS[arg]!;
        if (reason === 'plan') {
          plan(target);
          setWake(target);
        } else decide(target, facilities.read.placeOf(target) ?? facilities.read.waitsAt(target)!, reason === 'getUp');
      });
      ctx.subscribe<MobilityMessages, 'journeyArrived'>('journeyArrived', ({ payload: { traveller, facility } }) => arrive(traveller, facility));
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
          if (dutyOf(c)?.place === facility) citizens.col('leave')[c] = 0;
          decide(c, facility);
        }
      });

      createPeople = () => {
        const [homes, schools, businesses] = [placesWith('resident'), placesWith('student'), placesWith('staff')];
        const [beds, seats] = [room('resident'), room('student')];
        /** The shifts of each facility that nobody has yet. With fewer jobs than shifts, the last ones stay unused. */
        const empty = room('staff').map((jobs, f) => (jobs > 0 ? shiftsAt(f).slice(0, jobs).map((_, shift) => shift) : []));
        /** The home at which the next household starts to look, so that homes take turns. */
        let turn = 0;
        for (const { id, count, members, savings } of Array.from({ length: householdLists }, () => kinds).flat()) {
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

            for (const stage of members) {
              const citizen = citizens.count;
              citizens.alloc();
              outings.alloc();
              citizens.col('household')[citizen] = household;
              citizens.col('stage')[citizen] = LIFE_STAGES.indexOf(stage);
              if (stage === 'student') {
                const school = nearestFirst(home, schools).find((f) => seats[f]! > 0) ?? fail('no school has a free seat');
                seats[school]! -= 1;
                citizens.col('school')[citizen] = school + 1;
              }
              citizens.col('activity')[citizen] = ACTIVITIES.indexOf('sleep');
              citizens.col('hunger')[citizen] = percent(hunger.start);
              if (stage === 'adult') {
                // First, one person for each shift: a place without staff does not open.
                const waiting = businesses.filter((f) => empty[f]!.length > 0);
                const hired = nearestFirst(home, waiting.length > 0 ? waiting : businesses).some((f) => economy.request.hire(citizen, household, f) === 'hired');
                if (!hired) fail('no business has a vacancy');
                const { facility, shift } = economy.read.positionOf(citizen)!;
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
      for (let c = 0; c < citizens.count; c++) {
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
