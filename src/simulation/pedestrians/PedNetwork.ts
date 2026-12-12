/**
 * Pedestrian navigation graph, built from the city's sidewalks, crosswalks,
 * park paths and building entrances. Plain data, no Three.js.
 *
 * Sidewalks: every block is ringed by a 3 m sidewalk. People walk along a line
 * `WALK_C` metres in from the curb (street trees stand on the 1.5 m line), with a
 * lateral band that narrows where trees or bus shelters stand.
 *
 * Crossings: a straight edge from the sidewalk corner of one block to the facing
 * corner of the next, through the painted zebra at the end of the road segment.
 * Each crossing knows the traffic lanes it cuts (the lane arriving at the junction
 * and the lane leaving it) so pedestrians and vehicles can give way to each other.
 */
import type { Block, City, Rect, Walkway } from '../../world/City';
import { rectHas } from '../../world/City';
import { LotFrame, primitiveFootprint } from '../../world/LotFrame';
import type { TrafficNetwork } from '../traffic/TrafficNetwork';
import { PARK_OFFSET } from '../traffic/TrafficNetwork';

export interface PedNetworkOptions {
  /**
   * Connect civic-plaza forecourts (benches + plaza spots) and outdoor school
   * grounds entry paths to the sidewalk graph. Defaults to `true`; set to `false`
   * only for frozen v0.5.2 legacy golden-hash compatibility tests.
   */
  connectPublicVenues?: boolean;
}

/** Distance of the walking line from the curb. */
export const WALK_C = 2.25;

/**
 * Phase 8D.3a: is the world point (x, z) on crossing `cr`'s roadway, i.e. strictly between the two curbs and
 * within `alongPad` metres of the painted zebra measured along the road? This is the one geometric
 * definition of "physically on a crossing's tarmac", shared by the build-time and spawn assertions and by
 * the occupancy ground-truth tests. `band` spans the road surface curb to curb across the road.
 */
export function onCrossingRoadway(cr: Crossing, x: number, z: number, alongPad = 0): boolean {
  const b = cr.band;
  // roadAxis 0: the road runs along x, so x is along the road and z runs from curb to curb
  if (cr.roadAxis === 0) return x > b.x0 - alongPad && x < b.x1 + alongPad && z > b.z0 && z < b.z1;
  return z > b.z0 - alongPad && z < b.z1 + alongPad && x > b.x0 && x < b.x1;
}

/** Closest a walker's centre comes to the curb (signal poles and lamps stand nearer). */
const MIN_C = 1.05;
/** Farthest from the curb (sidewalk inner edge is at 3 m; body radius ~0.22). */
const MAX_C = 2.78;
/** Gap between the junction box and the near edge of the zebra, and the zebra length. */
const ZEBRA_OFF = 0.3;
const ZEBRA_LEN = 2.8;

export type PNodeKind = 'corner' | 'side' | 'door' | 'path';
export type PEdgeKind = 'sidewalk' | 'crossing' | 'door' | 'path';

export interface PNode {
  id: number;
  x: number;
  z: number;
  /** Ground height. */
  y: number;
  kind: PNodeKind;
  block: number;
  /** Building whose entrance this is (door nodes), else −1. */
  building: number;
  edges: number[];
}

/** A lateral restriction over a stretch of an edge: lat must stay ≥ latMin. */
export interface LatLimit {
  t0: number;
  t1: number;
  latMin: number;
}

export interface PEdge {
  id: number;
  a: number;
  b: number;
  kind: PEdgeKind;
  len: number;
  /** Unit direction a → b. */
  dx: number;
  dz: number;
  /** Lateral unit normal (sidewalks: towards the block interior). */
  nx: number;
  nz: number;
  latMin: number;
  latMax: number;
  limits: LatLimit[];
  /** Crossing id for crossing edges, else −1. */
  crossing: number;
  block: number;
  /** Routing cost (length plus penalties). */
  cost: number;
}

export interface Crossing {
  id: number;
  edge: number;
  /** Junction node (road network) at the end of the crossed segment. */
  junction: number;
  /** Axis the crossed road runs along (0 = x, 1 = z). */
  roadAxis: 0 | 1;
  /** Signal axis whose green lets people walk here (parallel traffic). */
  walkAxis: 0 | 1;
  /** Lanes arriving at the junction across this zebra, and lanes leaving it. */
  inLanes: number[];
  outLanes: number[];
  /** Positions along the edge (from node a) where the roadway starts and ends. */
  roadT0: number;
  roadT1: number;
  /** World rectangle of the painted zebra. */
  band: Rect;
  // --- live state, owned by the pedestrian system
  /** People currently on the roadway part. */
  onRoad: number;
  /** Someone is waiting at the curb with a walk signal, held back only by vehicles. */
  claim: boolean;
  /** People waiting at either curb. */
  waiting: number;
  /**
   * Phase 8D.3a (CityLife only): `PedestrianSystem.pedTick` of the last end-of-step recount that found
   * `onRoad === 0`, or −1. Written only by that recount (and reset on `attachCityLife`).
   */
  lastZeroTick: number;
}

export interface Seat {
  id: number;
  x: number;
  z: number;
  y: number;
  /** Facing direction while seated. */
  hx: number;
  hz: number;
  /** Node on the path in front of the bench. */
  node: number;
  block: number;
  occupant: number;
}

export type SpotKind = 'park' | 'plaza';

/** A place where a small group stands and talks. */
export interface Spot {
  id: number;
  x: number;
  z: number;
  y: number;
  node: number;
  block: number;
  kind: SpotKind;
  /** Pedestrian ids standing here. */
  members: number[];
}

// ------------------------------------------------------------------ obstacles

/** Coarse spatial index of static solids, for validating where people may stand. */
class Obstacles {
  private readonly cell = 4;
  private readonly grid = new Map<number, number[]>();
  private readonly circles: [number, number, number][] = [];
  private readonly rects: Rect[] = [];

  addCircle(x: number, z: number, r: number): void {
    const id = this.circles.length;
    this.circles.push([x, z, r]);
    this.index(x - r, z - r, x + r, z + r, id);
  }

  addRect(r: Rect): void {
    const id = this.rects.length;
    this.rects.push(r);
    this.index(r.x0, r.z0, r.x1, r.z1, -1 - id);
  }

  private key(i: number, j: number): number {
    return (i + 4096) * 8192 + (j + 4096);
  }

  private index(x0: number, z0: number, x1: number, z1: number, id: number): void {
    const c = this.cell;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) {
      for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
        const k = this.key(i, j);
        let a = this.grid.get(k);
        if (!a) this.grid.set(k, (a = []));
        a.push(id);
      }
    }
  }

  /** Does a disc of radius `pad` at (x, z) touch any obstacle? */
  hit(x: number, z: number, pad: number): boolean {
    const c = this.cell;
    for (let i = Math.floor((x - pad) / c); i <= Math.floor((x + pad) / c); i++) {
      for (let j = Math.floor((z - pad) / c); j <= Math.floor((z + pad) / c); j++) {
        const list = this.grid.get(this.key(i, j));
        if (!list) continue;
        for (const id of list) {
          if (id >= 0) {
            const [cx, cz, r] = this.circles[id] as [number, number, number];
            if (Math.hypot(cx - x, cz - z) < r + pad) return true;
          } else {
            const q = this.rects[-1 - id] as Rect;
            if (x > q.x0 - pad && x < q.x1 + pad && z > q.z0 - pad && z < q.z1 + pad) return true;
          }
        }
      }
    }
    return false;
  }

  /** Is the straight segment clear for a body of radius `pad`? */
  clear(ax: number, az: number, bx: number, bz: number, pad: number): boolean {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / 0.25));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      if (this.hit(ax + (bx - ax) * t, az + (bz - az) * t, pad)) return false;
    }
    return true;
  }
}

/** How to reach a point at the curb from the sidewalk network. */
export interface CurbAccess {
  /** Nearest network node on the same side of the block. */
  node: number;
  block: number;
  /** Point on the inner walking line (clear of shelters and street trees) level with the node, and level with the target. */
  nx: number;
  nz: number;
  ix: number;
  iz: number;
  /** Point at the curb edge, level with the target. */
  ex: number;
  ez: number;
  /** Unit vector from the curb into the block. */
  inx: number;
  inz: number;
}

/** Distance from the curb of the line people take for short walks along the sidewalk to the curb. */
const INNER_C = 2.65;

// ------------------------------------------------------------------ network

export class PedNetwork {
  readonly nodes: PNode[] = [];
  readonly edges: PEdge[] = [];
  readonly crossings: Crossing[] = [];
  readonly seats: Seat[] = [];
  readonly spots: Spot[] = [];
  /** Door node per building id (−1 when unreachable). */
  readonly doorNode: number[];
  /** Sidewalk node where each building's door path starts. */
  readonly doorFoot: number[];
  /** Crossing ids by the traffic lane they cut, arriving at / leaving the junction. */
  readonly crossingByInLane = new Map<number, number[]>();
  readonly crossingByOutLane = new Map<number, number[]>();
  /** Walking-line rectangle of each block's sidewalk ring. */
  readonly walkRect: Rect[] = [];
  private readonly obstacles = new Obstacles();
  /** Nodes along each block side, sorted by distance along the walking line. */
  private readonly sideNodes: { t: number; node: number }[][][];
  private readonly nodeKey = new Map<string, number>();

  constructor(
    readonly city: City,
    traffic: TrafficNetwork | null,
    opts: PedNetworkOptions = {},
  ) {
    const curbY = city.curbHeight;
    const connectPublicVenues = opts.connectPublicVenues ?? true;
    this.doorNode = city.buildings.map(() => -1);
    this.doorFoot = city.buildings.map(() => -1);
    this.collectObstacles();

    // sidewalk attach points per block side, gathered first so each side is chained once
    const attach: { t: number; node: number }[][][] = city.blocks.map(() => [[], [], [], []]);
    const limits: LatLimit[][][] = city.blocks.map(() => [[], [], [], []]);
    for (const b of city.blocks) this.walkRect[b.id] = inset(b.rect, WALK_C);
    this.sideNodes = city.blocks.map(() => [[], [], [], []]);

    // corners
    const cornerNode: number[][] = city.blocks.map((b) => {
      const r = this.walkRect[b.id] as Rect;
      return [
        this.addNode(r.x0, r.z0, curbY, 'corner', b.id),
        this.addNode(r.x1, r.z0, curbY, 'corner', b.id),
        this.addNode(r.x1, r.z1, curbY, 'corner', b.id),
        this.addNode(r.x0, r.z1, curbY, 'corner', b.id),
      ];
    });

    // street trees and bus shelters narrow the sidewalk
    for (const tr of city.trees) {
      const hit = this.sideAt(tr.x, tr.z);
      if (!hit || hit.c < 0.8 || hit.c > 2.2) continue;
      (limits[hit.block] as LatLimit[][])[hit.side]?.push({ t0: hit.t - 1.0, t1: hit.t + 1.0, latMin: 2.0 - WALK_C });
    }
    if (traffic) {
      const p = { x: 0, z: 0, hx: 0, hz: 0 };
      const curbFromSlot = traffic.roads.roadWidth / 2 - traffic.roads.laneWidth / 2 - PARK_OFFSET + 1.7;
      for (const s of traffic.slots) {
        if (s.kind !== 'bus') continue;
        traffic.pointAt(s.lane, s.s, p, PARK_OFFSET + curbFromSlot);
        const hit = this.sideAt(p.x, p.z);
        if (!hit) continue;
        (limits[hit.block] as LatLimit[][])[hit.side]?.push({ t0: hit.t - 2.0, t1: hit.t + 2.8, latMin: 2.58 - WALK_C });
        this.obstacles.addRect({ x0: p.x - 1.7, x1: p.x + 1.7, z0: p.z - 1.7, z1: p.z + 1.7 });
      }
    }

    // building entrances
    for (const bld of city.buildings) {
      const blk = city.blocks[bld.blockId] as Block;
      const r = this.walkRect[blk.id] as Rect;
      const side = bld.front;
      const t = side === 1 || side === 3 ? bld.door.x - r.x0 : bld.door.z - r.z0;
      const len = side === 1 || side === 3 ? r.x1 - r.x0 : r.z1 - r.z0;
      if (t < 1 || t > len - 1) continue;
      const [fx, fz] = this.sidePoint(r, side, t);
      const foot = this.addNode(fx, fz, curbY, 'side', blk.id);
      const door = this.addNode(bld.door.x, bld.door.z, curbY + 0.015, 'door', blk.id);
      (this.nodes[door] as PNode).building = bld.id;
      (attach[blk.id] as { t: number; node: number }[][])[side]?.push({ t, node: foot });
      this.addEdge(foot, door, 'door', blk.id, -0.25, 0.25);
      this.doorNode[bld.id] = door;
      this.doorFoot[bld.id] = foot;
    }

    // park paths (and optional civic-plaza / school-grounds public venue access)
    this.buildParks(attach, connectPublicVenues);

    // chain every side: corner → attach points → corner
    for (const b of city.blocks) {
      const c = cornerNode[b.id] as number[];
      // side order: 3 (north, x0→x1), 0 (east, z0→z1), 1 (south, x0→x1), 2 (west, z0→z1)
      const ends: Record<number, [number, number]> = { 3: [c[0] as number, c[1] as number], 0: [c[1] as number, c[2] as number], 1: [c[3] as number, c[2] as number], 2: [c[0] as number, c[3] as number] };
      for (const side of [0, 1, 2, 3]) {
        const [s0, s1] = ends[side] as [number, number];
        const pts = ((attach[b.id] as { t: number; node: number }[][])[side] as { t: number; node: number }[]).slice().sort((p, q) => p.t - q.t);
        const chain = [s0, ...pts.map((p) => p.node), s1];
        const r = this.walkRect[b.id] as Rect;
        const sideLen = side === 1 || side === 3 ? r.x1 - r.x0 : r.z1 - r.z0;
        (this.sideNodes[b.id] as { t: number; node: number }[][])[side] = [{ t: 0, node: s0 }, ...pts, { t: sideLen, node: s1 }];
        let tPrev = 0;
        const lim = (limits[b.id] as LatLimit[][])[side] as LatLimit[];
        for (let k = 0; k + 1 < chain.length; k++) {
          const a = chain[k] as number;
          const bb = chain[k + 1] as number;
          if (a === bb) continue;
          const e = this.addEdge(a, bb, 'sidewalk', b.id, MIN_C - WALK_C, MAX_C - WALK_C, inwardOf(side));
          const edge = this.edges[e] as PEdge;
          const tA = tPrev;
          for (const l of lim) {
            const t0 = l.t0 - tA;
            const t1 = l.t1 - tA;
            if (t1 > 0 && t0 < edge.len) edge.limits.push({ t0, t1, latMin: l.latMin });
          }
          tPrev += edge.len;
        }
      }
    }

    this.buildCrossings(cornerNode, traffic);
  }

  // ---------------------------------------------------------------- building

  private collectObstacles(): void {
    const o = this.obstacles;
    for (const t of this.city.trees) o.addCircle(t.x, t.z, t.kind === 'bush' ? 0.7 : 0.45);
    for (const d of this.city.details) if (d.sy >= 0.3) o.addRect(primitiveFootprint(d));
    for (const p of this.city.props) {
      if (p.kind === 'bench') o.addCircle(p.x, p.z, 0.8);
      else o.addCircle(p.x, p.z, 0.25);
    }
    for (const b of this.city.buildings) for (const p of b.parts) if (p.sy >= 0.3) o.addRect(primitiveFootprint(p));
  }

  /** Which sidewalk side a point lies on, its distance along the walking line and from the curb. */
  private sideAt(x: number, z: number): { block: number; side: number; t: number; c: number } | null {
    for (const b of this.city.blocks) {
      const R = b.rect;
      if (!rectHas(R, x, z)) continue;
      const r = this.walkRect[b.id] as Rect;
      const dN = z - R.z0;
      const dS = R.z1 - z;
      const dW = x - R.x0;
      const dE = R.x1 - x;
      const m = Math.min(dN, dS, dW, dE);
      if (m > 3) return null;
      if (m === dN) return { block: b.id, side: 3, t: x - r.x0, c: dN };
      if (m === dS) return { block: b.id, side: 1, t: x - r.x0, c: dS };
      if (m === dW) return { block: b.id, side: 2, t: z - r.z0, c: dW };
      return { block: b.id, side: 0, t: z - r.z0, c: dE };
    }
    return null;
  }

  private sidePoint(r: Rect, side: number, t: number): [number, number] {
    if (side === 3) return [r.x0 + t, r.z0];
    if (side === 1) return [r.x0 + t, r.z1];
    if (side === 2) return [r.x0, r.z0 + t];
    return [r.x1, r.z0 + t];
  }

  /**
   * Synthesize obstacle-free interior walkways for `civic-plaza` forecourts
   * (linking existing Town Hall benches & plaza spots) and outdoor `school`
   * sports grounds (providing a connected entry node without touching interiors).
   */
  private synthesizePublicVenueWalkways(): Walkway[] {
    const out: Walkway[] = [];
    const y = this.city.curbHeight + 0.015;
    for (const blk of this.city.blocks) {
      if (blk.kind === 'civic-plaza') {
        const hall = this.city.buildings.find((b) => b.blockId === blk.id && b.category === 'civic');
        if (!hall) continue;
        const f = new LotFrame(blk.inner, hall.front, y);
        const pad = 0.45;
        // Side promenades alongside the avenues of trees and benches (benches sit at |u| = f.W/2 - 4.3)
        const uProm = Math.max(0, f.W / 2 - 6.1);
        const promXs: number[] = [];
        for (const side of [-1, 1]) {
          const u = side * uProm;
          const [ax, az] = f.pt(u, 0.25);
          const [bx, bz] = f.pt(u, f.D - 0.25);
          if (this.obstacles.clear(ax, az, bx, bz, pad)) {
            out.push({ block: blk.id, ax, az, bx, bz });
            promXs.push(u);
          } else {
            // Try shorter forecourt-only promenade up to just ahead of Town Hall
            const vStop = Math.max(8, f.D * 0.36 - 5.2);
            const [cx, cz] = f.pt(u, vStop);
            if (this.obstacles.clear(ax, az, cx, cz, pad)) {
              out.push({ block: blk.id, ax, az, bx: cx, bz: cz });
              promXs.push(u);
            }
          }
        }
        // Optional forecourt cross-walk connecting both side promenades behind the fountain
        if (promXs.length === 2) {
          const vCross = Math.min(f.D * 0.36 - 5.0, 10.4);
          if (vCross > 9.3) {
            const [ax, az] = f.pt(promXs[0] as number, vCross);
            const [bx, bz] = f.pt(promXs[1] as number, vCross);
            if (this.obstacles.clear(ax, az, bx, bz, pad)) {
              out.push({ block: blk.id, ax, az, bx, bz });
            }
          }
        }
      } else if (blk.kind === 'school') {
        const sch = this.city.buildings.find((b) => b.blockId === blk.id && b.category === 'school');
        if (!sch) continue;
        const f = new LotFrame(blk.inner, sch.front, y);
        const u0 = -f.W / 2 + 1.5;
        const u1 = f.W / 2 - 1.5;
        const fu0 = u0 + 13.5;
        const fu1 = u1;
        const fieldV0 = 17;
        const fv1 = f.D - 1.5;
        if (fu1 - fu0 < 6 || fv1 - fieldV0 < 6) continue;
        const mu = (fu0 + fu1) / 2;
        const mv = (fieldV0 + fv1) / 2;
        // Connect right sidewalk edge (u = f.W/2) or rear sidewalk edge (v = f.D) onto the outdoor sports field perimeter
        const [rx0, rz0] = f.pt(f.W / 2 - 0.25, mv);
        const [rx1, rz1] = f.pt(Math.max(fu0 + 1, f.W / 2 - 3.6), mv);
        if (this.obstacles.clear(rx0, rz0, rx1, rz1, 0.45)) {
          out.push({ block: blk.id, ax: rx0, az: rz0, bx: rx1, bz: rz1 });
        } else {
          const [bx0, bz0] = f.pt(mu, f.D - 0.25);
          const [bx1, bz1] = f.pt(mu, Math.max(fieldV0 + 1, f.D - 3.6));
          if (this.obstacles.clear(bx0, bz0, bx1, bz1, 0.45)) {
            out.push({ block: blk.id, ax: bx0, az: bz0, bx: bx1, bz: bz1 });
          }
        }
      }
    }
    return out;
  }

  private buildParks(attach: { t: number; node: number }[][][], connectPublicVenues: boolean): void {
    const city = this.city;
    const y = city.curbHeight + 0.015;
    // benches: split their path at the foot point
    const splits = new Map<number, { t: number; x: number; z: number; seat: number[] }[]>();
    const walkways = connectPublicVenues ? [...city.walkways, ...this.synthesizePublicVenueWalkways()] : city.walkways;
    for (const p of city.props) {
      if (p.kind !== 'bench') continue;
      let best = -1;
      let bd = 3.2;
      let bt = 0;
      walkways.forEach((w, i) => {
        const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
        if (len < 1e-3) return;
        const t = Math.max(0, Math.min(len, ((p.x - w.ax) * (w.bx - w.ax) + (p.z - w.az) * (w.bz - w.az)) / len));
        const d = Math.hypot(w.ax + ((w.bx - w.ax) * t) / len - p.x, w.az + ((w.bz - w.az) * t) / len - p.z);
        if (d < bd && t > 1 && t < len - 1) {
          bd = d;
          best = i;
          bt = t;
        }
      });
      if (best < 0) continue;
      const w = walkways[best] as (typeof walkways)[number];
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
      const fx = w.ax + ((w.bx - w.ax) * bt) / len;
      const fz = w.az + ((w.bz - w.az) * bt) / len;
      const hx = (fx - p.x) / bd;
      const hz = (fz - p.z) / bd;
      const seats: number[] = [];
      for (const s of [-0.45, 0.45]) {
        const sx = p.x - hx * 0.04 - hz * s;
        const sz = p.z - hz * 0.04 + hx * s;
        seats.push(this.seats.push({ id: this.seats.length, x: sx, z: sz, y, hx, hz, node: -1, block: w.block, occupant: -1 }) - 1);
      }
      let a = splits.get(best);
      if (!a) splits.set(best, (a = []));
      a.push({ t: bt, x: fx, z: fz, seat: seats });
    }
    // talking spots on the lawn/forecourt beside long park & civic-plaza paths (never on school grounds)
    const spotSplits = new Map<number, { t: number; x: number; z: number; spot: number }[]>();
    walkways.forEach((w, i) => {
      const blk = city.blocks[w.block] as Block;
      if (blk.kind === 'school') return;
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
      if (len < 10) return;
      const ux = (w.bx - w.ax) / len;
      const uz = (w.bz - w.az) / len;
      const spotKind: SpotKind = blk.kind === 'civic-plaza' ? 'plaza' : 'park';
      for (let t = 6; t < len - 4; t += 13) {
        for (const side of [1, -1]) {
          const fx = w.ax + ux * t;
          const fz = w.az + uz * t;
          const sx = fx - uz * side * 3.1;
          const sz = fz + ux * side * 3.1;
          if (!rectHas(inset(blk.inner, 1.4), sx, sz)) continue;
          if (this.obstacles.hit(sx, sz, 1.3) || !this.obstacles.clear(fx - uz * side * 1.2, fz + ux * side * 1.2, sx, sz, 0.3)) continue;
          if (this.spots.some((s) => Math.hypot(s.x - sx, s.z - sz) < 5)) continue;
          const id = this.spots.push({ id: this.spots.length, x: sx, z: sz, y, node: -1, block: w.block, kind: spotKind, members: [] }) - 1;
          let a = spotSplits.get(i);
          if (!a) spotSplits.set(i, (a = []));
          a.push({ t, x: fx, z: fz, spot: id });
          break;
        }
      }
    });
    walkways.forEach((w, i) => {
      const len = Math.hypot(w.bx - w.ax, w.bz - w.az);
      const pts: { t: number; node: number }[] = [];
      pts.push({ t: 0, node: this.addNode(w.ax, w.az, y, 'path', w.block) });
      for (const s of splits.get(i) ?? []) {
        const n = this.addNode(s.x, s.z, y, 'path', w.block);
        for (const id of s.seat) (this.seats[id] as Seat).node = n;
        pts.push({ t: s.t, node: n });
      }
      for (const s of spotSplits.get(i) ?? []) {
        const n = this.addNode(s.x, s.z, y, 'path', w.block);
        (this.spots[s.spot] as Spot).node = n;
        pts.push({ t: s.t, node: n });
      }
      pts.push({ t: len, node: this.addNode(w.bx, w.bz, y, 'path', w.block) });
      pts.sort((p, q) => p.t - q.t);
      const half = 0.6;
      for (let k = 0; k + 1 < pts.length; k++) this.addEdge((pts[k] as { node: number }).node, (pts[k + 1] as { node: number }).node, 'path', w.block, -half, half);
    });
    // connect path ends that touch the park edge to the sidewalk
    for (const n of [...this.nodes]) {
      if (n.kind !== 'path') continue;
      const blk = this.city.blocks[n.block] as Block;
      const I = blk.inner;
      const d = [n.z - I.z0, I.x1 - n.x, I.z1 - n.z, n.x - I.x0];
      const sideBy = [3, 0, 1, 2];
      let k = 0;
      for (let q = 1; q < 4; q++) if ((d[q] as number) < (d[k] as number)) k = q;
      if ((d[k] as number) > 1.3) continue;
      const side = sideBy[k] as number;
      const r = this.walkRect[blk.id] as Rect;
      const t = side === 1 || side === 3 ? n.x - r.x0 : n.z - r.z0;
      const [fx, fz] = this.sidePoint(r, side, t);
      const foot = this.addNode(fx, fz, this.city.curbHeight, 'side', blk.id);
      (attach[blk.id] as { t: number; node: number }[][])[side]?.push({ t, node: foot });
      this.addEdge(foot, n.id, 'path', blk.id, -0.6, 0.6);
    }
  }

  private buildCrossings(cornerNode: number[][], traffic: TrafficNetwork | null): void {
    const city = this.city;
    const roads = city.roads;
    const bx = city.config.blocksX;
    const bz = city.config.blocksZ;
    const half = roads.roadWidth / 2;
    const blockAt = (i: number, j: number) => (i >= 0 && j >= 0 && i < bx && j < bz ? j * bx + i : -1);
    // corner index within cornerNode for the block lying in quadrant (ox, oz) of a junction
    const cornerFor = (ox: number, oz: number) => (ox > 0 ? (oz > 0 ? 0 : 3) : oz > 0 ? 1 : 2);
    for (const node of roads.nodes) {
      for (const ox of [-1, 1]) {
        for (const oz of [-1, 1]) {
          const here = blockAt(node.i + (ox < 0 ? -1 : 0), node.j + (oz < 0 ? -1 : 0));
          if (here < 0) continue;
          const a = (cornerNode[here] as number[])[cornerFor(ox, oz)] as number;
          // across the x-road (walk along z) to the block at (ox, −oz), and across the z-road
          for (const roadAxis of [0, 1] as const) {
            if (roadAxis === 0 && oz > 0) continue; // each pair once
            if (roadAxis === 1 && ox > 0) continue;
            const ox2 = roadAxis === 1 ? -ox : ox;
            const oz2 = roadAxis === 0 ? -oz : oz;
            const there = blockAt(node.i + (ox2 < 0 ? -1 : 0), node.j + (oz2 < 0 ? -1 : 0));
            if (there < 0) continue;
            const b = (cornerNode[there] as number[])[cornerFor(ox2, oz2)] as number;
            // the crossed segment leaves the junction towards the blocks' side
            const ni = roadAxis === 0 ? node.i + ox : node.i;
            const nj = roadAxis === 0 ? node.j : node.j + oz;
            const other = roads.nodes.find((q) => q.i === ni && q.j === nj);
            const seg = other ? roads.segments.find((s) => (s.a === node.id && s.b === other.id) || (s.b === node.id && s.a === other.id)) : undefined;
            const e = this.addEdge(a, b, 'crossing', -1, 0, 0);
            const edge = this.edges[e] as PEdge;
            // the zebra band along the road
            const along0 = half + ZEBRA_OFF;
            const along1 = half + ZEBRA_OFF + ZEBRA_LEN;
            const cAlong = roadAxis === 0 ? (this.nodes[a] as PNode).x - node.x : (this.nodes[a] as PNode).z - node.z; // signed
            const sgn = Math.sign(cAlong);
            const nAlong = roadAxis === 0 ? edge.nx : edge.nz;
            // lat such that sgn·(|cAlong| + lat·nAlong·sgn) stays within [along0, along1] with a margin
            const lo = (along0 + 0.25 - Math.abs(cAlong)) * sgn;
            const hi = (along1 - 0.25 - Math.abs(cAlong)) * sgn;
            const l1 = lo / nAlong;
            const l2 = hi / nAlong;
            edge.latMin = Math.min(l1, l2);
            edge.latMax = Math.max(l1, l2);
            const roadT0 = WALK_C;
            const roadT1 = edge.len - WALK_C;
            const band: Rect =
              roadAxis === 0
                ? { x0: node.x + Math.min(sgn * along0, sgn * along1), x1: node.x + Math.max(sgn * along0, sgn * along1), z0: node.z - half, z1: node.z + half }
                : { z0: node.z + Math.min(sgn * along0, sgn * along1), z1: node.z + Math.max(sgn * along0, sgn * along1), x0: node.x - half, x1: node.x + half };
            const cr: Crossing = {
              id: this.crossings.length,
              edge: e,
              junction: node.id,
              roadAxis,
              walkAxis: roadAxis === 0 ? 1 : 0,
              inLanes: [],
              outLanes: [],
              roadT0,
              roadT1,
              band,
              onRoad: 0,
              claim: false,
              waiting: 0,
              lastZeroTick: -1,
            };
            if (seg && traffic) {
              for (const l of roads.lanes) {
                if (l.segment !== seg.id) continue;
                if (l.to === node.id) cr.inLanes.push(l.id);
                if (l.from === node.id) cr.outLanes.push(l.id);
              }
            }
            for (const l of cr.inLanes) push(this.crossingByInLane, l, cr.id);
            for (const l of cr.outLanes) push(this.crossingByOutLane, l, cr.id);
            edge.crossing = cr.id;
            edge.cost = edge.len + 7;
            this.crossings.push(cr);
          }
        }
      }
    }
  }

  private addNode(x: number, z: number, y: number, kind: PNodeKind, block: number): number {
    const key = `${Math.round(x * 20)},${Math.round(z * 20)}`;
    const found = this.nodeKey.get(key);
    if (found !== undefined) return found;
    const id = this.nodes.push({ id: this.nodes.length, x, z, y, kind, block, building: -1, edges: [] }) - 1;
    this.nodeKey.set(key, id);
    return id;
  }

  private addEdge(a: number, b: number, kind: PEdgeKind, block: number, latMin: number, latMax: number, normal?: [number, number]): number {
    const A = this.nodes[a] as PNode;
    const B = this.nodes[b] as PNode;
    const len = Math.hypot(B.x - A.x, B.z - A.z);
    const dx = (B.x - A.x) / (len || 1);
    const dz = (B.z - A.z) / (len || 1);
    const [nx, nz] = normal ?? [-dz, dx];
    const id = this.edges.push({ id: this.edges.length, a, b, kind, len, dx, dz, nx, nz, latMin, latMax, limits: [], crossing: -1, block, cost: len }) - 1;
    A.edges.push(id);
    B.edges.push(id);
    return id;
  }

  // ---------------------------------------------------------------- queries

  /** Sidewalk access to a point on the pavement near the curb (x, z), or null off the sidewalks. */
  curbAccess(x: number, z: number): CurbAccess | null {
    const hit = this.sideAt(x, z);
    if (!hit) return null;
    const r = this.walkRect[hit.block] as Rect;
    const len = hit.side === 1 || hit.side === 3 ? r.x1 - r.x0 : r.z1 - r.z0;
    const t = Math.max(0.6, Math.min(len - 0.6, hit.t));
    const list = (this.sideNodes[hit.block] as { t: number; node: number }[][])[hit.side] ?? [];
    let best = list[0];
    for (const e of list) if (best === undefined || Math.abs(e.t - t) < Math.abs(best.t - t)) best = e;
    if (!best) return null;
    const [inx, inz] = inwardOf(hit.side);
    const [wx, wz] = this.sidePoint(r, hit.side, t);
    const N = this.nodes[best.node] as PNode;
    const k = INNER_C - WALK_C;
    return {
      node: best.node,
      block: hit.block,
      nx: N.x + inx * k,
      nz: N.z + inz * k,
      ix: wx + inx * k,
      iz: wz + inz * k,
      ex: wx - inx * (WALK_C - 0.4),
      ez: wz - inz * (WALK_C - 0.4),
      inx,
      inz,
    };
  }

  /** Nearest node of a block to a point (any kind). */
  nearestInBlock(block: number, x: number, z: number, kinds?: PNodeKind[]): number {
    let best = -1;
    let bd = Infinity;
    for (const n of this.nodes) {
      if (n.block !== block || n.edges.length === 0 || (kinds && !kinds.includes(n.kind))) continue;
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < bd) {
        bd = d;
        best = n.id;
      }
    }
    return best;
  }

  /** Lowest lateral offset allowed on an edge at position t (measured from node a). */
  latFloor(e: PEdge, t: number): number {
    let m = e.latMin;
    for (const l of e.limits) if (t > l.t0 && t < l.t1 && l.latMin > m) m = l.latMin;
    return m;
  }

  /** Is a standing spot of radius `r` free of static obstacles? */
  standable(x: number, z: number, r: number): boolean {
    return !this.obstacles.hit(x, z, r);
  }

  /** Water surfaces (ponds, fountain basins) as ellipses: centre and radii. */
  private water: [number, number, number, number][] | null = null;

  /** Like `standable`, and not in a pond or fountain (for crowds and stalls). */
  standableDry(x: number, z: number, r: number): boolean {
    if (!this.standable(x, z, r)) return false;
    if (!this.water) this.water = this.city.details.filter((d) => d.mat === 'water').map((d) => [d.cx, d.cz, d.sx / 2, d.sz / 2]);
    for (const [cx, cz, rx, rz] of this.water) {
      const u = (x - cx) / (rx + r + 0.3);
      const v = (z - cz) / (rz + r + 0.3);
      if (u * u + v * v < 1) return false;
    }
    return true;
  }

  /** Straight segment free of static obstacles for a body of radius `r`? */
  segmentClear(ax: number, az: number, bx: number, bz: number, r: number): boolean {
    return this.obstacles.clear(ax, az, bx, bz, r);
  }

  other(e: PEdge, n: number): number {
    return e.a === n ? e.b : e.a;
  }

  // A* scratch
  private gScore = new Float64Array(0);
  private came = new Int32Array(0);
  private stamp = new Int32Array(0);
  private run = 0;
  private heap: number[] = [];
  private heapF: number[] = [];

  /** Shortest walking route between two nodes (node ids, inclusive), or null. */
  route(from: number, to: number): number[] | null {
    const n = this.nodes.length;
    if (this.gScore.length !== n) {
      this.gScore = new Float64Array(n);
      this.came = new Int32Array(n);
      this.stamp = new Int32Array(n);
    }
    if (from === to) return [from];
    const run = ++this.run;
    const T = this.nodes[to] as PNode;
    const h = (i: number) => {
      const N = this.nodes[i] as PNode;
      return Math.hypot(N.x - T.x, N.z - T.z);
    };
    const heap = this.heap;
    const hf = this.heapF;
    heap.length = 0;
    hf.length = 0;
    const push = (i: number, f: number) => {
      heap.push(i);
      hf.push(f);
      let k = heap.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if ((hf[p] as number) <= f) break;
        heap[k] = heap[p] as number;
        hf[k] = hf[p] as number;
        k = p;
      }
      heap[k] = i;
      hf[k] = f;
    };
    const pop = (): number => {
      const top = heap[0] as number;
      const li = heap.pop() as number;
      const lf = hf.pop() as number;
      if (heap.length > 0) {
        let k = 0;
        for (;;) {
          const l = 2 * k + 1;
          if (l >= heap.length) break;
          const r = l + 1;
          const c = r < heap.length && (hf[r] as number) < (hf[l] as number) ? r : l;
          if ((hf[c] as number) >= lf) break;
          heap[k] = heap[c] as number;
          hf[k] = hf[c] as number;
          k = c;
        }
        heap[k] = li;
        hf[k] = lf;
      }
      return top;
    };
    this.stamp[from] = run;
    this.gScore[from] = 0;
    this.came[from] = -1;
    push(from, h(from));
    while (heap.length) {
      const cur = pop();
      if (cur === to) break;
      const g = this.gScore[cur] as number;
      for (const eid of (this.nodes[cur] as PNode).edges) {
        const e = this.edges[eid] as PEdge;
        const nb = e.a === cur ? e.b : e.a;
        const ng = g + e.cost;
        if (this.stamp[nb] === run && ng >= (this.gScore[nb] as number)) continue;
        this.stamp[nb] = run;
        this.gScore[nb] = ng;
        this.came[nb] = cur;
        push(nb, ng + h(nb));
      }
    }
    if (this.stamp[to] !== run) return null;
    const path: number[] = [];
    for (let c = to; c >= 0; c = this.came[c] as number) path.push(c);
    path.reverse();
    return path;
  }

  /** Edge joining two adjacent nodes. */
  edgeBetween(a: number, b: number): PEdge | null {
    for (const id of (this.nodes[a] as PNode).edges) {
      const e = this.edges[id] as PEdge;
      if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return e;
    }
    return null;
  }
}

function inset(r: Rect, d: number): Rect {
  return { x0: r.x0 + d, x1: r.x1 - d, z0: r.z0 + d, z1: r.z1 - d };
}

/** Normal pointing from a sidewalk side towards its block's interior. */
function inwardOf(side: number): [number, number] {
  return side === 0 ? [-1, 0] : side === 1 ? [0, -1] : side === 2 ? [1, 0] : [0, 1];
}

function push(m: Map<number, number[]>, k: number, v: number): void {
  let a = m.get(k);
  if (!a) m.set(k, (a = []));
  a.push(v);
}

