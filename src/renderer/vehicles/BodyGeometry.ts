/**
 * Geometry toolkit for the vehicle bodies (Phase 6C): side-profile extrusions with rounded
 * (quarter-circle) bevels and smooth normals along curved profile runs, flat panels laid on those
 * surfaces (glass, seams, markings), and the per-vertex surface attributes the vehicle material reads.
 *
 * Vehicle local frame: +x forward, +y up, +z right; origin at the body centre on the road.
 * Profiles are polygons in (x, y), extruded across z.
 *
 * Vertex attributes (all non-indexed):
 *   position, normal
 *   color   linear albedo
 *   aPaint  1 where the per-instance body colour applies
 *   aEmit   light kind (see TrafficView): 1 headlight, 2 tail/brake, 3 red beacon, 4 amber sign,
 *           5 blue beacon, 6 left indicator, 7 right indicator
 *   aMat    (roughness, metalness) multipliers of the vehicle material
 */
import * as THREE from 'three';
import type { QualityName } from '../../core/Config';

export type RGB = readonly [number, number, number];
export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];

/** A surface: albedo (sRGB), body paint, light kind, roughness and metalness. */
export interface Look {
  readonly c: RGB;
  readonly paint?: boolean;
  readonly emit?: number;
  readonly rough: number;
  readonly metal: number;
}

const look = (c: RGB, rough: number, metal: number, extra: Partial<Look> = {}): Look => Object.freeze({ c, rough, metal, ...extra });

/** Shared surfaces. Paint is white so the per-instance colour shows unchanged. */
export const LOOK = {
  paint: look([1, 1, 1], 0.32, 0.3, { paint: true }),
  /** Fixed white (cab of a truck, markings). */
  white: look([0.92, 0.92, 0.9], 0.4, 0.1),
  glass: look([0.08, 0.1, 0.13], 0.06, 0),
  trim: look([0.07, 0.07, 0.075], 0.72, 0),
  grille: look([0.035, 0.035, 0.04], 0.55, 0.4),
  chrome: look([0.78, 0.79, 0.8], 0.18, 1),
  metal: look([0.55, 0.56, 0.58], 0.38, 0.85),
  liner: look([0.03, 0.03, 0.033], 0.95, 0),
  seam: look([0.02, 0.02, 0.022], 0.9, 0),
  plate: look([0.9, 0.9, 0.84], 0.5, 0),
  rubber: look([0.05, 0.05, 0.05], 0.9, 0),
  shutter: look([0.72, 0.73, 0.74], 0.35, 0.8),
  red: look([0.8, 0.08, 0.06], 0.4, 0.05),
  blue: look([0.08, 0.16, 0.45], 0.4, 0.05),
  yellow: look([0.95, 0.75, 0.1], 0.4, 0.05),
  head: look([1, 0.97, 0.86], 0.12, 0, { emit: 1 }),
  tail: look([0.75, 0.08, 0.06], 0.2, 0, { emit: 2 }),
  indL: look([1, 0.55, 0.1], 0.2, 0, { emit: 6 }),
  indR: look([1, 0.55, 0.1], 0.2, 0, { emit: 7 }),
  beaconRed: look([0.9, 0.15, 0.12], 0.2, 0, { emit: 3 }),
  beaconBlue: look([0.15, 0.3, 0.95], 0.2, 0, { emit: 5 }),
  sign: look([1, 0.9, 0.55], 0.3, 0, { emit: 4 }),
  /** Unlit reflector (amber side marker, red rear reflector). */
  reflector: look([0.85, 0.3, 0.05], 0.25, 0),
} as const;

/** How much body detail a quality preset builds. */
export interface BodyDetail {
  /** 0 Low, 1 Medium, 2 High, 3 Ultra: which small parts are built. */
  readonly level: 0 | 1 | 2 | 3;
  /** Segments of each rounded bevel (quarter circle). */
  readonly bevelSegments: number;
  /** Segments of a half circle (wheel arches, rounded parts). */
  readonly arcSegments: number;
}

export const BODY_DETAIL: Record<QualityName, BodyDetail> = {
  low: { level: 0, bevelSegments: 1, arcSegments: 8 },
  medium: { level: 1, bevelSegments: 1, arcSegments: 10 },
  high: { level: 2, bevelSegments: 2, arcSegments: 12 },
  ultra: { level: 3, bevelSegments: 3, arcSegments: 16 },
};

/** Profile turns sharper than this (rad) keep a hard edge; gentler ones are shaded smooth. */
const CREASE = 0.62;

/** Profile vertex: position, and the look of the wall that starts at it (default: the part's look). */
export interface ProfilePoint {
  x: number;
  y: number;
  /** Look of the wall from this point to the next one. */
  wall?: Look;
}

export interface ExtrudeOptions {
  /** Rounded bevel radius on both z edges, m. */
  bevel?: number;
  /** Narrow both z faces by this much at the top of the profile (linear in y): tumblehome. */
  taper?: number;
  /** Skip the cap (end face) at z0 or z1 (hidden against another part). */
  capLo?: boolean;
  capHi?: boolean;
}

/** Signed area of a polygon (positive = counter-clockwise). */
export function polygonArea(p: readonly V2[] | readonly ProfilePoint[]): number {
  let a = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = xy(p[i]!);
    const [x1, y1] = xy(p[(i + 1) % n]!);
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

function xy(p: V2 | ProfilePoint): V2 {
  return Array.isArray(p) ? (p as V2) : [(p as ProfilePoint).x, (p as ProfilePoint).y];
}

/** Points of a circular arc (centre cx, cy; radius r) from angle a0 to a1, both ends included. */
export function arc(cx: number, cy: number, r: number, a0: number, a1: number, segmentsPerHalf: number): V2[] {
  const n = Math.max(2, Math.ceil((Math.abs(a1 - a0) / Math.PI) * segmentsPerHalf));
  const out: V2[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/**
 * Arc points on the circle that circumscribes the polygon: every chord stays at or outside radius
 * `r` (wheel arches: no chord cuts into the clearance).
 */
export function arcOutside(cx: number, cy: number, r: number, a0: number, a1: number, segmentsPerHalf: number): V2[] {
  const n = Math.max(2, Math.ceil((Math.abs(a1 - a0) / Math.PI) * segmentsPerHalf));
  const rr = r / Math.cos(Math.abs(a1 - a0) / n / 2);
  // end points stay on r itself, so the arch meets the sill exactly where intended
  return arc(cx, cy, rr, a0, a1, segmentsPerHalf).map(([x, y], i, all) => (i === 0 || i === all.length - 1 ? [cx + (x - cx) * (r / rr), cy + (y - cy) * (r / rr)] : [x, y]));
}

/** Convex polygon inset by `d` (every edge moved inwards); counter-clockwise in and out. */
export function insetConvex(poly: readonly V2[], d: number): V2[] {
  const n = poly.length;
  const lines: [number, number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const [x0, y0] = poly[i]!;
    const [x1, y1] = poly[(i + 1) % n]!;
    const l = Math.hypot(x1 - x0, y1 - y0);
    if (l < 1e-9) continue;
    const tx = (x1 - x0) / l;
    const ty = (y1 - y0) / l;
    // inward normal of a CCW polygon is the left normal (−ty, tx)
    lines.push([x0 - ty * d, y0 + tx * d, tx, ty]);
  }
  const out: V2[] = [];
  const m = lines.length;
  for (let i = 0; i < m; i++) {
    const [ax, ay, adx, ady] = lines[(i + m - 1) % m]!;
    const [bx, by, bdx, bdy] = lines[i]!;
    const den = adx * bdy - ady * bdx;
    if (Math.abs(den) < 1e-9) {
      out.push([bx, by]);
      continue;
    }
    const t = ((bx - ax) * bdy - (by - ay) * bdx) / den;
    out.push([ax + adx * t, ay + ady * t]);
  }
  return out;
}

/** Convex polygon clipped to x ∈ [x0, x1] (Sutherland–Hodgman). */
export function clipX(poly: readonly V2[], x0: number, x1: number): V2[] {
  const clip = (pts: readonly V2[], keep: (x: number) => boolean, edge: number): V2[] => {
    const out: V2[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % n]!;
      const ia = keep(a[0]);
      const ib = keep(b[0]);
      if (ia) out.push(a);
      if (ia !== ib) {
        const t = (edge - a[0]) / (b[0] - a[0]);
        out.push([edge, a[1] + (b[1] - a[1]) * t]);
      }
    }
    return out;
  };
  return clip(clip(poly, (x) => x >= x0, x0), (x) => x <= x1, x1);
}

/** Convex polygon clipped to y ∈ [y0, y1]. */
export function clipY(poly: readonly V2[], y0: number, y1: number): V2[] {
  const swap = (p: readonly V2[]): V2[] => p.map(([a, b]) => [b, a] as V2);
  // clipping in swapped coordinates reverses the winding twice: restore order after
  return swap(clipX(swap(poly), y0, y1));
}

export class BodyBuilder {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly paint: number[] = [];
  private readonly emit: number[] = [];
  private readonly mat: number[] = [];
  private readonly linear = new Map<Look, [number, number, number]>();

  constructor(readonly detail: BodyDetail) {}

  /** Triangles so far. */
  get triangles(): number {
    return this.pos.length / 9;
  }

  private rgb(l: Look): [number, number, number] {
    let c = this.linear.get(l);
    if (!c) {
      const t = new THREE.Color().setRGB(l.c[0], l.c[1], l.c[2], THREE.SRGBColorSpace);
      c = [t.r, t.g, t.b];
      this.linear.set(l, c);
    }
    return c;
  }

  /** One vertex. */
  private v(x: number, y: number, z: number, nx: number, ny: number, nz: number, l: Look): void {
    const c = this.rgb(l);
    this.pos.push(x, y, z);
    const nl = Math.hypot(nx, ny, nz) || 1;
    this.nrm.push(nx / nl, ny / nl, nz / nl);
    this.col.push(c[0], c[1], c[2]);
    this.paint.push(l.paint ? 1 : 0);
    this.emit.push(l.emit ?? 0);
    this.mat.push(l.rough, l.metal);
  }

  /** A triangle with per-vertex normals, wound counter-clockwise seen from `facing` (dot > 0). */
  private tri(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3, l: Look): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const wx = c[0] - a[0];
    const wy = c[1] - a[1];
    const wz = c[2] - a[2];
    const cx = uy * wz - uz * wy;
    const cy = uz * wx - ux * wz;
    const cz = ux * wy - uy * wx;
    if (cx * cx + cy * cy + cz * cz < 1e-14) return;
    const fx = na[0] + nb[0] + nc[0];
    const fy = na[1] + nb[1] + nc[1];
    const fz = na[2] + nb[2] + nc[2];
    if (cx * fx + cy * fy + cz * fz >= 0) {
      this.v(...a, ...na, l);
      this.v(...b, ...nb, l);
      this.v(...c, ...nc, l);
    } else {
      this.v(...a, ...na, l);
      this.v(...c, ...nc, l);
      this.v(...b, ...nb, l);
    }
  }

  private quad(a: V3, b: V3, c: V3, d: V3, na: V3, nb: V3, nc: V3, nd: V3, l: Look): void {
    this.tri(a, b, c, na, nb, nc, l);
    this.tri(a, c, d, na, nc, nd, l);
  }

  /**
   * Extrude a profile in (x, y) across z ∈ [z0, z1]. Both z edges get a rounded bevel of radius
   * `bevel`; profile corners gentler than the crease angle are shaded smooth. `taper` narrows the
   * part towards the top of the profile (greenhouse tumblehome).
   */
  extrude(profileIn: readonly (ProfilePoint | V2)[], z0: number, z1: number, base: Look, o: ExtrudeOptions = {}): void {
    let prof: ProfilePoint[] = profileIn.map((p) => (Array.isArray(p) ? { x: (p as V2)[0], y: (p as V2)[1] } : { ...(p as ProfilePoint) }));
    // drop repeated points
    prof = prof.filter((p, i) => {
      const q = prof[(i + 1) % prof.length]!;
      return Math.hypot(q.x - p.x, q.y - p.y) > 1e-6;
    });
    if (polygonArea(prof) < 0) {
      // reverse, keeping each wall's look on the same edge
      const n0 = prof.length;
      const rev: ProfilePoint[] = [];
      for (let i = n0 - 1; i >= 0; i--) {
        const p = prof[i]!;
        const prevWall = prof[(i + n0 - 1) % n0]!.wall;
        rev.push({ x: p.x, y: p.y, ...(prevWall ? { wall: prevWall } : {}) });
      }
      prof = rev;
    }
    const n = prof.length;
    const half = (z1 - z0) / 2;
    const b = Math.max(0, Math.min(o.bevel ?? 0, half - 1e-4));
    const S = b > 0 ? this.detail.bevelSegments : 0;
    const mid = (z0 + z1) / 2;
    let ymin = Infinity;
    let ymax = -Infinity;
    for (const p of prof) {
      ymin = Math.min(ymin, p.y);
      ymax = Math.max(ymax, p.y);
    }
    const H = Math.max(1e-6, ymax - ymin);
    const tau = (o.taper ?? 0) / half;

    // edge directions and outward normals (CCW: outward = right normal (ty, −tx))
    const en: V2[] = [];
    for (let i = 0; i < n; i++) {
      const a = prof[i]!;
      const c = prof[(i + 1) % n]!;
      const l = Math.hypot(c.x - a.x, c.y - a.y);
      en.push([(c.y - a.y) / l, -(c.x - a.x) / l]);
    }
    // per vertex: miter (for insets), and the normal used by the incoming / outgoing wall
    const miter: V2[] = [];
    const nIn: V2[] = [];
    const nOut: V2[] = [];
    for (let i = 0; i < n; i++) {
      const a = en[(i + n - 1) % n]!;
      const c = en[i]!;
      const dot = a[0] * c[0] + a[1] * c[1];
      const k = 1 / Math.max(0.25, 1 + dot);
      let mx = (a[0] + c[0]) * k;
      let my = (a[1] + c[1]) * k;
      const ml = Math.hypot(mx, my);
      if (ml > 2.5) {
        mx *= 2.5 / ml;
        my *= 2.5 / ml;
      }
      miter.push([mx, my]);
      const smooth = Math.acos(Math.max(-1, Math.min(1, dot))) < CREASE && prof[(i + n - 1) % n]!.wall === prof[i]!.wall;
      if (smooth) {
        const sx = a[0] + c[0];
        const sy = a[1] + c[1];
        const sl = Math.hypot(sx, sy) || 1;
        nIn.push([sx / sl, sy / sl]);
        nOut.push([sx / sl, sy / sl]);
      } else {
        nIn.push(a);
        nOut.push(c);
      }
    }

    // local bevel inset: never more than ~half the material across a thin section (a bonnet over an
    // arch), so the inset outline of the cap never folds over itself
    const along: number[] = [0];
    for (let i = 1; i <= n; i++) {
      const p0 = prof[i - 1]!;
      const p1 = prof[i % n]!;
      along.push(along[i - 1]! + Math.hypot(p1.x - p0.x, p1.y - p0.y));
    }
    const perim = along[n]!;
    const ringDist = (i: number, j: number) => {
      const d = Math.abs(along[i]! - along[j]!);
      return Math.min(d, perim - d);
    };
    const binset: number[] = new Array<number>(n).fill(b);
    for (let i = 0; i < n; i++) {
      if (b > 0) {
        const p = prof[i]!;
        for (let j = 0; j < n; j++) {
          const j1 = (j + 1) % n;
          if (ringDist(i, j) < 3 * b || ringDist(i, j1) < 3 * b) continue;
          const a0 = prof[j]!;
          const a1 = prof[j1]!;
          const ex = a1.x - a0.x;
          const ey = a1.y - a0.y;
          const t = Math.max(0, Math.min(1, ((p.x - a0.x) * ex + (p.y - a0.y) * ey) / (ex * ex + ey * ey || 1)));
          const dist = Math.hypot(p.x - a0.x - ex * t, p.y - a0.y - ey * t);
          // both sides of a thin section: this vertex and the edge it faces
          const lim = dist * 0.4;
          binset[i] = Math.min(binset[i]!, lim);
          binset[j] = Math.min(binset[j]!, lim);
          binset[j1] = Math.min(binset[j1]!, lim);
        }
      }
    }
    for (let i = 0; i < n; i++) binset[i] = binset[i]! / Math.max(1, Math.hypot(miter[i]![0], miter[i]![1]));

    // a ring: (inset fraction d of the local bevel, z, normal weights). Ring 0 is the wall edge, ring S the cap edge.
    const rings: { d: number; z: number; c: number; s: number }[] = [];
    for (let j = S; j >= 0; j--) {
      const phi = S === 0 ? 0 : (j / S) * (Math.PI / 2);
      rings.push({ d: 1 - Math.cos(phi), z: z0 + b - b * Math.sin(phi), c: Math.cos(phi), s: -Math.sin(phi) });
    }
    for (let j = 0; j <= S; j++) {
      const phi = S === 0 ? 0 : (j / S) * (Math.PI / 2);
      rings.push({ d: 1 - Math.cos(phi), z: z1 - b + b * Math.sin(phi), c: Math.cos(phi), s: Math.sin(phi) });
    }

    // taper: z' = mid + (z − mid)(1 − τu); normals by the inverse transpose of that map
    const P = (i: number, ring: { d: number; z: number }): V3 => {
      const p = prof[i]!;
      const m = miter[i]!;
      const x = p.x - m[0] * ring.d * binset[i]!;
      const y = p.y - m[1] * ring.d * binset[i]!;
      const u = (y - ymin) / H;
      return [x, y, mid + (ring.z - mid) * (1 - tau * u)];
    };
    const N = (pos: V3, n2: V2, ring: { c: number; s: number }): V3 => {
      const nx = n2[0] * ring.c;
      const ny = n2[1] * ring.c;
      const nz = ring.s;
      if (tau === 0) return [nx, ny, nz];
      const u = (pos[1] - ymin) / H;
      const cc = 1 - tau * u;
      // z' depends on y: ∂z'/∂y = −(z − mid)τ/H, with z the pre-taper value
      const zPre = mid + (pos[2] - mid) / cc;
      const aa = (-(zPre - mid) * tau) / H;
      return [nx, ny - (aa / cc) * nz, nz / cc];
    };

    for (let i = 0; i < n; i++) {
      const i1 = (i + 1) % n;
      const wall = prof[i]!.wall ?? base;
      for (let r = 0; r + 1 < rings.length; r++) {
        const ra = rings[r]!;
        const rb = rings[r + 1]!;
        if (ra.d === rb.d && ra.z === rb.z) continue;
        // the straight wall between the two bevels takes the wall look; the bevels the part's look
        const isWall = ra.s === 0 && rb.s === 0;
        const l = isWall ? wall : base;
        const a = P(i, ra);
        const bq = P(i1, ra);
        const c = P(i1, rb);
        const d = P(i, rb);
        this.quad(a, bq, c, d, N(a, nOut[i]!, ra), N(bq, nIn[i1]!, ra), N(c, nIn[i1]!, rb), N(d, nOut[i]!, rb), l);
      }
    }

    // caps: the profile inset by the bevel, triangulated
    const capRing = (sideHi: boolean) => (sideHi ? rings[rings.length - 1]! : rings[0]!);
    const contour = (ring: { d: number; z: number }) => prof.map((_, i) => P(i, ring));
    const pts2 = (ring: { d: number; z: number }) => contour(ring).map((p) => new THREE.Vector2(p[0], p[1]));
    for (const hi of [false, true]) {
      if ((hi && o.capHi === false) || (!hi && o.capLo === false)) continue;
      const ring = capRing(hi);
      const c3 = contour(ring);
      const faces = THREE.ShapeUtils.triangulateShape(pts2(ring), []);
      for (const [a, bb, cc] of faces) {
        const pa = c3[a]!;
        const pb = c3[bb]!;
        const pc = c3[cc]!;
        const nz = hi ? 1 : -1;
        const na = N(pa, [0, 0], { c: 0, s: nz });
        const nb = N(pb, [0, 0], { c: 0, s: nz });
        const nc = N(pc, [0, 0], { c: 0, s: nz });
        this.tri(pa, pb, pc, na, nb, nc, base);
      }
    }
  }

  /** A box, optionally with rounded edges along x and y (bevel on the z edges and the profile corners). */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, l: Look, bevel = 0): void {
    if (bevel > 0) {
      const r = Math.min(bevel, (x1 - x0) / 2 - 1e-4, (y1 - y0) / 2 - 1e-4);
      const seg = Math.max(1, this.detail.bevelSegments);
      const prof: V2[] =
        r > 1e-3
          ? [
              ...arc(x1 - r, y0 + r, r, -Math.PI / 2, 0, seg * 2),
              ...arc(x1 - r, y1 - r, r, 0, Math.PI / 2, seg * 2),
              ...arc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, seg * 2),
              ...arc(x0 + r, y0 + r, r, Math.PI, (3 * Math.PI) / 2, seg * 2),
            ]
          : [
              [x0, y0],
              [x1, y0],
              [x1, y1],
              [x0, y1],
            ];
      this.extrude(prof, z0, z1, l, { bevel: Math.min(bevel, (z1 - z0) / 2 - 1e-4) });
      return;
    }
    const f: [V3, V3, V3, V3, V3][] = [
      [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]],
      [[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], [-1, 0, 0]],
      [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0]],
      [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]],
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
      [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]],
    ];
    for (const [a, b, c, d, n] of f) this.quad(a, b, c, d, n, n, n, n, l);
  }

  /** The same box on both sides: z ∈ [z0, z1] and its mirror [−z1, −z0]. */
  boxPair(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, l: Look, bevel = 0): void {
    this.box(x0, x1, y0, y1, z0, z1, l, bevel);
    this.box(x0, x1, y0, y1, -z1, -z0, l, bevel);
  }

  /** A flat convex polygon facing `facing` (a point list, any winding). */
  panel(pts: readonly V3[], l: Look, facing: V3): void {
    if (pts.length < 3) return;
    // normal from the polygon (Newell), oriented to `facing`
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    if (nx * facing[0] + ny * facing[1] + nz * facing[2] < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const n: V3 = [nx, ny, nz];
    for (let i = 1; i + 1 < pts.length; i++) this.tri(pts[0]!, pts[i]!, pts[i + 1]!, n, n, n, l);
  }

  /**
   * A flat convex polygon (x, y) on each side face of a part whose half-width is `hw(y)`, standing
   * `off` proud of it. `sides`: −1 left only, +1 right only, 0 both.
   */
  sidePanel(poly: readonly V2[], hw: (y: number) => number, off: number, l: Look, sides: -1 | 0 | 1 = 0): void {
    if (poly.length < 3) return;
    for (const s of [-1, 1] as const) {
      if (sides !== 0 && sides !== s) continue;
      this.panel(
        poly.map(([x, y]) => [x, y, s * (hw(y) + off)] as V3),
        l,
        [0, 0, s],
      );
    }
  }

  /**
   * A panel on a wall of a profile: the strip along the edge p0 → p1 (outward normal n), between
   * parameters t0..t1 along the edge, across z ∈ ±(hw(y) − inset), `off` proud of the wall.
   */
  wallPanel(p0: V2, p1: V2, t0: number, t1: number, hw: (y: number) => number, inset: number, off: number, l: Look): void {
    const ex = p1[0] - p0[0];
    const ey = p1[1] - p0[1];
    const el = Math.hypot(ex, ey);
    // outward: right normal of the edge for a CCW profile
    const nx = ey / el;
    const ny = -ex / el;
    const at = (t: number): V2 => [p0[0] + ex * t + nx * off, p0[1] + ey * t + ny * off];
    const a = at(t0);
    const c = at(t1);
    const za = hw(a[1]) - inset;
    const zc = hw(c[1]) - inset;
    if (za <= 0 || zc <= 0) return;
    this.panel(
      [
        [a[0], a[1], -za],
        [a[0], a[1], za],
        [c[0], c[1], zc],
        [c[0], c[1], -zc],
      ],
      l,
      [nx, ny, 0],
    );
  }

  /** A flat rectangle on a plane x = const facing ±x (front or rear face). */
  frontPanel(x: number, facing: 1 | -1, y0: number, y1: number, z0: number, z1: number, l: Look): void {
    this.panel(
      [
        [x, y0, z0],
        [x, y0, z1],
        [x, y1, z1],
        [x, y1, z0],
      ],
      l,
      [facing, 0, 0],
    );
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aPaint', new THREE.Float32BufferAttribute(this.paint, 1));
    g.setAttribute('aEmit', new THREE.Float32BufferAttribute(this.emit, 1));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 2));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
