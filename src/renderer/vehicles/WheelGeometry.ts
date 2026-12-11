/**
 * Circular wheel geometry: a lathed tyre (inner face, rounded shoulders, tread, sidewall, bead), a
 * rim flange and barrel, a recessed rim face with spoke or vent windows, and a hub cap.
 *
 * Unit wheel: tread radius 1, tyre width 1, axle along +z with the outer (visible) face at +z,
 * centred on the origin. Instances scale it by (r, r, tyreWidth). Every vertex of a lathe ring has
 * the same distance from the axle, so the tread is exactly circular at any segment count.
 *
 * Attributes: position, normal, color (linear), aMat (roughness, metalness), aBlur (the colour the
 * vertex fades to when the wheel spins too fast for its spokes to read), aRim (1 on the rim, bead,
 * face and hub: the part an instance scales radially to its own rim ratio, so one geometry per
 * wheel style serves every rim size of that style).
 */
import * as THREE from 'three';
import type { QualityName } from '../../core/Config';
import type { WheelStyle } from '../../simulation/traffic/VehicleMechanics';

type RGB = readonly [number, number, number];

interface Surface {
  c: RGB;
  rough: number;
  metal: number;
}

const lin = (r: number, g: number, b: number): RGB => {
  const t = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
  return [t.r, t.g, t.b];
};

const TREAD: Surface = { c: lin(0.09, 0.09, 0.1), rough: 0.95, metal: 0 };
const SHOULDER: Surface = { c: lin(0.11, 0.11, 0.12), rough: 0.92, metal: 0 };
const SIDEWALL: Surface = { c: lin(0.16, 0.16, 0.17), rough: 0.85, metal: 0 };
const BACK: Surface = { c: lin(0.07, 0.07, 0.075), rough: 0.9, metal: 0 };
const WELL: Surface = { c: lin(0.05, 0.05, 0.055), rough: 0.8, metal: 0.1 };

interface RimStyle {
  rim: Surface;
  hub: Surface;
  /** Rim face depth (z of the face, unit wheel). */
  face: number;
  /** Window floor depth. */
  floor: number;
  /** Window band, as fractions of the rim radius. */
  winIn: number;
  winOut: number;
  /** Share of each pattern period that is spoke (solid). */
  spoke: number;
  /** Hub cap radius (fraction of the rim radius) and its height. */
  hubR: number;
  hubZ: number;
}

const RIMS: Record<WheelStyle, RimStyle> = {
  // bright five/four-spoke alloy, shallow face, open windows
  alloy: { rim: { c: lin(0.74, 0.75, 0.77), rough: 0.28, metal: 0.85 }, hub: { c: lin(0.82, 0.83, 0.85), rough: 0.22, metal: 0.9 }, face: 0.3, floor: 0.06, winIn: 0.4, winOut: 0.9, spoke: 0.4, hubR: 0.26, hubZ: 0.36 },
  // painted steel disc with vent holes and a hub cap
  steel: { rim: { c: lin(0.36, 0.37, 0.39), rough: 0.5, metal: 0.4 }, hub: { c: lin(0.66, 0.67, 0.69), rough: 0.3, metal: 0.8 }, face: 0.26, floor: 0.08, winIn: 0.56, winOut: 0.78, spoke: 0.55, hubR: 0.32, hubZ: 0.34 },
  // deep-dish heavy wheel with hand holes and a protruding hub
  heavy: { rim: { c: lin(0.7, 0.7, 0.68), rough: 0.45, metal: 0.45 }, hub: { c: lin(0.42, 0.42, 0.43), rough: 0.4, metal: 0.6 }, face: 0.12, floor: -0.06, winIn: 0.58, winOut: 0.82, spoke: 0.6, hubR: 0.42, hubZ: 0.42 },
};

/** Rim ratio each style's shared geometry is built with; instances scale the rim to their own. */
export const STYLE_RIM: Record<WheelStyle, number> = { alloy: 0.62, steel: 0.55, heavy: 0.5 };

/** Segments around the wheel per quality preset. */
export const WHEEL_SEGMENTS: Record<QualityName, number> = { low: 10, medium: 12, high: 16, ultra: 20 };

/** Radial segments for the simplified reflection wheel LOD per quality preset (0 = planar off). */
export const REFLECTION_WHEEL_SEGMENTS: Record<QualityName, number> = { low: 0, medium: 8, high: 10, ultra: 12 };

/** Spokes or vent holes on a wheel of `segments` segments (5 when it divides, else 4). */
export function wheelPattern(segments: number): number {
  return segments % 5 === 0 ? 5 : 4;
}

/** The tyre and rim profile (ρ, z) of the unit wheel, outer edge to axle; exported for tests. */
export function wheelProfile(style: WheelStyle, rimRatio: number): { rho: number; z: number; s: Surface }[] {
  const q = rimRatio;
  const R = RIMS[style];
  // each point carries the surface of the segment that starts at it
  return [
    { rho: 0, z: -0.44, s: BACK },
    { rho: 0.9, z: -0.44, s: SIDEWALL },
    { rho: 0.965, z: -0.5, s: SHOULDER },
    { rho: 1, z: -0.38, s: TREAD },
    { rho: 1, z: 0.38, s: SHOULDER },
    { rho: 0.965, z: 0.5, s: SIDEWALL },
    { rho: q + 0.045, z: 0.45, s: R.rim },
    { rho: q + 0.01, z: 0.47, s: R.rim },
    { rho: q - 0.035, z: 0.44, s: WELL },
    { rho: q - 0.05, z: R.face, s: R.rim },
  ];
}

/** Index of the first profile point (the bead) that belongs to the rim. */
const RIM_FROM = 6;

class Builder {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly col: number[] = [];
  readonly mat: number[] = [];
  readonly blur: number[] = [];
  readonly rim: number[] = [];
  readonly idx: number[] = [];
  /** Rim flag given to the vertices being added. */
  rimFlag = 0;

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, s: Surface, blur: RGB = s.c): number {
    const i = this.pos.length / 3;
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.col.push(s.c[0], s.c[1], s.c[2]);
    this.mat.push(s.rough, s.metal);
    this.blur.push(blur[0], blur[1], blur[2]);
    this.rim.push(this.rimFlag);
    return i;
  }

  /** Two triangles a-b-c, a-c-d, wound so they face along `n` (a reference outward direction). */
  quad(a: number, b: number, c: number, d: number, n: readonly number[]): void {
    const p = this.pos;
    const ax = p[a * 3] as number;
    const ay = p[a * 3 + 1] as number;
    const az = p[a * 3 + 2] as number;
    // use the longer diagonal pair so degenerate quads (a fan) still orient correctly
    const ux = (p[b * 3] as number) - ax;
    const uy = (p[b * 3 + 1] as number) - ay;
    const uz = (p[b * 3 + 2] as number) - az;
    const vx = (p[c * 3] as number) - ax;
    const vy = (p[c * 3 + 1] as number) - ay;
    const vz = (p[c * 3 + 2] as number) - az;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const flip = cx * (n[0] as number) + cy * (n[1] as number) + cz * (n[2] as number) < 0;
    if (flip) this.idx.push(a, c, b, a, d, c);
    else this.idx.push(a, b, c, a, c, d);
  }

  tri(a: number, b: number, c: number, n: readonly number[]): void {
    const p = this.pos;
    const ax = p[a * 3] as number;
    const ay = p[a * 3 + 1] as number;
    const az = p[a * 3 + 2] as number;
    const ux = (p[b * 3] as number) - ax;
    const uy = (p[b * 3 + 1] as number) - ay;
    const uz = (p[b * 3 + 2] as number) - az;
    const vx = (p[c * 3] as number) - ax;
    const vy = (p[c * 3 + 1] as number) - ay;
    const vz = (p[c * 3 + 2] as number) - az;
    const d = (uy * vz - uz * vy) * (n[0] as number) + (uz * vx - ux * vz) * (n[1] as number) + (ux * vy - uy * vx) * (n[2] as number);
    if (d < 0) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 2));
    g.setAttribute('aBlur', new THREE.Float32BufferAttribute(this.blur, 3));
    g.setAttribute('aRim', new THREE.Float32BufferAttribute(this.rim, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** A wheel of the given style and rim ratio with `segments` segments around. */
export function wheelGeometry(style: WheelStyle, rimRatio: number, segments: number): THREE.BufferGeometry {
  const N = Math.max(6, Math.round(segments));
  const R = RIMS[style];
  const q = rimRatio;
  const b = new Builder();
  const cs = new Float64Array(N + 1);
  const sn = new Float64Array(N + 1);
  for (let j = 0; j <= N; j++) {
    const t = (j / N) * Math.PI * 2;
    cs[j] = j === N ? 1 : Math.cos(t);
    sn[j] = j === N ? 0 : Math.sin(t);
  }

  // ---- lathe: tyre, flange and barrel
  const prof = wheelProfile(style, rimRatio);
  for (let k = 0; k + 1 < prof.length; k++) {
    const p0 = prof[k] as { rho: number; z: number; s: Surface };
    const p1 = prof[k + 1] as { rho: number; z: number; s: Surface };
    const dr = p1.rho - p0.rho;
    const dz = p1.z - p0.z;
    const l = Math.hypot(dr, dz) || 1;
    const nr = dz / l;
    const nz = -dr / l;
    const r0: number[] = [];
    const r1: number[] = [];
    // profile points from the bead inwards (index ≥ RIM_FROM) belong to the rim
    const f0 = k >= RIM_FROM ? 1 : 0;
    const f1 = k + 1 >= RIM_FROM ? 1 : 0;
    for (let j = 0; j <= N; j++) {
      const c = cs[j] as number;
      const s = sn[j] as number;
      b.rimFlag = f0;
      r0.push(b.vertex(p0.rho * c, p0.rho * s, p0.z, nr * c, nr * s, nz, p0.s));
      b.rimFlag = f1;
      r1.push(b.vertex(p1.rho * c, p1.rho * s, p1.z, nr * c, nr * s, nz, p0.s));
    }
    for (let j = 0; j < N; j++) {
      const c = cs[j] as number;
      const s = sn[j] as number;
      const n = [nr * c, nr * s, nz];
      if (p0.rho === 0) b.tri(r0[j] as number, r1[j] as number, r1[j + 1] as number, n);
      else b.quad(r0[j] as number, r1[j] as number, r1[j + 1] as number, r0[j + 1] as number, n);
    }
  }

  b.rimFlag = 1;
  // ---- rim face: solid outer band, a band of windows between spokes, solid inner band
  const K = wheelPattern(N);
  const per = N / K;
  const spokeSegs = Math.max(1, Math.min(per - 1, Math.round(per * R.spoke)));
  const isWindow = (j: number) => j % per >= spokeSegs;
  const rOut = q - 0.05;
  const wOut = Math.min(rOut - 0.01, q * R.winOut);
  const wIn = q * R.winIn;
  const hubR = q * R.hubR;
  const winShare = (per - spokeSegs) / per;
  const blur: RGB = [
    R.rim.c[0] * (1 - winShare) + WELL.c[0] * winShare,
    R.rim.c[1] * (1 - winShare) + WELL.c[1] * winShare,
    R.rim.c[2] * (1 - winShare) + WELL.c[2] * winShare,
  ];
  const fz = R.face;
  const up = [0, 0, 1];
  const ring = (rho0: number, rho1: number, z: number, j: number, s: Surface) => {
    const a = b.vertex(rho0 * (cs[j] as number), rho0 * (sn[j] as number), z, 0, 0, 1, s, blur);
    const bb = b.vertex(rho1 * (cs[j] as number), rho1 * (sn[j] as number), z, 0, 0, 1, s, blur);
    const c = b.vertex(rho1 * (cs[j + 1] as number), rho1 * (sn[j + 1] as number), z, 0, 0, 1, s, blur);
    const d = b.vertex(rho0 * (cs[j + 1] as number), rho0 * (sn[j + 1] as number), z, 0, 0, 1, s, blur);
    b.quad(a, bb, c, d, up);
  };
  for (let j = 0; j < N; j++) {
    if (wOut < rOut - 1e-6) ring(wOut, rOut, fz, j, R.rim);
    ring(hubR, wIn, fz, j, R.rim);
    if (!isWindow(j)) {
      ring(wIn, wOut, fz, j, R.rim);
      continue;
    }
    // window floor and its outer and inner walls
    ring(wIn, wOut, R.floor, j, WELL);
    for (const [rho, sign] of [[wOut, -1], [wIn, 1]] as const) {
      const c0 = cs[j] as number;
      const s0 = sn[j] as number;
      const c1 = cs[j + 1] as number;
      const s1 = sn[j + 1] as number;
      const mc = (c0 + c1) / 2;
      const ms = (s0 + s1) / 2;
      const n = [sign * mc, sign * ms, 0];
      const a = b.vertex(rho * c0, rho * s0, fz, n[0] as number, n[1] as number, 0, R.rim, blur);
      const bb = b.vertex(rho * c0, rho * s0, R.floor, n[0] as number, n[1] as number, 0, R.rim, blur);
      const c = b.vertex(rho * c1, rho * s1, R.floor, n[0] as number, n[1] as number, 0, R.rim, blur);
      const d = b.vertex(rho * c1, rho * s1, fz, n[0] as number, n[1] as number, 0, R.rim, blur);
      b.quad(a, bb, c, d, n);
    }
    // spoke sides where a window starts or ends
    for (const [jj, dir] of [[j, isWindow(j - 1 < 0 ? N - 1 : j - 1) ? 0 : 1], [j + 1, isWindow((j + 1) % N) ? 0 : -1]] as const) {
      if (dir === 0) continue;
      const c = cs[jj] as number;
      const s = sn[jj] as number;
      // tangential direction, pointing into the window
      const n = [-s * dir, c * dir, 0];
      const a = b.vertex(wIn * c, wIn * s, fz, n[0] as number, n[1] as number, 0, R.rim, blur);
      const bb = b.vertex(wOut * c, wOut * s, fz, n[0] as number, n[1] as number, 0, R.rim, blur);
      const cc = b.vertex(wOut * c, wOut * s, R.floor, n[0] as number, n[1] as number, 0, R.rim, blur);
      const d = b.vertex(wIn * c, wIn * s, R.floor, n[0] as number, n[1] as number, 0, R.rim, blur);
      b.quad(a, bb, cc, d, n);
    }
  }

  // ---- hub: a short cylinder and its cap
  for (let j = 0; j < N; j++) {
    const c0 = cs[j] as number;
    const s0 = sn[j] as number;
    const c1 = cs[j + 1] as number;
    const s1 = sn[j + 1] as number;
    const a = b.vertex(hubR * c0, hubR * s0, fz, c0, s0, 0, R.hub);
    const bb = b.vertex(hubR * c0, hubR * s0, R.hubZ, c0, s0, 0, R.hub);
    const c = b.vertex(hubR * c1, hubR * s1, R.hubZ, c1, s1, 0, R.hub);
    const d = b.vertex(hubR * c1, hubR * s1, fz, c1, s1, 0, R.hub);
    b.quad(a, bb, c, d, [(c0 + c1) / 2, (s0 + s1) / 2, 0]);
    const o = b.vertex(0, 0, R.hubZ, 0, 0, 1, R.hub);
    const e = b.vertex(hubR * c0, hubR * s0, R.hubZ, 0, 0, 1, R.hub);
    const f = b.vertex(hubR * c1, hubR * s1, R.hubZ, 0, 0, 1, R.hub);
    b.tri(o, e, f, up);
  }
  return b.geometry();
}

/**
 * Simplified circular wheel geometry for planar reflections (6 * N triangles total):
 * outer tread cylinder + outer sidewall annulus + metallic rim disc + flat inner back disc.
 * Preserves exact outer radius (1.0), tyre width (±0.46), per-vehicle `aRim` scaling,
 * and `aBlur` spin tint while omitting internal barrel/spoke-window/hub recess triangles.
 */
export function reflectionWheelGeometry(style: WheelStyle, rimRatio: number, segments: number): THREE.BufferGeometry {
  const N = Math.max(6, Math.round(segments));
  const R = RIMS[style];
  const q = rimRatio;
  const b = new Builder();
  const cs = new Float64Array(N + 1);
  const sn = new Float64Array(N + 1);
  for (let j = 0; j <= N; j++) {
    const t = (j / N) * Math.PI * 2;
    cs[j] = j === N ? 1 : Math.cos(t);
    sn[j] = j === N ? 0 : Math.sin(t);
  }

  const hz = 0.46;
  const winShare = 1 - R.spoke;
  const rimCol: RGB = [
    R.rim.c[0] * (1 - winShare * 0.45) + WELL.c[0] * (winShare * 0.45),
    R.rim.c[1] * (1 - winShare * 0.45) + WELL.c[1] * (winShare * 0.45),
    R.rim.c[2] * (1 - winShare * 0.45) + WELL.c[2] * (winShare * 0.45),
  ];
  const rimSurf: Surface = { c: rimCol, rough: R.rim.rough, metal: R.rim.metal };
  const blur: RGB = [
    R.rim.c[0] * (1 - winShare) + WELL.c[0] * winShare,
    R.rim.c[1] * (1 - winShare) + WELL.c[1] * winShare,
    R.rim.c[2] * (1 - winShare) + WELL.c[2] * winShare,
  ];

  // 1. Outer tread cylinder (2 * N tris, aRim = 0, exact radius 1.0)
  b.rimFlag = 0;
  const tBack: number[] = [];
  const tFront: number[] = [];
  for (let j = 0; j <= N; j++) {
    const c = cs[j] as number;
    const s = sn[j] as number;
    tBack.push(b.vertex(c, s, -hz, c, s, 0, TREAD));
    tFront.push(b.vertex(c, s, hz, c, s, 0, TREAD));
  }
  for (let j = 0; j < N; j++) {
    const c = cs[j] as number;
    const s = sn[j] as number;
    b.quad(tBack[j] as number, tFront[j] as number, tFront[j + 1] as number, tBack[j + 1] as number, [c, s, 0]);
  }

  // 2. Outer tyre sidewall annulus (2 * N tris: outer edge aRim = 0, bead aRim = 1)
  const frontNrm = [0, 0, 1];
  const swOut: number[] = [];
  const swIn: number[] = [];
  for (let j = 0; j <= N; j++) {
    const c = cs[j] as number;
    const s = sn[j] as number;
    b.rimFlag = 0;
    swOut.push(b.vertex(c, s, hz, 0, 0, 1, SIDEWALL));
    b.rimFlag = 1;
    swIn.push(b.vertex(q * c, q * s, hz, 0, 0, 1, SIDEWALL));
  }
  for (let j = 0; j < N; j++) {
    b.quad(swIn[j] as number, swOut[j] as number, swOut[j + 1] as number, swIn[j + 1] as number, frontNrm);
  }

  // 3. Outer metallic rim disc (N tris, aRim = 1)
  b.rimFlag = 1;
  const rimCtr = b.vertex(0, 0, hz, 0, 0, 1, rimSurf, blur);
  const rimRing: number[] = [];
  for (let j = 0; j <= N; j++) {
    const c = cs[j] as number;
    const s = sn[j] as number;
    rimRing.push(b.vertex(q * c, q * s, hz, 0, 0, 1, rimSurf, blur));
  }
  for (let j = 0; j < N; j++) {
    b.tri(rimCtr, rimRing[j] as number, rimRing[j + 1] as number, frontNrm);
  }

  // 4. Flat inner back disc (N tris, aRim = 0)
  b.rimFlag = 0;
  const backNrm = [0, 0, -1];
  const backCtr = b.vertex(0, 0, -hz, 0, 0, -1, BACK);
  const backRing: number[] = [];
  for (let j = 0; j <= N; j++) {
    const c = cs[j] as number;
    const s = sn[j] as number;
    backRing.push(b.vertex(c, s, -hz, 0, 0, -1, BACK));
  }
  for (let j = 0; j < N; j++) {
    b.tri(backCtr, backRing[j] as number, backRing[j + 1] as number, backNrm);
  }

  return b.geometry();
}
