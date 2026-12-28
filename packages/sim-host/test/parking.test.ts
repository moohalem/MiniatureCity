/** Car parks in the real host, in a generated town (PHASE_7_PLAN.md §5.2, criterion 5 of §9). The script plays the drivers. */
import { MINUTE, simTime } from '@cityscape/kernel';
import type { MobilityPorts } from '@cityscape/mobility';
import type { WorldView } from '@cityscape/world';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { upTo } from './cars-support.js';
import { clock, createTown, loadCore, restoreTown, type City } from './city-support.js';

const SLOW = 120_000;
const SECOND = 1000;
/** Everybody can be at home at any time. */
const START = clock(0, 3);
const { facilityTypes, traffic } = loadCore().sections;
const { world } = createTown(() => []).sim as { world: WorldView };
const all = upTo(world.facilityCount);
const typed = (id: string): number[] => all.filter((f) => facilityTypes[world.facilityType(f)]!.id === id);
const [PARKS, APARTMENTS, HOUSES] = [typed('car-park'), typed('apartments'), typed('house')];
const gate = (f: number): number => world.entrance(f, 0);

/** On foot, by a plain search, in metres. */
const metresFrom = (from: number): number[] => {
  const metres = Array.from({ length: world.nodeCount }, () => Infinity);
  metres[from] = 0;
  const changed = [from];
  for (const node of changed) {
    world.forEachNeighbour(node, (other, length) => {
      if (metres[node]! + length >= metres[other]!) return;
      metres[other] = metres[node]! + length;
      changed.push(other);
    });
  }
  return metres;
};
/** The car parks of a building, from the nearest on. */
const parksOf = (f: number): number[] => {
  const metres = metresFrom(gate(f));
  return PARKS.filter((p) => metres[gate(p)]! <= traffic.walk).sort((a, b) => metres[gate(a)]! - metres[gate(b)]! || a - b);
};
const home = APARTMENTS.find((f) => parksOf(f).length > 1)!;
const near = parksOf(home);
/** Far away, with a car park too. */
const far = APARTMENTS.filter((f) => parksOf(f).length > 0).reduce((best, f) => (metresFrom(gate(home))[gate(f)]! > metresFrom(gate(home))[gate(best)]! ? f : best));

type Facilities = Parameters<Parameters<typeof createTown>[0]>[0];
const cell = ({ stores }: City, table: string, column: string, row: number): number => stores.table(table).col(column as never).get(row);
const legOf = (city: City, who: number): number => cell(city, 'journey', 'leg', who);
const [WALK, TO_CAR, DRIVE] = [1, 6, 7];

describe('a car', () => {
  it('stands in the nearest car park with a free space, and at the building if there is none', () => {
    const rooms = near.map((p) => world.spaces(p));
    const COUNT = rooms.reduce((a, b) => a + b) + 3;
    const { sim, mobility } = createTown((_f, _, m) => [[0, () => upTo(COUNT).forEach((who) => m.request.giveCar(who, home))]]);
    sim.advanceTo(simTime(MINUTE));
    const expected = [...near.flatMap((park, i) => upTo(rooms[i]!).map((space) => ({ facility: park, space }))), ...upTo(3).map(() => ({ facility: home }))];
    expect(upTo(COUNT).map(mobility.read.carStands)).toEqual(expected);
    expect(new Set(upTo(COUNT).map(mobility.read.carOf))).toEqual(new Set([home]));
  });

  it('of a family house stands there', () => {
    const { sim, mobility } = createTown((_f, _, m) => [[0, () => HOUSES.forEach((h, who) => m.request.giveCar(who, h))]]);
    sim.advanceTo(simTime(MINUTE));
    expect(HOUSES.map((_, who) => mobility.read.carStands(who))).toEqual(HOUSES.map((h) => ({ facility: h })));
  });
});

it('people walk to the car, drive to the space that they kept when they left, and walk on, also after a save in each part', async () => {
  const arrivals: number[][] = [];
  let due = 0;
  const play = (f: Facilities, _: unknown, m: MobilityPorts) => ({
    steps: [
      [0, () => {
        for (const who of [0, 1]) {
          f.request.requestEntry(who, home, 'sleep');
          m.request.giveCar(who, home);
        }
      }],
      [START, () => {
        due = m.read.options(0, far).drive!;
        // Whoever leaves first gets the first space, also if the other one is there sooner.
        for (const who of [0, 1]) m.request.start(who, far, 'drive');
      }],
    ] as [number, () => void][],
    onArrived: (who: number, place: number): void => void arrivals.push([who, place]),
  });
  const city = createTown(play);
  const { sim, mobility } = city;
  const [goal] = parksOf(far) as [number];
  const kept = (who: number): number[] => ['nextPark', 'nextSpace', 'park', 'space'].map((column) => cell(city, 'car', column, who));
  sim.advanceTo(simTime(START));
  expect([legOf(city, 0), mobility.read.carOf(0), mobility.read.carStands(0), kept(0), kept(1)]).toEqual([TO_CAR, home, { facility: near[0], space: 0 }, [goal + 1, 0, near[0]! + 1, 0], [goal + 1, 1, near[0]! + 1, 1]]);

  const legs = new Map<number, { bytes: Uint8Array; time: number }>();
  let onWay = START;
  while (mobility.read.standsAt(0) === undefined && onWay < START + 60 * MINUTE) {
    sim.advanceTo(simTime((onWay += SECOND)));
    const leg = legOf(city, 0);
    if (!legs.has(leg)) legs.set(leg, { bytes: await sim.save(), time: onWay });
    // Its space at home is free as soon as it drives off, and it is at its goal only at the end.
    if (leg === DRIVE) expect([mobility.read.carOf(0), mobility.read.carStands(0), kept(0)]).toEqual(['road', undefined, [0, 0, goal + 1, 0]]);
    if (leg === WALK) expect([mobility.read.carOf(0), mobility.read.carStands(0)]).toEqual([far, { facility: goal, space: 0 }]);
  }
  expect([...legs.keys()].slice(0, 3)).toEqual([TO_CAR, DRIVE, WALK]);
  // With the lights, it is not the average on which people count.
  expect(Math.abs(onWay - START - due)).toBeLessThan(5 * MINUTE);
  const end = START + 70 * MINUTE;
  sim.advanceTo(simTime(end));
  expect(arrivals.map(([who]) => who).sort()).toEqual([0, 1]);
  expect([0, 1].map(mobility.read.carStands)).toEqual([{ facility: goal, space: 0 }, { facility: goal, space: 1 }]);
  for (const leg of [TO_CAR, DRIVE, WALK]) {
    const { bytes, time } = legs.get(leg)!;
    const rest = await restoreTown(bytes, play);
    expect(rest.sim.now).toBe(time);
    rest.sim.advanceTo(simTime(end));
    expect(rest.sim.stateHash()).toEqual(sim.stateHash());
  }
}, SLOW);

it('any drives leave no car without a place, and never two in one space', async () => {
  const PEOPLE = 120;
  /** By then, everybody has come from their first walk. */
  const FIRST = 40 * MINUTE;
  // So few places that their car parks are full at times.
  const PLACES = [home, far, ...APARTMENTS.filter((f) => f !== home && parksOf(f)[0] === near[0]).slice(0, 2), HOUSES[0]!];
  const parks = new Map(PLACES.map((f) => [f, parksOf(f)]));
  const trips = fc.array(fc.record({ gap: fc.nat({ max: 20 }), who: fc.nat({ max: PEOPLE - 1 }), to: fc.constantFrom(...PLACES) }), { minLength: 60, maxLength: 120 });
  await fc.assert(
    fc.asyncProperty(trips, async (some) => {
      let time = FIRST;
      const steps = some.map(({ gap, who, to }): [number, (m: MobilityPorts) => void] => [
        (time += gap * SECOND),
        (m) => {
          if (![undefined, to].includes(m.read.standsAt(who)) && m.read.options(who, to).drive !== undefined) m.request.start(who, to, 'drive');
        },
      ]);
      const city = createTown((f, _, m) => [
        // They walk once, because whoever never went anywhere stands nowhere.
        [0, () => upTo(PEOPLE).forEach((who) => (m.request.giveCar(who, PLACES[who % PLACES.length]!), f.request.requestEntry(who, PLACES[who % PLACES.length]!, 'relax')))],
        [MINUTE, () => upTo(PEOPLE).forEach((who) => void (f.read.placeOf(who) !== undefined && m.request.start(who, PLACES[(who + 1) % PLACES.length]!, 'walk')))],
        ...steps.map(([at, act]): [number, () => void] => [at, () => act(m)]),
      ]);
      const { carOf, carStands } = city.mobility.read;
      // The host checks the rules of `mobility` each minute too.
      for (let t = FIRST; t <= time + 40 * MINUTE; t += 2 * MINUTE + 10 * SECOND) {
        city.sim.advanceTo(simTime(t));
        const stands = upTo(PEOPLE).map(carStands);
        const inSpaces = stands.flatMap((s) => (s?.space === undefined ? [] : [s]));
        expect(inSpaces.filter(({ facility, space }) => space! >= world.spaces(facility))).toEqual([]);
        expect(new Set(inSpaces.map(({ facility, space }) => `${facility},${space}`)).size).toBe(inSpaces.length);
        // On the road, at the building, or in one of its car parks.
        const wrong = upTo(PEOPLE).filter((who) => {
          const [place, stand] = [carOf(who), stands[who]];
          if (place === 'road') return stand !== undefined;
          return stand?.space === undefined ? stand?.facility !== place : !parks.get(place!)!.includes(stand.facility);
        });
        expect(wrong).toEqual([]);
      }
    }),
    { numRuns: Math.max(5, Math.floor(Number(process.env['FC_NUM_RUNS'] ?? '1000') / 1000)), endOnFailure: true },
  );
}, SLOW);
