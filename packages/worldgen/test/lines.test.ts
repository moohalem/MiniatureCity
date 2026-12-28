/** The lines of public transport of generated cities (PHASE_5_PLAN.md §4.1, §4.2, and criterion 7 of §9). */
import { readFileSync } from 'node:fs';
import { DetMap, unwrap } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { buildingsSchema, charactersSchema, generateCity, sizesSchema, type BuildingRules, type FacilityTypeCapacity } from '../src/index.js';

const sectionsOf = (pack: string): Record<string, unknown> => (JSON.parse(readFileSync(new URL(`../../../packs/${pack}/pack.json`, import.meta.url), 'utf8')) as { sections: Record<string, unknown> }).sections;
const [cities, core] = [sectionsOf('cities'), sectionsOf('core')];
const characters = charactersSchema.parse(cities['characters']);
const [town, city] = sizesSchema.parse(cities['sizes']);
const RULES: BuildingRules = { buildings: buildingsSchema.parse(cities['buildings']), types: core['facilityTypes'] as FacilityTypeCapacity[], speed: (core['traffic'] as Pick<BuildingRules, 'speed'>).speed, widths: cities['streets'] as BuildingRules['widths'] };

const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const wayOf = (world: WorldView, line: number): number[] => upTo(world.linePointCount(line)).map((i) => world.lineNode(line, i)!);
const stopsOf = (world: WorldView, line: number): number[] => upTo(world.stopCount(line)).map((stop) => world.stopNode(line, stop));
const crossingsOf = (world: WorldView): number[] => upTo(world.streetCount).flatMap((s) => [world.streetNode(s, 0), world.streetNode(s, world.streetNodeCount(s) - 1)]);

/** The walk from each node to the nearest of these, in metres. */
function walks(world: WorldView, to: readonly number[]): number[] {
  const metres = upTo(world.nodeCount).map(() => Infinity);
  let changed = [...to];
  for (const node of to) metres[node] = 0;
  while (changed.length > 0) {
    const next: number[] = [];
    for (const node of changed) {
      world.forEachNeighbour(node, (other, length) => {
        if (metres[node]! + length >= metres[other]!) return;
        metres[other] = metres[node]! + length;
        next.push(other);
      });
    }
    changed = next;
  }
  return metres;
}

/** The problems of all lines, for which the generator is responsible: `createWorld` has checked the rest. */
function problemsOf(world: WorldView): string[] {
  const crossings = new Set(crossingsOf(world));
  return upTo(world.lineCount).flatMap((line) => {
    const [way, stops] = [wayOf(world, line), stopsOf(world, line)];
    const distances = stops.map((_, stop) => world.stopDistance(line, stop));
    const gaps = distances.slice(1).map((metres, i) => metres - distances[i]!);
    const problems = {
      'does not come back the same way': [way, stops].some((nodes) => nodes.join() !== [...nodes].reverse().join()),
      'does not stop at both ends': world.stopAt(line, 0) !== 0 || world.stopAt(line, stops.length - 1) !== way.length - 1,
      'stops where no streets meet': !stops.every((node) => crossings.has(node)),
      'has stops that are too near or too far': world.lineKind(line) === 'bus' && !gaps.every((metres) => metres > 250 && metres < 550),
    };
    return Object.entries(problems).flatMap(([text, wrong]) => (wrong ? [`line ${line} ${text}`] : []));
  });
}

describe.each(characters.map((character) => ({ name: character.id, character })))('the lines of a $name', ({ character }) => {
  it('are three buses and a train, with a stop within 600 m of at least 95% of the beds, for 100 seeds', () => {
    for (const seed of upTo(100)) {
      const world = unwrap(generateCity(character, city!, RULES, seed));
      const metres = walks(world, upTo(world.lineCount).flatMap((line) => stopsOf(world, line)));
      let [beds, near] = [0, 0];
      for (const f of upTo(world.facilityCount)) {
        beds += world.capacity(f, 'resident');
        if (metres[world.entrance(f, 0)]! <= 600) near += world.capacity(f, 'resident');
      }
      expect([seed, upTo(world.lineCount).map((line) => world.lineKind(line)), problemsOf(world)]).toEqual([seed, ['bus', 'bus', 'bus', 'train'], []]);
      expect(near / beds, `seed ${seed}`).toBeGreaterThanOrEqual(0.95);
    }
  }, 180_000);

  it('are one bus along the main street in a town', () => {
    for (const seed of upTo(20)) {
      const world = unwrap(generateCity(character, town!, RULES, seed));
      expect([world.lineCount, world.lineKind(0), problemsOf(world)]).toEqual([1, 'bus', []]);
      const main = upTo(world.streetCount).filter((s) => world.isMainStreet(s)).flatMap((s, k) => upTo(world.streetNodeCount(s)).slice(k === 0 ? 0 : 1).map((i) => world.streetNode(s, i)));
      expect(wayOf(world, 0)).toEqual([...main, ...main.slice(0, -1).reverse()]);
    }
  });
});

it('a bus takes the fastest way for cars between its places, and a train goes straight', () => {
  const world = unwrap(generateCity(characters[0]!, { ...city!, lines: [{ kind: 'bus', passes: [[0.1, 0.3], [0.9, 0.3]] }, { kind: 'train', passes: [[0, 0], [1, 1]] }] }, RULES, 1));
  const main = new DetMap<number, true>();
  for (const s of upTo(world.streetCount)) if (world.isMainStreet(s)) for (const i of upTo(world.streetNodeCount(s))) main.set(world.streetNode(s, i), true);
  const way = wayOf(world, 1);
  const there = way.slice(0, (way.length + 1) / 2);
  // 400 m to the main street, 1,600 m along it at 50 km/h and 400 m back take 211 s. The direct way of 1,600 m at 30 km/h takes 192 s.
  expect(there.filter((node) => main.has(node))).toEqual([]);
  // With a faster main street, the detour is worth it.
  const fast = unwrap(generateCity(characters[0]!, { ...city!, lines: [{ kind: 'bus', passes: [[0.1, 0.3], [0.9, 0.3]] }] }, { ...RULES, speed: { mainStreet: 100, otherStreets: 30 } }, 1));
  expect(wayOf(fast, 1).filter((node) => main.has(node)).length).toBeGreaterThan(2 * 30);
  // From one corner of the city to the other.
  const [nx, ny] = [20, 20];
  expect(wayOf(world, 2)).toEqual([0, (nx + 1) * (ny + 1) - 1, 0]);
});
