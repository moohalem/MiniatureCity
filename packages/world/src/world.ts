/**
 * The immutable world of a city (PHASE_1_ARCHITECTURE.md §5.2, ADR-031): a pedestrian graph,
 * facilities, at most one bus route, and the building lots and streets of a generated city. `createWorld` validates plain parts, copies them into private arrays
 * and hashes them; everything else reads the result through `WorldView`.
 */
import { DetMap, err, KernelError, ok, requireRange, xxhash32, type Result } from '@cityscape/kernel';

export const CAPACITY_ROLES = Object.freeze(['staff', 'visitor', 'resident', 'student'] as const);
export type CapacityRole = (typeof CAPACITY_ROLES)[number];

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Plain construction input. Ids are array positions; positions are in metres. */
export interface WorldParts {
  /** Pedestrian nodes. */
  readonly nodes: readonly Point[];
  /** Straight, two-way pedestrian edges between nodes. */
  readonly edges: readonly { readonly a: number; readonly b: number }[];
  readonly facilities: readonly {
    /** Facility type id. `worldgen` checks that the type exists in the data pack. */
    readonly type: number;
    /** Outline, drawn on the map only. The last point joins back to the first. */
    readonly footprint: readonly Point[];
    /** Pedestrian nodes where people go in and out. */
    readonly entrances: readonly number[];
    /** People the facility holds, per role. */
    readonly capacity: Readonly<Record<CapacityRole, number>>;
  }[];
  /** A world without a route has no bus. */
  readonly route?: {
    /** The line the bus drives. A looping route repeats its first point at the end. */
    readonly path: readonly Point[];
    /** `at`: index of the stop's point in `path`; `node`: the pedestrian node at the same place. */
    readonly stops: readonly { readonly at: number; readonly node: number }[];
  };
  /** The land that can be built on. The authored district has none. */
  readonly lots?: readonly {
    /** The number of the block that the lot is part of. All lots of a block together are the block. */
    readonly block: number;
    /** The last point joins back to the first. The side between the first two points is the front, on a street. */
    readonly outline: readonly Point[];
  }[];
  /** The streets that cars use, both ways, from crossing to crossing (PHASE_4_PLAN.md §4.1). They cover all edges. A world without streets has no cars. */
  readonly streets?: readonly {
    /** Pedestrian nodes in order. The first and the last one are crossings, the others are not. */
    readonly nodes: readonly number[];
    readonly main: boolean;
  }[];
}

/** One reason why parts were refused. `path` locates it, e.g. `facilities[3].entrances[0]`. */
export interface WorldIssue {
  readonly path: string;
  readonly message: string;
}

const MAX_U32 = 0xffff_ffff;
const NO_ROUTE: NonNullable<WorldParts['route']> = { path: [], stops: [] };

const isCount = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= MAX_U32;
const samePlace = (p: Point, q: Point): boolean => p.x === q.x && p.y === q.y;

function distance(p: Point, q: Point): number {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Twice the signed area enclosed by `points`. */
function doubleArea(points: readonly Point[]): number {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length] as Point;
    sum += p.x * q.y - q.x * p.y;
  });
  return sum;
}

/** For each node, the nodes one edge away, in edge order. */
function neighboursOf(nodeCount: number, edges: WorldParts['edges']): number[][] {
  const out: number[][] = Array.from({ length: nodeCount }, () => []);
  for (const { a, b } of edges) {
    out[a]?.push(b);
    out[b]?.push(a);
  }
  return out;
}

/** Element `i` of `a`; throws unless `i` is a valid index. */
function at(a: Float64Array | Uint32Array, i: number, what: string): number {
  const v = a[i];
  if (v === undefined) throw new KernelError('range', `no ${what} ${i}`);
  return v;
}

/**
 * Read-only view of a world. Its arrays are private at run time and no member returns one, so a
 * world cannot change after `createWorld`. An index out of range throws `KernelError('range')`.
 */
class WorldView {
  // Rows of varying length (neighbours, entrances, footprints) are stored end to end: row `r` is
  // [start[r], start[r + 1]) of its data arrays.
  readonly #nodeX: Float64Array;
  readonly #nodeY: Float64Array;
  readonly #neighbourStart: Uint32Array;
  readonly #neighbour: Uint32Array;
  readonly #edgeLength: Float64Array;
  readonly #type: Uint32Array;
  /** `CAPACITY_ROLES.length` values per facility. */
  readonly #capacity: Uint32Array;
  readonly #entranceStart: Uint32Array;
  readonly #entrance: Uint32Array;
  readonly #footprintStart: Uint32Array;
  readonly #footprintX: Float64Array;
  readonly #footprintY: Float64Array;
  readonly #routeX: Float64Array;
  readonly #routeY: Float64Array;
  /** Distance along the route at each path point. */
  readonly #routeDistance: Float64Array;
  readonly #stopAt: Uint32Array;
  readonly #stopNode: Uint32Array;
  readonly #lotBlock: Uint32Array;
  readonly #lotStart: Uint32Array;
  readonly #lotX: Float64Array;
  readonly #lotY: Float64Array;
  /** 1 for a main street, 0 for another one. */
  readonly #streetMain: Uint32Array;
  readonly #streetStart: Uint32Array;
  readonly #streetNode: Uint32Array;
  readonly #hash: number;

  /** `parts` must be valid: only `createWorld` calls this. */
  constructor({ nodes, edges, facilities, route = NO_ROUTE, lots = [], streets = [] }: WorldParts) {
    const starts = (rows: readonly (readonly unknown[])[]): Uint32Array => {
      const out = new Uint32Array(rows.length + 1);
      rows.forEach((row, r) => (out[r + 1] = (out[r] as number) + row.length));
      return out;
    };
    const neighbours = neighboursOf(nodes.length, edges);
    this.#nodeX = Float64Array.from(nodes, (p) => p.x);
    this.#nodeY = Float64Array.from(nodes, (p) => p.y);
    this.#neighbourStart = starts(neighbours);
    this.#neighbour = Uint32Array.from(neighbours.flat());
    this.#edgeLength = Float64Array.from(neighbours.flatMap((row, a) => row.map((b) => distance(nodes[a] as Point, nodes[b] as Point))));

    const entrances = facilities.map((f) => f.entrances);
    const footprints = facilities.map((f) => f.footprint);
    this.#type = Uint32Array.from(facilities, (f) => f.type);
    this.#capacity = Uint32Array.from(facilities.flatMap((f) => CAPACITY_ROLES.map((role) => f.capacity[role])));
    this.#entranceStart = starts(entrances);
    this.#entrance = Uint32Array.from(entrances.flat());
    this.#footprintStart = starts(footprints);
    this.#footprintX = Float64Array.from(footprints.flat(), (p) => p.x);
    this.#footprintY = Float64Array.from(footprints.flat(), (p) => p.y);

    let along = 0;
    this.#routeX = Float64Array.from(route.path, (p) => p.x);
    this.#routeY = Float64Array.from(route.path, (p) => p.y);
    this.#routeDistance = Float64Array.from(route.path, (p, i) => (along += distance(route.path[i - 1] ?? p, p)));
    this.#stopAt = Uint32Array.from(route.stops, (s) => s.at);
    this.#stopNode = Uint32Array.from(route.stops, (s) => s.node);

    const outlines = lots.map((lot) => lot.outline);
    this.#lotBlock = Uint32Array.from(lots, (lot) => lot.block);
    this.#lotStart = starts(outlines);
    this.#lotX = Float64Array.from(outlines.flat(), (p) => p.x);
    this.#lotY = Float64Array.from(outlines.flat(), (p) => p.y);

    const lines = streets.map((street) => street.nodes);
    this.#streetMain = Uint32Array.from(streets, (street) => Number(street.main));
    this.#streetStart = starts(lines);
    this.#streetNode = Uint32Array.from(lines.flat());

    this.#hash = this.computeHash();
  }

  get nodeCount(): number {
    return this.#nodeX.length;
  }
  nodeX(node: number): number {
    return at(this.#nodeX, node, 'node');
  }
  nodeY(node: number): number {
    return at(this.#nodeY, node, 'node');
  }
  /** Visits the nodes one edge away from `node`, in the order the edges were given. */
  forEachNeighbour(node: number, visit: (neighbour: number, length: number) => void): void {
    at(this.#nodeX, node, 'node');
    const end = this.#neighbourStart[node + 1] as number;
    for (let i = this.#neighbourStart[node] as number; i < end; i++) visit(this.#neighbour[i] as number, this.#edgeLength[i] as number);
  }

  get facilityCount(): number {
    return this.#type.length;
  }
  facilityType(facility: number): number {
    return at(this.#type, facility, 'facility');
  }
  capacity(facility: number, role: CapacityRole): number {
    at(this.#type, facility, 'facility');
    const r = CAPACITY_ROLES.indexOf(role);
    requireRange(r >= 0, `no role ${role}`);
    return this.#capacity[facility * CAPACITY_ROLES.length + r] as number;
  }
  entranceCount(facility: number): number {
    return this.#rowLength(this.#entranceStart, facility);
  }
  /** The pedestrian node of the facility's `i`-th entrance. */
  entrance(facility: number, i: number): number {
    return this.#inRow(this.#entrance, this.#entranceStart, facility, i, 'entrance');
  }
  footprintPointCount(facility: number): number {
    return this.#rowLength(this.#footprintStart, facility);
  }
  footprintX(facility: number, i: number): number {
    return this.#inRow(this.#footprintX, this.#footprintStart, facility, i, 'footprint point');
  }
  footprintY(facility: number, i: number): number {
    return this.#inRow(this.#footprintY, this.#footprintStart, facility, i, 'footprint point');
  }

  /** 0 without a route. */
  get routePointCount(): number {
    return this.#routeX.length;
  }
  routeX(point: number): number {
    return at(this.#routeX, point, 'route point');
  }
  routeY(point: number): number {
    return at(this.#routeY, point, 'route point');
  }
  /** Throws without a route. */
  get routeLength(): number {
    return at(this.#routeDistance, this.#routeDistance.length - 1, 'route point');
  }
  /** 0 without a route. */
  get stopCount(): number {
    return this.#stopAt.length;
  }
  /** The pedestrian node where passengers wait. */
  stopNode(stop: number): number {
    return at(this.#stopNode, stop, 'stop');
  }
  /** Distance from the start of the route to the stop, in metres. */
  stopDistance(stop: number): number {
    return this.#routeDistance[at(this.#stopAt, stop, 'stop')] as number;
  }

  /** 0 without lots. */
  get lotCount(): number {
    return this.#lotBlock.length;
  }
  lotBlock(lot: number): number {
    return at(this.#lotBlock, lot, 'lot');
  }
  lotPointCount(lot: number): number {
    at(this.#lotBlock, lot, 'lot');
    return (this.#lotStart[lot + 1] as number) - (this.#lotStart[lot] as number);
  }
  /** Points 0 and 1 are the ends of the front. */
  lotX(lot: number, i: number): number {
    return at(this.#lotX, this.#lotPoint(lot, i), 'lot point');
  }
  lotY(lot: number, i: number): number {
    return at(this.#lotY, this.#lotPoint(lot, i), 'lot point');
  }

  /** 0 without streets for cars. */
  get streetCount(): number {
    return this.#streetMain.length;
  }
  isMainStreet(street: number): boolean {
    return at(this.#streetMain, street, 'street') === 1;
  }
  streetNodeCount(street: number): number {
    at(this.#streetMain, street, 'street');
    return (this.#streetStart[street + 1] as number) - (this.#streetStart[street] as number);
  }
  /** The first and the last one are crossings. */
  streetNode(street: number, i: number): number {
    if (!(i >= 0 && i < this.streetNodeCount(street))) throw new KernelError('range', `no node ${i} in street ${street}`);
    return at(this.#streetNode, (this.#streetStart[street] as number) + i, 'street node');
  }

  /** Hash of the whole world, computed once when it was created. */
  get hash(): number {
    return this.#hash;
  }
  /** Hashes the stored arrays again. Equal to `hash` unless something wrote to them. */
  computeHash(): number {
    const arrays = [
      this.#nodeX, this.#nodeY, this.#neighbourStart, this.#neighbour, this.#edgeLength,
      this.#type, this.#capacity, this.#entranceStart, this.#entrance, this.#footprintStart, this.#footprintX, this.#footprintY,
      this.#routeX, this.#routeY, this.#routeDistance, this.#stopAt, this.#stopNode,
      // Left out of a world without them, so that the district keeps the hash that it had before there were any.
      ...(this.lotCount === 0 ? [] : [this.#lotBlock, this.#lotStart, this.#lotX, this.#lotY]),
      ...(this.streetCount === 0 ? [] : [this.#streetMain, this.#streetStart, this.#streetNode]),
    ];
    return arrays.reduce((h, a) => xxhash32(new Uint8Array(a.buffer), h), 0);
  }

  #lotPoint(lot: number, i: number): number {
    if (!(i >= 0 && i < this.lotPointCount(lot))) throw new KernelError('range', `no point ${i} in lot ${lot}`);
    return (this.#lotStart[lot] as number) + i;
  }

  #rowLength(start: Uint32Array, facility: number): number {
    at(this.#type, facility, 'facility');
    return (start[facility + 1] as number) - (start[facility] as number);
  }

  #inRow(data: Float64Array | Uint32Array, start: Uint32Array, facility: number, i: number, what: string): number {
    if (!(i >= 0 && i < this.#rowLength(start, facility))) throw new KernelError('range', `no ${what} ${i} in facility ${facility}`);
    return at(data, (start[facility] as number) + i, what);
  }
}
export type { WorldView };

/** Builds a world from `parts`, or returns every problem found. Later changes to `parts` have no effect. */
export function createWorld(parts: WorldParts): Result<WorldView, readonly WorldIssue[]> {
  const issues = validate(parts);
  return issues.length > 0 ? err(issues) : ok(new WorldView(parts));
}

function validate({ nodes, edges, facilities, route, lots = [], streets = [] }: WorldParts): WorldIssue[] {
  const issues: WorldIssue[] = [];
  const check = (condition: boolean, path: string, message: string): boolean => {
    if (!condition) issues.push({ path, message });
    return condition;
  };
  const checkPoints = (points: readonly Point[], path: string): boolean =>
    points.map((p, i) => check(Number.isFinite(p.x) && Number.isFinite(p.y), `${path}[${i}]`, 'coordinates must be finite numbers')).every(Boolean);
  const checkOutline = (points: readonly Point[], path: string): void => {
    if (!check(points.length >= 3, path, 'needs at least 3 points') || !checkPoints(points, path)) return;
    points.forEach((p, k) => check(points.findIndex((q) => samePlace(p, q)) === k, `${path}[${k}]`, 'repeats an earlier point'));
    const area = doubleArea(points);
    check(area !== 0 && Number.isFinite(area), path, 'must enclose a finite area above 0');
  };
  const checkNode = (node: number, path: string): boolean => check(isCount(node) && node < nodes.length, path, `no pedestrian node ${node}`);

  const nodesOk = checkPoints(nodes, 'nodes');

  /** The same number for an edge or a pair of nodes in both directions. */
  const pair = (a: number, b: number): number => Math.min(a, b) * nodes.length + Math.max(a, b);
  const seen = new DetMap<number, number>();
  edges.forEach(({ a, b }, i) => {
    const path = `edges[${i}]`;
    const aOk = checkNode(a, `${path}.a`);
    if (!checkNode(b, `${path}.b`) || !aOk) return;
    const length = distance(nodes[a] as Point, nodes[b] as Point);
    if (nodesOk) check(length > 0 && Number.isFinite(length), path, 'the two ends must be different places');
    const key = pair(a, b);
    check(!seen.has(key), path, `same edge as edges[${seen.get(key)}]`);
    if (!seen.has(key)) seen.set(key, i);
  });

  facilities.forEach((f, i) => {
    const path = `facilities[${i}]`;
    check(isCount(f.type), `${path}.type`, 'must be a whole number from 0');
    checkOutline(f.footprint, `${path}.footprint`);
    check(f.entrances.length > 0, `${path}.entrances`, 'needs at least 1 entrance');
    f.entrances.forEach((node, k) => {
      if (checkNode(node, `${path}.entrances[${k}]`)) check(f.entrances.indexOf(node) === k, `${path}.entrances[${k}]`, 'repeats an earlier entrance');
    });
    const rolesOk = CAPACITY_ROLES.map((role) => check(isCount(f.capacity[role]), `${path}.capacity.${role}`, 'must be a whole number from 0')).every(Boolean);
    if (rolesOk) check(CAPACITY_ROLES.some((role) => f.capacity[role] > 0), `${path}.capacity`, 'needs room for at least 1 person');
  });

  if (route !== undefined) checkRoute(route);
  lots.forEach(({ block, outline }, i) => {
    check(isCount(block), `lots[${i}].block`, 'must be a whole number from 0');
    checkOutline(outline, `lots[${i}].outline`);
  });
  if (issues.length === 0) checkConnected(nodes.length, edges, issues);
  if (issues.length === 0 && streets.length > 0) checkStreets();
  return issues;

  /** With good edges, each edge in one street, and only two edges at each node inside a street, no street goes through a crossing. */
  function checkStreets(): void {
    const neighbours = neighboursOf(nodes.length, edges);
    const [used, joined] = [new DetMap<number, number>(), new DetMap<number, number>()];
    streets.forEach((street, i) => {
      const path = `streets[${i}].nodes`;
      const [first, last] = [street.nodes[0], street.nodes.at(-1)];
      if (!street.nodes.map((node, k) => checkNode(node, `${path}[${k}]`)).every(Boolean)) return;
      if (!check(first !== undefined && last !== undefined && first !== last, path, 'must lead from one crossing to another')) return;
      street.nodes.forEach((node, k) => {
        const before = street.nodes[k - 1];
        if (before === undefined) return;
        if (k < street.nodes.length - 1) check(neighbours[node]!.length === 2, `${path}[${k}]`, 'is a crossing in the middle of the street');
        const edge = pair(before, node);
        if (!check(neighbours[before]!.includes(node), `${path}[${k}]`, `no edge from node ${before}`)) return;
        check(!used.has(edge), `${path}[${k}]`, `the edge from node ${before} is already part of streets[${used.get(edge)}]`);
        used.set(edge, i);
      });
      const ends = pair(first!, last!);
      check(!joined.has(ends), path, `joins the same crossings as streets[${joined.get(ends)}]`);
      joined.set(ends, i);
    });
    edges.forEach(({ a, b }, i) => check(used.has(pair(a, b)), `edges[${i}]`, 'is not part of a street'));
  }

  function checkRoute(route: NonNullable<WorldParts['route']>): void {
    const pathOk = checkPoints(route.path, 'route.path');
    check(route.path.length >= 2, 'route.path', 'needs at least 2 points');
    let along = 0;
    route.path.forEach((p, i) => {
      const before = route.path[i - 1];
      if (!pathOk || before === undefined) return;
      // Refuses a repeated point, and a distance too large for a number.
      const next = along + distance(before, p);
      if (check(next > along && Number.isFinite(next), `route.path[${i}]`, 'must be a finite distance further along the route')) along = next;
    });
    check(route.stops.length >= 2, 'route.stops', 'needs at least 2 stops');
    route.stops.forEach(({ at: index, node }, i) => {
      const path = `route.stops[${i}]`;
      const point = route.path[index];
      const place = nodes[node];
      const indexOk = check(point !== undefined, `${path}.at`, `no route point ${index}`);
      const before = route.stops[i - 1];
      if (indexOk && before !== undefined) check(index > before.at, `${path}.at`, 'must come after the stop before it');
      if (checkNode(node, `${path}.node`) && nodesOk && pathOk && point !== undefined && place !== undefined) {
        check(samePlace(point, place), path, 'the route point and the pedestrian node must be the same place');
      }
    });
  }
}

/** Reports the first node that cannot be reached from node 0. */
function checkConnected(nodeCount: number, edges: WorldParts['edges'], issues: WorldIssue[]): void {
  const neighbours = neighboursOf(nodeCount, edges);
  const reached = new Uint8Array(nodeCount);
  const queue = [0];
  reached[0] = 1;
  for (const node of queue) {
    for (const next of neighbours[node] ?? []) {
      if (reached[next] === 0) {
        reached[next] = 1;
        queue.push(next);
      }
    }
  }
  const lost = reached.indexOf(0);
  if (lost >= 0) issues.push({ path: `nodes[${lost}]`, message: 'cannot be reached on foot from node 0' });
}
