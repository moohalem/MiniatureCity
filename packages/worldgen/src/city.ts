/**
 * The generator of cities (ADR-038, PHASE_2_PLAN.md §4). Every city is a chessboard that is bent:
 * streets run along the lines of the board, and the squares between them are the blocks. A pattern says where the
 * points of the board are in the city; the rest is the same for all.
 */
import { createRng, dmath, err, type Result, type Rng } from '@cityscape/kernel';
import { createWorld, type WorldIssue, type WorldParts, type WorldView } from '@cityscape/world';
import { mainStreet, round, shuffle, type Board, type BoardLot, type Place, type Point, type Street } from './board.js';
import { atPlatform, placeBuildings, type NodeOn, type StreetWidths } from './buildings.js';
import type { Buildings, Character, CitySize } from './characters.js';
import { checkLots, checkStreets } from './checks.js';
import type { FacilityTypeCapacity } from './district.js';
import { createLines, type StreetSpeed } from './lines.js';

/** Goes up when a change alters the world of a choice that existed before. It is part of the config (§3). */
export const GENERATOR_VERSION = 7;

/** How much the distance between two lines varies. */
const VARIATION = 0.15;
/** How far an organic city moves a crossing in each direction, as a part of the block. */
const SHIFT = 0.3;
/** About how wide a building lot is, in metres. */
const LOT_WIDTH = 25;
/** The lengths of the waves that the lines of a curved city follow, in metres. */
const [SHORTEST_WAVE, LONGEST_WAVE] = [700, 1100];
/**
 * How far these lines bend away from straight ones at most, in degrees: the streets from west to east,
 * and the short cross streets. Together they leave 61° of a right angle.
 */
const [LONG_BEND, CROSS_BEND] = [22, 7];
/** The cosine of the smallest angle between two streets: just above 60°, so that rounding cannot fail the check. */
const SHARPEST = 0.4999;

/** What the characters and sizes of a pack have in common. */
export interface BuildingRules {
  readonly buildings: Buildings;
  /** The facility types of the `core` pack. */
  readonly types: readonly FacilityTypeCapacity[];
  /** From the `traffic` section of the `core` pack. */
  readonly speed: StreetSpeed;
  /** From the `streets` section of the `cities` pack: how wide a road is, and the pavement on each side of it, in metres. */
  readonly widths: StreetWidths;
}

/** Makes a city, or returns every problem found. The same arguments always give the same world. */
export function generateCity(character: Character, size: CitySize, rules: BuildingRules, seed: number): Result<WorldView, readonly WorldIssue[]> {
  const rng = createRng(seed, 'streets');
  const blocks = (block: number): number => Math.max(1, round(size.width / block));
  const board: Board = { nx: blocks(character.block[0]), ny: blocks(character.block[1]) };
  const grid = gridPattern(board, character.block, rng);
  let place = grid;
  if (character.pattern === 'organic') place = organicPattern(board, character.block, grid, rng);
  if (character.pattern === 'curved') place = curvedPattern(grid, rng);
  const streets = removeStreets(board, character, rng);
  const lots = cutLots(board, character.block, streets.removed);
  const { nodes, edges, streets: carStreets, nodeOn } = network(board, streets.kept, place);
  const lines = createLines(nodes, carStreets, rules.speed, size.lines);
  const facilities = placeBuildings(board, lots, place, nodeOn, { ...rules, character, size, seed, isAtPlatform: atPlatform(lines) });
  if (!facilities.ok) return facilities;
  const world = createWorld({
    nodes,
    edges,
    facilities: facilities.value,
    lines,
    lots: lots.map(({ block, outline }) => ({ block, outline: outline.map(([s, t]) => place(s, t)) })),
    streets: carStreets,
  });
  if (!world.ok) return world;
  const issues = [...checkStreets(world.value), ...checkLots(world.value)];
  return issues.length > 0 ? err(issues) : world;
}

/** Straight lines, at distances that vary and add up to the width of the board. */
function gridPattern({ nx, ny }: Board, [width, height]: Character['block'], rng: Rng): Place {
  const lines = (blocks: number, block: number): number[] => {
    const weights = Array.from({ length: blocks }, () => 1 + VARIATION * (2 * rng.next() - 1));
    const total = weights.reduce((a, b) => a + b, 0);
    let sum = 0;
    return [0, ...weights.map((w) => ((sum += w) / total) * blocks * block)];
  };
  const [xs, ys] = [lines(nx, width), lines(ny, height)];
  const along = (line: readonly number[], at: number): number => {
    const i = Math.min(Math.floor(at), line.length - 2);
    return line[i]! + (line[i + 1]! - line[i]!) * (at - i);
  };
  return (s, t) => ({ x: along(xs, s), y: along(ys, t) });
}

/** The grid with every crossing moved, and straight streets between the crossings. */
function organicPattern({ nx, ny }: Board, [width, height]: Character['block'], grid: Place, rng: Rng): Place {
  const row = nx + 1;
  const shifts = Array.from({ length: row * (ny + 1) }, () => ({ x: SHIFT * width * (2 * rng.next() - 1), y: SHIFT * height * (2 * rng.next() - 1) }));
  const crossing = (i: number, j: number): Point => {
    const [{ x, y }, shift] = [grid(i, j), shifts[j * row + i]!];
    return { x: x + shift.x, y: y + shift.y };
  };
  /** The crossing and its neighbours, if two of its streets meet at too sharp an angle. */
  const sharp = (i: number, j: number): number[] => {
    // In a circle, so that streets next to each other in the list are next to each other in the city.
    const around = [[i + 1, j], [i, j + 1], [i - 1, j], [i, j - 1]] as const;
    const exists = around.map(([a, b]) => a >= 0 && a <= nx && b >= 0 && b <= ny);
    const at = crossing(i, j);
    const tooSharp = around.some(([a, b], k) => {
      const next = (k + 1) % around.length;
      return exists[k]! && exists[next]! && cosine(at, crossing(a, b), crossing(...around[next]!)) > SHARPEST;
    });
    return tooSharp ? [j * row + i, ...around.flatMap(([a, b], k) => (exists[k]! ? [b * row + a] : []))] : [];
  };
  // This ends, because without shifts all angles are right angles.
  for (;;) {
    const back = shifts.map(() => false);
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) for (const c of sharp(i, j)) back[c] = true;
    if (!back.includes(true)) break;
    back.forEach((move, c) => {
      if (move) shifts[c] = { x: shifts[c]!.x * 0.8, y: shifts[c]!.y * 0.8 };
    });
  }
  return (s, t) => {
    const [i, j] = [Math.min(Math.floor(s), nx - 1), Math.min(Math.floor(t), ny - 1)];
    const south = between(crossing(i, j), crossing(i + 1, j), s - i);
    const north = between(crossing(i, j + 1), crossing(i + 1, j + 1), s - i);
    return between(south, north, t - j);
  };
}

/** The grid with its lines bent: those from west to east follow one wave, and those from south to north another. */
function curvedPattern(grid: Place, rng: Rng): Place {
  const wave = (degrees: number): ((metres: number) => number) => {
    const turn = (2 * Math.PI) / (SHORTEST_WAVE + (LONGEST_WAVE - SHORTEST_WAVE) * rng.next());
    const [height, start] = [dmath.tan((degrees * Math.PI) / 180) / turn, 2 * Math.PI * rng.next()];
    return (metres) => height * dmath.sin(turn * metres + start);
  };
  const [north, east] = [wave(LONG_BEND), wave(CROSS_BEND)];
  return (s, t) => {
    const { x, y } = grid(s, t);
    return { x: x + east(y), y: y + north(x) };
  };
}

const between = (a: Point, b: Point, part: number): Point => ({ x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part });

/** The cosine of the angle at `at` between the directions to `a` and `b`. */
function cosine(at: Point, a: Point, b: Point): number {
  const [ax, ay, bx, by] = [a.x - at.x, a.y - at.y, b.x - at.x, b.y - at.y];
  return (ax * bx + ay * by) / Math.sqrt((ax * ax + ay * ay) * (bx * bx + by * by));
}

/** The squares of the board on both sides of a street, by their number: row by row from the south-west. */
const besides = ({ nx }: Board, { i, j, east }: Street): readonly [number, number] => [j * nx + i, east ? (j - 1) * nx + i : j * nx + i - 1];

/**
 * The streets of the board without those that are taken away, so that the share of four-way junctions
 * comes as near to `fourWay` as it can. The outer edge does not count, and always stays whole. A
 * junction loses one street at most, and so does a block, so nothing becomes a dead end or gets lost.
 * In a curved city, the cross streets go first, so that the long curves carry on. The main street stays whole.
 */
function removeStreets(board: Board, { pattern, fourWay }: Character, rng: Rng): { readonly kept: Street[]; readonly removed: Street[] } {
  const { nx, ny } = board;
  const streets: Street[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      if (i < nx) streets.push({ i, j, east: true });
      if (j < ny) streets.push({ i, j, east: false });
    }
  }
  const inside = (i: number, j: number): boolean => i > 0 && i < nx && j > 0 && j < ny;
  const order = streets.map((_, s) => s);
  shuffle(order, rng);
  if (pattern === 'curved') order.sort((a, b) => Number(streets[a]!.east) - Number(streets[b]!.east));

  const wanted = (fourWay / 100) * (nx - 1) * (ny - 1);
  let left = (nx - 1) * (ny - 1);
  const cutCrossing = Array.from({ length: (nx + 1) * (ny + 1) }, () => false);
  const cutBlock = Array.from({ length: nx * ny }, () => false);
  const removed = streets.map(() => false);
  for (const s of order) {
    // Each removal takes two four-way junctions away. Stop where one more would miss by more.
    if (left - 1 <= wanted) break;
    const street = streets[s]!;
    const { i, j, east } = street;
    const [endI, endJ] = east ? [i + 1, j] : [i, j + 1];
    if (!inside(i, j) || !inside(endI, endJ) || (east && j === mainStreet(board))) continue;
    const crossings = [j * (nx + 1) + i, endJ * (nx + 1) + endI];
    const blocks = besides(board, street);
    if (crossings.some((c) => cutCrossing[c]) || blocks.some((b) => cutBlock[b])) continue;
    for (const c of crossings) cutCrossing[c] = true;
    for (const b of blocks) cutBlock[b] = true;
    removed[s] = true;
    left -= 2;
  }
  return { kept: streets.filter((_, s) => !removed[s]), removed: streets.filter((_, s) => removed[s]) };
}

/** The crossings, row by row from the south-west, and then three points in between for each street. */
function network(
  board: Board,
  streets: readonly Street[],
  place: Place,
): { readonly nodes: Point[]; readonly edges: WorldParts['edges']; readonly streets: NonNullable<WorldParts['streets']>; readonly nodeOn: NodeOn } {
  const { nx, ny } = board;
  const nodes: Point[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) nodes.push(place(i, j));
  const lines: { nodes: number[]; main: boolean }[] = [];
  /** The first point of each street in between, by its first crossing: to the east, and to the north. */
  const first: number[] = [];
  const key = ({ i, j, east }: Street): number => 2 * (j * (nx + 1) + i) + (east ? 0 : 1);
  for (const street of streets) {
    const { i, j, east } = street;
    first[key(street)] = nodes.length;
    const [di, dj] = east ? [1, 0] : [0, 1];
    const between = [0.25, 0.5, 0.75].map((part) => nodes.push(place(i + di * part, j + dj * part)) - 1);
    lines.push({ nodes: [j * (nx + 1) + i, ...between, (j + dj) * (nx + 1) + i + di], main: east && j === mainStreet(board) });
  }
  const edges = lines.flatMap((line) => line.nodes.slice(1).map((b, k) => ({ a: line.nodes[k]!, b })));
  return { nodes, edges, streets: lines, nodeOn: (street, quarter) => first[key(street)]! + quarter - 1 };
}

/**
 * Every square is halved, and each half is cut into lots side by side, with their fronts on the street.
 * Two squares without a street between them are one block. They are halved across that missing street, so
 * no lot has its front there. Other squares are halved along their longer side.
 */
function cutLots(board: Board, [width, height]: Character['block'], removed: readonly Street[]): BoardLot[] {
  const { nx, ny } = board;
  const squares = Array.from({ length: nx * ny }, (_, square) => ({ first: square, eastWest: width >= height }));
  for (const street of removed) {
    const pair = besides(board, street);
    for (const square of pair) squares[square] = { first: Math.min(...pair), eastWest: !street.east };
  }

  /** The number of each block, by its first square. */
  const numbers: number[] = [];
  let blocks = 0;
  return squares.flatMap(({ first, eastWest }, square) => {
    if (first === square) numbers[square] = blocks++;
    const [i, j] = [square % nx, Math.floor(square / nx)];
    const count = Math.max(1, round((eastWest ? width : height) / LOT_WIDTH));
    return Array.from({ length: count }, (_, k) => [k / count, (k + 1) / count] as const).flatMap(([a, b]): BoardLot[] => {
      // Counterclockwise from the front: in the south and the north, or in the west and the east.
      const outlines = eastWest
        ? [[[a, 0], [b, 0], [b, 0.5], [a, 0.5]], [[b, 1], [a, 1], [a, 0.5], [b, 0.5]]] as const
        : [[[0, b], [0, a], [0.5, a], [0.5, b]], [[1, a], [1, b], [0.5, b], [0.5, a]]] as const;
      return outlines.map((outline) => ({ block: numbers[first]!, outline: outline.map(([s, t]) => [i + s, j + t] as const) }));
    });
  });
}
