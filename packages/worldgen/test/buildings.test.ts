/** The buildings and the bus route of generated cities (PR_5_PLAN.md of Phase 2, §2 and §4, test 1), with the pools and parks of Phase 3. */
import { readFileSync } from 'node:fs';
import { unwrap } from '@cityscape/kernel';
import { CAPACITY_ROLES, type CapacityRole, type WorldView } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { buildingsSchema, charactersSchema, generateCity, measureCity, sizesSchema, type FacilityTypeCapacity } from '../src/index.js';

const sectionsOf = (pack: string): Record<string, unknown> => (JSON.parse(readFileSync(new URL(`../../../packs/${pack}/pack.json`, import.meta.url), 'utf8')) as { sections: Record<string, unknown> }).sections;
const cities = sectionsOf('cities');
const characters = charactersSchema.parse(cities['characters']);
const sizes = sizesSchema.parse(cities['sizes']);
const buildings = buildingsSchema.parse(cities['buildings']);
const types = sectionsOf('core')['facilityTypes'] as (FacilityTypeCapacity & { readonly activities: Readonly<Record<string, CapacityRole>> })[];
const RULES = { buildings, types };
const choices = characters.flatMap((character) => sizes.map((size) => ({ name: `${character.id} ${size.id}`, character, size })));

/** The numbers of PR_5_PLAN §2 and of PHASE_3_PLAN §4.1 for 1,000 people: buildings, and the capacity of each for its main purpose. */
const PER_THOUSAND: Readonly<Record<string, readonly [count: number, role: CapacityRole, capacity: number]>> = {
  school: [1, 'student', 400],
  office: [5, 'staff', 76],
  grocery: [4, 'visitor', 125],
  'general-store': [5, 'visitor', 30],
  cafe: [5, 'visitor', 40],
  'swimming-pool': [1, 'visitor', 120],
  park: [4, 'visitor', 60],
};
/** Apartments and houses. For 1,000 people in a grid city: 80% of 1,400 beds in blocks of 16, and the rest in houses of 5. */
const HOMES: Readonly<Record<string, readonly [number, number]>> = {
  'grid-city town': [70, 56],
  'grid-city city': [700, 560],
  'old-town town': [53, 111],
  'old-town city': [525, 1120],
  'garden-suburb town': [18, 223],
  'garden-suburb city': [175, 2240],
};
/** The businesses on the main street: offices, groceries, general stores, cafés and pools. */
const ON_MAIN: Readonly<Record<string, readonly number[]>> = {
  'grid-city town': [3, 2, 3, 3, 1],
  'grid-city city': [30, 24, 30, 30, 6],
  'old-town town': [2, 1, 2, 2, 0],
  'old-town city': [15, 12, 15, 15, 3],
  'garden-suburb town': [3, 2, 3, 3, 1],
  'garden-suburb city': [30, 24, 30, 30, 6],
};
const BUSINESSES = ['office', 'grocery', 'general-store', 'cafe', 'swimming-pool'];
const OTHERS = ['school', 'park'];

const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const typeOf = (world: WorldView, f: number): string => types[world.facilityType(f)]!.id;

/** The lot of each building: all corners are inside of it. */
function lotsOf(world: WorldView): (number | undefined)[] {
  const corners = upTo(world.lotCount).map((lot) => upTo(4).map((i) => [world.lotX(lot, i), world.lotY(lot, i)] as const));
  return upTo(world.facilityCount).map((f) => {
    const points = upTo(world.footprintPointCount(f)).map((i) => [world.footprintX(f, i), world.footprintY(f, i)] as const);
    const lot = corners.findIndex((outline) =>
      points.every(([x, y]) => outline.every(([ax, ay], i) => (outline[(i + 1) % 4]![0] - ax) * (y - ay) - (outline[(i + 1) % 4]![1] - ay) * (x - ax) > 0)),
    );
    return lot < 0 ? undefined : lot;
  });
}

const area = (points: readonly (readonly [number, number])[]): number => points.reduce((sum, [x, y], i) => sum + x * points[(i + 1) % points.length]![1] - points[(i + 1) % points.length]![0] * y, 0) / 2;

describe.each(choices)('the buildings of a $name', ({ name, character, size }) => {
  it('are those of the plan for 100 seeds, each alone on its lot', () => {
    const thousands = size.people / 1000;
    const [apartments, houses] = HOMES[name]!;
    const onMain = ON_MAIN[name]!;
    const wantedCounts = [...BUSINESSES, ...OTHERS].map((id) => PER_THOUSAND[id]![0] * thousands).concat(apartments, houses);
    // Looking for the lots takes long in a city, so there only one seed in 20 does it.
    const withLots = size.people > 1000 ? 20 : 1;
    for (let seed = 0; seed < 100; seed++) {
      const world = unwrap(generateCity(character, size, RULES, seed));
      const all = upTo(world.facilityCount);
      const ids = all.map((f) => typeOf(world, f));
      const counts = [...BUSINESSES, ...OTHERS, 'apartments', 'house'].map((id) => ids.filter((other) => other === id).length);
      expect(counts).toEqual(wantedCounts);

      const route = new Set(upTo(world.routePointCount).map((i) => `${world.routeX(i)},${world.routeY(i)}`));
      const isOnMain = all.map((f) => route.has(`${world.nodeX(world.entrance(f, 0))},${world.nodeY(world.entrance(f, 0))}`));
      expect(BUSINESSES.map((id) => all.filter((f) => ids[f] === id && isOnMain[f]).length)).toEqual(onMain);
      expect(all.filter((f) => OTHERS.includes(ids[f]!) && isOnMain[f])).toEqual([]);
      // The order in which they are placed.
      const mains = onMain.reduce((a, b) => a + b);
      const offMain = BUSINESSES.flatMap((id, i) => Array.from({ length: PER_THOUSAND[id]![0] * thousands - onMain[i]! }, () => id));
      expect(isOnMain.slice(0, mains)).not.toContain(false);
      expect(ids.slice(mains)).toEqual([...offMain, ...OTHERS.flatMap((id) => Array.from({ length: PER_THOUSAND[id]![0] * thousands }, () => id)), ...Array.from({ length: apartments }, () => 'apartments'), ...Array.from({ length: houses }, () => 'house')]);

      const m = measureCity(world, types);
      expect(m).toMatchObject({ buildings: all.length, beds: 16 * apartments + 5 * houses, apartmentBeds: 16 * apartments, businesses: 20 * thousands, mainStreetBusinesses: mains });
      expect(m.beds).toBeGreaterThanOrEqual(1.4 * size.people);
      expect(m.beds).toBeLessThan(1.4 * size.people + 5);

      for (const f of all) {
        const type = types[world.facilityType(f)]!;
        const [, role, capacity] = PER_THOUSAND[type.id] ?? [0, 'resident', type.capacity.resident];
        if (world.capacity(f, role) !== capacity || world.entranceCount(f) !== 1) throw new Error(`building ${f} (${type.id}) has ${world.capacity(f, role)} places and ${world.entranceCount(f)} entrances`);
        // WG-4: there is an activity, and room for it.
        if (Object.values(type.activities).length === 0 || Object.values(type.activities).some((r) => world.capacity(f, r) === 0)) throw new Error(`building ${f} (${type.id}) has an activity without room`);
      }
      if (seed % withLots > 0) continue;
      const lots = lotsOf(world);
      expect(lots).not.toContain(undefined);
      expect(new Set(lots).size).toBe(all.length);
    }
  }, 180_000);

  it('have their entrance at the nearest point of the street, and fill 35% of the lot', () => {
    const world = unwrap(generateCity(character, size, RULES, 1));
    const lots = lotsOf(world);
    const degree = (node: number): number => {
      let count = 0;
      world.forEachNeighbour(node, () => (count += 1));
      return count;
    };
    for (const f of upTo(world.facilityCount)) {
      const lot = lots[f]!;
      const [ax, ay, bx, by] = [world.lotX(lot, 0), world.lotY(lot, 0), world.lotX(lot, 1), world.lotY(lot, 1)];
      const entrance = world.entrance(f, 0);
      // Points between two junctions come after all crossings. The front is less than half a street piece away from one.
      expect(entrance).toBeGreaterThanOrEqual((Math.floor(size.width / character.block[0] + 0.5) + 1) * (Math.floor(size.width / character.block[1] + 0.5) + 1));
      expect(degree(entrance)).toBe(2);
      const far = Math.hypot(world.nodeX(entrance) - (ax + bx) / 2, world.nodeY(entrance) - (ay + by) / 2);
      expect(far).toBeLessThan(Math.max(...character.block) * 0.27);
      const lotCorners = upTo(4).map((i) => [world.lotX(lot, i), world.lotY(lot, i)] as const);
      const part = area(upTo(4).map((i) => [world.footprintX(f, i), world.footprintY(f, i)] as const)) / area(lotCorners);
      expect(part).toBeGreaterThan(0.3);
      expect(part).toBeLessThan(0.4);
    }
  });

  it('have a centre on the main street, and other places with another seed', () => {
    const [one, two] = [1, 2].map((seed) => unwrap(generateCity(character, size, RULES, seed))) as [WorldView, WorldView];
    const mains = ON_MAIN[name]!.reduce((a, b) => a + b);
    const middle = size.width / 2;
    const distances = upTo(mains).map((f) => Math.abs(one.nodeX(one.entrance(f, 0)) - middle));
    // Lots on both sides, about as wide as 25 metres allow.
    const perMetre = (2 * Math.floor(character.block[0] / 25 + 0.5)) / character.block[0];
    expect(Math.max(...distances)).toBeLessThan(mains / perMetre / 2 + 150);
    const orderOf = (world: WorldView): number[] => upTo(mains).map((f) => world.facilityType(f));
    expect(orderOf(one)).not.toEqual(orderOf(two));
    const homes = (world: WorldView): number[] => upTo(world.facilityCount).slice(25 * (size.people / 1000)).map((f) => world.entrance(f, 0));
    expect(homes(one)).not.toEqual(homes(two));
  });

  it('are joined by a bus along the main street, which is whole', () => {
    const [nx, ny] = character.block.map((block) => Math.floor(size.width / block + 0.5)) as [number, number];
    const row = Math.floor(ny / 2 + 0.5);
    const crossing = (i: number): number => row * (nx + 1) + i;
    // From the plan: a town has 3 places with stops and a city 6.
    const parts = size.people > 1000 ? 5 : 2;
    const there = upTo(parts + 1).map((k) => crossing(Math.floor((k * nx) / parts + 0.5)));
    const world = unwrap(generateCity(character, size, RULES, 1));
    expect(upTo(world.stopCount).map((i) => world.stopNode(i))).toEqual([...there, ...there.slice(0, -1).reverse()]);
    // Four points for each block, there and back.
    const last = world.routePointCount - 1;
    expect(last).toBe(8 * nx);
    for (const i of upTo(last / 2)) {
      expect([world.routeX(last - i), world.routeY(last - i)]).toEqual([world.routeX(i), world.routeY(i)]);
      if (i % 4 === 0) expect([world.routeX(i), world.routeY(i)]).toEqual([world.nodeX(crossing(i / 4)), world.nodeY(crossing(i / 4))]);
      // Each piece of the route is an edge of the network.
      const node = upTo(world.nodeCount).find((n) => world.nodeX(n) === world.routeX(i) && world.nodeY(n) === world.routeY(i))!;
      let joined = false;
      world.forEachNeighbour(node, (n) => (joined ||= world.nodeX(n) === world.routeX(i + 1) && world.nodeY(n) === world.routeY(i + 1)));
      expect(joined).toBe(true);
    }
  });
});

describe('what does not fit is refused', () => {
  const [grid] = characters;
  const [town] = sizes;
  const problems = (rules: Partial<typeof RULES>, people = 1000): unknown => generateCity(grid!, { ...town!, people }, { ...RULES, ...rules }, 1);

  it('too many buildings for the lots, on the main street and elsewhere', () => {
    expect(problems({}, 6000)).toEqual({ ok: false, error: [{ path: 'lots', message: 'has 56 on the main street, but 72 buildings belong there' }] });
    expect(problems({}, 4000)).toEqual({ ok: false, error: [{ path: 'lots', message: 'has 392, which is not enough for 604 buildings' }] });
  });

  it('a facility type that the core pack does not have', () => {
    expect(problems({ types: types.filter(({ id }) => id !== 'cafe') })).toEqual({ ok: false, error: [{ path: 'facilities', message: "no facility type 'cafe'" }, { path: 'facilities', message: "no facility type 'cafe'" }] });
  });

  it('while the last lot can be used', () => {
    // 392 lots: 25 for businesses, the school and parks, and homes on all others.
    const beds = 367 * 5;
    const only = { ...grid!, apartments: 0 };
    const make = (more: number) => generateCity(only, town!, { ...RULES, buildings: { ...buildings, beds: beds + more } }, 1);
    expect(unwrap(make(0)).facilityCount).toBe(392);
    expect(make(1).ok).toBe(false);
  });

  it('names every role in the capacity', () => {
    const world = unwrap(generateCity(grid!, town!, RULES, 1));
    const school = upTo(world.facilityCount).find((f) => typeOf(world, f) === 'school')!;
    expect(CAPACITY_ROLES.map((role) => [role, world.capacity(school, role)])).toEqual(CAPACITY_ROLES.map((role) => [role, 10 * types.find(({ id }) => id === 'school')!.capacity[role]]));
  });
});
