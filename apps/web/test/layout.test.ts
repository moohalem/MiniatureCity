/** The layout of the 3D city for many real cities (PHASE_6_PLAN.md §9, criterion 5). `CITY_SEEDS=100` checks as many large cities as towns. */
import { readFileSync } from 'node:fs';
import { besides, contains, cornersOf, footprintOf, layoutCity, PAVEMENT_WIDTH, ROAD_WIDTH, SMALLEST_HOUSE, solidsOf, solidsOfPlatforms, solidsOfStair, touches, type House, type Layout, type Point } from '@cityscape/presentation';
import { createSimulation, loadCity, type CityMap } from '@cityscape/sim-host';
import { describe, expect, it } from 'vitest';

const pack = (name: string): string => readFileSync(new URL(`../../../packs/${name}/pack.json`, import.meta.url), 'utf8');
const [CORE, CITIES] = [pack('core'), pack('cities')];

function mapOf(seed: number, character = '', size = 'town'): CityMap {
  const { config, modules, simulation, queries } = loadCity(CORE, seed, character === '' ? undefined : { packText: CITIES, character, size });
  // Nobody lives there, which is much faster. The streets and buildings are the same.
  const sim = createSimulation({ ...config, domains: { citizens: { householdLists: 0 } } }, modules(), { ...simulation, audit: 'off' });
  return queries['city.map'](sim, {}) as CityMap;
}

const distance = (p: Point, a: Point, b: Point): number => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
};
/** Points on the outline, at most a metre from each other. */
const outline = (corners: readonly Point[]): Point[] =>
  corners.flatMap((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
    return Array.from({ length: steps }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps }));
  });
/** Two rectangles are apart if a side of one of them has the whole other one in front of it. */
const apart = (a: readonly Point[], b: readonly Point[]): boolean =>
  [[a, b], [b, a]].some(([one, other]) => one!.some((p, i) => {
    const q = one![(i + 1) % 4]!;
    return other!.every((r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) <= 1e-6);
  }));

/** What is wrong with a city, and how many houses stand on a part of the pavement. */
function check(map: CityMap, { houses, blocks, outside, trees, lamps, things, patches, parking, markings, freeLots, stations }: Layout): { wrong: string[]; onPavement: number } {
  const wrong: string[] = [];
  const roads = map.streets.flatMap(({ path, main }) => path.slice(1).map((b, i) => ({ a: path[i]!, b, half: ROAD_WIDTH[main ? 'main' : 'other'] / 2 })));
  const cells = new Map<string, { corners: Point[]; house: House }[]>();
  let onPavement = 0;
  const CELL = 60;
  const roadCells = new Map<string, typeof roads>();
  for (const road of roads) {
    const { a, b } = road;
    for (let i = Math.floor(Math.min(a.x, b.x) / CELL) - 1; i <= Math.floor(Math.max(a.x, b.x) / CELL) + 1; i++) for (let j = Math.floor(Math.min(a.y, b.y) / CELL) - 1; j <= Math.floor(Math.max(a.y, b.y) / CELL) + 1; j++) roadCells.set(`${i},${j}`, [...(roadCells.get(`${i},${j}`) ?? []), road]);
  }
  /** All roads that are up to 60 m away, and some more. */
  const roadsNear = (p: Point): typeof roads => roadCells.get(`${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`) ?? [];
  if (houses.length !== map.facilities.length) wrong.push('not every building has a house');
  for (const house of houses) {
    const corners = cornersOf(house);
    if (Math.min(house.width, house.depth) < SMALLEST_HOUSE) wrong.push(`house ${house.facility} is ${house.width} × ${house.depth} m`);
    const near = roadsNear(house);
    const free = outline(corners).reduce((least, p) => near.reduce((d, { a, b, half }) => Math.min(d, distance(p, a, b) - half), least), Infinity);
    if (free < -1e-6) wrong.push(`house ${house.facility} stands ${-free} m on a road`);
    if (free < PAVEMENT_WIDTH - 1e-6) onPavement++;
    const [i, j] = [Math.floor(house.x / CELL), Math.floor(house.y / CELL)];
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (const other of cells.get(`${i + di},${j + dj}`) ?? []) if (!apart(corners, other.corners)) wrong.push(`houses ${house.facility} and ${other.house.facility} overlap`);
    cells.set(`${i},${j}`, [...(cells.get(`${i},${j}`) ?? []), { corners, house }]);
  }
  for (const { kerb, ground } of [...blocks, outside!]) {
    if (kerb.length !== ground.length) wrong.push('a pavement with two different edges');
    // Beside a street, and not behind its end. Where a street bends a little, its edge is up to a few centimetres nearer.
    const isBeside = (p: Point, a: Point, b: Point): boolean => (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y) > 0 && (p.x - b.x) * (a.x - b.x) + (p.y - b.y) * (a.y - b.y) > 0;
    for (const p of kerb) if (roadsNear(p).some(({ a, b, half }) => isBeside(p, a, b) && distance(p, a, b) < half - 0.1)) wrong.push(`the kerb at ${p.x}, ${p.y} is on a road`);
  }
  const housesNear = (p: Point): House[] => [-1, 0, 1].flatMap((di) => [-1, 0, 1].flatMap((dj) => (cells.get(`${Math.floor(p.x / CELL) + di},${Math.floor(p.y / CELL) + dj}`) ?? []).map(({ house }) => house)));
  /** What stands somewhere, and how far it must be away from roads and houses. */
  const standing = [
    ...trees.map((p) => ({ what: 'tree', p, road: PAVEMENT_WIDTH, wall: 1.9 })),
    ...lamps.map((p) => ({ what: 'lamp', p, road: 0.3, wall: 0.2 })),
    // What is high above belongs to the track of the train.
    ...things.filter(({ from = 0 }) => from < 6).map((thing) => ({ what: thing.isLarge === true ? 'pillar' : thing.kind, p: thing, road: thing.isLarge === true ? 0 : 1, wall: 0 })),
    ...parking.flat().map((p) => ({ what: 'parked car', p, road: 0.9, wall: 0.9 })),
  ];
  for (const { what, p, road, wall } of standing) {
    // A pillar can stand in the middle of a street, between the two directions.
    if (roadsNear(p).some(({ a, b, half }) => distance(p, a, b) < half + road - 1e-6 && !(what === 'pillar' && distance(p, a, b) < 0.1))) wrong.push(`a ${what} at ${p.x}, ${p.y} on a road`);
    // In a park, trees are at home.
    if (housesNear(p).some((house) => house.floors > 0 && besides(house, p) <= wall)) wrong.push(`a ${what} at ${p.x}, ${p.y} in a house`);
  }
  const cellOf = ({ x, y }: Point): string => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  const around = <T>(all: Map<string, T[]>, { x, y }: Point): T[] => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => all.get(cellOf({ x: x + i * CELL, y: y + j * CELL })) ?? []));
  const byCell = <T>(all: readonly T[], at: (one: T) => Point): Map<string, T[]> => {
    const found = new Map<string, T[]>();
    for (const one of all) found.set(cellOf(at(one)), [...(found.get(cellOf(at(one))) ?? []), one]);
    return found;
  };
  // Cars can drive from the street along the lane of a car park.
  const inTheWay = byCell<Point & { width: number; depth: number; angle: number }>([...things.filter(({ from = 0 }) => from < 3), ...[...lamps, ...trees].map(({ x, y }) => ({ x, y, angle: 0, width: 0.3, depth: 0.3 }))], (p) => p);
  for (const { facility, spaces } of houses) {
    if (spaces === undefined) continue;
    const { lane } = parking[facility]![0]!;
    if (parking[facility]!.length !== spaces || lane === undefined) {
      wrong.push(`car park ${facility} without its spaces or its lane`);
      continue;
    }
    const [c, s, near] = [Math.cos(lane.angle), Math.sin(lane.angle), around(inTheWay, lane)];
    const at = (far: number, aside: number): Point => ({ x: lane.x + far * c - aside * s, y: lane.y + far * s + aside * c });
    if (!roadsNear(lane).some(({ a, b, half }) => distance(at(-PAVEMENT_WIDTH - 3, 0), a, b) < half)) wrong.push(`the lane of car park ${facility} does not begin at a street`);
    for (let far = -PAVEMENT_WIDTH - 1; far < (spaces / 2) * 2.5; far += 0.5) for (const aside of [-2.7, 0, 2.7]) if (near.some((thing) => besides(thing, at(far, aside)) <= 0)) wrong.push(`something stands in the lane of car park ${facility}`);
  }
  // Everybody can get from a pavement to each platform, and nothing of a station cuts into a building.
  // A train stops at most stations twice, on its way there and back.
  const stops = new Set(map.lines.filter(({ kind }) => kind === 'train').flatMap((line) => line.stops.map(({ x, y }) => `${x},${y}`)));
  if (stations.length !== stops.size) wrong.push('a stop of the train without a station');
  for (const station of stations) {
    const name = `the station at ${station.x}, ${station.y}`;
    if (station.stairs.length === 0 || (station.stairs.length === 1 && station.bridge === undefined)) wrong.push(`${name} has a platform that nobody can reach`);
    for (const stair of station.stairs) {
      for (const p of outline(cornersOf(footprintOf(stair)))) {
        const free = roadsNear(p).reduce((least, { a, b, half }) => Math.min(least, distance(p, a, b) - half), Infinity);
        if (free < -0.05 || free > PAVEMENT_WIDTH) wrong.push(`${name} has stairs that are not on a pavement`);
      }
    }
    const buildings = houses.filter((house) => house.floors > 0 && Math.hypot(house.x - station.x, house.y - station.y) < 100).flatMap(solidsOf);
    const parts = [...solidsOfPlatforms(station), ...station.stairs.flatMap((stair) => solidsOfStair(station, stair))];
    for (const part of parts) if (buildings.some((building) => touches(part, building))) wrong.push(`${name} touches a building with its ${part.what}`);
  }
  // No car of a family house stands on grass.
  const [grass, paved] = ['grass', 'paving'].map((kind) => byCell(patches.filter(({ surface }) => surface === kind), ({ outline: [p] }) => p!)) as [Map<string, Layout['patches'][number][]>, Map<string, Layout['patches'][number][]>];
  for (const { facility, type } of houses) {
    if (type !== 'house') continue;
    for (const place of parking[facility]!.slice(0, 3)) {
      const isOn = (all: Map<string, Layout['patches'][number][]>): boolean => around(all, place).some((patch) => contains(patch.outline, place));
      if (isOn(grass) && !isOn(paved)) wrong.push(`a car of house ${facility} on grass`);
    }
  }
  // People and cars keep to the zebra crossings of the simulation, so the paint must be there.
  const painted = new Set(markings.filter(({ pattern }) => pattern === 'zebra').map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`));
  const zebras = map.crossings.flatMap(({ streets }) => streets.map(({ zebra: [a, b] }) => `${((a.x + b.x) / 2).toFixed(1)},${((a.y + b.y) / 2).toFixed(1)}`));
  for (const zebra of zebras) if (!painted.delete(zebra)) wrong.push(`no paint on the zebra crossing at ${zebra}`);
  for (const zebra of painted) wrong.push(`a painted zebra crossing at ${zebra} without a real one`);
  if (trees.length < 1000 || lamps.length < 100) wrong.push('a bare city');
  if (freeLots.length + houses.length !== map.lots.length) wrong.push('a lot with nothing on it');
  return { wrong, onPavement };
}

const CITY_SEEDS = Number(process.env['CITY_SEEDS'] ?? 3);

describe.each(['grid-city', 'old-town', 'garden-suburb'])('the layout of the %s', (character) => {
  it.each([['town', 100], ['city', CITY_SEEDS]] as const)('has room for every house, beside the roads (%s, %i seeds)', (size, seeds) => {
    let [onPavement, houses] = [0, 0];
    for (let seed = 1; seed <= seeds; seed++) {
      const map = mapOf(seed, character, size);
      const layout = layoutCity(map, character);
      const { wrong, ...more } = check(map, layout);
      expect({ seed, wrong }).toEqual({ seed, wrong: [] });
      expect(layout.blocks).toHaveLength(map.measurements!.blocks);
      onPavement += more.onPavement;
      houses += layout.houses.length;
    }
    // Only in very narrow lots of an old town.
    expect(onPavement).toBeLessThanOrEqual(character === 'old-town' ? houses / 1000 : 0);
  }, 600_000);
});

it('the same city always gives the same layout, and each character has its own houses', () => {
  const map = mapOf(1, 'grid-city', 'city');
  const { houses } = layoutCity(map, 'grid-city');
  expect(layoutCity(map, 'grid-city').houses).toEqual(houses);
  const floors = houses.map((h) => h.floors);
  expect(Math.max(...floors)).toBeGreaterThan(20);
  expect(Math.max(...floors)).toBeLessThanOrEqual(31);
  expect(Math.max(...layoutCity(map, 'garden-suburb').houses.map((h) => h.floors))).toBe(3);
  expect(houses.filter((h) => h.type === 'park').map((h) => h.floors)).toContain(0);
}, 30_000);

it('the district has a road for its bus, paths beside it, and its buildings as they are in the pack', () => {
  const map = mapOf(1);
  const { houses, blocks, paths, outside } = layoutCity(map, '');
  expect([blocks.length, outside === undefined]).toEqual([1, false]);
  // The school: 90 × 50 m, with its front to the main street in the north.
  const school = houses.find((h) => h.type === 'school')!;
  expect([school.x, school.y, school.width, school.depth, Math.abs(school.angle)].map(Math.round)).toEqual([400, 160, 90, 50, 3]);
  // The path between the streets ends at the edges of the two roads, up to half a metre.
  const [from, to] = paths.find((ends) => ends.every(({ x }) => x === 200) && ends.some(({ y }) => y < 100))!;
  expect([from.y, to.y].sort((a, b) => a - b)).toEqual([63.5, 196.5]);
  const main = paths.flat().filter(({ y }) => y > 196.5 && y < 203.5);
  expect(main).toEqual([]);
});
