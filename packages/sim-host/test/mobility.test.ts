/** The `mobility` domain in the real host, on the real district (Phase 1 PR 7). */
import type { EntryResult, FacilitiesPorts } from '@cityscape/facilities';
import { MINUTE, simTime } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import { describe, expect, it } from 'vitest';
import { clock, createCity, editedCore, errorCode, loadCore, placeIn, restoreCity, staff, walkTimes, type City } from './city-support.js';

/** Generous: coverage instrumentation makes a day several times slower. */
const SLOW = 60_000;
const core = loadCore();
const FACILITIES = core.sections.district.facilities;
const [cafe, shop, home, office] = ['cafe', 'general-store', 'north-house', 'west-office'].map((id) => placeIn(core, id)) as [number, number, number, number];
/** 453.4 m through the park, 400 m and 600 m along the main street. */
const [HOME_TO_CAFE, CAFE_TO_SHOP, CAFE_TO_OFFICE] = [336_000, 297_000, 445_000];
const NOON = clock(0, 12);

describe('walkTime', () => {
  it('is the shortest walk for every pair of buildings', () => {
    const { mobility } = createCity(core);
    expect(FACILITIES.map((_, a) => FACILITIES.map((_, b) => mobility.read.walkTime(a, b)))).toEqual(walkTimes(core));
    expect([mobility.read.walkTime(home, cafe), mobility.read.walkTime(cafe, shop), mobility.read.walkTime(cafe, office)]).toEqual([HOME_TO_CAFE, CAFE_TO_SHOP, CAFE_TO_OFFICE]);
  });

  it('is at least a second, also between neighbours at the same entrance', () => {
    const pack = editedCore(({ district }) => (district.facilities[shop]!['entrances'] = ['main-6']));
    expect(createCity(pack).mobility.read.walkTime(cafe, shop)).toBe(1000);
  });
});

describe('a walk', () => {
  it('follows the paths at an even pace and ends at the door on time', () => {
    const arrivals: [number, number, number][] = [];
    const { sim, facilities, mobility } = createCity(core, (f, _, m) => ({
      steps: [[0, () => f.request.requestEntry(0, home, 'sleep')], [NOON, () => m.request.start(0, cafe, 'walk')]],
      onArrived: (who, place) => arrivals.push([sim.now, who, place]),
    }));
    const at = (t: number) => (sim.advanceTo(simTime(t)), mobility.read.positionOf(0));
    expect(at(NOON - 1)).toBeUndefined();
    expect(at(NOON)).toEqual({ x: 1000, y: 350 });
    expect(facilities.read.placeOf(0)).toBeUndefined();

    let walked = 0;
    let last = at(NOON)!;
    for (let s = 1; s <= HOME_TO_CAFE / 1000; s++) {
      const next = at(NOON + s * 1000)!;
      const step = Math.hypot(next.x - last.x, next.y - last.y);
      // Shorter only in the three seconds that turn a corner of the path.
      expect(step).toBeLessThanOrEqual(1.35);
      walked += step;
      last = next;
      // Halfway: 226.7 m, which is 26.7 m past the corner at (800, 350).
      if (s === 168) expect([next.x, next.y].map(Math.round)).toEqual([823, 337]);
    }
    expect(walked).toBeGreaterThan(452);
    expect([last.x, last.y].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([1000, 200]);
    expect(at(NOON + HOME_TO_CAFE + MINUTE)).toEqual(last);
    expect(arrivals).toEqual([[NOON + HOME_TO_CAFE, 0, cafe]]);
  });
});

/** One person leaves home for the café, arriving at `arrival`, and enters at once. */
function visit(arrival: number, activity: string): { result: EntryResult | undefined; city: City } {
  let result: EntryResult | undefined;
  const city = createCity(core, (f, _, m) => ({
    steps: [[0, () => f.request.requestEntry(0, home, 'sleep')], [clock(0, 6, 50), () => staff(f, cafe)], [arrival - HOME_TO_CAFE, () => m.request.start(0, cafe, 'walk')]],
    onArrived: (who) => (result = m.request.enter(who, activity)),
  }));
  city.sim.advanceTo(simTime(arrival));
  return { result, city };
}

describe('entering', () => {
  it.each([
    ['at opening time', clock(0, 7), 'eat', 'admitted'],
    ['a moment before opening time', clock(0, 7) - 1, 'eat', 'closed'],
    ['at closing time', clock(0, 21), 'eat', 'closed'],
    ['a moment before closing time', clock(0, 21) - 1, 'eat', 'admitted'],
    ['for something the place does not offer', NOON, 'sleep', 'notEligible'],
  ])('%s', (_, arrival, activity, expected) => {
    const { result, city } = visit(arrival, activity);
    expect(result).toBe(expected);
    expect(city.facilities.read.placeOf(0)).toBe(expected === 'admitted' ? cafe : undefined);
    expect(city.mobility.read.positionOf(0) === undefined).toBe(expected === 'admitted');
  });

  it('is refused while the place is full, and works on a later try', () => {
    const results: EntryResult[] = [];
    // The general store has room for 3 staff.
    const { sim, facilities } = createCity(core, (f, _, m) => ({
      steps: [
        [NOON, () => [1, 2, 3].forEach((i) => f.request.requestEntry(i, shop, 'work'))],
        [NOON, () => (staff(f, cafe), f.request.requestEntry(0, cafe, 'eat'), m.request.start(0, shop, 'walk'))],
        [NOON + 10 * MINUTE, () => m.request.start(2, cafe, 'walk')],
        [NOON + 10 * MINUTE, () => results.push(m.request.enter(0, 'work'))],
      ],
      onArrived: (who) => results.push(m.request.enter(who, who === 0 ? 'work' : 'eat')),
    }));
    sim.advanceTo(simTime(NOON + 20 * MINUTE));
    expect(results).toEqual(['full', 'admitted', 'admitted']);
    expect([0, 2].map((who) => facilities.read.placeOf(who))).toEqual([shop, cafe]);
  });
});

describe('setting off', () => {
  it('starts at the entrance where a refused person stands, not at a better one', () => {
    // A second entrance of the café, next to the office.
    const pack = editedCore(({ district }) => (district.facilities[cafe]!['entrances'] = ['main-6', 'main-9']));
    const arrivals: [number, number][] = [];
    const { sim, facilities, mobility } = createCity(pack, (f, _, m) => ({
      steps: [[0, () => f.request.requestEntry(0, home, 'sleep')], [NOON, () => m.request.start(0, cafe, 'walk')]],
      onArrived: (who, place) => {
        arrivals.push([sim.now - NOON, place]);
        if (m.request.enter(who, 'work') === 'notEligible' || place === cafe) m.request.start(who, office, 'walk');
      },
    }));
    expect(mobility.read.walkTime(cafe, office)).toBe(1000);
    // Closed by hand, so that the café refuses.
    sim.advanceTo(simTime(NOON));
    sim.submit({ k: 'setFacilityOpen', facility: cafe, open: false });
    sim.advanceTo(simTime(NOON + 20 * MINUTE));
    expect(arrivals).toEqual([[HOME_TO_CAFE, cafe], [HOME_TO_CAFE + CAFE_TO_OFFICE, office]]);
    expect(facilities.read.placeOf(0)).toBe(office);
  });

  it('sends everybody home in the instant their place closes', () => {
    const inside: number[] = [];
    const { sim, facilities, mobility } = createCity(core, (f, _, m) => ({
      steps: [[NOON - 1, () => staff(f, cafe)], [NOON, () => [0, 1, 2].forEach((i) => f.request.requestEntry(i, cafe, 'eat'))]],
      onClosed: (who) => (who < 3 ? m.request.start(who, home, 'walk') : f.request.leave(who)),
      onArrived: (who) => (m.request.enter(who, 'sleep'), inside.push(sim.now)),
    }));
    const closing = clock(0, 21);
    sim.advanceTo(simTime(closing));
    expect(facilities.read.occupancy(cafe, 'visitor')).toBe(0);
    expect([0, 1, 2].map((who) => mobility.read.positionOf(who))).toEqual(Array(3).fill({ x: 1000, y: 200 }));
    sim.advanceTo(simTime(closing + HOME_TO_CAFE));
    expect(inside).toEqual(Array(3).fill(closing + HOME_TO_CAFE));
    expect(facilities.read.occupancy(home, 'resident')).toBe(3);
  });
});

it('throws when the caller is wrong, and changes nothing', () => {
  const codes: string[] = [];
  const attempt = (...calls: (() => unknown)[]): void => void calls.forEach((fn) => codes.push(errorCode(fn)));
  const { sim, facilities } = createCity(core, (f, _, m) => ({
    steps: [
      [NOON, () => {
        staff(f, cafe);
        attempt(() => m.request.start(0, cafe, 'walk'), () => m.request.enter(0, 'eat')); // nowhere
        f.request.requestEntry(0, home, 'sleep');
        attempt(() => m.request.start(0, 999, 'walk'), () => m.request.start(0, home, 'walk'), () => m.request.enter(0, 'eat')); // at home
        attempt(() => m.request.start(-1, cafe, 'walk'), () => m.read.walkTime(0, 1.5));
        expect(f.read.placeOf(0)).toBe(home);
        m.request.start(0, cafe, 'walk');
        attempt(() => m.request.start(0, shop, 'walk'), () => m.request.enter(0, 'eat')); // walking
      }],
    ],
    onArrived: () => attempt(() => m.request.start(0, cafe, 'walk'), () => m.request.enter(0, 'eat'), () => m.request.enter(0, 'eat')), // at the door, then inside
  }));
  sim.advanceTo(simTime(NOON + HOME_TO_CAFE));
  expect(codes).toEqual(['state', 'state', 'range', 'state', 'state', 'range', 'range', 'state', 'state', 'state', 'no error', 'state']);
  expect(facilities.read.placeOf(0)).toBe(cafe);
});

describe('100 travellers in the district', () => {
  const PEOPLE = Array.from({ length: 100 }, (_, i) => i);
  const activities = FACILITIES.map(({ type }) => Object.keys(core.sections.facilityTypes.find((t) => t.id === type)!.activities));

  /** Read from the table: finding 100 positions every minute is most of the work of the test. */
  const onJourney = (stores: City['stores']): number[] => {
    const journeys = stores.table('journey');
    return PEOPLE.filter((who) => who < journeys.count && journeys.col('leg' as never).get(who) !== 0);
  };

  /**
   * They start in the homes. Every hour each of them sets off to some other place, unless they are still
   * walking. One in five of those who are refused goes on to the next place, the others wait at the door. What
   * they do depends only on the time and the state of the city, so that a loaded run continues in the same way.
   */
  const wander = (results: EntryResult[] = []) => (f: FacilitiesPorts, _: unknown, m: MobilityPorts) => ({
    steps: [
      [0, () => PEOPLE.forEach((who) => FACILITIES.some((_, place) => f.request.requestEntry(who, place, 'sleep') === 'admitted'))],
      ...Array.from({ length: 24 * 60 }, (_, minute): [number, () => void] => [
        (minute + 1) * MINUTE,
        () => PEOPLE.filter((who) => who % 60 === minute % 60).forEach((who) => errorCode(() => m.request.start(who, (minute * 7 + who * 3) % FACILITIES.length, 'walk'))),
      ]),
    ] as [number, () => void][],
    onClosed: (who: number) => m.request.start(who, home, 'walk'),
    onArrived: (who: number, place: number) => {
      const result = m.request.enter(who, activities[place]![who % activities[place]!.length]!);
      results.push(result);
      if (result !== 'admitted' && who % 5 === 0) m.request.start(who, (place + 1) % FACILITIES.length, 'walk');
    },
  });

  it('are always in exactly one place, for a day', () => {
    const results: EntryResult[] = [];
    // Without the ownership audit, which the other tests keep on: it hashes every table around each of thousands of calls.
    const { sim, facilities, stores } = createCity(core, wander(results), { audit: 'off' });
    for (let minute = 0; minute <= 24 * 60; minute++) {
      sim.advanceTo(simTime(minute * MINUTE));
      const inside = PEOPLE.filter((who) => facilities.read.placeOf(who) !== undefined);
      const travelling = onJourney(stores);
      expect([...inside, ...travelling].sort((a, b) => a - b)).toEqual(PEOPLE);
    }
    expect(results.length).toBeGreaterThan(1000);
    expect([...new Set(results)].sort()).toEqual(['admitted', 'closed', 'full']);
  }, SLOW);

  it('continue after a save and load exactly like an uninterrupted run', async () => {
    const [save, until] = [simTime(clock(0, 4) + 12_345), simTime(clock(0, 8))];
    const whole = createCity(core, wander());
    whole.sim.advanceTo(until);
    const first = createCity(core, wander());
    first.sim.advanceTo(save);
    const legs = PEOPLE.map((who) => first.stores.table('journey').col('leg' as never).get(who));
    expect([...new Set(legs)].sort()).toEqual([0, 1, 2]);
    const rest = await restoreCity(await first.sim.save(), core, wander());
    expect(PEOPLE.map(rest.mobility.read.positionOf)).toEqual(PEOPLE.map(first.mobility.read.positionOf));
    rest.sim.advanceTo(until);
    expect(rest.minutes).toHaveLength(4 * 60);
    expect(rest.minutes).toEqual(whole.minutes.slice(-rest.minutes.length));
  }, SLOW);
});
