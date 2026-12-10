/**
 * Derived mechanical dynamics of the fleet: the drawn (render) pose, front-wheel steering (bicycle
 * model split by Ackermann geometry), wheel spin from the distance each axle actually travels, and
 * damped visual roll, pitch and heave driven by the accelerations of the pose.
 *
 * Render pose (Phase 6D, docs §14). The traffic pose puts both bumpers on the path (a bumper
 * chord), so in a turn the body rotates about its bumpers and the rear axle crabs sideways, and in
 * pull-in, pull-out, bus-stop and yield moves the body translates sideways without turning. The
 * drawn pose is rebuilt here from the same path, kinematically:
 * - Turns: the front axle follows the lane centre line and the rear axle trails it with no
 *   sideways slip (a tractrix, the bicycle model's rear-axle constraint), so the body yaws about
 *   the rear axle and the rear wheels track inside the front ones.
 * - Lateral moves: the rear axle's lateral offset evolves non-holonomically (`dy = u·tan ψ`) from
 *   the body's lateral yaw `ψ`, which tracks the traffic offset with a curvature-limited braking
 *   law and smoothed target slope. The rear axle therefore never slips sideways (even across
 *   kinks, steps, yield oscillations or tight large-vehicle pull-outs), stationary vehicles never
 *   translate sideways, and the body ends parallel where the traffic pose ends.
 * The traffic pose stays authoritative and unchanged; nothing here is read back by traffic.
 *
 * This is a derived layer, not a physical vehicle simulation. Every value is computed after the
 * traffic tick from the pose and movement the traffic system already produced; nothing here is
 * read by traffic, so routes, reservations, spacing and IDM behave exactly as without it.
 *
 * Pure TypeScript, no three.js, no allocation in `step()`. State is a structure of arrays with a
 * current and a previous copy, so the renderer can interpolate between ticks.
 *
 * Conventions (docs/phase-6-vehicle-architecture.md §3.1): vehicle local +x forward, +z right, +y up.
 * - Steering angles: positive turns towards +z (right).
 * - Spin: rotation about the wheel's own +z axle; rolling forward is negative.
 * - Roll: positive leans the top of the body to the right (+z); the body leans out of a turn.
 * - Pitch: positive is nose down; braking dives, accelerating squats.
 * - Heave: body height change, m; negative is down.
 */
import type { Vehicle } from './Vehicle';
import type { TrafficNetwork } from './TrafficNetwork';
import { PARK_OFFSET } from './TrafficNetwork';
import type { VehicleMechanics } from './VehicleMechanics';
import { maxCurvature, mechanicsFor } from './VehicleMechanics';

/** Fields per vehicle in `cur` and `prev`. */
export const DYN_STRIDE = 14;
/** Field offsets within a vehicle's stride. */
export const DYN = {
  SteerL: 0,
  SteerR: 1,
  SpinF: 2,
  SpinR: 3,
  /** Spin added this tick (front / rear axle); render as prev spin + α·dSpin. */
  DSpinF: 4,
  DSpinR: 5,
  Roll: 6,
  Pitch: 7,
  Heave: 8,
  /** 0..1 spoke blur for one tick per frame. */
  Blur: 9,
  /** Render pose: body centre and unit heading (Phase 6D). */
  X: 10,
  Z: 11,
  HX: 12,
  HZ: 13,
} as const;

/** Fields per vehicle in `motion`. */
export const MOTION_STRIDE = 3;
/** Offsets within `motion`: body yaw rate (rad/s, + right), lateral and longitudinal acceleration (m/s²). */
export const MOTION = { YawRate: 0, ALat: 1, ALong: 2 } as const;

/** What the renderer reads. */
export interface VehicleDynamicsView {
  readonly count: number;
  readonly stride: number;
  readonly cur: Float32Array;
  readonly prev: Float32Array;
}

/** Steering low-pass time constant, s (hides the turn polyline's piecewise-constant direction). */
export const STEER_TAU = 0.12;
/** Largest body yaw from a lateral move (pull-in, pull-out, bus stop, yielding), rad. */
export const LAT_YAW_MAX = 0.5;
/** Fastest change of that yaw, rad/s (only a time-driven yield can ask for more). */
export const LAT_YAW_RATE = 1.2;
/** Low-pass time constant for the target lateral slope feedforward, s (rejects tick-to-tick yield chatter). */
export const LAT_SLOPE_TAU = 0.08;
/** Fraction of `kMax` used for the lateral braking envelope and gentle step-recovery curvature. */
export const LAT_BRAKE_FRAC = 0.35;
const LAT_STEP_CURV = 0.35;
/** Path advance below which the vehicle is treated as stationary, m per tick. */
const MOVE_EPS = 1e-5;
/** Non-teleport restart gaps wider than this, m, are taken as teleports. */
const LAT_CARRY_MAX = 3;
/** A lateral target change wider than this plus the distance rolled, m per tick, is treated as a step. */
const LAT_STEP = 0.1;
/** Front-axle movement below which the steering target is held, m per tick. */
const STEER_MIN_MOVE = 1e-5;
/** Accelerations beyond these are treated as pose glitches and clamped, m/s². */
const A_LAT_MAX = 12;
const A_LONG_MAX = 15;
const TWO_PI = Math.PI * 2;

// per-vehicle parameter table
const P_L = 0;
const P_HALF_T = 1;
const P_INV_R = 2;
const P_DMAX = 3; // bicycle (centre) angle at which the inner wheel reaches maxSteer
const P_RATE = 4;
const P_FOH = 5;
const P_WN2 = 6;
const P_C = 7; // 2ζω_n
const P_ROLL_G = 8;
const P_ROLL_MAX = 9;
const P_PITCH_G = 10;
const P_PITCH_MAX = 11;
const P_HEAVE_G = 12;
const P_HEAVE_MAX = 13;
const P_FX = 14; // front (steered) axle x in the body frame
const P_RX = 15; // rear reference axle x in the body frame
const P_KMAX = 16; // tightest curvature the steering allows, 1/m
const P_STRIDE = 17;

/** Left and right road-wheel angles from a bicycle angle (rad). */
export interface WheelPair {
  left: number;
  right: number;
}

/**
 * Ackermann split of the bicycle angle `delta` for wheelbase `L` and front track `track`.
 * Both wheels are perpendicular to the line from one turning centre, R = L / tan δ from the
 * centre line on the rear axle line: cot δ_out − cot δ_in = track / L.
 * The caller keeps |delta| at or below the angle whose inner wheel is at its limit (see
 * `maxCurvature`), so the inner wheel is never clamped on its own.
 */
export function ackermann(delta: number, L: number, track: number, out: WheelPair): WheelPair {
  const a = Math.abs(delta);
  if (a < 1e-5) {
    out.left = 0;
    out.right = 0;
    return out;
  }
  const R = L / Math.tan(a);
  const half = track / 2;
  const inner = Math.atan(L / (R - half));
  const outer = Math.atan(L / (R + half));
  if (delta > 0) {
    out.right = inner;
    out.left = outer;
  } else {
    out.left = -inner;
    out.right = -outer;
  }
  return out;
}

/** Bicycle angle at which the inner wheel reaches the mechanics' `maxSteer`. */
export function maxBicycleSteer(m: VehicleMechanics): number {
  return Math.atan(m.wheelbase * maxCurvature(m));
}

/** Angle wrapped into [0, 2π). */
export function wrapPhase(a: number): number {
  return a - TWO_PI * Math.floor(a / TWO_PI);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}

/**
 * Target lateral blend in [0, 1] for the render pose. Matches `v.lat` on every normal trip; on a
 * short same-lane trip where the 7 m pull-out and 9 m pull-in overlap (which `TrafficSystem`
 * combines with `Math.max`, creating a slope-reversing V-kink), uses the C¹ product blend
 * `1 − a·b` so the transition is smooth and ends aligned with the destination parking slot.
 */
function targetLat(v: Vehicle): number {
  if (v.departLane === v.edge && !v.loop && v.ri === v.route.length - 1 && v.destSlots.length > 0) {
    const span = v.destFront - v.departFront;
    if (span > 0 && span < 16) {
      const a = smoothstep(0, 7, v.s - v.departFront);
      const b = smoothstep(0, 9, v.destFront - v.s);
      const lat = 1 - a * b;
      const yld = v.yieldT * 0.9;
      return yld > lat ? yld : lat;
    }
  }
  return v.lat;
}

export class VehicleDynamics implements VehicleDynamicsView {
  readonly count: number;
  readonly stride = DYN_STRIDE;
  readonly cur: Float32Array;
  readonly prev: Float32Array;
  /** Resolved once per vehicle. */
  readonly mech: readonly VehicleMechanics[];
  /** Yaw rate and accelerations of the last tick (stride MOTION_STRIDE), after the glitch clamps. */
  readonly motion: Float32Array;

  private readonly par: Float64Array;
  /** Bicycle steering angle (the virtual centre wheel), rad. */
  private readonly steer: Float64Array;
  /** Render pose in full precision: centre x, z and heading hx, hz (cur holds the Float32 copy). */
  private readonly pose: Float64Array;
  /** Rear reference axle of the lane-centre (base) pose, x and z: trails the front axle. */
  private readonly rear: Float64Array;
  /** Drawn rear-axle lateral offset, m, and lateral body yaw relative to the base heading, rad. */
  private readonly latY: Float64Array;
  private readonly latPsi: Float64Array;
  /** Previous target lateral offset, m, and low-passed target slope dy/ds for feedforward tracking. */
  private readonly latRef: Float64Array;
  private readonly latSlope: Float64Array;
  /** 1 once the base pose is being tracked (stays 1 across non-teleport dwells; 0 after snap). */
  private readonly track: Uint8Array;
  private readonly vehicles: readonly Vehicle[];
  /** Roll, pitch and heave rates. */
  private readonly rate: Float64Array;
  /** Body springs in full precision (cur holds the Float32 copy). */
  private readonly body: Float64Array;
  private readonly lastV: Float64Array;
  /** Spin phases in full precision. */
  private readonly spin: Float64Array;
  /** Teleported this tick: skip the update so prev stays equal to cur. */
  private readonly snapped: Uint8Array;
  /** At rest and not driving: nothing to integrate. */
  private readonly rest: Uint8Array;
  private readonly wheels: WheelPair = { left: 0, right: 0 };
  private readonly pt = { x: 0, z: 0, hx: 1, hz: 0 };

  constructor(vehicles: readonly Vehicle[]) {
    const n = vehicles.length;
    this.count = n;
    this.cur = new Float32Array(n * DYN_STRIDE);
    this.prev = new Float32Array(n * DYN_STRIDE);
    this.motion = new Float32Array(n * MOTION_STRIDE);
    this.par = new Float64Array(n * P_STRIDE);
    this.steer = new Float64Array(n);
    this.pose = new Float64Array(n * 4);
    this.rear = new Float64Array(n * 2);
    this.latY = new Float64Array(n);
    this.latPsi = new Float64Array(n);
    this.latRef = new Float64Array(n);
    this.latSlope = new Float64Array(n);
    this.track = new Uint8Array(n);
    this.vehicles = vehicles;
    this.rate = new Float64Array(n * 3);
    this.body = new Float64Array(n * 3);
    this.lastV = new Float64Array(n);
    this.spin = new Float64Array(n * 2);
    this.snapped = new Uint8Array(n);
    this.rest = new Uint8Array(n).fill(1);
    const mech: VehicleMechanics[] = [];
    for (let i = 0; i < n; i++) {
      const v = vehicles[i] as Vehicle;
      const m = mechanicsFor(v.kind, v.variant);
      mech.push(m);
      const p = i * P_STRIDE;
      const wn = TWO_PI * m.suspensionHz;
      this.par[p + P_L] = m.wheelbase;
      this.par[p + P_HALF_T] = m.frontTrack / 2;
      this.par[p + P_INV_R] = 1 / m.wheelRadius;
      this.par[p + P_DMAX] = maxBicycleSteer(m);
      this.par[p + P_KMAX] = Math.tan(maxBicycleSteer(m)) / m.wheelbase;
      this.par[p + P_RATE] = m.steerRate;
      this.par[p + P_FOH] = m.frontOverhang;
      this.par[p + P_WN2] = wn * wn;
      this.par[p + P_C] = 2 * m.damping * wn;
      this.par[p + P_ROLL_G] = m.rollGain;
      this.par[p + P_ROLL_MAX] = m.rollMax;
      this.par[p + P_PITCH_G] = m.pitchGain;
      this.par[p + P_PITCH_MAX] = m.pitchMax;
      this.par[p + P_HEAVE_G] = m.heaveGain;
      this.par[p + P_HEAVE_MAX] = m.heaveMax;
      this.par[p + P_FX] = m.rearRefX + m.wheelbase;
      this.par[p + P_RX] = m.rearRefX;
      this.copyPose(i);
    }
    this.mech = mech;
    this.prev.set(this.cur);
  }

  /** Bicycle (centre) steering angle of vehicle `id`, rad. */
  bicycleSteer(id: number): number {
    return this.steer[id] as number;
  }

  /**
   * Advance one tick. Call after the traffic tick has moved every vehicle; `ds[i]` is the distance
   * vehicle i advanced along its path this tick (0 when not driving). Reads the pose
   * (x, z, hx, hz and the previous heading phx, phz), state, edge and s; writes only its own arrays.
   */
  step(vehicles: readonly Vehicle[], ds: Float64Array, dt: number, net: TrafficNetwork): void {
    const cur = this.cur;
    this.prev.set(cur);
    const par = this.par;
    const steer = this.steer;
    const rate = this.rate;
    const body = this.body;
    const lastV = this.lastV;
    const spin = this.spin;
    const smooth = 1 - Math.exp(-dt / STEER_TAU);
    const slopeAlpha = 1 - Math.exp(-dt / LAT_SLOPE_TAU);
    const maxTan = Math.tan(LAT_YAW_MAX);
    const invDt = 1 / dt;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      if (this.snapped[i] === 1) {
        this.snapped[i] = 0;
        continue;
      }
      const v = vehicles[i] as Vehicle;
      const driving = v.state === 'driving';
      if (!driving && this.rest[i] === 1) continue;
      this.rest[i] = 0;
      const p = i * P_STRIDE;
      const o = i * DYN_STRIDE;
      const d = driving ? (ds[i] as number) : 0;
      const vAct = d * invDt;

      // ---- render pose: base (lane centre) tractrix plus non-holonomic rear-axle lateral tracking
      const q = i * 4;
      const pose = this.pose;
      const cx0 = pose[q] as number;
      const cz0 = pose[q + 1] as number;
      const hx0 = pose[q + 2] as number;
      const hz0 = pose[q + 3] as number;
      const fx = par[p + P_FX] as number;
      const rx = par[p + P_RX] as number;
      let w = 0;
      let tgt = steer[i] as number; // parked, dwelling or stopped: hold the wheel
      let dphiF = 0;
      let dphiR = 0;
      if (driving) {
        const yTgt = targetLat(v) * PARK_OFFSET;
        const started = this.track[i] === 0;
        if (d <= MOVE_EPS && d >= -MOVE_EPS) {
          // Stationary: never translate or rotate sideways; defer any lateral target change
          // (such as yielding while stopped) until the vehicle rolls again.
          if (!started) {
            this.latRef[i] = yTgt;
            this.latSlope[i] = 0;
          }
        } else {
          const L = par[p + P_L] as number;
          const kMax = par[p + P_KMAX] as number;
          const f = this.pathPoint(v, par[p + P_FOH] as number, net);
          const r2 = i * 2;
          if (started) {
            // (re)start from the traffic pose: base pose is the lane-centre pose with this heading
            const bx = f.x - L * v.hx;
            const bz = f.z - L * v.hz;
            this.rear[r2] = bx;
            this.rear[r2 + 1] = bz;
            let y0 = yTgt;
            let psi0 = 0;
            // Start from the current drawn pose (which copyPose synced on spawn/snap) so tick 0
            // never jumps laterally when lat changes on the first moving tick.
            const errLat = (cx0 + rx * hx0 - bx) * -v.hz + (cz0 + rx * hz0 - bz) * v.hx;
            const p0 = Math.atan2(v.hx * hz0 - v.hz * hx0, v.hx * hx0 + v.hz * hz0);
            const gap = errLat - yTgt;
            if (gap < LAT_CARRY_MAX && gap > -LAT_CARRY_MAX && p0 < LAT_YAW_MAX && p0 > -LAT_YAW_MAX) {
              y0 = errLat;
              psi0 = p0;
            }
            this.latY[i] = y0;
            this.latPsi[i] = psi0;
            this.latRef[i] = yTgt;
            this.latSlope[i] = 0;
            this.track[i] = 1;
          }
          // tractrix: the base rear axle moves towards the front axle, never sideways
          let ex = f.x - (this.rear[r2] as number);
          let ez = f.z - (this.rear[r2 + 1] as number);
          const el = Math.sqrt(ex * ex + ez * ez);
          if (el > 1e-9) {
            ex /= el;
            ez /= el;
          } else {
            ex = f.hx;
            ez = f.hz;
          }
          const rbx = f.x - L * ex;
          const rbz = f.z - L * ez;
          this.rear[r2] = rbx;
          this.rear[r2 + 1] = rbz;

          // project the previous drawn rear axle into the new base frame (e, n)
          let u: number;
          let yHold: number;
          if (started) {
            u = d;
            yHold = this.latY[i] as number;
          } else {
            const vx = rbx - (cx0 + rx * hx0);
            const vz = rbz - (cz0 + rx * hz0);
            u = vx * ex + vz * ez;
            yHold = -(vx * -ez + vz * ex);
          }
          const ad = u < 0 ? -u : u;

          // smoothed feedforward slope of the traffic target (steps and yield chatter are rejected)
          const dyTgt = yTgt - (this.latRef[i] as number);
          this.latRef[i] = yTgt;
          let mRaw = 0;
          if (!started && ad > 1e-5 && dyTgt <= LAT_STEP + ad && dyTgt >= -LAT_STEP - ad) {
            mRaw = dyTgt / u;
            if (mRaw > maxTan) mRaw = maxTan;
            else if (mRaw < -maxTan) mRaw = -maxTan;
          }
          const mRef = (this.latSlope[i] as number) + (mRaw - (this.latSlope[i] as number)) * slopeAlpha;
          this.latSlope[i] = mRef;

          // curvature-bounded lateral yaw + exact non-holonomic rear-axle integration (ye = yHold + u·tan ψ)
          let psi = this.latPsi[i] as number;
          let ye = yHold;
          if (ad > 1e-6) {
            const ey = yTgt - yHold;
            const absEy = ey < 0 ? -ey : ey;
            if (absEy > 1e-12 || mRef !== 0 || psi !== 0) {
              // finite-distance braking envelope (no overshoot) capped by single-tick deadbeat slope
              const deadbeat = absEy / ad;
              const brk = absEy === 0 ? 0 : Math.sqrt(2 * LAT_BRAKE_FRAC * kMax * absEy);
              const fbMag = deadbeat < brk ? deadbeat : brk;
              const sFb = ey >= 0 ? fbMag : -fbMag;
              const sDes = u > 0 ? mRef + sFb : mRef - sFb;
              let ptPsi = sDes === 0 ? 0 : Math.atan(sDes);
              if (ptPsi > LAT_YAW_MAX) ptPsi = LAT_YAW_MAX;
              else if (ptPsi < -LAT_YAW_MAX) ptPsi = -LAT_YAW_MAX;
              // body turns no faster than its steering curvature allows over the distance it rolled;
              // step recovery with no road-profile slope turns in gently instead of snapping to full lock
              const kEff = mRef < 1e-3 && mRef > -1e-3 && Math.abs(ptPsi) > Math.abs(psi) ? LAT_STEP_CURV * kMax : kMax;
              const lk = ad * kEff;
              const lt = LAT_YAW_RATE * dt;
              const lim = lk < lt ? lk : lt;
              const dp = ptPsi - psi;
              psi += dp > lim ? lim : dp < -lim ? -lim : dp;
              if (psi > LAT_YAW_MAX) psi = LAT_YAW_MAX;
              else if (psi < -LAT_YAW_MAX) psi = -LAT_YAW_MAX;
              if (psi !== 0) ye = yHold + u * Math.tan(psi);
            }
          }
          this.latPsi[i] = psi;
          this.latY[i] = ye;

          const cp = psi === 0 ? 1 : Math.cos(psi);
          const sp = psi === 0 ? 0 : Math.sin(psi);
          const hx = ex * cp - ez * sp;
          const hz = ez * cp + ex * sp;
          const cx = rbx - ye * ez - rx * hx;
          const cz = rbz + ye * ex - rx * hz;
          pose[q] = cx;
          pose[q + 1] = cz;
          pose[q + 2] = hx;
          pose[q + 3] = hz;
          if (started) {
            dphiF = -d * (par[p + P_INV_R] as number);
            dphiR = dphiF;
          } else {
            // yaw rate of the drawn body, and how far each axle actually moved
            w = Math.atan2(hx0 * hz - hz0 * hx, hx0 * hx + hz0 * hz) * invDt;
            const dfx = cx + fx * hx - (cx0 + fx * hx0);
            const dfz = cz + fx * hz - (cz0 + fx * hz0);
            const drx = cx + rx * hx - (cx0 + rx * hx0);
            const drz = cz + rx * hz - (cz0 + rx * hz0);
            const mf = Math.sqrt(dfx * dfx + dfz * dfz);
            const sign = d < 0 ? -1 : 1;
            dphiF = -sign * mf * (par[p + P_INV_R] as number);
            dphiR = -sign * Math.sqrt(drx * drx + drz * drz) * (par[p + P_INV_R] as number);
            // steering: the front wheels point where the front axle goes
            if (mf > STEER_MIN_MOVE) {
              const ux = sign * dfx;
              const uz = sign * dfz;
              tgt = Math.atan2(hx * uz - hz * ux, hx * ux + hz * uz);
            }
          }
          // limit the turning centre so the inner wheel stays within its own limit
          const dMax = par[p + P_DMAX] as number;
          if (tgt > dMax) tgt = dMax;
          else if (tgt < -dMax) tgt = -dMax;
        }
      }
      const s0 = steer[i] as number;
      let dd = (tgt - s0) * smooth;
      const lim = (par[p + P_RATE] as number) * dt;
      if (dd > lim) dd = lim;
      else if (dd < -lim) dd = -lim;
      const delta = s0 + dd;
      steer[i] = delta;
      const wp = ackermann(delta, par[p + P_L] as number, 2 * (par[p + P_HALF_T] as number), this.wheels);

      // ---- wheel spin from the distance each axle travelled
      const sf = wrapPhase((spin[i * 2] as number) + dphiF);
      const sr = wrapPhase((spin[i * 2 + 1] as number) + dphiR);
      spin[i * 2] = sf;
      spin[i * 2 + 1] = sr;

      // ---- accelerations of the pose, then the body springs
      let aLat = vAct * w;
      let aLong = (vAct - (lastV[i] as number)) * invDt;
      lastV[i] = vAct;
      if (aLat > A_LAT_MAX) aLat = A_LAT_MAX;
      else if (aLat < -A_LAT_MAX) aLat = -A_LAT_MAX;
      if (aLong > A_LONG_MAX) aLong = A_LONG_MAX;
      else if (aLong < -A_LONG_MAX) aLong = -A_LONG_MAX;
      const wn2 = par[p + P_WN2] as number;
      const c = par[p + P_C] as number;
      const rMax = par[p + P_ROLL_MAX] as number;
      const pMax = par[p + P_PITCH_MAX] as number;
      const hMax = par[p + P_HEAVE_MAX] as number;
      let tRoll = -(par[p + P_ROLL_G] as number) * aLat;
      tRoll = tRoll > rMax ? rMax : tRoll < -rMax ? -rMax : tRoll;
      let tPitch = -(par[p + P_PITCH_G] as number) * aLong;
      tPitch = tPitch > pMax ? pMax : tPitch < -pMax ? -pMax : tPitch;
      let tHeave = -(par[p + P_HEAVE_G] as number) * (aLong < 0 ? -aLong : aLong);
      if (tHeave < -hMax) tHeave = -hMax;
      const b = i * 3;
      let q0 = body[b] as number;
      let q1 = body[b + 1] as number;
      let q2 = body[b + 2] as number;
      let r0 = rate[b] as number;
      let r1 = rate[b + 1] as number;
      let r2 = rate[b + 2] as number;
      r0 += (wn2 * (tRoll - q0) - c * r0) * dt;
      q0 += r0 * dt;
      r1 += (wn2 * (tPitch - q1) - c * r1) * dt;
      q1 += r1 * dt;
      r2 += (wn2 * (tHeave - q2) - c * r2) * dt;
      q2 += r2 * dt;

      if (!(Number.isFinite(delta) && Number.isFinite(q0 + q1 + q2 + r0 + r1 + r2) && Number.isFinite(sf + sr) && Number.isFinite(pose[q]! + pose[q + 1]! + pose[q + 2]! + pose[q + 3]!))) {
        // never expected; keep the renderer's input sane whatever the pose did
        this.reset(i);
        continue;
      }
      if (!driving && d === 0 && Math.abs(q0) + Math.abs(q1) + Math.abs(q2) < 1e-6 && Math.abs(r0) + Math.abs(r1) + Math.abs(r2) < 1e-6) {
        q0 = q1 = q2 = r0 = r1 = r2 = 0;
        lastV[i] = 0;
        this.rest[i] = 1;
      }
      body[b] = q0;
      body[b + 1] = q1;
      body[b + 2] = q2;
      rate[b] = r0;
      rate[b + 1] = r1;
      rate[b + 2] = r2;

      const mo = i * MOTION_STRIDE;
      this.motion[mo] = w;
      this.motion[mo + 1] = aLat;
      this.motion[mo + 2] = aLong;
      cur[o] = wp.left;
      cur[o + 1] = wp.right;
      cur[o + 2] = sf;
      cur[o + 3] = sr;
      cur[o + 4] = dphiF;
      cur[o + 5] = dphiR;
      cur[o + 6] = q0;
      cur[o + 7] = q1;
      cur[o + 8] = q2;
      cur[o + 9] = smoothstep(0.5, 1.2, dphiF < 0 ? -dphiF : dphiF);
      cur[o + 10] = pose[q] as number;
      cur[o + 11] = pose[q + 1] as number;
      cur[o + 12] = pose[q + 2] as number;
      cur[o + 13] = pose[q + 3] as number;
    }
  }

  /**
   * Teleport (parked in a slot, placed on a bus line, rescued): no interpolation or spring motion
   * across the jump. The wheels straighten, the body comes to rest and the drawn pose jumps to the
   * traffic pose; the spin phase is kept.
   */
  snap(id: number): void {
    this.reset(id);
    this.snapped[id] = 1;
  }

  /** Make the previous state equal to the current one for every vehicle (a fresh start). */
  syncPrev(): void {
    const cur = this.cur;
    for (let i = 0; i < this.count; i++) {
      cur[i * DYN_STRIDE + DYN.DSpinF] = 0;
      cur[i * DYN_STRIDE + DYN.DSpinR] = 0;
    }
    this.prev.set(cur);
  }

  private reset(i: number): void {
    const o = i * DYN_STRIDE;
    const cur = this.cur;
    const prev = this.prev;
    this.steer[i] = 0;
    this.track[i] = 0;
    this.latPsi[i] = 0;
    this.latSlope[i] = 0;
    this.copyPose(i);
    this.motion[i * MOTION_STRIDE] = 0;
    this.motion[i * MOTION_STRIDE + 1] = 0;
    this.motion[i * MOTION_STRIDE + 2] = 0;
    this.lastV[i] = 0;
    for (let k = 0; k < 3; k++) {
      this.body[i * 3 + k] = 0;
      this.rate[i * 3 + k] = 0;
    }
    if (!Number.isFinite(this.spin[i * 2] as number)) this.spin[i * 2] = 0;
    if (!Number.isFinite(this.spin[i * 2 + 1] as number)) this.spin[i * 2 + 1] = 0;
    cur[o] = 0;
    cur[o + 1] = 0;
    cur[o + 2] = this.spin[i * 2] as number;
    cur[o + 3] = this.spin[i * 2 + 1] as number;
    for (let k = 4; k < DYN.X; k++) cur[o + k] = 0;
    for (let k = 0; k < DYN_STRIDE; k++) prev[o + k] = cur[o + k] as number;
    this.rest[i] = 1;
  }

  /** Drawn pose of vehicle i := its traffic pose (kept as it was if that is not finite). */
  private copyPose(i: number): void {
    const v = this.vehicles[i] as Vehicle;
    const q = i * 4;
    const pose = this.pose;
    const l = Math.hypot(v.hx, v.hz);
    if (Number.isFinite(v.x + v.z) && Number.isFinite(l) && l > 1e-9) {
      pose[q] = v.x;
      pose[q + 1] = v.z;
      pose[q + 2] = v.hx / l;
      pose[q + 3] = v.hz / l;
    } else if (!Number.isFinite(pose[q]! + pose[q + 1]! + pose[q + 2]! + pose[q + 3]!) || pose[q + 2]! * pose[q + 2]! + pose[q + 3]! * pose[q + 3]! < 0.5) {
      pose[q] = 0;
      pose[q + 1] = 0;
      pose[q + 2] = 1;
      pose[q + 3] = 0;
    }
    const o = i * DYN_STRIDE;
    this.cur[o + DYN.X] = pose[q] as number;
    this.cur[o + DYN.Z] = pose[q + 1] as number;
    this.cur[o + DYN.HX] = pose[q + 2] as number;
    this.cur[o + DYN.HZ] = pose[q + 3] as number;
  }

  /**
   * The steered axle's point on the lane centre line: the front bumper position minus the front
   * overhang, walking back over the previous edges as `TrafficSystem.updatePose` does.
   */
  private pathPoint(v: Vehicle, foh: number, net: TrafficNetwork): { x: number; z: number; hx: number; hz: number } {
    let s = v.s - foh;
    let e = v.edge;
    if (s < 0 && v.prevEdge >= 0) {
      e = v.prevEdge;
      s += net.edge(e).length;
      if (s < 0 && v.prevEdge2 >= 0) {
        e = v.prevEdge2;
        s += net.edge(e).length;
      }
    }
    const t = this.pt;
    net.pointAt(e, s, t, 0);
    return t;
  }
}
