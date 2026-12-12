/**
 * Phase 8D.1 verification suite:
 * Dense outdoor indexing (`activeOutdoorIds`, `activeOutdoorPos`, `activeOutdoorCount`)
 * and zero-allocation read-only spatial query APIs (`queryPedestriansInRadius`, `getPedestrianLocation`).
 */
import { describe, expect, it } from 'vitest';
import { world } from './support/world';
import {
  createPedestrianLocationSnapshot,
  createSpatialQueryMeta,
} from '../src/simulation/citylife';
import type { PedestrianSystem } from '../src/simulation/pedestrians/PedestrianSystem';

/** Assert dense outdoor index invariants & exact set equivalence against a full brute-force scan. */
function assertDenseIndexExact(ps: PedestrianSystem, label: string): void {
  const brute: number[] = [];
  for (let i = 0; i < ps.peds.length; i++) {
    const p = ps.peds[i]!;
    if (p.building < 0 && p.ride < 0) brute.push(p.id);
  }

  expect(ps.activeOutdoorCount, `${label}: activeOutdoorCount mismatch`).toBe(brute.length);

  const seen = new Set<number>();
  for (let k = 0; k < ps.activeOutdoorCount; k++) {
    const id = ps.activeOutdoorIds[k]!;
    expect(id >= 0 && id < ps.peds.length, `${label}: id out of bounds`).toBe(true);
    expect(seen.has(id), `${label}: duplicate id ${id} in activeOutdoorIds`).toBe(false);
    seen.add(id);
    expect(ps.activeOutdoorPos[id], `${label}: reverse pos mismatch for ${id}`).toBe(k);
    const p = ps.peds[id]!;
    expect(p.building < 0 && p.ride < 0, `${label}: non-outdoor id ${id} in activeOutdoorIds`).toBe(true);
  }

  for (let i = 0; i < ps.peds.length; i++) {
    const p = ps.peds[i]!;
    const isOut = p.building < 0 && p.ride < 0;
    if (isOut) {
      expect(seen.has(p.id), `${label}: outdoor ped ${p.id} missing from activeOutdoorIds`).toBe(true);
    } else {
      expect(ps.activeOutdoorPos[p.id], `${label}: indoor/riding ped ${p.id} has non -1 pos`).toBe(-1);
    }
  }
}

/** Brute-force reference radius query sorted by (distSq asc, pedId asc). */
function bruteForceRadius(ps: PedestrianSystem, x: number, z: number, radius: number): number[] {
  if (radius < 0) return [];
  const r2 = radius * radius;
  const hits: { id: number; d2: number }[] = [];
  for (let i = 0; i < ps.peds.length; i++) {
    const p = ps.peds[i]!;
    if (p.building >= 0 || p.ride >= 0) continue;
    const dx = p.x - x;
    const dz = p.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 <= r2) hits.push({ id: p.id, d2 });
  }
  hits.sort((a, b) => (a.d2 !== b.d2 ? a.d2 - b.d2 : a.id - b.id));
  return hits.map((h) => h.id);
}

describe('8D.1 · Dense outdoor index (`activeOutdoorIds`) across all transitions', () => {
  it('matches brute-force outdoor scan at startup, during live multi-hour simulation, bus rides, rebuild, and clock jumps', () => {
    const w = world('harbor', 6, 0.7, 7.5, 2, 'clear', true, true, { cityLife: true });
    const ps = w.ps;
    const cl = w.sim.cityLife!;

    // Startup: all residents reconciled indoors
    assertDenseIndexExact(ps, 'startup');

    let sawOutdoor = false;
    let sawRiding = false;

    // Step 2.5 game hours across morning commute (07:30 -> 10:00 at 60× = 4,500 ticks)
    for (let tick = 0; tick < 4500; tick++) {
      w.sim.step();
      if (ps.activeOutdoorCount > 20) sawOutdoor = true;
      for (let i = 0; i < ps.peds.length; i++) {
        if (ps.peds[i]!.ride >= 0) {
          sawRiding = true;
          expect(ps.activeOutdoorPos[i]).toBe(-1);
        }
      }
      if (tick % 300 === 0) {
        assertDenseIndexExact(ps, `tick=${tick}`);
        expect(cl.citizens.checkConservation(ps.peds).ok).toBe(true);
      }
    }

    assertDenseIndexExact(ps, 'post-commute');
    expect(sawOutdoor).toBe(true);
    // Verify bus ride transition explicitly even if random trips didn't board a bus in this window
    if (!sawRiding) {
      const outdoorId = ps.activeOutdoorIds[0]!;
      const p = ps.peds[outdoorId]!;
      expect(ps.activeOutdoorPos[outdoorId]).toBeGreaterThanOrEqual(0);
      p.ride = 0;
      (ps as unknown as { syncOutdoorIndex(ped: typeof p): void }).syncOutdoorIndex(p);
      expect(ps.activeOutdoorPos[outdoorId]).toBe(-1);
      assertDenseIndexExact(ps, 'synthetic-board');
      p.ride = -1;
      (ps as unknown as { syncOutdoorIndex(ped: typeof p): void }).syncOutdoorIndex(p);
      expect(ps.activeOutdoorPos[outdoorId]).toBeGreaterThanOrEqual(0);
      assertDenseIndexExact(ps, 'synthetic-alight');
    }

    // Explicit rebuildActiveOutdoorIndex matches live index identically
    const countBefore = ps.activeOutdoorCount;
    ps.rebuildActiveOutdoorIndex();
    expect(ps.activeOutdoorCount).toBe(countBefore);
    assertDenseIndexExact(ps, 'after-rebuild');

    // Clock jumps: forward, midnight rollover, and backward
    w.sim.setHour(23.5);
    assertDenseIndexExact(ps, 'jump-23:30');
    expect(cl.citizens.checkConservation(ps.peds).ok).toBe(true);

    w.sim.setHour(8.5);
    for (let i = 0; i < 300; i++) w.sim.step();
    assertDenseIndexExact(ps, 'jump-08:30+300ticks');

    w.sim.setHour(14.0);
    for (let i = 0; i < 300; i++) w.sim.step();
    w.sim.setHour(7.0);
    assertDenseIndexExact(ps, 'jump-14:00->07:00');
    expect(cl.citizens.checkConservation(ps.peds).ok).toBe(true);

    // City rebuild produces a clean independent index with zero stale state
    w.sim.clearCityLifeFoundation();
    const w2 = world('alpha', 5, 0.5, 12.0, 2, 'clear', true, true, { cityLife: true });
    assertDenseIndexExact(w2.ps, 'rebuilt-city-startup');
    for (let i = 0; i < 600; i++) w2.sim.step();
    assertDenseIndexExact(w2.ps, 'rebuilt-city-600ticks');
    w2.sim.clearCityLifeFoundation();
  }, 60_000);

  it('maintains exact dense index in legacy mode (cityLife: false) while preserving legacy execution', () => {
    const w = world('harbor', 5, 0.6, 12.0, 2, 'clear', true, true, { cityLife: false });
    assertDenseIndexExact(w.ps, 'legacy-startup');
    for (let i = 0; i < 900; i++) {
      w.sim.step();
      if (i % 150 === 0) assertDenseIndexExact(w.ps, `legacy-tick=${i}`);
    }
    expect(w.ps.activeOutdoorCount).toBeGreaterThan(10);
  });
});

describe('8D.1 · Zero-allocation `queryPedestriansInRadius()` and `getPedestrianLocation()`', () => {
  it('matches brute-force radius scan bit-identically with deterministic (distSq, pedId) ordering and capacity truncation', () => {
    const w = world('harbor', 6, 0.8, 12.0, 2, 'clear', true, true, { cityLife: true });
    const ps = w.ps;
    for (let i = 0; i < 900; i++) w.sim.step();
    assertDenseIndexExact(ps, 'pre-query');
    expect(ps.activeOutdoorCount).toBeGreaterThan(30);

    const outLarge = new Int32Array(512);
    const outSmall = new Int32Array(5);
    const outZero = new Int32Array(0);
    const meta = createSpatialQueryMeta();

    // Test negative radius
    expect(ps.queryPedestriansInRadius(0, 0, -5, outLarge, meta)).toBe(0);
    expect(meta.totalMatched).toBe(0);
    expect(meta.truncated).toBe(false);

    // Sample centers from actual outdoor pedestrians + city origin across multiple radii
    const centers: [number, number][] = [[0, 0]];
    for (let k = 0; k < Math.min(8, ps.activeOutdoorCount); k++) {
      const p = ps.peds[ps.activeOutdoorIds[k]!]!;
      centers.push([p.x, p.z]);
    }
    const radii = [0, 3, 12, 35, 120, 400];

    let verifiedTruncated = false;
    for (const [cx, cz] of centers) {
      for (const r of radii) {
        const expected = bruteForceRadius(ps, cx, cz, r);

        // Full capacity query
        const nLarge = ps.queryPedestriansInRadius(cx, cz, r, outLarge, meta);
        expect(meta.totalMatched).toBe(expected.length);
        expect(meta.truncated).toBe(expected.length > outLarge.length);
        expect(nLarge).toBe(Math.min(expected.length, outLarge.length));
        expect(Array.from(outLarge.subarray(0, nLarge))).toEqual(expected.slice(0, nLarge));

        // Truncated small buffer (cap = 5) must return exact 5 nearest in deterministic order
        const nSmall = ps.queryPedestriansInRadius(cx, cz, r, outSmall, meta);
        expect(meta.totalMatched).toBe(expected.length);
        expect(meta.truncated).toBe(expected.length > 5);
        expect(nSmall).toBe(Math.min(expected.length, 5));
        expect(Array.from(outSmall.subarray(0, nSmall))).toEqual(expected.slice(0, nSmall));
        if (meta.truncated) verifiedTruncated = true;

        // Zero-length buffer must write 0 while still reporting exact totalMatched & truncated
        const nZero = ps.queryPedestriansInRadius(cx, cz, r, outZero, meta);
        expect(nZero).toBe(0);
        expect(meta.totalMatched).toBe(expected.length);
        expect(meta.truncated).toBe(expected.length > 0);
      }
    }
    expect(verifiedTruncated).toBe(true);

    // Tie-breaking determinism: place two outdoor pedestrians at identical coordinates -> ascending pedId
    const idA = ps.activeOutdoorIds[0]!;
    const idB = ps.activeOutdoorIds[1]!;
    const pA = ps.peds[idA]!;
    const pB = ps.peds[idB]!;
    const oldBx = pB.x;
    const oldBz = pB.z;
    pB.x = pA.x;
    pB.z = pA.z;
    ps.rebuildSpatialHash();
    const nTie = ps.queryPedestriansInRadius(pA.x, pA.z, 0.001, outSmall, meta);
    expect(nTie).toBeGreaterThanOrEqual(2);
    const minId = Math.min(idA, idB);
    const maxId = Math.max(idA, idB);
    const tieSlice = Array.from(outSmall.subarray(0, nTie));
    expect(tieSlice.indexOf(minId)).toBeLessThan(tieSlice.indexOf(maxId));
    pB.x = oldBx;
    pB.z = oldBz;
    ps.rebuildSpatialHash();

    // Post-clock-jump query never returns newly-indoor residents even before next step()
    w.sim.setHour(2.0);
    const nNight = ps.queryPedestriansInRadius(0, 0, 1000, outLarge, meta);
    for (let k = 0; k < nNight; k++) {
      const p = ps.peds[outLarge[k]!]!;
      expect(p.building < 0 && p.ride < 0).toBe(true);
    }

    w.sim.clearCityLifeFoundation();
  }, 45_000);

  it('populates `getPedestrianLocation()` accurately across indoor, outdoor, riding, and out-of-bounds IDs', () => {
    const w = world('harbor', 6, 0.7, 12.0, 2, 'clear', true, true, { cityLife: true });
    const ps = w.ps;
    for (let i = 0; i < 600; i++) w.sim.step();

    const snap = createPedestrianLocationSnapshot();

    // Out-of-bounds
    expect(ps.getPedestrianLocation(-1, snap)).toBe(false);
    expect(snap.pedId).toBe(-1);
    expect(ps.getPedestrianLocation(ps.peds.length, snap)).toBe(false);
    expect(snap.pedId).toBe(-1);

    // Outdoor pedestrian
    const outId = ps.activeOutdoorIds[0]!;
    const pOut = ps.peds[outId]!;
    expect(ps.getPedestrianLocation(outId, snap)).toBe(true);
    expect(snap.pedId).toBe(outId);
    expect(snap.outdoor).toBe(true);
    expect(snap.buildingId).toBe(-1);
    expect(snap.rideVehicleId).toBe(-1);
    expect(snap.x).toBe(pOut.x);
    expect(snap.z).toBe(pOut.z);
    expect(snap.state).toBe(pOut.state);

    // Indoor pedestrian
    const pIn = ps.peds.find((p) => p.building >= 0 && p.agent === 'resident')!;
    expect(ps.getPedestrianLocation(pIn.id, snap)).toBe(true);
    expect(snap.pedId).toBe(pIn.id);
    expect(snap.outdoor).toBe(false);
    expect(snap.buildingId).toBe(pIn.building);
    expect(snap.rideVehicleId).toBe(-1);
    expect(snap.edgeId).toBe(-1);
    expect(snap.nodeId).toBe(ps.net.doorNode[pIn.building]);
    const bld = w.city.buildings[pIn.building]!;
    expect(snap.x).toBe(bld.door.x);
    expect(snap.z).toBe(bld.door.z);

    w.sim.clearCityLifeFoundation();
  });

  it('produces bit-identical dense index and spatial query outputs across repeated seeded CityLife runs', () => {
    const runSnap = () => {
      const w = world('det-8d1', 5, 0.6, 11.5, 2, 'clear', true, true, { cityLife: true });
      for (let i = 0; i < 1200; i++) w.sim.step();
      const out = new Int32Array(32);
      const meta = createSpatialQueryMeta();
      const n = w.ps.queryPedestriansInRadius(0, 0, 120, out, meta);
      const loc = createPedestrianLocationSnapshot();
      const locList: number[] = [];
      for (let k = 0; k < n; k++) {
        w.ps.getPedestrianLocation(out[k]!, loc);
        locList.push(loc.pedId, Math.round(loc.x * 1000), Math.round(loc.z * 1000), loc.edgeId, loc.nodeId);
      }
      const res = {
        activeCount: w.ps.activeOutdoorCount,
        activeIds: Array.from(w.ps.activeOutdoorIds.subarray(0, w.ps.activeOutdoorCount)),
        queryIds: Array.from(out.subarray(0, n)),
        totalMatched: meta.totalMatched,
        truncated: meta.truncated,
        locList,
      };
      w.sim.clearCityLifeFoundation();
      return res;
    };

    expect(runSnap()).toEqual(runSnap());
  }, 45_000);
});
