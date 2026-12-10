/**
 * Traffic graph derived from the city's road network. Pure data, no Three.js.
 *
 * Every drivable piece of road is an `Edge`:
 *   - lane edges (id = lane id) run between intersection boxes along one directed lane;
 *   - turn edges cross an intersection box from an incoming lane to an outgoing one,
 *     following a quadratic Bézier, and carry the list of turn edges they conflict with.
 * Vehicles are positioned by (edge, s), where s is the distance of their front bumper
 * along the edge. Parking slots, bus lines and signalised junctions are derived here too.
 */
import type { City } from '../../world/City';
import type { Lane, RoadNetwork } from '../../world/RoadNetwork';

export type TurnKind = 'straight' | 'left' | 'right';

export interface Edge {
  id: number;
  kind: 'lane' | 'turn';
  length: number;
  /** Polyline, x/z interleaved. */
  pts: Float64Array;
  /** Cumulative length at each polyline point. */
  cum: Float64Array;
  speedLimit: number;
  /** Lane id (lane edges) or -1. */
  lane: number;
  /** Lane edges: the node the lane leads into. Turn edges: the node being crossed. */
  node: number;
  /** Lane edges: turn edges leaving its end. Turn edges: [outgoing lane edge]. */
  next: number[];
  /** 0 = travels along x, 1 = along z (for lane edges and the approach of turn edges). */
  axis: 0 | 1;
  /** Lane edges: front-bumper position at the stop line. */
  stopS: number;
  /** Turn edges only. */
  inLane: number;
  outLane: number;
  turn: TurnKind;
  conflicts: number[];
  /** Unit direction at the start and end (x, z). */
  dir0: [number, number];
  dir1: [number, number];
}

export interface Slot {
  id: number;
  lane: number;
  /** Centre position along the lane. */
  s: number;
  x: number;
  z: number;
  /** Block whose curb this slot lies against, or -1 at the outer edge of the city. */
  block: number;
  kind: 'park' | 'bus';
  /** Vehicle id holding the slot, or -1. */
  occupant: number;
}

export interface BusLine {
  id: number;
  name: string;
  /** Cyclic list of edge ids (lane, turn, lane, turn, …). */
  edges: number[];
  /** Bus stop slot ids, in route order. */
  stops: number[];
  length: number;
}

export interface Junction {
  node: number;
  signalised: boolean;
  /** Lane edges entering the node. */
  approaches: number[];
  /** Turn edges crossing the node. */
  turns: number[];
  /** Approaches that must stop and give way (the side road of an uncontrolled T-junction). */
  stopLanes: number[];
}

/** Lateral distance from a lane centre to the centre of a car parked at the curb. */
export const PARK_OFFSET = 2.3;
/** Spacing of parking slots along the curb. */
export const SLOT_PITCH = 7;
/** Distance from the lane end (box edge) back to the stop line. */
export const STOP_BACK = 4.1;

export const CITY_SPEED = 11; // m/s ≈ 40 km/h

export class TrafficNetwork {
  readonly edges: Edge[] = [];
  readonly laneCount: number;
  readonly junctions: Junction[] = [];
  readonly slots: Slot[] = [];
  readonly slotsByLane: number[][] = [];
  readonly slotsByBlock: Map<number, number[]> = new Map();
  readonly busLines: BusLine[] = [];
  /** turn edge id by `${inLane},${outLane}` */
  private readonly turnByPair = new Map<string, number>();
  /** lane id by `${fromNode},${toNode}` */
  private readonly laneByNodes = new Map<string, number>();

  constructor(
    readonly roads: RoadNetwork,
    city: City,
  ) {
    this.laneCount = roads.lanes.length;
    for (const l of roads.lanes) this.edges.push(laneEdge(l, roads));
    for (const l of roads.lanes) this.laneByNodes.set(`${l.from},${l.to}`, l.id);
    for (const node of roads.nodes) {
      const approaches = roads.lanes.filter((l) => l.to === node.id).map((l) => l.id);
      const turns: number[] = [];
      for (const inId of approaches) {
        for (const outId of roads.laneNext[inId] ?? []) {
          const e = turnEdge(this.edges.length, roads.lanes[inId] as Lane, roads.lanes[outId] as Lane, node.id);
          this.edges.push(e);
          this.turnByPair.set(`${inId},${outId}`, e.id);
          (this.edges[inId] as Edge).next.push(e.id);
          turns.push(e.id);
        }
      }
      computeConflicts(this.edges, turns);
      const signalised = node.segments.length >= 4;
      // at an uncontrolled T-junction the stem has a stop sign; the through road has priority
      let stopLanes: number[] = [];
      if (!signalised && approaches.length === 3) {
        const axisOf = (l: number) => (this.edges[l] as Edge).axis;
        stopLanes = approaches.filter((l) => approaches.filter((o) => axisOf(o) === axisOf(l)).length === 1);
      }
      this.junctions.push({ node: node.id, signalised, approaches, turns, stopLanes });
    }
    this.buildSlots(city);
    this.buildBusLines();
  }

  edge(id: number): Edge {
    const e = this.edges[id];
    if (!e) throw new Error(`TrafficNetwork: no edge ${id}`);
    return e;
  }

  laneBetween(from: number, to: number): number {
    const id = this.laneByNodes.get(`${from},${to}`);
    if (id === undefined) throw new Error(`TrafficNetwork: no lane ${from}→${to}`);
    return id;
  }

  turnBetween(inLane: number, outLane: number): number {
    const id = this.turnByPair.get(`${inLane},${outLane}`);
    if (id === undefined) throw new Error(`TrafficNetwork: no turn ${inLane}→${outLane}`);
    return id;
  }

  /** World position and heading of a point `s` along an edge, offset `lat` metres to the right. */
  pointAt(edgeId: number, s: number, out: { x: number; z: number; hx: number; hz: number }, lat = 0): void {
    const e = this.edge(edgeId);
    const n = e.cum.length;
    const ss = Math.max(0, Math.min(e.length, s));
    let i = 1;
    while (i < n - 1 && (e.cum[i] as number) < ss) i++;
    const c0 = e.cum[i - 1] as number;
    const c1 = e.cum[i] as number;
    const t = c1 > c0 ? (ss - c0) / (c1 - c0) : 0;
    const x0 = e.pts[(i - 1) * 2] as number;
    const z0 = e.pts[(i - 1) * 2 + 1] as number;
    const x1 = e.pts[i * 2] as number;
    const z1 = e.pts[i * 2 + 1] as number;
    let hx = x1 - x0;
    let hz = z1 - z0;
    const len = Math.hypot(hx, hz) || 1;
    hx /= len;
    hz /= len;
    // extrapolate beyond the ends along the end tangents
    const over = s - ss;
    out.x = x0 + (x1 - x0) * t + hx * over - hz * lat;
    out.z = z0 + (z1 - z0) * t + hz * over + hx * lat;
    out.hx = hx;
    out.hz = hz;
  }

  // ------------------------------------------------------------ parking

  private buildSlots(city: City): void {
    const roads = this.roads;
    const half = roads.roadWidth / 2;
    for (const l of roads.lanes) {
      const list: number[] = [];
      this.slotsByLane.push(list);
      const dx = (l.x1 - l.x0) / l.length;
      const dz = (l.z1 - l.z0) / l.length;
      const margin = 8.5;
      const n = Math.floor((l.length - 2 * margin) / SLOT_PITCH) + 1;
      const start = (l.length - (n - 1) * SLOT_PITCH) / 2;
      for (let k = 0; k < n; k++) {
        const s = start + k * SLOT_PITCH;
        const x = l.x0 + dx * s - dz * PARK_OFFSET;
        const z = l.z0 + dz * s + dx * PARK_OFFSET;
        // the block on the curb side
        const px = x - dz * (half + 3);
        const pz = z + dx * (half + 3);
        const block = city.blocks.find((b) => px >= b.rect.x0 && px <= b.rect.x1 && pz >= b.rect.z0 && pz <= b.rect.z1);
        const slot: Slot = { id: this.slots.length, lane: l.id, s, x, z, block: block ? block.id : -1, kind: 'park', occupant: -1 };
        this.slots.push(slot);
        list.push(slot.id);
        if (block) {
          let arr = this.slotsByBlock.get(block.id);
          if (!arr) this.slotsByBlock.set(block.id, (arr = []));
          arr.push(slot.id);
        }
      }
    }
  }

  // ------------------------------------------------------------ buses

  private buildBusLines(): void {
    const { nx, nz } = this.roads;
    const loops: { name: string; i0: number; i1: number; j0: number; j1: number }[] = [];
    if (nx >= 4 && nz >= 4) loops.push({ name: 'Line 1 · Ring', i0: 1, i1: nx - 2, j0: 1, j1: nz - 2 });
    if (nx >= 5 && nz >= 5) {
      const mi = Math.floor((nx - 1) / 2);
      const mj = Math.floor((nz - 1) / 2);
      loops.push({ name: 'Line 2 · Crosstown', i0: 0, i1: mi + 1, j0: mj, j1: nz - 1 });
    }
    for (const lp of loops) {
      if (lp.i1 <= lp.i0 || lp.j1 <= lp.j0) continue;
      // clockwise seen from above (north = −z): east along j0, south along i1, west along j1, north along i0
      const seq: number[] = [];
      for (let i = lp.i0; i < lp.i1; i++) seq.push(this.roads.node(i, lp.j0).id);
      for (let j = lp.j0; j < lp.j1; j++) seq.push(this.roads.node(lp.i1, j).id);
      for (let i = lp.i1; i > lp.i0; i--) seq.push(this.roads.node(i, lp.j1).id);
      for (let j = lp.j1; j > lp.j0; j--) seq.push(this.roads.node(lp.i0, j).id);
      const lanes = seq.map((n, k) => this.laneBetween(n, seq[(k + 1) % seq.length] as number));
      const edges: number[] = [];
      let length = 0;
      lanes.forEach((l, k) => {
        const t = this.turnBetween(l, lanes[(k + 1) % lanes.length] as number);
        edges.push(l, t);
        length += this.edge(l).length + this.edge(t).length;
      });
      // a stop on every other lane, at the slot nearest the middle of the block
      const stops: number[] = [];
      lanes.forEach((l, k) => {
        if (k % 2 !== 0) return;
        const list = this.slotsByLane[l] ?? [];
        const mid = this.edge(l).length / 2;
        let best = -1;
        for (const id of list) {
          const sl = this.slots[id] as Slot;
          if (sl.kind !== 'park') continue;
          if (best < 0 || Math.abs(sl.s - mid) < Math.abs((this.slots[best] as Slot).s - mid)) best = id;
        }
        if (best >= 0) {
          (this.slots[best] as Slot).kind = 'bus';
          stops.push(best);
        }
      });
      this.busLines.push({ id: this.busLines.length, name: lp.name, edges, stops, length });
    }
  }
}

// ---------------------------------------------------------------- construction helpers

function polyline(pts: number[]): { pts: Float64Array; cum: Float64Array; length: number } {
  const n = pts.length / 2;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    cum[i] = (cum[i - 1] as number) + Math.hypot((pts[i * 2] as number) - (pts[i * 2 - 2] as number), (pts[i * 2 + 1] as number) - (pts[i * 2 - 1] as number));
  }
  return { pts: Float64Array.from(pts), cum, length: cum[n - 1] as number };
}

function laneEdge(l: Lane, roads: RoadNetwork): Edge {
  const p = polyline([l.x0, l.z0, l.x1, l.z1]);
  const dx = (l.x1 - l.x0) / l.length;
  const dz = (l.z1 - l.z0) / l.length;
  void roads;
  return {
    id: l.id,
    kind: 'lane',
    ...p,
    speedLimit: CITY_SPEED,
    lane: l.id,
    node: l.to,
    next: [],
    axis: Math.abs(dx) > 0.5 ? 0 : 1,
    stopS: p.length - STOP_BACK,
    inLane: -1,
    outLane: -1,
    turn: 'straight',
    conflicts: [],
    dir0: [dx, dz],
    dir1: [dx, dz],
  };
}

function turnEdge(id: number, a: Lane, b: Lane, node: number): Edge {
  const ax = (a.x1 - a.x0) / a.length;
  const az = (a.z1 - a.z0) / a.length;
  const bx = (b.x1 - b.x0) / b.length;
  const bz = (b.z1 - b.z0) / b.length;
  const cross = ax * bz - az * bx;
  const turn: TurnKind = Math.abs(cross) < 0.5 ? 'straight' : cross > 0 ? 'right' : 'left';
  const pts: number[] = [];
  let limit = CITY_SPEED;
  if (turn === 'straight') {
    pts.push(a.x1, a.z1, b.x0, b.z0);
  } else {
    // control point: where the incoming and outgoing lane lines meet
    const cx = Math.abs(ax) > 0.5 ? b.x0 : a.x1;
    const cz = Math.abs(ax) > 0.5 ? a.z1 : b.z0;
    const N = 10;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      const u = 1 - t;
      pts.push(u * u * a.x1 + 2 * u * t * cx + t * t * b.x0, u * u * a.z1 + 2 * u * t * cz + t * t * b.z0);
    }
    const r = Math.hypot(cx - a.x1, cz - a.z1);
    limit = Math.max(3.5, Math.min(8, Math.sqrt(2.6 * r)));
  }
  const p = polyline(pts);
  return {
    id,
    kind: 'turn',
    ...p,
    speedLimit: limit,
    lane: -1,
    node,
    next: [b.id],
    axis: Math.abs(ax) > 0.5 ? 0 : 1,
    stopS: p.length,
    inLane: a.id,
    outLane: b.id,
    turn,
    conflicts: [],
    dir0: [ax, az],
    dir1: [bx, bz],
  };
}

/** Resample a polyline every `step` metres. */
function resample(e: Edge, step: number): number[] {
  const out: number[] = [];
  const n = Math.max(2, Math.ceil(e.length / step) + 1);
  const tmp = { x: 0, z: 0, hx: 0, hz: 0 };
  for (let k = 0; k < n; k++) {
    const s = (e.length * k) / (n - 1);
    // inline pointAt without the network instance
    let i = 1;
    while (i < e.cum.length - 1 && (e.cum[i] as number) < s) i++;
    const c0 = e.cum[i - 1] as number;
    const c1 = e.cum[i] as number;
    const t = c1 > c0 ? (s - c0) / (c1 - c0) : 0;
    tmp.x = (e.pts[(i - 1) * 2] as number) * (1 - t) + (e.pts[i * 2] as number) * t;
    tmp.z = (e.pts[(i - 1) * 2 + 1] as number) * (1 - t) + (e.pts[i * 2 + 1] as number) * t;
    out.push(tmp.x, tmp.z);
  }
  return out;
}

/** Minimum clearance between two paths below which they may not be used at the same time. */
export const CONFLICT_CLEARANCE = 2.6;

function computeConflicts(edges: Edge[], turns: number[]): void {
  const samples = new Map<number, number[]>();
  for (const t of turns) samples.set(t, resample(edges[t] as Edge, 0.5));
  for (let i = 0; i < turns.length; i++) {
    for (let j = i + 1; j < turns.length; j++) {
      const a = edges[turns[i] as number] as Edge;
      const b = edges[turns[j] as number] as Edge;
      if (a.inLane === b.inLane) continue; // same approach: ordinary car following
      let conflict = a.outLane === b.outLane;
      if (!conflict) {
        const pa = samples.get(a.id) as number[];
        const pb = samples.get(b.id) as number[];
        const c2 = CONFLICT_CLEARANCE * CONFLICT_CLEARANCE;
        outer: for (let p = 0; p < pa.length; p += 2) {
          for (let q = 0; q < pb.length; q += 2) {
            const dx = (pa[p] as number) - (pb[q] as number);
            const dz = (pa[p + 1] as number) - (pb[q + 1] as number);
            if (dx * dx + dz * dz < c2) {
              conflict = true;
              break outer;
            }
          }
        }
      }
      if (conflict) {
        a.conflicts.push(b.id);
        b.conflicts.push(a.id);
      }
    }
  }
}
