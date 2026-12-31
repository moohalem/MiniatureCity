/**
 * The citizens domain (PHASE_1_ARCHITECTURE.md §5.2, §6).
 *
 * When a run starts, it creates the people (`settle.ts`). Then they live. At 03:00 each of them plans the day (`plan.ts`).
 * They go to work and school, eat when they are hungry, buy groceries, go out in their free time, relax and sleep. Parents
 * take their small children to school and fetch them, and one of them stays at home while a child is there. `decide` says
 * what comes next. Each citizen has one pending event, for the next time that something happens by itself.
 *
 * Jobs and money belong to `economy`, and who is inside a building to `facilities`.
 */
import { DOMAIN_ORDER, eventKinds, type DomainModule, type DomainScheduler } from '@cityscape/contracts';
import type { FacilitiesMessages } from '@cityscape/facilities/ports';
import type { MobilityMessages } from '@cityscape/mobility/ports';
import { DAY, HOUR, MINUTE, simTime, type EventHandle } from '@cityscape/kernel';
import { choose, type Candidate } from './choice.js';
import { DRAWS, type Activity } from './day.js';
import { LIFE_STAGES } from './households.js';
import { FULL, percent, timeUntil } from './hunger.js';
import { createPeople, NEAREST, PECKISH, SNACK, type People } from './people.js';
import { createPlan } from './plan.js';
import type { CitizensPorts } from './ports.js';
import { settle } from './settle.js';

const NAME = 'citizens';
const EVENTS = eventKinds(NAME, { wake: 5001 });

/**
 * Why a citizen wakes up. The number is the event's `arg`; of two at the same time, the first one wins.
 * After `plan` they go on with what they were doing, and after every other reason they decide.
 */
const REASONS = ['plan', 'activityEnd', 'getUp', 'take', 'fetch', 'leave', 'out', 'snack', 'bedtime', 'hungry', 'alarm'] as const;
type Reason = (typeof REASONS)[number];
const PLAN_TIME = 3 * HOUR;
/** Somebody who is hungry and finds nothing to eat tries again after this time. */
const TRY_AGAIN = 30 * MINUTE;
const HALF_HOUR = 30 * MINUTE;
/** Nobody waits longer in a queue. */
const PATIENCE = 15 * MINUTE;
/** A visit to a café or shop: the queue, and 30 minutes inside. */
const VISIT = PATIENCE + 30 * MINUTE;
/** A parent who cannot leave the children alone looks again after this time, and so does whoever stands in front of their work before it opens. */
const LOOK_AGAIN = 5 * MINUTE;
/** Everybody comes out of a building within this time after an alarm. */
const GET_OUT = 2 * MINUTE;
/** An outing is dropped if somebody cannot set off within this time after its start. */
const LATEST = 30 * MINUTE;

export function createCitizens(): DomainModule {
  let people!: People;
  let scheduler!: DomainScheduler;
  let setWake!: (citizen: number) => void;

  return {
    name: NAME,
    order: DOMAIN_ORDER.citizens,
    requires: ['cityevents', 'facilities', 'economy', 'mobility'],
    register(ctx) {
      scheduler = ctx.scheduler;
      people = createPeople(ctx);
      const {
        world, URGENT, activities, names, portions, weights, templates, rushHour, households, citizens, facilities, economy, mobility, get, activityOf, isComing, goalOf, homeOf,
        portionsOf, hungerNow, randomOf, stageOf, leaderOf, familyOf, schoolOf, isNeeded, dutyOf, today, dutyEnds, dutyNow, isWorthIt, travelTime, placesNear, outing,
        outingActivity, dropOuting, isOuting, partyOf, partyAt, nextLeaving, friendsOf,
      } = people;
      const plan = createPlan(ctx, people);

      /** Sets the citizen's one event, to the first thing that happens next. A time that has passed counts as now. They must have no other event. */
      setWake = (c) => {
        const { now, day, timeOfDay } = ctx.clock;
        const [activity, since, isChild] = [activityOf(c), get(c, 'since'), stageOf(c) === 'child'];
        const times: Record<Reason, number> = { plan: (timeOfDay < PLAN_TIME ? day : day + 1) * DAY + PLAN_TIME, activityEnd: Infinity, getUp: Infinity, take: Infinity, fetch: Infinity, leave: Infinity, out: Infinity, snack: Infinity, bedtime: Infinity, hungry: Infinity, alarm: Infinity };
        const place = facilities.read.placeOf(c);
        const alarm = place === undefined ? undefined : facilities.read.alarmSince(place);
        // A family comes out together, and the first of them takes the children along.
        if (alarm !== undefined && !isChild) times.alarm = alarm + Math.floor(randomOf(familyOf(c).members[0]!, DRAWS.alarm) * GET_OUT);
        if (isOuting(c, place, activity, since)) times.activityEnd = outing(c, 'end');
        else if (activity === 'eat' || activity === 'shop') times.activityEnd = since + activities[activity].minutes * MINUTE;
        if (activity === 'work' || activity === 'study') times.activityEnd = (isChild ? today(templates.study[1]) : dutyEnds(c)) + Math.floor(randomOf(c, DRAWS.leave) * rushHour.leave * MINUTE);
        // At work, only the time to fetch the children can come: they take them before.
        if (activity === 'relax' || activity === 'work') for (const reason of ['take', 'fetch'] as const) if (get(c, reason) > since) times[reason] = get(c, reason);
        if (activity === 'walk' && mobility.read.standsAt(c) !== undefined && mobility.read.standsAt(c) === dutyNow(c)) times.activityEnd = since + LOOK_AGAIN;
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
      /** Drives if it saves enough time, and always to bring the car home. Otherwise takes a bus or a train if that saves enough. */
      const setOff = (c: number, place: number, companions?: readonly number[]): void => {
        const { walk, ride, drive } = mobility.read.options(c, place);
        const isDriving = drive !== undefined && (place === homeOf(c) || isWorthIt(walk, drive));
        mobility.request.start(c, place, isDriving ? 'drive' : ride !== undefined ? 'ride' : 'walk', companions);
      };
      const setGoal = (c: number, goal: Activity): void => {
        citizens.col('goal')[c] = names.indexOf(goal);
      };
      /** Does it at `place`, or sets off to it. `at` is where they are, or at whose entrance they stand. */
      const go = (c: number, at: number, place: number, goal: Activity): void => {
        const isInside = facilities.read.placeOf(c) === place;
        if (isInside && facilities.read.alarmSince(place) === undefined) {
          if (goal === 'eat') eatPortion(c);
          else begin(c, goal);
          return;
        }
        setGoal(c, goal);
        if (isInside) {
          // They wait in front of their work until the alarm is over.
          mobility.request.goOutside(c);
          return begin(c, 'walk');
        }
        // A teacher who brings a child to school is there already.
        if (at === place) return arrive(c, place);
        setOff(c, place);
        begin(c, 'walk');
      };
      /** Several people of a family set off together. */
      const goTogether = (people: readonly number[], place: number, goalFor: (c: number) => Activity): void => {
        const first = leaderOf(people);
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
        const timeLeft = nextLeaving(c, activity) - ctx.clock.now;
        const staysIn = isNeeded(c);
        const candidates: Candidate[] = [];
        if (activity === 'eat' && portionsOf(household) > 0 && facilities.read.alarmSince(base) === undefined) candidates.push({ place: base, walk: walkTime(at, base), cost: 0 });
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
        const { members, children } = familyOf(self);
        if (members.some((c) => c !== self && (activityOf(c) === 'shop' || (isComing(c) && goalOf(c) === 'shop')))) return false;
        return portionsOf(get(self, 'household')) < (children.length > 0 ? portions.lowWithChild : portions.low) * members.length;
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

      /** At the time for work, a parent does not leave while a small child is at home without another parent who stays: that one may stand in a jam. They leave later, or not at all if the work is over by then. */
      const waitForParent = (c: number, at: number): void => {
        const work = dutyNow(c);
        if (work === undefined || work === at || !isNeeded(c)) return;
        // It has to move. If both parents only stayed, each would see that the other one is about to leave.
        const later = ctx.clock.now + LOOK_AGAIN;
        citizens.col('leave')[c] = later + travelTime(c, homeOf(c), work) < dutyEnds(c) ? later : 0;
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

      /** Friends go on their own. Everybody of the family who is here sets off together, and waits at home for somebody who is on the way there. */
      const goOnOuting = (c: number, at: number): void => {
        if (at === homeOf(c) && partyOf(c).some((m) => m !== c && isComing(m) && goalOf(m) === 'relax')) return go(c, at, at, 'relax');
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
        waitForParent(c, at);
        // The family waits at home for whoever comes along on an outing, so they do not eat on the way or first.
        const isExpected = at !== homeOf(c) && partyOf(c).length > 1 && get(c, 'out') - now < VISIT;
        if ((breakfast || hungerNow(c) <= URGENT) && now < bedtime && !isExpected && goOut(c, 'eat', at)) return;
        const duty = dutyNow(c);
        const student = get(c, 'school') > 0;
        if (duty !== undefined) go(c, at, duty, student ? 'study' : 'work');
        else if (outingNow && get(c, 'out') > 0) goOnOuting(c, at);
        else if (now >= bedtime) go(c, at, homeOf(c), 'sleep');
        else if (wantsSnack(c) && !isExpected) go(c, at, homeOf(c), 'eat');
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
        } else if (result === 'closed' && place === dutyNow(c) && (ctx.clock.now < today(dutyOf(c)!.hours[0]) || facilities.read.alarmSince(place) !== undefined)) {
          // They found a faster way than they thought, or there is an alarm. They wait at the door.
          begin(c, 'walk');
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

      ctx.exposePorts<CitizensPorts['read'], CitizensPorts['request']>({ read: { count: () => citizens.count, describe, isAwake: (c) => activityOf(c) !== 'sleep', isChild: (c) => stageOf(c) === 'child' }, request: {} });
      ctx.events(EVENTS, ({ target, arg }) => {
        const reason = REASONS[arg]!;
        if (reason === 'plan') {
          plan(target);
          setWake(target);
        } else decide(target, facilities.read.placeOf(target) ?? facilities.read.waitsAt(target) ?? mobility.read.standsAt(target)!, reason === 'getUp');
      });
      ctx.subscribe<MobilityMessages, 'journeyArrived'>('journeyArrived', ({ payload: { traveller, facility } }) => {
        // The first one of a family decides for all.
        if (mobility.read.standsAt(traveller) === facility) arrive(traveller, facility);
      });
      ctx.subscribe<FacilitiesMessages, 'placeFree'>('placeFree', ({ payload: { facility } }) => {
        // Everybody goes in or leaves the queue, so it ends.
        for (let c = facilities.read.nextVisitor(facility); c !== undefined; c = facilities.read.nextVisitor(facility)) arrive(c, facility);
      });
      // The bus was full. They wait for the next one if that still saves enough, and walk otherwise.
      ctx.subscribe<MobilityMessages, 'boardingDenied'>('boardingDenied', ({ payload: { traveller, facility } }) => setOff(traveller, facility));
      ctx.subscribe<MobilityMessages, 'boarded'>('boarded', ({ payload: { traveller } }) => {
        // Small children ride for free.
        if (stageOf(traveller) !== 'child') economy.request.payFare(get(traveller, 'household'));
      });
      ctx.subscribe<FacilitiesMessages, 'facilityAlarm'>('facilityAlarm', ({ payload: { facility } }) => {
        for (let c = 0; c < citizens.count; c++) {
          if (facilities.read.waitsAt(c) === facility) decide(c, facility);
          else if (facilities.read.placeOf(c) === facility) {
            scheduler.cancel(get(c, 'wake') as EventHandle);
            setWake(c);
          }
        }
      });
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
    },
    init: () => settle(people, setWake),
    checkInvariants() {
      const { world, households, citizens, facilities, mobility, activityOf } = people;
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
