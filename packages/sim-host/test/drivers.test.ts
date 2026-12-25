/** People who drive (Phase 4 step 3): who has a car, rush hour in whole cities, and parents in a jam. */
import type { EconomyPorts } from '@cityscape/economy';
import type { MobilityPorts } from '@cityscape/mobility';
import { HOUR, MINUTE, simTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import type { Simulation } from '../src/index.js';
import { clock, createTown, loadCore, withStrangers, type City } from './city-support.js';
import { msOfDay } from './people-support.js';
import { cells, CITIES_TEXT, citizensOf, facilitiesOf, load, SLOW, start } from './town-support.js';

const { facilityTypes, dayTemplates, traffic } = loadCore().sections;
const CHARACTERS = [['grid-city', 50], ['old-town', 40], ['garden-suburb', 70]] as const;
const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const average = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
const mobilityOf = (sim: Simulation) => sim.readPorts<MobilityPorts['read']>('mobility');
const peopleOf = (sim: Simulation) => upTo(citizensOf(sim).count()).map((c) => ({ c, ...citizensOf(sim).describe(c) }));
/** The hours of somebody's job. */
const shiftOf = (sim: Simulation, c: number) => {
  const job = sim.readPorts<EconomyPorts['read']>('economy').positionOf(c);
  return job && dayTemplates.work[facilityTypes[sim.world!.facilityType(job.facility)]!.id]![job.shift]!;
};

describe.each(CHARACTERS)('10,000 people in a %s, where %i of 100 households have a car', (character, share) => {
  it('have a normal Monday with a rush hour', () => {
    const sim = start(undefined, undefined, character, 1, 'city');
    const { carOf, cars, driveTime, walkTime } = mobilityOf(sim);
    const { placeOf } = facilitiesOf(sim);
    const people = peopleOf(sim);
    const households = people.at(-1)!.household + 1;
    const drivers = people.filter(({ c }) => carOf(c) !== undefined);
    expect(Math.abs(drivers.length / households - share / 100)).toBeLessThan(0.03);
    for (const { c, stage, home, family } of drivers) {
      expect(carOf(c)).toBe(home);
      // The first grown-up, and nobody else in the household.
      expect(['adult', 'retiree']).toContain(stage);
      expect(family.filter((m) => m < c && people[m]!.stage === stage)).toEqual([]);
      expect(family.map(carOf)).toEqual(family.map(() => undefined));
    }
    // Drivers work anywhere in the city.
    const walk = (some: typeof people): number => average(some.filter(({ stage }) => stage === 'adult').map(({ home, duty }) => walkTime(home, duty!)));
    expect(walk(drivers)).toBeGreaterThan(2 * walk(people.filter(({ c }) => carOf(c) === undefined)));

    const problems: string[] = [];
    /** Where the car was in the minute before, and for those on the road, when they left, how long the drive takes on empty streets, and to where. */
    const before = drivers.map(({ home }): number | 'road' => home);
    /** Were they in the building where the car stood? Otherwise they first walk to it. */
    const wasThere = drivers.map(() => true);
    const trips = drivers.map(() => ({ left: 0, free: 0, to: 0, walks: false }));
    const departures = upTo(27).map(() => 0);
    /** By the hour in which they left, how long each drive had to wait. */
    const waits = upTo(27).map((): number[] => []);
    /** The drivers who had lunch while the car stood at work. */
    const lunches = new Set<number>();
    const workers = people.flatMap(({ c, duty }) => {
      const shift = shiftOf(sim, c);
      return shift?.days === 'weekday' ? [{ c, duty, latest: msOfDay(shift.hours[0]) / MINUTE + 15, came: false }] : [];
    });
    for (let minute = 1; minute <= 27 * 60; minute++) {
      sim.advanceTo(simTime(minute * MINUTE));
      const [since, facility] = [cells(sim, 'citizen', 'since'), cells(sim, 'journey', 'facility')];
      const onRoad = new Set(cars().map((car) => car.people[0]!));
      drivers.forEach(({ c, duty }, i) => {
        const [was, is] = [before[i]!, carOf(c)!];
        // Criterion 2: at a building, or on the road with the driver in it.
        if ((is === 'road') !== onRoad.has(c) || (is === 'road' && placeOf(c) !== undefined)) problems.push(`the car of ${c} is in two places at minute ${minute}`);
        if (is === duty && was === duty && placeOf(c) !== undefined && placeOf(c) !== duty && facilityTypes[sim.world!.facilityType(placeOf(c)!)]!.id === 'cafe') lunches.add(c);
        const trip = trips[i]!;
        const now = since.get(c);
        // Whoever brings a child to school can park there and drive on within a minute.
        if (was === 'road' && now !== trip.left) {
          if (is !== 'road' && is !== trip.to) problems.push(`the drive of ${c} ended at ${is} and not at ${trip.to}`);
          const waited = now - trip.left - trip.free;
          if (waited < 0) problems.push(`the drive of ${c} took ${-waited} ms less than on empty streets`);
          if (!trip.walks) waits[Math.floor(trip.left / HOUR)]!.push(waited);
        }
        if (is === 'road' && now !== trip.left) {
          const from = was === 'road' ? trip.to : was;
          trips[i] = { left: now, free: driveTime(from, facility.get(c)), to: facility.get(c), walks: was !== 'road' && !wasThere[i]! };
          departures[Math.floor(now / HOUR)]! += 1;
        }
        [before[i], wasThere[i]] = [is, placeOf(c) === is];
      });
      for (const w of workers) if (minute <= w.latest && placeOf(w.c) === w.duty) w.came = true;
    }
    expect(problems).toEqual([]);
    expect(drivers.filter(({ c, home }) => carOf(c) !== home)).toEqual([]);
    // Criterion 6: they come at most 15 minutes after their shift starts.
    expect(workers.length).toBeGreaterThan(5000);
    expect(workers.filter((w) => !w.came).length).toBeLessThan(0.03 * workers.length);
    // They walked from work to a café, and brought the car home later.
    expect(lunches.size).toBeGreaterThan(10);
    // Criterion 4: nothing in `mobility` depends on the time of day, except the bus.
    expect(departures[8]!).toBeGreaterThan(500);
    expect(departures[8]!).toBeGreaterThan(2.5 * departures[12]!);
    expect(departures[3]!).toBe(0);
    // The morning of criterion 5.
    if (character !== 'old-town') expect(average(waits[8]!)).toBeGreaterThan(60_000);
    expect(average(waits[12]!)).toBeLessThan(10_000);
  }, SLOW);
});

describe('a parent who is out with the car while the other one has to go to work soon', () => {
  const PEOPLE = 1000;
  /** Everybody who can has a car. */
  const suburb = () => load(undefined, CITIES_TEXT.replace(/"cars": \d+/g, '"cars": 100'), 'garden-suburb');
  const quiet = { audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } } as const;
  const town = (steps: [number, (city: City) => void][]): City => {
    const city: City = createTown((_, __, ___) => steps.map(([time, act]): [number, () => void] => [time, () => act(city)]), quiet, suburb(), withStrangers(PEOPLE));
    return city;
  };
  const at = ({ stores }: City, table: string, column: string, row: number): number => stores.table(table).col(column as never).get(row);

  /** The first time from Thursday on when one parent sets off for home by car, and the other one is alone at home with a small child and goes to work later that day. */
  const findCase = () => {
    const city = town([]);
    const people = peopleOf(city.sim);
    const { carOf } = city.mobility.read;
    const { placeOf } = city.facilities.read;
    const couples = people.flatMap(({ c, home, family }) => {
      const other = family.find((m) => people[m]!.stage === 'adult');
      const children = family.filter((m) => people[m]!.stage === 'child');
      return carOf(c) === undefined || other === undefined || children.length === 0 ? [] : [{ driver: c, other, children, home }];
    });
    const { world } = city.sim;
    const crossings = new Set(upTo(world!.streetCount).map((s) => world!.streetNode(s, 0)));
    for (let minute = 3 * 1440; ; minute++) {
      city.sim.advanceTo(simTime(minute * MINUTE));
      for (const { driver, other, children, home } of couples) {
        const leaves = at(city, 'citizen', 'leave', other);
        const crossing = at(city, 'journey', 'toNode', driver);
        const isCase = carOf(driver) === 'road' && at(city, 'journey', 'facility', driver) === home && placeOf(other) === home && children.some((c) => placeOf(c) === home);
        if (!isCase || leaves <= city.sim.now || !crossings.has(crossing)) continue;
        const left = at(city, 'citizen', 'since', driver);
        const day = Math.floor(left / (24 * HOUR));
        return { driver, other, children, home, leaves, crossing, left, walk: city.mobility.read.walkTime(before(city, driver), home), work: people[other]!.duty!, ends: clock(day, 0) + msOfDay(shiftOf(city.sim, other)!.hours[1]) };
      }
    }
  };
  /** The building where the car stood: the one with the gate from which it drives now. */
  const before = (city: City, driver: number): number => upTo(city.sim.world!.facilityCount).find((f) => city.sim.world!.entrance(f, 0) === at(city, 'journey', 'cameFrom', driver))!;
  let found: ReturnType<typeof findCase> | undefined;

  /** Runs that day again. Two minutes before the driver sets off, so many cars leave a house near the first crossing on the way that the last one passes it at `until`. */
  const jam = (untilOf: (found: ReturnType<typeof findCase>) => number) => {
    const { driver, other, children, home, leaves, crossing, left, walk, work, ends } = (found ??= findCase());
    const until = untilOf(found);
    const cars = Math.ceil((until - left) / (traffic.gap * 1000));
    const city = town([
      [left - 2 * MINUTE, ({ sim: { world }, facilities, mobility }) => {
        const streets = upTo(world!.streetCount).map((s) => upTo(world!.streetNodeCount(s)).map((i) => world!.streetNode(s, i)));
        const [from, to] = streets.filter((nodes) => nodes[0] === crossing || nodes.at(-1) === crossing).flatMap((nodes) => {
          const place = upTo(world!.facilityCount).find((f) => nodes.includes(world!.entrance(f, 0)) && facilities.read.occupancy(f, 'resident') < world!.capacity(f, 'resident'));
          return place === undefined ? [] : [place];
        }) as [number, number];
        for (let c = PEOPLE; c < PEOPLE + cars; c++) {
          facilities.request.requestEntry(c, from, 'sleep');
          mobility.request.giveCar(c, from);
          mobility.request.start(c, to, 'drive');
        }
        expect(at(city, 'journey', 'toNode', PEOPLE)).toBe(crossing);
      }],
    ]);
    const { placeOf } = city.facilities.read;
    const alone: number[] = [];
    let [back, gone, atWork] = [Infinity, Infinity, Infinity];
    for (let time = left; time <= Math.max(until, ends) + HOUR; time += MINUTE) {
      city.sim.advanceTo(simTime(time));
      const isHome = (c: number): boolean => placeOf(c) === home;
      if (time === left) expect([placeOf(driver), at(city, 'citizen', 'since', driver), isHome(other)]).toEqual([undefined, left, true]);
      if (children.some(isHome) && ![driver, other].some(isHome)) alone.push(time);
      if (isHome(driver)) back = Math.min(back, time);
      if (!isHome(other)) gone = Math.min(gone, time);
      if (placeOf(other) === work) atWork = Math.min(atWork, time);
    }
    return { alone, back, gone, atWork, leaves, onFoot: left + walk, ends };
  };

  it('comes home late from a jam, and the other one leaves only then', () => {
    const { alone, back, gone, atWork, leaves, onFoot, ends } = jam((found) => found.leaves + 20 * MINUTE);
    expect(alone).toEqual([]);
    expect(back).toBeGreaterThan(Math.max(leaves, onFoot));
    expect(gone).toBeGreaterThanOrEqual(back);
    expect(gone).toBeLessThanOrEqual(back + 5 * MINUTE);
    expect(atWork).toBeLessThan(ends);
  }, SLOW);

  it('comes home after the shift of the other one is over, who stays at home', () => {
    const { alone, back, atWork, ends } = jam((found) => found.ends);
    expect(alone).toEqual([]);
    expect(back).toBeGreaterThan(ends);
    expect(atWork).toBe(Infinity);
  }, SLOW);
});
