/** Builds rounded shapes from rings of points, as Version 1 did. In metres: `x` to the front, `y` up, `z` to the right. */
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Colour } from './batch.js';

export type At = readonly [number, number, number];

/** How a part gets its colour. The first one has its own, and the others get theirs from the thing or from the light (shaders.ts). */
export const PAINT = { own: 0, body: 1, shirt: 2, trousers: 3, skin: 4, hair: 5, glass: 6, headlight: 7, tailLight: 8, cabin: 9 } as const;
/** What turns with the way that something has gone. */
export const JOINT = { none: 0, wheel: 1, leftThigh: 2, rightThigh: 3, leftShin: 4, rightShin: 5, leftArm: 6, rightArm: 7, frontWheel: 8, steeredRearWheel: 9 } as const;

/** Sides that meet at a smaller angle than this look round. As a cosine. */
const CREASE = 0.72;
const circle = (parts: number, point: (cos: number, sin: number) => At): At[] => Array.from({ length: parts }, (_, k) => point(Math.cos((2 * Math.PI * k) / parts), Math.sin((2 * Math.PI * k) / parts)));

interface Side {
  readonly corners: readonly At[];
  readonly normal: At;
  readonly paint: readonly [number, number, number, number];
  /** Where it turns, `x`, `y` and `z`, and what it is. */
  readonly joint: readonly [number, number, number, number];
}

export class Shape {
  readonly #sides: Side[] = [];
  #paint: Side['paint'] = [1, 1, 1, PAINT.own];
  #joint: Side['joint'] = [0, 0, 0, JOINT.none];

  /** All parts from here on have this colour. */
  paint(kind: number, [r, g, b]: Colour = [1, 1, 1]): this {
    this.#paint = [r, g, b, kind];
    return this;
  }

  /** All parts from here on turn around this point. */
  joint(kind: number, x = 0, y = 0, z = 0): this {
    this.#joint = [x, y, z, kind];
    return this;
  }

  /** A triangle that looks away from a point behind it. */
  #triangle(a: At, b: At, c: At, behind: At): void {
    const [u, v] = [b, c].map((p) => p.map((n, i) => n - a[i]!)) as [number[], number[]];
    const normal = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!] as const;
    if (Math.hypot(...normal) < 1e-9) return;
    const out = normal.reduce((sum, n, i) => sum + n * ((a[i]! + b[i]! + c[i]!) / 3 - behind[i]!), 0) >= 0;
    this.#sides.push({ corners: out ? [a, b, c] : [a, c, b], normal: out ? normal : (normal.map((n) => -n) as unknown as At), paint: this.#paint, joint: this.#joint });
  }

  /** A body through rings of points, open or closed at its first and last ring. */
  loft(rings: readonly (readonly At[])[], closed = true): this {
    const middles = rings.map((ring) => [0, 1, 2].map((i) => ring.reduce((sum, p) => sum + p[i]!, 0) / ring.length) as unknown as At);
    for (let i = 0; i + 1 < rings.length; i++) {
      const [one, two] = [rings[i]!, rings[i + 1]!];
      const behind = middles[i]!.map((n, k) => (n + middles[i + 1]![k]!) / 2) as unknown as At;
      one.forEach((a, j) => {
        const k = (j + 1) % one.length;
        this.#triangle(a, one[k]!, two[k]!, behind);
        this.#triangle(a, two[k]!, two[j]!, behind);
      });
    }
    if (!closed) return this;
    for (const [ring, middle, behind] of [[rings[0]!, middles[0]!, middles[1]!], [rings.at(-1)!, middles.at(-1)!, middles.at(-2)!]] as const) ring.forEach((a, j) => this.#triangle(middle, a, ring[(j + 1) % ring.length]!, behind));
    return this;
  }

  box(x: number, y: number, z: number, long: number, high: number, wide: number): this {
    return this.loft([-0.5, 0.5].map((up) => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]): At => [x + (a * long) / 2, y + up * high, z + (b * wide) / 2])));
  }

  /** From the corner `a` to the corner `b`, as thick as `thick`. */
  bar(a: At, b: At, thick: number): this {
    const flat = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) + Math.abs(b[2] - a[2]);
    return this.loft([a, b].map(([x, y, z]) => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([p, q]): At => (flat ? [x + (p * thick) / 2, y, z + (q * thick) / 2] : Math.abs(b[0] - a[0]) > Math.abs(b[2] - a[2]) ? [x, y + (p * thick) / 2, z + (q * thick) / 2] : [x + (p * thick) / 2, y + (q * thick) / 2, z]))));
  }

  /** Rings around a line along `z`, as pairs of radius and `z`. */
  turn(x: number, y: number, rings: readonly (readonly [number, number])[], parts = 14, closed = true): this {
    return this.loft(rings.map(([r, z]) => circle(parts, (c, s) => [x + c * r, y + s * r, z])), closed);
  }

  /** Flat ellipses, one above the other: height, half length, half width, and how far to the front. */
  stack(x: number, z: number, rings: readonly (readonly [number, number, number, number?])[], parts = 8): this {
    return this.loft(rings.map(([y, long, wide, front = 0]) => circle(parts, (c, s) => [x + front + c * long, y, z + s * wide])));
  }

  /** The shape for the graphics chip, `scale` times as large. */
  geometry(scale = 1): BufferGeometry {
    const key = (p: At, { paint, joint }: Side): string => [...p.map((n) => Math.round(n * 1e4)), ...paint, ...joint].join();
    const around = new Map<string, Side[]>();
    for (const side of this.#sides) for (const p of side.corners) around.set(key(p, side), [...(around.get(key(p, side)) ?? []), side]);
    const length = (n: At): number => Math.hypot(...n);
    const [positions, normals, paints, joints]: number[][] = [[], [], [], []];
    for (const side of this.#sides) {
      for (const p of side.corners) {
        const sum = [0, 0, 0];
        for (const { normal } of around.get(key(p, side))!) {
          const cos = normal.reduce((s, n, i) => s + n * side.normal[i]!, 0) / length(normal) / length(side.normal);
          if (cos > CREASE) normal.forEach((n, i) => (sum[i]! += n));
        }
        const all = Math.hypot(...sum);
        positions!.push(...p.map((n) => n * scale));
        normals!.push(...sum.map((n) => n / all));
        paints!.push(...side.paint);
        joints!.push(...side.joint.slice(0, 3).map((n) => n * scale), side.joint[3]);
      }
    }
    const geometry = new BufferGeometry();
    for (const [name, numbers, size] of [['position', positions!, 3], ['normal', normals!, 3], ['aPaint', paints!, 4], ['aJoint', joints!, 4]] as const) geometry.setAttribute(name, new Float32BufferAttribute(numbers, size));
    return mergeVertices(geometry);
  }
}
