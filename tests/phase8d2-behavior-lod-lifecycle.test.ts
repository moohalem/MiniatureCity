/**
 * Phase 8D.2 verification suite:
 * Formal Behavior LOD 0-3, read-only bidirectional `checkLodConsistency()`,
 * complete `PedestrianLifecycleSink` with single-owner reservation rollback,
 * generic `setOutdoorHold` / `releaseOutdoorHold` / `releaseIndoorPedestrian`,
 * and zero-spurious-callback clock-jump reconciliation.
 */
import { describe, expect, it } from 'vitest';
import { world } from './support/world';
import {
  createPedestrianLocationSnapshot,
  createSpatialQueryMeta,
} from '../src/simulation/citylife';
import type {
  PedestrianLifecycleSink,
  SettledOutdoorState,
  TripAbortReason,
} from '../src/simulation/citylife';
import { isSettledOutdoorPed } from '../src/simulation/pedestrians/Pedestrian';

interface CallbackCounts {
  exited: number;
  entered: number;
  arrivedOut: number;
  departedOut: number;
  boardedBus: number;
  alightedBus: number;
  aborted: number;
  holdOn: number;
  holdOff: number;
}

function wrapLifecycleSpy(target: PedestrianLifecycleSink): {
  spy: PedestrianLifecycleSink;
  counts: CallbackCounts;
  violations: string[];
  resetCounts: () => void;
  resyncAfterClockJump: () => void;
} {
  const counts: CallbackCounts = {
    exited: 0,
    entered: 0,
    arrivedOut: 0,
    departedOut: 0,
    boardedBus: 0,
    alightedBus: 0,
    aborted: 0,
    holdOn: 0,
    holdOff: 0,
  };
  const violations: string[] = [];
  // Track per-ped observed state for strict state-machine transition checks
  const pedWhere = new Map<number, 'indoor' | 'out_active' | 'out_settled' | 'in_vehicle'>();
  const pedBuilding = new Map<number, number>();
  const pedHeld = new Map<number, boolean>();

  const spy: PedestrianLifecycleSink = {
    onCitizenExitedBuilding(pedId: number, prevBuildingId: number) {
      counts.exited++;
      const cur = pedWhere.get(pedId);
      if (cur !== undefined && cur !== 'indoor') {
        violations.push(`exitedBuilding(${pedId}) while in state=${cur}`);
      }
      pedWhere.set(pedId, 'out_active');
      pedBuilding.set(pedId, -1);
      pedHeld.set(pedId, false);
      target.onCitizenExitedBuilding(pedId, prevBuildingId);
    },
    onCitizenEnteredBuilding(pedId: number, buildingId: number) {
      counts.entered++;
      const cur = pedWhere.get(pedId);
      const curB = pedBuilding.get(pedId);
      if (cur === 'indoor' && curB === buildingId) {
        violations.push(`duplicate enteredBuilding(${pedId}, ${buildingId})`);
      }
      pedWhere.set(pedId, 'indoor');
      pedBuilding.set(pedId, buildingId);
      pedHeld.set(pedId, false);
      target.onCitizenEnteredBuilding(pedId, buildingId);
    },
    onCitizenArrivedOutdoor(pedId: number, state: SettledOutdoorState) {
      counts.arrivedOut++;
      const cur = pedWhere.get(pedId);
      if (cur === 'out_settled') {
        violations.push(`duplicate arrivedOutdoor(${pedId}, ${state})`);
      }
      pedWhere.set(pedId, 'out_settled');
      target.onCitizenArrivedOutdoor(pedId, state);
    },
    onCitizenDepartedOutdoor(pedId: number) {
      counts.departedOut++;
      const cur = pedWhere.get(pedId);
      if (cur !== undefined && cur !== 'out_settled') {
        violations.push(`departedOutdoor(${pedId}) while in state=${cur}`);
      }
      pedWhere.set(pedId, 'out_active');
      target.onCitizenDepartedOutdoor(pedId);
    },
    onCitizenBoardedBus(pedId: number, busId: number) {
      counts.boardedBus++;
      const cur = pedWhere.get(pedId);
      if (cur === 'in_vehicle') violations.push(`duplicate boardedBus(${pedId})`);
      pedWhere.set(pedId, 'in_vehicle');
      target.onCitizenBoardedBus(pedId, busId);
    },
    onCitizenAlightedBus(pedId: number) {
      counts.alightedBus++;
      const cur = pedWhere.get(pedId);
      if (cur !== undefined && cur !== 'in_vehicle') {
        violations.push(`alightedBus(${pedId}) while in state=${cur}`);
      }
      pedWhere.set(pedId, 'out_active');
      target.onCitizenAlightedBus(pedId);
    },
    onCitizenTripAborted(pedId: number, reason: TripAbortReason) {
      counts.aborted++;
      target.onCitizenTripAborted(pedId, reason);
    },
    onCitizenHoldChanged(pedId: number, held: boolean) {
      const wasHeld = pedHeld.get(pedId) ?? false;
      if (held) {
        counts.holdOn++;
        if (wasHeld) violations.push(`duplicate holdChanged(${pedId}, true)`);
        pedHeld.set(pedId, true);
        pedWhere.set(pedId, 'out_settled');
      } else {
        counts.holdOff++;
        if (!wasHeld) violations.push(`duplicate/unpaired holdChanged(${pedId}, false)`);
        pedHeld.set(pedId, false);
        pedWhere.set(pedId, 'out_active');
      }
      target.onCitizenHoldChanged(pedId, held);
    },
  };

  return {
    spy,
    counts,
    violations,
    resetCounts() {
      counts.exited = 0;
      counts.entered = 0;
      counts.arrivedOut = 0;
      counts.departedOut = 0;
      counts.boardedBus = 0;
      counts.alightedBus = 0;
      counts.aborted = 0;
      counts.holdOn = 0;
      counts.holdOff = 0;
    },
    resyncAfterClockJump() {
      pedWhere.clear();
      pedBuilding.clear();
      pedHeld.clear();
    },
  };
}

describe('8D.2 · Formal Behavior LOD 0-3 & Read-Only Bidirectional Diagnostic', () => {
  it('maintains exact LOD 0-3 consistency across multi-hour day/night transitions and detects injected mismatches without repairing them', () => {
    const w = world('harbor', 6, 0.7, 6.0, 2, 'clear', true, true, { cityLife: true });
    const ps = w.ps;
    const cl = w.sim.cityLife!;

    // Startup at 06:00: LOD 0 (sleeping) + LOD 1 (awake indoor)
    const initReport = cl.checkLodConsistency(ps.peds);
    expect(initReport.ok).toBe(true);
    expect(initReport.mismatches).toHaveLength(0);
    expect(initReport.lodCounts[0]).toBeGreaterThan(0);
    expect(initReport.lodCounts[0] + initReport.lodCounts[1] + initReport.lodCounts[2] + initReport.lodCounts[3]).toBe(
      cl.citizens.count,
    );

    let sawLod0 = initReport.lodCounts[0] > 0;
    let sawLod1 = initReport.lodCounts[1] > 0;
    let sawLod2SettledOut = false;
    let sawLod3 = false;

    // Step 8 game hours across morning commute, midday lunch, and park visits (06:00 -> 14:00 at 120× = 7,200 ticks)
    w.sim.time.timeScale = 120;
    for (let tick = 0; tick < 7200; tick++) {
      w.sim.step();
      if (tick % 300 === 0) {
        const rep = cl.checkLodConsistency(ps.peds);
        expect(rep.ok, `tick=${tick} mismatches=${JSON.stringify(rep.mismatches.slice(0, 3))}`).toBe(true);
        expect(cl.reservationDrift(), `tick=${tick} reservationDrift`).toBe(0);
        expect(cl.citizens.checkConservation(ps.peds).ok, `tick=${tick} conservation`).toBe(true);

        const st = cl.stats();
        expect(st.lodCounts[0] + st.lodCounts[1] + st.lodCounts[2] + st.lodCounts[3]).toBe(st.totalCitizens);
        if (st.lodCounts[0] > 0) sawLod0 = true;
        if (st.lodCounts[1] > 0) sawLod1 = true;
        if (st.lodCounts[3] > 0) sawLod3 = true;

        // Verify any settled LOD 2 outdoor pedestrian stays in activeOutdoorIds & spatial hash
        for (const c of cl.citizens.citizens) {
          const p = ps.peds[c.pedId]!;
          if (c.lod === 2 && c.presence === 'outdoor') {
            sawLod2SettledOut = true;
            expect(isSettledOutdoorPed(p)).toBe(true);
            expect(ps.activeOutdoorPos[p.id]).toBeGreaterThanOrEqual(0);
            const out = new Int32Array(16);
            const meta = createSpatialQueryMeta();
            const found = ps.queryPedestriansInRadius(p.x, p.z, 1.5, out, meta);
            expect(found).toBeGreaterThan(0);
            expect(Array.from(out.subarray(0, found))).toContain(p.id);
          }
        }
      }
    }

    expect(sawLod0).toBe(true);
    expect(sawLod1).toBe(true);
    expect(sawLod2SettledOut).toBe(true);
    expect(sawLod3).toBe(true);

    // Verify checkLodConsistency() is strictly READ-ONLY and BIDIRECTIONAL:
    // Direction 1 corruption: mutate Pedestrian state without updating CitizenRecord.lod
    const activeCid = cl.citizens.citizens.find((c) => c.lod === 3)?.id;
    expect(activeCid).toBeDefined();
    const c1 = cl.citizens.citizens[activeCid!]!;
    const p1 = ps.peds[c1.pedId]!;
    const savedState = p1.state;
    const savedLocal = p1.local;
    const savedV = p1.v;
    p1.local = null;
    p1.v = 0;
    p1.state = 'resting';
    const d1Report = cl.checkLodConsistency(ps.peds);
    expect(d1Report.ok).toBe(false);
    expect(d1Report.mismatches.some((m) => m.citizenId === c1.id && m.recordedLod === 3 && m.expectedLod === 2)).toBe(true);
    // Must NOT silently repair!
    expect(c1.lod).toBe(3);
    expect(p1.state).toBe('resting');
    p1.state = savedState;
    p1.local = savedLocal;
    p1.v = savedV;

    // Direction 2 corruption: mutate CitizenRecord.lod without updating Pedestrian
    const indoorCid = cl.citizens.citizens.find((c) => c.lod === 1)?.id;
    expect(indoorCid).toBeDefined();
    const c2 = cl.citizens.citizens[indoorCid!]!;
    c2.lod = 3;
    const d2Report = cl.checkLodConsistency(ps.peds);
    expect(d2Report.ok).toBe(false);
    expect(d2Report.mismatches.some((m) => m.citizenId === c2.id && m.recordedLod === 3 && m.expectedLod === 1)).toBe(true);
    // Must NOT silently repair!
    expect(c2.lod).toBe(3);
    c2.lod = 1;

    expect(cl.checkLodConsistency(ps.peds).ok).toBe(true);
    w.sim.clearCityLifeFoundation();
  }, 60_000);
});

describe('8D.2 · Generic Outdoor Holds, Indoor Releases, Idempotent Single-Owner Rollback & Zero-Teleportation', () => {
  it('handles repeated interruptions on reserved walkers, settled outdoor citizens, and group members with zero leaks and exact conservation', () => {
    const w = world('harbor', 6, 0.8, 12.0, 2, 'clear', true, true, { cityLife: true });
    const ps = w.ps;
    const cl = w.sim.cityLife!;
    const { spy, counts, violations } = wrapLifecycleSpy(cl);
    ps.attachCityLife(spy);

    // Warm up into lively midday with reserved walkers, settled park visitors, and groups
    for (let i = 0; i < 1200; i++) w.sim.step();
    expect(cl.checkLodConsistency(ps.peds).ok).toBe(true);
    expect(cl.reservationDrift()).toBe(0);

    // 1. Hold an actively walking citizen WITH an active discretionary building reservation
    const reservedWalker = cl.citizens.citizens.find(
      (c) => c.presence === 'outdoor' && c.lod === 3 && c.reservedBuildingId >= 0,
    );
    expect(reservedWalker).toBeDefined();
    const rw = reservedWalker!;
    const rwPed = ps.peds[rw.pedId]!;
    const rwResBld = rw.reservedBuildingId;
    const pendingBefore = cl.buildingRegistry.pendingArrivals[rwResBld]!;
    const rwX = rwPed.x;
    const rwZ = rwPed.z;
    const rwBaseV0 = rwPed.baseV0;
    const abortsBefore = counts.aborted;
    const holdsBefore = counts.holdOn;

    // First hold succeeds, releases reservation once, preserves exact coords & activeOutdoorIds
    expect(ps.setOutdoorHold(rw.pedId)).toBe(true);
    expect(rw.held).toBe(true);
    expect(rw.lod).toBe(2);
    expect(rw.reservedBuildingId).toBe(-1);
    expect(cl.buildingRegistry.pendingArrivals[rwResBld]).toBe(pendingBefore - 1);
    expect(cl.reservationDrift()).toBe(0);
    expect(rwPed.x).toBe(rwX);
    expect(rwPed.z).toBe(rwZ);
    expect(rwPed.baseV0).toBe(rwBaseV0);
    expect(rwPed.v0).toBe(rwBaseV0);
    expect(ps.activeOutdoorPos[rw.pedId]).toBeGreaterThanOrEqual(0);
    expect(counts.aborted).toBe(abortsBefore + 1);
    expect(counts.holdOn).toBe(holdsBefore + 1);

    // Repeated hold calls must be strictly idempotent (zero duplicate callbacks, zero double rollback!)
    expect(ps.setOutdoorHold(rw.pedId)).toBe(false);
    expect(ps.setOutdoorHold(rw.pedId)).toBe(false);
    expect(cl.buildingRegistry.pendingArrivals[rwResBld]).toBe(pendingBefore - 1);
    expect(cl.reservationDrift()).toBe(0);
    expect(counts.aborted).toBe(abortsBefore + 1);
    expect(counts.holdOn).toBe(holdsBefore + 1);

    // Held citizen remains stationary and discoverable in spatial hash across ticks
    for (let i = 0; i < 60; i++) w.sim.step();
    expect(rwPed.x).toBe(rwX);
    expect(rwPed.z).toBe(rwZ);
    const out = new Int32Array(16);
    const nFound = ps.queryPedestriansInRadius(rwX, rwZ, 1.0, out);
    expect(Array.from(out.subarray(0, nFound))).toContain(rw.pedId);
    expect(cl.checkLodConsistency(ps.peds).ok).toBe(true);

    // Release hold -> exact coords preserved (no teleportation), idempotent second call returns false
    const holdOffBefore = counts.holdOff;
    expect(ps.releaseOutdoorHold(rw.pedId)).toBe(true);
    expect(ps.releaseOutdoorHold(rw.pedId)).toBe(false);
    expect(counts.holdOff).toBe(holdOffBefore + 1);
    expect(rw.held).toBe(false);
    expect(rw.lod).toBe(3);
    expect(rwPed.x).toBe(rwX);
    expect(rwPed.z).toBe(rwZ);
    expect(cl.checkLodConsistency(ps.peds).ok).toBe(true);

    // Step and confirm no teleport jump on first tick after release
    w.sim.step();
    expect(Math.hypot(rwPed.x - rwX, rwPed.z - rwZ)).toBeLessThan(0.5);

    // 2. Hold a group member -> leaves group cleanly, restores baseV0 for all former group members
    const groupedOut = cl.citizens.citizens.find(
      (c) => c.presence === 'outdoor' && ps.peds[c.pedId]!.group >= 0,
    );
    if (groupedOut) {
      const gid = ps.peds[groupedOut.pedId]!.group;
      const memberIds = ps.groups[gid]!.members.slice();
      expect(ps.setOutdoorHold(groupedOut.pedId)).toBe(true);
      expect(ps.peds[groupedOut.pedId]!.group).toBe(-1);
      expect(ps.peds[groupedOut.pedId]!.v0).toBe(ps.peds[groupedOut.pedId]!.baseV0);
      for (const mid of memberIds) {
        const mp = ps.peds[mid]!;
        if (mp.group < 0) expect(mp.v0).toBe(mp.baseV0);
      }
      expect(ps.releaseOutdoorHold(groupedOut.pedId)).toBe(true);
    }

    // 3. Generic releaseIndoorPedestrian -> indoor to outdoor with exact accounting & idempotency
    const indoorCit = cl.citizens.citizens.find(
      (c) => c.presence === 'indoor' && c.currentBuildingId >= 0,
    )!;
    const prevBld = indoorCit.currentBuildingId;
    const bldOccBefore = cl.buildingRegistry.occupancyOf(prevBld).total;
    const exitsBefore = counts.exited;
    expect(ps.releaseIndoorPedestrian(indoorCit.pedId)).toBe(true);
    expect(ps.releaseIndoorPedestrian(indoorCit.pedId)).toBe(false); // idempotent
    expect(counts.exited).toBe(exitsBefore + 1);
    expect(indoorCit.presence).toBe('outdoor');
    expect(indoorCit.lod).toBe(3);
    expect(cl.buildingRegistry.occupancyOf(prevBld).total).toBe(bldOccBefore - 1);
    expect(ps.activeOutdoorPos[indoorCit.pedId]).toBeGreaterThanOrEqual(0);
    const loc = createPedestrianLocationSnapshot();
    expect(ps.getPedestrianLocation(indoorCit.pedId, loc)).toBe(true);
    expect(loc.outdoor).toBe(true);

    // Step forward and confirm everything stays consistent with 0 violations and 0 drift
    for (let i = 0; i < 300; i++) w.sim.step();
    expect(violations).toEqual([]);
    expect(cl.checkLodConsistency(ps.peds).ok).toBe(true);
    expect(cl.reservationDrift()).toBe(0);
    expect(cl.citizens.checkConservation(ps.peds).ok).toBe(true);

    w.sim.clearCityLifeFoundation();
  }, 45_000);
});

describe('8D.2 · Clock-Jump Reconciliation & Zero Spurious Callbacks', () => {
  it('reconciles 09:00->23:30, 23:30->08:30, and 14:00->07:00 with zero physical callbacks, zero reservation drift, and exact LOD counts', () => {
    const w = world('harbor', 6, 0.7, 9.0, 2, 'clear', true, true, { cityLife: true });
    const ps = w.ps;
    const cl = w.sim.cityLife!;
    const { spy, counts, violations, resetCounts, resyncAfterClockJump } = wrapLifecycleSpy(cl);
    ps.attachCityLife(spy);

    // Let citizens disperse outdoors, hold one citizen, and accumulate reservations
    for (let i = 0; i < 900; i++) w.sim.step();
    const outCit = cl.citizens.citizens.find((c) => c.presence === 'outdoor')!;
    ps.setOutdoorHold(outCit.pedId);
    expect(outCit.held).toBe(true);

    const assertZeroCallbacksJump = (targetHour: number, label: string) => {
      resetCounts();
      w.sim.setHour(targetHour);

      // Safeguard #2: bulk reconciliation must NOT emit ordinary physical callbacks
      expect(counts.exited, `${label}: spurious exited`).toBe(0);
      expect(counts.entered, `${label}: spurious entered`).toBe(0);
      expect(counts.arrivedOut, `${label}: spurious arrivedOut`).toBe(0);
      expect(counts.departedOut, `${label}: spurious departedOut`).toBe(0);
      expect(counts.boardedBus, `${label}: spurious boardedBus`).toBe(0);
      expect(counts.alightedBus, `${label}: spurious alightedBus`).toBe(0);
      expect(counts.aborted, `${label}: spurious aborted`).toBe(0);
      expect(counts.holdOn, `${label}: spurious holdOn`).toBe(0);
      expect(counts.holdOff, `${label}: spurious holdOff`).toBe(0);
      resyncAfterClockJump();

      // All invariants hold immediately after jump
      expect(cl.checkLodConsistency(ps.peds).ok, `${label}: checkLodConsistency`).toBe(true);
      expect(cl.citizens.checkConservation(ps.peds).ok, `${label}: checkConservation`).toBe(true);
      expect(cl.reservationDrift(), `${label}: reservationDrift`).toBe(0);
      expect(cl.stats().activeReservations, `${label}: activeReservations`).toBe(0);
      for (const c of cl.citizens.citizens) {
        const p = ps.peds[c.pedId]!;
        expect(c.held, `${label}: hold cleared`).toBe(false);
        expect(p.group, `${label}: group cleared`).toBe(-1);
        expect(p.v0, `${label}: baseV0 restored`).toBe(p.baseV0);
      }
    };

    assertZeroCallbacksJump(23.5, '09:00->23:30');
    assertZeroCallbacksJump(8.5, '23:30->08:30');
    for (let i = 0; i < 450; i++) w.sim.step();
    assertZeroCallbacksJump(14.0, 'step->14:00');
    for (let i = 0; i < 450; i++) w.sim.step();
    assertZeroCallbacksJump(7.0, '14:00->07:00');

    expect(violations).toEqual([]);
    w.sim.clearCityLifeFoundation();
  }, 45_000);
});
