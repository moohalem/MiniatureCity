/**
 * Phase 8D.3a verification suite: Crossing Safety Substrate (CityLife only).
 *
 * Specification: `phase-8d3-adversarial-review-corrected-spec.md` as amended by
 * `Phase 8D.3: Final Specification Closure` (§2 token ownership, §3 occupancy predicate, §5 tests).
 *
 *   T-K1..T-K7  crossing-token inheritance, lapse, promotion, departure (T-K6 partial: no DISSOLVE before 8D.3c)
 *   T-O1..T-O4  one occupancy predicate, W1 cache discipline, N1 hold guard, consumers
 *   + MAX_UNIT runtime assertion, reservation single-owner release (F6), legacy inertness
 *
 * Rig tests drive TrafficSystem + PedestrianSystem directly in Simulation order (traffic, then people)
 * with a no-op lifecycle sink, so the pedestrian system runs in CityLife mode while the planner stays silent.
 */
import { describe, expect, it, vi } from 'vitest';
import { world } from './support/world';
import { cloneConfig } from '../src/core/Config';
import { generateCity } from '../src/world/CityGenerator';
import { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import { AUTH_S, CLEAR_PAD, MAX_UNIT, PedestrianSystem, ROAD_EDGE, WAIT_S, occ } from '../src/simulation/pedestrians/PedestrianSystem';
import type { Pedestrian } from '../src/simulation/pedestrians/Pedestrian';
import { onCrossingRoadway } from '../src/simulation/pedestrians/PedNetwork';
import type { Crossing } from '../src/simulation/pedestrians/PedNetwork';
import {
  K,
  crossingRoute,
  crossingRoutes,
  edgeOf,
  instrument,
  noopSink,
  physOn,
  pin,
  placeUnit,
  putOn,
  rigWorld,
  run,
  tick,
  type W,
} from './support/crossingRig';

/**
 * Audit C5 ground truth, independent of route state: the crossing whose roadway (curb to curb, within
 * `pad` of the zebra along the road) contains p's rendered position, or −1.
 */
const xzOn = (ps: PedestrianSystem, p: Pedestrian, pad = 1.0): number => {
  for (const c of ps.net.crossings) if (onCrossingRoadway(c, p.x, p.z, pad)) return c.id;
  return -1;
};

/**
 * Audit C5 ground truth for one published state (the end of a pedestrian step, which the next traffic step reads).
 * Per crossing: the published count equals the per-walker caches the recount sums, and covers every walker that
 * route state (path, pi, s) or, independently, the rendered position (x, z) puts on its roadway. Per walker: a
 * rendered position on a roadway is counted on that crossing. Violations are appended to `out`.
 */
function groundTruth(ps: PedestrianSystem, out: string[] = [], tag = ''): { out: string[]; xz: number; physMax: number } {
  const n = ps.net.crossings.length;
  const cache = new Int32Array(n);
  const phys = new Int32Array(n);
  const xz = new Int32Array(n);
  let seen = 0;
  for (let k = 0; k < ps.activeOutdoorCount; k++) {
    const p = ps.peds[ps.activeOutdoorIds[k]!]!;
    if (p.onRoad && p.crossing >= 0) cache[p.crossing]!++;
    const c = physOn(ps, p);
    if (c >= 0) phys[c]!++;
    const x = xzOn(ps, p);
    if (x >= 0) {
      xz[x]!++;
      seen++;
      if (!(p.onRoad && p.crossing === x)) {
        out.push(`${tag}ped ${p.id} (${p.state}) rendered at (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) on crossing ${x}'s roadway, not counted there (onRoad ${p.onRoad}, crossing ${p.crossing})`);
      }
    }
  }
  let physMax = 0;
  for (const c of ps.net.crossings) {
    if (c.onRoad !== cache[c.id]) out.push(`${tag}crossing ${c.id}: published ${c.onRoad} ≠ Σ walker caches ${cache[c.id]}`);
    if (c.onRoad < phys[c.id]!) out.push(`${tag}crossing ${c.id}: published ${c.onRoad} < ${phys[c.id]} on its roadway by route state`);
    if (c.onRoad < xz[c.id]!) out.push(`${tag}crossing ${c.id}: published ${c.onRoad} < ${xz[c.id]} on its roadway by rendered position`);
    physMax = Math.max(physMax, phys[c.id]!, xz[c.id]!);
  }
  return { out, xz: seen, physMax };
}

// ------------------------------------------------------------------------------------------------

describe('8D.3a · occupancy predicate', () => {
  it('occ(): authorized-and-not-cleared, or physically on the tarmac; never off a crossing', () => {
    const e = { crossing: 3, len: 12 };
    const roadOut = 12 - ROAD_EDGE;
    expect(ROAD_EDGE).toBeCloseTo(1.9, 12);
    expect(WAIT_S).toBeCloseTo(1.75, 12);
    expect(AUTH_S).toBeCloseTo(0.25, 12);
    expect(occ({ s: 0.3, crossOk: true }, e)).toBe(true);
    expect(occ({ s: 1.0, crossOk: false }, e)).toBe(false);
    expect(occ({ s: 3.0, crossOk: false }, e)).toBe(true); // PHYS ⇒ occ
    expect(occ({ s: roadOut, crossOk: true }, e)).toBe(false);
    expect(occ({ s: 3.0, crossOk: true }, { crossing: -1, len: 12 })).toBe(false);
  });
});

describe('8D.3a · crossing tokens (T-K)', () => {
  /**
   * T-K1 (audit C4: non-vacuous) on real signals and real morning traffic. Each candidate crossing is first run
   * as a deterministic negative control in which, from L's walk decision on, the vehicle gate is blind to this
   * one crossing (blocks() sees c.onRoad = 0 and no claim). The first candidate where that control lets a
   * conflicting vehicle in while the unit is on the roadway is the test crossing. The real run on it must then
   * show vehicles held by c itself (a blocks() refusal that c alone causes) and no conflicting grant.
   */
  it('T-K1: a lagging follower inherits while the crossing stays counted; vehicles wait on c and none is granted', () => {
    const scenario = (ci: number, blind: boolean) => {
      const w = rigWorld('harbor', 4, 8.0);
      for (let i = 0; i < 900; i++) tick(w); // 30 s of morning traffic before the unit arrives
      const route = crossingRoutes(w.ps.net, true)[ci];
      if (!route) return null;
      const cr = route.cr;
      const [L, F1, F2] = placeUnit(w, route, [
        { pi: K, s: 0.0 },
        { pi: K - 1, s: route.cum[K]! - route.cum[K - 1]! - 0.6 },
        { pi: K - 1, s: route.cum[K]! - route.cum[K - 1]! - 1.5 },
      ]) as [Pedestrian, Pedestrian, Pedestrian];
      const ins = instrument(w, null);
      const grants: { tick: number; vehicle: number }[] = [];
      const T = w.tr as any;
      const origGrant = T.grant.bind(T);
      T.grant = (v: { id: number }, turn: number) => {
        const te = w.tr.net.edge(turn) as unknown as { inLane: number; outLane: number };
        if (cr.inLanes.includes(te.inLane) || cr.outLanes.includes(te.outLane)) grants.push({ tick: w.ps.pedTick, vehicle: v.id });
        origGrant(v, turn);
      };
      // the unit waits at the curb for a real walk decision (signal + lanesClear)
      try {
        run(w, 30 * 400, () => L.crossOk, () => {
          pin(F1, route, -0.5)();
          pin(F2, route, -1.5)();
        });
      } catch {
        return null;
      }
      const authTick = L.crossAuthTick;
      // from the walk decision on: count vehicles held by c alone; the control instead blinds the gate to c
      const ps = w.ps;
      const gate = ps.blocks.bind(ps);
      const withoutC = (a: number, b: number, v: number) => {
        const n = cr.onRoad;
        const c = cr.claim;
        cr.onRoad = 0;
        cr.claim = false;
        const r = gate(a, b, v);
        cr.onRoad = n;
        cr.claim = c;
        return r;
      };
      let heldByC = 0;
      ps.blocks = (a: number, b: number, v: number) => {
        const without = withoutC(a, b, v);
        if (blind) return without;
        const r = gate(a, b, v);
        if (r && !without) heldByC++;
        return r;
      };
      // F2 falls 3.5 m behind the curb; it reaches AUTH_S seconds later
      F2.progress = route.cum[K]! - 3.5;
      const counted: number[] = [];
      try {
        run(w, 30 * 60, () => F2.pi > K || (F2.pi === K && F2.s >= route.roadOut), () => counted.push(cr.onRoad));
      } catch {
        return null;
      }
      counted.push(cr.onRoad);
      const conflicts = grants.filter((g) => g.tick > authTick && g.tick <= w.ps.pedTick);
      return { w, route, cr, L, F1, F2, ins, authTick, counted, heldByC, conflicts };
    };
    // negative control: find the first candidate where a gate blind to c admits a conflicting vehicle
    let ci = -1;
    for (let i = 0; i < 8 && ci < 0; i++) if ((scenario(i, true)?.conflicts.length ?? 0) > 0) ci = i;
    expect(ci, 'no candidate crossing where the blinded control admits a conflicting vehicle').toBeGreaterThanOrEqual(0);
    const r = scenario(ci, false)!;
    expect(r).not.toBeNull();
    const { w, route, cr, L, F1, F2, ins, authTick, counted } = r;
    // vehicles really approached and waited on c's lanes because of c, and none was let in
    expect(r.heldByC).toBeGreaterThan(0);
    expect(r.conflicts).toEqual([]);
    expect(ins.firstAuth(L.id)).toMatchObject({ inherited: false, canStartCalled: true });
    expect(L.crossCr).toBe(cr.id);
    expect(L.crossIdx).toBe(K);
    const f2 = ins.firstAuth(F2.id)!;
    expect(f2).toMatchObject({ inherited: true, canStartCalled: false, r: 0 });
    expect(ins.log.filter((l) => l.id === F2.id).every((l) => !l.canStartCalled)).toBe(true);
    expect(f2.tick - authTick).toBeGreaterThan(30); // > 1 s after L's walk decision
    expect(ins.firstAuth(F1.id)).toMatchObject({ inherited: true, canStartCalled: false });
    // published count never dropped to zero between L's authorization and F2's exit (first read is end of authTick)
    expect(counted.slice(0, -1).every((n) => n >= 1)).toBe(true);
    expect(cr.lastZeroTick).toBeLessThan(authTick + 1 + counted.length - 1);
    expect(route.roadOut).toBeGreaterThan(0);
    expect(w.ps.pedTick).toBeGreaterThan(authTick);
  }, 300_000);

  it('T-K2: the token lapses after a zero recount; the late follower must call canStart and waits at the curb', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F1, F2] = placeUnit(w, route, [
      { pi: K, s: 0.2 },
      { pi: K, s: 0.0 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian, Pedestrian];
    const cr = route.cr;
    run(w, 10, () => L.crossOk, pin(F2, route, 0.1));
    allow.v = 1; // any later fresh request is refused
    const authTick = L.crossAuthTick;
    run(w, 30 * 60, () => cr.lastZeroTick >= authTick, pin(F2, route, 0.1));
    expect(ins.firstAuth(F1.id)).toMatchObject({ inherited: true, canStartCalled: false });
    expect(L.onRoad || F1.onRoad).toBe(false);
    // F2 arrives at AUTH_S on the tick after the crossing was published empty
    F2.progress = route.cum[K]! + AUTH_S;
    F2.s = AUTH_S;
    expect(cr.lastZeroTick).toBeGreaterThanOrEqual(L.crossAuthTick);
    expect(w.ps.tokenValid(L, cr, K)).toBe(false);
    tick(w);
    const first = ins.log.find((l) => l.id === F2.id)!;
    expect(first).toMatchObject({ inherited: false, canStartCalled: true, r: 1 });
    for (let i = 0; i < 90; i++) {
      tick(w);
      expect(F2.pi).toBe(K);
      expect(F2.s).toBeLessThanOrEqual(WAIT_S + 0.02 + 1e-9);
      expect(F2.onRoad).toBe(false);
      expect(F2.crossOk).toBe(false);
    }
    expect(F2.state).toBe('waiting');
    allow.v = 0;
    tick(w);
    expect(F2.crossOk).toBe(true);
    expect(L.crossAuthTick).toBe(w.ps.pedTick); // the fresh grant re-issued the unit token on the leader
    expect(L.crossAuthTick).toBeGreaterThan(authTick);
  });

  it('T-K3: promotion while the old leader occupies — the leaver stays counted, the new leader inherits a copy', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F1, F2] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
      { pi: K - 1, s: route.cum[K]! - route.cum[K - 1]! - 0.8 },
    ]) as [Pedestrian, Pedestrian, Pedestrian];
    const cr = route.cr;
    const pins = () => {
      pin(F1, route, 0.1)();
      pin(F2, route, -0.8)();
    };
    run(w, 10, () => L.crossOk, pins);
    allow.v = 1;
    run(w, 30 * 30, () => L.s >= 3, pins);
    const g = F1.group;
    (w.ps as any).leaveGroup(L);
    expect(L.group).toBe(-1);
    expect(F1.group).toBe(g);
    expect(F1.slot).toBe(0);
    expect(F2.slot).toBe(1);
    expect([F1.crossCr, F1.crossIdx, F1.crossAuthTick]).toEqual([L.crossCr, L.crossIdx, L.crossAuthTick]);
    expect(L.crossOk && L.onRoad).toBe(true);
    // L, now solo, keeps walking and is still counted while it occupies
    run(w, 30 * 30, () => F2.pi > K || (F2.pi === K && F2.onRoad), () => {
      if (L.pi === K && L.s < route.roadOut) {
        expect(L.onRoad).toBe(true);
      }
    });
    expect(ins.firstAuth(F1.id)).toMatchObject({ inherited: true, canStartCalled: false });
    expect(ins.firstAuth(F2.id)).toMatchObject({ inherited: true, canStartCalled: false });
    expect(cr.onRoad).toBeGreaterThanOrEqual(2);
  });

  it('T-K3b: a pair whose leader leaves disbands; the single survivor inherits the copy as a solo walker', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F1] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian];
    run(w, 10, () => L.crossOk, pin(F1, route, 0.1));
    allow.v = 1;
    run(w, 30 * 30, () => L.s >= 3, pin(F1, route, 0.1));
    (w.ps as any).leaveGroup(L);
    expect(F1.group).toBe(-1);
    expect([F1.crossCr, F1.crossIdx, F1.crossAuthTick]).toEqual([L.crossCr, L.crossIdx, L.crossAuthTick]);
    run(w, 30 * 10, () => F1.crossOk);
    expect(ins.firstAuth(F1.id)).toMatchObject({ inherited: true, canStartCalled: false });
  });

  it('T-K4: a leader promoted two edges before the crossing holds an inert copy and uses canStart after a lapse', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F2] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: 0, s: 0.5 },
    ]) as [Pedestrian, Pedestrian];
    const cr = route.cr;
    const hold = () => {
      F2.progress = 0.5;
    };
    run(w, 10, () => L.crossOk, hold);
    allow.v = 1;
    const authTick = L.crossAuthTick;
    run(w, 30 * 60, () => cr.lastZeroTick >= authTick, hold);
    (w.ps as any).leaveGroup(L);
    expect(F2.group).toBe(-1);
    expect(F2.pi).toBe(0);
    expect([F2.crossCr, F2.crossIdx, F2.crossAuthTick]).toEqual([cr.id, K, authTick]);
    expect(w.ps.tokenValid(F2, cr, K)).toBe(false); // continuity broken: inert
    run(w, 30 * 120, () => ins.log.some((l) => l.id === F2.id));
    expect(F2.crossOk).toBe(false);
    expect(ins.log.find((l) => l.id === F2.id)).toMatchObject({ inherited: false, canStartCalled: true, r: 1 });
    for (let i = 0; i < 60; i++) {
      tick(w);
      expect(F2.s).toBeLessThanOrEqual(WAIT_S + 1e-9);
      expect(F2.onRoad).toBe(false);
    }
    allow.v = 0;
    tick(w);
    expect(F2.crossOk).toBe(true);
    expect(F2.crossAuthTick).toBe(w.ps.pedTick);
  });

  it('T-K5: a follower on the roadway whose leader is removed keeps crossOk, stays counted and clears without clamping back', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    instrument(w, allow);
    const [L, F1] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian];
    const cr = route.cr;
    run(w, 30 * 30, () => F1.crossOk && F1.s >= 3);
    allow.v = 1; // nobody may get a fresh grant from here on
    expect(F1.onRoad).toBe(true);
    // the leader is teleported indoors (reconcile path, which leaves the group first)
    w.ps.reconcileCitizenAtBuilding(L.id, L.home, 'inside');
    expect(F1.group).toBe(-1);
    run(w, 30 * 30, () => F1.pi > K || F1.s >= route.roadOut, () => {
      expect(F1.crossOk).toBe(true); // authorization survives the removal of its leader
    });
    expect(F1.s >= route.roadOut || F1.pi > K).toBe(true);
    expect(cr.onRoad).toBe(0);
  });

  it('T-K5 (per tick): the promoted on-road follower is counted every tick and never moves backwards', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    instrument(w, allow);
    const [L, F1, F2] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
      { pi: K - 1, s: route.cum[K]! - route.cum[K - 1]! - 0.9 },
    ]) as [Pedestrian, Pedestrian, Pedestrian];
    const cr = route.cr;
    run(w, 30 * 30, () => F1.crossOk && F1.s >= 3, pin(F2, route, -0.9));
    allow.v = 1;
    w.ps.reconcileCitizenAtBuilding(L.id, L.home, 'inside');
    expect(F1.slot).toBe(0); // promoted, F2 follows
    let prev = F1.s;
    for (let i = 0; i < 30 * 30 && F1.pi === K && F1.s < route.roadOut; i++) {
      pin(F2, route, -0.9)();
      tick(w);
      if (F1.pi !== K) break;
      expect(F1.s).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(F1.s).toBeGreaterThan(WAIT_S);
      if (F1.s < route.roadOut) {
        expect(F1.onRoad).toBe(true);
        expect(cr.onRoad).toBeGreaterThanOrEqual(1);
      }
      prev = F1.s;
    }
    expect(F1.pi > K || F1.s >= route.roadOut).toBe(true);
  });

  it('T-K6 (partial, no DISSOLVE before 8D.3c): two units with equal copies each inherit only while c is continuously counted', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F1, F2] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian, Pedestrian];
    const cr = route.cr;
    const pins = () => {
      pin(F1, route, 0.1)();
      pin(F2, route, 0.1)();
    };
    run(w, 10, () => L.crossOk, pins);
    allow.v = 1;
    run(w, 30 * 30, () => L.s >= 3, pins);
    (w.ps as any).leaveGroup(F2); // split: {L, F1} and solo {F2}
    expect([F2.crossCr, F2.crossIdx, F2.crossAuthTick]).toEqual([L.crossCr, L.crossIdx, L.crossAuthTick]);
    // unit {L,F1}: F1 uses its unit's copy while L is still counted
    run(w, 30 * 5, () => F1.crossOk, pin(F2, route, 0.1));
    expect(ins.firstAuth(F1.id)).toMatchObject({ inherited: true, canStartCalled: false });
    // unit {F2}: its copy lapses once the crossing has been published empty
    run(w, 30 * 60, () => cr.lastZeroTick >= L.crossAuthTick, pin(F2, route, 0.1));
    run(w, 30 * 5, () => ins.log.some((l) => l.id === F2.id));
    expect(ins.log.find((l) => l.id === F2.id)).toMatchObject({ inherited: false, canStartCalled: true, r: 1 });
    expect(F2.crossOk).toBe(false);
  });

  it('T-K7: a follower that leaves at the curb with a valid token inherits it as a solo walker', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F1] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian];
    run(w, 10, () => L.crossOk, pin(F1, route, 0.1));
    allow.v = 1;
    run(w, 30 * 30, () => L.s >= 3, pin(F1, route, 0.1));
    (w.ps as any).leaveGroup(F1);
    expect(F1.group).toBe(-1);
    expect(L.group).toBe(-1);
    expect([F1.crossCr, F1.crossIdx, F1.crossAuthTick]).toEqual([L.crossCr, L.crossIdx, L.crossAuthTick]);
    run(w, 30 * 10, () => F1.crossOk);
    expect(ins.firstAuth(F1.id)).toMatchObject({ inherited: true, canStartCalled: false });
    run(w, 30 * 30, () => F1.pi > K);
  });
});

describe('8D.3a · occupancy discipline (T-O)', () => {
  it('T-O1: across 20 seeds × 2 h with outdoor holds, every traffic step sees c.onRoad ≥ occupants by route state and by rendered position', () => {
    const seeds = Array.from({ length: 20 }, (_, i) => `occ-${i}`);
    let checks = 0;
    let physMax = 0;
    let xzSeen = 0;
    let holds = 0;
    let refusedOnRoad = 0;
    let promotions = 0;
    let w1 = 0;
    const bad: string[] = [];
    for (const seed of seeds) {
      const w = world(seed, 4, 0.6, 7.5, 2, 'clear', true, true, { cityLife: true });
      const ps = w.ps;
      const P = ps as any;
      const origAdopt = P.adoptUnitState.bind(P);
      P.adoptUnitState = (d: Pedestrian, s: Pedestrian) => {
        if (d !== s) promotions++;
        origAdopt(d, s);
      };
      const held = new Map<number, number>();
      let hseed = 0;
      for (let t = 0; t < 3600 && bad.length < 40; t++) {
        w.sim.step();
        // the published count the next traffic step will read, against both ground truths (C5)
        const g = groundTruth(ps, bad, `${seed} t${t}: `);
        xzSeen += g.xz;
        physMax = Math.max(physMax, g.physMax);
        checks += ps.net.crossings.length;
        for (let k = 0; k < ps.activeOutdoorCount; k++) {
          const p = ps.peds[ps.activeOutdoorIds[k]!]!;
          if (p.onRoad && !p.crossOk) bad.push(`${seed} t${t}: ped ${p.id} onRoad without crossOk`);
          // W1: a walking ped's cache equals occ at its final position
          if (p.path.length >= 2 && !p.local && (p.state === 'walking' || p.state === 'crossing' || p.state === 'waiting')) {
            const e = edgeOf(ps, p);
            if (e) {
              w1++;
              if (p.onRoad !== occ(p, e)) bad.push(`${seed} t${t}: W1 ped ${p.id} onRoad ${p.onRoad} ≠ occ ${occ(p, e)}`);
            }
          }
        }
        // hold producer: every 20 ticks try a walking resident; release after 150 ticks
        if (t % 20 === 0 && ps.activeOutdoorCount > 0) {
          hseed = (hseed * 1103515245 + 12345 + t) >>> 0;
          const p = ps.peds[ps.activeOutdoorIds[hseed % ps.activeOutdoorCount]!]!;
          if (p.agent === 'resident' && p.state !== 'held') {
            const occupying = p.onRoad || physOn(ps, p) >= 0 || xzOn(ps, p) >= 0;
            const ok = ps.setOutdoorHold(p.id);
            if (occupying) {
              if (ok) bad.push(`${seed} t${t}: hold granted to ped ${p.id} on a roadway`);
              refusedOnRoad++;
            }
            if (ok) {
              holds++;
              held.set(p.id, t + 150);
            }
          }
        }
        for (const [id, until] of held) {
          if (t >= until) {
            ps.releaseOutdoorHold(id);
            held.delete(id);
          }
        }
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
    expect(checks).toBe(20 * 3600 * 48);
    expect(physMax).toBeGreaterThan(0);
    expect(xzSeen).toBeGreaterThan(0);
    expect(holds).toBeGreaterThan(0);
    console.info(
      `T-O1: ${checks} crossing·tick checks, ${xzSeen} walker·ticks rendered on a roadway, max occupants ${physMax}, W1 checks ${w1}, holds ${holds}, refused on road ${refusedOnRoad}, unit-state adoptions ${promotions}`,
    );
  }, 900_000);

  it('T-O2: after a watchdog snap and edge transition, onRoad equals occ at the final position', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    instrument(w, allow);
    const [L] = placeUnit(w, route, [{ pi: K, s: 0.3 }]) as [Pedestrian];
    run(w, 30 * 30, () => L.s >= 3);
    expect(L.onRoad).toBe(true);
    expect(xzOn(w.ps, L)).toBe(route.cr.id);
    let rescued = 0;
    w.ps.onRescue = () => rescued++;
    L.v0 = 0;
    L.v = 0;
    L.stuck = 40;
    tick(w);
    expect(rescued).toBe(1);
    expect(L.pi).toBe(K + 1);
    const e = edgeOf(w.ps, L)!;
    expect(L.onRoad).toBe(occ(L, e));
    expect(L.onRoad).toBe(false);
    expect(L.crossing).toBe(e.crossing);
    expect(route.cr.onRoad).toBe(0);
  });

  it('T-O3: setOutdoorHold refuses a walker on the roadway; it continues and a retry after clearing succeeds', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    instrument(w, allow);
    const [L] = placeUnit(w, route, [{ pi: K, s: 0.3 }]) as [Pedestrian];
    run(w, 30 * 30, () => L.s >= 3);
    expect(w.ps.setOutdoorHold(L.id)).toBe(false);
    expect(L.state).not.toBe('held');
    expect(L.path).toBe(route.path);
    // a stale cache cannot hide physical presence either (N1-type state)
    const saved = [L.onRoad, L.crossOk] as const;
    L.onRoad = false;
    L.crossOk = false;
    expect(w.ps.setOutdoorHold(L.id)).toBe(false);
    [L.onRoad, L.crossOk] = saved;
    const s0 = L.s;
    tick(w);
    expect(L.s).toBeGreaterThan(s0);
    // authorized at the curb (not yet on the tarmac) is refused too
    run(w, 30 * 30, () => {
      if (L.pi === K && L.s < route.roadOut) expect(w.ps.setOutdoorHold(L.id)).toBe(false);
      return L.pi > K || L.s >= route.roadOut;
    });
    expect(L.onRoad).toBe(false);
    expect(w.ps.setOutdoorHold(L.id)).toBe(true);
    expect(L.state).toBe('held');
    expect(L.onRoad).toBe(false);
  });

  /**
   * T-O4 (audit C4: runtime, replacing the source-text scan). The consumers of the occupancy cache are the
   * recount (T-O1: published = Σ caches = Σ occ for movers), groupWait (T-O4a) and F-CLEAR (T-O4b).
   */
  it('T-O4a: groupWait reads the cache: a leader on the roadway never waits for a lagging member; before the curb the same lag stops it', () => {
    const w = rigWorld();
    const ps = w.ps;
    const P = ps as any;
    const route = crossingRoute(ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    instrument(w, allow);
    const [L, F] = placeUnit(w, route, [
      { pi: K - 1, s: 3.0 },
      { pi: K - 1, s: 0.5 },
    ]) as [Pedestrian, Pedestrian];
    // the member is kept 6 m behind the leader (more than groupWait's 3.5 m stop threshold)
    const lag = () => {
      F.progress = Math.max(0, route.cum[L.pi]! + L.s - 6);
    };
    // control, off the roadway: the leader stands still for the member
    for (let i = 0; i < 90; i++) {
      lag();
      tick(w);
    }
    expect(L.onRoad).toBe(false);
    expect(P.groupWait(L)).toBe(0);
    expect(L.v).toBeLessThan(0.02);
    expect(L.pi).toBe(K - 1);
    // on the roadway: the same lag never slows it, and it clears the road. It starts at the curb (s = 0.3), so the
    // first ticks are counted only by its walk decision (occ: crossOk, s ≤ ROAD_EDGE): groupWait must read the
    // occupancy cache, not the walker's position on the tarmac
    putOn(w, L, route.path, route.cum, K, 0.3);
    let ticksOn = 0;
    let atCurbCounted = 0;
    let stalled = 0;
    let prev = L.s;
    run(w, 30 * 10, () => !L.onRoad && L.pi > K - 1 && ticksOn > 0, () => {
      lag();
      if (L.onRoad) {
        ticksOn++;
        if (L.pi === K && L.s <= ROAD_EDGE) atCurbCounted++;
        expect(P.groupWait(L)).toBe(1);
        if (ticksOn > 15 && L.v < 0.5) stalled++;
        expect(L.pi > K || L.s >= prev).toBe(true);
        prev = L.s;
      }
    });
    expect(ticksOn).toBeGreaterThan(30);
    expect(atCurbCounted).toBeGreaterThan(0);
    expect(stalled).toBe(0);
    expect(L.pi > K || L.s >= route.roadOut).toBe(true);
  });

  it('T-O4b: F-CLEAR carries an on-road follower across behind a promoted leader', () => {
    // instrumented (T-E3 scenario): L and F2 on the road, F1 pinned at the curb; L removed → F1 leads from behind
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    instrument(w, allow);
    const [L, F1, F2] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian, Pedestrian];
    const p1 = pin(F1, route, 0.1);
    run(w, 30 * 30, () => F2.crossOk && F2.s >= 3, p1);
    allow.v = 1;
    w.ps.reconcileCitizenAtBuilding(L.id, L.home, 'inside');
    expect(F1.slot).toBe(0);
    expect(F2.slot).toBe(1);
    expect(F2.progress).toBeGreaterThan(F1.progress + 2);
    let prev = F2.progress;
    let stoppedOnRoad = 0;
    run(w, 30 * 30, () => !F2.onRoad, () => {
      p1();
      expect(F2.progress).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = F2.progress;
      if (F2.onRoad && F2.v < 0.02) stoppedOnRoad++;
    });
    expect(F2.s).toBeGreaterThanOrEqual(route.roadOut);
    expect(F2.s).toBeLessThanOrEqual(route.roadOut + CLEAR_PAD + 0.02 + 1e-9);
    expect(stoppedOnRoad).toBeLessThan(5);
    // it then waits there, off the roadway, without being pulled back
    for (let i = 0; i < 60; i++) {
      p1();
      tick(w);
      expect(F2.onRoad).toBe(false);
      expect(F2.progress).toBeGreaterThanOrEqual(prev - 1e-9);
    }
  });

  it('C5 sensitivity: the ground truth flags a body left on the tarmac, a cache cleared early and a missing count', () => {
    // (1) frozen legacy mode, where the watchdog snap is unchanged: the route state jumps past the crossing while
    //     the rendered body stays mid-road. The independent x/z check sees it; route state alone does not.
    const lw = rigWorld();
    lw.ps.detachCityLife();
    const lroute = crossingRoute(lw.ps.net, false);
    instrument(lw, { v: 0 });
    const [LL] = placeUnit(lw, lroute, [{ pi: K, s: 0.3 }]) as [Pedestrian];
    run(lw, 30 * 30, () => LL.s >= 3);
    LL.v0 = 0;
    LL.v = 0;
    LL.stuck = 40;
    tick(lw);
    expect(LL.pi).toBe(K + 1);
    expect(physOn(lw.ps, LL)).toBe(-1);
    expect(xzOn(lw.ps, LL)).toBe(lroute.cr.id);
    expect(groundTruth(lw.ps).out.some((m) => m.includes(`ped ${LL.id} `) && m.includes('not counted'))).toBe(true);

    // (2) and (3) CityLife: a walker mid-crossing
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    instrument(w, { v: 0 });
    const [L] = placeUnit(w, route, [{ pi: K, s: 0.3 }]) as [Pedestrian];
    run(w, 30 * 30, () => L.s >= 3);
    expect(groundTruth(w.ps).out).toEqual([]);
    // (2) the cache cleared too early (body and route state still on the roadway)
    L.onRoad = false;
    const early = groundTruth(w.ps).out;
    expect(early.some((m) => m.includes(`ped ${L.id} `) && m.includes('not counted'))).toBe(true);
    expect(early.some((m) => m.includes('Σ walker caches'))).toBe(true);
    L.onRoad = true;
    // (3) the walker is there but missing from the count traffic reads
    route.cr.onRoad--;
    const missing = groundTruth(w.ps).out;
    expect(missing.some((m) => m.includes('by rendered position'))).toBe(true);
    expect(missing.some((m) => m.includes('Σ walker caches'))).toBe(true);
    route.cr.onRoad++;
    expect(groundTruth(w.ps).out).toEqual([]);
  });
});

describe('8D.3a · unit size, reservations, legacy', () => {
  it(`asserts the CityLife unit maximum of ${MAX_UNIT} members at group formation`, () => {
    const w = rigWorld();
    const ids = w.ps.peds.filter((q) => q.agent === 'resident' && q.group < 0).slice(0, MAX_UNIT + 1).map((q) => q.id);
    expect(() => (w.ps as any).makeGroup(ids)).toThrow(/MAX_UNIT/);
    expect(() => (w.ps as any).makeGroup(ids.slice(0, MAX_UNIT))).not.toThrow();
  });

  /**
   * F6 (audit C4: behavioral, replacing the call-count assertion). A monitor on BuildingRegistry.releaseArrival
   * checks every release as it happens: some citizen still holds a matching reservation for that building, the
   * pending count is positive (the registry's clamp at 0 never hides an extra release), and the pending count
   * equals the number of holders (conservation). Drift is checked every tick, through rollback, normal
   * running, repeated release attempts and dispose. The same monitor must flag deliberately invalid releases.
   */
  it('F6: reservations are released only against a matching reservation, never twice, and stay conserved', () => {
    const w = world('harbor', 4, 0.6, 9.0, 2, 'clear', true, true, { cityLife: true });
    const cl = (w.sim as any).cityLife;
    const reg = cl.buildingRegistry;
    let citizens = cl.citizens.citizens as { reservedBuildingId: number }[];
    const holders = (b: number) => citizens.reduce((n, c) => n + (c.reservedBuildingId === b ? 1 : 0), 0);
    const drift = () => {
      const want = new Map<number, number>();
      for (const c of citizens) if (c.reservedBuildingId >= 0) want.set(c.reservedBuildingId, (want.get(c.reservedBuildingId) ?? 0) + 1);
      let d = 0;
      for (let b = 0; b < reg.pendingArrivals.length; b++) d += Math.abs(reg.pendingArrivals[b] - (want.get(b) ?? 0));
      return d;
    };
    const bad: string[] = [];
    let releases = 0;
    const origRelease = reg.releaseArrival.bind(reg);
    reg.releaseArrival = (b: number, n = 1) => {
      releases++;
      const pending = reg.pendingArrivals[b] as number;
      const h = holders(b);
      if (h < n) bad.push(`release of ${n} at building ${b} with ${h} matching reservation(s)`);
      if (pending < n) bad.push(`release of ${n} at building ${b} with only ${pending} pending (clamp would hide it)`);
      if (pending !== h) bad.push(`building ${b}: ${pending} pending ≠ ${h} holders at release`);
      origRelease(b, n);
    };
    const step = (n: number) => {
      for (let t = 0; t < n; t++) {
        w.sim.step();
        const d = drift();
        if (d !== 0) bad.push(`tick drift ${d}`);
      }
    };
    // rollback: every dispatch fails for 20 game minutes, so every reservation made is rolled back
    const fail = vi.spyOn(w.ps, 'dispatchCitizenTrip').mockReturnValue(false);
    step(600);
    expect(fail).toHaveBeenCalled();
    const rolledBack = releases;
    expect(rolledBack).toBeGreaterThan(0);
    expect(citizens.every((c) => c.reservedBuildingId < 0)).toBe(true);
    fail.mockRestore();
    step(900);
    // repeated release attempts on live reservations: the first releases, every repeat is a no-op
    const held = citizens.filter((c) => c.reservedBuildingId >= 0);
    expect(held.length).toBeGreaterThan(0);
    const total = () => Array.from(reg.pendingArrivals as Uint16Array).reduce((x, y) => x + y, 0);
    const c0 = held[0]!;
    const b0 = c0.reservedBuildingId;
    const before = total();
    const r0 = releases;
    for (let k = 0; k < 3; k++) cl.releaseReservationIfAny(c0);
    expect(releases - r0).toBe(1);
    expect(total()).toBe(before - 1);
    expect(reg.pendingArrivals[b0]).toBe(holders(b0));
    expect(drift()).toBe(0);
    // dispose: everything still held is released exactly once
    const snapshot = citizens.slice();
    const stillHeld = snapshot.filter((c) => c.reservedBuildingId >= 0).length;
    citizens = snapshot; // dispose empties the live array after releasing
    const r1 = releases;
    cl.dispose();
    cl.dispose(); // a second dispose releases nothing
    expect(releases - r1).toBe(stillHeld);
    expect(snapshot.every((c) => c.reservedBuildingId < 0)).toBe(true);
    expect(total()).toBe(0);
    expect(bad).toEqual([]);

    // sensitivity: the same monitor flags a release with no matching reservation, and a double release
    // that leaves the holder's record in place (the counts stop matching)
    const w2 = world('harbor', 4, 0.6, 9.0, 2, 'clear', true, true, { cityLife: true });
    const cl2 = (w2.sim as any).cityLife;
    const reg2 = cl2.buildingRegistry;
    citizens = cl2.citizens.citizens;
    const orig2 = reg2.releaseArrival.bind(reg2);
    const bad2: string[] = [];
    reg2.releaseArrival = (b: number, n = 1) => {
      const pending = reg2.pendingArrivals[b] as number;
      const h = holders(b);
      if (h < n) bad2.push('no matching reservation');
      if (pending !== h) bad2.push('pending ≠ holders');
      orig2(b, n);
    };
    const [x, y] = citizens.filter((c) => c.reservedBuildingId < 0) as { reservedBuildingId: number }[];
    const b = 0;
    reg2.releaseArrival(b, 1); // invalid: nobody holds a reservation there
    expect(bad2).toContain('no matching reservation');
    bad2.length = 0;
    expect(reg2.reserveArrival(b, 1) && reg2.reserveArrival(b, 1)).toBe(true);
    x!.reservedBuildingId = b;
    y!.reservedBuildingId = b;
    cl2.releaseReservationIfAny(x); // valid
    expect(bad2).toEqual([]);
    const drift2 = () => {
      let d = 0;
      for (let k = 0; k < reg2.pendingArrivals.length; k++) d += Math.abs(reg2.pendingArrivals[k] - holders(k));
      return d;
    };
    expect(drift2()).toBe(0);
    reg2.releaseArrival(b, 1); // invalid double release behind y's back: y still believes it holds a slot
    expect(reg2.pendingArrivals[b]).toBe(0);
    expect(holders(b)).toBe(1);
    expect(drift2()).toBe(1); // conservation broken: the per-tick drift check of the main run catches it
    reg2.releaseArrival(b, 1); // and a further repeat is flagged at the call (nothing pending, clamp would hide it)
    expect(bad2).toContain('pending ≠ holders');
  });

  it('legacy {cityLife:false}: none of the substrate runs (pedTick, tokens, lastZeroTick untouched)', () => {
    const w = world('harbor', 4, 0.6, 7.5, 2, 'clear', true, true, { cityLife: false });
    for (let t = 0; t < 900; t++) w.sim.step();
    expect(w.ps.pedTick).toBe(0);
    expect(w.ps.peds.every((p) => p.crossCr === -1 && p.crossIdx === -1 && p.crossAuthTick === -1)).toBe(true);
    expect(w.ps.net.crossings.every((c) => c.lastZeroTick === -1)).toBe(true);
    expect(w.ps.stats.crossingsStarted).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------------------------------------ audit C1

/** A bare pedestrian system on generated geometry (the constructor runs the C1 assertion). */
function buildPs(seed: string, n: number, venues: boolean): PedestrianSystem {
  const cfg = cloneConfig();
  cfg.city.blocksX = cfg.city.blocksZ = n;
  cfg.city.seed = seed;
  const city = generateCity(cfg.city);
  const tr = new TrafficSystem(city, { incidents: false, dynamics: true });
  return new PedestrianSystem(city, tr, { population: 0.3, connectPublicVenues: venues });
}

const bandCentre = (c: Crossing) => ({ x: (c.band.x0 + c.band.x1) / 2, z: (c.band.z0 + c.band.z1) / 2 });

describe('8D.3a · C1 crossing geometry assertions', () => {
  it('generated geometry satisfies A1/A2 across sizes, seeds and both network variants (asserted at construction)', () => {
    const assert = vi.spyOn(PedestrianSystem.prototype as any, 'assertCrossingGeometry');
    let builds = 0;
    let minLen = Infinity;
    let stops = 0;
    for (const n of [2, 3, 4, 6, 8]) {
      for (const seed of ['harbor', 'occ-0', 'golden']) {
        for (const venues of [false, true]) {
          const ps = buildPs(seed, n, venues);
          builds++;
          expect(ps.net.crossings.length).toBeGreaterThan(0);
          for (const c of ps.net.crossings) minLen = Math.min(minLen, ps.net.edges[c.edge]!.len);
          stops += (ps as any).stops.size;
        }
      }
    }
    expect(assert).toHaveBeenCalledTimes(builds);
    assert.mockRestore();
    expect(minLen).toBeGreaterThan(2 * ROAD_EDGE + AUTH_S);
    expect(stops).toBeGreaterThan(0);
  }, 300_000);

  it('rejects every violation class it guards (white-box: geometry mutated, then restored)', () => {
    const ps = buildPs('harbor', 3, true);
    const P = ps as any;
    const net = ps.net;
    const cr = net.crossings[0]!;
    const mid = bandCentre(cr);
    const assert = () => P.assertCrossingGeometry();
    const rejects = (re: RegExp, mutate: () => () => void) => {
      const restore = mutate();
      try {
        expect(assert).toThrow(re);
      } finally {
        restore();
      }
      expect(assert).not.toThrow();
    };
    const moveTo = (o: { x: number; z: number }, x: number, z: number) => () => {
      const [x0, z0] = [o.x, o.z];
      o.x = x;
      o.z = z;
      return () => {
        o.x = x0;
        o.z = z0;
      };
    };
    expect(assert).not.toThrow();
    const b = ps.city.buildings.find((q) => (net.doorNode[q.id] ?? -1) >= 0 && (net.doorFoot[q.id] ?? -1) >= 0)!;
    rejects(/building \d+ door at .* crossing \d+'s roadway/, moveTo(b.door, mid.x, mid.z));
    rejects(/building \d+ door node at .* crossing \d+'s roadway/, moveTo(net.nodes[net.doorNode[b.id]!]!, mid.x, mid.z));
    rejects(/building \d+ door foot at .* crossing \d+'s roadway/, moveTo(net.nodes[net.doorFoot[b.id]!]!, mid.x, mid.z));
    if (net.seats.length > 0) rejects(/seat \d+ at .* crossing \d+'s roadway/, moveTo(net.seats[0]!, mid.x, mid.z));
    if (net.spots.length > 0) rejects(/spot \d+ at .* crossing \d+'s roadway/, moveTo(net.spots[0]!, mid.x, mid.z));
    const st = [...P.stops.values()][0] as { places: { x: number; z: number; hx: number; hz: number }[]; acc: { ex: number; ez: number } };
    expect(st).toBeDefined();
    rejects(/bus stop \d+ place \d+ at .* crossing \d+'s roadway/, () => {
      st.places.push({ x: mid.x, z: mid.z, hx: 1, hz: 0 });
      return () => void st.places.pop();
    });
    rejects(/bus stop \d+ curb at .* crossing \d+'s roadway/, () => {
      const [x0, z0] = [st.acc.ex, st.acc.ez];
      st.acc.ex = mid.x;
      st.acc.ez = mid.z;
      return () => {
        st.acc.ex = x0;
        st.acc.ez = z0;
      };
    });
    // a parked vehicle whose door would open onto the zebra: a slot 4 m (along its lane) from the band centre
    const slot = ps.traffic!.net.slots[0]!;
    const h = { x: 0, z: 0, hx: 0, hz: 0 };
    ps.traffic!.net.pointAt(slot.lane, slot.s, h);
    const off = { x: mid.x - h.hx * 4, z: mid.z - h.hz * 4 };
    rejects(/slot \d+ \((park|bus)\): a vehicle door point at .* crossing \d+'s roadway/, moveTo(slot, off.x, off.z));
    // A2: too short, skewed, or an end node too near its curb
    const e = net.edges[cr.edge]!;
    rejects(/len 4\.050 ≤ 2·ROAD_EDGE \+ AUTH_S/, () => {
      const len = e.len;
      e.len = 2 * ROAD_EDGE + AUTH_S;
      return () => void (e.len = len);
    });
    rejects(/not perpendicular to its road/, () => {
      const [dx, dz] = [e.dx, e.dz];
      if (cr.roadAxis === 0) e.dx = 0.05;
      else e.dz = 0.05;
      return () => {
        e.dx = dx;
        e.dz = dz;
      };
    });
    rejects(/end node \d+ is 1\.000 m from the curb \(< ROAD_EDGE\)/, () => {
      const N = net.nodes[e.a]!;
      const lo = cr.roadAxis === 0 ? cr.band.z0 : cr.band.x0;
      const hi = cr.roadAxis === 0 ? cr.band.z1 : cr.band.x1;
      const across = cr.roadAxis === 0 ? N.z : N.x;
      const to = across <= lo ? lo - 1 : hi + 1;
      return cr.roadAxis === 0 ? moveTo(N, N.x, to)() : moveTo(N, to, N.z)();
    });
  });

  it('appearAt (event crews, vehicle and bus doors) refuses a crossing roadway in CityLife; frozen legacy is not asserted', () => {
    const w = rigWorld();
    const P = w.ps as any;
    const cr = w.ps.net.crossings[0]!;
    const mid = bandCentre(cr);
    const q = w.ps.peds.find((p) => p.agent === 'resident' && p.building >= 0 && p.group < 0)!;
    const home = q.building;
    expect(() => P.appearAt(q, mid.x, mid.z, 0, 1, 0)).toThrow(/appearAt: ped \d+ would appear at .* on crossing \d+'s roadway/);
    expect(q.building).toBe(home); // refused before any change
    w.ps.detachCityLife();
    expect(() => P.appearAt(q, mid.x, mid.z, 0, 1, 0)).not.toThrow();
  });
});

// ------------------------------------------------------------------------------------------------ audit C2

/** startTrip with the router returning `path` (a new array), so the new route's crossing index is known. */
function startTripOn(w: W, q: Pedestrian, ids: number[], path: number[]): number {
  const spy = vi.spyOn(w.ps.net, 'route').mockReturnValueOnce(path);
  const r = (w.ps as any).startTrip(q, ids, 'park', { kind: 'enter', building: q.home });
  spy.mockRestore();
  return r;
}
const token = (q: Pedestrian) => [q.crossCr, q.crossIdx, q.crossAuthTick];

describe('8D.3a · C2 crossing tokens and new trips', () => {
  it('a new trip clears a stale grant, even on a route that crosses the same crossing at the same index', () => {
    const w = rigWorld();
    const ps = w.ps;
    const route = crossingRoute(ps.net, false);
    const cr = route.cr;
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L] = placeUnit(w, route, [{ pi: K, s: 0.0 }]) as [Pedestrian];
    // a second walker pinned mid-road keeps c counted throughout, so L's old grant never lapses on its own
    const [keeper] = placeUnit(w, route, [{ pi: K, s: 5.0 }], 3) as [Pedestrian];
    const keep = pin(keeper, route, 5.0);
    run(w, 30 * 30, () => L.pi > K, keep);
    const a = L.crossAuthTick;
    expect(token(L)).toEqual([cr.id, K, a]);
    expect(cr.lastZeroTick).toBeLessThan(a);
    expect(ps.tokenValid(L, cr, K)).toBe(true); // the hazard: an old grant still valid by the crossing alone
    // new trip: same nodes, a new path array, so the crossing is again at index K
    const fresh = [...route.path];
    expect(startTripOn(w, L, [L.id], fresh)).toBe(0); // outdoors: nobody went out
    expect(L.path).toBe(fresh);
    expect(token(L)).toEqual([-1, -1, -1]);
    expect(ps.tokenValid(L, cr, K)).toBe(false);
    // walk it up to the same crossing again with walk decisions refused: it must ask canStart and wait at the curb
    putOn(w, L, fresh, route.cum, K - 1, route.cum[K]! - route.cum[K - 1]! - 1.0);
    allow.v = 1;
    const n0 = ins.log.length;
    run(w, 30 * 20, () => ins.log.slice(n0).some((l) => l.id === L.id), keep);
    for (let i = 0; i < 60; i++) {
      keep();
      tick(w);
    }
    const mine = ins.log.slice(n0).filter((l) => l.id === L.id);
    expect(mine.length).toBeGreaterThan(30);
    expect(mine.every((l) => !l.inherited && l.canStartCalled && l.r === 1)).toBe(true);
    expect(L.crossOk).toBe(false);
    expect(L.pi).toBe(K);
    expect(L.s).toBeLessThanOrEqual(WAIT_S + 1e-9);
    expect(cr.lastZeroTick).toBeLessThan(a); // c never emptied: only the clear stopped the inheritance
    // control: with the old grant put back, the very next decision inherits it without asking canStart
    L.crossCr = cr.id;
    L.crossIdx = K;
    L.crossAuthTick = a;
    keep();
    tick(w);
    expect(L.crossOk).toBe(true);
    expect(ins.log.filter((l) => l.id === L.id).at(-1)).toMatchObject({ inherited: true, canStartCalled: false, r: 0 });
  });

  it('a walker occupying a crossing is not given a new trip: refused with no side effects, it clears under its grant', () => {
    const w = rigWorld();
    const ps = w.ps;
    const route = crossingRoute(ps.net, false);
    const cr = route.cr;
    const allow = { v: 0 as 0 | 1 | 2 };
    instrument(w, allow);
    const [L, F] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian];
    run(w, 30 * 30, () => L.s >= 5 && F.onRoad);
    const route0 = vi.spyOn(ps.net, 'route');
    const before = [L, F].map((q) => ({ path: q.path, pi: q.pi, s: q.s, ok: q.crossOk, on: q.onRoad, tok: token(q), group: q.group, local: q.local }));
    const same = () => [L, F].map((q) => ({ path: q.path, pi: q.pi, s: q.s, ok: q.crossOk, on: q.onRoad, tok: token(q), group: q.group, local: q.local }));
    expect((ps as any).startTrip(L, [L.id], 'park', { kind: 'enter', building: L.home })).toBe(0); // leader leaving alone
    expect((ps as any).startTrip(F, [F.id], 'park', { kind: 'enter', building: F.home })).toBe(0); // follower leaving alone
    expect((ps as any).startTrip(L, [L.id, F.id], 'park', { kind: 'enter', building: L.home })).toBe(0); // the unit
    expect(route0).not.toHaveBeenCalled(); // refused before any routing or mutation
    route0.mockRestore();
    expect(same()).toEqual(before);
    // both stay counted and finish crossing; c is published non-empty while either is on the roadway
    allow.v = 1;
    run(w, 30 * 20, () => L.pi > K && !F.onRoad, () => {
      const on = [L, F].filter((q) => physOn(ps, q) === cr.id || xzOn(ps, q) === cr.id).length;
      expect(cr.onRoad).toBeGreaterThanOrEqual(on);
    });
    // control: once off the roadway the same leader is given its new trip
    const fresh = [...route.path];
    startTripOn(w, L, [L.id], fresh);
    expect(L.path).toBe(fresh);
  });

  it('a group member starting a new trip: its copy of the grant is cleared, the rest of the unit keeps it', () => {
    const w = rigWorld();
    const ps = w.ps;
    const route = crossingRoute(ps.net, false);
    const cr = route.cr;
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F1, F2] = placeUnit(w, route, [
      { pi: K, s: 0.0 },
      { pi: K - 1, s: route.cum[K]! - route.cum[K - 1]! - 0.6 },
      { pi: K - 1, s: route.cum[K]! - route.cum[K - 1]! - 1.5 },
    ]) as [Pedestrian, Pedestrian, Pedestrian];
    const hold = () => {
      pin(F1, route, -0.5)();
      pin(F2, route, -2.5)();
    };
    run(w, 30 * 30, () => L.crossOk && L.s >= 3, hold);
    const a = L.crossAuthTick;
    expect(token(L)).toEqual([cr.id, K, a]);
    // F1 leaves on a new trip whose route crosses c at the same index (a copy is adopted on leaving, then cleared)
    const fresh = [...route.path];
    startTripOn(w, F1, [F1.id], fresh);
    expect(F1.group).toBe(-1);
    expect(token(F1)).toEqual([-1, -1, -1]);
    expect(token(L)).toEqual([cr.id, K, a]); // the unit's grant is untouched
    expect(F2.group).toBe(L.group);
    // walk decisions refused from here: the unit's member still inherits, the leaver must ask and wait
    allow.v = 1;
    putOn(w, F1, fresh, route.cum, K - 1, route.cum[K]! - route.cum[K - 1]! - 0.6);
    const n0 = ins.log.length;
    run(w, 30 * 20, () => F2.crossOk && ins.log.slice(n0).some((l) => l.id === F1.id));
    for (let i = 0; i < 30; i++) tick(w);
    expect(ins.firstAuth(F2.id)).toMatchObject({ inherited: true, canStartCalled: false });
    const f1 = ins.log.slice(n0).filter((l) => l.id === F1.id);
    expect(f1.length).toBeGreaterThan(0);
    expect(f1.every((l) => !l.inherited && l.canStartCalled && l.r === 1)).toBe(true);
    expect(F1.crossOk).toBe(false);
    expect(F1.pi === K && F1.s <= WAIT_S + 1e-9).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ audit C3

/** A rig world running the frozen legacy pedestrian code until attachCityLife is called again. */
function legacyRig(): W {
  const w = rigWorld();
  w.ps.detachCityLife();
  return w;
}

describe('8D.3a · C3 attachCityLife re-derives occupancy', () => {
  it('a legacy follower at the curb counted only through leaderCommitted is re-derived to occ; the crossing stays counted', () => {
    const w = legacyRig();
    const ps = w.ps;
    const route = crossingRoute(ps.net, false);
    const cr = route.cr;
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F] = placeUnit(w, route, [
      { pi: K, s: 0.3 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian];
    const atCurb = pin(F, route, 0.5);
    run(w, 30 * 20, () => L.crossOk && L.s >= 4, atCurb);
    // the legacy cache: F counted at the curb, without a walk decision of its own
    expect(F.s).toBeLessThanOrEqual(ROAD_EDGE);
    expect(F.crossOk).toBe(false);
    expect(F.onRoad).toBe(true);
    expect(cr.onRoad).toBe(2);
    ps.attachCityLife(noopSink);
    expect(F.onRoad).toBe(false);
    expect(F.onRoad).toBe(occ(F, edgeOf(ps, F)!));
    expect(L.onRoad).toBe(true);
    expect(cr.onRoad).toBe(1); // L: the crossing is not considered empty
    expect(groundTruth(ps).out).toEqual([]);
    // F now decides for itself: refused, it waits at the curb and never steps onto the roadway
    allow.v = 1;
    const bad: string[] = [];
    for (let i = 0; i < 120; i++) {
      tick(w);
      groundTruth(ps, bad, `t+${i}: `);
      if (F.pi === K && F.s > ROAD_EDGE) bad.push(`t+${i}: F entered the roadway`);
    }
    expect(bad).toEqual([]);
    const fLog = ins.log.filter((l) => l.id === F.id);
    expect(fLog.length).toBeGreaterThan(0);
    expect(fLog.every((l) => !l.inherited && l.canStartCalled && l.r === 1)).toBe(true);
  });

  it('legacy walkers physically on the tarmac stay counted; a follower without its own decision is authorized to clear (no reattach deadlock)', () => {
    const scene = () => {
      const w = legacyRig();
      const ps = w.ps;
      const route = crossingRoute(ps.net, false);
      const allow = { v: 0 as 0 | 1 | 2 };
      instrument(w, allow);
      const [L, F] = placeUnit(w, route, [
        { pi: K, s: 6.0 },
        { pi: K, s: 4.0 },
      ]) as [Pedestrian, Pedestrian];
      tick(w);
      return { w, ps, route, allow, L, F };
    };
    const { w, ps, route, allow, L, F } = scene();
    expect(L.crossOk && L.onRoad).toBe(true);
    expect(F.crossOk).toBe(false); // legacy followers never decide for themselves
    expect(F.onRoad).toBe(true);
    ps.attachCityLife(noopSink);
    expect(F.crossOk).toBe(true);
    expect(F.onRoad).toBe(true);
    expect(route.cr.onRoad).toBe(2);
    expect(groundTruth(ps).out).toEqual([]);
    // the leader goes; F is promoted (single-member disband) while drivers starve (canStart → 2)
    allow.v = 2;
    ps.reconcileCitizenAtBuilding(L.id, L.home, 'inside');
    expect(F.group).toBe(-1);
    const bad: string[] = [];
    let ticks = 0;
    while (F.onRoad || xzOn(ps, F) >= 0) {
      tick(w);
      ticks++;
      if (ticks > 20 && F.onRoad && F.v < 0.3) bad.push(`t${ticks}: promoted walker stalled on the roadway (v ${F.v.toFixed(2)})`);
      groundTruth(ps, bad, `t${ticks}: `);
      if (ticks > 30 * 10) throw new Error('promoted walker did not clear the roadway in 10 s');
    }
    expect(bad).toEqual([]);
    expect(F.pi > K || F.s >= route.roadOut).toBe(true);

    // control: without the authorization to clear (the pre-C3 state), the same promoted walker parks on the tarmac
    const c = scene();
    c.ps.attachCityLife(noopSink);
    c.F.crossOk = false;
    c.allow.v = 2;
    c.ps.reconcileCitizenAtBuilding(c.L.id, c.L.home, 'inside');
    for (let i = 0; i < 90; i++) tick(c.w);
    expect(c.F.pi).toBe(K);
    expect(c.F.s).toBeGreaterThan(ROAD_EDGE);
    expect(c.F.v).toBeLessThan(0.02);
    expect(c.F.state).toBe('waiting');
  });

  it('legacy walkers just beyond the crossing, and stale legacy caches, are not counted after attach', () => {
    const w = legacyRig();
    const ps = w.ps;
    const route = crossingRoute(ps.net, false);
    instrument(w, { v: 0 });
    const [A] = placeUnit(w, route, [{ pi: K, s: route.roadOut + 0.05 }]) as [Pedestrian];
    const [B] = placeUnit(w, route, [{ pi: K + 1, s: 0.5 }], 3) as [Pedestrian];
    // stale caches claiming the crossing (the attach must not trust them)
    for (const q of [A, B]) {
      q.crossOk = true;
      q.onRoad = true;
      q.crossing = route.cr.id;
    }
    route.cr.onRoad = 2;
    ps.attachCityLife(noopSink);
    expect(A.onRoad).toBe(false);
    expect(B.onRoad).toBe(false);
    expect(xzOn(ps, A)).toBe(-1);
    expect(xzOn(ps, B)).toBe(-1);
    expect(route.cr.onRoad).toBe(0);
    expect(groundTruth(ps).out).toEqual([]);
  });

  it('a group follower promoted after attach keeps its occupancy; the curb member decides for itself', () => {
    const w = legacyRig();
    const ps = w.ps;
    const route = crossingRoute(ps.net, false);
    const cr = route.cr;
    const allow = { v: 0 as 0 | 1 | 2 };
    const ins = instrument(w, allow);
    const [L, F1, F2] = placeUnit(w, route, [
      { pi: K, s: 6.0 },
      { pi: K, s: 4.5 },
      { pi: K, s: 0.0 },
    ]) as [Pedestrian, Pedestrian, Pedestrian];
    const atCurb = pin(F2, route, 0.5);
    atCurb();
    tick(w);
    expect(F2.onRoad).toBe(true); // legacy: leaderCommitted
    ps.attachCityLife(noopSink);
    expect([L.onRoad, F1.onRoad, F2.onRoad]).toEqual([true, true, false]);
    expect(cr.onRoad).toBe(2);
    allow.v = 1;
    ps.reconcileCitizenAtBuilding(L.id, L.home, 'inside');
    expect(F1.slot).toBe(0);
    expect(F2.slot).toBe(1);
    expect(token(F1)).toEqual([-1, -1, -1]); // nothing to inherit: legacy issued no grant
    const bad: string[] = [];
    for (let i = 0; i < 30 * 8; i++) {
      tick(w);
      groundTruth(ps, bad, `t+${i}: `);
      if (F2.pi === K && F2.s > ROAD_EDGE) bad.push(`t+${i}: F2 entered the roadway`);
    }
    expect(bad).toEqual([]);
    expect(F1.pi > K || F1.s >= route.roadOut).toBe(true);
    expect(F1.onRoad).toBe(false);
    const f2 = ins.log.filter((l) => l.id === F2.id);
    expect(f2.length).toBeGreaterThan(0);
    expect(f2.every((l) => !l.inherited && l.r === 1)).toBe(true);
    expect(F2.crossOk).toBe(false);
  });

  it('attaching at any moment of real legacy foot and vehicle traffic never publishes a crossing as emptier than its occupants', () => {
    const w = rigWorld('harbor', 4, 8.0);
    const ps = w.ps;
    ps.detachCityLife();
    const bad: string[] = [];
    let attaches = 0;
    let occupied = 0;
    let changed = 0;
    for (let t = 1; t <= 30 * 60 * 3; t++) {
      tick(w);
      if (t % 45 !== 0) continue;
      const before = ps.peds.map((p) => p.onRoad);
      ps.attachCityLife(noopSink);
      attaches++;
      const g = groundTruth(ps, bad, `t${t}: `);
      if (g.physMax > 0) occupied++;
      changed += ps.peds.filter((p, i) => p.onRoad !== before[i]).length;
      for (let k = 0; k < ps.activeOutdoorCount; k++) {
        const p = ps.peds[ps.activeOutdoorIds[k]!]!;
        const e = edgeOf(ps, p);
        if (e && p.onRoad !== occ(p, e)) bad.push(`t${t}: ped ${p.id} onRoad ≠ occ after attach`);
      }
      ps.detachCityLife();
    }
    expect(bad.slice(0, 20)).toEqual([]);
    expect(attaches).toBe(120);
    expect(occupied).toBeGreaterThan(0);
    console.info(`C3 sweep: ${attaches} attaches, ${occupied} with someone on a roadway, ${changed} legacy caches re-derived`);
  }, 300_000);
});

// ------------------------------------------------------------------------------------------------ D6

/**
 * D6 (found by the audit C5 ground truth; outside C1–C5). A watchdog rescue snaps a walker stuck mid-crossing to
 * s = len, but the body (x, z) was placed before the snap. nextEdge then projects that stale mid-road position
 * onto the next sidewalk edge (lat ≈ −11 m) and the walker drifts back over the road surface for seconds while
 * route state, and so the traffic count, say it has crossed. CityLife fix: place the body at the snapped s.
 */
describe('8D.3a · D6 watchdog rescue mid-crossing', () => {
  const rescueMidCrossing = (w: W) => {
    const route = crossingRoute(w.ps.net, false);
    instrument(w, { v: 0 });
    const [L] = placeUnit(w, route, [{ pi: K, s: 0.3 }]) as [Pedestrian];
    run(w, 30 * 30, () => L.s >= 3);
    const at = { x: L.x, z: L.z };
    expect(xzOn(w.ps, L)).toBe(route.cr.id);
    let rescued = 0;
    w.ps.onRescue = () => rescued++;
    L.v0 = 0;
    L.v = 0;
    L.stuck = 40;
    tick(w);
    expect(rescued).toBe(1);
    expect(L.pi).toBe(K + 1); // route state: across
    expect(physOn(w.ps, L)).toBe(-1);
    L.v0 = L.baseV0;
    return { route, L, at };
  };

  it('CityLife: the body moves with the snap; route state, rendered position and the traffic count agree throughout', () => {
    const w = rigWorld();
    const { route, L } = rescueMidCrossing(w);
    // the body is where the route state says: on the sidewalk edge just past the far node, not on the road
    const e = edgeOf(w.ps, L)!;
    const A = w.ps.net.nodes[L.path[L.pi]!]!;
    const rev = e.a !== A.id;
    const dx = rev ? -e.dx : e.dx;
    const dz = rev ? -e.dz : e.dz;
    expect(Math.hypot(L.x - (A.x + dx * L.s + e.nx * L.lat), L.z - (A.z + dz * L.s + e.nz * L.lat))).toBeLessThan(1e-9);
    expect(Math.abs(L.lat)).toBeLessThan(1.5);
    expect(xzOn(w.ps, L)).toBe(-1);
    expect(L.onRoad).toBe(false);
    expect(route.cr.onRoad).toBe(0);
    const bad: string[] = [];
    groundTruth(w.ps, bad, 'snap: ');
    for (let i = 0; i < 300; i++) {
      tick(w);
      groundTruth(w.ps, bad, `t+${i}: `);
      if (xzOn(w.ps, L) >= 0) bad.push(`t+${i}: rescued walker back on a roadway`);
    }
    expect(bad).toEqual([]);
  });

  it('frozen legacy: the same rescue is unchanged (body left mid-road, uncounted — the pre-fix behaviour)', () => {
    const w = rigWorld();
    w.ps.detachCityLife();
    const { route, L, at } = rescueMidCrossing(w);
    expect(L.x).toBe(at.x);
    expect(L.z).toBe(at.z);
    expect(xzOn(w.ps, L)).toBe(route.cr.id);
    expect(L.onRoad).toBe(false);
    expect(Math.abs(L.lat)).toBeGreaterThan(5);
  });
});
