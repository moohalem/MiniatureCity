/**
 * Shortest-time routing over the edge graph (Dijkstra with a binary heap).
 * Edge cost = length / observed speed on that lane + a small penalty per turn,
 * so routes bend around congested streets.
 */
import type { Edge, TrafficNetwork } from './TrafficNetwork';

const TURN_PENALTY = { straight: 0, right: 1.5, left: 3.5 } as const;

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(k: number, v: number): void {
    const ks = this.keys;
    const vs = this.vals;
    let i = ks.length;
    ks.push(k);
    vs.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((ks[p] as number) <= k) break;
      ks[i] = ks[p] as number;
      vs[i] = vs[p] as number;
      i = p;
    }
    ks[i] = k;
    vs[i] = v;
  }
  pop(): [number, number] {
    const ks = this.keys;
    const vs = this.vals;
    const k0 = ks[0] as number;
    const v0 = vs[0] as number;
    const k = ks.pop() as number;
    const v = vs.pop() as number;
    const n = ks.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && (ks[r] as number) < (ks[l] as number) ? r : l;
        if ((ks[c] as number) >= k) break;
        ks[i] = ks[c] as number;
        vs[i] = vs[c] as number;
        i = c;
      }
      ks[i] = k;
      vs[i] = v;
    }
    return [k0, v0];
  }
}

export class Router {
  private readonly dist: Float64Array;
  private readonly prev: Int32Array;
  /** Smoothed observed speed per edge (m/s). */
  readonly speed: Float64Array;
  routesComputed = 0;

  constructor(private readonly net: TrafficNetwork) {
    const n = net.edges.length;
    this.dist = new Float64Array(n);
    this.prev = new Int32Array(n);
    this.speed = new Float64Array(n);
    net.edges.forEach((e, i) => (this.speed[i] = e.speedLimit));
  }

  private cost(e: Edge): number {
    const v = Math.max(1.5, Math.min(e.speedLimit, this.speed[e.id] as number));
    return e.length / v + (e.kind === 'turn' ? TURN_PENALTY[e.turn] : 0);
  }

  /**
   * Edge sequence from lane `fromLane` (front at `fromS`) to lane `toLane` (stopping at `toS`).
   * Returns null if unreachable.
   */
  route(fromLane: number, fromS: number, toLane: number, toS: number): number[] | null {
    this.routesComputed++;
    if (fromLane === toLane && toS > fromS + 0.5) return [fromLane];
    const { dist, prev } = this;
    dist.fill(Infinity);
    prev.fill(-1);
    const heap = new MinHeap();
    const start = this.net.edge(fromLane);
    const startRemain = (start.length - fromS) / Math.max(1.5, this.speed[fromLane] as number);
    for (const t of start.next) {
      const d = startRemain + this.cost(this.net.edge(t));
      if (d < (dist[t] as number)) {
        dist[t] = d;
        prev[t] = -2; // reached directly from the start lane
        heap.push(d, t);
      }
    }
    let found = false;
    while (heap.size > 0) {
      const [d, id] = heap.pop();
      if (d > (dist[id] as number)) continue;
      if (id === toLane) {
        found = true;
        break;
      }
      const e = this.net.edge(id);
      for (const nId of e.next) {
        const n = this.net.edge(nId);
        // the destination lane only costs the part up to the stop
        const c = nId === toLane ? toS / Math.max(1.5, this.speed[nId] as number) : this.cost(n);
        const nd = d + c;
        if (nd < (dist[nId] as number)) {
          dist[nId] = nd;
          prev[nId] = id;
          heap.push(nd, nId);
        }
      }
    }
    if (!found) return null;
    const path: number[] = [];
    let cur = toLane;
    let guard = 0;
    while (cur !== -2 && guard++ < 10000) {
      path.push(cur);
      cur = prev[cur] as number;
      if (cur === -1) return null;
    }
    path.push(fromLane);
    path.reverse();
    return path;
  }

  /** Blend an observed mean speed into an edge's estimate. */
  observe(edge: number, meanSpeed: number, weight: number): void {
    const s = this.speed[edge] as number;
    this.speed[edge] = s + (meanSpeed - s) * weight;
  }
}
