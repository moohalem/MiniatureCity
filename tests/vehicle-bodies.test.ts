/**
 * Phase 6C: vehicle bodies with curved wheel arches (built from `VehicleMechanics`), and the visual
 * suspension: interpolated roll, pitch and heave of `VehicleDynamics` on the body matrix while the
 * wheels stay on the road.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VEHICLE_KINDS } from '../src/simulation/traffic/Vehicle';
import type { VehicleKind } from '../src/simulation/traffic/Vehicle';
import { MECH_VARIANTS, mechanicsFor } from '../src/simulation/traffic/VehicleMechanics';
import type { VehicleMechanics } from '../src/simulation/traffic/VehicleMechanics';
import { DYN, DYN_STRIDE } from '../src/simulation/traffic/VehicleDynamics';
import { ARCH_CLEARANCE, ARCH_MIN_GAP, wellInner, archDrop, archGap, archOpenings, archRadius, wheelLayout } from '../src/renderer/vehicles/WheelLayout';
import { BODY_DETAIL } from '../src/renderer/vehicles/BodyGeometry';
import { DESIGN } from '../src/renderer/vehicles/BodyStyles';
import { bodyMatrix, bodyPivot } from '../src/renderer/vehicles/BodyMotion';
import { vehicleGeometry } from '../src/renderer/VehicleModels';
import { TrafficView } from '../src/renderer/TrafficView';
import { SHADOW_ONLY_LAYER } from '../src/renderer/layers';
import { Materials } from '../src/renderer/Materials';
import type { QualityName } from '../src/core/Config';
import { world } from './support/world';

const ALL: [VehicleKind, number][] = VEHICLE_KINDS.flatMap((k) => Array.from({ length: MECH_VARIANTS[k] }, (_, v) => [k, v] as [VehicleKind, number]));
const QUALITIES: QualityName[] = ['low', 'medium', 'high', 'ultra'];

/** Points on every triangle: corners, edge midpoints and an interior grid. */
function samples(g: THREE.BufferGeometry): Float32Array {
  const p = g.getAttribute('position');
  const out: number[] = [];
  const W: [number, number, number][] = [];
  const n = 4;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) W.push([i / n, j / n, (n - i - j) / n]);
  for (let t = 0; t < p.count; t += 3) {
    for (const [a, b, c] of W) {
      out.push(
        a * p.getX(t) + b * p.getX(t + 1) + c * p.getX(t + 2),
        a * p.getY(t) + b * p.getY(t + 1) + c * p.getY(t + 2),
        a * p.getZ(t) + b * p.getZ(t + 1) + c * p.getZ(t + 2),
      );
    }
  }
  return new Float32Array(out);
}

/**
 * Smallest distance (m) from any body point to the outside of a tyre (radius + clearance radially,
 * half width sideways), with the body moved by roll, pitch and heave and the steered wheels at
 * `steer` (both at the same angle: the worst case of each side). Negative = inside the tyre.
 */
function clearance(m: VehicleMechanics, pts: Float32Array, roll: number, pitch: number, heave: number, steer: number): number {
  const M = new Float32Array(16);
  const pv = bodyPivot(m);
  bodyMatrix(M, 0, 0, 0, 1, 0, roll, pitch, heave, pv.x, pv.y);
  let best = Infinity;
  const ws = wheelLayout(m);
  for (let i = 0; i < pts.length; i += 3) {
    const x0 = pts[i]!;
    const y0 = pts[i + 1]!;
    const z0 = pts[i + 2]!;
    const x = M[0]! * x0 + M[4]! * y0 + M[8]! * z0 + M[12]!;
    const y = M[1]! * x0 + M[5]! * y0 + M[9]! * z0 + M[13]!;
    const z = M[2]! * x0 + M[6]! * y0 + M[10]! * z0 + M[14]!;
    for (const w of ws) {
      const d = w.steered ? steer : 0;
      const dx = x - w.x;
      const dz = z - w.z;
      // into the wheel's own frame (the wheel matrix steers by R_y(−δ))
      const lx = dx * Math.cos(d) + dz * Math.sin(d);
      const lz = -dx * Math.sin(d) + dz * Math.cos(d);
      const ly = y - w.y;
      const side = Math.abs(lz) - w.width / 2;
      if (side > 0.05) continue;
      const radial = Math.hypot(lx, ly) - w.radius;
      // only a point over the tyre (within its width) can touch its tread
      if (side <= 0) best = Math.min(best, radial);
      else if (radial < 0) best = Math.min(best, side);
    }
  }
  return best;
}

describe('6C · body geometry', () => {
  it('every body fits its footprint, with class-appropriate heights and proportions', () => {
    const roof: Record<string, number> = {};
    for (const [kind, variant] of ALL) {
      const m = mechanicsFor(kind, variant);
      for (const q of QUALITIES) {
        const g = vehicleGeometry(kind, variant, q);
        const bb = g.boundingBox!;
        const tag = `${m.body}/${q}`;
        // length: the footprint, ±5 cm at each end (bumpers), and the overall length within 0.1 m (§10)
        expect(bb.max.x, tag).toBeLessThanOrEqual(m.length / 2 + 0.05);
        expect(bb.min.x, tag).toBeGreaterThanOrEqual(-m.length / 2 - 0.05);
        expect(Math.abs(bb.max.x - bb.min.x - m.length), tag).toBeLessThanOrEqual(0.1);
        expect(bb.max.x - bb.min.x, tag).toBeGreaterThanOrEqual(m.length - DESIGN[m.body].trimFront - DESIGN[m.body].trimRear - 0.02);
        // width: the footprint; mirrors and mudguards over twin tyres may stand out a little
        expect(bb.max.z, tag).toBeLessThanOrEqual(m.width / 2 + 0.2);
        expect(bb.min.z, tag).toBeCloseTo(-bb.max.z, 6);
        expect(bb.min.y, tag).toBeGreaterThan(0.1);
        if (q === 'high') roof[m.body] = bb.max.y;
        g.dispose();
      }
      // the main body (the low preset has no mirrors) stays within the width
      const g = vehicleGeometry(kind, variant, 'low');
      const heavyTwins = m.axles.some((a) => a.dual);
      expect(g.boundingBox!.max.z, m.body).toBeLessThanOrEqual(m.width / 2 + (heavyTwins ? 0.09 : 0.03));
      g.dispose();
    }
    expect(roof.suv!).toBeGreaterThan(roof.sedan! + 0.25);
    expect(roof.pickup!).toBeGreaterThan(roof.sedan! + 0.2);
    expect(roof.hatchback!).toBeGreaterThan(roof.sedan!);
    expect(roof.bus!).toBeGreaterThan(3);
    expect(roof.truck!).toBeGreaterThan(3.3);
    expect(roof.ambulance!).toBeGreaterThan(2.7);
    for (const v of Object.values(roof)) expect(v).toBeLessThan(3.6);
  });

  it('every class has its own silhouette (side profile differs from every other by ≥ 10 cm somewhere)', () => {
    const profile = (kind: VehicleKind, variant: number): number[] => {
      const g = vehicleGeometry(kind, variant, 'high');
      const p = g.getAttribute('position');
      const m = mechanicsFor(kind, variant);
      const bins = 24;
      const top = new Array<number>(bins).fill(0);
      for (let i = 0; i < p.count; i++) {
        const u = (p.getX(i) + m.length / 2) / m.length;
        const k = Math.min(bins - 1, Math.max(0, Math.floor(u * bins)));
        top[k] = Math.max(top[k]!, p.getY(i));
      }
      g.dispose();
      return [...top, m.length];
    };
    const list = ALL.map(([k, v]) => [mechanicsFor(k, v).body, profile(k, v)] as const);
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const [a, pa] = list[i]!;
        const [b, pb] = list[j]!;
        const diff = Math.max(...pa.map((y, k) => Math.abs(y - pb[k]!)));
        expect(diff, `${a} vs ${b}`).toBeGreaterThanOrEqual(0.1);
      }
  });

  it('every preset keeps the essentials: arches with liners, glass, paint and all lights', () => {
    for (const [kind, variant] of ALL) {
      const m = mechanicsFor(kind, variant);
      let last = 0;
      for (const q of QUALITIES) {
        const g = vehicleGeometry(kind, variant, q);
        const emit = new Set(Array.from(g.getAttribute('aEmit').array as Float32Array));
        const paint = Array.from(g.getAttribute('aPaint').array as Float32Array).some((x) => x === 1);
        const mat = g.getAttribute('aMat').array as Float32Array;
        let glass = 0;
        for (let i = 0; i < mat.length; i += 2) if (mat[i]! < 0.1) glass++;
        const tag = `${m.body}/${q}`;
        for (const k of [1, 2, 6, 7]) expect(emit.has(k), `${tag} light ${k}`).toBe(true);
        if (kind === 'police' || kind === 'ambulance' || kind === 'fire') expect(emit.has(3) && emit.has(5), tag).toBe(true);
        if (kind === 'taxi' || kind === 'bus') expect(emit.has(4), tag).toBe(true);
        expect(paint, tag).toBe(true);
        expect(glass, `${tag} glass`).toBeGreaterThan(0);
        // more detail never means fewer triangles
        const tris = g.getAttribute('position').count / 3;
        expect(tris, tag).toBeGreaterThanOrEqual(last);
        last = tris;
        // normals are unit length and finite
        const n = g.getAttribute('normal');
        for (let i = 0; i < n.count; i += 7) expect(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1)).toBeLessThan(1e-4);
        g.dispose();
      }
    }
  });
});

describe('6C · wheel arches', () => {
  it('arch radius follows the wheel: gap covers the body motion limits plus 2 cm', () => {
    for (const [kind, variant] of ALL) {
      const m = mechanicsFor(kind, variant);
      m.axles.forEach((_, i) => {
        expect(archGap(m, i)).toBeGreaterThanOrEqual(ARCH_MIN_GAP);
        expect(archGap(m, i)).toBeGreaterThanOrEqual(archDrop(m, i) + ARCH_CLEARANCE - 1e-12);
        expect(archRadius(m, i)).toBeCloseTo(m.wheelRadius + archGap(m, i), 12);
        // and no larger than looks right: at most a third of the wheel radius
        expect(archGap(m, i), m.body).toBeLessThanOrEqual(m.wheelRadius / 3);
      });
      // tandems share one long opening
      const ops = archOpenings(m);
      const tandem = m.axles.filter((a) => !a.steered).length > 1;
      expect(ops.length, m.body).toBe(tandem ? 2 : m.axles.length);
    }
  });

  it('the arch lip is a circle of the arch radius about each wheel centre, on both sides', () => {
    for (const [kind, variant] of ALL) {
      const m = mechanicsFor(kind, variant);
      const g = vehicleGeometry(kind, variant, 'high');
      const p = g.getAttribute('position');
      for (const o of archOpenings(m)) {
        for (const side of [-1, 1]) {
          let onLip = 0;
          for (let i = 0; i < p.count; i++) {
            const x = p.getX(i);
            const z = p.getZ(i) * side;
            if (z < Math.max(...o.axles.map((ax) => wellInner(m, ax))) + 0.05) continue;
            const cx = x < o.x0 ? o.x0 : x > o.x1 ? o.x1 : x;
            const d = Math.hypot(x - cx, p.getY(i) - o.cy);
            // arch vertices sit on the circle circumscribing the arch (chords never inside it)
            const rr = o.r / Math.cos(Math.PI / (2 * BODY_DETAIL.high.arcSegments));
            if (d > o.r - 1e-3 && d < rr + 1e-3 && p.getY(i) > o.cy + o.r * 0.5) onLip++;
          }
          expect(onLip, `${m.body} opening at ${o.x0}`).toBeGreaterThan(4);
        }
      }
      g.dispose();
    }
  });

  it('no body part comes within 2 cm of a tyre: at rest, at full lock, at the roll, pitch and heave limits', () => {
    for (const [kind, variant] of ALL) {
      const m = mechanicsFor(kind, variant);
      for (const q of ['low', 'high', 'ultra'] as QualityName[]) {
        const g = vehicleGeometry(kind, variant, q);
        const pts = samples(g);
        const R = m.rollMax;
        const Pm = m.pitchMax;
        const H = -m.heaveMax;
        const cases: [number, number, number][] = [
          [0, 0, 0],
          [R, 0, H],
          [-R, 0, H],
          [0, Pm, H],
          [0, -Pm, H],
        ];
        for (const [r, p, h] of cases) {
          for (const steer of [0, m.maxSteer, -m.maxSteer]) {
            const c = clearance(m, pts, r, p, h, steer);
            expect(c, `${m.body}/${q} roll ${r.toFixed(3)} pitch ${p.toFixed(3)} heave ${h} steer ${steer.toFixed(2)}`).toBeGreaterThanOrEqual(ARCH_CLEARANCE - 1e-3);
          }
        }
        g.dispose();
      }
    }
  });

  it('keeps 2 cm in the worst roll, pitch and heave combinations a 3 h city run produces', () => {
    const w = world('miniature', 8, 0.5, 7);
    const dyn = w.tr.dynamics!;
    // per body style: the worst sample for each corner direction (the drop at the four corners)
    const worst = new Map<string, { drop: number; s: [number, number, number] }[]>();
    for (let t = 0; t < 3 * 1800; t++) {
      w.sim.step();
      for (const v of w.tr.vehicles) {
        if (v.state !== 'driving') continue;
        const m = dyn.mech[v.id]!;
        const o = v.id * DYN_STRIDE;
        const r = dyn.cur[o + DYN.Roll]!;
        const p = dyn.cur[o + DYN.Pitch]!;
        const h = dyn.cur[o + DYN.Heave]!;
        const list = worst.get(m.body) ?? [0, 1, 2, 3].map(() => ({ drop: -1, s: [0, 0, 0] as [number, number, number] }));
        worst.set(m.body, list);
        const front = m.axles[0]!.x;
        [
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ].forEach(([fx, sz], k) => {
          const drop = -h + sz! * Math.sin(r) * (m.width / 2) + fx! * Math.sin(p) * Math.abs(front);
          if (drop > list[k]!.drop) list[k] = { drop, s: [r, p, h] };
        });
      }
    }
    for (const [kind, variant] of ALL) {
      const m = mechanicsFor(kind, variant);
      const list = worst.get(m.body);
      if (!list) continue;
      const g = vehicleGeometry(kind, variant, 'high');
      const pts = samples(g);
      for (const { s } of list) {
        const c = clearance(m, pts, s[0], s[1], s[2], 0);
        expect(c, `${m.body} ${s.map((x) => x.toFixed(4)).join(' ')}`).toBeGreaterThanOrEqual(ARCH_CLEARANCE - 1e-3);
      }
      g.dispose();
    }
  }, 120_000);
});

describe('6C · suspension', () => {
  it('body matrix: rigid, rolls right for roll > 0, dives for pitch > 0, keeps the pivot fixed', () => {
    const M = new Float32Array(16);
    const m4 = new THREE.Matrix4();
    const v = new THREE.Vector3();
    // at rest: pose only (heading (hx, hz), position (x, 0, z))
    bodyMatrix(M, 0, 3, -2, 0.6, 0.8, 0, 0, 0, 0.1, 0.4);
    m4.fromArray(M);
    v.set(1, 0, 0).applyMatrix4(m4);
    expect(v.x).toBeCloseTo(3 + 0.6, 6);
    expect(v.y).toBeCloseTo(0, 6);
    expect(v.z).toBeCloseTo(-2 + 0.8, 6);
    for (const [r, p, h] of [
      [0.04, 0, 0],
      [0, 0.03, 0],
      [-0.03, -0.02, -0.01],
    ]) {
      bodyMatrix(M, 0, 0, 0, 1, 0, r!, p!, h!, 0.2, 0.5);
      m4.fromArray(M);
      expect(m4.determinant()).toBeCloseTo(1, 6);
      // the pivot moves only by the heave
      v.set(0.2, 0.5, 0).applyMatrix4(m4);
      expect(v.x).toBeCloseTo(0.2, 6);
      expect(v.y).toBeCloseTo(0.5 + h!, 6);
      expect(v.z).toBeCloseTo(0, 6);
      // the roof leans to +z for positive roll; the nose drops for positive pitch
      v.set(0.2, 1.5, 0).applyMatrix4(m4);
      if (r !== 0) expect(Math.sign(v.z)).toBe(Math.sign(r!));
      v.set(2.2, 0.5, 0).applyMatrix4(m4);
      if (p !== 0) expect(Math.sign(v.y - 0.5 - h!)).toBe(-Math.sign(p!));
    }
  });

  it('suspension is vehicle-specific: SUVs and pickups softer, the bus restrained in roll', () => {
    const sedan = mechanicsFor('car', 0);
    for (const v of [2, 3]) {
      const m = mechanicsFor('car', v);
      expect(m.rollMax).toBeGreaterThan(sedan.rollMax);
      expect(m.pitchMax).toBeGreaterThan(sedan.pitchMax);
      expect(m.suspensionHz).toBeLessThan(sedan.suspensionHz);
    }
    const bus = mechanicsFor('bus', 0);
    expect(bus.rollGain).toBeLessThan(sedan.rollGain);
    expect(bus.rollMax).toBeLessThan(sedan.rollMax);
    expect(bus.suspensionHz).toBeLessThan(sedan.suspensionHz);
  });

  it('renders the dynamics: bounded roll and pitch, wheels on the road, still bodies at rest, continuous between ticks', () => {
    const w = world('alpha', 6, 0.3, 8);
    const view = new TrafficView(w.tr, new Materials(), 'medium');
    const dyn = w.tr.dynamics!;
    const meshes = view.bodyMeshes;
    // which instance of which mesh draws each vehicle
    const where = new Map<number, [THREE.InstancedMesh, number]>();
    const groups = new Map<string, number>();
    for (const v of w.tr.vehicles) {
      const key = `${v.kind}/${v.kind === 'car' ? v.variant : 0}`;
      const k = groups.get(key) ?? 0;
      groups.set(key, k + 1);
      const mesh = meshes.find((mm) => mm.userData.kind === v.kind && mm.userData.variant === (v.kind === 'car' ? v.variant : 0))!;
      where.set(v.id, [mesh, k]);
    }
    const mat = new THREE.Matrix4();
    const read = (id: number) => {
      const [m, k] = where.get(id)!;
      m.getMatrixAt(k, mat);
      return mat.clone();
    };
    let moved = 0;
    let maxJump = 0;
    for (let t = 0; t < 900; t++) {
      view.update(1);
      const before = w.tr.vehicles.map((v) => read(v.id));
      w.sim.step();
      view.update(0);
      for (const v of w.tr.vehicles) {
        // the last frame of a tick and the first of the next are the same picture
        const a = before[v.id]!.elements;
        const b = read(v.id).elements;
        for (let k = 0; k < 16; k++) maxJump = Math.max(maxJump, Math.abs(a[k]! - b[k]!));
        const m = dyn.mech[v.id]!;
        const o = v.id * DYN_STRIDE;
        expect(Math.abs(dyn.cur[o + DYN.Roll]!)).toBeLessThanOrEqual(m.rollMax + 1e-6);
        expect(Math.abs(dyn.cur[o + DYN.Pitch]!)).toBeLessThanOrEqual(m.pitchMax + 1e-6);
        expect(Math.abs(dyn.cur[o + DYN.Heave]!)).toBeLessThanOrEqual(m.heaveMax * 1.5);
        if (v.state === 'parked') {
          // at rest: no roll, pitch or heave (yaw-only matrix on the ground)
          const e = read(v.id).elements;
          expect(Math.abs(e[13]!)).toBe(0);
          expect(Math.abs(e[1]!)).toBe(0);
          expect(Math.abs(e[9]!)).toBe(0);
        } else if (Math.abs(dyn.cur[o + DYN.Roll]!) > 0.005) moved++;
      }
    }
    expect(maxJump).toBeLessThan(1e-6);
    expect(moved).toBeGreaterThan(100);
    // wheels stay on the road whatever the body does: every wheel centre at its radius
    for (const mesh of view.wheels.meshes) {
      for (let k = 0; k < mesh.count; k++) {
        mesh.getMatrixAt(k, mat);
        const y = mat.elements[13]!;
        expect(y).toBeGreaterThan(0.3);
        expect(y).toBeLessThan(0.51);
      }
    }
    view.dispose();
  }, 120_000);

  it('is deterministic: the same city draws the same body matrices', () => {
    const run = () => {
      const w = world('harbor', 4, 0.3, 9);
      const view = new TrafficView(w.tr, new Materials(), 'low');
      for (let t = 0; t < 600; t++) w.sim.step();
      view.update(0.37);
      const out = view.bodyMeshes.map((m) => Array.from(m.instanceMatrix.array as Float32Array));
      view.dispose();
      return out;
    };
    expect(run()).toEqual(run());
  });
});

describe('6C · resources', () => {
  it('quality changes rebuild every body and free the old geometry; dispose frees everything', () => {
    const w = world('harbor', 4, 0.3, 12);
    const mats = new Materials();
    for (let round = 0; round < 2; round++) {
      const view = new TrafficView(w.tr, mats, 'high');
      const tris = (q: QualityName) => {
        view.setQuality(q);
        return view.bodyMeshes.reduce((n, m) => n + m.geometry.getAttribute('position').count / 3, 0);
      };
      let disposed = 0;
      let built = 0;
      for (const q of ['low', 'medium', 'ultra', 'high'] as QualityName[]) {
        const old = view.bodyMeshes.map((m) => m.geometry);
        for (const g of old) g.addEventListener('dispose', () => disposed++);
        built += old.length;
        tris(q);
        for (const m of view.bodyMeshes) {
          expect(old.includes(m.geometry)).toBe(false);
          // the instance attributes survive the swap
          expect(m.geometry.getAttribute('iColor')).toBeDefined();
          expect(m.geometry.getAttribute('iState')).toBeDefined();
        }
      }
      expect(disposed).toBe(built);
      const counts = (['low', 'medium', 'high', 'ultra'] as QualityName[]).map(tris);
      for (let i = 1; i < counts.length; i++) expect(counts[i]!).toBeGreaterThan(counts[i - 1]!);
      let gone = 0;
      const live = view.bodyMeshes.map((m) => m.geometry);
      for (const g of live) g.addEventListener('dispose', () => gone++);
      view.dispose();
      expect(gone).toBe(live.length);
      expect(view.group.parent).toBe(null);
    }
    expect(Object.keys(BODY_DETAIL)).toEqual(['low', 'medium', 'high', 'ultra']);
  });

  it('bodies cast their shadow through Low-detail, shadow-only meshes that share the body matrices', () => {
    const w = world('harbor', 4, 0.3, 12);
    const view = new TrafficView(w.tr, new Materials(), 'ultra');
    const bodies = view.bodyMeshes;
    const shadows = view.shadowMeshes;
    expect(shadows.length).toBe(bodies.length);
    const camera = new THREE.Camera(); // layer 0 only, like the main camera
    const light = new THREE.DirectionalLight();
    light.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
    bodies.forEach((b, i) => {
      const s = shadows[i]!;
      const { kind, variant } = b.userData as { kind: VehicleKind; variant: number };
      expect(b.castShadow).toBe(false);
      expect(s.castShadow).toBe(true);
      expect(s.layers.test(camera.layers)).toBe(false);
      expect(s.layers.test(light.shadow.camera.layers)).toBe(true);
      expect(s.instanceMatrix).toBe(b.instanceMatrix);
      expect(s.count).toBe(b.count);
      const low = vehicleGeometry(kind, variant, 'low');
      expect(s.geometry.getAttribute('position').count).toBe(low.getAttribute('position').count);
      expect(s.geometry.getAttribute('position').count).toBeLessThan(b.geometry.getAttribute('position').count);
      low.dispose();
    });
    view.setShadowCasting(false);
    expect(shadows.every((s) => !s.castShadow) && bodies.every((b) => !b.castShadow)).toBe(true);
    view.setShadowCasting(true);
    const geo = shadows.map((s) => s.geometry);
    view.setQuality('low');
    expect(view.shadowMeshes.map((s) => s.geometry)).toEqual(geo); // independent of the preset
    let gone = 0;
    for (const g of geo) g.addEventListener('dispose', () => gone++);
    view.dispose();
    expect(gone).toBe(geo.length);
  });
});
