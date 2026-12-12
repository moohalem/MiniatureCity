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
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { world } from './support/world';
import { AUTH_S, CLEAR_PAD, MAX_UNIT, ROAD_EDGE, WAIT_S, occ } from '../src/simulation/pedestrians/PedestrianSystem';
import type { PedestrianSystem } from '../src/simulation/pedestrians/PedestrianSystem';
import type { Pedestrian } from '../src/simulation/pedestrians/Pedestrian';
import type { Crossing, PEdge, PedNetwork } from '../src/simulation/pedestrians/PedNetwork';
import type { PedestrianLifecycleSink } from '../src/simulation/citylife';

const DT = 1 / 30;
const K = 2; // path index of the crossing edge in every rig route

const noopSink = new Proxy({}, { get: () => () => undefined }) as unknown as PedestrianLifecycleSink;

type W = ReturnType<typeof world>;

interface Route {
  path: number[];
  cum: number[];
  cr: Crossing;
  ce: PEdge;
  roadOut: number;
}

interface AuthLog {
  tick: number;
  id: number;
  inherited: boolean;
  canStartCalled: boolean;
  r: number;
}

function rigWorld(seed = 'harbor', n = 4): W {
  const w = world(seed, n, 0.3, 6.0, 2, 'clear', false, true, { cityLife: true });
  w.ps.attachCityLife(noopSink);
  return w;
}

/** [n0, n1, a, b, m1, m2, m3]: two sidewalk edges, the crossing a→b (index K), three sidewalk edges. */
function crossingRoute(net: PedNetwork, needLanes: boolean): Route {
  const walk = (from: number, avoid: Set<number>, steps: number, minLen: number): number[] | null => {
    const out = [from];
    let cur = from;
    for (let i = 0; i < steps; i++) {
      const N = net.nodes[cur]!;
      let next = -1;
      for (const eid of N.edges) {
        const e = net.edges[eid]!;
        const o = e.a === cur ? e.b : e.a;
        if (e.crossing >= 0 || e.len < minLen || avoid.has(o) || out.includes(o)) continue;
        if (net.nodes[o]!.building >= 0) continue;
        next = o;
        break;
      }
      if (next < 0) return null;
      out.push(next);
      cur = next;
    }
    return out;
  };
  for (const cr of net.crossings) {
    if (needLanes && cr.inLanes.length === 0) continue;
    const ce = net.edges[cr.edge]!;
    if (ce.len < 6) continue;
    for (const [a, b] of [
      [ce.a, ce.b],
      [ce.b, ce.a],
    ] as const) {
      const back = walk(a, new Set([b]), 2, 4);
      if (!back) continue;
      const fwd = walk(b, new Set([a, ...back]), 3, 4);
      if (!fwd) continue;
      const path = [back[2]!, back[1]!, a, ...fwd];
      const cum = [0];
      for (let k = 0; k + 1 < path.length; k++) cum.push(cum[k]! + net.edgeBetween(path[k]!, path[k + 1]!)!.len);
      return { path, cum, cr, ce, roadOut: ce.len - ROAD_EDGE };
    }
  }
  throw new Error('no rig crossing route');
}

/** Put `n` indoor residents outdoors on `route`, at (pi, s) each; n > 1 forms a group (slot order = spec order). */
function placeUnit(w: W, route: Route, specs: { pi: number; s: number }[]): Pedestrian[] {
  const ps = w.ps;
  const P = ps as any;
  const free = ps.peds.filter((q) => q.agent === 'resident' && q.building >= 0 && q.group < 0 && q.ride < 0);
  const out: Pedestrian[] = [];
  specs.forEach((sp, i) => {
    const q = free[i * 7] as Pedestrian;
    q.building = -1;
    P.syncOutdoorIndex(q);
    q.state = 'walking';
    q.local = null;
    q.goal = null;
    q.path = route.path;
    q.cum = route.cum;
    q.pi = sp.pi;
    q.s = sp.s;
    q.progress = route.cum[sp.pi]! + sp.s;
    q.crossOk = false;
    q.onRoad = false;
    q.crossing = -1;
    q.v = 0;
    q.v0 = q.baseV0;
    q.ghost = 1e9; // rig walkers ignore unrelated people
    q.stuck = 0;
    const pe = P.edgeAt(q);
    const dx = pe.rev ? -pe.e.dx : pe.e.dx;
    const dz = pe.rev ? -pe.e.dz : pe.e.dz;
    q.lat = (pe.e.latMin + pe.e.latMax) / 2;
    P.placeOnEdge(q, pe.e, pe.A, dx, dz, pe.e.len);
    q.px = q.x;
    q.pz = q.z;
    out.push(q);
  });
  if (out.length > 1) P.makeGroup(out.map((q) => q.id));
  return out;
}

/** Instrument authorization: who authorized, by inheritance or by a canStart call. */
function instrument(w: W, allow: { v: 0 | 1 | 2 } | null) {
  const ps = w.ps;
  const P = ps as any;
  const spy = allow ? vi.spyOn(ps, 'canStart').mockImplementation(() => allow.v) : vi.spyOn(ps, 'canStart');
  const log: AuthLog[] = [];
  const orig = P.authorizeCrossing.bind(P);
  P.authorizeCrossing = (p: Pedestrian, L: Pedestrian, c: Crossing, idx: number) => {
    const inherited = ps.tokenValid(L, c, idx);
    const n0 = spy.mock.calls.length;
    const r = orig(p, L, c, idx);
    log.push({ tick: ps.pedTick, id: p.id, inherited, canStartCalled: spy.mock.calls.length > n0, r });
    return r;
  };
  return { spy, log, firstAuth: (id: number) => log.find((l) => l.id === id && l.r === 0) };
}

/** One tick in Simulation order: traffic, then people. */
function tick(w: W): void {
  w.tr.step(DT, 6, false);
  w.ps.step(DT, 6, false, 0);
}

/** Run up to `max` ticks; `before` runs ahead of each tick (pins), `until` after it. */
function run(w: W, max: number, until: () => boolean, before?: () => void): number {
  for (let i = 0; i < max; i++) {
    before?.();
    tick(w);
    if (until()) return i + 1;
  }
  throw new Error(`condition not reached in ${max} ticks`);
}

const edgeOf = (ps: PedestrianSystem, p: Pedestrian): PEdge | null => (ps as any).edgeAt(p)?.e ?? null;
const physOn = (ps: PedestrianSystem, p: Pedestrian): number => {
  if (p.building >= 0 || p.ride >= 0 || p.path.length < 2) return -1;
  const e = edgeOf(ps, p);
  if (!e || e.crossing < 0) return -1;
  return p.s > ROAD_EDGE && p.s < e.len - ROAD_EDGE ? e.crossing : -1;
};
/** Hold `q` at s on the crossing edge (followers by progress; solo walkers and leaders by s). */
const pin = (q: Pedestrian, route: Route, s: number) => () => {
  q.progress = route.cum[K]! + s;
  if (q.group < 0 || q.slot === 0) {
    q.pi = K;
    q.s = s;
  }
};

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
  it('T-K1: a lagging follower inherits while the crossing stays counted; no canStart, no vehicle grant', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, true);
    const [L, F1, F2] = placeUnit(w, route, [
      { pi: K, s: 0.0 },
      { pi: K - 1, s: route.cum[K]! - route.cum[K - 1]! - 0.6 },
      { pi: K - 1, s: route.cum[K]! - route.cum[K - 1]! - 1.5 },
    ]) as [Pedestrian, Pedestrian, Pedestrian];
    const ins = instrument(w, null);
    const grants: { tick: number; turn: number }[] = [];
    const T = w.tr as any;
    const origGrant = T.grant.bind(T);
    const cr = route.cr;
    T.grant = (v: unknown, turn: number) => {
      const te = w.tr.net.edge(turn) as any;
      if (cr.inLanes.includes(te.inLane) || cr.outLanes.includes(te.outLane)) grants.push({ tick: w.ps.pedTick, turn });
      origGrant(v, turn);
    };
    // the unit waits at the curb for a real walk decision (signal + lanesClear)
    run(w, 30 * 400, () => L.crossOk, () => {
      pin(F1, route, -0.5)();
      pin(F2, route, -1.5)();
    });
    const authTick = L.crossAuthTick;
    expect(ins.firstAuth(L.id)).toMatchObject({ inherited: false, canStartCalled: true });
    expect(L.crossCr).toBe(cr.id);
    expect(L.crossIdx).toBe(K);
    expect(authTick).toBe(w.ps.pedTick);
    // F2 falls 3.5 m behind the curb; it reaches AUTH_S seconds later
    F2.progress = route.cum[K]! - 3.5;
    const counted: number[] = [];
    run(w, 30 * 60, () => F2.pi > K || (F2.pi === K && F2.s >= route.roadOut), () => counted.push(cr.onRoad));
    counted.push(cr.onRoad);
    const f2 = ins.firstAuth(F2.id)!;
    expect(f2).toMatchObject({ inherited: true, canStartCalled: false, r: 0 });
    expect(ins.log.filter((l) => l.id === F2.id).every((l) => !l.canStartCalled)).toBe(true);
    expect(f2.tick - authTick).toBeGreaterThan(30); // > 1 s after L's walk decision
    expect(ins.firstAuth(F1.id)).toMatchObject({ inherited: true, canStartCalled: false });
    // published count never dropped to zero between L's authorization and F2's exit (first read is end of authTick)
    expect(counted.slice(0, -1).every((n) => n >= 1)).toBe(true);
    expect(cr.lastZeroTick).toBeLessThan(authTick + 1 + counted.length - 1);
    expect(grants.filter((g) => g.tick > authTick && g.tick <= w.ps.pedTick)).toEqual([]);
  });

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
  it('T-O1: across 20 seeds × 2 h with outdoor holds, every traffic step sees c.onRoad ≥ physical occupants', () => {
    const seeds = Array.from({ length: 20 }, (_, i) => `occ-${i}`);
    let checks = 0;
    let physMax = 0;
    let holds = 0;
    let refusedOnRoad = 0;
    let promotions = 0;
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
      const phys = new Int32Array(ps.net.crossings.length);
      let hseed = 0;
      for (let t = 0; t < 3600; t++) {
        w.sim.step();
        // the published count the next traffic step will read, against ground truth
        phys.fill(0);
        for (let k = 0; k < ps.activeOutdoorCount; k++) {
          const p = ps.peds[ps.activeOutdoorIds[k]!]!;
          const c = physOn(ps, p);
          if (c >= 0) phys[c]!++;
          if (p.onRoad) expect(p.crossOk, `onRoad without crossOk ped ${p.id}`).toBe(true);
          // W1: a walking ped's cache equals occ at its final position
          if (p.path.length >= 2 && !p.local && (p.state === 'walking' || p.state === 'crossing' || p.state === 'waiting')) {
            const e = edgeOf(ps, p);
            if (e) expect(p.onRoad, `W1 ped ${p.id}`).toBe(occ(p, e));
          }
        }
        for (const c of ps.net.crossings) {
          expect(c.onRoad, `crossing ${c.id} seed ${seed} tick ${t}`).toBeGreaterThanOrEqual(phys[c.id]!);
          physMax = Math.max(physMax, phys[c.id]!);
          checks++;
        }
        // hold producer: every 20 ticks try a walking resident; release after 150 ticks
        if (t % 20 === 0 && ps.activeOutdoorCount > 0) {
          hseed = (hseed * 1103515245 + 12345 + t) >>> 0;
          const p = ps.peds[ps.activeOutdoorIds[hseed % ps.activeOutdoorCount]!]!;
          if (p.agent === 'resident' && p.state !== 'held') {
            const occupying = p.onRoad || physOn(ps, p) >= 0;
            const ok = ps.setOutdoorHold(p.id);
            if (occupying) {
              expect(ok).toBe(false);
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
    expect(checks).toBeGreaterThan(0);
    expect(physMax).toBeGreaterThan(0);
    expect(holds).toBeGreaterThan(0);
    console.info(`T-O1: ${checks} crossing·tick checks, max physical occupants ${physMax}, holds ${holds}, refused on road ${refusedOnRoad}, unit-state adoptions ${promotions}`);
  }, 600_000);

  it('T-O2: after a watchdog snap and edge transition, onRoad equals occ at the final position', () => {
    const w = rigWorld();
    const route = crossingRoute(w.ps.net, false);
    const allow = { v: 0 as 0 | 1 | 2 };
    instrument(w, allow);
    const [L] = placeUnit(w, route, [{ pi: K, s: 0.3 }]) as [Pedestrian];
    run(w, 30 * 30, () => L.s >= 3);
    expect(L.onRoad).toBe(true);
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

  it('T-O4: consumers read the p.onRoad cache; F-CLEAR carries an on-road follower across behind a promoted leader', () => {
    // static: one occupancy formula in CityLife code; every onRoad write is occ(), false, or a frozen legacy branch
    const src = readFileSync(new URL('../src/simulation/pedestrians/PedestrianSystem.ts', import.meta.url), 'utf8');
    expect(src.match(/export function occ\(/g)?.length).toBe(1);
    const writes = src.split('\n').filter((l) => /\bonRoad\s*=[^=]/.test(l) && !/\.onRoad = 0|c\.onRoad|out\.onRoad = p\.onRoad/.test(l));
    const allowed = [
      /onRoad = false;$/,
      /onRoad = occ\(p, (e|pe\.e)\);$/,
      /else p\.onRoad = e\.crossing >= 0 && p\.crossOk && p\.s < len - WALK_C \+ 0\.35;$/, // legacy leader (frozen)
      /p\.onRoad = onTarmac \|\| \(e\.crossing >= 0 && p\.s < e\.len - WALK_C \+ 0\.35 && leaderCommitted\);$/, // legacy follower
    ];
    for (const l of writes) expect(allowed.some((r) => r.test(l.trim())), l.trim()).toBe(true);
    expect(src).toMatch(/if \(p\.onRoad\) clear = /); // F-CLEAR reads the cache
    expect(src).toMatch(/if \(!g \|\| p\.slot !== 0 \|\| p\.onRoad\) return 1;/); // groupWait reads the cache
    // legacy formulas appear only in the two frozen legacy branches
    expect(src.match(/len - WALK_C \+ 0\.35/g)?.length).toBe(3);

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
});

describe('8D.3a · unit size, reservations, legacy', () => {
  it(`asserts the CityLife unit maximum of ${MAX_UNIT} members at group formation`, () => {
    const w = rigWorld();
    const ids = w.ps.peds.filter((q) => q.agent === 'resident' && q.group < 0).slice(0, MAX_UNIT + 1).map((q) => q.id);
    expect(() => (w.ps as any).makeGroup(ids)).toThrow(/MAX_UNIT/);
    expect(() => (w.ps as any).makeGroup(ids.slice(0, MAX_UNIT))).not.toThrow();
  });

  it('F6: executeIntent rollback and dispose release only through releaseReservationIfAny (no drift)', () => {
    const w = world('harbor', 4, 0.6, 9.0, 2, 'clear', true, true, { cityLife: true });
    const cl = (w.sim as any).cityLife;
    const reg = cl.buildingRegistry;
    const citizens = cl.citizens.citizens as { reservedBuildingId: number }[];
    const drift = () => {
      const want = new Map<number, number>();
      for (const c of citizens) if (c.reservedBuildingId >= 0) want.set(c.reservedBuildingId, (want.get(c.reservedBuildingId) ?? 0) + 1);
      let d = 0;
      for (let b = 0; b < reg.pendingArrivals.length; b++) d += Math.abs(reg.pendingArrivals[b] - (want.get(b) ?? 0));
      return d;
    };
    const release = vi.spyOn(cl, 'releaseReservationIfAny');
    // rollback: every dispatch fails for 20 game minutes
    const fail = vi.spyOn(w.ps, 'dispatchCitizenTrip').mockReturnValue(false);
    for (let t = 0; t < 600; t++) {
      w.sim.step();
      expect(drift()).toBe(0);
    }
    expect(fail).toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
    expect(citizens.every((c) => c.reservedBuildingId < 0)).toBe(true);
    fail.mockRestore();
    for (let t = 0; t < 900; t++) w.sim.step();
    expect(drift()).toBe(0);
    const before = citizens.slice();
    expect(before.some((c) => c.reservedBuildingId >= 0)).toBe(true); // dispose has something to release
    release.mockClear();
    cl.dispose();
    expect(release.mock.calls.length).toBe(before.length);
    expect(before.every((c) => c.reservedBuildingId < 0)).toBe(true);
    expect(Array.from(reg.pendingArrivals as Uint16Array).every((n) => n === 0)).toBe(true);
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
