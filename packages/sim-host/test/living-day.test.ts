/**
 * A living day, on foot and by bus (Phase 1 PR 9 and PR 11). E1 to E13 are the assertions of PHASE_1_VALIDATION §5.1.
 * E8 is in the week of `daily-life.test.ts`. The invariants of `mobility` check E6 every minute: no bus has more
 * riders than places, and nobody rides past their stop.
 */
import type { Activity, CitizensPorts } from '@cityscape/citizens';
import { DAY, HOUR, MINUTE, simTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { createSimulation, loadCity } from '../src/index.js';
import { accountsOf, clock, CORE_TEXT, createDistrict, editedCore, loadCore, placeIn, restoreDistrict, walkTimes, type City } from './city-support.js';
import { activityOf, cell, dutyOf, follow, homeOf, legOf, PEOPLE, stageOf, type Step } from './people-support.js';

/** Generous: coverage instrumentation makes a day several times slower. */
const SLOW = 60_000;
const core = loadCore();
const { district, facilityTypes } = core.sections;
const FACILITIES = district.facilities;
const [cafe, groceryA, office] = ['cafe', 'grocery-a', 'west-office'].map((id) => placeIn(core, id)) as [number, number, number];
/** Long runs go without the ownership audit, which is too slow for days of 100 people in CI. */
const FAST = { audit: 'off' } as const;

const minutesOf = (hour: number, minute = 0): number => hour * 60 + minute;
const share = (all: readonly number[], test: (c: number) => boolean): number => all.filter(test).length / all.length;
/** Purchases at places of one type, as account numbers and times. */
const purchases = (city: City, ...types: string[]) => city.postings().filter((p) => ['purchase', 'outing'].includes(p.reason) && types.includes(FACILITIES[p.to - 1]!.type));
const SHOPS = ['grocery', 'general-store'];

/** Journeys between two facilities. `rode` has the journeys on which somebody was seen aboard, as `citizen@since`. */
const journeysOf = (done: Step[][], rode: Set<string>) =>
  done.flatMap((life, c) =>
    life.flatMap(({ activity, since }, i) => {
      const [from, next] = [life[i - 1]?.place, life[i + 1]];
      if (activity !== 'walk' || from === undefined || next?.place === undefined) return [];
      return [{ c, since, to: next.place, time: next.since - since, onFoot: walkTimes(core)[from]![next.place]!, bus: rode.has(`${c}@${since}`) }];
    }),
  );

describe.each([1, 2, 3])('a working Monday, seed %i', (seed) => {
  const city = createDistrict(core, FAST, 0, seed);
  const inside = (c: number): number | undefined => city.facilities.read.placeOf(c);
  const workers = PEOPLE.filter((c) => stageOf(city, c) === 'adult');
  const students = PEOPLE.filter((c) => ['student', 'child'].includes(stageOf(city, c)));
  const duties = PEOPLE.map((c) => dutyOf(core, city, c));
  /** Whose shift is today, and starts in the morning. */
  const early = workers.filter((c) => duties[c]!.days === 'weekday' && duties[c]!.starts < 9 * HOUR);
  let done: Step[][] = [];
  const rode = new Set<string>();

  it('goes as it should, minute by minute', () => {
    const door = FACILITIES.map(({ entrances }) => district.nodes.find((n) => n.id === entrances[0])!);
    const positions = PEOPLE.map((c) => door[homeOf(city, c)]! as { x: number; y: number });
    const [WALK, BUS] = [1.35 * 60, (core.sections.bus['speed'] as number) / 3.6 * 60];
    const aboard = PEOPLE.map(() => false);
    const onTime = early.map(() => false);
    done = follow(city, minutesOf(27), (minute) => {
      const now = minute * MINUTE;
      if (minute === minutesOf(5)) expect(PEOPLE.filter((c) => inside(c) !== homeOf(city, c) || activityOf(city, c) !== 'sleep')).toEqual([]); // E1
      early.forEach((c, i) => {
        if (now === duties[c]!.starts + 15 * MINUTE) onTime[i] = inside(c) === duties[c]!.place;
      });
      if (minute === minutesOf(8, 45)) expect(students.filter((c) => inside(c) !== duties[c]!.place)).toEqual([]); // E4
      if (minute === minutesOf(25)) {
        // E10
        expect(PEOPLE.filter((c) => inside(c) !== homeOf(city, c))).toEqual([]);
        expect(FACILITIES.filter(({ type }, f) => facilityTypes.find((t) => t.id === type)!.hours !== 'always' && city.facilities.read.isOpen(f))).toEqual([]);
      }
      for (const c of PEOPLE) {
        const place = inside(c);
        if (place !== undefined && !city.facilities.read.isOpen(place) && !(activityOf(city, c) === 'work' && now < duties[c]!.starts)) throw new Error(`citizen ${c} is in facility ${place}, which is closed`); // E11
        // E12: only riders move faster than a walk. Every ride takes more than a minute, so all are seen.
        const riding = legOf(city, c) === 4;
        if (riding) rode.add(`${c}@${cell(city, c, 'since')}`);
        const next = place === undefined ? city.mobility.read.positionOf(c)! : door[place]!;
        if (Math.hypot(next.x - positions[c]!.x, next.y - positions[c]!.y) > (riding || aboard[c]! ? BUS : WALK) + 1e-6) throw new Error(`citizen ${c} jumped at minute ${minute}`);
        positions[c] = next;
        aboard[c] = riding;
      }
    });
    expect(onTime.filter(Boolean).length / onTime.length).toBeGreaterThanOrEqual(0.95); // E3
  }, SLOW);

  it('takes people to work in the morning, after they planned the day (E2, E12)', () => {
    const walks = done.map((life) => life.filter(({ activity }) => activity === 'walk'));
    expect(Math.min(...walks.flat().map(({ since }) => since))).toBeGreaterThan(clock(0, 3));
    /** The time at work begins after a walk that set off at home, or two if a parent takes the children to school first. */
    const fromHome = (c: number): boolean =>
      done[c]!.some((step, i) => step.activity === 'walk' && step.since >= clock(0, 5) && step.since < clock(0, 9) && done[c]![i - 1]?.place === homeOf(city, c) && done[c]!.slice(i).find(({ activity }) => activity !== 'walk')?.place === duties[c]!.place);
    expect(early.length).toBeGreaterThan(40);
    expect(share(early, fromHome)).toBeGreaterThanOrEqual(0.9);
    for (const life of done) life.forEach(({ activity, since }, i) => activity === 'walk' && i + 1 < life.length && expect(life[i + 1]!.since - since).toBeLessThanOrEqual(HOUR));
  });

  it('has people who ride to work or school, and others who walk about as far (E5)', () => {
    const journeys = journeysOf(done, rode);
    const morning = journeys.filter(({ c, to, since }) => to === duties[c]?.place && since >= clock(0, 6, 30) && since < clock(0, 9, 30));
    const riders = morning.filter(({ bus }) => bus);
    expect(riders.length).toBeGreaterThan(10);
    expect(morning.some((w) => !w.bus && riders.some((r) => Math.abs(r.onFoot - w.onFoot) <= 0.1 * r.onFoot))).toBe(true);
    // With 20 places, no bus is ever full, so every ride is faster than the walk.
    expect(city.denied).toEqual([]);
    // `follow` looks once a minute. Somebody who comes to work and goes to eat within the same minute seems to walk until then.
    expect(journeys.filter(({ bus, time, onFoot }) => (bus ? time >= onFoot : time < onFoot || time >= onFoot + MINUTE))).toEqual([]);
  });

  it('has lunch for most workers, and at least two meals for everybody (E7, E12)', () => {
    const meals = done.map((life) => life.filter(({ activity }) => activity === 'eat').map(({ since }) => since));
    expect(share(workers, (c) => meals[c]!.some((t) => t >= clock(0, 11, 30) && t < clock(0, 14)))).toBeGreaterThanOrEqual(0.6);
    expect(Math.min(...meals.map((m) => m.filter((t) => t < DAY).length))).toBeGreaterThanOrEqual(2);
  });

  it('has one payment for every visit, by the household of the visitor (E9)', () => {
    const { prices } = core.sections.economy;
    const visits = done.flatMap((life, c) => life.filter(({ visitor }) => visitor).map(({ since, activity, place }) => [since, cell(city, c, 'household'), place, prices[activity]].join()));
    const paid = purchases(city, 'cafe', ...SHOPS).map(({ time, from, to, amount }) => [time, from - accountsOf(core).household(0), to - 1, amount].join());
    expect(paid.length).toBeGreaterThan(10);
    expect(visits.filter((v) => !paid.includes(v))).toEqual([]);
    // `follow` misses only visits that a closing place ended within a minute.
    const missed = paid.filter((p) => !visits.includes(p)).map((p) => p.split(',').map(Number));
    expect(missed.filter(([time, , place]) => !city.closed.some(([t, f]) => f === place && t > time! && t - time! < MINUTE))).toEqual([]);
    // Nobody pays twice. Two of a family can come at the same time.
    const times = (list: string[], p: string): number => list.filter((other) => other === p).length;
    expect(paid.filter((p) => times(paid, p) > Math.max(1, times(visits, p)))).toEqual([]);
  });
});

describe('full buses', () => {
  /** Who is not at home. */
  const awayFromHome = (city: City): number[] => PEOPLE.filter((c) => city.facilities.read.placeOf(c) !== homeOf(city, c));

  it('of 8 places leave people behind, who decide again at once and still arrive', () => {
    const city = createDistrict(editedCore(({ bus }) => (bus['capacity'] = 8)), FAST);
    const done = follow(city, minutesOf(25));
    expect(city.denied.length).toBeGreaterThan(0);
    for (const { time, traveller, start } of city.denied) {
      expect(start).toBe(time);
      const next = done[traveller]!.find(({ since }) => since > time)!;
      expect(next.since - time).toBeLessThan(HOUR);
    }
    expect(awayFromHome(city)).toEqual([]);
  }, SLOW);

  it('of 1 place: those left behind by the last one walk', () => {
    const city = createDistrict(editedCore(({ bus }) => Object.assign(bus, { capacity: 1, weekday: ['06:00', '17:10'] })), FAST);
    city.sim.advanceTo(simTime(clock(1, 1)));
    // The bus before the last one has left its last stop but one by 17:10.
    const byLast = city.denied.filter(({ time }) => time >= clock(0, 17, 10));
    expect(byLast.length).toBeGreaterThan(0);
    expect(byLast.filter(({ byBus }) => byBus)).toEqual([]);
    expect(city.denied.some(({ byBus }) => byBus)).toBe(true);
    expect(awayFromHome(city)).toEqual([]);
  }, SLOW);
});

describe('a place closed by command', () => {
  const close = (city: City, facility: number): void => {
    city.sim.submit({ k: 'setFacilityOpen', facility, open: false });
    city.sim.advanceTo(simTime(city.sim.now + 1));
  };
  const goingTo = (city: City, facility: number): number[] => PEOPLE.filter((c) => activityOf(city, c) === 'walk' && city.stores.table('journey').col('facility' as never).get(c) === facility);
  const insideOf = (city: City, facility: number): number[] => PEOPLE.filter((c) => city.facilities.read.placeOf(c) === facility);

  it('the café at lunch: all leave or are refused, and still eat, also in a replay of the commands', () => {
    const city = createDistrict(core, FAST);
    let minute = minutesOf(12);
    const guests = (): number[] => insideOf(city, cafe).filter((c) => dutyOf(core, city, c)?.place !== cafe);
    do city.sim.advanceTo(simTime(minute++ * MINUTE));
    while (guests().length === 0 || goingTo(city, cafe).length === 0);
    expect(minute).toBeLessThan(minutesOf(14));
    const [comers, eaters] = [goingTo(city, cafe), guests()];
    close(city, cafe);
    expect(insideOf(city, cafe)).toEqual([]);
    // Somebody who has eaten enough goes back to work.
    const { describe: person } = city.sim.readPorts<CitizensPorts['read']>('citizens');
    const hungry = [...comers, ...eaters].filter((c) => person(c).hunger <= core.sections.needs.hunger.urgent);
    expect(hungry).toEqual(expect.arrayContaining(comers));
    const done = follow(city, minute + 120, () => expect(insideOf(city, cafe)).toEqual([]));
    for (const c of hungry) expect(done[c]!.some(({ activity }) => activity === 'eat')).toBe(true);
    const replay = createDistrict(core, { ...FAST, replay: city.sim.commandLog });
    replay.sim.advanceTo(city.sim.now);
    expect(replay.minutes).toEqual(city.minutes);
  }, SLOW);

  it('grocery A in the afternoon: whoever is refused there goes straight to another shop', () => {
    const city = createDistrict(core, FAST);
    let minute = minutesOf(15);
    do city.sim.advanceTo(simTime(minute++ * MINUTE));
    while (goingTo(city, groceryA).length === 0);
    expect(minute).toBeLessThan(minutesOf(20));
    close(city, groceryA);
    const refused = goingTo(city, groceryA);
    const done = follow(city, minutesOf(21), () => expect(insideOf(city, groceryA)).toEqual([]));
    // One walk to the closed shop and one to the next. Going home first would be a third.
    for (const c of refused) expect(done[c]!.slice(0, 3).map(({ activity }) => activity)).toEqual(['walk', 'walk', 'shop']);
  }, SLOW);

  it('an office in the morning: its staff go home, and come back the next day', () => {
    const city = createDistrict(core, FAST);
    const staff = PEOPLE.filter((c) => city.economy.read.positionOf(c)?.facility === office);
    city.sim.advanceTo(simTime(clock(0, 10)));
    expect(insideOf(city, office).length).toBeGreaterThan(staff.length / 2);
    close(city, office);
    const done = follow(city, minutesOf(17), () => expect(insideOf(city, office)).toEqual([]));
    for (const c of staff) expect(done[c]!.some(({ place }) => place === homeOf(city, c))).toBe(true);
    expect(staff.filter((c) => done[c]!.some(({ activity }) => activity === 'work'))).toEqual(staff.filter((c) => done[c]![0]!.activity === 'work'));
    city.sim.advanceTo(simTime(clock(1, 10)));
    expect(insideOf(city, office).length).toBeGreaterThan(staff.length / 2);
  }, SLOW);
});

it('with half the money, people eat out less, but buy as much food', () => {
  const visits = (pack: typeof core): number[] => {
    // Two weeks in one test, so it checks the invariants less often.
    const city = createDistrict(pack, { ...FAST, invariants: { everyMinutes: 60, onViolation: 'throw' } });
    city.sim.advanceTo(simTime(7 * DAY));
    return [purchases(city, 'cafe').length, purchases(city, ...SHOPS).length];
  };
  const poor = editedCore(({ economy, households }) => {
    for (const type of Object.keys(economy.wages)) economy.wages[type]! /= 2;
    economy.pension /= 2;
    for (const h of households) h['savings'] = (h['savings'] as number) / 2;
  });
  const [[cafeVisits, groceries], [fewer, same]] = [visits(core), visits(poor)] as [[number, number], [number, number]];
  expect(fewer).toBeLessThanOrEqual(0.7 * cafeVisits);
  expect(same).toBeGreaterThanOrEqual(groceries);
}, SLOW);

it('without food and money, people carry on', () => {
  const pack = editedCore((sections) => {
    sections.portions.start = 0;
    for (const h of sections.households) h['savings'] = 0;
  });
  const city = createDistrict(pack, FAST);
  const done = follow(city, minutesOf(24));
  const did = (activity: Activity): number[] => PEOPLE.filter((c) => done[c]!.some((step) => step.activity === activity));
  expect([...did('eat'), ...did('shop')]).toEqual([]);
  expect(did('work')).toEqual(PEOPLE.filter((c) => stageOf(city, c) === 'adult' && dutyOf(core, city, c)!.days === 'weekday'));
  expect(did('study')).toEqual(PEOPLE.filter((c) => ['student', 'child'].includes(stageOf(city, c))));
}, SLOW);

it('continues after a save and load exactly like an uninterrupted run, while people walk, shop and eat out', async () => {
  const first = createDistrict(core, FAST);
  const doing = (): Set<string> => new Set(PEOPLE.map((c) => (activityOf(first, c) === 'eat' && first.facilities.read.placeOf(c) === cafe ? 'eat out' : activityOf(first, c))));
  let minute = minutesOf(15);
  do first.sim.advanceTo(simTime(minute++ * MINUTE + 1234));
  while (!['walk', 'shop', 'eat out'].every((what) => doing().has(what)));
  const until = simTime((minute + 90) * MINUTE);
  const rest = await restoreDistrict(await first.sim.save(), core);
  rest.sim.advanceTo(until);
  const whole = createDistrict(core, FAST);
  whole.sim.advanceTo(until);
  expect(rest.minutes.length).toBeGreaterThan(85);
  expect(rest.minutes).toEqual(whole.minutes.slice(-rest.minutes.length));
}, SLOW);

it('is the same day again, also when it is saved and loaded with people on the bus (E13)', async () => {
  const [first, whole] = [createDistrict(core, FAST), createDistrict(core, FAST)];
  first.sim.advanceTo(simTime(clock(0, 8, 10) + 23_456));
  const legs = PEOPLE.map((c) => legOf(first, c));
  expect(legs).toContain(3);
  expect(legs).toContain(4);
  const rest = await restoreDistrict(await first.sim.save(), core);
  rest.sim.advanceTo(simTime(clock(0, 9)));
  for (const { sim } of [first, whole]) sim.advanceTo(simTime(clock(1, 3)));
  expect(first.minutes).toEqual(whole.minutes);
  expect(rest.minutes).toEqual(whole.minutes.slice(minutesOf(8, 10), minutesOf(9)));
}, SLOW);

it('keeps to the ownership rules for a whole Monday, and ends it in the state that every machine must reach', () => {
  const { config, modules, simulation } = loadCity(CORE_TEXT, 1);
  const sim = createSimulation(config, modules(), { ...simulation, audit: 'always' });
  sim.advanceTo(simTime(DAY));
  expect(sim.telemetry()).toMatchObject({ microSteps: 0, minutes: 24 * 60 });
  expect(sim.telemetry().auditedCalls).toBeGreaterThan(2000);
  expect(sim.world!.computeHash()).toBe(sim.world!.hash);
  // This number changes with the behaviour of the city or the columns of its stores. A PR that changes it on purpose says so.
  expect(sim.stateHash().global.toString(16).padStart(8, '0')).toBe('7324ae35');
}, SLOW);
