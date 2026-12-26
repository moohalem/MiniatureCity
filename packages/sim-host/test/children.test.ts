/** Small children in a town (Phase 3 step 4, criteria 2 and 3): with a parent to school and home, and never alone. */
import type { EconomyPorts } from '@cityscape/economy';
import type { MobilityPorts } from '@cityscape/mobility';
import { MINUTE, simTime, unwrap } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { restoreSimulation, type Simulation } from '../src/index.js';
import { clock, kindOfDay, loadCore } from './city-support.js';
import { cells, citizensOf, facilitiesOf, load, SLOW, start } from './town-support.js';

const { facilityTypes, dayTemplates } = loadCore().sections;

/** The families with small children. `school` is that of all their children, and `shifts` belong to the parents. */
function familiesOf(sim: Simulation) {
  const { count, describe: person } = citizensOf(sim);
  const { positionOf } = sim.readPorts<EconomyPorts['read']>('economy');
  const households = new Map<number, number[]>();
  for (let c = 0; c < count(); c++) households.set(person(c).household, [...(households.get(person(c).household) ?? []), c]);
  return [...households.values()].flatMap((members) => {
    const some = (...stages: string[]): number[] => members.filter((c) => stages.includes(person(c).stage));
    const [children, parents] = [some('child'), some('adult')];
    if (children.length === 0) return [];
    const shifts = parents.map((c) => {
      const { facility, shift } = positionOf(c)!;
      return dayTemplates.work[facilityTypes[sim.world!.facilityType(facility)]!.id]![shift]!;
    });
    return [{ children, parents, shifts, pupils: some('child', 'student'), home: person(members[0]!).home, school: person(children[0]!).duty! }];
  });
}

/** Runs on, and looks every five minutes: at home, a child has a parent. The invariant of `citizens` looks at all other places. */
function runTo(sim: Simulation, time: number, families: ReturnType<typeof familiesOf>): void {
  const { placeOf } = facilitiesOf(sim);
  while (sim.now < time) {
    sim.advanceTo(simTime(Math.min(time, sim.now + 5 * MINUTE)));
    const alone = families.filter(({ children, parents, home }) => children.some((c) => placeOf(c) === home) && !parents.some((p) => placeOf(p) === home));
    if (alone.length > 0) throw new Error(`children of ${alone[0]!.parents} are alone at home at minute ${sim.now / MINUTE}`);
  }
}

describe.each([['grid-city', 1], ['old-town', 1], ['garden-suburb', 1], ['old-town', 2]] as const)('a %s, seed %i', (character, seed) => {
  it('has children who are at school in time, and never on the way or at home alone, for a week', () => {
    const sim = start(undefined, undefined, character, seed);
    const families = familiesOf(sim);
    const { placeOf } = facilitiesOf(sim);
    expect(families).toHaveLength(150);
    for (const { pupils, school, shifts: [a, b] } of families) {
      // Brothers and sisters go to the same school.
      expect(pupils.map((c) => citizensOf(sim).describe(c).duty)).toEqual(pupils.map(() => school));
      expect([a!.days, b!.days]).not.toEqual(['weekend', 'weekend']);
      expect([a!, b!].every(({ days, hours }) => days === 'weekday' && hours[0] < dayTemplates.study[0])).toBe(false);
    }
    // On a school day, whose work starts latest takes them, and whose work ends earliest fetches them.
    runTo(sim, clock(0, 3, 1), families);
    const byPlan = (column: 'take' | 'fetch'): number[] => families.flatMap(({ parents }) => parents.filter((c) => cells(sim, 'citizen', column).get(c) > 0));
    const chosen = (rank: (shift: (typeof families)[number]['shifts'][number] | undefined) => string): number[] =>
      families.map(({ parents, shifts }) => {
        const [a, b] = shifts.map((shift) => rank(shift.days === 'weekday' ? shift : undefined));
        return parents[b! < a! ? 1 : 0]!;
      });
    // Of two shifts that end together, the one that started first.
    expect(byPlan('fetch')).toEqual(chosen((shift) => shift?.hours.toReversed().join() ?? ''));
    expect(byPlan('take').length).toBe(150);
    const inSchool = (): number => families.flatMap(({ children, school }) => children.filter((c) => placeOf(c) === school)).length;
    for (let day = 0; day < 7; day++) {
      const [starts, forenoon, evening] = [clock(day, 8, 15), clock(day, 11), clock(day, 16)];
      runTo(sim, starts, families);
      const schoolDay = kindOfDay(day) === 'weekday';
      if (schoolDay) expect(inSchool()).toBeGreaterThanOrEqual(0.99 * 150);
      runTo(sim, forenoon, families);
      expect(inSchool()).toBe(schoolDay ? 150 : 0);
      runTo(sim, evening, families);
      expect(inSchool()).toBe(0);
    }
  }, SLOW);
});

const close = (sim: Simulation, facility: number): void => {
  sim.submit({ k: 'setFacilityOpen', facility, open: false });
};

it('if the school is closed in the morning, they go home together, and the parent stays there', () => {
  const sim = start();
  const families = familiesOf(sim);
  const { placeOf } = facilitiesOf(sim);
  runTo(sim, clock(0, 7, 30), families);
  const school = families[0]!.school;
  close(sim, school);
  runTo(sim, clock(0, 9, 30), families);
  const mine = families.filter((f) => f.school === school);
  const atHome = (): boolean[] => mine.map(({ children, parents, home }) => children.every((c) => placeOf(c) === home) && parents.some((p) => placeOf(p) === home));
  expect(mine.length).toBeGreaterThan(5);
  expect(atHome()).toEqual(mine.map(() => true));
  runTo(sim, clock(0, 14), families);
  expect(atHome()).toEqual(mine.map(() => true));
  // The next day is as always.
  runTo(sim, clock(1, 11), families);
  expect(mine.flatMap(({ children }) => children).filter((c) => placeOf(c) !== school)).toEqual([]);
}, SLOW);

it('if the school closes at noon, the children stay there until a parent comes', () => {
  const sim = start();
  const families = familiesOf(sim);
  const { placeOf, isOpen } = facilitiesOf(sim);
  runTo(sim, clock(0, 12), families);
  const school = families[0]!.school;
  const children = families.filter((f) => f.school === school).flatMap((f) => f.children);
  close(sim, school);
  runTo(sim, clock(0, 14, 30), families);
  expect(isOpen(school)).toBe(false);
  expect(children.filter((c) => placeOf(c) !== school)).toEqual([]);
  // Everybody else has left.
  expect(Array.from({ length: 1000 }, (_, c) => c).filter((c) => placeOf(c) === school)).toEqual(children);
  runTo(sim, clock(0, 16), families);
  expect(children.filter((c) => placeOf(c) === school)).toEqual([]);
}, SLOW);

it('goes on after a save on the way to school', async () => {
  const sim = start();
  sim.advanceTo(simTime(clock(0, 7, 53)));
  const { leaderOf } = sim.readPorts<MobilityPorts['read']>('mobility');
  expect(familiesOf(sim).filter(({ children }) => leaderOf(children[0]!) !== undefined).length).toBeGreaterThan(20);
  const { config, modules, simulation } = load();
  const rest = unwrap(await restoreSimulation(await sim.save(), config, modules(), simulation));
  for (const s of [sim, rest]) s.advanceTo(simTime(clock(0, 16)));
  expect(rest.stateHash()).toEqual(sim.stateHash());
}, SLOW);
