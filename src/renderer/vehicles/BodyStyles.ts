/**
 * Phase 6C vehicle bodies: one silhouette per body style, built from side-profile extrusions with
 * curved wheel arches cut over the wheels of `VehicleMechanics` (sizes from `WheelLayout`).
 *
 * Every length, axle position, wheel radius, track and arch radius comes from the mechanics; the
 * heights and proportions that give each class its look are in `DESIGN` below. Small parts depend
 * on the quality preset (`BodyDetail.level`); the silhouette, arches, glass and lights are built at
 * every level.
 *
 * Vehicle local frame: +x forward, +y up, +z right; origin at the body centre on the road.
 */
import type * as THREE from 'three';
import type { BodyStyle, VehicleMechanics } from '../../simulation/traffic/VehicleMechanics';
import type { BodyDetail, Look, ProfilePoint, V2 } from './BodyGeometry';
import { BodyBuilder, LOOK, arc, arcOutside, clipX, clipY, insetConvex } from './BodyGeometry';
import type { ArchOpening } from './WheelLayout';
import { archOpenings, outerTyreFace, wellInner } from './WheelLayout';

/** Heights and proportions per body style, m. */
export interface BodyDesign {
  /** Drawn body ends, as offsets from the mechanics' footprint ends (0 = the footprint). */
  readonly trimRear: number;
  readonly trimFront: number;
  /** Underside between the wheels (sill). */
  readonly sill: number;
  /** Top of the lower body at the windscreen base (cowl) and along the side windows (belt). */
  readonly belt: number;
  /** Roof height. */
  readonly roof: number;
  /** Rounded edge radius of the main body. */
  readonly bevel: number;
}

export const DESIGN: Record<BodyStyle, BodyDesign> = {
  sedan: { trimRear: 0, trimFront: 0, sill: 0.27, belt: 0.92, roof: 1.44, bevel: 0.07 },
  taxi: { trimRear: 0, trimFront: 0, sill: 0.27, belt: 0.92, roof: 1.44, bevel: 0.07 },
  police: { trimRear: 0, trimFront: 0, sill: 0.27, belt: 0.92, roof: 1.45, bevel: 0.07 },
  // the hatchback is trimmed 9 cm inside its 4.4 m footprint (4.36 m over the bumpers), within the 0.1 m bound
  hatchback: { trimRear: 0.05, trimFront: 0.04, sill: 0.26, belt: 0.9, roof: 1.47, bevel: 0.07 },
  suv: { trimRear: 0, trimFront: 0, sill: 0.42, belt: 1.16, roof: 1.78, bevel: 0.08 },
  pickup: { trimRear: 0, trimFront: 0, sill: 0.42, belt: 1.12, roof: 1.74, bevel: 0.07 },
  ambulance: { trimRear: 0, trimFront: 0, sill: 0.5, belt: 1.2, roof: 2.78, bevel: 0.07 },
  bus: { trimRear: 0, trimFront: 0, sill: 0.35, belt: 1.3, roof: 3.05, bevel: 0.1 },
  truck: { trimRear: 0, trimFront: 0, sill: 0.62, belt: 1.6, roof: 2.78, bevel: 0.07 },
  fire: { trimRear: 0, trimFront: 0, sill: 0.55, belt: 1.6, roof: 2.85, bevel: 0.07 },
};

interface Ctx {
  b: BodyBuilder;
  m: VehicleMechanics;
  d: BodyDetail;
  lv: number;
  x0: number;
  x1: number;
  hw: number;
  openings: ArchOpening[];
  design: BodyDesign;
}

const P = (x: number, y: number, wall?: Look): ProfilePoint => (wall ? { x, y, wall } : { x, y });

/**
 * The underside of a side profile from x = xa (rear) to xb (front) at height `ys`, with every wheel
 * opening inside that range cut as an arch (the arch walls are dark wheel-well liner).
 */
function underside(c: Ctx, xa: number, xb: number, ys: number): ProfilePoint[] {
  const out: ProfilePoint[] = [];
  for (const o of c.openings) {
    if (o.x1 < xa || o.x0 > xb) continue;
    if (ys >= o.cy + o.r - 1e-3) continue;
    const s = Math.max(-0.95, Math.min(0.95, (ys - o.cy) / o.r));
    const th = Math.asin(s);
    const back = arcOutside(o.x0, o.cy, o.r, Math.PI - th, Math.PI / 2, c.d.arcSegments);
    const front = arcOutside(o.x1, o.cy, o.r, Math.PI / 2, th, c.d.arcSegments);
    const pts = o.x1 > o.x0 ? [...back, ...front] : [...back, ...front.slice(1)];
    pts.forEach(([x, y], i) => out.push(P(x, y, i < pts.length - 1 ? LOOK.liner : undefined)));
  }
  return out;
}

/** Openings cut into a part spanning [xa, xb] whose underside is at `ys`. */
function openingsIn(c: Ctx, xa: number, xb: number, ys: number): ArchOpening[] {
  return c.openings.filter((o) => o.x1 >= xa && o.x0 <= xb && ys < o.cy + o.r);
}

/** Dark wheel-well liner between the arches of an opening, inside the inner tyre faces. */
function liners(c: Ctx, list: ArchOpening[], ys: number): void {
  for (const o of list) {
    const zi = Math.min(...o.axles.map((a) => wellInner(c.m, a))) - 0.004;
    c.b.box(o.x0 - o.r + 0.01, o.x1 + o.r - 0.01, Math.max(0.12, ys - 0.06), o.cy + o.r - 0.01, -zi, zi, LOOK.liner);
  }
}

/**
 * A flared band around an opening on both sides: inner edge on the arch, `t` thick, across
 * z ∈ [zIn, zOut] (outer side). Covers the outer twin tyres of heavy vehicles.
 */
function flares(c: Ctx, o: ArchOpening, t: number, zIn: number, zOut: number, l: Look, endAngle = 0.12): void {
  const n = c.d.arcSegments;
  const inner = [...arcOutside(o.x0, o.cy, o.r, Math.PI - endAngle, Math.PI / 2, n), ...arcOutside(o.x1, o.cy, o.r, Math.PI / 2, endAngle, n)];
  const outer = [...arc(o.x1, o.cy, o.r + t, endAngle, Math.PI / 2, n), ...arc(o.x0, o.cy, o.r + t, Math.PI / 2, Math.PI - endAngle, n)];
  const prof = [...inner, ...outer];
  const bev = Math.min(0.02, t / 3);
  c.b.extrude(prof, zIn, zOut, l, { bevel: bev });
  c.b.extrude(prof, -zOut, -zIn, l, { bevel: bev });
}

/** Linear half-width of a tapered greenhouse cap at height y. */
function capWidth(profile: readonly V2[], hw: number, taper: number): (y: number) => number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [, y] of profile) {
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  return (y: number) => hw - taper * ((y - lo) / (hi - lo));
}

interface Greenhouse {
  profile: V2[];
  hw: number;
  taper: number;
  bevel: number;
  /** Half-width of the side cap (outer face) and of the walls (front, roof, rear) at y. */
  cap: (y: number) => number;
  wall: (y: number) => number;
}

/** A painted greenhouse (roof and pillars); the glass is laid on it by `windows`. */
function greenhouse(c: Ctx, profile: V2[], hw: number, taper: number, bevel = 0.05, l: Look = LOOK.paint): Greenhouse {
  c.b.extrude(profile, -hw, hw, l, { bevel, taper });
  const cap = capWidth(profile, hw, taper);
  const wall = capWidth(profile, hw - bevel, taper * ((hw - bevel) / hw));
  return { profile, hw, taper, bevel, cap, wall };
}

/** Side windows of a greenhouse: its side face inset by the pillars, cut at the given pillar positions. */
function sideWindows(c: Ctx, g: Greenhouse, yBottom: number, pillars: readonly number[], pillarWidth = 0.09, frame = 0.045, sides: -1 | 0 | 1 = 0): void {
  let poly = insetConvex(g.profile, g.bevel + frame);
  poly = clipY(poly, yBottom, 99);
  const cuts = [-99, ...pillars, 99];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i]! + (i === 0 ? 0 : pillarWidth / 2);
    const z = cuts[i + 1]! - (i + 1 === cuts.length - 1 ? 0 : pillarWidth / 2);
    const w = clipX(poly, a, z);
    if (w.length >= 3) c.b.sidePanel(w, g.cap, 0.004, LOOK.glass, sides);
  }
}

/** Glass on the greenhouse wall from profile point p0 to p1 (windscreen, rear window). */
function wallGlass(c: Ctx, g: Greenhouse, p0: V2, p1: V2, pillar = 0.07, t0 = 0.06, t1 = 0.94): void {
  c.b.wallPanel(p0, p1, t0, t1, g.wall, pillar, 0.004, LOOK.glass);
}

/** Front and rear indicators (amber, the light kind tells the shader its side). */
function indicatorsFront(c: Ctx, x: number, y0: number, y1: number, zIn: number, zOut: number): void {
  c.b.box(x - 0.06, x + 0.02, y0, y1, zIn, zOut, LOOK.indR);
  c.b.box(x - 0.06, x + 0.02, y0, y1, -zOut, -zIn, LOOK.indL);
}
function indicatorsRear(c: Ctx, x: number, y0: number, y1: number, zIn: number, zOut: number): void {
  c.b.box(x - 0.02, x + 0.06, y0, y1, zIn, zOut, LOOK.indR);
  c.b.box(x - 0.02, x + 0.06, y0, y1, -zOut, -zIn, LOOK.indL);
}

function mirrors(c: Ctx, x: number, y: number, zBase: number, reach: number, h: number, l: Look = LOOK.paint): void {
  if (c.lv < 1) return;
  c.b.boxPair(x - 0.05, x + 0.03, y, y + 0.03, zBase - 0.02, zBase + reach * 0.4, LOOK.trim);
  c.b.boxPair(x - 0.1, x + 0.02, y, y + h, zBase + reach * 0.35, zBase + reach, l, 0.015);
}

/** Thin dark seam on both side faces (door shut lines), from y0 to y1 at x. */
function seam(c: Ctx, x: number, y0In: number, y1: number, z: number, w = 0.012): void {
  if (c.lv < 2) return;
  // start above any arch the seam would cross
  let y0 = y0In;
  for (const o of c.openings) {
    const dx = x < o.x0 ? o.x0 - x : x > o.x1 ? x - o.x1 : 0;
    const reach = o.r + w + 0.03;
    if (dx < reach) y0 = Math.max(y0, o.cy + Math.sqrt(reach * reach - dx * dx));
  }
  if (y1 - y0 < 0.08) return;
  c.b.sidePanel(
    [
      [x - w / 2, y0],
      [x + w / 2, y0],
      [x + w / 2, y1],
      [x - w / 2, y1],
    ],
    () => z,
    0.002,
    LOOK.seam,
  );
}

function handle(c: Ctx, x: number, y: number, z: number): void {
  if (c.lv < 2) return;
  c.b.boxPair(x - 0.07, x + 0.07, y - 0.018, y + 0.018, z - 0.005, z + 0.018, LOOK.chrome);
}

/** Number plates (Ultra). */
function plates(c: Ctx, yF: number, yR: number, xF = c.x1, xR = c.x0): void {
  if (c.lv < 3) return;
  c.b.frontPanel(xF + 0.026, 1, yF, yF + 0.11, -0.26, 0.26, LOOK.plate);
  c.b.frontPanel(xR - 0.026, -1, yR, yR + 0.11, -0.26, 0.26, LOOK.plate);
}

/** A strip on both side faces between x0 and x1 at height y0..y1, skipping the wheel openings. */
function sideStrip(c: Ctx, xa: number, xb: number, y0: number, y1: number, z: number, l: Look, off = 0.003): void {
  let segs: [number, number][] = [[xa, xb]];
  for (const o of c.openings) {
    // the opening's extent at the strip's lowest height
    const dy = Math.max(0, y0 - o.cy);
    if (dy >= o.r) continue;
    const dx = Math.sqrt(o.r * o.r - dy * dy) + 0.02;
    const lo = o.x0 - dx;
    const hi = o.x1 + dx;
    segs = segs.flatMap(([a, b]) => {
      if (hi <= a || lo >= b) return [[a, b] as [number, number]];
      const r: [number, number][] = [];
      if (lo > a) r.push([a, lo]);
      if (hi < b) r.push([hi, b]);
      return r;
    });
  }
  for (const [a, b] of segs) {
    if (b - a < 0.05) continue;
    c.b.sidePanel(
      [
        [a, y0],
        [b, y0],
        [b, y1],
        [a, y1],
      ],
      () => z,
      off,
      l,
    );
  }
}

// ---------------------------------------------------------------- passenger cars

interface CarOpts {
  /** 'notch' sedan boot, 'hatch' raked tailgate, 'wagon' upright SUV tail. */
  tail: 'notch' | 'hatch' | 'wagon';
}

function car(c: Ctx, o: CarOpts): { g: Greenhouse; cowl: number; bp: number } {
  const { b, m, x0, x1, hw, design: dz } = c;
  const xf = m.axles[0]!.x;
  const xr = m.rearRefX;
  const ys = dz.sill;
  const belt = dz.belt;
  const tall = o.tail === 'wagon';
  const bumpF = ys + 0.03;
  const bumpR = ys + 0.06;
  const nose = tall ? belt - 0.34 : belt - 0.33;
  const hood = tall ? belt - 0.08 : belt - 0.09;
  const cowl = xf - (tall ? 0.42 : o.tail === 'hatch' ? 0.42 : 0.5);

  // ---- lower body
  const lower: ProfilePoint[] = [P(x0, bumpR), P(x0 + 0.16, ys), ...underside(c, x0, x1, ys), P(x1 - 0.16, ys), P(x1, bumpF)];
  lower.push(P(x1, nose), P(x1 - 0.06, nose + 0.12), P(x1 - 0.3, hood - 0.04), P(xf, hood), P(cowl + 0.05, belt - 0.02));
  let rwBase: number;
  if (o.tail === 'notch') {
    rwBase = xr - 0.12;
    lower.push(P(rwBase, belt + 0.05), P(x0 + 0.2, belt + 0.08), P(x0 + 0.03, belt + 0.04), P(x0, belt - 0.08));
  } else {
    rwBase = x0 + (tall ? 0.08 : 0.1);
    lower.push(P(x0 + 0.12, belt + 0.06), P(x0 + 0.02, belt + 0.03), P(x0, belt - 0.08));
  }
  b.extrude(lower, -hw, hw, LOOK.paint, { bevel: dz.bevel });
  liners(c, openingsIn(c, x0, x1, ys), ys);

  // ---- greenhouse
  const roof = dz.roof;
  const roofF = tall ? cowl - 0.52 : o.tail === 'hatch' ? cowl - 0.78 : cowl - 0.78;
  // the hatch roof ends 0.5 m ahead of the tail, so the tailgate glass is raked rather than upright
  const roofR = o.tail === 'notch' ? xr + 0.42 : tall ? x0 + 0.18 : x0 + 0.5;
  const tailBase = o.tail === 'notch' ? belt + 0.03 : belt + 0.04;
  const gp: V2[] = [
    [rwBase, tailBase],
    [cowl + 0.04, belt - 0.04],
    [roofF, roof - 0.03],
    [(roofF + roofR) / 2, roof],
    [roofR, roof - 0.03],
  ];
  const ghw = hw - (tall ? 0.06 : 0.07);
  const g = greenhouse(c, gp, ghw, tall ? 0.13 : 0.17, 0.05);
  wallGlass(c, g, gp[1]!, gp[2]!, 0.07, 0.07, 0.95);
  wallGlass(c, g, gp[4]!, gp[0]!, 0.08, 0.05, o.tail === 'notch' ? 0.92 : 0.88);
  // B pillar between the doors; the hatch and wagon add a C pillar ahead of a rear quarter window
  const bp = (cowl + (o.tail === 'notch' ? rwBase + 0.35 : roofR + 0.25)) / 2 - 0.05;
  const pillars = o.tail === 'notch' ? [bp] : [bp, roofR + (tall ? 0.55 : 0.42)];
  sideWindows(c, g, belt + 0.03, pillars, 0.09);

  // ---- bumpers, grille, lights
  const bumper = o.tail === 'wagon' ? LOOK.trim : LOOK.paint;
  b.box(x1 - 0.12, x1 + 0.025, bumpF - 0.01, nose - 0.08, -hw + 0.02, hw - 0.02, bumper, 0.04);
  b.box(x0 - 0.025, x0 + 0.12, bumpR - 0.01, bumpR + 0.2, -hw + 0.02, hw - 0.02, bumper, 0.04);
  if (o.tail === 'wagon' || c.lv >= 1) b.box(x1 - 0.06, x1 + 0.03, bumpF - 0.01, bumpF + 0.06, -hw + 0.06, hw - 0.06, LOOK.trim, 0.02);
  b.box(x1 - 0.06, x1 + 0.006, nose - 0.08, nose + 0.06, -0.42, 0.42, LOOK.grille, 0.015);
  if (c.lv >= 2) for (let k = 1; k <= 3; k++) b.box(x1 + 0.004, x1 + 0.012, nose - 0.08 + k * 0.035 - 0.006, nose - 0.08 + k * 0.035 + 0.006, -0.4, 0.4, LOOK.chrome);
  b.boxPair(x1 - 0.16, x1 + 0.008, nose - 0.04, nose + 0.08, hw - 0.36, hw - 0.05, LOOK.head, 0.02);
  indicatorsFront(c, x1 + 0.005, bumpF + 0.12, bumpF + 0.18, hw - 0.17, hw - 0.03);
  const tailY = o.tail === 'notch' ? belt - 0.18 : belt - 0.22;
  b.boxPair(x0 - 0.008, x0 + 0.14, tailY, tailY + (o.tail === 'notch' ? 0.15 : 0.3), hw - 0.36, hw - 0.04, LOOK.tail, 0.02);
  indicatorsRear(c, x0 + 0.005, tailY - 0.09, tailY - 0.02, hw - 0.3, hw - 0.08);
  plates(c, bumpF + 0.05, tailY - 0.02);

  // ---- side detail
  mirrors(c, cowl - 0.04, belt + 0.02, hw, 0.14, 0.1);
  const dTop = belt - 0.03;
  const dLo = ys + dz.bevel + 0.04;
  seam(c, cowl - 0.02, dLo, dTop, hw);
  seam(c, bp, dLo, dTop, hw);
  if (o.tail !== 'hatch') seam(c, pillars.length > 1 ? pillars[1]! : rwBase + 0.3, dLo, dTop, hw);
  handle(c, bp - 0.14, belt - 0.1, hw);
  if (o.tail !== 'hatch') handle(c, (pillars.length > 1 ? pillars[1]! : rwBase + 0.3) - 0.14, belt - 0.1, hw);
  if (c.lv >= 3) {
    // wipers
    b.box(cowl - 0.02, cowl + 0.02, belt, belt + 0.02, -0.55, -0.05, LOOK.trim);
    b.box(cowl - 0.02, cowl + 0.02, belt, belt + 0.02, 0.05, 0.55, LOOK.trim);
  }
  return { g, cowl, bp };
}

function sedanLike(c: Ctx, style: BodyStyle): void {
  const { g } = car(c, { tail: 'notch' });
  const roof = c.design.roof;
  const mid = (g.profile[2]![0] + g.profile[4]![0]) / 2;
  if (style === 'taxi') {
    c.b.box(mid - 0.3, mid + 0.25, roof - 0.01, roof + 0.2, -0.3, 0.3, LOOK.sign, 0.04);
    if (c.lv >= 1) {
      // checker band along the doors
      const xa = g.profile[1]![0] - 0.05;
      const xb = g.profile[0]![0] + 0.25;
      if (c.lv >= 2) {
        const n = Math.floor((xa - xb) / 0.09);
        for (let k = 0; k < n; k++) {
          const x = xb + k * 0.09;
          sideStrip(c, x, x + 0.09, 0.62, 0.68, c.hw, k % 2 ? LOOK.plate : LOOK.trim);
          sideStrip(c, x, x + 0.09, 0.68, 0.74, c.hw, k % 2 ? LOOK.trim : LOOK.plate);
        }
      } else sideStrip(c, xb, xa, 0.62, 0.74, c.hw, LOOK.trim);
    }
  } else if (style === 'police') {
    // livery band, lightbar, push bar
    sideStrip(c, c.x0 + 0.15, c.x1 - 0.15, 0.5, 0.74, c.hw, LOOK.blue);
    c.b.box(mid - 0.38, mid + 0.22, roof - 0.01, roof + 0.05, -0.66, 0.66, LOOK.trim, 0.02);
    c.b.box(mid - 0.34, mid + 0.18, roof + 0.05, roof + 0.18, -0.64, -0.03, LOOK.beaconRed, 0.03);
    c.b.box(mid - 0.34, mid + 0.18, roof + 0.05, roof + 0.18, 0.03, 0.64, LOOK.beaconBlue, 0.03);
    if (c.lv >= 1) {
      const x = c.x1;
      const y0 = c.design.sill + 0.05;
      c.b.box(x + 0.01, x + 0.045, y0, y0 + 0.36, -0.55, 0.55, LOOK.trim, 0.012);
      c.b.boxPair(x - 0.04, x + 0.045, y0 + 0.05, y0 + 0.42, 0.38, 0.46, LOOK.trim, 0.012);
    }
  }
}

function suv(c: Ctx): void {
  car(c, { tail: 'wagon' });
  const { b, hw, design: dz } = c;
  // dark fender flares and lower cladding
  for (const o of c.openings) flares(c, o, 0.07, hw - 0.04, hw + 0.025, LOOK.trim, 0.25);
  if (c.lv >= 1) sideStrip(c, c.x0 + 0.2, c.x1 - 0.2, dz.sill + dz.bevel, dz.sill + dz.bevel + 0.1, hw, LOOK.trim);
  if (c.lv >= 1) {
    // roof rails
    const roof = dz.roof;
    const xa = c.x0 + 0.35;
    const xb = c.m.axles[0]!.x - 0.95;
    const zr = hw - 0.06 - 0.13 - 0.1;
    b.boxPair(xa, xb, roof + 0.04, roof + 0.075, zr - 0.025, zr + 0.025, LOOK.trim, 0.012);
    b.boxPair(xa, xa + 0.08, roof - 0.01, roof + 0.05, zr - 0.02, zr + 0.02, LOOK.trim);
    b.boxPair(xb - 0.08, xb, roof - 0.01, roof + 0.05, zr - 0.02, zr + 0.02, LOOK.trim);
  }
  if (c.lv >= 2) b.box(c.x1 - 0.05, c.x1 + 0.03, dz.sill, dz.sill + 0.06, -0.5, 0.5, LOOK.metal, 0.02);
  if (c.lv >= 3) b.box(c.x0 - 0.03, c.x0 + 0.02, dz.belt - 0.05, dz.belt + 0.25, -0.3, 0.3, LOOK.trim, 0.03);
}

function hatchback(c: Ctx): void {
  const { g } = car(c, { tail: 'hatch' });
  if (c.lv >= 2) {
    // roof spoiler over the tailgate
    const [xr, yr] = g.profile[4]!;
    c.b.box(xr - 0.12, xr + 0.08, yr - 0.02, yr + 0.03, -g.hw + 0.22, g.hw - 0.22, LOOK.paint, 0.015);
  }
}

function pickup(c: Ctx): void {
  const { b, m, x0, x1, hw, design: dz } = c;
  const xf = m.axles[0]!.x;
  const ys = dz.sill;
  const belt = dz.belt;
  const cowl = xf - 0.4;
  const cabBack = cowl - 1.5;
  const floor = Math.max(...openingsIn(c, x0, cabBack, ys).map((o) => o.cy + o.r)) + 0.06;
  const rail = belt + 0.12;
  const lower: ProfilePoint[] = [
    P(x0, ys + 0.04),
    P(x0 + 0.12, ys),
    ...underside(c, x0, x1, ys),
    P(x1 - 0.14, ys),
    P(x1, ys + 0.04),
    P(x1, belt - 0.28),
    P(x1 - 0.05, belt - 0.14),
    P(x1 - 0.3, belt - 0.07),
    P(xf, belt - 0.05),
    P(cowl + 0.05, belt - 0.02),
    P(cabBack, belt),
    P(cabBack - 0.03, floor),
    P(x0 + 0.02, floor),
    P(x0, floor - 0.04),
  ];
  b.extrude(lower, -hw, hw, LOOK.paint, { bevel: dz.bevel });
  liners(c, openingsIn(c, x0, x1, ys), ys);
  // cab
  const gp: V2[] = [
    [cabBack + 0.02, belt - 0.03],
    [cowl + 0.04, belt - 0.04],
    [cowl - 0.55, dz.roof - 0.02],
    [cabBack + 0.25, dz.roof],
    [cabBack + 0.08, dz.roof - 0.04],
  ];
  const g = greenhouse(c, gp, hw - 0.06, 0.13, 0.05);
  wallGlass(c, g, gp[1]!, gp[2]!, 0.07, 0.07, 0.95);
  b.wallPanel(gp[4]!, gp[0]!, 0.15, 0.6, g.wall, 0.25, 0.004, LOOK.glass);
  sideWindows(c, g, belt + 0.03, [], 0.09);
  // bed: walls, bulkhead, tailgate and a dark floor
  const bx0 = x0;
  const bx1 = cabBack - 0.06;
  b.box(bx0, bx1, floor - 0.06, rail, hw - 0.07, hw, LOOK.paint, 0.025);
  b.box(bx0, bx1, floor - 0.06, rail, -hw, -hw + 0.07, LOOK.paint, 0.025);
  b.box(bx1 - 0.06, bx1, floor - 0.02, rail, -hw + 0.05, hw - 0.05, LOOK.paint, 0.02);
  b.box(bx0, bx0 + 0.06, floor - 0.06, rail - 0.02, -hw + 0.05, hw - 0.05, LOOK.paint, 0.02);
  b.panel(
    [
      [bx0 + 0.06, floor + 0.003, -hw + 0.07],
      [bx1 - 0.06, floor + 0.003, -hw + 0.07],
      [bx1 - 0.06, floor + 0.003, hw - 0.07],
      [bx0 + 0.06, floor + 0.003, hw - 0.07],
    ],
    LOOK.liner,
    [0, 1, 0],
  );
  if (c.lv >= 2) {
    // bed floor ribs and the tailgate handle
    for (let k = -2; k <= 2; k++) b.box(bx0 + 0.08, bx1 - 0.08, floor, floor + 0.015, k * 0.3 - 0.02, k * 0.3 + 0.02, LOOK.trim);
    b.box(bx0 - 0.012, bx0 + 0.01, rail - 0.12, rail - 0.08, -0.15, 0.15, LOOK.trim);
  }
  // front end: chrome grille and bumper; step bumper at the back
  b.box(x1 - 0.12, x1 + 0.03, ys + 0.02, ys + 0.22, -hw + 0.03, hw - 0.03, LOOK.chrome, 0.04);
  b.box(x0 - 0.03, x0 + 0.1, ys + 0.03, ys + 0.2, -hw + 0.03, hw - 0.03, LOOK.chrome, 0.04);
  b.box(x1 - 0.06, x1 + 0.008, ys + 0.24, belt - 0.2, -0.5, 0.5, LOOK.grille, 0.02);
  if (c.lv >= 1) for (let k = 0; k < 2; k++) b.box(x1, x1 + 0.014, ys + 0.3 + k * 0.12, ys + 0.33 + k * 0.12, -0.48, 0.48, LOOK.chrome);
  b.boxPair(x1 - 0.14, x1 + 0.01, belt - 0.27, belt - 0.15, hw - 0.36, hw - 0.06, LOOK.head, 0.02);
  indicatorsFront(c, x1 + 0.01, ys + 0.24, ys + 0.3, hw - 0.18, hw - 0.04);
  // vertical tail lights at the ends of the bed walls
  b.boxPair(x0 - 0.01, x0 + 0.04, floor + 0.02, rail - 0.06, hw - 0.07, hw + 0.004, LOOK.tail);
  indicatorsRear(c, x0 - 0.01, floor - 0.1, floor - 0.03, hw - 0.2, hw - 0.04);
  plates(c, ys + 0.06, ys + 0.24);
  for (const o of c.openings) flares(c, o, 0.05, hw - 0.04, hw + 0.02, LOOK.trim, 0.25);
  mirrors(c, cowl - 0.04, belt + 0.02, hw, 0.16, 0.12, LOOK.trim);
  seam(c, cowl - 0.02, ys + dz.bevel + 0.04, belt - 0.03, hw);
  seam(c, cabBack + 0.1, ys + dz.bevel + 0.04, belt - 0.03, hw);
  handle(c, cabBack + 0.25, belt - 0.1, hw);
}

// ---------------------------------------------------------------- vans, buses, trucks

function ambulance(c: Ctx): void {
  const { b, m, x0, x1, hw, design: dz } = c;
  const xf = m.axles[0]!.x;
  const boxEnd = xf - 0.95;
  const ys = dz.sill;
  const belt = dz.belt;
  const cowl = x1 - 0.75;
  const chw = hw - 0.08;
  // van cab: short bonnet
  const cab: ProfilePoint[] = [
    P(boxEnd - 0.1, ys - 0.02),
    ...underside(c, boxEnd - 0.1, x1, ys - 0.02),
    P(x1 - 0.14, ys - 0.05),
    P(x1, ys - 0.02),
    P(x1, belt - 0.42),
    P(x1 - 0.08, belt - 0.18),
    P(x1 - 0.45, belt - 0.06),
    P(cowl, belt),
    P(boxEnd - 0.1, belt),
  ];
  b.extrude(cab, -chw, chw, LOOK.paint, { bevel: dz.bevel });
  liners(c, openingsIn(c, boxEnd - 0.1, x1, ys - 0.02), ys - 0.02);
  const gp: V2[] = [
    [boxEnd - 0.1, belt - 0.03],
    [cowl + 0.04, belt - 0.04],
    [cowl - 0.6, 2.16],
    [boxEnd - 0.1, 2.16],
  ];
  const g = greenhouse(c, gp, chw - 0.03, 0.1, 0.05);
  wallGlass(c, g, gp[1]!, gp[2]!, 0.08, 0.07, 0.94);
  sideWindows(c, g, belt + 0.04, [], 0.09);
  // patient compartment
  const box: ProfilePoint[] = [
    P(x0, ys),
    ...underside(c, x0, boxEnd, ys),
    P(boxEnd, ys),
    P(boxEnd, dz.roof - 0.08),
    P(boxEnd - 0.08, dz.roof),
    P(x0 + 0.08, dz.roof),
    P(x0, dz.roof - 0.08),
  ];
  b.extrude(box, -hw, hw, LOOK.paint, { bevel: dz.bevel });
  liners(c, openingsIn(c, x0, boxEnd, ys), ys);
  // markings: red band around the box, rear doors and windows
  sideStrip(c, x0 + 0.04, boxEnd - 0.04, 1.1, 1.32, hw, LOOK.red);
  b.frontPanel(x0 - 0.003, -1, 1.1, 1.32, -hw + 0.05, hw - 0.05, LOOK.red);
  b.frontPanel(boxEnd + 0.003, 1, 2.2, 2.6, -hw + 0.12, hw - 0.12, LOOK.red);
  if (c.lv >= 1) {
    b.frontPanel(x0 - 0.004, -1, 1.65, 2.25, -hw + 0.18, -0.06, LOOK.glass);
    b.frontPanel(x0 - 0.004, -1, 1.65, 2.25, 0.06, hw - 0.18, LOOK.glass);
    c.b.sidePanel([[boxEnd - 0.95, 1.6], [boxEnd - 0.25, 1.6], [boxEnd - 0.25, 2.2], [boxEnd - 0.95, 2.2]], () => hw, 0.004, LOOK.glass);
  }
  if (c.lv >= 2) {
    b.frontPanel(x0 - 0.005, -1, ys + 0.12, dz.roof - 0.12, -0.006, 0.006, LOOK.seam);
    seam(c, boxEnd - 1.1, ys + 0.15, dz.roof - 0.15, hw);
    seam(c, boxEnd - 0.1, ys + 0.15, dz.roof - 0.15, hw);
    seam(c, cowl - 0.05, ys + 0.1, belt - 0.03, chw);
  }
  // beacons at the four top corners of the box and a lightbar over the cab
  const y = dz.roof;
  b.box(boxEnd - 0.55, boxEnd - 0.05, y - 0.01, y + 0.13, -hw + 0.12, -0.04, LOOK.beaconRed, 0.03);
  b.box(boxEnd - 0.55, boxEnd - 0.05, y - 0.01, y + 0.13, 0.04, hw - 0.12, LOOK.beaconBlue, 0.03);
  b.box(x0 + 0.05, x0 + 0.35, y - 0.01, y + 0.12, -hw + 0.1, -hw + 0.4, LOOK.beaconRed, 0.03);
  b.box(x0 + 0.05, x0 + 0.35, y - 0.01, y + 0.12, hw - 0.4, hw - 0.1, LOOK.beaconBlue, 0.03);
  // front: grille, lamps, bumper
  b.box(x1 - 0.12, x1 + 0.03, ys - 0.04, ys + 0.2, -chw + 0.02, chw - 0.02, LOOK.trim, 0.04);
  b.box(x1 - 0.06, x1 + 0.008, ys + 0.22, belt - 0.46, -0.5, 0.5, LOOK.grille, 0.02);
  b.boxPair(x1 - 0.14, x1 + 0.01, belt - 0.46, belt - 0.32, chw - 0.38, chw - 0.06, LOOK.head, 0.02);
  indicatorsFront(c, x1 + 0.01, ys + 0.22, ys + 0.28, chw - 0.18, chw - 0.04);
  // rear: step, tall lamps
  b.box(x0 - 0.04, x0 + 0.1, ys - 0.06, ys + 0.12, -hw + 0.05, hw - 0.05, LOOK.trim, 0.03);
  b.boxPair(x0 - 0.008, x0 + 0.06, ys + 0.3, ys + 0.72, hw - 0.18, hw - 0.04, LOOK.tail, 0.015);
  indicatorsRear(c, x0 - 0.008, ys + 0.2, ys + 0.28, hw - 0.18, hw - 0.04);
  plates(c, ys + 0.04, ys + 0.14);
  mirrors(c, cowl - 0.05, belt + 0.1, chw, 0.18, 0.2, LOOK.trim);
}

function bus(c: Ctx): void {
  const { b, x0, x1, hw, design: dz, m } = c;
  const ys = dz.sill;
  const top = dz.roof;
  const prof: ProfilePoint[] = [
    P(x0, ys + 0.05),
    P(x0 + 0.2, ys),
    ...underside(c, x0, x1, ys),
    P(x1 - 0.2, ys),
    P(x1, ys + 0.03),
    P(x1, 2.62),
    P(x1 - 0.1, top - 0.12),
    P(x1 - 0.35, top),
    P(x0 + 0.3, top),
    P(x0 + 0.06, top - 0.1),
    P(x0, top - 0.35),
  ];
  b.extrude(prof, -hw, hw, LOOK.paint, { bevel: dz.bevel });
  liners(c, openingsIn(c, x0, x1, ys), ys);
  const sideZ = hw;
  // window band: dark band, then glass bays separated by pillars
  const wy0 = dz.belt;
  const wy1 = 2.62;
  sideStrip(c, x0 + 0.3, x1 - 0.25, wy0 - 0.04, wy1 + 0.04, sideZ, LOOK.trim, 0.002);
  const bays = Math.max(4, Math.round((x1 - x0 - 0.8) / 1.35));
  const bayW = (x1 - x0 - 0.8) / bays;
  const doors: [number, number][] = [
    [x1 - 1.55, x1 - 0.4],
    [m.axles[0]!.x - 3.1, m.axles[0]!.x - 1.95],
  ];
  for (let k = 0; k < bays; k++) {
    const xa = x0 + 0.4 + k * bayW + 0.05;
    const xb = xa + bayW - 0.1;
    for (const s of [-1, 1] as const) {
      // the right side has the doors: no window bay over them
      let ranges: [number, number][] = [[xa, xb]];
      if (s === 1) {
        for (const [d0, d1] of doors) {
          ranges = ranges.flatMap(([a, z]) => {
            if (d1 <= a || d0 >= z) return [[a, z] as [number, number]];
            const r: [number, number][] = [];
            if (d0 - 0.05 > a + 0.15) r.push([a, d0 - 0.05]);
            if (d1 + 0.05 < z - 0.15) r.push([d1 + 0.05, z]);
            return r;
          });
        }
      }
      for (const [a, z] of ranges) b.sidePanel([[a, wy0], [z, wy0], [z, wy1], [a, wy1]], () => sideZ, 0.005, LOOK.glass, s);
    }
  }
  for (const [d0, d1] of doors) {
    b.sidePanel([[d0 - 0.04, ys + 0.12], [d1 + 0.04, ys + 0.12], [d1 + 0.04, wy1 + 0.06], [d0 - 0.04, wy1 + 0.06]], () => sideZ, 0.004, LOOK.trim, 1);
    const mid = (d0 + d1) / 2;
    b.sidePanel([[d0, ys + 0.16], [mid - 0.015, ys + 0.16], [mid - 0.015, wy1], [d0, wy1]], () => sideZ, 0.007, LOOK.glass, 1);
    b.sidePanel([[mid + 0.015, ys + 0.16], [d1, ys + 0.16], [d1, wy1], [mid + 0.015, wy1]], () => sideZ, 0.007, LOOK.glass, 1);
  }
  // windscreen, destination sign, rear window
  b.frontPanel(x1 + 0.004, 1, 1.0, 2.5, -hw + 0.1, hw - 0.1, LOOK.glass);
  b.box(x1 - 0.1, x1 + 0.01, 2.54, 2.78, -0.85, 0.85, LOOK.sign, 0.015);
  b.frontPanel(x0 - 0.004, -1, 1.85, 2.55, -hw + 0.25, hw - 0.25, LOOK.glass);
  if (c.lv >= 1) b.frontPanel(x0 - 0.004, -1, 0.75, 1.4, -hw + 0.3, hw - 0.3, LOOK.grille);
  // roof equipment
  if (c.lv >= 1) b.box(-1.9, 0.3, top - 0.02, top + 0.26, -0.8, 0.8, LOOK.white, 0.07);
  if (c.lv >= 2) b.box(x0 + 0.6, x0 + 1.6, top - 0.02, top + 0.16, -0.6, 0.6, LOOK.white, 0.05);
  // bumpers, lamps
  b.box(x1 - 0.1, x1 + 0.03, ys + 0.03, ys + 0.3, -hw + 0.03, hw - 0.03, LOOK.trim, 0.05);
  b.box(x0 - 0.03, x0 + 0.1, ys + 0.05, ys + 0.32, -hw + 0.03, hw - 0.03, LOOK.trim, 0.05);
  b.boxPair(x1 - 0.06, x1 + 0.012, ys + 0.38, ys + 0.54, hw - 0.42, hw - 0.08, LOOK.head, 0.02);
  indicatorsFront(c, x1 + 0.012, ys + 0.56, ys + 0.64, hw - 0.3, hw - 0.08);
  b.boxPair(x0 - 0.012, x0 + 0.06, ys + 0.4, ys + 0.9, hw - 0.22, hw - 0.06, LOOK.tail, 0.02);
  indicatorsRear(c, x0 - 0.012, ys + 0.92, ys + 1.04, hw - 0.22, hw - 0.06);
  plates(c, ys + 0.08, ys + 0.1);
  // mudguard flares over the twin rear tyres
  for (const o of c.openings) {
    if (!o.axles.some((a) => m.axles[a]!.dual)) continue;
    flares(c, o, 0.05, hw - 0.04, Math.max(...o.axles.map((a) => outerTyreFace(m, a))) + 0.025, LOOK.trim, 0.25);
  }
  if (c.lv >= 1) {
    b.boxPair(x1 - 0.3, x1 - 0.12, 2.2, 2.62, hw + 0.04, hw + 0.12, LOOK.trim, 0.02);
    b.boxPair(x1 - 0.32, x1 - 0.2, 2.5, 2.55, hw - 0.02, hw + 0.08, LOOK.trim);
  }
}

/** Cab-over cab (truck, fire engine) from cab0 to the front, with the front arch cut. */
function coeCab(c: Ctx, cab0: number, chw: number, l: Look, crewDoors: boolean): void {
  const { b, x1, design: dz } = c;
  const ys = dz.sill;
  const top = dz.roof;
  const prof: ProfilePoint[] = [
    P(cab0, ys),
    ...underside(c, cab0, x1, ys),
    P(x1 - 0.12, ys - 0.1),
    P(x1, ys - 0.1),
    P(x1, 1.55),
    P(x1 - 0.12, top - 0.3),
    P(x1 - 0.35, top),
    P(cab0 + 0.06, top),
    P(cab0, top - 0.06),
  ];
  b.extrude(prof, -chw, chw, l, { bevel: dz.bevel });
  liners(c, openingsIn(c, cab0, x1, ys), ys);
  // windscreen on the raked front wall
  const hwFn = () => chw - dz.bevel;
  b.wallPanel([x1, 1.55], [x1 - 0.12, top - 0.3], 0.08, 0.92, hwFn, 0.1, 0.004, LOOK.glass);
  const capFn = () => chw;
  b.sidePanel([[x1 - 1.05, 1.68], [x1 - 0.22, 1.68], [x1 - 0.2, top - 0.38], [x1 - 1.05, top - 0.38]], capFn, 0.004, LOOK.glass);
  if (crewDoors) b.sidePanel([[cab0 + 0.25, 1.68], [x1 - 1.2, 1.68], [x1 - 1.2, top - 0.38], [cab0 + 0.25, top - 0.38]], capFn, 0.004, LOOK.glass);
  seam(c, x1 - 1.12, ys + 0.2, top - 0.3, chw);
  if (crewDoors) seam(c, cab0 + 0.12, ys + 0.2, top - 0.3, chw);
  handle(c, x1 - 1.0, 1.55, chw);
  // grille, bumper, lamps
  b.frontPanel(x1 + 0.004, 1, 0.85, 1.45, -0.6, 0.6, LOOK.grille);
  if (c.lv >= 2) for (let k = 0; k < 4; k++) b.box(x1, x1 + 0.015, 0.92 + k * 0.14, 0.95 + k * 0.14, -0.58, 0.58, LOOK.chrome);
  b.box(x1 - 0.1, x1 + 0.035, 0.3, 0.6, -chw, chw, l === LOOK.white ? LOOK.trim : LOOK.chrome, 0.04);
  b.boxPair(x1 - 0.06, x1 + 0.012, 0.64, 0.8, chw - 0.42, chw - 0.08, LOOK.head, 0.02);
  indicatorsFront(c, x1 + 0.012, 0.66, 0.78, chw - 0.07, chw + 0.005);
  if (c.lv >= 1) {
    // big mirrors on arms
    b.boxPair(x1 - 0.34, x1 - 0.26, 2.05, 2.1, chw - 0.02, chw + 0.14, LOOK.trim);
    b.boxPair(x1 - 0.36, x1 - 0.24, 1.65, 2.2, chw + 0.1, chw + 0.17, LOOK.trim, 0.02);
  }
}

function truck(c: Ctx): void {
  const { b, m, x0, x1, hw, design: dz } = c;
  const cab0 = x1 - 1.95;
  const chw = hw - 0.04;
  coeCab(c, cab0, chw, LOOK.white, false);
  // wind deflector up to the box roof
  const boxTop = 3.35;
  b.extrude(
    [
      [x1 - 0.5, dz.roof - 0.02],
      [cab0 + 0.12, dz.roof - 0.02],
      [cab0 + 0.12, boxTop - 0.05],
      [cab0 + 0.4, boxTop - 0.05],
    ],
    -chw + 0.1,
    chw - 0.1,
    LOOK.white,
    { bevel: 0.05, taper: 0.06 },
  );
  // chassis rails between the twin tyres
  const rearOpen = c.openings.filter((o) => o.axles.some((a) => m.axles[a]!.dual));
  const zi = Math.min(...m.axles.map((_, i) => wellInner(m, i))) - 0.01;
  const tandemTop = Math.max(...rearOpen.map((o) => o.cy + o.r));
  const boxBottom = tandemTop + 0.06;
  b.box(x0 + 0.1, cab0 + 0.4, 0.55, boxBottom + 0.01, -zi, zi, LOOK.trim);
  // cargo box
  const bx1 = cab0 - 0.12;
  b.extrude(
    [
      [x0, boxBottom],
      [bx1, boxBottom],
      [bx1, boxTop],
      [x0, boxTop],
    ],
    -hw,
    hw,
    LOOK.paint,
    { bevel: 0.05 },
  );
  // tandem mudguards, flat-topped over both axles
  for (const o of rearOpen) {
    const zo = Math.max(...o.axles.map((a) => outerTyreFace(m, a))) + 0.03;
    flares(c, o, 0.035, zi + 0.02, zo, LOOK.trim, 0.05);
  }
  // rear: under-ride bar, lamps, doors
  b.box(x0 - 0.03, x0 + 0.08, 0.45, 0.6, -hw + 0.12, hw - 0.12, LOOK.trim, 0.02);
  b.boxPair(x0 - 0.012, x0 + 0.05, boxBottom + 0.05, boxBottom + 0.22, hw - 0.36, hw - 0.06, LOOK.tail, 0.015);
  indicatorsRear(c, x0 - 0.012, boxBottom + 0.24, boxBottom + 0.32, hw - 0.3, hw - 0.06);
  plates(c, 0.65, 0.63);
  if (c.lv >= 2) {
    b.frontPanel(x0 - 0.004, -1, boxBottom + 0.08, boxTop - 0.08, -0.006, 0.006, LOOK.seam);
    for (const z of [-0.3, 0.3]) b.box(x0 - 0.025, x0 + 0.005, boxBottom + 0.1, boxTop - 0.1, z - 0.02, z + 0.02, LOOK.metal);
  }
  // side guards and the fuel tank between the axles
  const fo = c.openings.find((o) => o.axles.includes(0))!;
  const ro = rearOpen.reduce((p, q) => (q.x1 > p.x1 ? q : p));
  if (c.lv >= 1) {
    const ga = ro.x1 + ro.r + 0.1;
    const gb = fo.x0 - fo.r - 0.1;
    b.boxPair(ga, gb, 0.5, 0.58, hw - 0.1, hw - 0.05, LOOK.metal);
    b.boxPair(ga, gb, 0.78, 0.86, hw - 0.1, hw - 0.05, LOOK.metal);
    b.box(gb - 1.0, gb - 0.15, 0.45, 0.95, -hw + 0.14, -zi - 0.04, LOOK.metal, 0.16);
  }
  if (c.lv >= 2) b.box(ro.x1 + ro.r + 0.2, ro.x1 + ro.r + 0.9, 0.5, 0.9, zi + 0.04, hw - 0.14, LOOK.trim, 0.05);
  if (c.lv >= 3) for (const x of [x0 + 0.2, (x0 + bx1) / 2, bx1 - 0.2]) b.boxPair(x - 0.04, x + 0.04, boxBottom + 0.1, boxBottom + 0.16, hw, hw + 0.012, LOOK.reflector);
}

function fire(c: Ctx): void {
  const { b, m, x0, x1, hw, design: dz } = c;
  const cab0 = x1 - 2.75;
  const chw = hw - 0.03;
  coeCab(c, cab0, chw, LOOK.paint, true);
  const ys = dz.sill;
  const bodyTop = 2.55;
  const bx1 = cab0 - 0.08;
  const body: ProfilePoint[] = [P(x0, ys), ...underside(c, x0, bx1, ys), P(bx1, ys), P(bx1, bodyTop), P(x0 + 0.06, bodyTop), P(x0, bodyTop - 0.06)];
  b.extrude(body, -hw, hw, LOOK.paint, { bevel: dz.bevel });
  liners(c, openingsIn(c, x0, bx1, ys), ys);
  // compartments (roller shutters) between and above the wheels
  const rear = c.openings.filter((o) => o.axles.some((a) => m.axles[a]!.dual)).reduce((p, q) => (q.x1 > p.x1 ? q : p));
  const ra = rear.x0 - rear.r;
  const rb = rear.x1 + rear.r;
  const comps: [number, number, number, number][] = [
    [rb + 0.08, (rb + bx1) / 2 - 0.04, ys + 0.18, bodyTop - 0.12],
    [(rb + bx1) / 2 + 0.04, bx1 - 0.1, ys + 0.18, bodyTop - 0.12],
    [ra + 0.05, rb - 0.05, rear.cy + rear.r + 0.1, bodyTop - 0.12],
    [x0 + 0.1, ra - 0.08, ys + 0.18, bodyTop - 0.12],
  ];
  for (const [xa, xb, y0, y1] of comps) {
    if (xb - xa < 0.2) continue;
    b.sidePanel([[xa, y0], [xb, y0], [xb, y1], [xa, y1]], () => hw, 0.004, LOOK.shutter);
    if (c.lv >= 2) for (let y = y0 + 0.14; y < y1 - 0.05; y += 0.14) b.sidePanel([[xa, y - 0.008], [xb, y - 0.008], [xb, y + 0.008], [xa, y + 0.008]], () => hw, 0.007, LOOK.seam);
  }
  // white stripe along the cab and the body sill
  sideStrip(c, cab0 + 0.05, x1 - 0.05, 1.2, 1.32, chw, LOOK.white);
  sideStrip(c, x0 + 0.04, bx1 - 0.04, ys + 0.05, ys + 0.14, hw, LOOK.white);
  // roof: lightbar over the cab, ladder over everything
  const roof = dz.roof;
  b.box(x1 - 1.0, x1 - 0.45, roof - 0.01, roof + 0.14, -chw + 0.15, -0.03, LOOK.beaconRed, 0.03);
  b.box(x1 - 1.0, x1 - 0.45, roof - 0.01, roof + 0.14, 0.03, chw - 0.15, LOOK.beaconBlue, 0.03);
  b.boxPair(x0 + 0.04, x0 + 0.3, bodyTop - 0.01, bodyTop + 0.13, hw - 0.3, hw - 0.06, LOOK.beaconRed, 0.03);
  if (c.lv >= 1) {
    const ly = roof + 0.2;
    const lx0 = x0 + 0.25;
    const lx1 = x1 - 1.15;
    b.boxPair(lx0, lx1, ly, ly + 0.09, 0.38, 0.46, LOOK.metal, 0.015);
    for (const [x, base] of [
      [x0 + 0.6, bodyTop],
      [bx1 - 0.5, bodyTop],
      [x1 - 1.3, roof],
    ] as [number, number][]) b.boxPair(x - 0.05, x + 0.05, base, ly + 0.02, 0.36, 0.48, LOOK.metal);
    if (c.lv >= 2) for (let x = lx0 + 0.2; x < lx1 - 0.1; x += 0.35) b.box(x - 0.02, x + 0.02, ly + 0.02, ly + 0.07, -0.38, 0.38, LOOK.metal);
    // roof lockers along the body
    b.box(ra, bx1 - 0.6, bodyTop - 0.01, bodyTop + 0.22, -hw + 0.08, -0.55, LOOK.shutter, 0.03);
    b.box(ra, bx1 - 0.6, bodyTop - 0.01, bodyTop + 0.22, 0.55, hw - 0.08, LOOK.shutter, 0.03);
  }
  // rear end
  b.box(x0 - 0.04, x0 + 0.08, ys - 0.1, ys + 0.1, -hw + 0.05, hw - 0.05, LOOK.metal, 0.02);
  b.boxPair(x0 - 0.012, x0 + 0.05, ys + 0.25, ys + 0.6, hw - 0.2, hw - 0.05, LOOK.tail, 0.015);
  indicatorsRear(c, x0 - 0.012, ys + 0.62, ys + 0.72, hw - 0.2, hw - 0.05);
  b.frontPanel(x0 - 0.004, -1, ys + 0.8, bodyTop - 0.15, -hw + 0.15, hw - 0.15, LOOK.shutter);
  plates(c, 0.6, ys - 0.05);
  // tread-plate mudguards over the twin tyres
  for (const o of c.openings) {
    if (!o.axles.some((a) => m.axles[a]!.dual)) continue;
    flares(c, o, 0.04, hw - 0.04, Math.max(...o.axles.map((a) => outerTyreFace(m, a))) + 0.025, LOOK.metal, 0.12);
  }
}

/**
 * Body geometry of a vehicle with mechanics `m` at a detail level. Wheels are not part of it:
 * `VehicleWheels` draws them.
 */
export function bodyGeometry(m: VehicleMechanics, detail: BodyDetail): THREE.BufferGeometry {
  const design = DESIGN[m.body];
  const c: Ctx = {
    b: new BodyBuilder(detail),
    m,
    d: detail,
    lv: detail.level,
    x0: -m.length / 2 + design.trimRear,
    x1: m.length / 2 - design.trimFront,
    hw: m.width / 2,
    openings: archOpenings(m),
    design,
  };
  switch (m.body) {
    case 'sedan':
    case 'taxi':
    case 'police':
      sedanLike(c, m.body);
      break;
    case 'hatchback':
      hatchback(c);
      break;
    case 'suv':
      suv(c);
      break;
    case 'pickup':
      pickup(c);
      break;
    case 'ambulance':
      ambulance(c);
      break;
    case 'bus':
      bus(c);
      break;
    case 'truck':
      truck(c);
      break;
    case 'fire':
      fire(c);
      break;
  }
  return c.b.geometry();
}
