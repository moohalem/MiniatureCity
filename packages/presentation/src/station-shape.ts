/** The shapes of the three stations: glass and steel, brick and iron, or wood with a garden on its roof (PHASE_7_PLAN.md §5.3). */
import { BufferGeometry, Float32BufferAttribute } from 'three';
import type { Colour } from './batch.js';
import type { Point } from './geometry.js';
import { KERB } from './pick.js';
import { LOOK } from './shaders.js';
import { BRIDGE_OVER, EDGE, HALF_LONG, heightOn, INNER, LANDING, RUN, SUPPORTS, TOP, WIDE } from './station.js';
import type { Design, Stair, Station } from './types.js';

/** Along the track or the stairs, to the left of that, and up. */
type At = readonly [number, number, number];
type Paint = readonly [Colour, number];

const minus = (a: At, b: At): At => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a: At, n: number): At => [a[0] * n, a[1] * n, a[2] * n];
const plus = (a: At, b: At, n = 1): At => [a[0] + b[0] * n, a[1] + b[1] * n, a[2] + b[2] * n];
const cross = (a: At, b: At): At => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: At): At => times(a, 1 / (Math.hypot(...a) || 1));
const between = (a: At, b: At, part: number): At => plus(times(a, 1 - part), b, part);
const up = (a: At, by: number): At => [a[0], a[1], a[2] + by];
const count = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));

/** The shader reads the light of the lamps on something from the part after the point. */
const lit = ([colour, look]: Paint, light: number): Paint => [colour, look + light];

const DARK: Paint = [[0.16, 0.18, 0.2], LOOK.plain];
const LIGHT: Paint = [[1, 0.86, 0.6], LOOK.shining];
const FACE: Paint = [[0.97, 0.95, 0.88], LOOK.shining];
const YELLOW: Paint = [[0.93, 0.74, 0.16], LOOK.plain];
const WHITE: Paint = [[0.9, 0.91, 0.92], LOOK.plain];
const CONCRETE: Paint = [[0.72, 0.71, 0.68], LOOK.concrete];
const GLASS: Paint = [[0.62, 0.8, 0.88], LOOK.plain];
const [BRICK, STONE, IRON, TILE, CREAM]: readonly Paint[] = [[[0.62, 0.34, 0.26], LOOK.brick], [[0.8, 0.75, 0.65], LOOK.concrete], [[0.1, 0.26, 0.21], LOOK.plain], [[0.56, 0.27, 0.18], LOOK.shingle], [[0.93, 0.88, 0.76], LOOK.plain]] as const;
const [WOOD, DARK_WOOD, GREEN, HEDGE, PALE]: readonly Paint[] = [[[0.8, 0.58, 0.36], LOOK.siding], [[0.6, 0.42, 0.26], LOOK.plain], [[0.33, 0.46, 0.2], LOOK.grass], [[0.22, 0.38, 0.13], LOOK.grass], [[0.88, 0.86, 0.8], LOOK.concrete]] as const;
const FLOWERS: readonly Paint[] = [[[0.72, 0.44, 0.6], LOOK.grass], [[0.85, 0.72, 0.25], LOOK.grass], HEDGE!, HEDGE!];

interface Look {
  readonly step: Paint;
  readonly beam: Paint;
  readonly rail: Paint;
  readonly post: Paint;
  readonly floor: Paint;
  readonly edge: Paint;
  readonly sign: Paint;
  readonly bench: Paint;
}
const LOOKS: Readonly<Record<Design, Look>> = {
  glass: { step: CONCRETE, beam: WHITE, rail: WHITE, post: WHITE, floor: [[0.66, 0.65, 0.62], LOOK.paving], edge: WHITE, sign: [[0.1, 0.32, 0.66], LOOK.plain], bench: [[0.36, 0.4, 0.45], LOOK.plain] },
  brick: { step: STONE!, beam: IRON!, rail: IRON!, post: IRON!, floor: [[0.6, 0.52, 0.44], LOOK.paving], edge: STONE!, sign: [[0.6, 0.12, 0.1], LOOK.plain], bench: WOOD! },
  garden: { step: DARK_WOOD!, beam: WOOD!, rail: WOOD!, post: DARK_WOOD!, floor: [[0.74, 0.62, 0.47], LOOK.concrete], edge: WOOD!, sign: [[0.16, 0.42, 0.24], LOOK.plain], bench: WOOD! },
};

/** Triangles in the scene, from shapes in the frame of a station or of its stairs. */
class Shape {
  readonly #position: number[] = [];
  readonly #normal: number[] = [];
  readonly #colour: number[] = [];
  readonly #look: number[] = [];
  readonly #at: number[] = [];
  #x = 0;
  #y = 0;
  #c = 1;
  #s = 0;

  frame({ x, y }: Point, angle: number): void {
    [this.#x, this.#y, this.#c, this.#s] = [x, y, Math.cos(angle), Math.sin(angle)];
  }

  /** The place on the ground, `u` along and `v` to the left. */
  ground(u: number, v: number): Point {
    return { x: this.#x + this.#c * u - this.#s * v, y: this.#y + this.#s * u + this.#c * v };
  }

  /** Its front is on the side to which the first normal looks. */
  triangle(corners: readonly [At, At, At], normals: readonly [At, At, At], [colour, look]: Paint): void {
    const [a, b, c] = corners;
    const front = cross(minus(b, a), minus(c, a));
    const isRound = front[0] * normals[0][0] + front[1] * normals[0][1] + front[2] * normals[0][2] >= 0;
    const flat = unit(normals[0]);
    const across = Math.hypot(flat[0], flat[1]) || 1;
    for (const i of isRound ? ([0, 1, 2] as const) : ([0, 2, 1] as const)) {
      const [u, v, h] = corners[i];
      const [nu, nv, nh] = unit(normals[i]);
      const { x, y } = this.ground(u, v);
      this.#position.push(x, KERB + h, -y);
      this.#normal.push(this.#c * nu - this.#s * nv, nh, -(this.#s * nu + this.#c * nv));
      this.#colour.push(...colour);
      this.#look.push(look);
      // Where a texture is: along the surface, and up.
      this.#at.push(Math.hypot(flat[0], flat[1]) < 0.3 ? u : (v * flat[0] - u * flat[1]) / across, Math.hypot(flat[0], flat[1]) < 0.3 ? v : h);
    }
  }

  quad(a: At, b: At, c: At, d: At, normal: At | readonly [At, At, At, At], paint: Paint): void {
    const [na, nb, nc, nd] = typeof normal[0] === 'number' ? [normal, normal, normal, normal] as [At, At, At, At] : (normal as readonly [At, At, At, At]);
    this.triangle([a, b, c], [na, nb, nc], paint);
    this.triangle([a, c, d], [na, nc, nd], paint);
  }

  /** A bar with straight sides from `p` to `q`, `wide` to its sides and `thick` up. */
  beam(p: At, q: At, wide: number, thick: number, paint: Paint, above = paint): void {
    const along = unit(minus(q, p));
    const side: At = Math.hypot(along[0], along[1]) < 1e-3 ? [0, 1, 0] : unit([along[1], -along[0], 0]);
    const top = times(cross(side, along), 1);
    const corner = (end: At, i: number, j: number): At => plus(plus(end, side, (i * wide) / 2), top, (j * thick) / 2);
    for (const [normal, i, j, k, l] of [[side, 1, -1, 1, 1], [times(side, -1), -1, -1, -1, 1], [top, -1, 1, 1, 1], [times(top, -1), -1, -1, 1, -1]] as const) this.quad(corner(p, i, j), corner(q, i, j), corner(q, k, l), corner(p, k, l), normal, normal[2] > 0.5 ? above : paint);
    for (const [end, normal] of [[p, times(along, -1)], [q, along]] as const) this.quad(corner(end, -1, -1), corner(end, 1, -1), corner(end, 1, 1), corner(end, -1, 1), normal, paint);
  }

  /** A box with its middle at `u`, `v`, from `h` on. */
  box(u: number, v: number, h: number, [long, wide, high]: At, paint: Paint, above = paint): void {
    this.beam([u - long / 2, v, h + high / 2], [u + long / 2, v, h + high / 2], wide, high, paint, above);
  }

  /** A round bar, or a cone. */
  tube(p: At, q: At, [from, to]: readonly [number, number], paint: Paint, sides = 10): void {
    const along = unit(minus(q, p));
    const one = unit(cross(along, Math.abs(along[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]));
    const two = cross(along, one);
    const ring = count(sides, (i) => plus(times(one, Math.cos((i / sides) * 2 * Math.PI)), two, Math.sin((i / sides) * 2 * Math.PI)));
    ring.forEach((n, i) => {
      const m = ring[(i + 1) % sides]!;
      this.quad(plus(p, n, from), plus(q, n, to), plus(q, m, to), plus(p, m, from), [n, n, m, m], paint);
      this.triangle([q, plus(q, n, to), plus(q, m, to)], [along, along, along], paint);
    });
  }

  /** A curved roof through the points `at(i, j)`, both from 0 to 1. Without `thick`, it is a pane. */
  shell(at: (i: number, j: number) => At, [long, wide]: readonly [number, number], thick: number, above: Paint, below: Paint, edge = above): void {
    const points = count(long + 1, (i) => count(wide + 1, (j) => at(i / long, j / wide)));
    const point = (i: number, j: number): At => points[Math.max(0, Math.min(long, i))]![Math.max(0, Math.min(wide, j))]!;
    const normals = points.map((row, i) => row.map((_, j) => {
      const n = unit(cross(minus(point(i + 1, j), point(i - 1, j)), minus(point(i, j + 1), point(i, j - 1))));
      return n[2] < 0 ? times(n, -1) : n;
    }));
    const lower = points.map((row, i) => row.map((p, j) => plus(p, normals[i]![j]!, -thick)));
    const four = <T>(all: readonly (readonly T[])[], i: number, j: number): [T, T, T, T] => [all[i]![j]!, all[i + 1]![j]!, all[i + 1]![j + 1]!, all[i]![j + 1]!];
    for (let i = 0; i < long; i++) {
      for (let j = 0; j < wide; j++) {
        this.quad(...four(points, i, j), four(normals, i, j), above);
        if (thick > 0) this.quad(...four(lower, i, j), four(normals, i, j).map((n) => times(n, -1)) as [At, At, At, At], below);
      }
      if (thick > 0) for (const [j, next] of [[0, 1], [wide, wide - 1]] as const) this.quad(points[i]![j]!, points[i + 1]![j]!, lower[i + 1]![j]!, lower[i]![j]!, minus(points[i]![j]!, points[i]![next]!), edge);
    }
    if (thick > 0) for (let j = 0; j < wide; j++) for (const [i, next] of [[0, 1], [long, long - 1]] as const) this.quad(points[i]![j]!, points[i]![j + 1]!, lower[i]![j + 1]!, lower[i]![j]!, minus(points[i]![j]!, points[next]![j]!), edge);
  }

  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    for (const [name, numbers, size] of [['position', this.#position, 3], ['normal', this.#normal, 3], ['iCol', this.#colour, 3], ['iMat', this.#look, 1], ['aAt', this.#at, 2]] as const) geometry.setAttribute(name, new Float32BufferAttribute(numbers, size));
    return geometry;
  }
}

/** All stations of a city: what is solid, the glass, and where lamps shine on the ground. */
export function stationShapes(stations: readonly Station[]): { readonly solid: BufferGeometry; readonly glass: BufferGeometry | undefined; readonly lights: readonly Point[] } {
  const [solid, glass] = [new Shape(), new Shape()];
  const lights = stations.flatMap((station) => build(station, solid, glass));
  return { solid: solid.geometry(), glass: stations.some(({ design }) => design === 'glass') ? glass.geometry() : undefined, lights };
}

function build(station: Station, solid: Shape, glass: Shape): Point[] {
  const { design, stairs, pillars, bridge } = station;
  const look = LOOKS[design];
  const under = lit(look.edge, 0.18);
  const floor = lit(look.floor, 0.5);
  const inStation = (): void => {
    for (const shape of [solid, glass]) shape.frame(station, station.angle);
  };

  /** A railing from `p` to `q`. */
  const railing = (p: At, q: At, high = 1.1): void => {
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (long < 0.2) return;
    solid.beam(up(p, high), up(q, high), 0.09, 0.08, look.rail);
    const posts = Math.max(1, Math.round(long / 2));
    for (let i = 0; i <= posts; i++) solid.beam(between(p, q, i / posts), up(between(p, q, i / posts), high), 0.07, 0.07, look.post);
    if (design === 'glass') glass.quad(up(p, 0.1), up(q, 0.1), up(q, high - 0.06), up(p, high - 0.06), [p[1] - q[1], q[0] - p[0], 0], GLASS);
    else if (design === 'garden') for (const h of [0.2, 0.42, 0.64, 0.86]) solid.beam(up(p, h), up(q, h), 0.04, 0.14, look.post);
    else {
      const bars = Math.round(long / 0.3);
      for (let i = 1; i < bars; i++) solid.beam(up(between(p, q, i / bars), 0.12), up(between(p, q, i / bars), high), 0.03, 0.03, look.post);
      solid.beam(up(p, 0.12), up(q, 0.12), 0.05, 0.05, look.rail);
    }
  };

  /** A round sign with a train on it, at the foot of the stairs. */
  const sign = (u: number, h: number, size: number): void => {
    for (const side of [-1, 1]) {
      solid.tube([u, 0, h], [u + side * 0.07, 0, h], [size, size], look.sign, 20);
      const plate = (left: number, high: number, wide: number, tall: number, far: number, paint: Paint): void => {
        const at = (i: number, j: number): At => [u + side * far, (left + (i * wide) / 2) * size, h + (high + (j * tall) / 2) * size];
        solid.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), [side, 0, 0], paint);
      };
      plate(0, 0.08, 0.9, 0.95, 0.085, FACE);
      plate(0, 0.24, 0.7, 0.36, 0.1, look.sign);
      for (const left of [-1, 1]) {
        plate(left * 0.26, -0.2, 0.16, 0.16, 0.1, look.sign);
        plate(left * 0.3, -0.58, 0.14, 0.22, 0.085, FACE);
      }
    }
  };
  /** It looks to one side of the track. */
  const clock = (u: number, v: number, h: number, size: number, side: number): void => {
    solid.tube([u, v, h], [u, v + side * 0.14, h], [size * 1.14, size * 1.14], design === 'glass' ? DARK : IRON!, 24);
    solid.tube([u, v + side * 0.14, h], [u, v + side * 0.17, h], [size, size], FACE, 24);
    const front = v + side * 0.2;
    solid.beam([u, front, h], [u, front, h + size * 0.8], 0.06 * size + 0.03, 0.02, DARK);
    solid.beam([u, front, h], [u + size * 0.5, front, h + size * 0.2], 0.07 * size + 0.03, 0.02, DARK);
    for (let i = 0; i < 12; i++) {
      const [s, c] = [Math.sin((i * Math.PI) / 6) * size, Math.cos((i * Math.PI) / 6) * size];
      solid.beam([u + s * 0.8, front, h + c * 0.8], [u + s * 0.95, front, h + c * 0.95], 0.04 * size + 0.015, 0.02, DARK);
    }
  };
  /** Two clocks that hang above a platform. */
  const hangingClocks = (u: number, side: number, h: number, size: number, from: number): void => {
    for (const way of [-1, 1]) clock(u, side * 3.4, h, size, way);
    solid.beam([u, side * 3.4, h + size], [u, side * 3.4, from], 0.06, 0.06, DARK);
  };

  const doorOn = (side: number): number => stairs.find((stair) => stair.side === side)?.u ?? Infinity;
  /** From where to where the platforms go. */
  const [begin, end] = [bridge === -1 ? -BRIDGE_OVER.to : -HALF_LONG, bridge === 1 ? BRIDGE_OVER.to : HALF_LONG];

  function platforms(): void {
    const [middle, long] = [(begin + end) / 2, end - begin];
    solid.box(middle, 0, 8.05, [long, 3.8, 0.12], lit(look.edge, 0.12));
    for (const side of [-1, 1]) {
      solid.box(middle, (side * (INNER + EDGE)) / 2, TOP - 0.45, [long, EDGE - INNER, 0.45], under, floor);
      solid.box(middle, side * (INNER + 0.32), TOP, [long, 0.28, 0.02], YELLOW);
      solid.box(middle, side * (EDGE - 0.05), TOP - 0.75, [long, 0.22, 0.85], lit(look.edge, 0.1));
      for (let u = -30; u <= 30; u += 5) solid.beam([u, side * 1.9, 8.2], [u, side * (EDGE - 0.3), TOP - 0.6], 0.22, 0.3, look.beam);
      solid.box(middle, side * (EDGE - 0.9), TOP - 0.52, [long - 2, 0.16, 0.06], LIGHT);
      const door = doorOn(side);
      const [v, h] = [side * (EDGE - 0.12), TOP + 0.1];
      if (door === Infinity) railing([begin, v, h], [end, v, h], 1.15);
      else {
        railing([begin, v, h], [door - 1.1, v, h], 1.15);
        railing([door + 1.1, v, h], [end, v, h], 1.15);
      }
      for (const u of [begin, end]) railing([u, side * INNER, TOP], [u, side * EDGE, TOP]);
      for (const u of [-24, -15, -6, 6, 15, 24]) {
        if (Math.abs(u - door) < 2.6) continue;
        solid.box(u, side * (EDGE - 0.6), TOP + 0.42, [2.2, 0.5, 0.07], look.bench);
        solid.box(u, side * (EDGE - 0.33), TOP + 0.6, [2.2, 0.06, 0.4], look.bench);
        for (const leg of [-0.8, 0.8]) solid.box(u + leg, side * (EDGE - 0.6), TOP, [0.08, 0.4, 0.42], look.post);
      }
    }
  }

  /** Over the train, from one platform to the other. */
  function bridgeOver(way: -1 | 1): void {
    const { from, stairs: long, to, up: high } = BRIDGE_OVER;
    const [wide, steps] = [1.3, 20];
    for (const side of [-1, 1]) {
      const v = side * (EDGE - 0.2 - wide / 2);
      const at = (part: number, left: number, over = 0): At => [way * (from + long * part), v + left, TOP + high * part + over];
      for (let i = 0; i < steps; i++) solid.box(way * (from + ((i + 0.5) * long) / steps), v, TOP + ((i + 1) * high) / steps - 0.08, [long / steps + 0.05, wide, 0.09], lit(look.step, 0.35));
      for (const left of [-wide / 2, wide / 2]) {
        solid.beam(at(0, left, -0.05), at(1, left, -0.05), 0.1, 0.34, look.beam);
        railing(at(0, left, 0.05), at(1, left, 0.05), 1.05);
      }
      for (const u of [from + long + 0.1, to - 0.1]) solid.beam([way * u, side * (EDGE - 0.3), TOP], [way * u, side * (EDGE - 0.3), TOP + high], 0.24, 0.24, look.post);
    }
    const [middle, deep] = [way * ((from + long + to) / 2), to - from - long];
    solid.box(middle, 0, TOP + high - 0.35, [deep, 2 * EDGE - 0.4, 0.35], under, floor);
    railing([way * to, -EDGE + 0.2, TOP + high], [way * to, EDGE - 0.2, TOP + high]);
    railing([way * (from + long), -EDGE + 0.2 + wide, TOP + high], [way * (from + long), EDGE - 0.2 - wide, TOP + high]);
    for (const side of [-1, 1]) railing([way * (from + long), side * (EDGE - 0.2), TOP + high], [way * to, side * (EDGE - 0.2), TOP + high]);
  }

  function pillar(u: number, v: number): void {
    // Beside the track, it carries a beam below the whole station.
    const isBeside = Math.abs(v) > 0.3;
    if (design === 'glass') {
      solid.tube([u, v, 0], [u, v, 0.5], [0.85, 0.85], CONCRETE, 16);
      solid.tube([u, v, 0], [u, v, isBeside ? 7.6 : 4.2], [0.6, 0.48], WHITE, 16);
      if (isBeside) solid.box(u, 0, 7.5, [0.9, 9.4, 0.55], WHITE);
      else {
        for (const side of [-1, 1]) solid.tube([u, 0, 4], [u, side * 3.9, 9.2], [0.4, 0.2], WHITE, 12);
        solid.box(u, 0, 7.4, [0.8, 5.4, 0.35], WHITE);
      }
    } else if (design === 'brick') {
      solid.box(u, v, 0, [1.7, 1.7, 0.9], STONE!);
      solid.box(u, v, 0.9, [1.4, 1.4, isBeside ? 5.9 : 5.4], BRICK!);
      solid.box(u, v, isBeside ? 6.8 : 6.3, [1.8, 1.8, 0.4], STONE!);
      solid.box(u, 0, isBeside ? 7.2 : 6.7, [1.2, isBeside ? 9.6 : 3.8, 0.9], IRON!);
      if (!isBeside) for (const side of [-1, 1]) arch(6, (t) => [u, side * (0.8 + 3.9 * (1 - Math.cos(t))), 6 + 3.2 * Math.sin(t)], 0.3, 0.22);
    } else {
      solid.tube([u, v, 0], [u, v, 4], [0.68, 0.52], PALE!, 14);
      for (const along of [-2.4, 2.4]) for (const left of [-3.6, 3.6]) solid.tube([u, v, 3.7], [u + along, isBeside ? left * 1.1 : left, 9.3], [0.36, 0.2], WOOD!, 10);
      if (!isBeside) solid.box(u, 0, 7.6, [1, 3.4, 0.5], PALE!);
      solid.tube([u, v, 0], [u, v, 0.45], [0.85, 0.85], PALE!, 16);
      solid.tube([u, v, 0.45], [u, v, 0.95], [0.8, 0.68], HEDGE!, 12);
    }
  }
  /** A quarter of a round bow of iron. */
  function arch(pieces: number, at: (turn: number) => At, wide: number, thick: number): void {
    for (let i = 0; i < pieces; i++) solid.beam(at((i * Math.PI) / 2 / pieces), at(((i + 1) * Math.PI) / 2 / pieces), wide, thick, IRON!);
  }

  /** A vault of glass over both platforms. */
  function glassRoof(): void {
    const [half, high, long] = [5.45, 5.9, 27];
    const bow = (part: number, more = 0): readonly [number, number] => [-(half + more) * Math.cos(Math.PI * part), TOP - 0.3 + (high + more) * Math.sin(Math.PI * part) ** 0.8];
    for (let u = -long; u <= long; u += 6) for (let j = 0; j < 18; j++) solid.beam([u, ...bow(j / 18)], [u, ...bow((j + 1) / 18)], 0.24, 0.34, lit(WHITE, 0.45));
    for (const part of [0.17, 0.3, 0.42, 0.58, 0.7, 0.83]) solid.beam([-long, ...bow(part)], [long, ...bow(part)], 0.12, 0.14, lit(WHITE, 0.4));
    const piece = (from: number, to: number) => (i: number, j: number): At => [(2 * i - 1) * (long + 0.8), ...bow(from + (to - from) * j, 0.12)];
    solid.shell(piece(0.42, 0.58), [1, 5], 0.12, WHITE, lit(WHITE, 0.6));
    for (const [from, to] of [[0.13, 0.42], [0.58, 0.87]] as const) glass.shell(piece(from, to), [1, 7], 0, GLASS, GLASS);
    for (const v of [-0.9, 0.9]) solid.box(0, v, TOP + high - 0.72, [2 * long, 0.18, 0.08], LIGHT);
    for (const side of [-1, 1]) {
      hangingClocks(4, side, TOP + 3.1, 0.42, TOP + 4.8);
      for (const u of [-18, 18]) {
        solid.box(u, side * 3.4, TOP + 2.7, [3.2, 0.14, 0.55], look.sign);
        solid.box(u, side * 3.4, TOP + 2.88, [2.4, 0.18, 0.18], FACE);
        for (const edge of [-1.3, 1.3]) solid.beam([u + edge, side * 3.4, TOP + 3.2], [u + edge, side * 3.4, TOP + 4.9], 0.05, 0.05, DARK);
      }
    }
  }

  /** For each platform a roof of tiles on iron pillars, and a gable of brick with a clock. */
  function tiledRoof(): void {
    const [long, middle, half, low, high] = [25, 3.55, 2.15, TOP + 3.2, 1.35];
    for (const side of [-1, 1]) {
      const v = side * middle;
      for (const way of [-1, 1]) {
        const slope = [[-long, v + way * half, low], [long, v + way * half, low], [long, v, low + high], [-long, v, low + high]] as const;
        solid.quad(...slope, [0, way * high, half], TILE!);
        solid.quad(...(slope.map((p) => up(p, -0.14)) as [At, At, At, At]), [0, -way * high, -half], lit(CREAM!, 0.7));
        const n: At = [way, 0, 0];
        solid.triangle([[way * long, v - half, low], [way * long, v + half, low], [way * long, v, low + high]], [n, n, n], CREAM!);
        solid.box(0, v + way * half, low - 0.3, [2 * long, 0.08, 0.32], IRON!);
        for (let u = -long + 0.25; u < long; u += 0.5) solid.beam([u, v + way * half, low - 0.28], [u, v + way * half, low - 0.5], 0.09, 0.3, CREAM!);
      }
      solid.box(0, v, low + high - 0.05, [2 * long + 0.2, 0.22, 0.16], IRON!);
      for (let u = -24; u <= 24; u += 6) {
        const post = side * (middle + 0.75);
        solid.tube([u, post, TOP], [u, post, TOP + 0.5], [0.17, 0.14], IRON!, 8);
        solid.tube([u, post, TOP + 0.5], [u, post, low], [0.09, 0.09], IRON!, 8);
        for (const [du, dv] of [[1.3, 0], [-1.3, 0], [0, -side * 2]] as const) arch(4, (t) => [u + du * (1 - Math.cos(t)), post + dv * (1 - Math.cos(t)), low - 1.2 + 1.1 * Math.sin(t)], 0.07, 0.07);
      }
      for (let u = -21; u <= 21; u += 6) {
        const lamp = side * (middle - 0.6);
        solid.beam([u, lamp, low + 0.4], [u, lamp, low - 0.55], 0.04, 0.04, IRON!);
        solid.tube([u, lamp, low - 0.55], [u, lamp, low - 0.7], [0.12, 0.22], IRON!);
        solid.tube([u, lamp, low - 0.7], [u, lamp, low - 1], [0.2, 0.14], LIGHT);
      }
      const [wide, foot] = [2.6, low + 0.2];
      const [top, front, out]: [number, number, At] = [foot + 2.5, side * (EDGE + 0.45), [0, side, 0]];
      solid.box(0, side * (EDGE + 0.2), low - 0.5, [2 * wide, 0.5, 0.75], BRICK!);
      solid.triangle([[-wide, front, foot], [wide, front, foot], [0, front, top]], [out, out, out], BRICK!);
      for (const way of [-1, 1]) {
        const before = side * (EDGE + 0.65);
        const slope = [[way * (wide + 0.35), before, foot - 0.33], [0, before, top + 0.05], [0, v, top + 0.05], [way * (wide + 0.35), v, foot - 0.33]] as const;
        solid.quad(...slope, [way * 2.5, 0, wide], TILE!);
        solid.quad(...(slope.map((p) => up(p, -0.12)) as [At, At, At, At]), [-way * 2.5, 0, -wide], CREAM!);
        solid.beam(up(slope[0], -0.06), up(slope[1], -0.06), 0.1, 0.28, CREAM!);
        solid.box(way * (wide - 0.3), side * (EDGE - 0.02), TOP, [0.55, 0.6, low - TOP - 0.4], BRICK!);
      }
      solid.box(0, side * (EDGE + 0.42), low - 0.55, [2 * wide + 0.3, 0.25, 0.2], STONE!);
      clock(0, front, foot + 0.85, 0.72, side);
      for (let u = -HALF_LONG; u < HALF_LONG; u += 1.55) for (const [from, to] of [[TOP - 0.72, TOP + 0.02], [TOP + 0.02, TOP - 0.72]] as const) solid.beam([u, side * (EDGE + 0.09), from], [u + 1.55, side * (EDGE + 0.09), to], 0.03, 0.09, IRON!);
    }
  }

  /** For each platform a wing of wood that rises to the street and swings up and down along it, with a garden on top. */
  function gardenRoof(): void {
    const long = 28;
    for (const side of [-1, 1]) {
      const wing = (more: number, from = 0, to = 1) => (i: number, j: number): At => {
        const part = from + (to - from) * j;
        return [(2 * i - 1) * long, side * (1.75 + part * 4.9), TOP + 3.35 + 0.55 * Math.cos((2 * i - 1) * Math.PI * 1.5) + 1.15 * part ** 2 + more];
      };
      const garden = wing(0.16, 0.08, 0.92);
      solid.shell(wing(0), [36, 6], 0.3, WOOD!, lit(WOOD!, 0.75));
      solid.shell((i, j) => garden(0.012 + i * 0.976, j), [36, 5], 0.16, GREEN!, GREEN!, HEDGE!);
      for (let i = 0; i < 26; i++) {
        const p = wing(0.1, 0.08, 0.92)(0.04 + ((i * 0.618) % 1) * 0.92, 0.15 + ((i * 0.377) % 1) * 0.65);
        const size = 0.3 + ((i * 7) % 5) * 0.07;
        solid.tube(p, up(p, size * 1.1), [size, size * 0.55], FLOWERS[i % 4]!, 7);
      }
      for (let u = -24; u <= 24; u += 6) for (const along of [-1.5, 1.5]) {
        const i = (u + along + long) / (2 * long);
        solid.beam([u, side * 4.3, TOP], wing(-0.3)(i, 0.72), 0.17, 0.2, DARK_WOOD!);
        solid.beam([u, side * 4.3, TOP + 1.7], wing(-0.3)(i, 0.12), 0.12, 0.15, DARK_WOOD!);
      }
      for (let i = 0; i < 18; i++) {
        const p = wing(-0.36)((i + 0.5) / 18, 0.4);
        solid.tube(p, up(p, -0.1), [0.17, 0.17], LIGHT, 8);
      }
      for (let u = -29.5; u <= 29.5; u += 3) {
        if (Math.abs(u - doorOn(side)) < 2.7) continue;
        solid.box(u, side * (EDGE + 0.3), TOP - 0.45, [2.6, 0.5, 0.5], DARK_WOOD!);
        solid.box(u, side * (EDGE + 0.32), TOP + 0.05, [2.5, 0.52, 0.45 + 0.15 * Math.sin(u * 3)], HEDGE!);
        for (let i = 0; i < 3; i++) solid.box(u - 0.8 + i * 0.8, side * (EDGE + 0.5), TOP - 0.15 - ((Math.abs(Math.round(u * 2)) + i * 5) % 3) * 0.14, [0.5, 0.3, 0.5], HEDGE!);
      }
      hangingClocks(2, side, TOP + 2.7, 0.4, TOP + 4);
    }
  }

  function stairsDown({ side, top, way, u, v }: Stair): Point {
    const [from, to] = [EDGE - 0.05, v + 0.2];
    solid.box(u, (side * (from + to)) / 2, TOP - 0.4, [2.1, to - from, 0.4], lit(look.edge, 0.2), lit(look.floor, 0.45));
    if (v - 1 - EDGE > 0.6) for (const edge of [-1.05, 1.05]) railing([u + edge, side * EDGE, TOP], [u + edge, side * (v - 0.95), TOP]);
    /** The direction from the top of the stairs to the platform, seen along the stairs. */
    const [px, py] = [station.x + Math.cos(station.angle) * u - Math.sin(station.angle) * side * from - top.x, station.y + Math.sin(station.angle) * u + Math.cos(station.angle) * side * from - top.y];
    const door = unit([px * Math.cos(way) + py * Math.sin(way) + 1, py * Math.cos(way) - px * Math.sin(way), 0]);
    for (const shape of [solid, glass]) shape.frame(top, way);
    const [flight, half, steps] = [(RUN - LANDING) / 2, WIDE / 2, 26];
    solid.box(-1, 0, TOP - 0.4, [2, WIDE + 0.1, 0.4], lit(look.edge, 0.2), lit(look.floor, 0.45));
    solid.box(flight + LANDING / 2, 0, TOP / 2 - 0.3, [LANDING, WIDE + 0.1, 0.3], lit(look.edge, 0.2), lit(look.floor, 0.4));
    for (const begins of [0, flight + LANDING]) {
      const [high, low] = [heightOn(begins), heightOn(begins + flight)];
      for (let i = 0; i < steps; i++) solid.box(begins + ((i + 0.5) * flight) / steps, 0, high + ((i + 1) * (low - high)) / steps - 0.06, [flight / steps + 0.05, WIDE, 0.1], lit(look.step, 0.35));
      for (const edge of [-half, half]) {
        solid.beam([begins, edge, high - 0.12], [begins + flight, edge, low - 0.1], 0.1, 0.42, lit(look.beam, 0.1));
        railing([begins, edge, high + 0.05], [begins + flight, edge, low + 0.05], 1.05);
      }
      if (design !== 'glass') solid.quad([begins, -half, high - 0.32], [begins + flight, -half, low - 0.32], [begins + flight, half, low - 0.32], [begins, half, high - 0.32], [-0.5, 0, -1], lit(look.beam, 0.2));
    }
    for (const edge of [-half, half]) railing([flight, edge, TOP / 2], [flight + LANDING, edge, TOP / 2], 1.05);
    // Around the landing at the top, but not on the way to the platform.
    for (const [p, q, n] of [[[-2, -half, TOP], [-2, half, TOP], [-1, 0, 0]], [[-2, -half, TOP], [0, -half, TOP], [0, -1, 0]], [[-2, half, TOP], [0, half, TOP], [0, 1, 0]]] as const) if (n[0] * door[0] + n[1] * door[1] < 0.6) railing(p, q);
    for (const at of SUPPORTS) {
      const high = heightOn(at) - 0.35;
      if (design === 'brick') {
        solid.box(at, 0, 0, [1.15, WIDE, 0.6], STONE!);
        solid.box(at, 0, 0.6, [1, WIDE - 0.1, high - 0.85], BRICK!);
        solid.box(at, 0, high - 0.25, [1.15, WIDE, 0.25], STONE!);
      } else for (const edge of [-0.6, 0.6]) {
        if (design === 'glass') solid.tube([at, edge, 0], [at, edge, high], [0.11, 0.11], WHITE);
        else solid.beam([at, edge, 0], [at, edge, high], 0.24, 0.24, DARK_WOOD!);
      }
    }
    overStairs();
    const spot = solid.ground(RUN + 1.5, 0);
    inStation();
    return spot;
  }

  /** The roof over the stairs, in the style of the station. */
  function overStairs(): void {
    const half = WIDE / 2;
    const breaks = [-2, 0, 2.4, 4.9, 7.3, 8.7, 11.1, 13.5, RUN];
    if (design === 'glass') {
      const bow = (far: number, part: number): At => [far, -(half + 0.05) * Math.cos(Math.PI * part), heightOn(far) + 2.1 + 0.75 * Math.sin(Math.PI * part)];
      breaks.forEach((far, i) => {
        for (const part of [0, 1]) solid.beam([far, (2 * part - 1) * half, heightOn(far)], bow(far, part), 0.08, 0.1, WHITE);
        for (let j = 0; j < 8; j++) solid.beam(bow(far, j / 8), bow(far, (j + 1) / 8), 0.09, 0.1, lit(WHITE, 0.4));
        if (i === 0) return;
        const before = breaks[i - 1]!;
        for (let j = 0; j < 8; j++) glass.quad(bow(before, j / 8), bow(far, j / 8), bow(far, (j + 1) / 8), bow(before, (j + 1) / 8), [0, -Math.cos((Math.PI * (j + 0.5)) / 8), Math.sin((Math.PI * (j + 0.5)) / 8)], GLASS);
        for (const part of [0, 0.5, 1]) solid.beam(bow(before, part), bow(far, part), 0.08, 0.08, part === 0.5 ? LIGHT : WHITE);
      });
      sign(RUN + 0.35, 3.5, 0.62);
    } else if (design === 'brick') {
      const edges = [-2, 0, 7.3, 8.7, RUN + 0.5];
      const at = (far: number, side: number, more = 0): At => [far, side * (half + 0.05), heightOn(far) + 2.45 + more + (side === 0 ? 0.75 : 0)];
      for (let i = 1; i < edges.length; i++) for (const side of [-1, 1]) {
        const [p, q] = [edges[i - 1]!, edges[i]!];
        solid.quad(at(p, side), at(q, side), at(q, 0), at(p, 0), [0.2, side * 0.6, 1], TILE!);
        solid.quad(at(p, side, -0.1), at(q, side, -0.1), at(q, 0, -0.1), at(p, 0, -0.1), [-0.2, -side * 0.6, -1], lit(CREAM!, 0.6));
        solid.beam(at(p, side, -0.08), at(q, side, -0.08), 0.06, 0.26, IRON!);
      }
      for (const far of breaks.slice(0, -1)) for (const edge of [-half, half]) solid.beam([far, edge, heightOn(far)], [far, edge, heightOn(far) + 2.5], 0.09, 0.09, IRON!);
      for (const edge of [-half + 0.13, half - 0.13]) {
        solid.box(RUN + 0.1, edge, 0, [0.42, 0.36, 2.7], BRICK!);
        solid.box(RUN + 0.1, edge, 2.7, [0.5, 0.38, 0.16], STONE!);
        solid.tube([RUN + 0.1, edge, 2.86], [RUN + 0.1, edge, 3.25], [0.13, 0.17], LIGHT, 8);
      }
      const n: At = [1, 0, 0];
      solid.triangle([at(RUN + 0.51, -1), at(RUN + 0.51, 1), at(RUN + 0.51, 0)], [n, n, n], CREAM!);
      sign(RUN + 0.55, 3.55, 0.55);
    } else {
      solid.shell((i, j) => {
        const far = -2.3 + i * (RUN + 3);
        return [far, (2 * j - 1) * (half + 0.05), (heightOn(far - 0.8) + heightOn(far) + heightOn(far + 0.8)) / 3 + 2.55 + 0.25 * (2 * j - 1) ** 2];
      }, [30, 4], 0.14, GREEN!, lit(WOOD!, 0.7), WOOD!);
      for (const far of breaks) for (const edge of [-half, half]) solid.beam([far, edge, heightOn(far)], [far, edge, heightOn(far) + 2.6], 0.12, 0.12, DARK_WOOD!);
      for (const far of [1.2, 3.8, 6.2, 9.9, 12.3, 14.8]) solid.tube([far, 0, heightOn(far) + 2.5], [far, 0, heightOn(far) + 2.4], [0.14, 0.14], LIGHT, 8);
      sign(RUN + 0.8, 3.5, 0.58);
    }
  }

  inStation();
  platforms();
  if (bridge !== undefined) bridgeOver(bridge);
  ({ glass: glassRoof, brick: tiledRoof, garden: gardenRoof })[design]();
  for (const { u, v } of pillars) pillar(u, v);
  const feet = stairs.map(stairsDown);
  return [...feet, ...[-24, -8, 8, 24].map((u) => solid.ground(u, 0))];
}
