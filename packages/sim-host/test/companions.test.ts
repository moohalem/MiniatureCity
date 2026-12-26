/** Journeys of several people (Phase 3 step 4), on the real district. The script plays a grown-up, 0, and two children, 1 and 2. */
import type { FacilitiesPorts } from '@cityscape/facilities';
import { MINUTE, simTime } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import { expect, it } from 'vitest';
import { clock, createCity, editedCore, errorCode, loadCore, placeIn, restoreCity, staff, type City, type CorePack } from './city-support.js';

const core = loadCore();
const [home, office, cafe] = ['south-apartments-1', 'west-office', 'cafe'].map((id) => placeIn(core, id)) as [number, number, number];
const NOON = clock(0, 12);
const SECOND = 1000;
const withCapacity = (capacity: number): CorePack => editedCore(({ bus }) => (bus['capacity'] = capacity));
const settle = (f: FacilitiesPorts, ...people: number[]): void => people.forEach((who) => f.request.requestEntry(who, home, 'sleep'));
const riders = ({ mobility }: City): number[][] => mobility.read.vehicles().map((v) => [...v.riders]);

it('they leave the building together, are always at the same point, and arrive one after the other, the traveller last', () => {
  const arrivals: [number, number, number][] = [];
  const city = createCity(core, (f, _, m) => ({
    steps: [[0, () => settle(f, 0, 1, 2)], [NOON, () => m.request.start(0, office, 'walk', [2, 1])]],
    onArrived: (who, place) => arrivals.push([who, place, (city.sim.now - NOON) / SECOND]),
  }));
  const { sim, mobility, facilities } = city;
  sim.advanceTo(simTime(NOON + 5 * MINUTE));
  expect([0, 1, 2].map((who) => facilities.read.placeOf(who))).toEqual([undefined, undefined, undefined]);
  expect([0, 1, 2].map((who) => mobility.read.leaderOf(who))).toEqual([undefined, 0, 0]);
  expect(mobility.read.positionOf(1)).toBeDefined();
  expect([1, 2].map((who) => mobility.read.positionOf(who))).toEqual([mobility.read.positionOf(0), mobility.read.positionOf(0)]);
  expect([0, 1].map((who) => mobility.read.standsAt(who))).toEqual([undefined, undefined]);
  sim.advanceTo(simTime(NOON + 20 * MINUTE));
  expect(arrivals).toEqual([[2, office, 1141], [1, office, 1141], [0, office, 1141]]);
  // From here on, everybody is on their own.
  expect([0, 1, 2].map((who) => [mobility.read.standsAt(who), mobility.read.leaderOf(who)])).toEqual([0, 1, 2].map(() => [office, undefined]));
});

it('they get into the same bus, or wait together for the next one with enough seats', async () => {
  const play = (denied: number[], arrivals: number[][]) => (f: FacilitiesPorts, _: unknown, m: MobilityPorts) => ({
    steps: [
      [0, () => settle(f, 0, 1, 2, 3, 4)],
      // 3 is at the stop first. With three seats, the family does not fit, and 4, who comes after them, does.
      [NOON, () => m.request.start(3, office, 'ride')],
      [NOON + SECOND, () => m.request.start(0, office, 'ride', [1, 2])],
      [NOON + 2 * SECOND, () => m.request.start(4, office, 'ride')],
    ] as [number, () => void][],
    onDenied: (who: number) => denied.push(who),
    onArrived: (who: number) => arrivals.push([who, (m.read.standsAt(who) === office ? 1 : 0)]),
  });
  const pack = withCapacity(3);
  const [denied, arrivals]: [number[], number[][]] = [[], []];
  const city = createCity(pack, play(denied, arrivals));
  city.sim.advanceTo(simTime(NOON + 11 * MINUTE));
  expect(riders(city)).toContainEqual([3, 4]);
  // Only the traveller hears it, and the others wait with them.
  expect(denied).toEqual([0]);
  const bytes = await city.sim.save();
  city.sim.advanceTo(simTime(NOON + 21 * MINUTE));
  expect(riders(city)).toContainEqual([0, 1, 2]);
  city.sim.advanceTo(simTime(NOON + 40 * MINUTE));
  expect(arrivals.map(([who]) => who)).toEqual([3, 4, 1, 2, 0]);

  const rest = await restoreCity(bytes, pack, play([], []));
  rest.sim.advanceTo(city.sim.now);
  expect(rest.sim.stateHash()).toEqual(city.sim.stateHash());
});

it('a party that walks from the stop stays together', () => {
  const arrivals: number[] = [];
  const { sim } = createCity(withCapacity(2), (f, _, m) => ({
    steps: [[0, () => settle(f, 0, 1, 2)], [NOON, () => m.request.start(0, office, 'ride', [1, 2])]],
    onDenied: (who, to) => m.request.start(who, to, 'walk'),
    onArrived: (who) => arrivals.push(who),
  }));
  sim.advanceTo(simTime(NOON + 45 * MINUTE));
  expect(arrivals).toEqual([1, 2, 0]);
});

it('only somebody in the same place can come along', () => {
  const codes: string[] = [];
  const { sim, facilities } = createCity(core, (f, _, m) => [
    [0, () => (settle(f, 0, 1, 2), f.request.requestEntry(3, office, 'sleep'), f.request.requestEntry(3, placeIn(core, 'north-house'), 'sleep'))],
    [NOON, () => {
      const start = (who: number, companions: number[]): number => codes.push(errorCode(() => m.request.start(who, cafe, 'walk', companions)));
      for (const companions of [[3], [0], [1, 1], [4]]) start(0, companions); // elsewhere, themselves, twice, nowhere
      expect(facilities.read.placeOf(1)).toBe(home);
      start(0, [1]);
      start(1, []); // along with 0
      start(2, [1]);
    }],
  ]);
  sim.advanceTo(simTime(NOON));
  expect(codes).toEqual(['state', 'state', 'state', 'state', 'no error', 'state', 'state']);
});

it('they go in together or not at all', () => {
  const answers: string[] = [];
  const pack = editedCore(({ facilityTypes }) => ((facilityTypes.find((t) => t['id'] === 'cafe')!['capacity'] as Record<string, number>)['visitor'] = 3));
  const city = createCity(pack, (f, _, m) => {
    const enter = (companions: number[]): string => {
      const before = f.read.occupancy(cafe, 'visitor');
      try {
        return `${m.request.enter(0, 'eat', companions)} ${f.read.occupancy(cafe, 'visitor') - before}`;
      } catch (e) {
        return (e as { code: string }).code;
      }
    };
    return {
      steps: [
        [0, () => settle(f, 0, 1, 2, 3)],
        [NOON, () => (staff(f, cafe), m.request.start(0, cafe, 'walk', [1, 2]))],
        [NOON + 30 * MINUTE, () => {
          // Nobody can be in the group who is elsewhere, or twice.
          answers.push(enter([1, 3]), enter([1, 1]));
          // Two of three places are free.
          f.request.leave(3);
          f.request.requestEntry(3, cafe, 'eat');
          answers.push(enter([1, 2]), enter([1]));
          expect([0, 1, 2].map((who) => [f.read.placeOf(who), m.read.standsAt(who)])).toEqual([[cafe, undefined], [cafe, undefined], [undefined, cafe]]);
        }],
      ],
    };
  });
  city.sim.advanceTo(simTime(NOON + 31 * MINUTE));
  expect(answers).toEqual(['state', 'state', 'full 0', 'admitted 2']);
});
