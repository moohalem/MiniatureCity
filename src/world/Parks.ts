import type { Rng } from '../core/Random';
import type { Primitive, Prop, Rect, RGB, Tree, Walkway } from './City';
import { rectCx, rectCz, rectD, rectW } from './City';
import { C, FLOWERS, darken } from './Palette';
import type { Obstacle } from './Vegetation';
import { scatterTrees } from './Vegetation';

export interface ParkOutput {
  details: Primitive[];
  trees: Tree[];
  props: Prop[];
  /** Walkable path segments (block id −1, filled in by the caller). */
  walkways: Walkway[];
}

export type ParkLayout = 'cross' | 'diagonal' | 'pond';

const flat = (cx: number, cz: number, y: number, sx: number, sz: number, ry: number, color: RGB, mat: Primitive['mat'], h = 0.03): Primitive => ({
  shape: 'box',
  cx,
  cz,
  y,
  sx,
  sy: h,
  sz,
  ry,
  color,
  mat,
});

const round = (shape: Primitive['shape'], cx: number, cz: number, y: number, rx: number, h: number, rz: number, color: RGB, mat: Primitive['mat'], seg = 20): Primitive => ({
  shape,
  cx,
  cz,
  y,
  sx: rx * 2,
  sy: h,
  sz: rz * 2,
  ry: 0,
  color,
  mat,
  segments: seg,
});

/** Lays out paths, water, a feature and planting inside a park block. */
export function generatePark(inner: Rect, y: number, rng: Rng, out: ParkOutput, layout?: ParkLayout): ParkLayout {
  const kind: ParkLayout = layout ?? rng.pick(['cross', 'diagonal', 'pond'] as const);
  const cx = rectCx(inner);
  const cz = rectCz(inner);
  const W = rectW(inner);
  const D = rectD(inner);
  const pathW = 2.4;
  const keep: Obstacle[] = [];
  const pathAlong = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az);
    const ang = Math.atan2(-(bz - az), bx - ax);
    out.details.push(flat((ax + bx) / 2, (az + bz) / 2, y, len, pathW, ang, C.path, 'sand'));
    for (let t = 0; t <= len; t += 2) {
      keep.push({ x: ax + ((bx - ax) * t) / len, z: az + ((bz - az) * t) / len, r: pathW / 2 + 1.6 });
    }
    // benches alongside, facing the path
    const n = Math.floor(len / 14);
    for (let i = 1; i <= n; i++) {
      const t = i / (n + 1);
      const px = ax + (bx - ax) * t;
      const pz = az + (bz - az) * t;
      const nx = -(bz - az) / len;
      const nz = (bx - ax) / len;
      const s = i % 2 ? 1 : -1;
      out.props.push({ kind: 'bench', x: px + nx * s * 2.1, y, z: pz + nz * s * 2.1, rot: Math.atan2(nz * s, -nx * s) });
    }
  };

  const walk = (ax: number, az: number, bx: number, bz: number) => out.walkways.push({ block: -1, ax, az, bx, bz });
  /** Spokes stop at a ring of radius r round the central feature, which walkers circle. */
  const ringAround = (r: number, spokes: [number, number][]) => {
    for (let k = 0; k < 8; k++) {
      const a0 = (k / 8) * Math.PI * 2;
      const a1 = ((k + 1) / 8) * Math.PI * 2;
      walk(cx + Math.cos(a0) * r, cz + Math.sin(a0) * r, cx + Math.cos(a1) * r, cz + Math.sin(a1) * r);
    }
    for (const [sx, sz] of spokes) {
      const d = Math.hypot(sx - cx, sz - cz);
      walk(sx, sz, cx + ((sx - cx) / d) * r, cz + ((sz - cz) / d) * r);
    }
  };
  if (kind === 'cross') {
    ringAround(4.6, [
      [inner.x0, cz],
      [inner.x1, cz],
      [cx, inner.z0],
      [cx, inner.z1],
    ]);
    pathAlong(inner.x0, cz, inner.x1, cz);
    pathAlong(cx, inner.z0, cx, inner.z1);
    // bandstand / gazebo in the middle
    out.details.push(round('cylinder', cx, cz, y, 5, 0.12, 5, C.paving, 'paving', 24));
    out.details.push(round('cylinder', cx, cz, y + 0.12, 3, 0.5, 3, C.white, 'plaster', 8));
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      out.details.push(round('cylinder', cx + Math.cos(a) * 2.6, cz + Math.sin(a) * 2.6, y + 0.62, 0.12, 2.6, 0.12, C.white, 'paint', 6));
    }
    out.details.push(round('cone', cx, cz, y + 3.2, 3.5, 1.8, 3.5, [0.3, 0.5, 0.45], 'roof', 8));
    keep.push({ x: cx, z: cz, r: 7 });
  } else if (kind === 'diagonal') {
    ringAround(4.9, [
      [inner.x0 + 1, inner.z0 + 1],
      [inner.x1 - 1, inner.z1 - 1],
      [inner.x0 + 1, inner.z1 - 1],
      [inner.x1 - 1, inner.z0 + 1],
    ]);
    pathAlong(inner.x0 + 1, inner.z0 + 1, inner.x1 - 1, inner.z1 - 1);
    pathAlong(inner.x0 + 1, inner.z1 - 1, inner.x1 - 1, inner.z0 + 1);
    // fountain at the crossing
    out.details.push(round('cylinder', cx, cz, y, 4.2, 0.12, 4.2, C.paving, 'paving', 24));
    out.details.push(round('cylinder', cx, cz, y + 0.12, 3, 0.55, 3, C.concrete, 'concrete', 24));
    out.details.push(round('cylinder', cx, cz, y + 0.12, 2.7, 0.5, 2.7, C.water, 'water', 24));
    out.details.push(round('cylinder', cx, cz, y + 0.6, 0.5, 1.4, 0.5, C.concrete, 'concrete', 10));
    out.details.push(round('dome', cx, cz, y + 2, 0.9, 0.5, 0.9, C.concrete, 'concrete', 10));
    keep.push({ x: cx, z: cz, r: 6 });
  } else {
    const rx = W * 0.22;
    const rz = D * 0.17;
    const px = cx + rng.range(-3, 3);
    const pz = cz + rng.range(-3, 3);
    out.details.push(round('cylinder', px, pz, y - 0.02, rx + 1.2, 0.08, rz + 1.2, C.sand, 'sand', 32));
    out.details.push(round('cylinder', px, pz, y - 0.02, rx, 0.1, rz, C.water, 'water', 32));
    keep.push({ x: px, z: pz, r: Math.max(rx, rz) + 2.5 });
    // a loop path around the pond
    const segs = 16;
    const lr = 1.45;
    for (let k = 0; k < segs; k++) {
      const a0 = (k / segs) * Math.PI * 2;
      const a1 = ((k + 1) / segs) * Math.PI * 2;
      const ax = px + Math.cos(a0) * (rx + 4) * lr * 0.75;
      const az = pz + Math.sin(a0) * (rz + 4) * lr * 0.75;
      const bx = px + Math.cos(a1) * (rx + 4) * lr * 0.75;
      const bz = pz + Math.sin(a1) * (rz + 4) * lr * 0.75;
      const len = Math.hypot(bx - ax, bz - az) + 0.6;
      walk(ax, az, bx, bz);
      out.details.push(flat((ax + bx) / 2, (az + bz) / 2, y, len, 2, Math.atan2(-(bz - az), bx - ax), C.path, 'sand'));
      keep.push({ x: (ax + bx) / 2, z: (az + bz) / 2, r: 2.6 });
    }
    pathAlong(inner.x0, pz + (rz + 4) * lr * 0.75, px, pz + (rz + 4) * lr * 0.75);
    walk(inner.x0, pz + (rz + 4) * lr * 0.75, px, pz + (rz + 4) * lr * 0.75);
    // little jetty
    out.details.push(flat(px + rx * 0.55, pz, y + 0.05, rx * 0.6, 1.4, 0, C.wood, 'wood', 0.12));
  }

  // playground in a free corner
  const corner = rng.int(0, 3);
  const pcx = corner & 1 ? inner.x1 - 7 : inner.x0 + 7;
  const pcz = corner & 2 ? inner.z1 - 7 : inner.z0 + 7;
  if (!keep.some((k) => Math.hypot(k.x - pcx, k.z - pcz) < k.r + 3)) {
    out.details.push(flat(pcx, pcz, y, 8, 8, 0, C.sand, 'sand', 0.05));
    out.details.push(flat(pcx - 2, pcz - 1.5, y, 0.3, 3, 0, [0.95, 0.35, 0.25], 'paint', 1.8));
    out.details.push({ shape: 'wedge', cx: pcx - 2, cz: pcz + 0.6, y, sx: 0.8, sy: 1.8, sz: 2.6, ry: Math.PI / 2, color: [0.98, 0.8, 0.2], mat: 'paint' });
    out.details.push(flat(pcx + 1.6, pcz - 2, y, 0.15, 0.15, 0, C.metalDark, 'metal', 2.2));
    out.details.push(flat(pcx + 1.6, pcz + 2, y, 0.15, 0.15, 0, C.metalDark, 'metal', 2.2));
    out.details.push(flat(pcx + 1.6, pcz, y + 2.2, 0.15, 4.2, 0, [0.2, 0.45, 0.8], 'paint', 0.15));
    keep.push({ x: pcx, z: pcz, r: 6 });
  }

  // flower beds along the edges
  for (let k = 0; k < rng.int(2, 5); k++) {
    const fx = rng.range(inner.x0 + 3, inner.x1 - 3);
    const fz = rng.range(inner.z0 + 3, inner.z1 - 3);
    if (keep.some((o) => Math.hypot(o.x - fx, o.z - fz) < o.r + 1.5)) continue;
    const col = rng.pick(FLOWERS);
    out.details.push(round('cylinder', fx, fz, y, 1.8, 0.25, 1.4, darken(C.soil, 1.1), 'soil', 12));
    out.details.push(round('dome', fx, fz, y + 0.2, 1.6, 0.35, 1.2, col, 'foliage', 12));
    keep.push({ x: fx, z: fz, r: 2.6 });
  }

  const area = W * D;
  scatterTrees(
    rng,
    out.trees,
    { x0: inner.x0 + 1.2, z0: inner.z0 + 1.2, x1: inner.x1 - 1.2, z1: inner.z1 - 1.2 },
    y,
    Math.round(area / 55),
    3.6,
    keep,
    [],
    [
      ['round', 6],
      ['conifer', 3],
      ['poplar', 1],
      ['bush', 2],
    ],
    [0.85, 1.35],
  );
  return kind;
}
