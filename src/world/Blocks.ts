import type { Rng } from '../core/Random';
import type { Rect, Side } from './City';
import { rectD, rectW } from './City';

export interface LotSpec {
  rect: Rect;
  front: Side;
}

/** Sides of `inner` that the lot rectangle touches (i.e. sides with street access). */
export function streetSides(lot: Rect, inner: Rect, eps = 1e-6): Side[] {
  const s: Side[] = [];
  if (Math.abs(lot.x1 - inner.x1) < eps) s.push(0);
  if (Math.abs(lot.z1 - inner.z1) < eps) s.push(1);
  if (Math.abs(lot.x0 - inner.x0) < eps) s.push(2);
  if (Math.abs(lot.z0 - inner.z0) < eps) s.push(3);
  return s;
}

function splitWeights(rng: Rng, k: number, jitter: number): number[] {
  const w = Array.from({ length: k }, () => rng.range(1 - jitter, 1 + jitter));
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / sum);
}

/**
 * nx × nz grid of lots. Only lots that touch the block edge are returned, so
 * every lot has street access (with nx, nz ≤ 2 that is all of them).
 */
export function gridLots(inner: Rect, nx: number, nz: number, rng: Rng, jitter = 0.12): LotSpec[] {
  const wx = splitWeights(rng, nx, jitter);
  const wz = splitWeights(rng, nz, jitter);
  const out: LotSpec[] = [];
  let x = inner.x0;
  for (let a = 0; a < nx; a++) {
    const x1 = a === nx - 1 ? inner.x1 : x + rectW(inner) * (wx[a] as number);
    let z = inner.z0;
    for (let b = 0; b < nz; b++) {
      const z1 = b === nz - 1 ? inner.z1 : z + rectD(inner) * (wz[b] as number);
      const rect = { x0: x, z0: z, x1, z1 };
      const sides = streetSides(rect, inner);
      if (sides.length > 0) out.push({ rect, front: rng.pick(sides) });
      z = z1;
    }
    x = x1;
  }
  return out;
}

/**
 * Lots in a ring along all four streets, `depth` deep, each about `frontage`
 * wide. Returns the lots and the leftover courtyard in the middle (or null).
 */
export function perimeterLots(
  inner: Rect,
  depth: number,
  frontage: number,
  rng: Rng,
  jitter = 0.1,
): { lots: LotSpec[]; courtyard: Rect | null } {
  const W = rectW(inner);
  const D = rectD(inner);
  const dz = Math.min(depth, D / 2);
  const dx = Math.min(depth, W / 2);
  const lots: LotSpec[] = [];
  const strip = (len: number, place: (t0: number, t1: number) => Rect, front: Side) => {
    const k = Math.max(1, Math.round(len / frontage));
    const w = splitWeights(rng, k, jitter);
    let t = 0;
    for (let i = 0; i < k; i++) {
      const t1 = i === k - 1 ? 1 : t + (w[i] as number);
      lots.push({ rect: place(t, t1), front });
      t = t1;
    }
  };
  // North (−z) and south (+z) strips span the full width.
  strip(W, (a, b) => ({ x0: inner.x0 + W * a, x1: inner.x0 + W * b, z0: inner.z0, z1: inner.z0 + dz }), 3);
  strip(W, (a, b) => ({ x0: inner.x0 + W * a, x1: inner.x0 + W * b, z0: inner.z1 - dz, z1: inner.z1 }), 1);
  // West and east strips fill between them.
  const midLen = D - 2 * dz;
  if (midLen > 1) {
    const z0 = inner.z0 + dz;
    strip(midLen, (a, b) => ({ x0: inner.x0, x1: inner.x0 + dx, z0: z0 + midLen * a, z1: z0 + midLen * b }), 2);
    strip(midLen, (a, b) => ({ x0: inner.x1 - dx, x1: inner.x1, z0: z0 + midLen * a, z1: z0 + midLen * b }), 0);
  }
  const cw = W - 2 * dx;
  const cd = D - 2 * dz;
  const courtyard = cw > 1 && cd > 1 ? { x0: inner.x0 + dx, z0: inner.z0 + dz, x1: inner.x1 - dx, z1: inner.z1 - dz } : null;
  return { lots, courtyard };
}

/** Split a rect into two halves across its longer axis at fraction t; returns [first, second]. */
export function splitRect(r: Rect, t: number, alongX: boolean): [Rect, Rect] {
  if (alongX) {
    const x = r.x0 + rectW(r) * t;
    return [
      { ...r, x1: x },
      { ...r, x0: x },
    ];
  }
  const z = r.z0 + rectD(r) * t;
  return [
    { ...r, z1: z },
    { ...r, z0: z },
  ];
}
