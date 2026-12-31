/** Free time in a town (Phase 3 step 2): outings, a new kind of place that is only data, and enough food for eight weeks. */
import { ACTIVITIES } from '@cityscape/citizens';
import type { EconomyPorts } from '@cityscape/economy';
import { DAY, HOUR, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import { expect, it } from 'vitest';
import { restoreSimulation, type Simulation } from '../src/index.js';
import { accountsOf, clock, CORE_TEXT, createDistrict, editedCore, kindOfDay, loadCore, placeIn } from './city-support.js';
import { msOfDay } from './people-support.js';
import { cells, CITIES_TEXT, citizensOf, facilitiesOf, load, SLOW, start } from './town-support.js';

const { sections } = loadCore();
/** The activities by their stored number: the fixed ones, and then the others of the pack. */
const names = [...ACTIVITIES, ...Object.keys(sections.activities).filter((name) => !(ACTIVITIES as readonly string[]).includes(name))];

/** The outings that are still planned. */
function outingsOf(sim: Simulation) {
  const out = cells(sim, 'citizen', 'out');
  const [place, activity, from, end] = ['place', 'activity', 'start', 'end'].map((column) => cells(sim, 'outing', column)) as [ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>];
  return Array.from({ length: citizensOf(sim).count() }, (_, c) => ({ c, out: out.get(c), place: place.get(c), activity: names[activity.get(c)]!, start: from.get(c), end: end.get(c) })).filter((o) => o.out > 0);
}

it('people go out on a day off, in time and not hungry, and go on after a save in the middle of it', async () => {
  const sim = start();
  // Thursday is the holiday. All plans are made at 03:00.
  sim.advanceTo(simTime(clock(3, 3, 1)));
  const plans = outingsOf(sim);
  const { positionOf } = sim.readPorts<EconomyPorts['read']>('economy');
  const { describe: person } = citizensOf(sim);
  const { placeOf } = facilitiesOf(sim);
  const typeOf = (f: number): string => sections.facilityTypes[sim.world!.facilityType(f)]!.id;

  // 40% of all who are not small children plan one, except who works then, and many bring family or friends.
  expect(plans.length).toBeGreaterThan(500);
  expect(plans.length).toBeLessThan(650);
  expect(new Set(plans.map(({ activity }) => activity))).toEqual(new Set(sections.leisure.activities));
  for (const { c, place, activity, start: from, end } of plans) {
    expect((from - clock(3, 0)) % (30 * MINUTE)).toBe(0);
    expect(from).toBeGreaterThanOrEqual(clock(3, 10));
    expect(from).toBeLessThanOrEqual(clock(3, 17));
    expect(end - from).toBe(90 * MINUTE);
    expect(facilitiesOf(sim).placesFor(activity)).toContain(place);
    const job = positionOf(c);
    const shift = job && sections.dayTemplates.work[typeOf(job.facility)]![job.shift]!;
    if (shift?.days === kindOfDay(3)) {
      const [begins, ends] = shift.hours.map((t) => clock(3, 0) + msOfDay(t)) as [number, number];
      expect(ends <= from - HOUR || begins >= end + HOUR).toBe(true);
    }
  }

  const arrived = new Map<number, { since: number; hunger: number }>();
  let bytes: Uint8Array | undefined;
  for (let minute = 9 * 60; minute <= 20 * 60; minute++) {
    const now = clock(3, 0, minute);
    sim.advanceTo(simTime(now));
    if (minute === 14 * 60 + 7) bytes = await sim.save();
    for (const { c, place, activity, start: from, end } of plans) {
      if (now < from - HOUR || now > end + 1) continue;
      const { activity: doing, hunger } = person(c);
      const there = doing === activity && placeOf(c) === place;
      if (there && now < end && !arrived.has(c)) arrived.set(c, { since: cells(sim, 'citizen', 'since').get(c), hunger });
      // At the end, they leave.
      if (now > end && there) throw new Error(`citizen ${c} still does '${activity}' at minute ${minute}`);
    }
  }
  expect(arrived.size).toBeGreaterThan(0.95 * plans.length);
  const visits = plans.flatMap((plan) => (arrived.has(plan.c) ? [{ ...plan, ...arrived.get(plan.c)! }] : []));
  // They leave with some time for the red lights, so many are a little early.
  expect(visits.filter(({ since, start: from }) => since - from <= MINUTE && from - since <= 4 * MINUTE).length).toBeGreaterThan(0.9 * visits.length);
  // They eat before they go to a park or a pool.
  expect(visits.filter(({ activity, hunger }) => activity !== 'eat' && hunger < 38)).toEqual([]);

  // Everybody who swims pays for it, and nobody pays for a park.
  const [time, to, amount] = ['time', 'to', 'amount'].map((column) => cells(sim, 'posting', column)) as [ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>];
  const paid = Array.from({ length: sim.stores.table('posting').count }, (_, i) => i).filter((i) => time.get(i) >= clock(3, 9)).map((i) => ({ type: to.get(i) > 0 && to.get(i) <= sim.world!.facilityCount ? typeOf(to.get(i) - 1) : '', amount: amount.get(i) }));
  expect(paid.filter(({ type }) => type === 'swimming-pool').map(({ amount: cents }) => cents)).toEqual(visits.filter(({ activity }) => activity === 'swim').map(() => sections.economy.prices['swim']));
  expect(paid.filter(({ type }) => type === 'park')).toEqual([]);

  const { config, modules, simulation } = load();
  const rest = unwrap(await restoreSimulation(bytes!, config, modules(), simulation));
  rest.advanceTo(sim.now);
  expect(rest.stateHash()).toEqual(sim.stateHash());
}, SLOW);

it('people leave a pool that closes, and nobody else goes there', () => {
  const sim = start();
  const doing = (place: number): number[] => Array.from({ length: citizensOf(sim).count() }, (_, c) => c).filter((c) => facilitiesOf(sim).placeOf(c) === place && citizensOf(sim).describe(c).activity === 'swim');
  const pool = facilitiesOf(sim).placesFor('swim')[0]!;
  let minute = clock(3, 11) / MINUTE;
  do sim.advanceTo(simTime(minute++ * MINUTE));
  while (doing(pool).length < 5);
  const swimmers = doing(pool);
  sim.submit({ k: 'setFacilityOpen', facility: pool, open: false });
  sim.advanceTo(simTime(minute * MINUTE));
  expect(doing(pool)).toEqual([]);
  expect(outingsOf(sim).filter(({ c }) => swimmers.includes(c))).toEqual([]);
  // The others see it when they arrive, and their outing is over.
  for (; minute < clock(3, 19) / MINUTE; minute += 10) {
    sim.advanceTo(simTime(minute * MINUTE));
    expect(doing(pool)).toEqual([]);
  }
}, SLOW);

it.each([
  ['nobody goes in after the end of their outing', { outing: 30, meal: 75 }],
  ['nobody sets off more than half an hour late', { outing: 90, meal: 100 }],
])('%s', (_, { outing, meal }) => {
  // Whoever eats 45 minutes before they leave sets off 30 or 55 minutes late.
  const core = JSON.parse(CORE_TEXT) as { sections: { leisure: { minutes: number }; activities: { eat: { minutes: number } } } };
  core.sections.leisure.minutes = outing;
  core.sections.activities.eat.minutes = meal;
  const sim = start(JSON.stringify(core));
  sim.advanceTo(simTime(clock(3, 3, 1)));
  const plans = outingsOf(sim).filter(({ activity }) => activity === 'swim');
  const pools = new Set(facilitiesOf(sim).placesFor('swim'));
  sim.advanceTo(simTime(clock(3, 20)));
  const household = cells(sim, 'citizen', 'household');
  const accounts = accountsOf(loadCore(), sim.world!.facilityCount);
  const [time, from, to] = ['time', 'from', 'to'].map((column) => cells(sim, 'posting', column)) as [ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>];
  const visits = Array.from({ length: sim.stores.table('posting').count }, (_, i) => ({ time: time.get(i), payer: from.get(i), place: to.get(i) - 1 })).filter((p) => p.time > clock(3, 9) && pools.has(p.place));
  expect(visits.length).toBeGreaterThan(5);
  // The way takes less than 20 minutes.
  const allowed = (p: (typeof plans)[number], at: number): boolean => at < p.end && at < p.start + 50 * MINUTE;
  expect(visits.filter((v) => !plans.some((p) => p.place === v.place && accounts.household(household.get(p.c)) === v.payer && allowed(p, v.time)))).toEqual([]);
}, SLOW);

it('a sauna is only data, and people go there (criterion 8)', () => {
  const core = JSON.parse(CORE_TEXT) as { sections: Record<string, never> & { facilityTypes: object[]; economy: Record<'prices' | 'wages' | 'costs', Record<string, number>>; dayTemplates: { work: Record<string, object[]> }; activities: Record<string, object>; leisure: { activities: string[] } } };
  const { facilityTypes, economy, dayTemplates, activities, leisure } = core.sections;
  const hours = ['12:00', '22:00'];
  facilityTypes.push({ id: 'sauna', hours: { weekday: hours, weekend: hours }, activities: { sweat: 'visitor', work: 'staff' }, capacity: { staff: 2, visitor: 20, resident: 0, student: 0 } });
  economy.prices['sweat'] = 900;
  economy.wages['sauna'] = 14000;
  economy.costs['sauna'] = 40;
  dayTemplates.work['sauna'] = [{ days: 'weekday', hours: ['12:15', '22:00'] }, { days: 'weekend', hours: ['12:15', '22:00'] }];
  activities['sweat'] = { hunger: -36 };
  leisure.activities.push('sweat');
  const cities = JSON.parse(CITIES_TEXT) as { sections: { buildings: { businesses: object[] } } };
  cities.sections.buildings.businesses.push({ type: 'sauna', count: 1, times: 1 });

  const sim = start(JSON.stringify(core), JSON.stringify(cities));
  const [sauna] = facilitiesOf(sim).placesFor('sweat');
  const guests = new Set<number>();
  for (let minute = 17 * 60; minute <= 21 * 60; minute += 10) {
    sim.advanceTo(simTime(minute * MINUTE));
    for (let c = 0; c < 1000; c++) if (citizensOf(sim).describe(c).activity === 'sweat' && facilitiesOf(sim).placeOf(c) === sauna) guests.add(c);
  }
  expect(guests.size).toBeGreaterThan(5);
}, SLOW);

it('people without food go to an open shop, also if twelve closed ones are nearer', () => {
  const pack = editedCore((edited) => {
    const place = (id: string, type: string, node: string) => ({ id, type, footprint: [[0, 0], [10, 0], [10, 10]], entrances: [node] });
    edited.district.facilities = [place('home', 'apartments', 'main-1'), ...Array.from({ length: 12 }, (_, i) => place(`store-${i}`, 'general-store', 'main-2')), place('grocery', 'grocery', 'main-9')];
    // One worker for each. The grocery opens at 07:15, and the others at 10:15.
    edited.dayTemplates.work['general-store'] = [{ days: 'weekend', hours: ['10:15', '18:00'] }];
    edited.dayTemplates.work['grocery'] = [{ days: 'weekend', hours: ['07:15', '21:00'] }];
    edited.households = [{ id: 'worker', count: 13, members: ['adult'], savings: 100_000, rent: 0 }];
    edited.portions.start = 0;
  });
  const city = createDistrict(pack, { audit: 'off' }, 5);
  city.sim.advanceTo(simTime(clock(0, 9, 30)));
  const shops = city.postings().filter(({ reason }) => reason === 'purchase').map(({ to }) => to - 1);
  expect(shops.length).toBeGreaterThan(0);
  expect(new Set(shops)).toEqual(new Set([placeIn(pack, 'grocery')]));
});

it('people shop before an outing if they are back in time for it, also if they miss their snack', () => {
  const sim = start();
  const [activity, since, out] = ['activity', 'since', 'out'].map((column) => cells(sim, 'citizen', column)) as [ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>];
  const minutesLeft: number[] = [];
  for (let minute = 10 * 60; minute < 5 * 24 * 60; minute += 30) {
    sim.advanceTo(simTime(minute * MINUTE));
    for (let c = 0; c < citizensOf(sim).count(); c++) {
      if (names[activity.get(c)] !== 'shop' || out.get(c) < sim.now) continue;
      minutesLeft.push((out.get(c) - since.get(c)) / MINUTE - sections.activities['shop']!.minutes!);
    }
  }
  expect(Math.min(...minutesLeft)).toBeGreaterThan(0);
  // The snack is 45 minutes before they leave.
  expect(minutesLeft.filter((left) => left < 45).length).toBeGreaterThan(0);
}, SLOW);

it('everybody eats at least twice on each of 56 days (criterion 12)', () => {
  const sim = start();
  const count = citizensOf(sim).count();
  const [activity, since] = [cells(sim, 'citizen', 'activity'), cells(sim, 'citizen', 'since')];
  const EAT = ACTIVITIES.indexOf('eat');
  const last = new Float64Array(count).fill(-1);
  const meals = Array.from({ length: 56 }, () => new Uint8Array(count));
  // A meal takes 30 minutes, so none is missed.
  for (let time = 0; time < 56 * DAY; time += 15 * MINUTE) {
    sim.advanceTo(simTime(time));
    for (let c = 0; c < count; c++) {
      if (activity.get(c) !== EAT || since.get(c) === last[c]) continue;
      last[c] = since.get(c);
      meals[Math.floor(last[c]! / DAY)]![c]! += 1;
    }
  }
  expect(meals.map((day) => day.filter((n) => n < 2).length)).toEqual(meals.map(() => 0));
}, SLOW);
