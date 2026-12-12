/**
 * Phase 8D.3a crossing rig: put residents on a chosen crossing route and drive TrafficSystem +
 * PedestrianSystem directly in Simulation order (traffic, then people) with a no-op lifecycle sink, so the
 * pedestrian system runs in CityLife mode while the CityLife planner stays silent.
 */
import { vi } from 'vitest';
import { world } from './world';
import { ROAD_EDGE } from '../../src/simulation/pedestrians/PedestrianSystem';
import type { PedestrianSystem } from '../../src/simulation/pedestrians/PedestrianSystem';
import type { Pedestrian } from '../../src/simulation/pedestrians/Pedestrian';
import type { Crossing, PEdge, PedNetwork } from '../../src/simulation/pedestrians/PedNetwork';
import type { PedestrianLifecycleSink } from '../../src/simulation/citylife';

export const DT = 1 / 30;
/** Path index of the crossing edge in every rig route. */
export const K = 2;

export const noopSink = new Proxy({}, { get: () => () => undefined }) as unknown as PedestrianLifecycleSink;

export type W = ReturnType<typeof world> & { hour: number };

export interface Route {
  path: number[];
  cum: number[];
  cr: Crossing;
  ce: PEdge;
  roadOut: number;
}

export interface AuthLog {
  tick: number;
  id: number;
  inherited: boolean;
  canStartCalled: boolean;
  r: number;
}

/** A CityLife-mode world with the planner replaced by a no-op sink; `hour` drives traffic demand. */
export function rigWorld(seed = 'harbor', n = 4, hour = 6.0): W {
  const w = world(seed, n, 0.3, hour, 2, 'clear', false, true, { cityLife: true }) as W;
  w.ps.attachCityLife(noopSink);
  w.hour = hour;
  return w;
}

/** Every [n0, n1, a, b, m1, m2, m3] route: two sidewalk edges, the crossing a→b (index K), three sidewalk edges. */
export function crossingRoutes(net: PedNetwork, needLanes: boolean): Route[] {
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
  const routes: Route[] = [];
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
      routes.push({ path, cum, cr, ce, roadOut: ce.len - ROAD_EDGE });
      break;
    }
  }
  return routes;
}

export function crossingRoute(net: PedNetwork, needLanes: boolean): Route {
  const r = crossingRoutes(net, needLanes)[0];
  if (!r) throw new Error('no rig crossing route');
  return r;
}

/** Put `q` outdoors on (path, cum) at (pi, s): walking, no local move, centred in the walkable band. */
export function putOn(w: W, q: Pedestrian, path: number[], cum: number[], pi: number, s: number): void {
  const P = w.ps as any;
  q.building = -1;
  P.syncOutdoorIndex(q);
  q.state = 'walking';
  q.local = null;
  q.goal = null;
  q.path = path;
  q.cum = cum;
  q.pi = pi;
  q.s = s;
  q.progress = cum[pi]! + s;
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
}

/** Put indoor residents outdoors on `route`, at (pi, s) each; more than one forms a group (slot order = spec order). */
export function placeUnit(w: W, route: Route, specs: { pi: number; s: number }[], pick = 0): Pedestrian[] {
  const ps = w.ps;
  const free = ps.peds.filter((q) => q.agent === 'resident' && q.building >= 0 && q.group < 0 && q.ride < 0);
  const out: Pedestrian[] = [];
  specs.forEach((sp, i) => {
    const q = free[pick + i * 7] as Pedestrian;
    putOn(w, q, route.path, route.cum, sp.pi, sp.s);
    out.push(q);
  });
  if (out.length > 1) (ps as any).makeGroup(out.map((q) => q.id));
  return out;
}

/**
 * White-box instrumentation of authorization: logs who authorized, by inheritance or by a canStart call.
 * With `allow`, canStart is mocked to return `allow.v` (no real signals); with null it is only observed.
 */
export function instrument(w: W, allow: { v: 0 | 1 | 2 } | null) {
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
export function tick(w: W): void {
  w.tr.step(DT, w.hour, false);
  w.ps.step(DT, w.hour, false, 0);
}

/** Run up to `max` ticks; `before` runs ahead of each tick (pins), `until` after it. */
export function run(w: W, max: number, until: () => boolean, before?: () => void): number {
  for (let i = 0; i < max; i++) {
    before?.();
    tick(w);
    if (until()) return i + 1;
  }
  throw new Error(`condition not reached in ${max} ticks`);
}

export const edgeOf = (ps: PedestrianSystem, p: Pedestrian): PEdge | null => (ps as any).edgeAt(p)?.e ?? null;

/** Crossing whose tarmac band p's route state (path, pi, s) places it in, or −1. */
export const physOn = (ps: PedestrianSystem, p: Pedestrian): number => {
  if (p.building >= 0 || p.ride >= 0 || p.path.length < 2) return -1;
  const e = edgeOf(ps, p);
  if (!e || e.crossing < 0) return -1;
  return p.s > ROAD_EDGE && p.s < e.len - ROAD_EDGE ? e.crossing : -1;
};

/** Hold `q` at s on the crossing edge (followers by progress; solo walkers and leaders by s). */
export const pin = (q: Pedestrian, route: Route, s: number) => () => {
  q.progress = route.cum[K]! + s;
  if (q.group < 0 || q.slot === 0) {
    q.pi = K;
    q.s = s;
  }
};
