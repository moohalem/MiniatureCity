/** Rain in the real host, in the town with seed 1 (PHASE_6_PLAN.md §5.4). The script plays the people. What the rain does to one walk is in `packages/mobility/test/rain.test.ts`. */
import { MINUTE, simTime } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { timeTo } from './cars-support.js';
import { clock, createCity, createTown, grid, loadCore, placeIn, restoreTown, type City } from './city-support.js';
import { cells, SLOW } from './town-support.js';

type Play = Parameters<typeof createTown>[0];
const [WALK, WAIT] = [1, 3];
const NOON = clock(0, 12);
const setup = grid('town');
const { world } = createTown(() => [], {}, setup).sim as { world: WorldView };
const homes = Array.from({ length: world.facilityCount }, (_, f) => f).filter((f) => world.capacity(f, 'resident') > 8);
/** 0 and 2 have an umbrella, and 1 and 3 have none. */
const [WITH, WITHOUT] = [2, 1];
const far = (a: number, b: number): number => Math.hypot(world.nodeX(a) - world.nodeX(b), world.nodeY(a) - world.nodeY(b));
const HOME = homes[0]!;
/** The home that is the farthest away. */
const GOAL = homes.reduce((best, f) => (far(world.entrance(f, 0), world.entrance(HOME, 0)) > far(world.entrance(best, 0), world.entrance(HOME, 0)) ? f : best));

type Rain = readonly (readonly [time: number, raining: boolean])[];
/** Goes on until `time`, with this rain. */
function run(city: City, rain: Rain, time: number): City {
  for (const [at, raining] of rain) {
    if (at < city.sim.now || at >= time) continue;
    city.sim.advanceTo(simTime(at));
    city.sim.submit({ k: 'setRain', raining });
  }
  city.sim.advanceTo(simTime(time));
  return city;
}
const cell = ({ sim }: City, column: string, who: number): number => cells(sim, 'journey', column).get(who);

/** When each of these people arrives who leave HOME for GOAL at noon, in seconds. */
function arrivals(rain: Rain, by: 'walk' | 'drive' = 'walk', groups: readonly (readonly number[])[] = [[WITH], [WITHOUT]]): Record<number, number> {
  const times: Record<number, number> = {};
  const city = createTown((f, _, m) => ({
    steps: [
      [NOON - MINUTE, () => groups.flat().forEach((who) => f.request.requestEntry(who, HOME, 'sleep'))],
      [NOON, () => groups.forEach(([who, ...others]) => {
        // Their cars stand somewhere else, so they walk there first.
        if (by === 'drive') m.request.giveCar(who!, homes.at(-2)!);
        m.request.start(who!, GOAL, by, others);
      })],
    ],
    onArrived: (who, to) => {
      expect(to).toBe(GOAL);
      times[who] = (city.sim.now - NOON) / 1000;
    },
  }), {}, setup);
  run(city, rain, NOON + 60 * MINUTE);
  expect(Object.keys(times)).toHaveLength(groups.flat().length);
  return times;
}

describe('people who walk through a town', () => {
  const dry = arrivals([]);
  const [START, STOP] = [NOON + 110_000, NOON + 170_000];

  it('with an umbrella do not notice the rain, and without one hurry, after at most 5 minutes under a roof', () => {
    const walks = dry[WITHOUT]!;
    expect(dry[WITH]).toBe(walks);
    expect(walks).toBeGreaterThan(400);
    const all = arrivals([[START, true]]);
    expect(all[WITH]).toBe(walks);
    // Who sets off in the rain only hurries.
    const wet = arrivals([[NOON - 30_000, true]]);
    expect([wet[WITH], wet[WITHOUT]! < 0.85 * walks]).toEqual([walks, true]);
    expect(all[WITHOUT]).toBeGreaterThan(wet[WITHOUT]! + 200);
    expect(all[WITHOUT]).toBeLessThan(walks + 300);
    // It stops while they stand there.
    const short = arrivals([[START, true], [STOP, false]]);
    expect(short[WITHOUT]).toBeLessThan(walks + 110);
    expect(short[WITHOUT]).toBeGreaterThan(walks - 60);
  }, SLOW);

  it('stay together as a family, under the umbrella of the one who leads or without one, also on the way to their car', () => {
    for (const by of ['walk', 'drive'] as const) {
      const groups = [[2, 3], [1, 0]];
      const [without, rain] = [arrivals([], by, groups), arrivals([[START, true]], by, groups)];
      expect([rain[2], rain[3]]).toEqual([without[2], without[2]]);
      expect(rain[0]).toBe(rain[1]);
      expect(rain[1]).not.toBe(without[1]);
    }
  }, SLOW);
});

it('people under a roof, in a hurry and at the lights are the same after a save, and a command that is wrong or changes nothing does nothing', async () => {
  const people = Array.from({ length: 60 }, (_, i) => i);
  const play: Play = (f, _, m) => ({
    steps: [
      [NOON - MINUTE, () => people.forEach((who) => f.request.requestEntry(who, homes[who % 12]!, 'sleep'))],
      ...people.map((who): [number, () => void] => [NOON + who * 5000, () => m.request.start(who, homes.at(-1 - (who % 11))!, 'walk')]),
    ],
  });
  const rain: Rain = [[NOON + 2 * MINUTE, true], [NOON + 9 * MINUTE, false], [NOON + 11 * MINUTE, true]];
  const whole = createTown(play, {}, setup);
  const times = [2.02, 3, 6, 9.02, 12].map((minutes) => NOON + minutes * MINUTE);
  const saves: Uint8Array[] = [];
  const places = (city: City): unknown => people.map((who) => city.mobility.read.positionOf(who));
  const seen: unknown[] = [];
  for (const time of times) {
    run(whole, rain, time);
    saves.push(await whole.sim.save());
    seen.push(places(whole));
  }
  const end = NOON + 40 * MINUTE;
  whole.sim.advanceTo(simTime(end));
  for (const [i, time] of times.entries()) {
    const rest = await restoreTown(saves[i]!, play, setup);
    expect(rest.mobility.read.isRaining()).toBe(time < rain[1]![0] || time > rain[2]![0]);
    expect(places(rest)).toEqual(seen[i]);
    // It rains already or not yet, and the second one is not a command for rain.
    run(rest, rain, end);
    expect(rest.sim.stateHash(), `saved at ${time}`).toEqual(whole.sim.stateHash());
  }
  expect(people.map((who) => whole.mobility.read.standsAt(who))).toEqual(people.map((who) => homes.at(-1 - (who % 11))));

  const [one, other] = [run(createTown(play, {}, setup), rain, times[1]!), run(createTown(play, {}, setup), rain, times[1]!)];
  const journeys = (city: City): number[][] => ['start', 'end', 'done', 'pace'].map((column) => people.map((who) => cell(city, column, who)));
  one.sim.submit({ k: 'setRain', raining: true });
  one.sim.submit({ k: 'setRain', raining: 1 });
  for (const city of [one, other]) city.sim.advanceTo(simTime(times[2]!));
  expect(journeys(one)).toEqual(journeys(other));
}, SLOW);

describe('who comes to the bus stop too late because of the rain', () => {
  const SECOND_STOP = world.stopNode(0, 1);
  /** Somebody whose door is a walk of some minutes from the second stop, and a goal at the end of the line. */
  const FROM = homes.filter((f) => Math.abs(far(world.entrance(f, 0), SECOND_STOP) - 250) < 80)[0]!;
  const TO = 56;
  /** They leave `leaves` before the bus of the trip `trip` is there. */
  const play = (trip: number): Play => (f, _, m) => ({
    steps: [
      [trip - 30 * MINUTE, () => f.request.requestEntry(WITHOUT, FROM, 'sleep')],
      [trip + timeTo(world, 0, 1) - leaves, () => m.request.start(WITHOUT, TO, 'ride')],
    ],
    onDenied: (who, to) => (expect(m.read.options(who, to).ride).toBeUndefined(), m.request.start(who, to, 'walk')),
  });
  let leaves = 10 * MINUTE;
  const ends = (trip: number): number => trip + timeTo(world, 0, 1);
  /** How long they walk to the stop. */
  const walk = ((): number => {
    const city = run(createTown(play(NOON), {}, setup), [], ends(NOON) - leaves + 1);
    expect([cell(city, 'leg', WITHOUT), cell(city, 'board', WITHOUT)]).toEqual([WALK, 1]);
    return cell(city, 'end', WITHOUT) - cell(city, 'start', WITHOUT);
  })();

  it('they take the next one, or decide again if that was the last one of the day', () => {
    expect(walk).toBeGreaterThan(2 * MINUTE);
    // As late as they dare: with an average wait at the lights, and one minute more.
    leaves = Math.round(1.5 * walk) + MINUTE + 5000;
    for (const [trip, next] of [[NOON, true], [clock(0, 21, 30), false]] as const) {
      const rain: Rain = [[ends(trip) - leaves + 30_000, true]];
      const [dry, wet] = [[], rain].map((some) => {
        const city = createTown(play(trip), {}, setup);
        let isRiding = false;
        for (let seconds = -300; seconds <= 480; seconds += 10) {
          run(city, some, ends(trip) + seconds * 1000);
          isRiding ||= city.mobility.read.vehicles().some(({ riders }) => riders.includes(WITHOUT));
        }
        const result = { isRiding, denied: city.denied.map(({ traveller }) => traveller), waits: cell(city, 'leg', WITHOUT) === WAIT };
        run(city, some, ends(trip) + 60 * MINUTE);
        expect(city.mobility.read.standsAt(WITHOUT)).toBe(TO);
        return result;
      });
      expect(dry).toEqual({ isRiding: true, denied: [], waits: false });
      expect(wet).toEqual({ isRiding: false, denied: next ? [] : [WITHOUT], waits: next });
    }
  }, SLOW);
});

it('any rain at any time leaves everybody on the way to where they wanted to go, and nobody waits for a bus that does not come', () => {
  fc.assert(
    fc.property(fc.array(fc.tuple(fc.nat({ max: 7 }), fc.nat({ max: 7 }), fc.nat({ max: 30 }), fc.boolean()), { minLength: 5, maxLength: 20 }), fc.array(fc.nat({ max: 15 * 60 }), { minLength: 1, maxLength: 6 }), (people, changes) => {
      // The last bus of the day starts at 21:30.
      const start = clock(0, 21, 15);
      const arrived: number[] = [];
      const city = createTown((f, _, m) => ({
        steps: [
          [start - MINUTE, () => people.forEach(([from], who) => f.request.requestEntry(who, homes[from]!, 'sleep'))],
          ...people.map(([, to, minutes, rides], who): [number, () => void] => [start + minutes * MINUTE + who, () => m.request.start(who, homes.at(-1 - to)!, rides && m.read.options(who, homes.at(-1 - to)!).ride !== undefined ? 'ride' : 'walk')]),
        ],
        onDenied: (who, to) => m.request.start(who, to, m.read.options(who, to).ride === undefined ? 'walk' : 'ride'),
        onArrived: (who, to) => {
          expect(to).toBe(homes.at(-1 - people[who]![1]));
          arrived.push(who);
        },
      }), {}, setup);
      let time = start;
      run(city, changes.map((seconds, i) => [(time += seconds * 1000), i % 2 === 0]), clock(1, 0));
      expect(arrived.sort((a, b) => a - b)).toEqual(people.map((_, who) => who));
    }),
    { numRuns: 15 },
  );
}, SLOW);

it('is only a look in the district, which has no pavements', () => {
  const core = loadCore();
  const [home, office] = ['south-apartments-1', 'west-office'].map((id) => placeIn(core, id)) as [number, number];
  const times = [false, true].map((raining) => {
    const city = createCity(core, (f, _, m) => [[NOON - 1, () => f.request.requestEntry(WITHOUT, home, 'sleep')], [NOON, () => m.request.start(WITHOUT, office, 'walk')]]);
    run(city, raining ? [[NOON + MINUTE, true]] : [], NOON + 2 * MINUTE);
    expect(city.mobility.read.isRaining()).toBe(raining);
    return [cell(city, 'start', WITHOUT), cell(city, 'end', WITHOUT)];
  });
  expect(times[1]).toEqual(times[0]);
});
