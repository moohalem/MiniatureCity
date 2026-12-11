/**
 * Phase 6A integration tests: the derived dynamics layer leaves traffic exactly as in v0.5.2,
 * produces plausible steering, spin and body motion in whole cities, resets cleanly at every
 * teleport, and keeps the simulation free of three.js.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Vehicle } from '../src/simulation/traffic/Vehicle';
import { DYN, DYN_STRIDE, VehicleDynamics, maxBicycleSteer } from '../src/simulation/traffic/VehicleDynamics';
import { goldenRun, Hasher, hashTraffic } from './support/trafficHash';
import { world } from './support/world';

const DEG = Math.PI / 180;
const cot = (a: number) => 1 / Math.tan(a);

// Legacy v0.5.2 (before Phase 6A) golden compatibility contract, measured with tests/support/trafficHash.ts
// on the v0.5.2 tree: 3 game hours from 06:00 on a Thursday, traffic hashed every 5 game minutes, people at the end.
// P1 policy: these hashes are frozen under `cityLife: false` and must never be silently regenerated.
// Future Phase 8B+ City Life deterministic hashes belong in a separate `cityLife: true` suite.
const LEGACY_V052_GOLDEN = [
  { seed: 'miniature', n: 8, pop: 1, traffic: '379bf468', people: 'd9d75f3d' },
  { seed: 'harbor', n: 6, pop: 1, traffic: 'b2a26e92', people: '5d0e4c05' },
  { seed: 'alpha', n: 10, pop: 2, traffic: 'dad9fe5e', people: '0812fe1a' },
] as const;

function dyn(w: ReturnType<typeof world>): VehicleDynamics {
  const d = w.tr.dynamics;
  if (!d) throw new Error('dynamics disabled');
  return d;
}

function sliceEq(a: Float32Array, b: Float32Array, id: number): boolean {
  for (let k = 0; k < DYN_STRIDE; k++) if (!Object.is(a[id * DYN_STRIDE + k], b[id * DYN_STRIDE + k])) return false;
  return true;
}

describe('6A · legacy v0.5.2 golden contract (cityLife: false)', () => {
  for (const g of LEGACY_V052_GOLDEN) {
    it(`${g.seed} ${g.n}×${g.n} at ${g.pop * 100} % [legacy cityLife:false]: 3 h of traffic and people hash as in v0.5.2`, () => {
      const r = goldenRun(() => world(g.seed, g.n, g.pop, 6, 4, 'auto', true, true, { cityLife: false }), 3);
      expect(r.traffic).toBe(g.traffic);
      expect(r.people).toBe(g.people);
      expect(r.rescues).toBe(0);
    }, 120000);
  }

  it('the same city with the dynamics switched off moves identically', () => {
    const run = (on: boolean) => {
      const w = world('alpha', 8, 1, 7.5, 4, 'auto', true, on, { cityLife: false });
      expect(!!w.tr.dynamics).toBe(on);
      const h = new Hasher();
      for (let i = 1; i <= 1800; i++) {
        w.sim.step();
        if (i % 30 === 0) hashTraffic(w, h);
      }
      return h.hex();
    };
    expect(run(true)).toBe(run(false));
  }, 120000);

  it('is deterministic: the same seed gives the same dynamics state', () => {
    const run = () => {
      const w = world('harbor', 6, 1, 8, 4, 'auto', true, true, { cityLife: false });
      for (let i = 0; i < 900; i++) w.sim.step();
      const h = new Hasher();
      for (const x of dyn(w).cur) h.num(x);
      for (const x of dyn(w).prev) h.num(x);
      return h.hex();
    };
    expect(run()).toBe(run());
  }, 120000);
});

describe('6A · dynamics in whole cities', () => {
  for (const [seed, n] of [['miniature', 8], ['alpha', 8]] as const) {
    it(`${seed}: plausible steering, spin and body motion over 3 h`, () => {
      const w = world(seed, n, 1);
      const d = dyn(w);
      const vs = w.tr.vehicles;
      const N = vs.length;
      const parkedFor = new Float64Array(N);
      let turning = 0;
      let innerLess = 0;
      let identityBad = 0;
      let overLimit = 0;
      let parkedSteer = 0;
      let idleSpin = 0;
      let rollOver = 0;
      let pitchOver = 0;
      let nonFinite = 0;
      let steerSamples = 0;
      let maxInner = 0;
      for (let i = 0; i < 3 * 1800; i++) {
        w.sim.step();
        const cur = d.cur;
        const prev = d.prev;
        for (let id = 0; id < N; id++) {
          const v = vs[id] as Vehicle;
          const m = d.mech[id];
          if (!m) throw new Error('no mechanics');
          const o = id * DYN_STRIDE;
          for (let k = 0; k < DYN_STRIDE; k++) if (!Number.isFinite(cur[o + k] as number)) nonFinite++;
          const L = cur[o + DYN.SteerL] as number;
          const R = cur[o + DYN.SteerR] as number;
          const delta = d.bicycleSteer(id);
          if (Math.abs(delta) > maxBicycleSteer(m) + 1e-9) overLimit++;
          maxInner = Math.max(maxInner, Math.abs(L) / m.maxSteer, Math.abs(R) / m.maxSteer);
          if (Math.abs(delta) > 2 * DEG) {
            turning++;
            const inner = delta > 0 ? R : -L;
            const outer = delta > 0 ? L : -R;
            if (!(inner > outer && outer > 0)) innerLess++;
            if (Math.abs(cot(outer) - cot(inner) - m.frontTrack / m.wheelbase) > 2e-3) identityBad++;
          }
          if (Math.abs(R) > 0) steerSamples++;
          // parked for a second or more: wheels straight
          parkedFor[id] = v.state === 'parked' ? (parkedFor[id] as number) + 1 / 30 : 0;
          if ((parkedFor[id] as number) >= 1 && (L !== 0 || R !== 0)) parkedSteer++;
          // wheels turn only while the vehicle moves along its path
          if (v.state !== 'driving' && (cur[o + DYN.DSpinF] !== 0 || cur[o + DYN.SpinF] !== prev[o + DYN.SpinF])) idleSpin++;
          if (Math.abs(cur[o + DYN.Roll] as number) > m.rollMax * 1.25) rollOver++;
          if (Math.abs(cur[o + DYN.Pitch] as number) > m.pitchMax * 1.25) pitchOver++;
        }
      }
      expect(nonFinite, 'NaN or Infinity in the dynamics state').toBe(0);
      expect(steerSamples, 'some steering happened').toBeGreaterThan(1000);
      expect(turning, 'turning samples').toBeGreaterThan(1000);
      expect(overLimit, 'bicycle angle beyond the inner-wheel limit').toBe(0);
      expect(maxInner, 'largest wheel angle / limit').toBeLessThanOrEqual(1 + 1e-5);
      expect(innerLess, 'samples with the inner wheel not steering more than the outer').toBe(0);
      expect(identityBad, 'samples breaking the Ackermann identity').toBe(0);
      expect(parkedSteer, 'parked vehicles with steered wheels').toBe(0);
      expect(idleSpin, 'wheels spinning on a vehicle that is not driving').toBe(0);
      expect(rollOver, 'roll beyond its limit').toBe(0);
      expect(pitchOver, 'pitch beyond its limit').toBe(0);
    }, 180000);
  }
});

describe('6A · teleports reset interpolation', () => {
  it('buses placed on their lines and every vehicle parked at start have prev = cur and straight wheels', () => {
    const w = world('miniature', 8, 1);
    const d = dyn(w);
    for (const v of w.tr.vehicles) {
      expect(sliceEq(d.cur, d.prev, v.id), `vehicle ${v.id} ${v.kind}`).toBe(true);
      expect(d.cur[v.id * DYN_STRIDE + DYN.SteerL]).toBe(0);
      expect(d.cur[v.id * DYN_STRIDE + DYN.SteerR]).toBe(0);
    }
    expect(w.tr.vehicles.some((v) => v.kind === 'bus' && v.state === 'driving')).toBe(true);
  });

  it('parking, rescues and bus re-placement snap the dynamics on the tick they happen', () => {
    const w = world('alpha', 8, 1, 7.5);
    const d = dyn(w);
    const T = w.tr as any;
    const snapped: number[] = [];
    const park = T.parkAt.bind(T);
    T.parkAt = (v: Vehicle, ids: number[]) => {
      snapped.push(v.id);
      return park(v, ids);
    };
    const place = T.placeOnLine.bind(T);
    T.placeOnLine = (v: Vehicle, off: number) => {
      snapped.push(v.id);
      return place(v, off);
    };
    let checked = 0;
    let forcedBus = false;
    let forcedCar = false;
    for (let i = 0; i < 1800; i++) {
      // half way, force the watchdog on a moving bus and a moving car
      if (i === 900) {
        const bus = w.tr.vehicles.find((v) => v.kind === 'bus' && v.state === 'driving' && v.v > 2);
        const car = w.tr.vehicles.find((v) => v.kind === 'car' && v.state === 'driving' && v.v > 2 && Math.abs(d.bicycleSteer(v.id)) > 0.02);
        if (bus) {
          snapped.length = 0;
          T.rescue(bus);
          forcedBus = snapped.includes(bus.id);
          for (const id of snapped) expect(sliceEq(d.cur, d.prev, id), `bus ${id} right after rescue`).toBe(true);
        }
        if (car) {
          snapped.length = 0;
          T.rescue(car);
          forcedCar = snapped.includes(car.id);
          for (const id of snapped) {
            expect(sliceEq(d.cur, d.prev, id), `car ${id} right after rescue`).toBe(true);
            expect(d.bicycleSteer(id)).toBe(0);
          }
        }
      }
      snapped.length = 0;
      w.sim.step();
      for (const id of snapped) {
        expect(sliceEq(d.cur, d.prev, id), `vehicle ${id} teleported on tick ${i}`).toBe(true);
        expect(d.cur[id * DYN_STRIDE + DYN.Roll]).toBe(0);
        expect(d.cur[id * DYN_STRIDE + DYN.DSpinF]).toBe(0);
        checked++;
      }
    }
    expect(checked, 'teleports seen').toBeGreaterThan(5);
    expect(forcedBus, 'a bus rescue re-placed it on its line').toBe(true);
    expect(forcedCar, 'a car rescue parked it').toBe(true);
  }, 120000);

  it('warmUp leaves prev = cur and no pending spin for every vehicle', () => {
    const w = world('harbor', 6, 1, 8);
    w.tr.warmUp(60, 8, false);
    const d = dyn(w);
    for (const v of w.tr.vehicles) {
      expect(sliceEq(d.cur, d.prev, v.id)).toBe(true);
      expect(d.cur[v.id * DYN_STRIDE + DYN.DSpinF]).toBe(0);
    }
  }, 60000);
});

describe('6A · separation', () => {
  it('nothing under src/simulation or src/world imports three', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|js|mjs)$/.test(f)) {
          const src = readFileSync(p, 'utf8');
          if (/from\s+['"]three(\/[^'"]*)?['"]|import\(\s*['"]three|require\(\s*['"]three/.test(src)) offenders.push(p);
        }
      }
    };
    walk(join(__dirname, '../src/simulation'));
    walk(join(__dirname, '../src/world'));
    expect(offenders).toEqual([]);
  });

  it('exposes the renderer view as flat Float32 arrays', () => {
    const w = world('harbor', 6, 1);
    const d = dyn(w);
    expect(d.count).toBe(w.tr.vehicles.length);
    expect(d.stride).toBe(DYN_STRIDE);
    expect(d.cur).toBeInstanceOf(Float32Array);
    expect(d.cur.length).toBe(d.count * DYN_STRIDE);
    expect(d.prev.length).toBe(d.count * DYN_STRIDE);
  });
});
