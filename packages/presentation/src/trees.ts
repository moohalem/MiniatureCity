/** The trees of Version 1, as triangles. Leaves are cut out of a texture. One unit is 3 m, and the trunk stands at the origin. */
import { chance } from './geometry.js';
import { SPECIES } from './types.js';

type V = readonly [number, number, number];

/** What `aPart` says about a corner. */
export const PART = { bark: 0, birch: 1, leaf: 2, needle: 3 } as const;

export interface TreeShape {
  /** Three numbers for each corner: where it is, its normal, and its place in the texture with how light it is. */
  readonly position: number[];
  readonly normal: number[];
  readonly texture: number[];
  /** One number for each corner. */
  readonly part: number[];
}

const add = (a: V, b: V, times = 1): V => [a[0] + b[0] * times, a[1] + b[1] * times, a[2] + b[2] * times];
const times = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: V): V => times(a, 1 / (Math.hypot(...a) || 1));
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixed = (a: V, b: V, t: number): V => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const QUAD = [0, 1, 2, 0, 2, 3] as const;
/** The corners of a bunch of leaves that is cut out of a texture, and of a solid one. */
const [SQUARE, KITE] = [[[-1, -1], [1, -1], [1, 1], [-1, 1]], [[-0.95, -0.1], [0, -0.75], [0.8, 0.1], [0.1, 0.85]]] as const;

class Growing implements TreeShape {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly texture: number[] = [];
  readonly part: number[] = [];
  #n: number;

  constructor(seed: number) {
    this.#n = seed * 100_000;
  }

  between(a: number, b: number): number {
    return mix(a, b, chance(this.#n++));
  }

  direction(): V {
    const [y, a] = [this.between(-1, 1), this.between(0, 2 * Math.PI)];
    const flat = Math.sqrt(1 - y * y);
    return [Math.cos(a) * flat, y, Math.sin(a) * flat];
  }

  corner(position: V, normal: V, texture: V, part: number): void {
    this.position.push(...position);
    this.normal.push(...normal);
    this.texture.push(...texture);
    this.part.push(part);
  }

  /** A trunk or a branch along a path. */
  tube(path: readonly V[], radii: readonly number[], sides: number, part: number, light = 1): void {
    const rings = path.map((p, i) => {
      const ahead = unit(add(path[Math.min(i + 1, path.length - 1)]!, path[Math.max(i - 1, 0)]!, -1));
      const s = unit(cross(ahead, Math.abs(ahead[0]) > 0.8 ? [0, 0, 1] : [1, 0, 0]));
      const t = cross(ahead, s);
      return Array.from({ length: sides + 1 }, (_, k) => {
        const a = (k / sides) * Math.PI * 2;
        const normal = add(times(s, Math.cos(a)), t, Math.sin(a));
        return { p: add(p, normal, radii[i]!), normal, texture: [k / sides, p[1] * 1.6 + i * 0.1, light] as V };
      });
    });
    for (let i = 1; i < rings.length; i++) {
      for (let k = 0; k < sides; k++) {
        const [low, high] = [rings[i - 1]!, rings[i]!];
        const four = [low[k]!, low[k + 1]!, high[k + 1]!, high[k]!] as const;
        for (const q of QUAD) this.corner(four[q].p, four[q].normal, four[q].texture, part);
      }
    }
  }

  /** A square with a bunch of leaves on it. */
  leaves(centre: V, facing: V, size: number, normal: V, light: number, solid = false): void {
    const s = unit(cross(facing, this.direction()));
    const t = cross(unit(facing), s);
    const four = (solid ? KITE : SQUARE).map(([a, b]) => ({ p: add(add(centre, s, (a * size) / 2), t, (b * size) / 2), texture: [a / 2 + 0.5, b / 2 + 0.5, light] as V }));
    for (const q of QUAD) this.corner(four[q]!.p, normal, four[q]!.texture, PART.leaf);
  }
}

interface Broadleaf {
  /** The middle of the crown, and how far it goes to the side and up. */
  readonly middle: number;
  readonly wide: number;
  readonly high: number;
  /** Where the first branches leave the trunk. */
  readonly fork: number;
  /** The crown is made of this many balls of leaves. */
  readonly lobes: number;
  readonly lobe: number;
  readonly bunches: number;
  readonly bunch: number;
  readonly trunk: number;
  readonly birch?: boolean;
  /** The leaves are not cut out, so a bunch is a little smaller. */
  readonly solid?: boolean;
  /** Only a few large bunches of leaves on a plain trunk, for a tree that is a few pixels high. */
  readonly tiny?: boolean;
}

function broadleaf(o: Broadleaf, seed: number, far: boolean): TreeShape {
  const tree = new Growing(seed);
  const bark = o.birch === true ? PART.birch : PART.bark;
  const top: V = [tree.between(-0.04, 0.04), o.middle, tree.between(-0.04, 0.04)];
  const trunkAt = (t: number): V => [top[0] * t * t + Math.sin(t * 4 + seed) * 0.018 * t, mix(-0.02, o.middle + o.high * 0.3, t), top[2] * t * t + Math.cos(t * 3 + seed) * 0.018 * t];
  const steps = o.tiny === true ? [0, 1] : far ? [0, 0.4, 1] : [0, 0.04, 0.12, 0.3, 0.5, 0.75, 1];
  tree.tube(steps.map(trunkAt), steps.map((t) => o.trunk * (1 - 0.75 * t) * (1 + 0.7 * Math.exp(-t * 28))), o.tiny === true ? 3 : far ? 5 : 9, bark);

  const lobes: { readonly at: V; readonly radius: number }[] = [];
  for (let k = 0; k < o.lobes; k++) {
    const up = 1 - ((k + 0.5) / o.lobes) * 1.62;
    const [flat, a, out] = [Math.sqrt(Math.max(0, 1 - up * up)), k * 2.39996 + seed, tree.between(0.56, 0.74)];
    lobes.push({ at: add(top, [Math.cos(a) * flat * o.wide, up * o.high, Math.sin(a) * flat * o.wide], out), radius: o.lobe * tree.between(0.82, 1.18) });
  }
  for (const { at, radius } of o.tiny === true ? [] : lobes) {
    const from = trunkAt(Math.min(0.95, Math.max(0.3, mix(o.fork, at[1] - 0.12, 0.55) / (o.middle + o.high * 0.3))));
    const bend = add(mixed(from, at, 0.5), [0, -0.05, 0]);
    if (far) tree.tube([from, at], [o.trunk * 0.4, 0.006], 3, bark, 0.7);
    else {
      tree.tube([from, bend, at], [o.trunk * 0.42, o.trunk * 0.28, 0.008], 5, bark, 0.7);
      for (let k = 0; k < 3; k++) tree.tube([mixed(bend, at, tree.between(0.3, 1)), add(at, tree.direction(), radius * 0.85)], [0.009, 0.003], 3, bark, 0.7);
    }
  }
  lobes.push({ at: top, radius: o.lobe });
  const [count, size] = [Math.round(o.bunches * (far ? 0.3 : 1)), o.bunch * (far ? 1.7 : 1)];
  for (const lobe of lobes) {
    for (let k = 0; k < count; k++) {
      const out = tree.direction();
      const p = add(lobe.at, out, lobe.radius * tree.between(0.62, 1.06));
      // Nobody sees the leaves inside of another ball.
      if (lobes.some((other) => other !== lobe && Math.hypot(...add(p, other.at, -1)) < other.radius * 0.62)) continue;
      const e: V = [(p[0] - top[0]) / o.wide, (p[1] - top[1]) / o.high, (p[2] - top[2]) / o.wide];
      const normal = unit([out[0] * 0.55 + e[0] * 0.7, out[1] * 0.55 + e[1] * 0.7 + 0.2, out[2] * 0.55 + e[2] * 0.7]);
      // Darker inside of the crown and below.
      const light = (0.6 + 0.4 * smooth(0.35, 1.05, Math.hypot(...e))) * (0.88 + 0.12 * Math.min(1, Math.max(0, e[1] + 0.5))) * (0.9 + 0.1 * out[1]);
      tree.leaves(p, add(out, tree.direction(), 0.8), size * tree.between(0.8, 1.2), normal, light, o.solid);
    }
  }
  return tree;
}

function fir(layers: number, seed: number, far: boolean, solid = false, tiny = false): TreeShape {
  const tree = new Growing(seed);
  const [height, lowest, wide, droop] = [2.1, 0.26, 0.52, 0.5];
  tree.tube([[0, -0.02, 0], [0, 0.06, 0], [0.01, height * 0.5, 0], [0, height * 0.97, 0]], [0.075, 0.05, 0.03, 0.004], tiny ? 3 : far ? 5 : 9, PART.bark, 0.75);
  const count = Math.round(layers * (far ? 0.5 : 1));
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const y = mix(lowest, height * 0.965, t ** 0.92);
    const branches = Math.round(mix(11, 5, t) * (tiny ? 0.45 : far ? 0.7 : 1));
    const turn = tree.between(0, 6.28);
    for (let k = 0; k < branches; k++) {
      const a = turn + (k / branches) * 2 * Math.PI + tree.between(-0.22, 0.22);
      const length = (wide * (1 - t) ** 0.82 + 0.055) * tree.between(0.82, 1.14);
      const [c, s, from] = [Math.cos(a), Math.sin(a), y + tree.between(-0.035, 0.035)];
      const at = (u: number): V => [c * length * u, from + length * u * mix(-0.12, 0.55, t * t) - droop * length * u * u * (1 - t * 0.7) + droop * length * 0.35 * u ** 3, s * length * u];
      const width = (length * 0.5 + 0.04) * (tiny ? 2.2 : far ? 1.25 : 1) * (solid ? 0.7 : 1);
      for (const roll of far ? [0.25] : [-0.5, 0.5]) {
        const side: V = [-s * Math.cos(roll), Math.sin(roll), c * Math.cos(roll)];
        const steps = far ? [0, 1] : [0, 0.5, 1];
        for (let q = 1; q < steps.length; q++) {
          const [near, end] = [steps[q - 1]!, steps[q]!];
          const four = ([[near, -1], [end, -1], [end, 1], [near, 1]] as const).map(([u, h]) => ({
            p: add(at(u), side, (h * width) / 2),
            normal: unit([c * 0.75 + side[0] * h * 0.3, 0.55 + 0.3 * t, s * 0.75 + side[2] * h * 0.3]),
            texture: [u * 0.98 + 0.01, h / 2 + 0.5, (0.34 + 0.66 * u ** 0.8) * (0.8 + 0.2 * t)] as V,
          }));
          for (const g of QUAD) tree.corner(four[g]!.p, four[g]!.normal, four[g]!.texture, PART.needle);
        }
      }
    }
  }
  return tree;
}

const OAK: Broadleaf = { middle: 1, wide: 0.56, high: 0.46, fork: 0.42, lobes: 11, lobe: 0.235, bunches: 34, bunch: 0.2, trunk: 0.062 };
const MAPLE: Broadleaf = { middle: 1.06, wide: 0.44, high: 0.6, fork: 0.4, lobes: 11, lobe: 0.215, bunches: 34, bunch: 0.19, trunk: 0.052 };
const BIRCH: Broadleaf = { middle: 1.16, wide: 0.36, high: 0.66, fork: 0.5, lobes: 12, lobe: 0.165, bunches: 24, bunch: 0.165, trunk: 0.036, birch: true };

/** The same tree for near, a little further away, across the street, far away, and from above the whole city. */
const levelsOf = (o: Broadleaf, seed: number): readonly TreeShape[] => [
  broadleaf(o, seed, false),
  broadleaf(o, seed, true),
  broadleaf({ ...o, bunches: 50, bunch: o.bunch * 0.85, solid: true }, seed, true),
  broadleaf({ ...o, bunches: 18, bunch: o.bunch * 1.5, lobes: 7, lobe: o.lobe * 1.2, solid: true }, seed, true),
  broadleaf({ ...o, bunches: 10, bunch: o.bunch * 2, lobes: 4, lobe: o.lobe * 1.5, solid: true, tiny: true }, seed, true),
];

type Colour = readonly [number, number, number];
const GREEN: readonly Colour[] = [[0.25, 0.36, 0.12], [0.3, 0.42, 0.14], [0.21, 0.33, 0.13], [0.36, 0.44, 0.15]];

/** By the index of the species. */
export const speciesShapes = (): readonly { readonly levels: readonly TreeShape[]; readonly colours: readonly Colour[] }[] => {
  const list: { levels: readonly TreeShape[]; colours: readonly Colour[] }[] = [];
  list[SPECIES.oak] = { levels: levelsOf(OAK, 11), colours: GREEN };
  list[SPECIES.maple] = { levels: levelsOf(MAPLE, 5), colours: GREEN };
  list[SPECIES.autumn] = { levels: levelsOf(MAPLE, 8), colours: [[0.62, 0.36, 0.1], [0.6, 0.24, 0.09], [0.66, 0.48, 0.12]] };
  list[SPECIES.birch] = { levels: levelsOf(BIRCH, 3), colours: [[0.4, 0.5, 0.17], [0.34, 0.46, 0.16], [0.66, 0.54, 0.14]] };
  list[SPECIES.fir] = { levels: [fir(21, 4, false), fir(21, 4, true), fir(21, 4, true, true), fir(12, 4, true, true), fir(10, 4, true, true, true)], colours: [[0.13, 0.25, 0.14], [0.16, 0.28, 0.15], [0.14, 0.27, 0.19]] };
  return list;
};
