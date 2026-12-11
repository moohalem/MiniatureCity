/**
 * Phase 8 Foundation Prerequisites (P1–P4) verification tests:
 *   - P1: Legacy v0.5.2 vs. future City Life golden-hash compatibility boundary
 *   - P2: Authoritative immutable ClockView & explicit onTimeJump lifecycle plumbing
 *   - P3: Zero-allocation buildHash() spatial-grid correctness & scratch-buffer stability
 *   - P4: Immutable Pedestrian.baseV0 across repeated group outings
 */
import { describe, expect, it } from 'vitest';
import { CITY_LIMITS, cloneConfig } from '../src/core/Config';
import { generateCity } from '../src/world/CityGenerator';
import { Simulation } from '../src/simulation/Simulation';
import type { ClockView } from '../src/simulation/Simulation';
import { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import { PedestrianSystem } from '../src/simulation/pedestrians/PedestrianSystem';
import type { Goal, Pedestrian } from '../src/simulation/pedestrians/Pedestrian';
import { world } from './support/world';

function makeCity(seed: string, size: number) {
  const cfg = cloneConfig();
  cfg.city.seed = seed;
  cfg.city.blocksX = cfg.city.blocksZ = size;
  return generateCity(cfg.city);
}

// ------------------------------------------------------------------ P1

describe('P1 · golden-hash compatibility boundary', () => {
  it('defaults test worlds to explicit legacy mode (cityLife: false) separate from future cityLife: true', () => {
    const legacy = world('harbor', 4, 0.5, 8, 1, 'clear', false, true, { cityLife: false });
    expect(legacy.cityLife).toBe(false);
    const futureFlag = world('harbor', 4, 0.5, 8, 1, 'clear', false, true, { cityLife: true });
    expect(futureFlag.cityLife).toBe(true);
  });

  // Phase 8B+ placeholder: register deterministic cityLife: true golden hashes once CityLifeSystem exists.
  // Do NOT fabricate expected hashes before CityLifeSystem is implemented.
  it.todo('Phase 8B+: deterministic cityLife: true golden hashes (isolated from legacy v0.5.2 hashes)');
});

// ------------------------------------------------------------------ P2

describe('P2 · authoritative game-clock plumbing', () => {
  function setup(startHour = 9, startDayOfWeek = 0, timeScale = 60) {
    const cfg = cloneConfig();
    cfg.city.seed = 'clock-test';
    cfg.city.blocksX = cfg.city.blocksZ = 4;
    const city = generateCity(cfg.city);
    const sim = new Simulation({ ...cfg.sim, startHour, startDayOfWeek, timeScale });
    sim.reseedEnvironment(city.seed);
    const tr = new TrafficSystem(city, { incidents: false });
    const ps = new PedestrianSystem(city, tr, { population: 0.4 });
    tr.crosswalks = ps;
    sim.traffic = tr;
    sim.pedestrians = ps;
    return { sim, ps, tr, city };
  }

  it('exposes a reusable, frozen, single-source-of-truth ClockView', () => {
    const { sim } = setup(9.5, 2, 60);
    const c1 = sim.clock;
    expect(Object.isFrozen(c1)).toBe(true);
    expect(c1.absHour).toBeCloseTo(9.5, 6);
    expect(c1.hour).toBeCloseTo(9.5, 6);
    expect(c1.day).toBe(0);
    expect(c1.dayOfWeek).toBe(2);
    expect(c1.dayKind).toBe(sim.dayKind);
    expect(c1.timeScale).toBe(60);

    // Same immutable view object reflects live SimTime & Calendar mutations without duplication
    sim.calendar.declare(0, true, 'Foundation Day');
    expect(c1.dayKind).toBe('holiday');
    sim.time.timeScale = 120;
    expect(c1.timeScale).toBe(120);
    sim.step();
    expect(sim.clock).toBe(c1);
    expect(() => {
      (c1 as { day: number }).day = 99;
    }).toThrow();
  });

  it('advances across midnight authoritatively without heuristic day guessing', () => {
    // Start Friday (dow 4) at 23:30; advance 1 game hour (60 sim s = 1800 ticks at 60×)
    const { sim, ps } = setup(23.5, 4, 60);
    sim.calendar.declare(0, false); // ensure Friday is a normal weekday
    for (let i = 0; i < 1800; i++) sim.step();
    expect(sim.clock.day).toBe(1);
    expect(sim.clock.dayOfWeek).toBe(5);
    expect(sim.clock.dayKind).toBe('weekend');
    expect(sim.clock.hour).toBeCloseTo(0.5, 4);
    expect(ps.day).toBe(1);
    expect(ps.dayOfWeek).toBe(5);
    expect(ps.dayKind).toBe('weekend');
    expect(ps.absHour).toBeCloseTo(24.5, 4);
  });

  it('notifies subsystems accurately on forward same-day jumps (09:00 → 23:30)', () => {
    const { sim, ps } = setup(9, 0, 60);
    const jumps: { before: number; after: number; day: number; hour: number; kind: ClockView['dayKind'] }[] = [];
    sim.events.on('timeJump', ({ beforeAbsH, afterAbsH, clock }) => {
      jumps.push({ before: beforeAbsH, after: afterAbsH, day: clock.day, hour: clock.hour, kind: clock.dayKind });
    });

    sim.setHour(23.5);
    expect(jumps).toHaveLength(1);
    expect(jumps[0]!.before).toBeCloseTo(9, 6);
    expect(jumps[0]!.after).toBeCloseTo(23.5, 6);
    expect(jumps[0]!.day).toBe(0);
    expect(jumps[0]!.hour).toBeCloseTo(23.5, 6);
    expect(ps.absHour).toBeCloseTo(23.5, 6);
    expect(ps.day).toBe(0);
  });

  it('handles forward jumps across multiple days with exact dayOfWeek and dayKind', () => {
    const { sim, ps } = setup(9, 0, 60); // Monday day 0
    const jumps: [number, number][] = [];
    sim.events.on('timeJump', ({ beforeAbsH, afterAbsH }) => jumps.push([beforeAbsH, afterAbsH]));

    // Jump to Saturday (day 5) 15:30 -> absHour = 5 * 24 + 15.5 = 135.5
    sim.setAbsHour(5 * 24 + 15.5);
    expect(jumps).toEqual([[9, 135.5]]);
    expect(sim.clock.day).toBe(5);
    expect(sim.clock.dayOfWeek).toBe(5);
    expect(sim.clock.dayKind).toBe('weekend');
    expect(sim.clock.hour).toBeCloseTo(15.5, 6);
    expect(ps.day).toBe(5);
    expect(ps.dayOfWeek).toBe(5);
    expect(ps.dayKind).toBe('weekend');
  });

  it('handles backward same-day jumps (14:00 → 07:00) and clears future daily markers', () => {
    const { sim, ps } = setup(14, 1, 60);
    // Mark a resident as having worked/lunched on day 0
    const resident = ps.peds.find((p) => p.agent === 'resident')!;
    resident.workedDay = 0;
    resident.lunchDay = 0;

    const jumps: [number, number][] = [];
    sim.events.on('timeJump', ({ beforeAbsH, afterAbsH }) => jumps.push([beforeAbsH, afterAbsH]));

    sim.setHour(7);
    expect(jumps).toEqual([[14, 7]]);
    expect(sim.clock.day).toBe(0);
    expect(sim.clock.hour).toBeCloseTo(7, 6);
    expect(ps.day).toBe(0);
    expect(ps.absHour).toBeCloseTo(7, 6);
    // 07:00 is before lunch (11:48), so lunchDay resets; workedDay stays eligible if jumped before 06:48
    expect(resident.lunchDay).toBe(-1);
    sim.setHour(6);
    expect(resident.workedDay).toBe(-1);
  });

  it('handles backward jumps across day boundaries and preserves holiday/weekday correctness', () => {
    const { sim, ps } = setup(10, 0, 60);
    // Declare day 2 (Wednesday) a holiday, day 5 is Saturday (weekend)
    sim.calendar.declare(2, true, 'Civic Holiday');
    sim.calendar.declare(3, false);

    sim.setAbsHour(5 * 24 + 11); // Saturday 11:00
    expect(sim.clock.dayKind).toBe('weekend');
    const resident = ps.peds.find((p) => p.agent === 'resident')!;
    resident.workedDay = 5;
    resident.lunchDay = 5;

    // Jump backward across 3 day boundaries to Day 2 13:00 (holiday)
    let gotBefore = -1;
    let gotAfter = -1;
    sim.events.on('timeJump', ({ beforeAbsH, afterAbsH }) => {
      gotBefore = beforeAbsH;
      gotAfter = afterAbsH;
    });
    sim.setAbsHour(2 * 24 + 13);
    expect(gotBefore).toBeCloseTo(5 * 24 + 11, 6);
    expect(gotAfter).toBeCloseTo(2 * 24 + 13, 6);
    expect(sim.clock.day).toBe(2);
    expect(sim.clock.dayOfWeek).toBe(2);
    expect(sim.clock.dayKind).toBe('holiday');
    expect(ps.day).toBe(2);
    expect(ps.dayOfWeek).toBe(2);
    expect(ps.dayKind).toBe('holiday');
    // Future day 5 markers were cleared on backward jump to day 2
    expect(resident.workedDay).toBe(-1);
    expect(resident.lunchDay).toBe(-1);
  });

  it('stays consistent across repeated setHour() calls and varying timeScale values', () => {
    const { sim, ps } = setup(8, 0, 15);
    const seen: [number, number][] = [];
    sim.events.on('timeJump', ({ beforeAbsH, afterAbsH }) => seen.push([beforeAbsH, afterAbsH]));

    sim.setHour(18);
    sim.setHour(6.5);
    sim.setHour(22);
    sim.setHour(2, true); // forwardOnly crosses into day 1 at 02:00
    expect(seen).toEqual([
      [8, 18],
      [18, 6.5],
      [6.5, 22],
      [22, 26],
    ]);
    expect(sim.clock.day).toBe(1);
    expect(sim.clock.dayOfWeek).toBe(1);
    expect(ps.day).toBe(1);

    // Verify different timeScale values advance authoritative clock accurately across midnight
    for (const scale of [15, 60, 240]) {
      const s = setup(23, 0, scale);
      // Exactly 2 game hours = 2 * 3600 / scale sim seconds = 2 * 3600 * 30 / scale ticks
      const ticks = Math.round((2 * 3600 * 30) / scale);
      for (let i = 0; i < ticks; i++) s.sim.step();
      expect(s.sim.clock.day).toBe(1);
      expect(s.sim.clock.hour).toBeCloseTo(1, 3);
      expect(s.sim.clock.timeScale).toBe(scale);
      expect(s.ps.day).toBe(1);
      expect(s.ps.absHour).toBeCloseTo(25, 3);
    }
  });

  it('delegates setHour() through setAbsHour() and notifies all registered TimeJumpAware subsystems cleanly', () => {
    const { sim, ps } = setup(10, 0, 60);
    const absCalls: number[] = [];
    const origSetAbsHour = sim.setAbsHour.bind(sim);
    sim.setAbsHour = (absH: number) => {
      absCalls.push(absH);
      origSetAbsHour(absH);
    };

    const logA: [number, number, number][] = [];
    const logB: [number, number, number][] = [];
    let pedCalls = 0;
    const origPedJump = ps.onTimeJump.bind(ps);
    ps.onTimeJump = (before, after, clock) => {
      pedCalls++;
      origPedJump(before, after, clock);
    };

    const offA = sim.registerTimeJumpAware({
      onTimeJump(before, after, clock) {
        logA.push([before, after, clock.day]);
      },
    });
    const offB = sim.registerTimeJumpAware({
      onTimeJump(before, after, clock) {
        logB.push([before, after, clock.day]);
      },
    });
    // Registering pedestrians again must not double-notify it
    const offPed = sim.registerTimeJumpAware(ps);

    sim.setHour(18.5);
    expect(absCalls).toEqual([18.5]);
    expect(pedCalls).toBe(1);
    expect(logA).toEqual([[10, 18.5, 0]]);
    expect(logB).toEqual([[10, 18.5, 0]]);

    // Unsubscribe A, then jump forward across midnight via forwardOnly
    offA();
    sim.setHour(6, true);
    expect(absCalls).toEqual([18.5, 30]);
    expect(pedCalls).toBe(2);
    expect(logA).toEqual([[10, 18.5, 0]]);
    expect(logB).toEqual([
      [10, 18.5, 0],
      [18.5, 30, 1],
    ]);

    // Non-finite inputs are ignored; negative absHour clamps cleanly to 0
    const beforeInvalid = sim.clock.absHour;
    sim.setHour(Number.NaN);
    sim.setAbsHour(Number.POSITIVE_INFINITY);
    expect(sim.clock.absHour).toBe(beforeInvalid);

    sim.setAbsHour(-5);
    expect(sim.clock.absHour).toBe(0);
    expect(sim.clock.day).toBe(0);
    expect(sim.clock.hour).toBe(0);

    offB();
    offPed();
  });
});

// ------------------------------------------------------------------ P3

describe('P3 · zero-allocation buildHash() spatial grid', () => {
  type HashInternals = {
    buildHash: () => void;
    cell: number;
    gx0: number;
    gz0: number;
    gw: number;
    gh: number;
    cellStart: Int32Array;
    cellFill: Int32Array;
    cellItems: Int32Array;
    cellOf: Int32Array;
  };

  /** Independent reference counting sort matching the original v0.5.2 buildHash semantics. */
  function referenceHash(ps: PedestrianSystem, P: HashInternals) {
    const cells = P.gw * P.gh;
    const start = new Int32Array(cells + 1);
    const cellOf = new Int32Array(ps.peds.length);
    const cellItems = new Int32Array(ps.peds.length);
    for (let i = 0; i < ps.peds.length; i++) {
      const p = ps.peds[i]!;
      if (p.building >= 0 || p.ride >= 0) {
        cellOf[i] = -1;
        continue;
      }
      const ci = Math.max(0, Math.min(P.gw - 1, Math.floor((p.x - P.gx0) / P.cell)));
      const cj = Math.max(0, Math.min(P.gh - 1, Math.floor((p.z - P.gz0) / P.cell)));
      const c = cj * P.gw + ci;
      cellOf[i] = c;
      start[c + 1] = (start[c + 1] as number) + 1;
    }
    for (let c = 0; c < cells; c++) start[c + 1] = (start[c + 1] as number) + (start[c] as number);
    const fill = new Int32Array(start.subarray(0, cells));
    for (let i = 0; i < ps.peds.length; i++) {
      const c = cellOf[i] as number;
      if (c < 0) continue;
      cellItems[fill[c] as number] = i;
      fill[c] = (fill[c] as number) + 1;
    }
    return { start, cellOf, cellItems, outdoorCount: start[cells] as number };
  }

  for (const size of [8, CITY_LIMITS.maxBlocks] as const) {
    it(`produces bit-identical hash output without reallocating scratch buffer on ${size}×${size} city`, () => {
      const city = makeCity('p3-hash', size);
      const tr = new TrafficSystem(city, { incidents: false });
      const ps = new PedestrianSystem(city, tr, { population: 1 });
      tr.crosswalks = ps;
      for (let i = 0; i < 30 * 20; i++) {
        tr.step(1 / 30, 12.5, false);
        ps.step(1 / 30, 12.5, false, 0);
      }
      const P = ps as unknown as HashInternals;
      const cells = P.gw * P.gh;
      expect(P.cellFill.length).toBeGreaterThanOrEqual(cells);
      const fillRef = P.cellFill;
      const startRef = P.cellStart;
      const itemsRef = P.cellItems;

      const expected = referenceHash(ps, P);
      expect(expected.outdoorCount).toBeGreaterThan(50);

      // Run buildHash repeatedly and verify exact identity, no mutation leak into cellStart, and stable buffer refs
      for (let r = 0; r < 10; r++) {
        P.buildHash();
        expect(P.cellFill).toBe(fillRef);
        expect(P.cellStart).toBe(startRef);
        expect(P.cellItems).toBe(itemsRef);
        expect(P.cellStart[0]).toBe(0);
        expect(P.cellStart[cells]).toBe(expected.outdoorCount);
        expect(P.cellStart).toEqual(expected.start);
        expect(P.cellOf).toEqual(expected.cellOf);
        expect(P.cellItems.subarray(0, expected.outdoorCount)).toEqual(expected.cellItems.subarray(0, expected.outdoorCount));
      }

      // Advance 60 ordinary ticks and confirm scratch buffer was never reallocated
      for (let i = 0; i < 60; i++) ps.step(1 / 30, 12.5, false, 0);
      expect(P.cellFill).toBe(fillRef);
      expect(P.cellStart).toBe(startRef);
    }, 60_000);
  }
});

// ------------------------------------------------------------------ P4

describe('P4 · immutable Pedestrian.baseV0 across group outings', () => {
  type GroupInternals = {
    households: number[][];
    shops: number[];
    startTrip: (p: Pedestrian, ids: number[], purpose: Pedestrian['purpose'], goal: Goal) => number;
    disband: (gid: number) => void;
    leaveGroup: (p: Pedestrian) => void;
    goHomeQuietly: (p: Pedestrian) => number;
  };

  it('preserves baseV0 and restores solo v0 after 1 outing and after 25 repeated group outings', () => {
    const city = makeCity('p4-speed', 6);
    const tr = new TrafficSystem(city, { incidents: false });
    const ps = new PedestrianSystem(city, tr, { population: 1 });
    const P = ps as unknown as GroupInternals;

    // Pick a household with 3–4 members and distinct baseline speeds
    const hh = P.households.find((m) => m.length >= 3);
    expect(hh).toBeDefined();
    const ids = hh!.slice(0, 3);
    const members = ids.map((id) => ps.peds[id]!);
    const initialBase = members.map((m) => m.baseV0);
    for (const m of members) {
      expect(m.baseV0).toBeGreaterThan(0.9);
      expect(m.v0).toBe(m.baseV0);
    }

    const expectedGroupV = Math.min(...initialBase) * 0.92;
    const shop = P.shops.find((b) => b !== members[0]!.home)!;
    expect(shop).toBeDefined();

    // Repeat 25 full group outings (startTrip -> verify temporary groupV -> return home / disband -> verify solo restoration)
    for (let outing = 0; outing < 25; outing++) {
      // Reset everyone cleanly inside home before starting the next outing
      for (const m of members) {
        m.building = m.home;
        m.state = 'inside';
        m.local = null;
        m.goal = null;
      }
      const went = P.startTrip(members[0]!, ids, 'shop', { kind: 'enter', building: shop });
      expect(went).toBe(ids.length);
      expect(members[0]!.group).toBeGreaterThanOrEqual(0);

      // While grouped: effective v0 reflects temporary group modifier, baseV0 is untouched
      for (let k = 0; k < members.length; k++) {
        expect(members[k]!.baseV0).toBe(initialBase[k]);
        expect(members[k]!.v0).toBeCloseTo(expectedGroupV, 12);
      }

      // Second leg within the same group (e.g. heading back home) must NOT compound the 0.92 factor
      const backGoal: Goal = { kind: 'enter', building: members[0]!.home };
      P.startTrip(members[0]!, ids, 'home', backGoal);
      for (let k = 0; k < members.length; k++) {
        expect(members[k]!.baseV0).toBe(initialBase[k]);
        expect(members[k]!.v0).toBeCloseTo(expectedGroupV, 12);
      }

      // Disband group: every member's effective v0 returns exactly to baseV0
      P.goHomeQuietly(members[0]!);
      for (let k = 0; k < members.length; k++) {
        expect(members[k]!.group).toBe(-1);
        expect(members[k]!.baseV0).toBe(initialBase[k]);
        expect(members[k]!.v0).toBe(initialBase[k]);
      }
    }
  });

  it('recomputes remaining group speed cleanly when one member leaves a 3-person group', () => {
    const city = makeCity('p4-leave', 6);
    const tr = new TrafficSystem(city, { incidents: false });
    const ps = new PedestrianSystem(city, tr, { population: 1 });
    const P = ps as unknown as GroupInternals;

    const hh = P.households.find((m) => m.length >= 3)!;
    const ids = hh.slice(0, 3);
    const members = ids.map((id) => ps.peds[id]!);
    const shop = P.shops.find((b) => b !== members[0]!.home)!;

    P.startTrip(members[0]!, ids, 'shop', { kind: 'enter', building: shop });
    const slowestIdx = members.reduce((best, m, i) => (m.baseV0 < members[best]!.baseV0 ? i : best), 0);
    const leaving = members[slowestIdx]!;
    const staying = members.filter((_, i) => i !== slowestIdx);

    P.leaveGroup(leaving);
    expect(leaving.group).toBe(-1);
    expect(leaving.v0).toBe(leaving.baseV0);
    const remainingGroupV = Math.min(...staying.map((m) => m.baseV0)) * 0.92;
    for (const s of staying) {
      expect(s.v0).toBeCloseTo(remainingGroupV, 12);
      expect(s.baseV0).toBeGreaterThan(0);
    }
  });

  it('never decays solo pedestrian speed across a live multi-hour simulation', () => {
    const w = world('p4-live', 6, 1, 8, 5, 'clear', false);
    const initialBase = w.ps.peds.map((p) => p.baseV0);
    // Run 3 game hours of a lively Saturday with many household outings
    for (let i = 0; i < 3 * 1800; i++) w.sim.step();

    for (let i = 0; i < w.ps.peds.length; i++) {
      const p = w.ps.peds[i]!;
      expect(p.baseV0).toBe(initialBase[i]);
      if (p.group < 0) expect(p.v0).toBe(p.baseV0);
    }
  }, 60_000);
});
