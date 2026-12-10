/**
 * Where every wheel of a vehicle sits, derived only from `VehicleMechanics` (no three.js, so it can
 * be unit-tested and shared by the wheel instances and the body models).
 *
 * Vehicle local frame: +x forward, +y up, +z right; origin at the body centre on the road.
 * A wheel's centre is at (axle.x, r, z); its axle is the local z axis.
 */
import type { AxleSpec, VehicleMechanics } from '../../simulation/traffic/VehicleMechanics';

/** Gap between the two tyres of a twin pair, m. */
export const DUAL_GAP = 0.04;
/** Clearance between a tyre and its wheel well, m. */
export const WELL_CLEARANCE = 0.04;

export interface WheelSlot {
  /** Index into `mechanics.axles` (0 = steered front axle). */
  axle: number;
  /** Wheel centre in the vehicle frame, m. */
  x: number;
  y: number;
  z: number;
  /** −1 left, +1 right. */
  side: -1 | 1;
  steered: boolean;
  /** 0 single tyre, 1 inner tyre of a twin pair, 2 outer tyre of a twin pair. */
  twin: 0 | 1 | 2;
  radius: number;
  width: number;
}

/** Every wheel of a vehicle, front axle first, left before right, inner before outer. */
export function wheelLayout(m: VehicleMechanics): WheelSlot[] {
  const out: WheelSlot[] = [];
  const r = m.wheelRadius;
  const w = m.tyreWidth;
  m.axles.forEach((a, i) => {
    for (const side of [-1, 1] as const) {
      const c = a.track / 2;
      if (a.dual) {
        const d = w / 2 + DUAL_GAP / 2;
        out.push({ axle: i, x: a.x, y: r, z: side * (c - d), side, steered: a.steered, twin: 1, radius: r, width: w });
        out.push({ axle: i, x: a.x, y: r, z: side * (c + d), side, steered: a.steered, twin: 2, radius: r, width: w });
      } else out.push({ axle: i, x: a.x, y: r, z: side * c, side, steered: a.steered, twin: 0, radius: r, width: w });
    }
  });
  return out;
}

/** Half-width of the body over an axle's wheel wells: the body keeps |z| below this. */
export function wellInner(m: VehicleMechanics, axle: number): number {
  const a = m.axles[axle];
  if (!a) throw new Error(`no axle ${axle}`);
  const r = m.wheelRadius;
  const w = m.tyreWidth;
  // innermost tyre face, straight ahead
  const inner = a.track / 2 - (a.dual ? w + DUAL_GAP / 2 : w / 2);
  if (!a.steered) return inner - WELL_CLEARANCE;
  // a steered wheel at full lock swings its inner tread corner further in
  const s = Math.sin(m.maxSteer);
  const c = Math.cos(m.maxSteer);
  return a.track / 2 - (w / 2) * c - r * s - WELL_CLEARANCE;
}

/** Smallest tyre-to-arch gap at the largest body motion, m. */
export const ARCH_CLEARANCE = 0.02;
/** Allowance for the arch turning with the body and a steered tyre's corners, m. */
export const ARCH_ALLOWANCE = 0.005;
/** Smallest static gap above a tyre, m (the look of a car at rest). */
export const ARCH_MIN_GAP = 0.045;

/** Pitch pivot along the body: midway between the steered axle and the rear reference axle, m. */
export function pitchPivotX(m: VehicleMechanics): number {
  return ((m.axles[0] as AxleSpec).x + m.rearRefX) / 2;
}

/** Outer face of the outermost tyre over an axle, |z| in m. */
export function outerTyreFace(m: VehicleMechanics, axle: number): number {
  const a = m.axles[axle];
  if (!a) throw new Error(`no axle ${axle}`);
  return a.track / 2 + (a.dual ? m.tyreWidth + DUAL_GAP / 2 : m.tyreWidth / 2);
}

/**
 * Largest drop of the body over an axle's tyres, m: the heave limit plus the larger of the pitch
 * limit and the roll limit times their lever arms. The springs of `VehicleDynamics` clamp roll,
 * pitch and heave to these limits.
 * - Pitch lever: from the pitch pivot to the axle, plus 0.15 R for the arch ahead of (or behind)
 *   the axle, plus, on a steered axle, the tread corner swung forwards at full lock.
 * - Roll lever: to the outer tyre face.
 */
export function archDrop(m: VehicleMechanics, axle: number): number {
  const a = m.axles[axle];
  if (!a) throw new Error(`no axle ${axle}`);
  const R = m.wheelRadius + ARCH_MIN_GAP;
  const lever = Math.abs(a.x - pitchPivotX(m)) + 0.15 * R + (a.steered ? (m.tyreWidth / 2) * Math.sin(m.maxSteer) : 0);
  const pitch = lever * Math.sin(m.pitchMax);
  const roll = outerTyreFace(m, axle) * Math.sin(m.rollMax);
  return m.heaveMax + Math.max(pitch, roll);
}

/** Static gap between the top of an axle's tyres and its arch, m. */
export function archGap(m: VehicleMechanics, axle: number): number {
  const a = m.axles[axle];
  // a steered tyre at full lock lifts its tread corners towards the arch by about r(1/cos(atan(w sinδ / 2r)) − 1)
  const lock = a?.steered ? Math.hypot(m.wheelRadius, (m.tyreWidth / 2) * Math.sin(m.maxSteer)) - m.wheelRadius : 0;
  return Math.max(ARCH_MIN_GAP, archDrop(m, axle) + ARCH_CLEARANCE + ARCH_ALLOWANCE + lock);
}

/** Radius of an axle's wheel arch about the wheel centre, m. */
export function archRadius(m: VehicleMechanics, axle: number): number {
  return m.wheelRadius + archGap(m, axle);
}

/**
 * Wheel openings along the body side, rear first: one per axle, and one long opening over a tandem
 * whose arches would touch. Each is a half circle of radius R about the wheel centre height, with a
 * straight top between the two centres of a tandem.
 */
export interface ArchOpening {
  /** Centre of the rear and front half circle, m (equal for a single axle). */
  x0: number;
  x1: number;
  /** Centre height (the wheel radius) and arch radius, m. */
  cy: number;
  r: number;
  /** Axles under this opening. */
  axles: number[];
}

export function archOpenings(m: VehicleMechanics): ArchOpening[] {
  const list = m.axles
    .map((a, i) => ({ x0: a.x, x1: a.x, cy: m.wheelRadius, r: archRadius(m, i), axles: [i] }))
    .sort((p, q) => p.x0 - q.x0);
  const out: ArchOpening[] = [];
  for (const o of list) {
    const last = out[out.length - 1];
    if (last && o.x0 - o.r < last.x1 + last.r + 0.25) {
      last.x1 = o.x1;
      last.r = Math.max(last.r, o.r);
      last.axles.push(...o.axles);
    } else out.push({ ...o, axles: [...o.axles] });
  }
  return out;
}
