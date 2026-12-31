/** Shared plans (Phase 3 step 5, criterion 7): families go together and go in as a whole or not at all, and friends meet there. */
import type { CitizensPorts } from '@cityscape/citizens';
import type { MobilityPorts } from '@cityscape/mobility';
import { DAY, HOUR, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { restoreSimulation, type Simulation } from '../src/index.js';
import { clock, createDistrict, editedCore, placeIn, restoreDistrict, type City } from './city-support.js';
import { activityOf } from './people-support.js';
import { cells, citizensOf, facilitiesOf, load, SLOW, start } from './town-support.js';

describe.each([['grid-city', 1], ['old-town', 1], ['garden-suburb', 1], ['old-town', 2]] as const)('a holiday in a %s, seed %i', (character, seed) => {
  it('brings everybody to their outing, and families together', () => {
    const sim = start(undefined, undefined, character, seed);
    const { count, describe: person } = citizensOf(sim);
    const { placeOf, waitsAt } = facilitiesOf(sim);
    const { positionOf, leaderOf } = sim.readPorts<MobilityPorts['read']>('mobility');
    const all = Array.from({ length: count() }, (_, c) => c);

    // Friends are mutual, and never small children or family.
    for (const c of all) {
      const { friends, family, stage } = person(c);
      expect(friends.length).toBeLessThanOrEqual(stage === 'child' ? 0 : 4);
      expect(friends.filter((f) => !person(f).friends.includes(c) || family.includes(f) || f === c)).toEqual([]);
    }

    sim.advanceTo(simTime(clock(3, 3, 1)));
    const plans = all.flatMap((c) => {
      const { outing, family, stage } = person(c);
      return outing === undefined ? [] : [{ c, stage, ...outing, relatives: outing.with.filter((m) => family.includes(m)) }];
    });
    const planOf = new Map(plans.map((p) => [p.c, p]));
    for (const { c, stage, with: others, relatives, start: from, end, place } of plans) {
      for (const m of others) expect(planOf.get(m)).toMatchObject({ start: from, end, place, with: expect.arrayContaining([c]) as unknown });
      if (stage === 'child') expect(relatives.some((m) => person(m).stage === 'adult')).toBe(true);
    }
    const share = (some: (p: (typeof plans)[number]) => boolean): number => plans.filter(some).length / plans.length;
    expect(plans.length).toBeGreaterThan(500);
    expect(share((p) => p.relatives.length > 0)).toBeGreaterThan(0.3);
    expect(share((p) => p.with.length > p.relatives.length)).toBeGreaterThan(0.3);

    const [there, sentHome] = [new Set<number>(), new Set<number>()];
    for (let minute = 9 * 60; minute < 20 * 60; minute++) {
      const now = clock(3, 0, minute);
      sim.advanceTo(simTime(now));
      for (const { c, start: from, end, place, relatives } of plans) {
        if (now >= end || now < from - HOUR || there.has(c)) continue;
        const { activity, outing } = person(c);
        /** Not when they had lunch at the same place before. */
        const isOut = outing !== undefined && cells(sim, 'citizen', 'since').get(c) >= cells(sim, 'citizen', 'out').get(c);
        const isThere = isOut && placeOf(c) === place && activity === planOf.get(c)!.activity;
        // All of a family are there, or nobody.
        if (isThere) for (const m of [c, ...relatives]) {
          expect(placeOf(m)).toBe(place);
          there.add(m);
        }
        // The plan of the whole family is dropped.
        if (outing === undefined && relatives.length > 0 && !sentHome.has(c)) {
          for (const m of [c, ...relatives]) {
            expect(person(m).outing).toBeUndefined();
            sentHome.add(m);
          }
        }
        // On the way, they are at the same point.
        if (isOut && activity === 'walk' && relatives.length > 0) {
          for (const m of relatives) expect(positionOf(m)).toEqual(positionOf(c));
          expect(new Set([c, ...relatives].map((m) => leaderOf(m) ?? m)).size).toBe(1);
        }
      }
    }
    // The others came too late, or wait in front of a full place.
    const others = plans.filter(({ c }) => !there.has(c) && !sentHome.has(c));
    expect(others.length).toBeLessThan(plans.length / 50);
    expect(plans.filter(({ c }) => waitsAt(c) !== undefined && planOf.get(c)!.relatives.length > 0)).toEqual([]);
  }, SLOW);
});

/** One family with a small child, and two people who work in a shop and in a café. The family goes to the café on Saturday. */
const family = (edit: (sections: Parameters<Parameters<typeof editedCore>[0]>[0]) => void = () => undefined) =>
  editedCore((sections) => {
    const places = [['home', 'apartments', 'main-5'], ['office', 'office', 'south-5'], ['school', 'school', 'main-4'], ['shop', 'grocery', 'main-3'], ['cafe', 'cafe', 'main-7']];
    sections.district.facilities = places.map(([id, type, node]) => ({ id, type, footprint: [[0, 0], [10, 0], [10, 10]], entrances: [node] }));
    // The parents choose first, and get the nearest jobs: in the office and in the school.
    sections.households = [{ id: 'staff', count: 2, members: ['adult'], savings: 100_000, rent: 0 }, { id: 'family', count: 1, members: ['adult', 'adult', 'child', 'student'], savings: 100_000, rent: 0 }];
    for (const type of ['cafe', 'grocery']) sections.dayTemplates.work[type] = [{ days: 'weekend', hours: ['08:15', '21:00'] }];
    Object.assign(sections.leisure, { chance: { weekday: 0, weekend: 100 }, family: 100, activities: ['eat'] });
    capacityOf(sections, 'cafe')['visitor'] = 4;
    edit(sections);
  });
function capacityOf(sections: Parameters<Parameters<typeof editedCore>[0]>[0], type: string): Record<string, number> {
  return sections.facilityTypes.find((t) => t['id'] === type)!['capacity'] as Record<string, number>;
}
const PARTY = [0, 1, 2, 3];
const personOf = (city: City) => city.sim.readPorts<CitizensPorts['read']>('citizens').describe;
/** The family on the way to the café, on a Saturday. */
function onTheWay(pack: ReturnType<typeof editedCore>): { city: City; cafe: number; start: number; end: number } {
  const city = createDistrict(pack, { audit: 'off' }, 5);
  city.sim.advanceTo(simTime(3 * HOUR + 1));
  const { start: from, end, place, with: others } = personOf(city)(0).outing!;
  expect(others).toEqual([1, 2, 3]);
  while (activityOf(city, 0) !== 'walk' || personOf(city)(0).goal !== 'eat' || city.sim.now < from - HOUR) city.sim.advanceTo(simTime(city.sim.now + MINUTE));
  expect(PARTY.map((c) => city.mobility.read.leaderOf(c))).toEqual([undefined, 0, 0, 0]);
  expect(city.facilities.read.isOpen(place)).toBe(true);
  return { city, cafe: place, start: from, end };
}
const placesOf = (city: City): (number | undefined)[] => PARTY.map((c) => city.facilities.read.placeOf(c));

/** What the café got in the minute after `time`. */
const paidAt = (city: City, cafe: number, time: number): number[] =>
  city.postings().filter((p) => p.reason === 'purchase' && p.to === cafe + 1 && p.time >= time && p.time <= time + MINUTE).map(({ amount }) => amount);

describe('a family of four in front of a café', () => {
  it('goes in if there is room for exactly four, stays until the end, goes home together, and pays for four; also after a save inside', async () => {
    const pack = family();
    const { city, cafe, start: from, end } = onTheWay(pack);
    expect(cafe).toBe(placeIn(pack, 'cafe'));
    city.sim.advanceTo(simTime(from + MINUTE));
    expect(placesOf(city)).toEqual(PARTY.map(() => cafe));
    expect(paidAt(city, cafe, from)).toEqual(PARTY.map(() => pack.sections.economy.prices['eat']));
    const bytes = await city.sim.save();
    city.sim.advanceTo(simTime(end - 1));
    expect(placesOf(city)).toEqual(PARTY.map(() => cafe));
    city.sim.advanceTo(simTime(end + 1));
    expect(PARTY.map((c) => city.mobility.read.leaderOf(c))).toEqual([undefined, 0, 0, 0]);
    const rest = await restoreDistrict(bytes, pack, { audit: 'off' }, 5);
    for (const { sim } of [city, rest]) sim.advanceTo(simTime(DAY));
    expect(rest.sim.stateHash()).toEqual(city.sim.stateHash());
  }, SLOW);

  it.each([
    ['there is room for three', family((sections) => (capacityOf(sections, 'cafe')['visitor'] = 3)), false],
    ['it is closed', family(), true],
    // Enough for four in the morning. Then they buy groceries.
    ['they have money for three', family((sections) => {
      sections.households[1]!['savings'] = 5600;
      sections.economy.reserve = 0;
      sections.economy.prices['shop'] = 100;
      sections.portions.start = sections.portions.low;
    }), false],
  ])('goes home together if %s', (_, pack, close) => {
    const { city, cafe, start: from } = onTheWay(pack);
    if (close) city.sim.submit({ k: 'setFacilityOpen', facility: cafe, open: false });
    city.sim.advanceTo(simTime(from + MINUTE));
    expect(city.facilities.read.occupancy(cafe, 'visitor')).toBe(0);
    expect(city.facilities.read.waiting(cafe)).toBe(0);
    expect(paidAt(city, cafe, from)).toEqual([]);
    expect(PARTY.map((c) => city.mobility.read.leaderOf(c))).toEqual([undefined, 0, 0, 0]);
    expect(PARTY.map((c) => personOf(city)(c).outing)).toEqual(PARTY.map(() => undefined));
    while (placesOf(city).includes(undefined)) city.sim.advanceTo(simTime(city.sim.now + MINUTE));
    expect(new Set(placesOf(city))).toEqual(new Set([personOf(city)(0).home]));
  }, SLOW);

  it('is sent away together when it closes', () => {
    const { city, cafe, start: from } = onTheWay(family());
    city.sim.advanceTo(simTime(from + 10 * MINUTE));
    city.sim.submit({ k: 'setFacilityOpen', facility: cafe, open: false });
    city.sim.advanceTo(simTime(city.sim.now + 1));
    expect(PARTY.map((c) => city.mobility.read.leaderOf(c))).toEqual([undefined, 0, 0, 0]);
  }, SLOW);
});

describe('nobody is asked who cannot pay', () => {
  const planOf = (pack: ReturnType<typeof editedCore>, c: number): readonly number[] | undefined => {
    const city = createDistrict(pack, { audit: 'off' }, 5);
    city.sim.advanceTo(simTime(3 * HOUR + 1));
    return personOf(city)(c).outing?.with;
  };
  it.each([[4, [1, 2, 3]], [3, []]])('a family with money for %i', (people, others) => {
    const pack = family((sections) => (sections.households[1]!['savings'] = 4 * sections.economy.reserve + people * sections.economy.prices['eat']!));
    expect(planOf(pack, 0)).toEqual(others);
  });
  it.each([[1, [2]], [0, []]])('a friend with money for %i', (people, others) => {
    // 0 and 2 work in the office, and 1 in the café.
    const pack = family((sections) => {
      sections.district.facilities = sections.district.facilities.filter(({ id }) => ['home', 'cafe', 'office'].includes(id as string));
      const rich = { count: 2, members: ['adult'], savings: 100_000, rent: 0 };
      sections.households = [{ id: 'rich', ...rich }, { id: 'other', ...rich, count: 1, savings: sections.economy.reserve + people * sections.economy.prices['eat']! }];
      sections.leisure['friend'] = 100;
    });
    expect(planOf(pack, 0)).toEqual(others);
  });
});

it('a parent is back before the other one leaves for work, also if both ways are long', () => {
  // The home is in the middle, and the park and the shop are more than 2 km away. The shop needs staff from 14:00 on Saturday.
  const pack = family((sections) => {
    const { district, households, dayTemplates, leisure } = sections as typeof sections & { district: { nodes: { x: number; y: number }[] } };
    for (const node of district.nodes) Object.assign(node, { x: 8 * node.x, y: 8 * node.y });
    district.facilities = district.facilities.filter(({ id }) => id !== 'cafe').map((f) => (f['id'] === 'office' ? { ...f, type: 'park', entrances: ['main-7'] } : f));
    dayTemplates.work['grocery'] = [{ days: 'weekend', hours: ['14:00', '21:00'] }];
    households.splice(0, 2, { id: 'family', count: 1, members: ['adult', 'adult', 'child'], savings: 100_000, rent: 0 });
    Object.assign(leisure, { family: 0, activities: ['stroll'] });
  });
  const park = placeIn(pack, 'office');
  let outings = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { sim, facilities } = createDistrict(pack, { audit: 'off' }, 5, seed);
    const { home } = citizensOf(sim).describe(0);
    const isOut = new Set<number>();
    for (let time = 9 * HOUR; time <= 15 * HOUR; time += MINUTE) {
      sim.advanceTo(simTime(time));
      const [a, b, child] = [0, 1, 2].map((c) => facilities.read.placeOf(c));
      if (child === home && a !== home && b !== home) throw new Error(`the child is alone at minute ${time / MINUTE} with seed ${seed}`);
      [a, b].forEach((place, c) => place === park && isOut.add(c));
    }
    outings += isOut.size;
  }
  expect(outings).toBeGreaterThan(20);
}, SLOW);

it('goes on after a save in the middle of the outings of a town', async () => {
  const run = (sim: Simulation, time: number): void => void sim.advanceTo(simTime(time));
  const sim = start();
  run(sim, clock(3, 14, 7));
  const { config, modules, simulation } = load();
  const rest = unwrap(await restoreSimulation(await sim.save(), config, modules(), simulation));
  for (const s of [sim, rest]) run(s, clock(3, 21));
  expect(rest.stateHash()).toEqual(sim.stateHash());
}, SLOW);
