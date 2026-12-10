import { beforeAll, describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/core/Config';
import { generateCity } from '../src/world/CityGenerator';
import type { City } from '../src/world/City';
import { TrafficSystem, trafficDemand } from '../src/simulation/traffic/TrafficSystem';
import { SignalColor } from '../src/simulation/traffic/Signals';
import type { Edge } from '../src/simulation/traffic/TrafficNetwork';

function city(seed: string, size: number): City {
  const cfg = cloneConfig();
  cfg.city.seed = seed;
  cfg.city.blocksX = cfg.city.blocksZ = size;
  return generateCity(cfg.city);
}

describe('traffic network', () => {
  const c = city('net-test', 6);
  const t = new TrafficSystem(c, { incidents: false });
  const net = t.net;
  const turns = net.edges.filter((e) => e.kind === 'turn');

  it('connects every lane to at least one turn and every turn to its exit lane', () => {
    for (const e of net.edges) {
      if (e.kind === 'lane') expect(e.next.length).toBeGreaterThan(0);
      else {
        expect(e.next).toEqual([e.outLane]);
        // the path starts where the incoming lane ends and ends where the outgoing lane starts
        const a = net.edge(e.inLane);
        const b = net.edge(e.outLane);
        expect(Math.hypot((e.pts[0] as number) - (a.pts[2] as number), (e.pts[1] as number) - (a.pts[3] as number))).toBeLessThan(1e-6);
        const n = e.pts.length;
        expect(Math.hypot((e.pts[n - 2] as number) - (b.pts[0] as number), (e.pts[n - 1] as number) - (b.pts[1] as number))).toBeLessThan(1e-6);
      }
    }
  });

  it('has symmetric conflicts that separate crossing paths but not parallel ones', () => {
    const byId = (id: number) => net.edge(id);
    for (const e of turns) for (const c2 of e.conflicts) expect(byId(c2).conflicts).toContain(e.id);
    // pick a 4-way junction
    const j = net.junctions.find((jj) => jj.signalised);
    expect(j).toBeDefined();
    const jt = (j?.turns ?? []).map(byId);
    const straight = jt.filter((e) => e.turn === 'straight');
    const perpendicular = (a: Edge, b: Edge) => Math.abs(a.dir0[0] * b.dir0[0] + a.dir0[1] * b.dir0[1]) < 0.1;
    const opposite = (a: Edge, b: Edge) => a.dir0[0] * b.dir0[0] + a.dir0[1] * b.dir0[1] < -0.9;
    for (const a of straight) {
      for (const b of straight) {
        if (a === b) continue;
        if (perpendicular(a, b)) expect(a.conflicts).toContain(b.id);
        if (opposite(a, b)) expect(a.conflicts).not.toContain(b.id);
      }
    }
    // a left turn must yield to oncoming straight traffic
    const left = jt.find((e) => e.turn === 'left');
    const oncoming = straight.find((s) => left && opposite(s, left));
    expect(left && oncoming && left.conflicts.includes(oncoming.id)).toBe(true);
    // turns from the same approach never conflict with each other
    for (const a of jt) for (const b of jt) if (a !== b && a.inLane === b.inLane) expect(a.conflicts).not.toContain(b.id);
  });

  it('routes along connected edges between any two lanes', () => {
    const lanes = net.edges.filter((e) => e.kind === 'lane');
    for (let k = 0; k < 40; k++) {
      const a = lanes[(k * 37) % lanes.length] as Edge;
      const b = lanes[(k * 53 + 11) % lanes.length] as Edge;
      const r = t.router.route(a.id, 10, b.id, 20);
      expect(r).not.toBeNull();
      const route = r as number[];
      expect(route[0]).toBe(a.id);
      expect(route[route.length - 1]).toBe(b.id);
      for (let i = 0; i + 1 < route.length; i++) expect(net.edge(route[i] as number).next).toContain(route[i + 1]);
    }
  });

  it('builds parking slots against block curbs and bus lines with stops', () => {
    expect(net.slots.length).toBeGreaterThan(200);
    expect(net.slots.filter((s) => s.block >= 0).length).toBeGreaterThan(net.slots.length * 0.7);
    expect(net.busLines.length).toBeGreaterThan(0);
    for (const line of net.busLines) {
      expect(line.stops.length).toBeGreaterThanOrEqual(2);
      // the route is a closed chain
      for (let i = 0; i < line.edges.length; i++) {
        const cur = net.edge(line.edges[i] as number);
        expect(cur.next).toContain(line.edges[(i + 1) % line.edges.length]);
      }
    }
  });
});

describe('traffic simulation', () => {
  const c = city('sim-test', 6);
  let t: TrafficSystem;
  const violations = { overlap: 0, offLane: 0, conflict: 0, red: 0, rollingStop: 0, noBlinker: 0 };
  let stopSignEntries = 0;
  let turnsChecked = 0;
  let maxQueue = 0;
  let enteredOnGreen = 0;
  let busStops = 0;
  const dt = 1 / 30;

  beforeAll(() => {
    t = new TrafficSystem(c, { incidents: false });
    const net = t.net;
    const prevEdge = new Map<number, number>();
    for (let step = 0; step < 30 * 240; step++) {
      t.step(dt, 8, false);
      // per-edge ordering and spacing
      for (let e = 0; e < net.edges.length; e++) {
        const list = t.occ[e] as number[];
        for (let i = 0; i + 1 < list.length; i++) {
          const a = t.vehicles[list[i] as number];
          const b = t.vehicles[list[i + 1] as number];
          if (!a || !b) continue;
          // an emergency vehicle may pass traffic that has pulled over
          if (a.siren || b.siren || a.yieldT > 0 || b.yieldT > 0) continue;
          if (a.s - a.spec.length - b.s < -0.15) violations.overlap++;
        }
        // queue length at stop lines
        let q = 0;
        for (const id of list) if ((t.vehicles[id]?.v ?? 1) < 0.3) q++;
        maxQueue = Math.max(maxQueue, q);
      }
      // occupied turn paths at each junction must be mutually conflict-free
      const occupied = new Set<number>();
      for (const v of t.vehicles) {
        if (v.state !== 'driving') continue;
        const e = net.edge(v.edge);
        if (v.s < -0.01 || v.s > e.length + 0.01) violations.offLane++;
        if (e.kind === 'turn') occupied.add(e.id);
        if (v.holding >= 0) occupied.add(v.holding);
        // signal compliance on entering a junction
        const before = prevEdge.get(v.id);
        if (before !== undefined && before !== v.edge && e.kind === 'turn') {
          const lane = net.edge(before);
          if (net.junctions[lane.node]?.stopLanes.includes(lane.id) && !v.siren) {
            stopSignEntries++;
            if (!v.stoppedAtLine) violations.rollingStop++;
          }
          if (e.turn !== 'straight') {
            turnsChecked++;
            if (v.blinker !== (e.turn === 'left' ? -1 : 1)) violations.noBlinker++;
          }
          const sc = t.signals[lane.node];
          if (sc && !v.siren) {
            const col = sc.color(lane.axis);
            if (col === SignalColor.Red && sc.stage === 'green') violations.red++;
            if (col === SignalColor.Green) enteredOnGreen++;
          }
        }
        prevEdge.set(v.id, v.edge);
      }
      for (const a of occupied) for (const b of net.edge(a).conflicts) if (occupied.has(b)) violations.conflict++;
      busStops += t.vehicles.filter((v) => v.kind === 'bus' && v.state === 'dwelling').length > 0 ? 1 : 0;
    }
  });

  it('stops at stop signs and signals turns', () => {
    expect(stopSignEntries).toBeGreaterThan(5);
    expect(violations.rollingStop).toBe(0);
    expect(turnsChecked).toBeGreaterThan(50);
    expect(violations.noBlinker).toBe(0);
  });

  it('keeps vehicles in their lanes without overlapping', () => {
    expect(violations.offLane).toBe(0);
    expect(violations.overlap).toBe(0);
  });

  it('never lets conflicting junction paths be used at the same time', () => {
    expect(violations.conflict).toBe(0);
  });

  it('obeys traffic signals', () => {
    expect(enteredOnGreen).toBeGreaterThan(50);
    expect(violations.red).toBe(0);
    expect(t.signalList.every((s) => s.switches > 0)).toBe(true);
  });

  it('forms queues, completes trips and needs no gridlock rescues', () => {
    expect(maxQueue).toBeGreaterThanOrEqual(2);
    expect(t.stats.tripsCompleted).toBeGreaterThan(20);
    expect(t.stats.rescues).toBe(0);
    expect(t.stats.driving).toBeGreaterThan(20);
  });

  it('runs buses that stop at their stops', () => {
    expect(busStops).toBeGreaterThan(0);
  });
});

describe('traffic behaviour', () => {
  it('follows time-of-day demand', () => {
    expect(trafficDemand(8, false)).toBeGreaterThan(trafficDemand(3, false) * 4);
    expect(trafficDemand(17.3, false)).toBeGreaterThan(trafficDemand(12.5, false));
    const c = city('demand-test', 5);
    const rush = new TrafficSystem(c, { incidents: false });
    rush.warmUp(60, 8, false);
    const night = new TrafficSystem(c, { incidents: false });
    night.warmUp(60, 3, false);
    expect(rush.stats.driving).toBeGreaterThan(night.stats.driving * 2);
  });

  it('is deterministic for a seed', () => {
    const c = city('det-test', 5);
    const a = new TrafficSystem(c, { incidents: false });
    const b = new TrafficSystem(c, { incidents: false });
    a.warmUp(40, 9, false);
    b.warmUp(40, 9, false);
    expect(a.vehicles.map((v) => [v.edge, v.s.toFixed(4), v.state])).toEqual(b.vehicles.map((v) => [v.edge, v.s.toFixed(4), v.state]));
  });

  it('gets emergency vehicles to the scene with pre-emption while traffic pulls over', () => {
    // whether someone happens to be ahead of a siren on a straight is luck, so look at three cities
    let preempted = 0;
    let pulledOver = 0;
    let arrivals = 0;
    for (const seed of ['emergency-test', 'emergency-2', 'emergency-3']) {
    const c = city(seed, 8);
    const t = new TrafficSystem(c, { incidents: false });
    t.warmUp(20, 8, false);
    const kinds = ['ambulance', 'police', 'fire'] as const;
    const onScene = new Set<number>();
    for (let i = 0; i < 30 * 240; i++) {
      if (i % (30 * 60) === 0) expect(t.dispatch(kinds[(i / 1800) % 3])).toMatch(/responding/);
      t.step(1 / 30, 8, false);
      preempted += t.signalList.some((s) => s.preempt >= 0) ? 1 : 0;
      pulledOver += t.vehicles.some((v) => v.yieldT > 0.75) ? 1 : 0;
      for (const v of t.vehicles) {
        if (v.mission === 'respond' && v.state === 'dwelling' && !onScene.has(v.id)) {
          onScene.add(v.id);
          arrivals++;
        }
      }
    }
    expect(t.stats.rescues).toBe(0);
    }
    expect(arrivals).toBeGreaterThanOrEqual(6);
    expect(preempted).toBeGreaterThan(0);
    expect(pulledOver).toBeGreaterThan(0);
  });
});
