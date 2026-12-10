import type { CityConfig } from '../core/Config';
import type { Side } from './City';
import { SIDE_DIR } from './City';

/** Intersection at grid crossing (i, j). */
export interface RoadNode {
  id: number;
  i: number;
  j: number;
  x: number;
  z: number;
  /** Ids of segments meeting here. */
  segments: number[];
}

/** Undirected road between two adjacent intersections. */
export interface RoadSegment {
  id: number;
  a: number;
  b: number;
  /** 'x' runs east–west, 'z' runs north–south. */
  axis: 'x' | 'z';
  /** Index of the road line this segment belongs to (shared by all segments of one street). */
  line: number;
  name: string;
  length: number;
}

/** One directed traffic lane along a segment, from intersection edge to intersection edge. */
export interface Lane {
  id: number;
  segment: number;
  from: number;
  to: number;
  dir: Side;
  /** 0 = lane nearest the centre line. */
  index: number;
  /** Lateral offset of the lane centre from the road centre line, to the right of travel. */
  offset: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  length: number;
}

const sideOf = (dx: number, dz: number): Side => (dx > 0 ? 0 : dz > 0 ? 1 : dx < 0 ? 2 : 3);

/** Directed road graph for a rectangular street grid with right-hand traffic. */
export class RoadNetwork {
  readonly nodes: RoadNode[] = [];
  readonly segments: RoadSegment[] = [];
  readonly lanes: Lane[] = [];
  /** For each lane, the lanes a vehicle may continue into at its end node (no U-turns). */
  readonly laneNext: number[][] = [];
  readonly nx: number;
  readonly nz: number;
  readonly pitch: number;
  readonly originX: number;
  readonly originZ: number;
  readonly roadWidth: number;
  readonly laneWidth: number;

  private constructor(cfg: CityConfig) {
    this.nx = cfg.blocksX + 1;
    this.nz = cfg.blocksZ + 1;
    this.pitch = cfg.blockSize + cfg.roadWidth;
    this.originX = -(cfg.blocksX * this.pitch) / 2;
    this.originZ = -(cfg.blocksZ * this.pitch) / 2;
    this.roadWidth = cfg.roadWidth;
    this.laneWidth = cfg.laneWidth;
  }

  static grid(cfg: CityConfig, lineNames?: (axis: 'x' | 'z', line: number) => string): RoadNetwork {
    if (cfg.lanesPerDirection * cfg.laneWidth * 2 > cfg.roadWidth + 1e-9) {
      throw new Error('RoadNetwork: lanes do not fit in road width');
    }
    const net = new RoadNetwork(cfg);
    for (let j = 0; j < net.nz; j++) {
      for (let i = 0; i < net.nx; i++) {
        net.nodes.push({ id: net.nodes.length, i, j, x: net.nodeX(i), z: net.nodeZ(j), segments: [] });
      }
    }
    const addSeg = (a: RoadNode, b: RoadNode, axis: 'x' | 'z', line: number) => {
      const seg: RoadSegment = {
        id: net.segments.length,
        a: a.id,
        b: b.id,
        axis,
        line,
        name: lineNames ? lineNames(axis, line) : `${axis === 'x' ? 'Avenue' : 'Street'} ${line + 1}`,
        length: Math.hypot(b.x - a.x, b.z - a.z),
      };
      net.segments.push(seg);
      a.segments.push(seg.id);
      b.segments.push(seg.id);
    };
    for (let j = 0; j < net.nz; j++) for (let i = 0; i + 1 < net.nx; i++) addSeg(net.node(i, j), net.node(i + 1, j), 'x', j);
    for (let i = 0; i < net.nx; i++) for (let j = 0; j + 1 < net.nz; j++) addSeg(net.node(i, j), net.node(i, j + 1), 'z', i);

    const half = cfg.roadWidth / 2;
    for (const seg of net.segments) {
      for (const [fromId, toId] of [
        [seg.a, seg.b],
        [seg.b, seg.a],
      ] as const) {
        const f = net.nodes[fromId] as RoadNode;
        const t = net.nodes[toId] as RoadNode;
        const len = Math.hypot(t.x - f.x, t.z - f.z);
        const dx = (t.x - f.x) / len;
        const dz = (t.z - f.z) / len;
        // right of travel (y up, north = −z): (−dz, dx)
        const rx = -dz;
        const rz = dx;
        for (let k = 0; k < cfg.lanesPerDirection; k++) {
          const off = (k + 0.5) * cfg.laneWidth;
          net.lanes.push({
            id: net.lanes.length,
            segment: seg.id,
            from: fromId,
            to: toId,
            dir: sideOf(dx, dz),
            index: k,
            offset: off,
            x0: f.x + dx * half + rx * off,
            z0: f.z + dz * half + rz * off,
            x1: t.x - dx * half + rx * off,
            z1: t.z - dz * half + rz * off,
            length: len - 2 * half,
          });
        }
      }
    }
    const lanesFrom: number[][] = net.nodes.map(() => []);
    for (const l of net.lanes) (lanesFrom[l.from] as number[]).push(l.id);
    for (const l of net.lanes) {
      const outs = (lanesFrom[l.to] as number[]).filter((o) => (net.lanes[o] as Lane).to !== l.from);
      net.laneNext.push(outs.length > 0 ? outs : [...(lanesFrom[l.to] as number[])]);
    }
    return net;
  }

  nodeX(i: number): number {
    return this.originX + i * this.pitch;
  }

  nodeZ(j: number): number {
    return this.originZ + j * this.pitch;
  }

  node(i: number, j: number): RoadNode {
    const n = this.nodes[j * this.nx + i];
    if (!n) throw new Error(`RoadNetwork: no node (${i}, ${j})`);
    return n;
  }

  /** Unit direction vector for a side. */
  static dir(side: Side): readonly [number, number] {
    return SIDE_DIR[side] as readonly [number, number];
  }

  /** Nodes reachable from `start` following lane connectivity (forward or reverse). */
  private reach(start: number, reverse: boolean): Set<number> {
    const prev: number[][] = this.lanes.map(() => []);
    if (reverse) this.laneNext.forEach((outs, l) => outs.forEach((o) => (prev[o] as number[]).push(l)));
    const adj = reverse ? prev : this.laneNext;
    const seen = new Set<number>([start]);
    const q = [start];
    while (q.length) {
      const l = q.pop() as number;
      for (const o of adj[l] as number[]) if (!seen.has(o)) (seen.add(o), q.push(o));
    }
    return seen;
  }

  /** True when every lane can reach every other lane (strongly connected lane graph). */
  isStronglyConnected(): boolean {
    if (this.lanes.length === 0) return false;
    return this.reach(0, false).size === this.lanes.length && this.reach(0, true).size === this.lanes.length;
  }

  /** Nearest segment centre line to a point, with the distance to it. */
  nearestSegment(x: number, z: number): { segment: RoadSegment; distance: number } {
    let best: RoadSegment | null = null;
    let bd = Infinity;
    for (const s of this.segments) {
      const a = this.nodes[s.a] as RoadNode;
      const b = this.nodes[s.b] as RoadNode;
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez)));
      const d = Math.hypot(a.x + ex * t - x, a.z + ez * t - z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (!best) throw new Error('RoadNetwork: empty');
    return { segment: best, distance: bd };
  }
}
