/**
 * The week of Phase 3 (criteria 1 to 7 and 9 of its plan), with the cars of Phase 4 (criteria 1 to 7 of its plan) and the lines of Phase 5 (criteria 1 and 3 to 6): seven days from Monday, with the holiday on Thursday, and 10,000 people
 * in each of the three cities. It looks every minute. The lights of Phase 6 changed three of these criteria (§9.1 of its plan), and criteria 7 and 8 of Phase 6 are new.
 * `WEEKS=4 SEEDS=1,2,3,4,5,6` runs it for longer, with other cities, and prints their numbers. With `RAIN=1`, it rains on Monday and Tuesday (criterion 13 of Phase 6).
 *
 * The invariants run every hour. They say that everybody is in exactly one place, that no place holds more people than it can, that a child
 * who is not at home or at school has a grown-up of the family at the same point, and that the money of each family equals its postings.
 */
import { ACTIVITIES } from '@cityscape/citizens';
import type { EconomyPorts } from '@cityscape/economy';
import type { MobilityPorts } from '@cityscape/mobility';
import { DAY, HOUR, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import { expect, it } from 'vitest';
import { createSimulation, restoreSimulation } from '../src/index.js';
import { mobilityOf, startWithCrossings, upTo, watchCars } from './cars-support.js';
import { kindOfDay, loadCore, openMinutes } from './city-support.js';
import { watchLines } from './lines-support.js';
import { msOfDay } from './people-support.js';
import { cells, CITIES_TEXT, citizensOf, facilitiesOf, load, SLOW } from './town-support.js';

const { facilityTypes, dayTemplates } = loadCore().sections;
const [SLEEP, EAT, WORK, STUDY, WALK, QUEUE] = (['sleep', 'eat', 'work', 'study', 'walk', 'queue'] as const).map((a) => ACTIVITIES.indexOf(a)) as [number, number, number, number, number, number];
const add = (counts: Map<number, number>, key: number, n = 1): void => void counts.set(key, (counts.get(key) ?? 0) + n);

const env = (name: string, otherwise: string): number[] => (process.env[name] ?? otherwise).split(',').map(Number);
const DAYS = 7 * env('WEEKS', '1')[0]!;
const SEEDS = env('SEEDS', '1');
/** The hours of rain, in minutes of the run: when most people go to work and come home, and when the last buses drive. */
const RAIN = process.env['RAIN'] === undefined ? [] : [0, 1440].flatMap((day) => [[7 * 60 + 50, 8 * 60 + 50], [17 * 60 + 3, 18 * 60 + 5], [22 * 60, 23 * 60]].map((hours) => hours.map((minute) => day + minute)));

// The last two are the limits for the most cars on the road at once: the garden suburb has the most, and the old town the fewest.
type Hour = ReturnType<ReturnType<typeof watchCars>['inHour']>;
const CITIES = [['grid-city', '89f8edc1', '1f4c9f77', 750, 950], ['old-town', '8c112dc3', '924b70fb', 300, 700], ['garden-suburb', '8e0e429d', '45f24e82', 800, 1500]] as const;
it.each(CITIES.flatMap((city) => SEEDS.map((seed) => [...city, seed] as const)))('10,000 people live a week in a %s (%s, %s, %d to %d cars, seed %d)', (character, monday, sunday, atLeast, atMost, seed) => {
  const { sim, passes, doors } = startWithCrossings(undefined, undefined, character, seed, 'city');
  const traffic = watchCars(sim, passes);
  const lines = watchLines(sim, doors);
  const world = sim.world!;
  const hashOf = (): string => sim.stateHash().global.toString(16).padStart(8, '0');
  const { describe: person } = citizensOf(sim);
  const { placeOf, isOpen, occupancy, waiting } = facilitiesOf(sim);
  const { positionOf: jobOf } = sim.readPorts<EconomyPorts['read']>('economy');
  const { positionOf, carOf, carStands } = sim.readPorts<MobilityPorts['read']>('mobility');
  const all = upTo(citizensOf(sim).count());
  expect(all).toHaveLength(10_000);

  const who = all.map((c) => {
    const { stage, home, duty, family } = person(c);
    const job = jobOf(c);
    const shift = job && dayTemplates.work[facilityTypes[world.facilityType(job.facility)]!.id]![job.shift]!;
    return { c, stage, home, duty, family, hours: stage === 'child' || stage === 'student' ? { days: 'weekday', hours: dayTemplates.study } : shift };
  });
  const pupils = who.filter(({ stage }) => stage === 'child' || stage === 'student');
  const children = who.filter(({ stage }) => stage === 'child').map((p) => ({ ...p, parents: p.family.filter((m) => who[m]!.stage === 'adult') }));
  /** Those with a job, and the minute of a day at which they must be there: 15 minutes after their shift starts. */
  const workers = who.flatMap(({ c, stage, duty, hours }) => (stage === 'adult' && hours ? [{ c, duty, days: hours.days, latest: msOfDay(hours.hours[0]) / MINUTE + 15, came: false, worked: -1 }] : []));
  const businesses = all.slice(0, world.facilityCount).filter((f) => world.capacity(f, 'staff') > 0);
  const hours = facilityTypes.map((t) => openMinutes(t.hours, DAYS));
  const openAt = (f: number, minute: number): boolean => hours[world.facilityType(f)]![minute]!;

  /** How long each of the 100 people slept in the nights, from noon to noon, how often they ate and missed work or school, and where they were. */
  const sample = who.filter(({ c }) => c % 100 === 0).map((p) => ({ ...p, slept: new Map<number, number>(), meals: new Map<number, number>(), present: new Set<number>(), meal: -1, way: 0, longest: 0, at: undefined as { x: number; y: number } | undefined }));
  /** For each child and day, how often they ate. */
  const childMeals = children.map(({ c }) => ({ c, last: -1, days: new Array<number>(DAYS).fill(0) }));
  const problems: string[] = [];
  const opened = new Set<string>();
  const wasOpen = businesses.map(() => false);
  let queues = new Map<number, { c: number; since: number }[]>();
  let [admitted, gaveUp, planned, there, sentHome, dropped] = [0, 0, 0, 0, 0, 0];
  type Plan = { c: number; place: number; activity: number; end: number; relatives: number[]; done: boolean };
  let plans: Plan[] = [];
  const onTime: number[] = [];
  /** At each full hour, the share of the parked cars that have a space, without those of the family houses. */
  const inSpaces: number[] = [];
  const hungry: number[] = [];
  /** For each day, how many workers have a shift, and how many of them come too late. */
  const shifts = upTo(DAYS).map(() => ({ all: 0, late: 0 }));

  for (let minute = 0; minute <= DAYS * 1440; minute++) {
    const now = minute * MINUTE;
    sim.advanceTo(simTime(now));
    if (RAIN.flat().includes(minute)) sim.submit({ k: 'setRain', raining: RAIN.some(([from]) => from === minute) });
    const [day, time] = [Math.floor(minute / 1440), minute % 1440];
    if (minute === 1440 && seed === 1 && RAIN.length === 0) expect(hashOf()).toBe(monday);
    if (day === DAYS) break;
    const problem = (text: string): void => void problems.push(`${text}, day ${day}, minute ${time}`);
    const [activity, since, out] = ['activity', 'since', 'out'].map((column) => cells(sim, 'citizen', column)) as [ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>];

    // Criterion 5: a business opens on each of its days, not before staff is inside, and does not close early.
    businesses.forEach((f, i) => {
      const [open, before] = [isOpen(f), wasOpen[i]!];
      wasOpen[i] = open;
      if (open) opened.add(`${day},${f}`);
      if (open && !openAt(f, minute)) problem(`facility ${f} is open`);
      if (open && !before && occupancy(f, 'staff') === 0) problem(`facility ${f} opened without staff`);
      if (!open && before && openAt(f, minute)) problem(`facility ${f} closed early`);
    });

    // Criterion 2: all children at school at 11:00, at least 99% when it starts, and every student comes.
    const inSchool = (some: typeof pupils): number => some.filter(({ c, duty }) => placeOf(c) === duty && activity.get(c) === STUDY).length;
    if (now % DAY === msOfDay(dayTemplates.study[0]) && kindOfDay(day) === 'weekday') onTime.push(inSchool(children) / children.length);
    if (time === 11 * 60 && inSchool(pupils) !== (kindOfDay(day) === 'weekday' ? pupils.length : 0)) problem(`${inSchool(pupils)} pupils are at school`);

    if (minute > 0) traffic.look(minute);
    lines.look(minute);
    // Criterion 6 of Phase 4: nearly everybody comes to work before that minute. Some go to lunch soon after they came.
    for (const w of workers) {
      // Nobody misses a whole day.
      if (w.days === kindOfDay(day) && placeOf(w.c) === w.duty) w.worked = day;
      if (time === 1439 && w.days === kindOfDay(day) && w.worked !== day) problem(`citizen ${w.c} was not at work`);
      if (time > w.latest || time < w.latest - 75 || w.days !== kindOfDay(day)) continue;
      w.came ||= placeOf(w.c) === w.duty;
      if (time < w.latest) continue;
      shifts[day]!.all += 1;
      if (!w.came) shifts[day]!.late += 1;
      w.came = false;
    }

    // Criterion 3: at home, a child has a parent.
    if (minute % 5 === 0) for (const { c, home, parents } of children) if (placeOf(c) === home && !parents.some((p) => placeOf(p) === home)) problem(`child ${c} is alone at home`);

    // Criterion 6: nobody waits longer than 15 minutes, and whoever goes in was the first in the queue.
    const queuesNow = new Map<number, { c: number; since: number }[]>();
    for (const f of businesses) {
      if (waiting(f) === 0) continue;
      const queue: { c: number; since: number }[] = [];
      for (let c = cells(sim, 'facilityState', 'first').get(f) - 1; c >= 0; c = cells(sim, 'occupant', 'next').get(c) - 1) queue.push({ c, since: since.get(c) });
      queue.forEach(({ c, since: from }, i) => {
        if (now - from >= 15 * MINUTE || activity.get(c) !== QUEUE) problem(`citizen ${c} still waits`);
        if (i > 0 && queue[i - 1]!.since > from) problem(`citizen ${c} stands in the wrong place of the queue`);
      });
      queuesNow.set(f, queue);
    }
    for (const [f, queue] of queues) for (const { c, since: from } of queue) {
      const rest = queuesNow.get(f) ?? [];
      if (rest.some((q) => q.c === c && q.since === from)) continue;
      if (placeOf(c) !== f) gaveUp += 1;
      else {
        admitted += 1;
        if (rest.some((q) => q.since < from)) problem(`citizen ${c} was let in too early`);
      }
    }
    queues = queuesNow;

    // Criterion 7: people who have a shared plan are there, or were sent home, and a family goes in as a whole or not at all.
    if (time === 3 * 60 + 1) {
      const [place, what, end, host] = ['place', 'activity', 'end', 'host'].map((column) => cells(sim, 'outing', column)) as [ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>];
      const parties = new Map<number, number>();
      for (const c of all) if (out.get(c) > 0) add(parties, host.get(c));
      plans = all.filter((c) => out.get(c) > 0 && parties.get(host.get(c))! > 1).map((c) => ({
        c, place: place.get(c), activity: what.get(c), end: end.get(c), done: false,
        relatives: who[c]!.family.filter((m) => out.get(m) > 0 && host.get(m) === host.get(c)),
      }));
      planned += plans.length;
    }
    for (const plan of plans) {
      if (plan.done || now > plan.end) continue;
      const { c, place, relatives } = plan;
      const arrived = (m: number): boolean => out.get(m) > 0 && since.get(m) >= out.get(m) && placeOf(m) === place && activity.get(m) === plan.activity;
      if (arrived(c)) {
        plan.done = true;
        there += 1;
        if (!relatives.every(arrived)) problem(`citizen ${c} is without the family`);
      } else if (out.get(c) === 0) {
        plan.done = true;
        if (relatives.length > 0) sentHome += 1;
        else dropped += 1;
        if (relatives.some((m) => out.get(m) > 0)) problem(`citizen ${c} went home without the family`);
      }
    }

    // Criterion 5 of Phase 7.
    if (time % 60 === 0) {
      const parked = all.filter((c) => typeof carOf(c) === 'number' && facilitiesOf(sim).carsAt(carOf(c) as number) === undefined);
      inSpaces.push(parked.filter((c) => carStands(c)!.space !== undefined).length / parked.length);
    }

    // Criterion 9: very few are awake and very hungry.
    if (time % 60 === 0) hungry.push(all.filter((c) => activity.get(c) !== SLEEP && person(c).hunger < 10).length);

    for (const m of childMeals) {
      if (activity.get(m.c) !== EAT || since.get(m.c) === m.last) continue;
      m.last = since.get(m.c);
      m.days[Math.floor(m.last / DAY)]! += 1;
    }

    // Criterion 4: the list of CITIZEN_SYSTEM §14, for every hundredth person.
    for (const p of sample) {
      const [doing, place] = [activity.get(p.c), placeOf(p.c)];
      if (doing === SLEEP) add(p.slept, Math.floor((minute + 720) / 1440));
      if (doing === EAT && since.get(p.c) !== p.meal) add(p.meals, Math.floor((p.meal = since.get(p.c)) / DAY));
      if (doing === WORK || doing === STUDY) p.present.add(day);
      p.way = doing === WALK ? p.way + 1 : 0;
      p.longest = Math.max(p.longest, p.way);
      const street = positionOf(p.c);
      if ((place === undefined) !== (street !== undefined)) problem(`citizen ${p.c} is in two places or nowhere`);
      if (place !== undefined && !isOpen(place) && doing !== WORK && p.stage !== 'child') problem(`citizen ${p.c} is in the closed facility ${place}`);
      const at = street ?? { x: world.nodeX(world.entrance(place!, 0)), y: world.nodeY(world.entrance(place!, 0)) };
      // Nobody is faster than the train, with 60 km/h. Whoever gets on or off also changes from the street to the pavement.
      if (p.at && Math.hypot(at.x - p.at.x, at.y - p.at.y) > 1000 + 25) problem(`citizen ${p.c} is suddenly somewhere else`);
      p.at = at;
    }
  }

  expect(problems).toEqual([]);
  const days = upTo(DAYS);
  expect(childMeals.filter((m) => m.days.some((n) => n < 2))).toEqual([]);
  expect([...opened].sort()).toEqual(days.flatMap((day) => businesses.filter((f) => hours[world.facilityType(f)]!.slice(day * 1440, (day + 1) * 1440).includes(true)).map((f) => `${day},${f}`)).sort());
  expect(onTime).toHaveLength(days.filter((day) => kindOfDay(day) === 'weekday').length);
  expect(Math.min(...onTime)).toBeGreaterThanOrEqual(0.99);
  expect(Math.max(...hungry)).toBeLessThanOrEqual(100);
  expect(Math.min(...inSpaces)).toBeGreaterThanOrEqual(0.95);
  // Most people who wait get in, and nearly everybody with a shared plan meets the others.
  expect(admitted).toBeGreaterThan(3 * gaveUp);
  expect(planned).toBeGreaterThan(20_000);
  expect(there + sentHome + dropped).toBe(planned);
  expect(there).toBeGreaterThan(0.99 * planned);
  for (const p of sample) {
    for (const night of days.slice(1)) expect(p.slept.get(night), `night ${night} of citizen ${p.c}`).toSatisfy((n: number) => n >= 6 * 60 && n <= 10 * 60);
    for (const day of days) expect(p.meals.get(day), `meals of citizen ${p.c} on day ${day}`).toBeGreaterThanOrEqual(2);
    expect(p.longest).toBeLessThanOrEqual(90);
    // Nobody is absent, where the list allows one day.
    expect([...p.present]).toEqual(days.filter((day) => p.hours?.days === kindOfDay(day)));
  }
  // Phase 4. Criteria 2 and 3: every car, every drive and every crossing.
  expect(traffic.problems).toEqual([]);
  expect(passes.wrong).toEqual([]);
  expect(passes.waited).toBeGreaterThan(1000);
  expect(passes.buses).toBeGreaterThan(20_000);
  // Some walked from work to a café, and brought the car home later.
  expect(traffic.lunches.size).toBeGreaterThan(10);
  // Criterion 4, rush hour on Tuesday.
  const [night, morning, noon, evening] = ([3, 8, 12, 17] as const).map((hour) => traffic.inHour(24 + hour)) as [Hour, Hour, Hour, Hour];
  expect(morning.left).toBeGreaterThan(500);
  expect(morning.left).toBeGreaterThanOrEqual(2.5 * Math.max(noon.left, night.left));
  // Criterion 5, jams: the wait in the lines, without the red light that the car would have had alone.
  if (character !== 'old-town') expect(evening.wait).toBeGreaterThanOrEqual(60_000);
  expect(noon.wait).toBeLessThanOrEqual(10_000);
  // Criterion 6.
  for (const { all: some, late } of shifts) expect(late).toBeLessThanOrEqual(0.03 * some);
  expect(shifts[1]!.all).toBeGreaterThan(5000);
  // Criterion 7.
  if (seed === 1) expect(traffic.most()).toBeGreaterThan(atLeast);
  if (seed === 1) expect(traffic.most()).toBeLessThan(atMost);
  // Criterion 8 of Phase 6: few cars find a line longer than their street.
  const tooLong = [8, 17].map((hour) => {
    const all = days.filter((day) => kindOfDay(day) === 'weekday').map((day) => passes.found[24 * day + hour]!);
    return all.reduce((sum, h) => sum + h.tooLong, 0) / all.reduce((sum, h) => sum + h.all, 0);
  });
  if (process.env['SEEDS'] !== undefined) {
    const share = (hour?: number): string => (100 * lines.lateShare('bus', hour)).toFixed(1);
    console.log(`${character}, seed ${seed}, ${DAYS} days: buses late in % ${share()}, 17:00 ${share(17)}; too long lines in % ${tooLong.map((n) => (100 * n).toFixed(1)).join(', ')}; wait in s ${[morning, noon, evening].map(({ wait }) => Math.round(wait / 1000)).join(', ')}; most cars ${traffic.most()}; late for work in % ${((100 * shifts.reduce((sum, d) => sum + d.late, 0)) / shifts.reduce((sum, d) => sum + d.all, 0)).toFixed(2)}; at school ${Math.min(...onTime)}; by line in % ${(100 * lines.onDay(1).toWork).toFixed(0)}; cars with a space in % ${(100 * Math.min(...inSpaces)).toFixed(1)}`);
  }
  for (const share of tooLong) expect(share).toBeLessThanOrEqual(0.06);
  // Phase 5. Criterion 4: punctual on the whole, and late in the jam.
  expect(lines.lateShare('all')).toBeLessThanOrEqual(0.15);
  // The owner accepted one city below the limit of a single city (PHASE_7_PLAN.md §5.2).
  const isAccepted = character === 'garden-suburb' && seed === 5;
  if (character !== 'old-town' && !isAccepted) expect(lines.lateShare('bus', 17)).toBeGreaterThanOrEqual(seed === 1 ? 0.05 : 0.01);
  expect(lines.lateShare('bus', 12)).toBe(0);
  expect(lines.stops.filter(({ line, late }) => late > 0 && world.lineKind(line) === 'train')).toEqual([]);
  // Criterion 6: people use them.
  for (const day of days.filter((d) => kindOfDay(d) === 'weekday')) {
    expect(lines.onDay(day).toWork).toBeGreaterThanOrEqual(0.1);
    expect(lines.onDay(day).busAndTrain).toBeGreaterThanOrEqual(20);
  }
  expect(lines.changeShare()).toBeGreaterThanOrEqual(0.05);
  if (seed === 1 && DAYS === 7 && RAIN.length === 0) expect(hashOf()).toBe(sunday);
}, (SLOW * DAYS) / 7);

it('with a car in every household of a grid city, the evening jam of Tuesday is much longer', () => {
  const [some, all] = [CITIES_TEXT, CITIES_TEXT.replace(/"cars": \d+/g, '"cars": 100')].map((text) => {
    const { sim, passes } = startWithCrossings(undefined, text, 'grid-city', 1, 'city');
    const { look, inHour } = watchCars(sim, passes);
    for (let minute = 1; minute <= (24 + 21) * 60; minute++) {
      sim.advanceTo(simTime(minute * MINUTE));
      look(minute);
    }
    return inHour(24 + 17);
  }) as [Hour, Hour];
  expect(all.left).toBeGreaterThan(some.left);
  expect(all.wait).toBeGreaterThanOrEqual(1.5 * some.wait);
}, SLOW);

it.each([['afternoon', 14 * HOUR + 57 * MINUTE + 4_567], ['evening', 17 * HOUR + 17 * MINUTE + 567]] as const)('a grid city that was saved in the traffic of the %s goes on in the same way', async (when, time) => {
  const { config, modules, simulation } = load(undefined, undefined, 'grid-city', 1, 'city');
  const options = { ...simulation, audit: 'off' } as const;
  const sim = createSimulation(config, modules(), options);
  const { cars, vehicles } = mobilityOf(sim);
  sim.advanceTo(simTime(time));
  const world = sim.world!;
  const journey = (c: number, column: string): number => cells(sim, 'journey', column).get(c);
  const stops = upTo(world.lineCount).flatMap((l) => upTo(world.stopCount(l)).map((s) => world.stopNode(l, s)));
  /** How many are on each of these legs, as in `mobility`. Between two lines, people walk from one stop to another. */
  const [between, waiting, riding, toCar] = [1, 3, 4, 6].map(
    (leg) => upTo(sim.stores.table('journey').count).filter((c) => journey(c, 'leg') === leg && (leg !== 1 || (journey(c, 'alight') > 0 && stops.includes(journey(c, 'fromNode'))))).length,
  ) as [number, number, number, number];
  expect(cars().filter(({ waits }) => waits).length).toBeGreaterThan(when === 'evening' ? 30 : 10);
  expect(Math.min(waiting, riding)).toBeGreaterThan(10);
  if (when === 'afternoon') expect(toCar).toBeGreaterThan(0);
  else {
    expect(between).toBeGreaterThan(0);
    expect(vehicles().filter(({ late }) => late > 3 * MINUTE).length).toBeGreaterThan(0);
  }
  const rest = unwrap(await restoreSimulation(await sim.save(), config, modules(), options));
  expect(mobilityOf(rest).cars()).toEqual(cars());
  expect(mobilityOf(rest).vehicles()).toEqual(vehicles());
  for (const run of [sim, rest]) run.advanceTo(simTime(time + 4 * HOUR));
  expect(rest.stateHash()).toEqual(sim.stateHash());
}, SLOW);
