/**
 * The week of Phase 3 (criteria 1 to 7 and 9 of its plan), with cars since Phase 4: seven days from Monday, with the holiday on Thursday, and 10,000 people
 * in each of the three cities. It looks every minute.
 *
 * The invariants run every hour. They say that everybody is in exactly one place, that no place holds more people than it can, that a child
 * who is not at home or at school has a grown-up of the family at the same point, and that the money of each family equals its postings.
 */
import { ACTIVITIES } from '@cityscape/citizens';
import type { EconomyPorts } from '@cityscape/economy';
import type { MobilityPorts } from '@cityscape/mobility';
import { DAY, MINUTE, simTime } from '@cityscape/kernel';
import { expect, it } from 'vitest';
import { kindOfDay, loadCore, openMinutes } from './city-support.js';
import { msOfDay } from './people-support.js';
import { cells, citizensOf, facilitiesOf, SLOW, start } from './town-support.js';

const { facilityTypes, dayTemplates, traffic } = loadCore().sections;
const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const [SLEEP, EAT, WORK, STUDY, WALK, QUEUE] = (['sleep', 'eat', 'work', 'study', 'walk', 'queue'] as const).map((a) => ACTIVITIES.indexOf(a)) as [number, number, number, number, number, number];
const add = (counts: Map<number, number>, key: number, n = 1): void => void counts.set(key, (counts.get(key) ?? 0) + n);

it.each([['grid-city', '88132c04', '70a5bbea'], ['old-town', 'f3c9862c', 'fcdf2257'], ['garden-suburb', '697cce57', 'c41019ca']] as const)('10,000 people live a week in a %s', (character, monday, sunday) => {
  const sim = start(undefined, undefined, character, 1, 'city');
  const world = sim.world!;
  const hashOf = (): string => sim.stateHash().global.toString(16).padStart(8, '0');
  const { describe: person } = citizensOf(sim);
  const { placeOf, isOpen, occupancy, waiting } = facilitiesOf(sim);
  const { positionOf: jobOf } = sim.readPorts<EconomyPorts['read']>('economy');
  const { positionOf } = sim.readPorts<MobilityPorts['read']>('mobility');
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
  const businesses = all.slice(0, world.facilityCount).filter((f) => world.capacity(f, 'staff') > 0);
  const hours = facilityTypes.map((t) => openMinutes(t.hours));
  const openAt = (f: number, minute: number): boolean => hours[world.facilityType(f)]![minute]!;

  /** How long each of the 100 people slept in the nights, from noon to noon, how often they ate and missed work or school, and where they were. */
  const sample = who.filter(({ c }) => c % 100 === 0).map((p) => ({ ...p, slept: new Map<number, number>(), meals: new Map<number, number>(), present: new Set<number>(), meal: -1, way: 0, longest: 0, at: undefined as { x: number; y: number } | undefined }));
  /** For each child and day, how often they ate. */
  const childMeals = children.map(({ c }) => ({ c, last: -1, days: new Array<number>(7).fill(0) }));
  const problems: string[] = [];
  const opened = new Set<string>();
  const wasOpen = businesses.map(() => false);
  let queues = new Map<number, { c: number; since: number }[]>();
  let [admitted, gaveUp, planned, there, sentHome, dropped] = [0, 0, 0, 0, 0, 0];
  type Plan = { c: number; place: number; activity: number; end: number; relatives: number[]; done: boolean };
  let plans: Plan[] = [];
  const onTime: number[] = [];
  const hungry: number[] = [];

  for (let minute = 0; minute <= 7 * 1440; minute++) {
    const now = minute * MINUTE;
    sim.advanceTo(simTime(now));
    const [day, time] = [Math.floor(minute / 1440), minute % 1440];
    if (minute === 1440) expect(hashOf()).toBe(monday);
    if (day === 7) break;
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
      // Nobody is faster than a car on the main street, which can also change from one side of the street to the other.
      if (p.at && Math.hypot(at.x - p.at.x, at.y - p.at.y) > (traffic.speed.mainStreet * 1000) / 60 + 5) problem(`citizen ${p.c} is suddenly somewhere else`);
      p.at = at;
    }
  }

  expect(problems).toEqual([]);
  const days = upTo(7);
  expect(childMeals.filter((m) => m.days.some((n) => n < 2))).toEqual([]);
  expect([...opened].sort()).toEqual(days.flatMap((day) => businesses.filter((f) => hours[world.facilityType(f)]!.slice(day * 1440, (day + 1) * 1440).includes(true)).map((f) => `${day},${f}`)).sort());
  expect(onTime).toHaveLength(4);
  expect(Math.min(...onTime)).toBeGreaterThanOrEqual(0.99);
  expect(Math.max(...hungry)).toBeLessThanOrEqual(100);
  // Most people who wait get in, and nearly everybody with a shared plan meets the others.
  expect(admitted).toBeGreaterThan(3 * gaveUp);
  expect(planned).toBeGreaterThan(20_000);
  expect(there + sentHome + dropped).toBe(planned);
  expect(there).toBeGreaterThan(0.99 * planned);
  for (const p of sample) {
    for (const night of [1, 2, 3, 4, 5, 6]) expect(p.slept.get(night), `night ${night} of citizen ${p.c}`).toSatisfy((n: number) => n >= 6 * 60 && n <= 10 * 60);
    for (const day of days) expect(p.meals.get(day), `meals of citizen ${p.c} on day ${day}`).toBeGreaterThanOrEqual(2);
    expect(p.longest).toBeLessThanOrEqual(90);
    // Nobody is absent, where the list allows one day.
    expect([...p.present]).toEqual(days.filter((day) => p.hours?.days === kindOfDay(day)));
  }
  expect(hashOf()).toBe(sunday);
}, SLOW);
