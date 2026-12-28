/**
 * Keeps people out of each other and out of vehicles (PHASE_7_PLAN.md §5.1). The simulation says where somebody is, and this says how far beside that they
 * walk or stand in the picture. Pure functions; everything is in metres and ms, and nothing here goes back to the simulation.
 */
import type { Point } from './geometry.js';

/** Whoever is nearer than this to somebody else steps aside. Their middles are then at least `BODY` apart, so that they do not touch. */
export const [SPACE, BODY] = [0.62, 0.4];
/** Metres for each ms: how fast people step aside, and how fast they come back. */
const [STEP, BACK] = [0.001, 0.0006];
/** How far somebody can be to the side of their place, and before or behind it. The middle of the pavement is 1.5 m from both of its edges. */
export const [ASIDE_ROOM, ROOM] = [1.25, 1.1];
/** People in the same row stand closer. */
const ROW_SPACE = 0.48;
/** Whoever waits and is further than this from their place in the rows goes past the others in them. */
const FAR = 1.5;
/** Somebody waits at most so long for a vehicle, in ms. With the steps back that they take meanwhile, they are at most `BEHIND` metres behind their place. */
export const PATIENCE = 1900;
const BEHIND = 3;
/** Metres for each ms. */
const WALKS = 0.00135;
/** So near somebody comes to a vehicle, and so far they look ahead for one. */
const [CLEAR, AHEAD] = [0.45, 0.8];
/** How fast somebody begins to step aside and stops again, in ms. */
const EASE = 150;

/** Somebody who can step aside, alone or with their family. */
export interface Walker {
  /** Where the simulation has them, a little later if they waited for a vehicle. */
  place: Point;
  /** The direction of their way. */
  heading: number;
  walks: boolean;
  /** Of somebody at a red light: in how many ms they begin to walk. */
  starts: number;
  /** Where they like to be, seen from their place. */
  goal: Point;
  /** How far they can be to each side, before and behind their place: less next to a door. */
  aside: number;
  before: number;
  behind: number;
  /** The front of the house that their way comes from or goes to: a point on it, and the direction away from it. */
  wall: (Point & { readonly away: number }) | undefined;
  /** Everybody who walks together, seen from the first one of them. */
  family: readonly Point[];
  /** Who waits in the same rows. They stand close to each other. */
  queue: string | undefined;
  /** Seen from their place: where they are, and how fast that changes, in metres for each ms. */
  off: Point;
  pushed: Point;
  /** How long they have waited for vehicles and not made up for it yet, in ms. */
  late: number;
}

/** The space that a vehicle takes: a rectangle on the street. */
export interface Vehicle extends Point {
  readonly angle: number;
  readonly long: number;
  readonly wide: number;
  readonly moves: boolean;
}

/** What is near to a point, by squares. */
export class Grid<T> {
  readonly #cells = new Map<number, T[]>();
  readonly #size: number;
  /** Where the squares are that have something in them. */
  readonly #edges = { west: Infinity, east: -Infinity, south: Infinity, north: -Infinity };

  constructor(size: number) {
    this.#size = size;
  }

  add({ x, y }: Point, thing: T): void {
    const edges = this.#edges;
    const i = Math.floor(x / this.#size);
    const j = Math.floor(y / this.#size);
    edges.west = Math.min(edges.west, i);
    edges.east = Math.max(edges.east, i);
    edges.south = Math.min(edges.south, j);
    edges.north = Math.max(edges.north, j);
    const key = keyOf(i, j);
    const cell = this.#cells.get(key);
    if (cell === undefined) this.#cells.set(key, [thing]);
    else cell.push(thing);
  }

  get isEmpty(): boolean {
    return this.#cells.size === 0;
  }

  /** Everything in a square around `p`, and a little more. */
  near({ x, y }: Point, reach: number): readonly T[] {
    const found: T[] = [];
    const [size, cells, edges] = [this.#size, this.#cells, this.#edges];
    const [west, east] = [Math.max(edges.west, Math.floor((x - reach) / size)), Math.min(edges.east, Math.floor((x + reach) / size))];
    const [south, north] = [Math.max(edges.south, Math.floor((y - reach) / size)), Math.min(edges.north, Math.floor((y + reach) / size))];
    for (let i = west; i <= east; i++) {
      for (let j = south; j <= north; j++) {
        const cell = cells.get(keyOf(i, j));
        if (cell !== undefined) for (const thing of cell) found.push(thing);
      }
    }
    return found;
  }
}

const keyOf = (i: number, j: number): number => (i + 100_000) * 200_000 + j + 100_000;

/** Seen from a vehicle: how far `p` is before its middle, and to its left. */
export function seenFrom({ x, y, angle }: Vehicle, p: Point): { readonly along: number; readonly left: number } {
  const [dx, dy, c, s] = [p.x - x, p.y - y, Math.cos(angle), Math.sin(angle)];
  return { along: dx * c + dy * s, left: dy * c - dx * s };
}

/** How far `p` is from a vehicle, seen along or across it. Below 0, it is inside. */
export const outOf = (vehicle: Vehicle, p: Point): number => {
  const { along, left } = seenFrom(vehicle, p);
  return Math.max(Math.abs(along) - vehicle.long / 2, Math.abs(left) - vehicle.wide / 2);
};

export const isIn = (vehicle: Vehicle, p: Point, room: number): boolean => outOf(vehicle, p) < room;

/** `off`, but not nearer to the wall than half a body, or than the way itself. */
export function outOfWall({ place, wall }: Walker, off: Point): Point {
  if (wall === undefined) return off;
  const [nx, ny] = [Math.cos(wall.away), Math.sin(wall.away)];
  const line = (place.x - wall.x) * nx + (place.y - wall.y) * ny;
  const into = Math.min(line, BODY / 2) - line - off.x * nx - off.y * ny;
  return into > 0 ? { x: off.x + nx * into, y: off.y + ny * into } : off;
}

/** Moves everybody a little, as far as they come in `passed` ms. */
export function keepApart(walkers: readonly Walker[], vehicles: Grid<Vehicle>, passed: number): void {
  if (passed <= 0) return;
  const bodies = new Grid<{ readonly walker: Walker; readonly x: number; readonly y: number; readonly i: number }>(1);
  const all = walkers.map((walker, i) => {
    const [x, y] = [walker.place.x + walker.off.x, walker.place.y + walker.off.y];
    return walker.family.map((beside) => {
      const body = { walker, x: x + beside.x, y: y + beside.y, i };
      bodies.add(body, body);
      return body;
    });
  });
  const next = walkers.map((walker, i) => {
    const { off, goal, heading, walks } = walker;
    const [c, s] = [Math.cos(heading), Math.sin(heading)];
    let [x, y, isPushed, stops] = [0, 0, false, false];
    /** Where they like to go, if nobody stands there. */
    let [bx, by] = [goal.x - off.x, goal.y - off.y];
    const far = Math.hypot(bx, by);
    const back = Math.min(far / 400, BACK);
    [bx, by] = far > 0.02 ? [(bx / far) * back, (by / far) * back] : [0, 0];
    for (const body of all[i]!) {
      for (const other of bodies.near(body, SPACE + 0.1)) {
        if (other.walker === walker) continue;
        const isSameRow = walker.queue !== undefined && other.walker.queue === walker.queue;
        const comesPast = isSameRow && !walks && far > FAR;
        const space = isSameRow ? ROW_SPACE : SPACE;
        let [dx, dy] = [body.x - other.x, body.y - other.y];
        let d = Math.hypot(dx, dy);
        if (d >= space + 0.1) continue;
        // In exactly the same place, each one goes to another side.
        if (d < 0.01) [dx, dy, d] = [i < other.i ? -s : s, i < other.i ? c : -c, 1];
        else [dx, dy] = [dx / d, dy / d];
        // Whoever meets somebody face to face goes to the right.
        const ahead = walks && other.walker.walks && Math.cos(other.walker.heading - heading) < -0.7 ? -(dx * c + dy * s) : 0;
        if (ahead > 0.7) [dx, dy] = [dx + s * ahead, dy - c * ahead];
        // They do not come back into somebody. Only on the way to their place in the rows, they come past the others.
        const into = bx * dx + by * dy;
        if (into < 0 && !comesPast) [bx, by] = [bx - dx * into, by - dy * into];
        if (d >= space && d !== 1) continue;
        // Whoever waits in a row makes less room than who walks past.
        const share = isSameRow ? (comesPast ? 0.1 : 0.25) : walker.queue !== undefined ? 0.25 : other.walker.queue !== undefined ? 1 : 0.6;
        const push = d === 1 ? 0.3 : (space - d) * share;
        [x, y, isPushed] = [x + dx * push, y + dy * push, true];
      }
    }
    if (!vehicles.isEmpty) for (const body of all[i]!) {
      for (const vehicle of vehicles.near(body, 8)) {
        const isInside = isIn(vehicle, body, CLEAR);
        if (isInside || isIn(vehicle, body, CLEAR + 0.1)) {
          // Out of its way over the nearest edge, but not along before one that moves, and not back into it because of somebody else.
          const { along, left } = seenFrom(vehicle, body);
          const [deep, long] = [vehicle.wide / 2 + CLEAR - Math.abs(left), vehicle.long / 2 + CLEAR - Math.abs(along)];
          const angle = deep < long || (vehicle.moves && along > 0) ? vehicle.angle + (left >= 0 ? Math.PI / 2 : -Math.PI / 2) : vehicle.angle + (along >= 0 ? 0 : Math.PI);
          const [ox, oy] = [Math.cos(angle), Math.sin(angle)];
          const into = x * ox + y * oy - Math.max(0, vehicle.moves && along > 0 ? deep : Math.min(deep, long));
          if (into < 0) [x, y, isPushed] = [x - ox * into, y - oy * into, true];
          if (walks && outOf(vehicle, { x: body.x + c * 0.3, y: body.y + s * 0.3 }) < outOf(vehicle, body) - 0.1) stops = true;
          const comes = bx * ox + by * oy;
          if (comes < 0) [bx, by] = [bx - ox * comes, by - oy * comes];
        }
        if (!isInside && walks && isIn(vehicle, { x: body.x + c * AHEAD, y: body.y + s * AHEAD }, CLEAR)) {
          stops = true;
          // Meanwhile, they go to the side where they come past it, if there is one within their room.
          const left = off.y * c - off.x * s;
          const way = [0.2, -0.2, 0.5, -0.5, 0.9, -0.9, 1.4, -1.4, 2, -2].find((far) => Math.abs(left + far) <= walker.aside && !isIn(vehicle, { x: body.x + c * AHEAD - s * far, y: body.y + s * AHEAD + c * far }, CLEAR));
          if (way !== undefined) [x, y, bx, by, isPushed] = [x - s * way, y + c * way, 0, 0, true];
        }
      }
    }
    // Within a moment, but not faster than somebody can step aside.
    let [vx, vy] = isPushed ? [x / 200 + bx, y / 200 + by] : [bx, by];
    const speed = Math.hypot(vx, vy);
    if (speed > STEP) [vx, vy] = [(vx * STEP) / speed, (vy * STEP) / speed];
    const ease = 1 - Math.exp(-passed / EASE);
    const pushed = { x: walker.pushed.x + (vx - walker.pushed.x) * ease, y: walker.pushed.y + (vy - walker.pushed.y) * ease };
    // Not over the edge of the pavement, and not into the wall beside a door.
    const [ox, oy] = [off.x + pushed.x * passed, off.y + pushed.y * passed];
    const [along, left] = [ox * c + oy * s, oy * c - ox * s];
    const [a, l] = [Math.max(-Math.min(walker.behind, BEHIND - walker.late * WALKS), Math.min(walker.before, along)), Math.max(-walker.aside, Math.min(walker.aside, left))];
    const to = outOfWall(walker, { x: a * c - l * s, y: a * s + l * c });
    // Around a corner, the room is another one. They go there step by step, too.
    const [mx, my] = [to.x - off.x, to.y - off.y];
    const part = Math.min(1, (STEP * passed) / Math.max(1e-9, Math.hypot(mx, my)));
    return { off: { x: off.x + mx * part, y: off.y + my * part }, pushed, stops };
  });
  next.forEach(({ off, pushed, stops }, i) => {
    const walker = walkers[i]!;
    [walker.off, walker.pushed] = [off, pushed];
    walker.late = stops && walker.late < PATIENCE ? Math.min(PATIENCE, walker.late + passed) : Math.max(0, walker.late - (stops ? 0 : passed / 2));
  });
}
