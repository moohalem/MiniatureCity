import { beforeAll, describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/core/Config';
import { generateCity } from '../src/world/CityGenerator';
import type { City, Rect } from '../src/world/City';
import { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import { PedNetwork, WALK_C } from '../src/simulation/pedestrians/PedNetwork';
import { PedestrianSystem, WALK_WINDOW, pedestrianDemand } from '../src/simulation/pedestrians/PedestrianSystem';
import type { PedState } from '../src/simulation/pedestrians/Pedestrian';
import { PED_STATES } from '../src/simulation/pedestrians/Pedestrian';

function city(seed: string, size: number): City {
  const cfg = cloneConfig();
  cfg.city.seed = seed;
  cfg.city.blocksX = cfg.city.blocksZ = size;
  return generateCity(cfg.city);
}

const inRect = (r: Rect, x: number, z: number, pad = 0) => x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;

describe('pedestrian navigation graph', () => {
  const c = city('ped-net', 6);
  const tr = new TrafficSystem(c, { incidents: false });
  const net = new PedNetwork(c, tr.net);

  it('is one connected graph', () => {
    const seen = new Uint8Array(net.nodes.length);
    const stack = [0];
    seen[0] = 1;
    while (stack.length) {
      const n = stack.pop() as number;
      for (const id of net.nodes[n]!.edges) {
        const o = net.other(net.edges[id]!, n);
        if (!seen[o]) {
          seen[o] = 1;
          stack.push(o);
        }
      }
    }
    expect(seen.every((v) => v === 1)).toBe(true);
  });

  it('keeps sidewalk nodes on the walking line inside the curb', () => {
    for (const n of net.nodes) {
      if (n.kind !== 'corner' && n.kind !== 'side') continue;
      const r = c.blocks[n.block]!.rect;
      const d = Math.min(n.x - r.x0, r.x1 - n.x, n.z - r.z0, r.z1 - n.z);
      expect(d).toBeCloseTo(WALK_C, 5);
    }
  });

  it('places crossings inside the zebra bands and maps them to traffic lanes', () => {
    expect(net.crossings.length).toBeGreaterThan(0);
    for (const cr of net.crossings) {
      const e = net.edges[cr.edge]!;
      expect(e.kind).toBe('crossing');
      const a = net.nodes[e.a]!;
      const b = net.nodes[e.b]!;
      expect(a.block).not.toBe(b.block);
      expect(inRect(cr.band, (a.x + b.x) / 2, (a.z + b.z) / 2)).toBe(true);
      expect(cr.inLanes.length + cr.outLanes.length).toBeGreaterThan(0);
      // the roadway part lies between the two curbs
      expect(cr.roadT0).toBeGreaterThan(1.5);
      expect(cr.roadT1).toBeLessThan(e.len - 1.5);
    }
  });

  it('reaches every reachable door and returns valid routes', () => {
    const doors = net.doorNode.filter((d) => d >= 0);
    expect(doors.length).toBeGreaterThan(c.buildings.length * 0.95);
    for (let k = 0; k < 60; k++) {
      const from = doors[(k * 37) % doors.length]!;
      const to = doors[(k * 101 + 13) % doors.length]!;
      const path = net.route(from, to);
      expect(path).not.toBeNull();
      expect(path![0]).toBe(from);
      expect(path![path!.length - 1]).toBe(to);
      for (let i = 1; i < path!.length; i++) expect(net.edgeBetween(path![i - 1]!, path![i]!)).not.toBeNull();
      // routes never cut through a block: any change of block is a crossing
      for (let i = 1; i < path!.length; i++) {
        const e = net.edgeBetween(path![i - 1]!, path![i]!)!;
        const a = net.nodes[e.a]!;
        const b = net.nodes[e.b]!;
        if (a.block !== b.block) expect(e.kind).toBe('crossing');
      }
    }
  });

  it('offers park seats and gathering spots', () => {
    expect(net.seats.length).toBeGreaterThan(0);
    expect(net.spots.length).toBeGreaterThan(0);
    for (const s of net.seats) expect(s.node).toBeGreaterThanOrEqual(0);
  });
});

describe('pedestrian simulation', () => {
  const c = city('ped-sim', 7);
  let tr: TrafficSystem;
  let ps: PedestrianSystem;
  const seen = new Set<PedState>();
  const transitions = new Set<string>();
  let onRoadSamples = 0;
  let offWalkway = 0;
  let inBuilding = 0;
  let hits = 0;
  let signalViolations = 0;
  let crossingStarts = 0;
  let groupSamples = 0;
  let groupFar = 0;
  let maxParks = 0;
  let maxShops = 0;
  const DT = 1 / 30;
  const SECONDS = 240;

  beforeAll(() => {
    tr = new TrafficSystem(c, { incidents: false });
    ps = new PedestrianSystem(c, tr);
    tr.crosswalks = ps;
    ps.onCrossingStart = (_p, cr) => {
      crossingStarts++;
      const sc = tr.signals[cr.junction];
      if (sc && !(sc.stage === 'green' && sc.phase === cr.walkAxis && sc.t < WALK_WINDOW + 0.1)) signalViolations++;
    };
    const bands = ps.net.crossings.map((cr) => cr.band);
    const tall = c.buildings.flatMap((b) => b.parts.filter((p) => p.sy >= 2));
    const prev = new Map<number, PedState>();
    for (let i = 0; i < SECONDS * 30; i++) {
      // the morning commute through lunch, compressed
      const hour = 7.5 + (i / (SECONDS * 30)) * 6;
      tr.step(DT, hour, false);
      ps.step(DT, hour, false);
      for (const p of ps.peds) {
        seen.add(p.state);
        const was = prev.get(p.id);
        if (was !== undefined && was !== p.state) transitions.add(`${was}>${p.state}`);
        prev.set(p.id, p.state);
      }
      if (i % 15 !== 0) continue;
      maxParks = Math.max(maxParks, ps.stats.inParks);
      maxShops = Math.max(maxShops, ps.stats.atShops);
      for (const p of ps.peds) {
        if (p.building >= 0) continue;
        const onBlock = c.blocks.some((b) => inRect(b.rect, p.x, p.z, 0.05));
        if (!onBlock) {
          onRoadSamples++;
          if (!bands.some((r) => inRect(r, p.x, p.z, 0.35))) offWalkway++;
          // no vehicle body over a pedestrian on the road
          for (const v of tr.vehicles) {
            if (v.state !== 'driving') continue;
            const dx = p.x - v.x;
            const dz = p.z - v.z;
            if (Math.abs(dx) > 8 || Math.abs(dz) > 8) continue;
            const along = dx * v.hx + dz * v.hz;
            const side = -dx * v.hz + dz * v.hx;
            if (Math.abs(along) < v.spec.length / 2 + 0.15 && Math.abs(side) < v.spec.width / 2 + 0.15) hits++;
          }
        }
        // never inside a building's walls (the last stretch through the door is allowed)
        if (!p.local) {
          for (const q of tall) {
            const dx = p.x - q.cx;
            const dz = p.z - q.cz;
            if (Math.abs(dx) > 40 || Math.abs(dz) > 40) continue;
            const cs = Math.cos(q.ry);
            const sn = Math.sin(q.ry);
            const lx = dx * cs - dz * sn;
            const lz = dx * sn + dz * cs;
            if (Math.abs(lx) < q.sx / 2 - 0.35 && Math.abs(lz) < q.sz / 2 - 0.35) inBuilding++;
          }
        }
        // groups walk together
        if (p.group >= 0 && p.slot > 0 && p.state === 'walking') {
          const g = ps.groups[p.group];
          const lead = g ? ps.peds[g.members[0]!] : undefined;
          if (lead && lead.building < 0 && lead.state === 'walking') {
            groupSamples++;
            if (Math.hypot(lead.x - p.x, lead.z - p.z) > 3.5) groupFar++;
          }
        }
      }
    }
  }, 60_000);

  it('visits every activity state', () => {
    // bus stops, riding and events need traffic life and the event system (tests/citylife.test.ts)
    for (const s of PED_STATES) if (s !== 'atStop' && s !== 'riding' && s !== 'attending') expect(seen.has(s), s).toBe(true);
  });

  it('moves through sensible state transitions', () => {
    expect(transitions.has('inside>walking')).toBe(true);
    expect(transitions.has('walking>waiting')).toBe(true);
    expect(transitions.has('waiting>crossing')).toBe(true);
    expect(transitions.has('crossing>walking')).toBe(true);
    // nobody appears on a crossing straight out of a building or an activity
    for (const s of ['inside', 'shopping', 'working', 'resting', 'socializing']) expect(transitions.has(`${s}>crossing`), s).toBe(false);
  });

  it('enters and leaves buildings and completes trips', () => {
    expect(ps.stats.exits).toBeGreaterThan(200);
    expect(ps.stats.entries).toBeGreaterThan(50);
    expect(ps.stats.tripsCompleted).toBeGreaterThan(50);
    expect(ps.stats.rescues).toBeLessThanOrEqual(2);
  });

  it('stays on sidewalks, paths and crossings, and out of buildings', () => {
    expect(onRoadSamples).toBeGreaterThan(100);
    expect(offWalkway).toBe(0);
    expect(inBuilding).toBe(0);
  });

  it('starts crossings only on the walk signal at signalised junctions', () => {
    expect(crossingStarts).toBeGreaterThan(100);
    expect(signalViolations).toBe(0);
  });

  it('never shares the roadway with a vehicle body', () => {
    expect(hits).toBe(0);
  });

  it('keeps groups together', () => {
    expect(groupSamples).toBeGreaterThan(50);
    expect(groupFar / groupSamples).toBeLessThan(0.05);
  });

  it('draws people to parks and shops', () => {
    expect(maxParks).toBeGreaterThan(0);
    expect(maxShops).toBeGreaterThan(0);
  });

  it('leaves traffic running smoothly', () => {
    expect(tr.stats.rescues).toBe(0);
    expect(tr.stats.tripsCompleted).toBeGreaterThan(20);
  });
});

describe('pedestrian schedules, weather and determinism', () => {
  const c = city('ped-sched', 5);

  const run = (hour: number, weather: 'clear' | 'rain', seconds: number) => {
    const tr = new TrafficSystem(c, { incidents: false });
    const ps = new PedestrianSystem(c, tr);
    tr.crosswalks = ps;
    for (let i = 0; i < seconds * 30; i++) {
      tr.step(1 / 30, hour, false);
      ps.step(1 / 30, hour, false, weather === 'rain' ? 0.62 : 0);
    }
    return ps;
  };

  it('follows the daily demand curve', () => {
    expect(pedestrianDemand(12.5, false)).toBeGreaterThan(pedestrianDemand(3, false) * 5);
    const noon = run(12.5, 'clear', 90).stats.outdoors;
    const night = run(3, 'clear', 90).stats.outdoors;
    expect(noon).toBeGreaterThan(night * 4);
  });

  it('keeps people indoors and under umbrellas in the rain', () => {
    const dry = run(12.5, 'clear', 90);
    const wet = run(12.5, 'rain', 90);
    expect(wet.stats.outdoors).toBeLessThan(dry.stats.outdoors * 0.75);
    const out = wet.peds.filter((p) => p.building < 0);
    expect(out.length).toBeGreaterThan(0);
    expect(out.filter((p) => p.umbrella).length / out.length).toBeGreaterThan(0.5);
  });

  it('is deterministic for a seed', () => {
    const sig = (ps: PedestrianSystem) => ps.peds.reduce((h, p) => (h * 31 + Math.round(p.x * 100) * 7 + Math.round(p.z * 100) + PED_STATES.indexOf(p.state)) % 1_000_000_007, 0);
    const a = run(8, 'clear', 40);
    const b = run(8, 'clear', 40);
    expect(sig(a)).toBe(sig(b));
    expect(a.stats).toEqual(b.stats);
  });
});
