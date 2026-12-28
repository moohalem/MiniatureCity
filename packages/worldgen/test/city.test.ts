import { readFileSync } from 'node:fs';
import { unwrap } from '@cityscape/kernel';
import { createWorld, type WorldView } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { buildingsSchema, charactersSchema, checkLots, checkStreets, generateCity, lotArea, measureCity, sizesSchema, type BuildingRules, type FacilityTypeCapacity } from '../src/index.js';

const { sections } = JSON.parse(readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8')) as { sections: Record<string, unknown> };
const characters = charactersSchema.parse(sections['characters']);
const sizes = sizesSchema.parse(sections['sizes']);
const { facilityTypes: types, traffic } = (JSON.parse(readFileSync(new URL('../../../packs/core/pack.json', import.meta.url), 'utf8')) as { sections: { facilityTypes: FacilityTypeCapacity[]; traffic: Pick<BuildingRules, 'speed'> } }).sections;
const RULES = { buildings: buildingsSchema.parse(sections['buildings']), types, speed: traffic.speed, widths: sections['streets'] as BuildingRules['widths'] };
/** Every character in every size. */
const choices = characters.flatMap((character) => sizes.map((size) => ({ name: `${character.id} ${size.id}`, character, size })));

/** The world hash of seed 1. It changes only with the generator or the pack; a new hash for an old choice needs a new `GENERATOR_VERSION`. */
const GOLDEN: Readonly<Record<string, string>> = {
  'grid-city town': 'd1424a83',
  'grid-city city': '50e7df06',
  'old-town town': '7a23b1a4',
  'old-town city': '881a873c',
  'garden-suburb town': '358309b5',
  'garden-suburb city': 'e7fe43cc',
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
/** The lots of a square of the board: two rows of these. */
const LOTS_IN_ROW: Readonly<Record<string, number>> = { 'grid-city': 4, 'old-town': 3, 'garden-suburb': 5 };
/**
 * How much wider and higher than its blocks a city can be, in metres. An organic city moves the crossings on
 * its edge by up to 30% of a block to each side. A curved one has waves of at most 1,100 metres that bend by 7° and 22°.
 */
const LOOSE = { grid: [0, 0], organic: [48, 48], curved: [44, 142] } as const;

/**
 * Are the streets for cars those of the board? `createWorld` has checked that they cover the network. No entrance is on a
 * crossing, and the first bus drives from one end of the main street to the other.
 */
function rightStreets(world: WorldView, nx: number, ny: number, removed: number): boolean {
  const streets = Array.from({ length: world.streetCount }, (_, s) => Array.from({ length: world.streetNodeCount(s) }, (_, i) => world.streetNode(s, i)));
  const crossings = new Set(streets.flatMap((nodes) => [nodes[0]!, nodes.at(-1)!]));
  const main = streets.filter((_, s) => world.isMainStreet(s));
  const onMain = new Set(main.flat());
  const entrances = Array.from({ length: world.facilityCount }, (_, f) => Array.from({ length: world.entranceCount(f) }, (_, i) => world.entrance(f, i))).flat();
  return (
    streets.length === nx * (ny + 1) + (nx + 1) * ny - removed &&
    crossings.size === (nx + 1) * (ny + 1) &&
    main.length === nx &&
    main.every((nodes, k) => k === 0 || nodes[0] === main[k - 1]!.at(-1)) &&
    Array.from({ length: world.linePointCount(0) }, (_, i) => world.lineNode(0, i)!).every((node) => onMain.has(node)) &&
    entrances.length > 0 &&
    !entrances.some((node) => crossings.has(node))
  );
}

describe.each(choices)('$name', ({ name, character, size }) => {
  it('keeps its golden hash, and another seed gives another city', () => {
    const [one, again, two] = [1, 1, 2].map((seed) => unwrap(generateCity(character, size, RULES, seed)).hash.toString(16).padStart(8, '0'));
    expect([one, again]).toEqual([GOLDEN[name], GOLDEN[name]]);
    expect(two).not.toBe(one);
  });

  it('passes the checks for 100 seeds, with the size and the junctions of its character', () => {
    const [nx, ny] = BLOCKS[name]!;
    const most = nx * ny * 2 * LOTS_IN_ROW[character.id]!;
    const [looseX, looseY] = LOOSE[character.pattern];
    for (let seed = 0; seed < 100; seed++) {
      const world = unwrap(generateCity(character, size, RULES, seed));
      const m = measureCity(world, types);
      const removed = nx * ny - m.blocks;
      const wrong = [
        m.junctions !== (nx - 1) * (ny - 1),
        // Every removed street makes one block of two, and T-junctions of its two ends.
        m.fourWayJunctions !== m.junctions - 2 * removed,
        Math.abs(m.fourWayJunctions - (character.fourWay / 100) * m.junctions) > 2,
        // A pair of blocks of a garden suburb has 8 lots fewer if it is one of the few that lost a piece of a long street.
        m.lots !== most && !(character.pattern === 'curved' && m.lots < most && (most - m.lots) % 8 === 0),
        Math.abs(m.width - nx * character.block[0]) > looseX,
        Math.abs(m.height - ny * character.block[1]) > looseY,
        !rightStreets(world, nx, ny, removed),
      ];
      if (wrong.includes(true)) expect([seed, wrong, m]).toEqual([seed, wrong.map(() => false), m]);
    }
  }, 180_000);
});

it('a garden suburb has long curves that carry on, while cross streets end', () => {
  const character = characters.find(({ id }) => id === 'garden-suburb')!;
  for (const size of sizes) {
    const [nx, ny] = BLOCKS[`garden-suburb ${size.id}`]!;
    const world = unwrap(generateCity(character, size, RULES, 1));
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

it.each(choices)('the lots of each block of a $name fill it: its outer sides are on the streets', ({ character, size }) => {
  const world = unwrap(generateCity(character, size, RULES, 1));
  const key = (x: number, y: number): string => `${x.toFixed(3)},${y.toFixed(3)}`;
  /** For each block, the sides of its lots that no other of its lots has in the other direction. */
  const outer = new Map<number, Map<string, [number, number]>>();
  const areas: number[] = [];
  for (let lot = 0; lot < world.lotCount; lot++) {
    const block = world.lotBlock(lot);
    areas[block] = (areas[block] ?? 0) + lotArea(world, lot);
    const sides = outer.get(block) ?? new Map<string, [number, number]>();
    outer.set(block, sides);
    for (let i = 0; i < 4; i++) {
      const [ax, ay, bx, by] = [world.lotX(lot, i), world.lotY(lot, i), world.lotX(lot, (i + 1) % 4), world.lotY(lot, (i + 1) % 4)];
      if (!sides.delete(`${key(bx, by)} ${key(ax, ay)}`)) sides.set(`${key(ax, ay)} ${key(bx, by)}`, [(ax + bx) / 2, (ay + by) / 2]);
    }
  }
  const { blocks, blockArea } = measureCity(world, types);
  expect([outer.size, areas.length]).toEqual([blocks, blocks]);
  expect(areas.reduce((a, b) => a + b, 0) / blocks).toBeCloseTo(blockArea, 6);
  expect(Math.min(...areas)).toBeGreaterThan(0.4 * character.block[0] * character.block[1]);

  const streets: [number, number, number, number][] = [];
  for (let n = 0; n < world.nodeCount; n++) world.forEachNeighbour(n, (o) => n < o && streets.push([world.nodeX(n), world.nodeY(n), world.nodeX(o), world.nodeY(o)]));
  const toStreet = ([x, y]: [number, number]): number =>
    Math.min(...streets.map(([ax, ay, bx, by]) => {
      const part = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
      return Math.hypot(ax + (bx - ax) * part - x, ay + (by - ay) * part - y);
    }));
  // Enough blocks to see every kind, also in the large cities.
  const middles = [...outer.values()].slice(0, 40).flatMap((sides) => [...sides.values()]);
  expect(middles.filter((middle) => toStreet(middle) > 1)).toEqual([]);
});

it('a district without lots has none to measure', () => {
  expect(measureCity(unwrap(createWorld({ nodes: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 0, y: 9 }], edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 0 }], facilities: [] })), [])).toMatchObject({ lots: 0, blockArea: 0 });
});

describe('checkLots', () => {
  /** The problems of one lot in a square of 100 metres with streets around it. */
  const problems = (outline: [number, number][]): string[] => {
    const nodes = [[0, 0], [100, 0], [100, 100], [0, 100]].map(([x, y]) => ({ x: x!, y: y! }));
    const edges = [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }, { a: 3, b: 0 }];
    return checkLots(unwrap(createWorld({ nodes, edges, facilities: [], lots: [{ block: 0, outline: outline.map(([x, y]) => ({ x, y })) }] }))).map((i) => `${i.path}: ${i.message}`);
  };

  it('accepts a lot with its front on a street, at most a metre away', () => {
    expect(problems([[25, 0], [50, 0], [50, 50], [25, 50]])).toEqual([]);
    expect(problems([[100, 25], [99.1, 50], [50, 50], [50, 25]])).toEqual([]);
    expect(problems([[100, 25], [98.9, 50], [50, 50], [50, 25]])).toEqual(['lots[0]: has no street at its front']);
  });

  it('finds a lot whose front is not on a street, also if only its ends or its middle are', () => {
    expect(problems([[50, 50], [25, 50], [25, 0], [50, 0]])).toEqual(['lots[0]: has no street at its front']);
    expect(problems([[0, 40], [40, 0], [50, 50], [10, 60]])).toEqual(['lots[0]: has no street at its front']);
  });

  it('finds a lot that is turned over or folded', () => {
    const wrong = 'lots[0]: has corners that do not turn to the left';
    expect(problems([[50, 0], [25, 0], [25, 50], [50, 50]])).toEqual([wrong]);
    expect(problems([[25, 0], [50, 0], [25, 50], [60, 50]])).toEqual([wrong]);
  });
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
  expect(measureCity(world, types)).toMatchObject({ width: 200, height: 200, streets: 1100, blocks: 3, junctions: 1, fourWayJunctions: 0 });
});

describe('the cities pack', () => {
  it('has each id once, and blocks and sizes above 0', () => {
    expect(charactersSchema.safeParse([characters[0], characters[0]]).success).toBe(false);
    expect(sizesSchema.safeParse([sizes[0], sizes[0]]).success).toBe(false);
    expect(charactersSchema.safeParse([{ ...characters[0], block: [0, 80] }]).success).toBe(false);
    expect(sizesSchema.safeParse([{ id: 'town', width: 0, people: 1000, lines: [] }]).success).toBe(false);
    for (const people of [0, 1500]) expect(sizesSchema.safeParse([{ id: 'town', width: 700, people, lines: [] }]).success).toBe(false);
  });
});
