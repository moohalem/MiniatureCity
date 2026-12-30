/** What stands at the bus stops of many real cities (PHASE_7_5_PLAN.md §9, criteria 5 and 6). `CITIES=100` looks at so many cities of each character. */
import { readFileSync } from 'node:fs';
import { besides, busesAt, cornersOf, footprintOf, layoutCity, shelterOf, solidsOf, touches, type Point } from '@cityscape/presentation';
import { createSimulation, loadCity, type CityMap } from '@cityscape/sim-host';
import { expect, it } from 'vitest';

const pack = (name: string): string => readFileSync(new URL(`../../../packs/${name}/pack.json`, import.meta.url), 'utf8');
const [CORE, CITIES] = [pack('core'), pack('cities')];
const COUNT = Number(process.env['CITIES'] ?? 2);
/** The roof of a shelter, and the kerb to the back of a zebra crossing, in metres. */
const [ROOF, ZEBRA] = [2.47, 1.15];
const solid = (corners: readonly Point[], to: number, from = 0): Parameters<typeof touches>[0] => ({ what: '', corners, from, to });
const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** The middle of a paved way, 1.2 m wide. Undefined for a piece of ground that is not a path to a door (1.6 m), a drive (2.3 m) or a way into a car park (6 m). */
function wayOf([a, b, c, d]: readonly Point[]): Point[] | undefined {
  if (a === undefined || b === undefined || c === undefined || d === undefined) return undefined;
  const isWay = (p: Point, q: Point): boolean => [1.6, 2.3, 6].some((wide) => Math.abs(far(p, q) - wide) < 1e-6);
  const [p, q, r, s] = isWay(a, b) ? [a, b, c, d] : [b, c, d, a];
  if (!isWay(p, q)) return undefined;
  const to = (from: Point, end: Point): Point => {
    const part = 0.5 - 0.6 / far(from, end);
    return { x: from.x + (end.x - from.x) * part, y: from.y + (end.y - from.y) * part };
  };
  return [to(p, q), to(q, p), to(r, s), to(s, r)];
}

it.each(['grid-city', 'old-town', 'garden-suburb'])('every bus stop of a %s has a sign, most have a shelter, and nothing stands in their way or in that of a bus', (character) => {
  const wrong: string[] = [];
  let [all, sheltered] = [0, 0];
  for (let seed = 1; seed <= COUNT; seed++) {
    const { config, modules, simulation, queries } = loadCity(CORE, seed, { packText: CITIES, character, size: 'city' });
    const map = queries['city.map'](createSimulation({ ...config, domains: { citizens: { householdLists: 0 } } }, modules(), { ...simulation, audit: 'off' }), {}) as CityMap;
    const { busStops, lamps, trees, things, houses, patches, parking, stations } = layoutCity(map, character);
    expect(busStops).toHaveLength(map.busStops.length);
    const ways = patches.flatMap(({ outline }) => wayOf(outline) ?? []).reduce<Point[][]>((list, p, i) => ((i % 4 === 0 ? list.push([p]) : list.at(-1)!.push(p)), list), []);
    const stairs = stations.flatMap((station) => station.stairs.map((stair) => cornersOf(footprintOf(stair))));
    const zebras = map.crossings.flatMap((crossing) => crossing.streets.map(({ zebra: [a, b] }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })));
    for (const stop of busStops) {
      all++;
      sheltered += Number(stop.shelter !== undefined);
      const report = (what: string): void => void wrong.push(`seed ${seed}, stop at ${stop.x}, ${stop.y}: ${what}`);
      const near = (p: Point, room = 40): boolean => far(p, stop) < room;
      // Where a bus waits, or two of them.
      const bus = busesAt(stop);
      const own = things.filter(({ kind, x, y }) => kind === 'sign' && near({ x, y }, 13) && Math.abs((x - stop.x) * Math.sin(stop.angle) - (y - stop.y) * Math.cos(stop.angle) - 1.05) < 0.01);
      if (own.length === 0) report('has no sign');
      if (lamps.some((lamp) => besides(bus, lamp) <= 0)) report('a lamp in a bus');
      if (trees.some((tree) => besides(bus, tree) <= 0)) report('a tree in a bus');
      const [waiting, ground] = [cornersOf(bus), shelterOf(stop)];
      const shelter = solid(cornersOf(ground), ROOF);
      // Without the room to drive out.
      const standing = solid(cornersOf({ ...bus, x: bus.x - Math.cos(stop.angle), y: bus.y - Math.sin(stop.angle), width: bus.width - 4 }), 3);
      if (stairs.some((stair) => touches(standing, solid(stair, 9)) || touches(shelter, solid(stair, 9)))) report('stairs');
      if (houses.some((house) => near(house, 90) && house.floors > 0 && solidsOf(house).some((other) => touches(shelter, other)))) report('a building');
      if (trees.some((tree) => besides(ground, tree) < 0.5) || lamps.some((lamp) => besides(ground, lamp) <= 0)) report('a tree or a lamp at the shelter');
      if (things.some((thing) => (thing.kind === 'hedge' || thing.kind === 'stone') && near(thing, 90) && [solid(waiting, 3), shelter].some((one) => touches(one, solid(cornersOf(thing), (thing.from ?? 0) + thing.height, thing.from))))) report('a hedge or a pillar');
      // The ways behind it end at the pavement.
      const [s, c] = [Math.sin(stop.angle), Math.cos(stop.angle)];
      const deeper = solid(cornersOf({ ...ground, x: ground.x + s * 0.4, y: ground.y - c * 0.4, depth: ground.depth + 0.8 }), ROOF);
      /** Does it lead to this street, and not only pass its corner? */
      const leadsHere = ([a, , , d]: readonly Point[]): boolean => Math.abs((d!.x - a!.x) * s - (d!.y - a!.y) * c) > 0.7 * far(a!, d!);
      if (ways.some((way) => near(way[0]!, 60) && leadsHere(way) && touches(deeper, solid(way, 1)))) report('a door or a drive');
      for (const [place] of parking) {
        const lane = place?.lane;
        if (lane === undefined || !near(lane)) continue;
        const [ahead, aside] = [Math.cos(lane.angle), Math.sin(lane.angle)];
        for (let k = -4; k < 1; k += 0.5) if ([-2.7, 0, 2.7].some((side) => besides(ground, { x: lane.x + k * ahead - side * aside, y: lane.y + k * aside + side * ahead }) <= 0)) report('a way into a car park');
      }
      for (const zebra of zebras) if (near(zebra) && Math.abs((zebra.x - ground.x) * s - (zebra.y - ground.y) * c) < 12 && Math.abs((zebra.x - ground.x) * c + (zebra.y - ground.y) * s) < ground.width / 2 + ZEBRA) report('a zebra crossing');
    }
  }
  expect(wrong).toEqual([]);
  if (COUNT > 2) console.log(`${character}: ${sheltered} of ${all} stops have a shelter`);
  expect(sheltered / all).toBeGreaterThanOrEqual(0.95);
}, 60_000 * COUNT);
