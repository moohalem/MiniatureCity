/** The `citizens` domain in the real host: who lives, works and learns where (Phase 1 PR 6). */
import { LIFE_STAGES, type LifeStage } from '@cityscape/citizens';
import { simTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { accountsOf, clock, createDistrict, editedCore, loadCore, restoreDistrict, type City, type CorePack } from './city-support.js';

/** Generous: coverage instrumentation makes the week several times slower. */
const SLOW = 60_000;
const core = loadCore();

interface Person {
  readonly household: number;
  readonly stage: LifeStage;
  /** Facility names. `at` is where the person is now. */
  readonly home: string | undefined;
  readonly school: string | undefined;
  readonly job: string | undefined;
  readonly at: string | undefined;
}

/** Everybody, in order. */
function people({ stores, economy }: City, pack: CorePack = core): Person[] {
  const [citizens, households, occupants] = [stores.table('citizen'), stores.table('household'), stores.table('occupant')];
  const name = (facility: number): string | undefined => pack.sections.district.facilities[facility]?.id;
  return Array.from({ length: citizens.count }, (_, c) => {
    const household = citizens.col('household' as never).get(c);
    return {
      household,
      stage: LIFE_STAGES[citizens.col('stage' as never).get(c)]!,
      home: name(households.col('home' as never).get(household)),
      school: name(citizens.col('school' as never).get(c) - 1),
      job: name(economy.read.positionOf(c)?.facility ?? -1),
      at: name(occupants.col('place' as never).get(c) - 1),
    };
  });
}

describe('the people of the district', () => {
  const city = createDistrict(core);
  const all = people(city);
  const count = (stage: LifeStage): number => all.filter((p) => p.stage === stage).length;

  it('are 100 people in 40 households', () => {
    expect([city.stores.table('household').count, all.length]).toEqual([40, 100]);
    expect([count('adult'), count('student'), count('child'), count('retiree')]).toEqual([60, 15, 15, 10]);
  });

  it('are all at home, and every home has people but not too many', () => {
    expect(all.filter((p) => p.home === undefined || p.at !== p.home)).toEqual([]);
    const { facilities, facilityTypes } = { ...core.sections, ...core.sections.district };
    facilities.forEach(({ id, type }, f) => {
      const room = facilityTypes.find((t) => t.id === type)!.capacity.resident;
      const inside = city.facilities.read.occupancy(f, 'resident');
      expect(inside).toBe(all.filter((p) => p.home === id).length);
      expect(inside).toBeLessThanOrEqual(room);
      if (room > 0) expect(inside).toBeGreaterThanOrEqual(5);
    });
  });

  it('have a school seat if they are students or children, and a job if they are adults', () => {
    for (const p of all) {
      expect(p.school !== undefined).toBe(['student', 'child'].includes(p.stage));
      expect(p.job !== undefined).toBe(p.stage === 'adult');
    }
  });

  it('own the savings of their household', () => {
    const savings = core.sections.households.flatMap((k) => Array<number>(k.count).fill(k.savings));
    expect(savings.map((_, h) => city.economy.read.balance(h))).toEqual(savings);
  });

  it('are the same in every run', () => {
    expect(createDistrict(core).sim.stateHash().global).toBe(city.sim.stateHash().global);
  });
});

/** A small district: these facilities, in this order, and one household per list of members. */
function small(facilities: [id: string, type: string, node: string][], households: LifeStage[][], students = 40): CorePack {
  return editedCore((sections) => {
    sections.district.facilities = facilities.map(([id, type, node]) => ({ id, type, footprint: [[0, 0], [10, 0], [10, 10]], entrances: [node] }));
    sections.households = households.map((members, i) => ({ id: `kind-${i}`, count: 1, members, savings: 0, rent: 0 }));
    for (const t of sections.facilityTypes) if (t['id'] === 'school') (t['capacity'] as Record<string, number>)['student'] = students;
  });
}
const some = (n: number, stage: LifeStage): LifeStage[] => Array<LifeStage>(n).fill(stage);

describe('choosing', () => {
  it('a home: they take turns, and a home without enough room is skipped', () => {
    const houses: [string, string, string][] = [['a', 'house', 'main-1'], ['b', 'house', 'main-2'], ['c', 'house', 'main-3']];
    // Each house has 5 places. The couple finds 1 place in a, 1 in b and 2 in c.
    const pack = small(houses, [4, 4, 3, 2, 1].map((n) => some(n, 'retiree')));
    const homes = people(createDistrict(pack), pack);
    expect([0, 1, 2, 3, 4].map((h) => homes.find((p) => p.household === h)!.home)).toEqual(['a', 'b', 'c', 'c', 'a']);
  });

  it('a school: the nearest with a free seat, and the first of two that are equally near', () => {
    const pack = small([['far', 'school', 'main-9'], ['right', 'school', 'main-6'], ['left', 'school', 'main-4'], ['home', 'house', 'main-5']], [some(1, 'student'), some(1, 'student'), some(1, 'student')], 1);
    expect(people(createDistrict(pack), pack).map((p) => p.school)).toEqual(['right', 'left', 'far']);
  });

  it('one school for brothers and sisters: the nearest with room for all of them', () => {
    const pack = small([['far', 'school', 'main-9'], ['near', 'school', 'main-6'], ['work', 'office', 'main-3'], ['home', 'house', 'main-5']], [some(1, 'student'), ['adult', 'student', 'student']], 2);
    expect(people(createDistrict(pack), pack).map((p) => p.school)).toEqual(['near', undefined, 'far', 'far']);
  });

  it('a job: the nearest with a vacancy', () => {
    const pack = small([['far', 'grocery', 'main-8'], ['near', 'general-store', 'main-4'], ['home', 'house', 'main-5']], [some(4, 'adult')]);
    // The general store has 3 jobs.
    expect(people(createDistrict(pack), pack).map((p) => p.job)).toEqual(['near', 'near', 'near', 'far']);
  });
});

describe('a run does not start', () => {
  const home: [string, string, string] = ['home', 'house', 'main-1'];
  it.each([
    ['without a home for everybody', small([home], [some(3, 'retiree'), some(3, 'retiree')]), "household 1 ('kind-1') does not fit in the district: no home has enough room"],
    ['without a seat for every student', small([home, ['school', 'school', 'main-2']], [some(2, 'student')], 1), "household 0 ('kind-0') does not fit in the district: no school has enough free seats"],
    ['without a job for every adult', small([home, ['shop', 'general-store', 'main-2']], [some(4, 'adult')]), "household 0 ('kind-0') does not fit in the district: no business has a vacancy"],
  ])('%s', (_, pack, message) => {
    expect(() => createDistrict(pack)).toThrow(message);
  });
});

describe('a week', () => {
  // Without the ownership audit, which is too slow for days of 100 people in CI. Shorter tests keep it on.
  const start = (): City => createDistrict(core, { audit: 'off' });
  const PAYDAY = clock(4, 12);

  it('pays each household once for every adult in it', () => {
    const city = start();
    city.sim.advanceTo(simTime(clock(7, 0)));
    const wages = city.postings().filter((p) => p.reason === 'wage');
    expect(wages.map((p) => p.time)).toEqual(Array<number>(60).fill(PAYDAY));
    const firstHousehold = accountsOf(core).household(0);
    const earners = wages.map((p) => p.to - firstHousehold).sort((a, b) => a - b);
    expect(earners).toEqual(people(city).filter((p) => p.stage === 'adult').map((p) => p.household));
  }, SLOW);

  it.each([['before', -1234], ['after', 1]])('continues after a save just %s payday exactly like an uninterrupted run', async (_, offset) => {
    const until = simTime(PAYDAY + 30 * 60_000);
    const whole = start();
    whole.sim.advanceTo(until);
    const first = start();
    first.sim.advanceTo(simTime(PAYDAY + offset));
    const rest = await restoreDistrict(await first.sim.save(), core);
    expect(people(rest)).toEqual(people(first));
    rest.sim.advanceTo(until);
    expect(rest.minutes.length).toBeGreaterThan(25);
    expect(rest.minutes).toEqual(whole.minutes.slice(-rest.minutes.length));
  }, SLOW);
});
