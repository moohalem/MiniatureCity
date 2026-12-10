/**
 * Phase 6B: circular wheels as separate instances, positioned from `VehicleMechanics` and
 * articulated (steering, spin) only from `VehicleDynamics`.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VEHICLE_KINDS } from '../src/simulation/traffic/Vehicle';
import type { Vehicle, VehicleKind } from '../src/simulation/traffic/Vehicle';
import { MECH_VARIANTS, mechanicsFor } from '../src/simulation/traffic/VehicleMechanics';
import type { WheelStyle } from '../src/simulation/traffic/VehicleMechanics';
import { DYN, DYN_STRIDE } from '../src/simulation/traffic/VehicleDynamics';
import { DUAL_GAP, wellInner, wheelLayout } from '../src/renderer/vehicles/WheelLayout';
import { STYLE_RIM, WHEEL_SEGMENTS, wheelGeometry, wheelPattern } from '../src/renderer/vehicles/WheelGeometry';
import { VehicleWheels, wheelMatrix } from '../src/renderer/vehicles/VehicleWheels';
import { vehicleGeometry } from '../src/renderer/VehicleModels';
import { TrafficView } from '../src/renderer/TrafficView';
import { Materials } from '../src/renderer/Materials';
import { world } from './support/world';

const ALL: [VehicleKind, number][] = VEHICLE_KINDS.flatMap((k) => Array.from({ length: MECH_VARIANTS[k] }, (_, v) => [k, v] as [VehicleKind, number]));
const TWO_PI = Math.PI * 2;
const wrap = (a: number) => a - TWO_PI * Math.floor(a / TWO_PI);
const angDiff = (a: number, b: number) => Math.abs(wrap(a - b + Math.PI) - Math.PI);

describe('6B · wheel layout from the mechanics', () => {
  it('every kind gets its wheels on its axles, twin rear tyres as separate wheels', () => {
    const expected: Record<VehicleKind, number> = { car: 4, taxi: 4, police: 4, ambulance: 4, bus: 6, truck: 10, fire: 10 };
    for (const [kind, variant] of ALL) {
      const m = mechanicsFor(kind, variant);
      const ws = wheelLayout(m);
      const tag = `${kind}/${variant}`;
      expect(ws.length, tag).toBe(expected[kind]);
      for (const w of ws) {
        const a = m.axles[w.axle];
        if (!a) throw new Error('axle');
        expect(w.x, tag).toBe(a.x);
        expect(w.y, `${tag} wheel centre at its radius: tyre on the road`).toBe(m.wheelRadius);
        expect(w.radius).toBe(m.wheelRadius);
        expect(w.width).toBe(m.tyreWidth);
        expect(w.steered, tag).toBe(w.axle === 0);
        expect(Math.sign(w.z), tag).toBe(w.side);
        if (w.twin === 0) expect(Math.abs(w.z)).toBeCloseTo(a.track / 2, 12);
        // the outer tyre face stays within the body width (twins: at most a few cm proud, as the old box wheels were)
        expect(Math.abs(w.z) + w.width / 2, `${tag} outer tyre face`).toBeLessThanOrEqual(m.width / 2 + 0.07);
        // the inner face stays clear of the body between the wheel wells
        expect(Math.abs(w.z) - w.width / 2, `${tag} inner tyre face`).toBeGreaterThan(wellInner(m, w.axle));
        // the wheel fits inside the body length
        expect(Math.abs(w.x) + w.radius).toBeLessThanOrEqual(m.length / 2);
      }
      // twins: a pair per side on each dual axle, one tyre width plus the gap apart, centred on the track
      m.axles.forEach((a, i) => {
        if (!a.dual) return;
        for (const side of [-1, 1]) {
          const pair = ws.filter((w) => w.axle === i && w.side === side);
          expect(pair.map((w) => w.twin).sort()).toEqual([1, 2]);
          const [inner, outer] = [pair.find((w) => w.twin === 1)!, pair.find((w) => w.twin === 2)!];
          expect(Math.abs(outer.z) - Math.abs(inner.z)).toBeCloseTo(m.tyreWidth + DUAL_GAP, 12);
          expect((Math.abs(outer.z) + Math.abs(inner.z)) / 2).toBeCloseTo(a.track / 2, 12);
        }
      });
    }
    // which vehicles have twin rear tyres
    expect(ALL.filter(([k, v]) => mechanicsFor(k, v).axles.some((a) => a.dual)).map(([k]) => k)).toEqual(['bus', 'truck', 'fire']);
  });

  it('the bodies have wheel wells: no body vertex inside any tyre, the old box wheels are gone', () => {
    for (const [kind, variant] of ALL) {
      const m = mechanicsFor(kind, variant);
      const g = vehicleGeometry(kind, variant);
      const p = g.getAttribute('position');
      let inside = 0;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i);
        const y = p.getY(i);
        const z = p.getZ(i);
        for (const w of wheelLayout(m)) {
          const dz = Math.abs(z - w.z);
          const dr = Math.hypot(x - w.x, y - w.y);
          if (dz < w.width / 2 - 1e-6 && dr < w.radius - 1e-6) inside++;
        }
      }
      expect(inside, `${kind}/${variant}: body vertices inside a tyre`).toBe(0);
      g.dispose();
    }
  });
});

describe('6B · wheel geometry', () => {
  const looks: [WheelStyle, number][] = [...new Set(ALL.map(([k, v]) => `${mechanicsFor(k, v).wheelStyle}:${mechanicsFor(k, v).rimRatio}`))].map((s) => {
    const [st, q] = s.split(':');
    return [st as WheelStyle, Number(q)];
  });

  it('is circular: tread at exactly the radius, rim, hub, inside the tyre width', () => {
    for (const [style, q] of looks) {
      for (const N of Object.values(WHEEL_SEGMENTS)) {
        const g = wheelGeometry(style, q, N);
        const p = g.getAttribute('position');
        let tread = 0;
        let maxR = 0;
        let flange = 0;
        for (let i = 0; i < p.count; i++) {
          const r = Math.hypot(p.getX(i), p.getY(i));
          const z = p.getZ(i);
          maxR = Math.max(maxR, r);
          expect(Math.abs(z)).toBeLessThanOrEqual(0.5 + 1e-6);
          if (Math.abs(z) <= 0.38 + 1e-6 && r > 0.99) {
            tread++;
            // r ± 1 mm for the largest wheel (0.5 m): 0.002 in unit radius
            expect(Math.abs(r - 1)).toBeLessThan(1e-6);
          }
          if (Math.abs(z - 0.47) < 1e-6) {
            flange++;
            expect(r).toBeCloseTo(q + 0.01, 6); // the rim's outer edge sits at the rim ratio
          }
        }
        expect(maxR).toBeCloseTo(1, 6); // positions are Float32
        expect(tread).toBeGreaterThanOrEqual(2 * (N + 1));
        expect(flange).toBeGreaterThanOrEqual(N + 1);
        // triangle budget: High (16 segments) under 500 triangles
        const tris = (g.getIndex()?.count ?? 0) / 3;
        expect(tris, `${style} N=${N}`).toBeLessThanOrEqual(31 * N);
        g.dispose();
      }
    }
  });

  it('every triangle faces the way its normals point, and spokes divide the segments evenly', () => {
    for (const [style, q] of looks) {
      for (const N of Object.values(WHEEL_SEGMENTS)) {
        expect(N % wheelPattern(N)).toBe(0);
        const g = wheelGeometry(style, q, N);
        const p = g.getAttribute('position');
        const n = g.getAttribute('normal');
        const idx = g.getIndex()!;
        const A = new THREE.Vector3();
        const B = new THREE.Vector3();
        const C = new THREE.Vector3();
        const nn = new THREE.Vector3();
        let bad = 0;
        for (let t = 0; t < idx.count; t += 3) {
          const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
          A.fromBufferAttribute(p, a);
          B.fromBufferAttribute(p, b);
          C.fromBufferAttribute(p, c);
          const f = B.clone().sub(A).cross(C.clone().sub(A));
          if (f.lengthSq() < 1e-14) continue;
          nn.set(n.getX(a) + n.getX(b) + n.getX(c), n.getY(a) + n.getY(b) + n.getY(c), n.getZ(a) + n.getZ(b) + n.getZ(c));
          if (f.dot(nn) <= 0) bad++;
        }
        expect(bad, `${style} N=${N}`).toBe(0);
        g.dispose();
      }
    }
  });
});

/** Wheel frame from a matrix: centre, axle (geometry +z, unit), "up" spoke (geometry +y, unit). */
function frame(m: Float32Array, o: number) {
  const r = Math.hypot(m[o + 4]!, m[o + 5]!, m[o + 6]!);
  const w = Math.hypot(m[o + 8]!, m[o + 9]!, m[o + 10]!);
  return {
    x: m[o + 12]!,
    y: m[o + 13]!,
    z: m[o + 14]!,
    r,
    w,
    axle: [m[o + 8]! / w, m[o + 9]! / w, m[o + 10]! / w],
    up: [m[o + 4]! / r, m[o + 5]! / r, m[o + 6]! / r],
    det: new THREE.Matrix4().fromArray(m, o).determinant(),
  };
}

describe('6B · wheel articulation (matrix)', () => {
  const M = new Float32Array(16);

  it('steers towards +z (right) for positive angles, about a vertical axis, without mirroring', () => {
    for (const flip of [-1, 1]) {
      for (const steer of [-0.6, -0.2, 0, 0.3, 0.7]) {
        wheelMatrix(M, 0, 0, 0, 1, 0, 1.35, 0.33, flip * 0.79, 0.33, 0.22, steer, 0.4, flip);
        const f = frame(M, 0);
        // the outer face (geometry +z) points away from the vehicle on both sides
        const outer = [f.axle[0]!, f.axle[2]!];
        expect(Math.sign(outer[1]!)).toBe(flip);
        // rolling direction = axle × up (world y): turned by `steer` towards +z
        // axle (−sin δ, 0, cos δ) on the right ⇒ forward (cos δ, 0, sin δ)
        const roll = Math.atan2(-flip * outer[0]!, flip * outer[1]!);
        expect(roll).toBeCloseTo(steer, 5);
        expect(f.axle[1]).toBeCloseTo(0, 6); // axle stays horizontal: no camber, wheel on the ground
        expect(f.y - f.r).toBeCloseTo(0, 6);
        expect(f.det).toBeGreaterThan(0); // a rotation and scale, never a mirror
      }
    }
  });

  it('rolls forwards for negative spin and backwards (reverse) for positive spin, the same on both sides', () => {
    for (const flip of [-1, 1]) {
      // heading +x; the top spoke (geometry +y) after a small spin
      wheelMatrix(M, 0, 0, 0, 1, 0, 0, 0.33, flip * 0.8, 0.33, 0.22, 0, -0.1, flip);
      expect(frame(M, 0).up[0]).toBeGreaterThan(0); // forward roll: the top moves forward
      wheelMatrix(M, 0, 0, 0, 1, 0, 0, 0.33, flip * 0.8, 0.33, 0.22, 0, 0.1, flip);
      expect(frame(M, 0).up[0]).toBeLessThan(0); // reverse: the top moves back
    }
    // heading −z (turned 90° left): forward is −z
    wheelMatrix(M, 0, 5, 5, 0, -1, 0, 0.33, 0.8, 0.33, 0.22, 0, -0.1, 1);
    expect(frame(M, 0).up[2]).toBeLessThan(0);
  });
});

describe('6B · wheels in a running city', () => {
  it('front wheels carry the Ackermann angles of their side, rear wheels none; parked wheels straight', () => {
    const w = world('miniature', 6, 1, 8);
    for (let i = 0; i < 1800; i++) w.sim.step();
    const wheels = new VehicleWheels(w.tr, 16);
    const d = w.tr.dynamics!;
    let steeredChecked = 0;
    let inner = 0;
    for (let step = 0; step < 300; step++) {
      w.sim.step();
      wheels.update(1);
      const sets = (wheels as any).sets as { owner: Int32Array; local: Float32Array; count: number; mesh: THREE.InstancedMesh }[];
      for (const s of sets) {
        const arr = s.mesh.instanceMatrix.array as Float32Array;
        for (let k = 0; k < s.count; k++) {
          const v = w.tr.vehicles[s.owner[k]!] as Vehicle;
          const f = frame(arr, k * 16);
          const flip = s.local[k * 8 + 6]!;
          const sel = s.local[k * 8 + 5]!;
          // wheel heading relative to the body heading
          const fx = flip * f.axle[2]!;
          const fz = -flip * f.axle[0]!;
          // the drawn (render-pose) heading at α = 1
          const hx = d.cur[v.id * DYN_STRIDE + DYN.HX]!;
          const hz = d.cur[v.id * DYN_STRIDE + DYN.HZ]!;
          const rel = Math.atan2(hx * fz - hz * fx, hx * fx + hz * fz);
          const want = sel === 0 ? 0 : (d.cur[v.id * DYN_STRIDE + (sel === 1 ? DYN.SteerL : DYN.SteerR)] as number);
          expect(rel).toBeCloseTo(want, 4);
          if (v.state === 'parked') expect(rel).toBeCloseTo(0, 6);
          expect(f.y).toBeCloseTo(f.r, 5); // on the road
          expect(f.axle[1]).toBeCloseTo(0, 5);
          if (sel !== 0 && Math.abs(want) > 0.1) steeredChecked++;
        }
      }
      // the inner front wheel turns more than the outer
      for (const v of w.tr.vehicles) {
        const o = v.id * DYN_STRIDE;
        const L = d.cur[o + DYN.SteerL]!;
        const R = d.cur[o + DYN.SteerR]!;
        if (Math.abs(L) + Math.abs(R) > 0.2) {
          inner++;
          if (L > 0) expect(R).toBeGreaterThan(L);
          else expect(L).toBeLessThan(R);
        }
      }
    }
    expect(steeredChecked).toBeGreaterThan(50);
    expect(inner).toBeGreaterThan(50);
    wheels.dispose();
  }, 120000);

  it('rotation follows distance: interpolation is continuous across ticks and stops with the vehicle', () => {
    const w = world('harbor', 6, 1, 8);
    for (let i = 0; i < 1800; i++) w.sim.step();
    const wheels = new VehicleWheels(w.tr, 12);
    const T = w.tr as any;
    const teleported = new Set<number>();
    for (const name of ['parkAt', 'placeOnLine']) {
      const f = T[name].bind(T);
      T[name] = (v: Vehicle, x: unknown) => {
        teleported.add(v.id);
        return f(v, x);
      };
    }
    const sets = (wheels as any).sets as { owner: Int32Array; count: number; mesh: THREE.InstancedMesh }[];
    const snap = () => sets.map((s) => Float32Array.from(s.mesh.instanceMatrix.array as Float32Array));
    let checked = 0;
    let stoppedChecked = 0;
    let rolled = 0;
    const d = w.tr.dynamics!;
    for (let step = 0; step < 600; step++) {
      wheels.update(1);
      const end = snap();
      teleported.clear();
      w.sim.step();
      wheels.update(0);
      const start = snap();
      // α = 1 of the old tick and α = 0 of the new one are the same frame for everything not teleported
      sets.forEach((s, si) => {
        for (let k = 0; k < s.count; k++) {
          const id = s.owner[k]!;
          if (teleported.has(id)) continue;
          for (let e = 0; e < 16; e++) expect(Math.abs(start[si]![k * 16 + e]! - end[si]![k * 16 + e]!)).toBeLessThan(2e-4);
          checked++;
        }
      });
      // within a tick, a vehicle that did not move keeps its wheels exactly where they were
      wheels.update(0.5);
      const mid = snap();
      sets.forEach((s, si) => {
        for (let k = 0; k < s.count; k++) {
          const v = w.tr.vehicles[s.owner[k]!] as Vehicle;
          const o = v.id * DYN_STRIDE;
          if (d.cur[o + DYN.DSpinF] !== 0 || d.cur[o + DYN.DSpinR] !== 0) {
            // the rendered spin at α = 1 is the dynamics' current phase
            rolled++;
            continue;
          }
          let moved = d.cur[o] !== d.prev[o] || d.cur[o + 1] !== d.prev[o + 1];
          for (let f = DYN.X; f <= DYN.HZ; f++) if (d.cur[o + f] !== d.prev[o + f]) moved = true;
          if (moved) continue;
          for (let e = 0; e < 16; e++) expect(mid[si]![k * 16 + e]).toBe(start[si]![k * 16 + e]);
          stoppedChecked++;
        }
      });
    }
    expect(checked).toBeGreaterThan(10000);
    expect(stoppedChecked).toBeGreaterThan(1000);
    expect(rolled).toBeGreaterThan(1000);
    wheels.dispose();
  }, 120000);

  it('the rendered spin is the dynamics spin: −distance / radius', () => {
    const w = world('alpha', 6, 1, 8);
    for (let i = 0; i < 1200; i++) w.sim.step();
    const wheels = new VehicleWheels(w.tr, 16);
    const d = w.tr.dynamics!;
    const v = w.tr.vehicles.find((x) => x.state === 'driving' && x.kind === 'car' && x.v > 3)!;
    const m = d.mech[v.id]!;
    let dist = 0;
    let rendered = 0;
    const sets = (wheels as any).sets as { owner: Int32Array; local: Float32Array; count: number; mesh: THREE.InstancedMesh }[];
    const find = () => {
      for (const s of sets) for (let k = 0; k < s.count; k++) if (s.owner[k] === v.id && s.local[k * 8 + 7] === 1 && s.local[k * 8 + 6] === 1) return { s, k };
      throw new Error('no rear right wheel');
    };
    const { s, k } = find();
    const spinOf = () => {
      // rear wheel, not steered: up spoke = (−sin φ forward, cos φ up) in the body frame
      const f = frame(s.mesh.instanceMatrix.array as Float32Array, k * 16);
      const fwd = f.up[0]! * v.hx + f.up[2]! * v.hz;
      return Math.atan2(-fwd, f.up[1]!);
    };
    wheels.update(1);
    let last = spinOf();
    for (let i = 0; i < 90 && v.state === 'driving'; i++) {
      const s0 = v.s;
      const e0 = v.edge;
      w.sim.step();
      if (v.edge !== e0 || v.state !== 'driving') break;
      dist += v.s - s0;
      wheels.update(1);
      const now = spinOf();
      let dd = now - last;
      dd -= TWO_PI * Math.round(dd / TWO_PI);
      rendered += dd;
      last = now;
    }
    expect(dist).toBeGreaterThan(2);
    expect(rendered).toBeCloseTo(-dist / m.wheelRadius, 2);
    expect(angDiff(last, d.cur[v.id * DYN_STRIDE + DYN.SpinR]!)).toBeLessThan(1e-4);
    wheels.dispose();
  }, 60000);
});

describe('6B · one geometry per wheel style', () => {
  it('each wheel scales its style\'s rim to its own rim ratio; the tyre is never scaled', () => {
    const w = world('alpha', 8, 1, 8);
    const wheels = new VehicleWheels(w.tr, 16);
    const sets = (wheels as any).sets as { style: WheelStyle; owner: Int32Array; rim: THREE.InstancedBufferAttribute; count: number; mesh: THREE.InstancedMesh }[];
    expect(new Set(sets.map((s) => s.style)).size).toBe(sets.length);
    for (const s of sets) {
      for (let k = 0; k < s.count; k++) {
        const v = w.tr.vehicles[s.owner[k]!] as Vehicle;
        const m = mechanicsFor(v.kind, v.variant);
        expect(m.wheelStyle).toBe(s.style);
        expect(s.rim.getX(k) * STYLE_RIM[s.style]).toBeCloseTo(m.rimRatio, 6);
      }
      // the rim flag covers the bead inwards only: no tread or sidewall vertex is scaled
      const g = s.mesh.geometry;
      const p = g.getAttribute('position');
      const f = g.getAttribute('aRim');
      for (let i = 0; i < p.count; i++) {
        const r = Math.hypot(p.getX(i), p.getY(i));
        if (f.getX(i) === 1) expect(r).toBeLessThanOrEqual(STYLE_RIM[s.style] + 0.045 + 1e-6);
        else if (p.getZ(i) > 0) expect(r).toBeGreaterThan(0.9);
      }
    }
    wheels.dispose();
  });
});

describe('6B · resources', () => {
  it('wheel meshes, geometries and material are disposed with the traffic view, also after a detail change', () => {
    const w = world('harbor', 4, 0.3, 12);
    const mats = new Materials();
    for (let round = 0; round < 3; round++) {
      const view = new TrafficView(w.tr, mats, 'high');
      const wheels = view.wheels;
      // one mesh (one draw call) per wheel style
      expect(wheels.meshes.length).toBeLessThanOrEqual(3);
      expect(wheels.meshes.length).toBeGreaterThanOrEqual(2);
      expect(wheels.wheelCount).toBe(w.tr.vehicles.reduce((n, v) => n + wheelLayout(mechanicsFor(v.kind, v.variant)).length, 0));
      let disposed = 0;
      const geos = new Set<THREE.BufferGeometry>();
      for (const m of wheels.meshes) {
        geos.add(m.geometry);
        m.geometry.addEventListener('dispose', () => disposed++);
      }
      // a quality change swaps every wheel geometry and frees the old ones
      view.setQuality('low');
      expect(disposed).toBe(geos.size);
      for (const m of wheels.meshes) expect(geos.has(m.geometry)).toBe(false);
      let meshes = 0;
      let geo = 0;
      let mat = 0;
      for (const m of wheels.meshes) {
        m.addEventListener('dispose', () => meshes++);
        m.geometry.addEventListener('dispose', () => geo++);
      }
      wheels.material.addEventListener('dispose', () => mat++);
      view.dispose();
      expect(meshes).toBe(wheels.meshes.length);
      expect(geo).toBe(wheels.meshes.length);
      expect(mat).toBe(1);
      expect(wheels.group.parent).toBe(null);
    }
  });

  it('wheels cast shadows only on Ultra and only with shadows on', () => {
    const w = world('harbor', 4, 0.3, 12);
    const view = new TrafficView(w.tr, new Materials(), 'high');
    expect(view.wheels.castsShadows).toBe(false);
    view.setQuality('ultra');
    expect(view.wheels.castsShadows).toBe(true);
    view.setShadowCasting(false);
    expect(view.wheels.castsShadows).toBe(false);
    view.setShadowCasting(true);
    expect(view.wheels.meshes.every((m) => m.castShadow)).toBe(true);
    view.dispose();
  });
});
