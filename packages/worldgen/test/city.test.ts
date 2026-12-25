import { readFileSync } from 'node:fs';
import { unwrap } from '@cityscape/kernel';
import { createWorld } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { charactersSchema, checkStreets, generateCity, measureCity, sizesSchema } from '../src/index.js';

const { sections } = JSON.parse(readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8')) as { sections: Record<string, unknown> };
const characters = charactersSchema.parse(sections['characters']);
const sizes = sizesSchema.parse(sections['sizes']);
/** Every character in every size. */
const choices = characters.flatMap((character) => sizes.map((size) => ({ name: `${character.id} ${size.id}`, character, size })));

/** The world hash of seed 1. It changes only with the generator or the pack; a new hash for an old choice needs a new `GENERATOR_VERSION`. */
const GOLDEN: Readonly<Record<string, string>> = {
  'grid-city town': 'a0e2fb8b',
  'grid-city city': '2447f750',
  'old-town town': '4b1590e8',
  'old-town city': 'c0c4133d',
  'garden-suburb town': '076be7a8',
  'garden-suburb city': '3aec2810',
};
/** The blocks from west to east and from south to north. */
const BLOCKS: Readonly<Record<string, readonly [number, number]>> = {
  'grid-city town': [7, 7],
  'grid-city city': [20, 20],
  'old-town town': [9, 9],
  'old-town city': [25, 25],
  'garden-suburb town': [6, 9],
  'garden-suburb city': [17, 25],
};
/**
 * How much wider and higher than its blocks a city can be, in metres. An organic city moves the crossings on
 * its edge by up to 30% of a block to each side. A curved one has waves of at most 1,100 metres that bend by 7° and 22°.
 */
const LOOSE = { grid: [0, 0], organic: [48, 48], curved: [44, 142] } as const;

describe.each(choices)('$name', ({ name, character, size }) => {
  it('keeps its golden hash, and another seed gives another city', () => {
    const [one, again, two] = [1, 1, 2].map((seed) => unwrap(generateCity(character, size, seed)).hash.toString(16).padStart(8, '0'));
    expect([one, again]).toEqual([GOLDEN[name], GOLDEN[name]]);
    expect(two).not.toBe(one);
  });

  it('passes the checks for 100 seeds, with the size and the junctions of its character', () => {
    const [nx, ny] = BLOCKS[name]!;
    const [looseX, looseY] = LOOSE[character.pattern];
    for (let seed = 0; seed < 100; seed++) {
      const m = measureCity(unwrap(generateCity(character, size, seed)));
      const removed = nx * ny - m.blocks;
      const wrong = [
        m.junctions !== (nx - 1) * (ny - 1),
        // Every removed street makes one block of two, and T-junctions of its two ends.
        m.fourWayJunctions !== m.junctions - 2 * removed,
        Math.abs(m.fourWayJunctions - (character.fourWay / 100) * m.junctions) > 2,
        Math.abs(m.width - nx * character.block[0]) > looseX,
        Math.abs(m.height - ny * character.block[1]) > looseY,
      ];
      if (wrong.includes(true)) expect([seed, wrong, m]).toEqual([seed, wrong.map(() => false), m]);
    }
  }, 30_000);
});

it('a garden suburb has long curves that carry on, and ends only cross streets', () => {
  const character = characters.find(({ id }) => id === 'garden-suburb')!;
  for (const size of sizes) {
    const [nx, ny] = BLOCKS[`garden-suburb ${size.id}`]!;
    const world = unwrap(generateCity(character, size, 1));
    /** How far each piece of a street to the east bends away from it, in degrees. */
    const bends: number[] = [];
    for (let n = 0; n < world.nodeCount; n++) {
      world.forEachNeighbour(n, (other) => {
        const bend = (Math.atan2(world.nodeY(other) - world.nodeY(n), world.nodeX(other) - world.nodeX(n)) * 180) / Math.PI;
        if (Math.abs(bend) < 45) bends.push(bend);
      });
    }
    // All of them are there, in four pieces each.
    expect(bends).toHaveLength(4 * nx * (ny + 1));
    // They bend to both sides, by almost 22° but not more.
    for (const most of [Math.max(...bends), -Math.min(...bends)]) {
      expect(most).toBeGreaterThan(18);
      expect(most).toBeLessThanOrEqual(22);
    }
  }
});

describe('checkStreets', () => {
  /** The problems of a network. Edges are pairs of node numbers. */
  const problems = (nodes: [number, number][], edges: [number, number][]): string[] =>
    checkStreets(unwrap(createWorld({ nodes: nodes.map(([x, y]) => ({ x, y })), edges: edges.map(([a, b]) => ({ a, b })), facilities: [] }))).map((i) => `${i.path}: ${i.message}`);

  /** A closed street around a square of 100 metres: nodes 0 to 3 are the corners, and 4 to 7 the middles of the south, east, north and west. */
  const SQUARE: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100], [50, 0], [100, 50], [50, 100], [0, 50]];
  const AROUND: [number, number][] = [[0, 4], [4, 1], [1, 5], [5, 2], [2, 6], [6, 3], [3, 7], [7, 0]];
  const inSquare = (nodes: [number, number][], edges: [number, number][]): string[] => problems([...SQUARE, ...nodes], [...AROUND, ...edges]);

  it('accepts a square with a street through it, and allows no angle below 60°', () => {
    expect(inSquare([], [[4, 6]])).toEqual([]);
    // A triangle on the square. Its angles at the base are 60.1° or 59.9°.
    const roof = (height: number): string[] => problems([[0, 0], [100, 0], [100, -100], [0, -100], [50, height]], [[0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [4, 1]]);
    expect(roof(86.95)).toEqual(['edges 0-4 and 4-1: meet at less than 60°']);
    expect(roof(86.25)).toEqual(['edges 0-1 and 0-4: meet at less than 60°', 'edges 0-1 and 4-1: meet at less than 60°']);
  });

  it('finds a crossing without a junction', () => {
    expect(inSquare([], [[4, 6], [7, 5]])).toEqual(['edges 7-5 and 4-6: cross without a junction']);
  });

  it('finds a street that ends on another without a junction', () => {
    // Node 8 is on the northern street, between nodes 6 and 2.
    expect(inSquare([[75, 100], [75, 50]], [[8, 9], [9, 4], [9, 5]])).toEqual(expect.arrayContaining(['edges 6-2 and 8-9: are less than 1 m apart']));
    // Node 8 is half a metre west of the eastern street.
    expect(inSquare([[99.5, 30]], [[7, 8], [8, 4]])).toEqual(expect.arrayContaining(['edges 7-8 and 1-5: are less than 1 m apart']));
  });

  it('finds a copy of a street that is shifted along it', () => {
    expect(inSquare([[20, 50], [45, 50], [30, 50], [55, 50]], [[7, 8], [8, 9], [4, 10], [10, 11], [11, 5]])).toEqual(expect.arrayContaining(['edges 8-9 and 10-11: are less than 1 m apart']));
  });

  it('finds two streets on top of each other from one junction', () => {
    expect(inSquare([[30, 50], [60, 50]], [[7, 8], [7, 9], [8, 4], [9, 5]])).toEqual(expect.arrayContaining(['edges 7-8 and 7-9: meet at less than 60°']));
  });

  it('finds two streets that nearly touch', () => {
    expect(inSquare([[50, 40], [50.4, 60]], [[4, 8], [8, 7], [6, 9], [9, 5]])).toEqual([]);
    expect(inSquare([[50, 50], [50.4, 50]], [[4, 8], [8, 7], [6, 9], [9, 5]])).toEqual(expect.arrayContaining(['edges 7-8 and 9-5: are less than 1 m apart']));
  });

  it('finds a sharp corner, on both sides of the junction', () => {
    expect(inSquare([], [[4, 5], [0, 5]])).toEqual(expect.arrayContaining(['edges 0-4 and 0-5: meet at less than 60°', 'edges 0-5 and 4-5: meet at less than 60°']));
  });

  it('finds a dead end, and a junction of five streets', () => {
    expect(inSquare([[50, 50]], [[4, 8]])).toEqual(['nodes[8]: has 1 streets, not 2 to 4']);
    expect(inSquare([[50, 50]], [[8, 4], [8, 5], [8, 6], [8, 7], [8, 2]])).toContain('nodes[8]: has 5 streets, not 2 to 4');
  });
});

it('measureCity counts only the junctions inside, and not the bends', () => {
  // Two by two blocks of 100 m. The street in the middle to the east is missing, and one to the west has a bend.
  const world = unwrap(
    createWorld({
      nodes: [[0, 0], [100, 0], [200, 0], [0, 100], [100, 100], [200, 100], [0, 200], [100, 200], [200, 200], [50, 100]].map(([x, y]) => ({ x: x!, y: y! })),
      edges: [[0, 1], [1, 2], [2, 5], [5, 8], [8, 7], [7, 6], [6, 3], [3, 0], [1, 4], [4, 7], [3, 9], [9, 4]].map(([a, b]) => ({ a: a!, b: b! })),
      facilities: [],
    }),
  );
  expect(measureCity(world)).toEqual({ width: 200, height: 200, streets: 1100, blocks: 3, junctions: 1, fourWayJunctions: 0 });
});

describe('the cities pack', () => {
  it('has each id once, and blocks and sizes above 0', () => {
    expect(charactersSchema.safeParse([characters[0], characters[0]]).success).toBe(false);
    expect(sizesSchema.safeParse([sizes[0], sizes[0]]).success).toBe(false);
    expect(charactersSchema.safeParse([{ ...characters[0], block: [0, 80] }]).success).toBe(false);
    expect(sizesSchema.safeParse([{ id: 'town', width: 0 }]).success).toBe(false);
  });
});
