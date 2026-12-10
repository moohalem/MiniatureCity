import { Rng, valueNoise2 } from '../core/Random';
import type { BlockKind, District } from './City';

export type SpecialUse = 'hospital' | 'police' | 'fire';

export interface ZoningPlan {
  bx: number;
  bz: number;
  /** Indexed by block id = j * bx + i. */
  district: District[];
  kind: BlockKind[];
  specials: Map<number, SpecialUse>;
  /** Normalised distance from the city's centre of gravity (0 = centre). */
  centrality: number[];
}

/**
 * Assigns a district and block use to every block. Downtown forms around a
 * jittered centre, a commercial ring surrounds it, residential fills the
 * rest, and an industrial belt hugs one edge of the city.
 */
export function planZoning(bx: number, bz: number, rng: Rng, parkRatio: number): ZoningPlan {
  const n = bx * bz;
  const id = (i: number, j: number) => j * bx + i;
  const cx = (bx - 1) / 2 + rng.range(-0.6, 0.6);
  const cz = (bz - 1) / 2 + rng.range(-0.6, 0.6);
  const maxD = Math.hypot(bx / 2, bz / 2);
  const nseed = rng.int(0, 0x7fffffff);
  const centrality: number[] = [];
  for (let j = 0; j < bz; j++) {
    for (let i = 0; i < bx; i++) {
      const d = Math.hypot(i - cx, j - cz) / maxD + (valueNoise2(nseed, i * 0.55, j * 0.55) - 0.5) * 0.22;
      centrality.push(Math.max(0, d));
    }
  }
  const order = [...Array(n).keys()].sort((a, b) => (centrality[a] as number) - (centrality[b] as number));
  const district: District[] = new Array<District>(n).fill('residential');
  const nDown = Math.max(2, Math.round(n * 0.12));
  const nComm = Math.max(2, Math.round(n * 0.3));
  order.forEach((b, rank) => {
    district[b] = rank < nDown ? 'downtown' : rank < nDown + nComm ? 'commercial' : 'residential';
  });

  // Industrial belt along one edge, away from downtown.
  if (n >= 9) {
    const side = rng.int(0, 3);
    const alongX = side === 1 || side === 3; // belt runs along an x-edge (north/south)
    const len = alongX ? bx : bz;
    const depth = Math.min(alongX ? bz : bx, len >= 6 ? 2 : 1);
    const span = Math.max(2, Math.round(len * rng.range(0.45, 0.6)));
    const start = rng.int(0, len - span);
    for (let a = start; a < start + span; a++) {
      for (let k = 0; k < depth; k++) {
        const i = alongX ? a : side === 0 ? bx - 1 - k : k;
        const j = alongX ? (side === 1 ? bz - 1 - k : k) : a;
        const b = id(i, j);
        if (district[b] !== 'downtown') district[b] = 'industrial';
      }
    }
  }

  const kind: BlockKind[] = new Array<BlockKind>(n).fill('buildings');
  const specials = new Map<number, SpecialUse>();
  const ij = (b: number) => [b % bx, Math.floor(b / bx)] as const;
  const dist = (a: number, b: number) => {
    const [ai, aj] = ij(a);
    const [bi, bj] = ij(b);
    return Math.hypot(ai - bi, aj - bj);
  };
  const free = (b: number) => kind[b] === 'buildings' && !specials.has(b);

  // Civic plaza (town hall) in the heart of downtown.
  const downtown = order.filter((b) => district[b] === 'downtown');
  const civic = downtown[Math.min(1, downtown.length - 1)];
  if (civic !== undefined) kind[civic] = 'civic-plaza';

  // Parks: a central one near downtown, the rest spread out and not touching each other.
  const parkCount = Math.max(1, Math.round(n * parkRatio));
  const parkable = order.filter((b) => district[b] === 'commercial' || district[b] === 'residential');
  const parks: number[] = [];
  const central = parkable[0];
  if (central !== undefined && parkCount > 0) {
    kind[central] = 'park';
    parks.push(central);
  }
  for (const b of rng.shuffle([...parkable])) {
    if (parks.length >= parkCount) break;
    if (!free(b) || parks.some((p) => dist(p, b) < 1.5)) continue;
    kind[b] = 'park';
    parks.push(b);
  }

  // School on a whole residential block, roughly mid-way out.
  const resid = order.filter((b) => district[b] === 'residential' && free(b));
  const school = resid[Math.floor(resid.length * 0.35)];
  if (school !== undefined) kind[school] = 'school';

  // Services spread across commercial blocks (residential as a fallback).
  const pool = [
    ...rng.shuffle(order.filter((b) => district[b] === 'commercial' && free(b))),
    ...rng.shuffle(order.filter((b) => district[b] === 'residential' && free(b))),
  ];
  const placed: number[] = [];
  for (const use of ['hospital', 'fire', 'police'] as const) {
    let best = -1;
    let bestScore = -Infinity;
    for (const b of pool) {
      if (!free(b)) continue;
      const spread = placed.length ? Math.min(...placed.map((p) => dist(p, b))) : 0;
      const score = spread + (district[b] === 'commercial' ? 2 : 0) - (centrality[b] as number) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = b;
      }
    }
    if (best >= 0) {
      specials.set(best, use);
      placed.push(best);
    }
  }

  return { bx, bz, district, kind, specials, centrality };
}
