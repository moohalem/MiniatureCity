/**
 * Mechanical specification of every vehicle kind and body variant: the one source of truth for
 * dimensions, axle positions, wheel sizes, steering limits and the visual suspension constants.
 *
 * Pure data, no three.js. The simulation uses it for the derived dynamics (VehicleDynamics), the
 * renderer will use it for wheel and body geometry (Phase 6B/6C). The axle positions, tracks and
 * wheel radii are taken from the v0.5.2 box models (docs/phase-6-vehicle-architecture.md §1.4);
 * the overall length and width are always the simulation footprint (`SPECS`), so the hatchback,
 * SUV and pickup keep their axles and wheelbase but no longer draw shorter or longer than they drive.
 *
 * Conventions: vehicle local frame +x forward, +z right, +y up; x positions from the body centre.
 */
import type { VehicleKind } from './Vehicle';
import { SPECS } from './Vehicle';

export type WheelStyle = 'alloy' | 'steel' | 'heavy';
export type BodyStyle = 'sedan' | 'hatchback' | 'suv' | 'pickup' | 'taxi' | 'police' | 'bus' | 'truck' | 'ambulance' | 'fire';

export interface AxleSpec {
  /** Axle centre along the body, m from the body centre (+ forward). */
  readonly x: number;
  /** Distance between the left and right wheel centres, m. */
  readonly track: number;
  readonly steered: boolean;
  /** Twin tyres per side. */
  readonly dual: boolean;
}

export interface VehicleMechanics {
  readonly body: BodyStyle;
  readonly wheelStyle: WheelStyle;
  /** Overall body length and width, m: the simulation footprint (SPECS). */
  readonly length: number;
  readonly width: number;
  /** Tyre outer radius, m. */
  readonly wheelRadius: number;
  /** Tyre tread width, m (one tyre of a dual pair). */
  readonly tyreWidth: number;
  /** Rim radius / wheel radius. */
  readonly rimRatio: number;
  /** Front to back. */
  readonly axles: readonly AxleSpec[];
  /** Steered axle x minus rear reference x, m. */
  readonly wheelbase: number;
  /** Rear reference axle x: the rear axle, or the midpoint of a tandem. */
  readonly rearRefX: number;
  /** Front bumper to steered axle, m. */
  readonly frontOverhang: number;
  /** Front track, m. */
  readonly frontTrack: number;
  /** Largest road-wheel angle of the inner front wheel, rad. */
  readonly maxSteer: number;
  /** Largest steering rate of the bicycle (centre) angle, rad/s. */
  readonly steerRate: number;
  /** Body roll and pitch pivot above the ground, m. */
  readonly rollCentreHeight: number;
  /** Natural frequency of the body springs, Hz. */
  readonly suspensionHz: number;
  /** Damping ratio ζ of the body springs. */
  readonly damping: number;
  /** Roll per m/s² of lateral acceleration, rad. */
  readonly rollGain: number;
  /** Pitch per m/s² of longitudinal acceleration, rad. */
  readonly pitchGain: number;
  readonly rollMax: number;
  readonly pitchMax: number;
  /** Heave (body drop) per m/s² of |longitudinal acceleration|, m. */
  readonly heaveGain: number;
  readonly heaveMax: number;
}

const DEG = Math.PI / 180;

interface Suspension {
  hz: number;
  zeta: number;
  roll: number; // °/(m/s²)
  rollMax: number; // °
  pitch: number; // °/(m/s²)
  pitchMax: number; // °
  heave: number; // m/(m/s²)
  heaveMax: number; // m
}

// docs/phase-6-vehicle-architecture.md §3.4
const S_CAR: Suspension = { hz: 1.5, zeta: 0.6, roll: 0.55, rollMax: 2.5, pitch: 0.3, pitchMax: 2.0, heave: 0.002, heaveMax: 0.015 };
// Phase 6C: SUVs and pickups ride softer, with more travel; the bus's roll is restrained.
const S_SOFT: Suspension = { hz: 1.35, zeta: 0.55, roll: 0.65, rollMax: 3.0, pitch: 0.35, pitchMax: 2.3, heave: 0.0025, heaveMax: 0.018 };
const S_FAST: Suspension = { hz: 1.6, zeta: 0.6, roll: 0.5, rollMax: 2.5, pitch: 0.3, pitchMax: 2.0, heave: 0.002, heaveMax: 0.015 };
const S_BUS: Suspension = { hz: 1.1, zeta: 0.7, roll: 0.45, rollMax: 1.8, pitch: 0.2, pitchMax: 1.2, heave: 0.0015, heaveMax: 0.012 };
const S_HEAVY: Suspension = { hz: 1.2, zeta: 0.7, roll: 0.5, rollMax: 2.0, pitch: 0.2, pitchMax: 1.2, heave: 0.0015, heaveMax: 0.012 };
const S_AMB: Suspension = { hz: 1.3, zeta: 0.65, roll: 0.6, rollMax: 2.5, pitch: 0.25, pitchMax: 1.5, heave: 0.002, heaveMax: 0.015 };

interface Def {
  body: BodyStyle;
  kind: VehicleKind;
  style: WheelStyle;
  r: number;
  tyre: number;
  rim: number;
  /** Axle x positions, front first; tandems listed rear-most last. */
  xs: readonly number[];
  /** Front track (and rear, unless `rearTrack`). */
  track: number;
  /** Rear track to the centre of a twin-tyre pair (narrower, so the outer tyre stays within the body). */
  rearTrack?: number;
  /** Rear axles with twin tyres. */
  dual: boolean;
  maxSteerDeg: number;
  rateDeg: number;
  rc: number;
  susp: Suspension;
}

function build(d: Def): VehicleMechanics {
  const spec = SPECS[d.kind];
  const front = d.xs[0] as number;
  const rears = d.xs.slice(1);
  const rearRefX = rears.reduce((a, x) => a + x, 0) / rears.length;
  const axles: AxleSpec[] = d.xs.map((x, i) => ({ x, track: i === 0 ? d.track : (d.rearTrack ?? d.track), steered: i === 0, dual: i > 0 && d.dual }));
  const s = d.susp;
  return Object.freeze({
    body: d.body,
    wheelStyle: d.style,
    length: spec.length,
    width: spec.width,
    wheelRadius: d.r,
    tyreWidth: d.tyre,
    rimRatio: d.rim,
    axles: Object.freeze(axles.map((a) => Object.freeze(a))),
    wheelbase: front - rearRefX,
    rearRefX,
    frontOverhang: spec.length / 2 - front,
    frontTrack: d.track,
    maxSteer: d.maxSteerDeg * DEG,
    steerRate: d.rateDeg * DEG,
    rollCentreHeight: d.rc,
    suspensionHz: s.hz,
    damping: s.zeta,
    rollGain: s.roll * DEG,
    pitchGain: s.pitch * DEG,
    rollMax: s.rollMax * DEG,
    pitchMax: s.pitchMax * DEG,
    heaveGain: s.heave,
    heaveMax: s.heaveMax,
  });
}

// Inner-wheel limits: 42° for cars (≈ 35–36° bicycle angle, which covers the p95 of every car's
// implied steering, §2.5), 45° for long-wheelbase vehicles.
const CARS: readonly VehicleMechanics[] = [
  build({ body: 'sedan', kind: 'car', style: 'alloy', r: 0.33, tyre: 0.22, rim: 0.62, xs: [1.35, -1.35], track: 1.58, dual: false, maxSteerDeg: 42, rateDeg: 90, rc: 0.35, susp: S_CAR }),
  build({ body: 'hatchback', kind: 'car', style: 'alloy', r: 0.32, tyre: 0.21, rim: 0.62, xs: [1.2, -1.25], track: 1.58, dual: false, maxSteerDeg: 42, rateDeg: 90, rc: 0.35, susp: S_CAR }),
  build({ body: 'suv', kind: 'car', style: 'alloy', r: 0.4, tyre: 0.25, rim: 0.6, xs: [1.45, -1.45], track: 1.64, dual: false, maxSteerDeg: 42, rateDeg: 90, rc: 0.45, susp: S_SOFT }),
  build({ body: 'pickup', kind: 'car', style: 'steel', r: 0.38, tyre: 0.25, rim: 0.55, xs: [1.55, -1.55], track: 1.64, dual: false, maxSteerDeg: 42, rateDeg: 90, rc: 0.45, susp: S_SOFT }),
];

const OTHERS: Record<Exclude<VehicleKind, 'car'>, VehicleMechanics> = {
  taxi: build({ body: 'taxi', kind: 'taxi', style: 'steel', r: 0.33, tyre: 0.22, rim: 0.58, xs: [1.45, -1.45], track: 1.58, dual: false, maxSteerDeg: 42, rateDeg: 90, rc: 0.35, susp: S_FAST }),
  police: build({ body: 'police', kind: 'police', style: 'steel', r: 0.33, tyre: 0.23, rim: 0.58, xs: [1.55, -1.55], track: 1.68, dual: false, maxSteerDeg: 42, rateDeg: 90, rc: 0.35, susp: S_FAST }),
  bus: build({ body: 'bus', kind: 'bus', style: 'heavy', r: 0.5, tyre: 0.34, rim: 0.5, xs: [2.95, -3.05], track: 2.16, rearTrack: 1.9, dual: true, maxSteerDeg: 45, rateDeg: 75, rc: 0.6, susp: S_BUS }),
  truck: build({ body: 'truck', kind: 'truck', style: 'heavy', r: 0.46, tyre: 0.32, rim: 0.5, xs: [2.8, -1.7, -2.9], track: 2.02, rearTrack: 1.84, dual: true, maxSteerDeg: 45, rateDeg: 75, rc: 0.6, susp: S_HEAVY }),
  ambulance: build({ body: 'ambulance', kind: 'ambulance', style: 'steel', r: 0.4, tyre: 0.26, rim: 0.55, xs: [2.1, -2.0], track: 1.9, dual: false, maxSteerDeg: 45, rateDeg: 90, rc: 0.5, susp: S_AMB }),
  fire: build({ body: 'fire', kind: 'fire', style: 'heavy', r: 0.5, tyre: 0.34, rim: 0.5, xs: [3.3, -1.9, -3.1], track: 2.14, rearTrack: 1.9, dual: true, maxSteerDeg: 45, rateDeg: 75, rc: 0.6, susp: S_HEAVY }),
};

/** Number of body variants per kind (cars have four; every other kind one). */
export const MECH_VARIANTS: Record<VehicleKind, number> = { car: CARS.length, taxi: 1, bus: 1, truck: 1, police: 1, ambulance: 1, fire: 1 };

/** Mechanical spec of a vehicle kind and body variant (out-of-range variants wrap). */
export function mechanicsFor(kind: VehicleKind, variant: number): VehicleMechanics {
  if (kind === 'car') {
    const n = CARS.length;
    return CARS[(((variant | 0) % n) + n) % n] as VehicleMechanics;
  }
  return OTHERS[kind];
}

/**
 * Turning-centre curvature limit of the bicycle model, 1/m: the curvature at which the inner front
 * wheel reaches `maxSteer`. The turning centre is R = L / tan(δ_max) + t_f/2 from the vehicle's
 * centre line, on the rear reference axle line.
 */
export function maxCurvature(m: VehicleMechanics): number {
  return 1 / (m.wheelbase / Math.tan(m.maxSteer) + m.frontTrack / 2);
}
