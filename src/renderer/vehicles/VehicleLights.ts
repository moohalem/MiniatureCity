/**
 * Per-class vehicle lighting configuration and pure deterministic helpers
 * (no Three.js dependency, unit-testable, zero per-frame allocations).
 *
 * Coordinates match `src/renderer/vehicles/BodyStyles.ts` in the vehicle local
 * frame (+x forward, +y up, +z right; origin at body centre on the road).
 */
import type { VehicleKind } from '../../simulation/traffic/Vehicle';
import type { BodyStyle } from '../../simulation/traffic/VehicleMechanics';
import { mechanicsFor } from '../../simulation/traffic/VehicleMechanics';

export type RGB = readonly [number, number, number];
export type EmergencyPattern = 'police' | 'ambulance' | 'fire';

export interface BeaconMount {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly color: 'red' | 'blue' | 'white' | 'amber';
}

export interface EmergencyLightSpec {
  readonly pattern: EmergencyPattern;
  /** Encoded pattern id for shaders: 1 = police, 2 = ambulance, 3 = fire. */
  readonly patternId: 1 | 2 | 3;
  /** Primary dynamic light mount position (roof lightbar centre) in local frame. */
  readonly lightX: number;
  readonly lightY: number;
  readonly lightZ: number;
  /** Ground light spill radius, metres. */
  readonly spillRadius: number;
  /** Dynamic PointLight reach, metres. */
  readonly lightDistance: number;
  readonly beacons: readonly BeaconMount[];
}

export interface VehicleLightSpec {
  readonly body: BodyStyle;
  /** Headlight emitter centre along body (+x), height (+y), and ±z lateral offset. */
  readonly headX: number;
  readonly headY: number;
  readonly headZ: number;
  /** Forward headlight ground beam footprint (metres) and relative brightness. */
  readonly beamLength: number;
  readonly beamWidth: number;
  readonly beamIntensity: number;
  /** sRGB headlight beam colour. */
  readonly beamColor: RGB;
  /** Dynamic SpotLight reach, metres. */
  readonly spotDistance: number;
  /** Tail/brake light emitter centre along body (−x), height (+y), and ±z lateral offset. */
  readonly tailX: number;
  readonly tailY: number;
  readonly tailZ: number;
  /** Rear tail/brake ground spill footprint (metres). */
  readonly tailSpillLength: number;
  readonly tailSpillWidth: number;
  readonly emergency: EmergencyLightSpec | null;
}

const HALOGEN: RGB = [1.0, 0.94, 0.80];
const WARM_HALOGEN: RGB = [1.0, 0.90, 0.72];
const CRISP_LED: RGB = [0.95, 0.97, 1.0];

/** Authoritative lighting metadata for all 10 vehicle body classes. */
export const VEHICLE_LIGHT_SPECS: Readonly<Record<BodyStyle, VehicleLightSpec>> = Object.freeze({
  sedan: Object.freeze({
    body: 'sedan',
    headX: 2.20, headY: 0.61, headZ: 0.70,
    beamLength: 11.2, beamWidth: 4.5, beamIntensity: 1.0, beamColor: HALOGEN, spotDistance: 24,
    tailX: -2.20, tailY: 0.81, tailZ: 0.70, tailSpillLength: 3.2, tailSpillWidth: 2.6,
    emergency: null,
  }),
  hatchback: Object.freeze({
    body: 'hatchback',
    headX: 2.16, headY: 0.59, headZ: 0.70,
    beamLength: 10.6, beamWidth: 4.4, beamIntensity: 0.95, beamColor: HALOGEN, spotDistance: 23,
    tailX: -2.15, tailY: 0.83, tailZ: 0.70, tailSpillLength: 3.1, tailSpillWidth: 2.5,
    emergency: null,
  }),
  suv: Object.freeze({
    body: 'suv',
    headX: 2.20, headY: 0.84, headZ: 0.70,
    beamLength: 12.2, beamWidth: 4.9, beamIntensity: 1.08, beamColor: CRISP_LED, spotDistance: 26,
    tailX: -2.20, tailY: 1.09, tailZ: 0.70, tailSpillLength: 3.4, tailSpillWidth: 2.7,
    emergency: null,
  }),
  pickup: Object.freeze({
    body: 'pickup',
    headX: 2.20, headY: 0.91, headZ: 0.69,
    beamLength: 12.0, beamWidth: 4.8, beamIntensity: 1.05, beamColor: HALOGEN, spotDistance: 25,
    tailX: -2.20, tailY: 0.88, tailZ: 0.87, tailSpillLength: 3.4, tailSpillWidth: 2.8,
    emergency: null,
  }),
  taxi: Object.freeze({
    body: 'taxi',
    headX: 2.30, headY: 0.61, headZ: 0.70,
    beamLength: 11.5, beamWidth: 4.6, beamIntensity: 1.02, beamColor: WARM_HALOGEN, spotDistance: 24,
    tailX: -2.30, tailY: 0.81, tailZ: 0.70, tailSpillLength: 3.2, tailSpillWidth: 2.6,
    emergency: null,
  }),
  police: Object.freeze({
    body: 'police',
    headX: 2.40, headY: 0.61, headZ: 0.75,
    beamLength: 13.0, beamWidth: 5.0, beamIntensity: 1.15, beamColor: CRISP_LED, spotDistance: 28,
    tailX: -2.40, tailY: 0.81, tailZ: 0.75, tailSpillLength: 3.4, tailSpillWidth: 2.7,
    emergency: Object.freeze({
      pattern: 'police',
      patternId: 1,
      lightX: -0.35, lightY: 1.62, lightZ: 0,
      spillRadius: 8.5,
      lightDistance: 20,
      beacons: Object.freeze([
        Object.freeze({ x: -0.35, y: 1.56, z: -0.34, color: 'red' }),
        Object.freeze({ x: -0.35, y: 1.56, z: 0.34, color: 'blue' }),
      ]),
    }),
  }),
  ambulance: Object.freeze({
    body: 'ambulance',
    headX: 3.10, headY: 0.81, headZ: 0.80,
    beamLength: 13.2, beamWidth: 5.1, beamIntensity: 1.12, beamColor: CRISP_LED, spotDistance: 28,
    tailX: -3.10, tailY: 1.01, tailZ: 0.99, tailSpillLength: 3.8, tailSpillWidth: 3.1,
    emergency: Object.freeze({
      pattern: 'ambulance',
      patternId: 2,
      lightX: 0.85, lightY: 2.92, lightZ: 0,
      spillRadius: 9.2,
      lightDistance: 21,
      beacons: Object.freeze([
        Object.freeze({ x: 0.85, y: 2.84, z: -0.51, color: 'red' }),
        Object.freeze({ x: 0.85, y: 2.84, z: 0.51, color: 'blue' }),
        Object.freeze({ x: -2.90, y: 2.84, z: -0.85, color: 'red' }),
        Object.freeze({ x: -2.90, y: 2.84, z: 0.85, color: 'blue' }),
      ]),
    }),
  }),
  bus: Object.freeze({
    body: 'bus',
    headX: 5.25, headY: 0.81, headZ: 1.00,
    beamLength: 14.0, beamWidth: 5.6, beamIntensity: 1.10, beamColor: WARM_HALOGEN, spotDistance: 28,
    tailX: -5.25, tailY: 1.00, tailZ: 1.11, tailSpillLength: 4.2, tailSpillWidth: 3.5,
    emergency: null,
  }),
  truck: Object.freeze({
    body: 'truck',
    headX: 3.90, headY: 0.72, headZ: 0.91,
    beamLength: 13.5, beamWidth: 5.4, beamIntensity: 1.06, beamColor: WARM_HALOGEN, spotDistance: 27,
    tailX: -3.90, tailY: 1.16, tailZ: 0.99, tailSpillLength: 4.0, tailSpillWidth: 3.4,
    emergency: null,
  }),
  fire: Object.freeze({
    body: 'fire',
    headX: 4.50, headY: 0.72, headZ: 0.97,
    beamLength: 14.2, beamWidth: 5.6, beamIntensity: 1.18, beamColor: HALOGEN, spotDistance: 30,
    tailX: -4.50, tailY: 0.98, tailZ: 1.13, tailSpillLength: 4.2, tailSpillWidth: 3.5,
    emergency: Object.freeze({
      pattern: 'fire',
      patternId: 3,
      lightX: 3.78, lightY: 3.00, lightZ: 0,
      spillRadius: 10.0,
      lightDistance: 22,
      beacons: Object.freeze([
        Object.freeze({ x: 3.78, y: 2.92, z: -0.55, color: 'red' }),
        Object.freeze({ x: 3.78, y: 2.92, z: 0.55, color: 'blue' }),
        Object.freeze({ x: -4.33, y: 2.61, z: -1.07, color: 'red' }),
        Object.freeze({ x: -4.33, y: 2.61, z: 1.07, color: 'red' }),
      ]),
    }),
  }),
});

/** Look up lighting metadata for a vehicle kind and body variant. */
export function vehicleLightSpecFor(kind: VehicleKind, variant: number): VehicleLightSpec {
  return VEHICLE_LIGHT_SPECS[mechanicsFor(kind, variant).body];
}

/** Max adaptive headlight swivel angle (rad) — subtle realistic turn-in (~20°). */
export const HEADLIGHT_STEER_MAX = 0.35;
/** Fraction of average front-wheel Ackermann angle applied to headlight aim. */
export const HEADLIGHT_STEER_GAIN = 0.55;

export interface Aim2D {
  hx: number;
  hz: number;
  steerAngle: number;
}

/**
 * Steering-aligned headlight forward direction in world XZ (zero allocations).
 * Positive Ackermann steer turns toward vehicle local +z = world (-hz, +hx).
 */
export function headlightAimInto(
  hx: number,
  hz: number,
  steerL: number,
  steerR: number,
  out: Aim2D,
): Aim2D {
  const avg = 0.5 * (steerL + steerR);
  const angle = Math.max(-HEADLIGHT_STEER_MAX, Math.min(HEADLIGHT_STEER_MAX, avg * HEADLIGHT_STEER_GAIN));
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // Rotate unit heading (hx, hz) toward right vector (-hz, hx) by angle.
  const ax = hx * c - hz * s;
  const az = hz * c + hx * s;
  const len = Math.hypot(ax, az) || 1;
  out.hx = ax / len;
  out.hz = az / len;
  out.steerAngle = angle;
  return out;
}

/**
 * Smooth renderer-side braking brightness (0..1) from authoritative simulation
 * `braking` flag and longitudinal acceleration, without modifying TrafficSystem.
 */
export function smoothBrakeState(
  prev: number,
  driving: boolean,
  braking: boolean,
  acc: number,
  dt: number,
): number {
  const active = driving && (braking || acc < -0.9);
  const target = active ? 1 : 0;
  if (dt <= 0) return target;
  // Crisp rise (~65 ms), natural release (~170 ms).
  const tau = target > prev ? 0.065 : 0.17;
  const k = 1 - Math.exp(-dt / tau);
  const next = prev + (target - prev) * k;
  return next < 0.003 ? 0 : next > 0.997 ? 1 : next;
}

export interface EmergencySample {
  /** Left/primary red beacon intensity 0..1. */
  red: number;
  /** Right/secondary blue beacon intensity 0..1. */
  blue: number;
  /** Combined spill RGB (sRGB) and overall intensity 0..1 for dynamic/ground spill. */
  r: number;
  g: number;
  b: number;
  intensity: number;
}

export function createEmergencySample(): EmergencySample {
  return { red: 0, blue: 0, r: 1, g: 0, b: 0, intensity: 0 };
}

function fract(v: number): number {
  return v - Math.floor(v);
}

/**
 * Deterministic emergency beacon pattern per vehicle class.
 * - police:    rapid alternating double-strobe red / blue (2.5 Hz cycle)
 * - ambulance: rhythmic high-visibility red / blue-white wig-wag (1.8 Hz cycle)
 * - fire:      commanding crimson-amber heavy pulse with alternating blue accent (1.4 Hz cycle)
 */
export function sampleEmergencyPattern(
  pattern: EmergencyPattern,
  timeSec: number,
  vehicleId: number,
  out: EmergencySample,
): EmergencySample {
  const phase = (vehicleId * 0.37) % 1;
  if (pattern === 'police') {
    const t = fract(timeSec * 2.5 + phase);
    // Double flash red in [0, 0.45), double flash blue in [0.5, 0.95)
    const red = (t < 0.14 || (t >= 0.22 && t < 0.36)) ? 1 : 0.06;
    const blue = ((t >= 0.50 && t < 0.64) || (t >= 0.72 && t < 0.86)) ? 1 : 0.06;
    out.red = red;
    out.blue = blue;
    if (red >= blue) {
      out.r = 1.0; out.g = 0.08; out.b = 0.06; out.intensity = red;
    } else {
      out.r = 0.12; out.g = 0.38; out.b = 1.0; out.intensity = blue;
    }
    return out;
  }
  if (pattern === 'ambulance') {
    const t = fract(timeSec * 1.8 + phase);
    // Smooth rhythmic wig-wag: red peaks in first half, crisp cyan-blue/white in second half
    const red = t < 0.5 ? Math.sin(t * 2 * Math.PI) : 0.08;
    const blue = t >= 0.5 ? Math.sin((t - 0.5) * 2 * Math.PI) : 0.08;
    out.red = red;
    out.blue = blue;
    if (red >= blue) {
      out.r = 1.0; out.g = 0.12; out.b = 0.08; out.intensity = red;
    } else {
      out.r = 0.28; out.g = 0.58; out.b = 1.0; out.intensity = blue;
    }
    return out;
  }
  // Fire engine: deep crimson/red-amber double-wave with secondary blue flash
  const t = fract(timeSec * 1.4 + phase);
  const rWave = 0.5 + 0.5 * Math.sin(t * Math.PI * 4);
  const red = t < 0.65 ? (0.25 + 0.75 * rWave) : 0.15;
  const blue = (t >= 0.65 && t < 0.94) ? Math.sin(((t - 0.65) / 0.29) * Math.PI) : 0.05;
  out.red = red;
  out.blue = blue;
  if (red >= blue) {
    out.r = 1.0; out.g = 0.18; out.b = 0.05; out.intensity = red;
  } else {
    out.r = 0.15; out.g = 0.32; out.b = 1.0; out.intensity = blue;
  }
  return out;
}

/**
 * Progressive street-lamp activation curve (0 = daylight off, 1 = full night/storm).
 * Activates smoothly across dusk and heavy daytime storms; deactivates smoothly at dawn.
 */
export function streetLampActivation(night: number, lights: number): number {
  const raw = Math.max(night, lights * 0.85);
  const t = Math.max(0, Math.min(1, (raw - 0.04) / 0.86));
  return t * t * (3 - 2 * t);
}
