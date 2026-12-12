/**
 * Pedestrian simulation: residents with homes, workplaces and daily routines who
 * walk the sidewalk graph, cross at zebras (obeying signals and giving way to
 * vehicles that cannot stop), go in and out of buildings, shop, rest on park
 * benches and stand talking in small circles. Families and friends walk as groups.
 *
 * Fixed-step, deterministic for a seed, and independent of Three.js. Local
 * interactions (keeping apart, passing, queueing at the curb) use a uniform grid
 * rebuilt each tick, so there are no all-pairs checks.
 */
import { Rng } from '../../core/Random';
import type { Building, City } from '../../world/City';
import { SIDE_DIR } from '../../world/City';
import type { CityLifeGate, CrosswalkGate, TrafficSystem } from '../traffic/TrafficSystem';
import type { Vehicle } from '../traffic/Vehicle';
import { SPECS } from '../traffic/Vehicle';
import type { Slot } from '../traffic/TrafficNetwork';
import type { CityEvent, EventSystem } from '../events/CityEvents';
import type { ScheduleDay } from '../Calendar';
import type { ClockView, TimeJumpAware } from '../SimTime';
import type { Agent, Goal, LocalMove, Pedestrian, PedRole, PedState, Purpose } from './Pedestrian';
import { BOTTOMS, HAIRS, PED_MODELS, PED_STATES, SKINS, TOPS, isSettledOutdoorPed, makePedestrian } from './Pedestrian';
import type { CurbAccess, Crossing, PEdge, PNode, Seat, Spot } from './PedNetwork';
import { PedNetwork, WALK_C, onCrossingRoadway } from './PedNetwork';
import type { PedestrianBuildingObserver } from '../citylife/BuildingRegistry';
import type { CitizenPedInit } from '../citylife/CitizenTypes';
import type {
  PedestrianLifecycleSink,
  PedestrianLocationSnapshot,
  SpatialQueryMeta,
  TripAbortReason,
} from '../citylife/types';

export interface PedestrianOptions {
  /** Population multiplier (1 ≈ 30 residents per block). */
  population?: number;
  /** Connect civic-plaza & school-grounds public venue walkways in PedNetwork (default true; false for legacy v0.5.2 hashes). */
  connectPublicVenues?: boolean;
  /** Optional pre-built PedNetwork to reuse without reconstructing the graph. */
  net?: PedNetwork;
  /** Optional Phase 8C 1:1 citizen initialization specs from CitizenRegistry. */
  citizens?: readonly CitizenPedInit[];
}

export interface PedestrianStats {
  population: number;
  outdoors: number;
  target: number;
  byState: Record<PedState, number>;
  groups: number;
  inGroups: number;
  tripsCompleted: number;
  entries: number;
  exits: number;
  crossingsStarted: number;
  avgCrossingWait: number;
  inParks: number;
  atShops: number;
  rescues: number;
  /** People waiting at bus stops, riding, and getting on and off since the start. */
  atStops: number;
  riding: number;
  boardings: number;
  alightings: number;
  /** Staff outdoors: drivers walking to or from cars, couriers, event crews. */
  drivers: number;
  couriers: number;
  crew: number;
  /** People at events now. */
  attending: number;
}

/** Fraction of residents outdoors at a given hour. */
export function pedestrianDemand(hour: number, weekend: boolean): number {
  const g = (c: number, w: number) => Math.exp(-0.5 * ((hour - c) / w) ** 2);
  if (weekend) return 0.012 + 0.06 * g(9.5, 1.5) + 0.24 * g(13, 2.2) + 0.18 * g(17, 2) + 0.1 * g(20.5, 1.5);
  return 0.012 + 0.17 * g(8.1, 0.9) + 0.21 * g(12.6, 1.2) + 0.12 * g(15.5, 1.6) + 0.21 * g(17.8, 1.2) + 0.08 * g(20.5, 1.4);
}

/** Outdoor share when it rains. */
/** Share of the usual outdoor population that still goes out in rain of intensity `rain` (0..1). */
export function rainDemand(rain: number): number {
  return 1 - 0.62 * Math.min(1, rain * 1.2);
}

/** Share of people outdoors who carry an umbrella at a rain intensity. */
export function umbrellaShare(rain: number): number {
  return rain < 0.04 ? 0 : Math.min(0.97, 0.35 + 1.4 * rain);
}
/** Seconds into a green phase after which nobody starts to cross. */
export const WALK_WINDOW = 15;
/**
 * Range (m, centre to centre) of the sideways push between people level with each other. Bodies are
 * about 0.44 m across the shoulders; with the push gain below two people settle about 0.49 m apart.
 */
export const SPACING = 0.6;
/** How far behind (m) someone still counts as level for side-by-side spacing. */
const LEVEL = 0.35;
const SPOT_SLOTS = 6;
const RESIDENTS_PER_BLOCK = 30;
/** Bus capacity. */
export const BUS_CAPACITY = 40;
/** Seconds someone waits at a stop before walking instead. */
const STOP_PATIENCE = 150;
/** Height of the stage deck people perform on. */
export const STAGE_Y = 1.05;
/** Road surface height (people stepping off the curb). */
const ROAD_Y = 0.012;

/** A bus stop as seen by passengers. */
interface StopInfo {
  slot: number;
  line: number;
  /** Distance along the line from its first edge. */
  along: number;
  acc: CurbAccess;
  /** Standing places near the shelter, and who stands there. */
  places: { x: number; z: number; hx: number; hz: number }[];
  used: number[];
  queue: number[];
}

interface Group {
  members: number[];
}

// ------------------------------------------------------------------ Phase 8D.3a crossing safety substrate (CityLife only)

/** Tarmac boundary on a crossing edge, measured from either curb node (= WALK_C − 0.35 = 1.90 m). */
export const ROAD_EDGE = WALK_C - 0.35;
/** Where a walker without a walk decision stops at the curb (= 1.75 m). */
export const WAIT_S = WALK_C - 0.5;
/** Earliest s on a crossing edge at which the walk can be decided (= 0.25 m). */
export const AUTH_S = WAIT_S - 1.5;
/** F-CLEAR: how far past the roadway end an occupying follower is always carried. */
export const CLEAR_PAD = 0.05;
/** Audit C1: how far along the road beyond the zebra a fixed anchor must stay off a crossing roadway (m). */
const CROSS_PAD = 1.0;
/** Cell size of the crossing index used by the C1 point checks (m). */
const CROSS_CELL = 16;
/** Maximum CityLife walking unit: leader + at most 3 companions. */
export const MAX_UNIT = 4;

/**
 * The one authoritative crossing occupancy predicate (8D.3a). `p` is on, or authorized onto, the
 * roadway of edge `e`; `s` is measured along `p`'s direction of travel. `p.onRoad` is its cache in
 * CityLife mode. Physical presence on the tarmac (`ROAD_EDGE < s < len − ROAD_EDGE`) always implies it.
 */
export function occ(p: Readonly<Pick<Pedestrian, 's' | 'crossOk'>>, e: Readonly<Pick<PEdge, 'crossing' | 'len'>>): boolean {
  if (e.crossing < 0) return false;
  const roadOut = e.len - ROAD_EDGE;
  if (p.s >= roadOut) return false;
  return p.crossOk || p.s > ROAD_EDGE;
}

export class PedestrianSystem implements CrosswalkGate, CityLifeGate, TimeJumpAware {
  readonly net: PedNetwork;
  readonly peds: Pedestrian[] = [];
  readonly groups: (Group | null)[] = [];
  readonly city: City;
  readonly traffic: TrafficSystem | null;
  population: number;
  time = 0;
  day = 0;
  /** Last authoritative game-clock values received via step() or onTimeJump(). */
  absHour = 0;
  dayOfWeek = 0;
  dayKind: ScheduleDay = 'weekday';
  /** Rain intensity 0..1 from the environment. */
  rain = 0;
  /** City events people may visit (and that need crews). */
  get events(): EventSystem | null {
    return this.eventSys;
  }
  /** Attaching a fresh crowd: nobody of this population is at any event yet. */
  set events(ev: EventSystem | null) {
    this.eventSys = ev;
    if (ev) for (const e of ev.events) e.attendees = 0;
  }
  private eventSys: EventSystem | null = null;
  stats: PedestrianStats;
  /** Debug hook: called when the watchdog moves a stuck walker on. */
  onRescue: ((p: Pedestrian, e: PEdge) => void) | null = null;
  /** Debug/test hook: called when someone steps off the curb onto a crossing. */
  onCrossingStart: ((p: Pedestrian, c: Crossing) => void) | null = null;
  /** Narrow Phase 8B observer hook for resident building enter/exit accounting. */
  buildingObserver: PedestrianBuildingObserver | null = null;
  /** Phase 8C/8D.2 CityLifeSystem lifecycle sink; when non-null, resident trip initiation is driven by CityLifeSystem. */
  private citizenLifecycle: PedestrianLifecycleSink | null = null;
  /** Phase 8D.3a: CityLife pedestrian step counter, incremented at the top of every CityLife step. */
  pedTick = 0;

  private readonly rng: Rng;
  private readonly homes: number[] = [];
  private readonly shops: number[] = [];
  private readonly jobs: number[] = [];
  private readonly schools: number[] = [];
  private readonly households: number[][] = [];
  private readonly byJunction = new Map<number, number[]>();
  private readonly sirenNode: Uint8Array;
  private cursor = 0;
  private manageTimer = 0;
  private statsTimer = 0;
  private target = 0;
  private hour = 12;
  /** Set by avoid(): the walker is held up behind a queue. */
  private queued = false;
  private counters = { trips: 0, entries: 0, exits: 0, crossings: 0, waitSum: 0, rescues: 0, boardings: 0, alightings: 0 };
  private weekend = false;
  private residents = 0;

  // --- city life
  /** Building id used to park staff off stage (they are not drawn while 'inside'). */
  private offBuilding = 0;
  private readonly freeStaff: Record<Exclude<Agent, 'resident'>, number[]> = { driver: [], courier: [], crew: [] };
  /** Staff currently on a job (outdoors or in a building). */
  private readonly onDuty = new Set<number>();
  private readonly stops = new Map<number, StopInfo>();
  private readonly lineStops: StopInfo[][] = [];
  private readonly lineLength: number[] = [];
  /** Riders on each bus, and how many are still walking up to its door. */
  private readonly riders = new Map<number, number[]>();
  private readonly boarding = new Map<number, number>();
  private readonly drivers = new Map<number, number>();
  private readonly slotAcc = new Map<number, CurbAccess | null>();
  private readonly doorsByBlock = new Map<number, number[]>();
  private readonly eventNodes = new Map<number, number>();
  private readonly eventUsed = new Map<number, Int32Array>();
  private readonly crewOf = new Map<number, number[]>();
  private readonly inviteOrder = new Map<number, Int32Array>();

  // spatial hash
  private readonly cell = 2;
  /** 8D.3a (audit C1): crossing ids by coarse cell of their roadway (grown by CROSS_PAD along the road). */
  private crossCells: number[][] = [];
  private crossCw = 0;
  private crossCh = 0;
  private gx0 = 0;
  private gz0 = 0;
  private gw = 1;
  private gh = 1;
  private cellStart = new Int32Array(1);
  private cellFill = new Int32Array(0);
  private cellItems = new Int32Array(0);
  private cellOf = new Int32Array(0);

  // Phase 8D.1: dense outdoor population index (O(1) swap-remove) & zero-alloc query scratch
  readonly activeOutdoorIds: Int32Array;
  readonly activeOutdoorPos: Int32Array;
  private _activeOutdoorCount = 0;
  private readonly stepOutdoorSnap: Int32Array;
  private queryDist2 = new Float64Array(64);

  /** Number of pedestrians currently outdoors (`building < 0 && ride < 0`). */
  get activeOutdoorCount(): number {
    return this._activeOutdoorCount;
  }

  constructor(city: City, traffic: TrafficSystem | null, opts: PedestrianOptions = {}) {
    this.city = city;
    this.traffic = traffic;
    this.population = opts.population ?? 1;
    this.rng = new Rng(`${city.seed}:pedestrians`);
    this.net =
      opts.net ??
      new PedNetwork(city, traffic ? traffic.net : null, {
        connectPublicVenues: opts.connectPublicVenues ?? true,
      });
    this.sirenNode = new Uint8Array(city.roads.nodes.length);
    for (const c of this.net.crossings) {
      let a = this.byJunction.get(c.junction);
      if (!a) this.byJunction.set(c.junction, (a = []));
      a.push(c.id);
    }
    for (const s of this.net.spots) s.members = new Array<number>(SPOT_SLOTS).fill(-1);
    const reachable = (b: Building) => this.net.doorNode[b.id] !== -1 && this.net.doorNode[b.id] !== undefined;
    for (const b of city.buildings) {
      if (!reachable(b)) continue;
      if (b.category === 'detached' || b.category === 'terraced' || b.category === 'apartment') this.homes.push(b.id);
      else {
        this.jobs.push(b.id);
        if (b.category === 'commercial') this.shops.push(b.id);
        if (b.category === 'school') this.schools.push(b.id);
      }
    }
    const bb = city.baseBounds;
    this.gx0 = bb.x0 - 4;
    this.gz0 = bb.z0 - 4;
    this.gw = Math.ceil((bb.x1 - bb.x0 + 8) / this.cell);
    this.gh = Math.ceil((bb.z1 - bb.z0 + 8) / this.cell);
    const cells = this.gw * this.gh;
    this.cellStart = new Int32Array(cells + 1);
    this.cellFill = new Int32Array(cells);
    for (const b of city.buildings) {
      if (!reachable(b)) continue;
      let a = this.doorsByBlock.get(b.blockId);
      if (!a) this.doorsByBlock.set(b.blockId, (a = []));
      a.push(b.id);
    }
    if (opts.citizens) this.populateFromCitizens(opts.citizens);
    else this.populate();
    this.residents = this.peds.length;
    this.createStaff();
    const totalPeds = this.peds.length;
    this.cellItems = new Int32Array(totalPeds);
    this.cellOf = new Int32Array(totalPeds);
    this.activeOutdoorIds = new Int32Array(totalPeds);
    this.activeOutdoorPos = new Int32Array(totalPeds);
    this.stepOutdoorSnap = new Int32Array(totalPeds);
    this.rebuildActiveOutdoorIndex();
    this.buildStops();
    this.buildCrossingCells();
    this.assertCrossingGeometry();
    this.stats = this.computeStats();
  }

  // ------------------------------------------------------------------ Phase 8D.3a C1 crossing geometry assertions

  /**
   * 8D.3a (audit C1): the occupancy predicate counts a walker on a crossing edge by its arc length s alone, so
   * the generated geometry must make that sound. Throws on the first build that violates any of:
   *  A2  every crossing edge is long enough for curb-wait, early authorization and the counted band
   *      (len > 2·ROAD_EDGE + AUTH_S), runs straight across its road, and its counted interval
   *      (ROAD_EDGE, len − ROAD_EDGE) contains the whole roadway between the curbs;
   *  A1  no building door, door node, door foot, seat, spot, bus-stop standing place or curb-access point,
   *      and no point where a person can step out beside a vehicle parked in any slot, lies on a crossing's
   *      roadway (curb to curb, within `pad` of the zebra along the road).
   * Read-only: no RNG draws and no state changes, so legacy behaviour is untouched. Positions created at run
   * time (event crews, vehicle doors) are asserted again in `appearAt` (CityLife mode).
   */
  private assertCrossingGeometry(): void {
    const net = this.net;
    const crossings = net.crossings;
    if (crossings.length === 0) return;
    const bad: string[] = [];
    const pad = CROSS_PAD;
    const minLen = 2 * ROAD_EDGE + AUTH_S;
    for (const cr of crossings) {
      const e = net.edges[cr.edge] as PEdge;
      if (!(e.len > minLen)) bad.push(`crossing ${cr.id}: len ${e.len.toFixed(3)} ≤ 2·ROAD_EDGE + AUTH_S = ${minLen.toFixed(3)}`);
      // straight across the road: no component of the edge direction along the road
      const along = cr.roadAxis === 0 ? e.dx : e.dz;
      if (Math.abs(along) > 1e-6) bad.push(`crossing ${cr.id}: edge is not perpendicular to its road (along-road component ${along.toFixed(6)})`);
      // the counted interval covers the roadway: each end node sits on a sidewalk at least ROAD_EDGE before its curb
      const lo = cr.roadAxis === 0 ? cr.band.z0 : cr.band.x0;
      const hi = cr.roadAxis === 0 ? cr.band.z1 : cr.band.x1;
      for (const id of [e.a, e.b]) {
        const N = net.nodes[id] as PNode;
        const across = cr.roadAxis === 0 ? N.z : N.x;
        const toCurb = across <= lo ? lo - across : across >= hi ? across - hi : -1;
        if (toCurb < ROAD_EDGE) bad.push(`crossing ${cr.id}: end node ${id} is ${toCurb.toFixed(3)} m from the curb (< ROAD_EDGE)`);
      }
    }
    const check = (what: string, x: number, z: number): void => {
      const c = this.crossingRoadwayAt(x, z, pad);
      if (c >= 0) bad.push(`${what} at (${x.toFixed(2)}, ${z.toFixed(2)}) lies on crossing ${c}'s roadway`);
    };
    for (const b of this.city.buildings) {
      check(`building ${b.id} door`, b.door.x, b.door.z);
      const dn = net.doorNode[b.id];
      if (dn !== undefined && dn >= 0) {
        const N = net.nodes[dn] as PNode;
        check(`building ${b.id} door node`, N.x, N.z);
        const df = net.doorFoot[b.id];
        if (df !== undefined && df >= 0) check(`building ${b.id} door foot`, (net.nodes[df] as PNode).x, (net.nodes[df] as PNode).z);
      }
    }
    for (const st of net.seats) check(`seat ${st.id}`, st.x, st.z);
    for (const sp of net.spots) check(`spot ${sp.id}`, sp.x, sp.z);
    this.stops.forEach((st) => {
      st.places.forEach((pl, i) => check(`bus stop ${st.slot} place ${i}`, pl.x, pl.z));
      check(`bus stop ${st.slot} curb`, st.acc.ex, st.acc.ez);
      check(`bus stop ${st.slot} inner line`, st.acc.ix, st.acc.iz);
    });
    const tr = this.traffic;
    if (tr) {
      // every point beside any vehicle that fits a slot, on either side of the lane, where a door can open
      let half = 0;
      let side = 0;
      for (const k in SPECS) {
        const sp = SPECS[k as keyof typeof SPECS];
        half = Math.max(half, sp.length / 2);
        side = Math.max(side, sp.width / 2 + 0.3);
      }
      const o = { x: 0, z: 0, hx: 0, hz: 0 };
      for (const sl of tr.net.slots) {
        tr.net.pointAt(sl.lane, sl.s, o);
        for (let t = -half; t <= half + 1e-9; t += 0.5) {
          for (const k of [-side, 0, side]) {
            const x = sl.x + o.hx * t - o.hz * k;
            const z = sl.z + o.hz * t + o.hx * k;
            const c = this.crossingRoadwayAt(x, z, pad);
            if (c >= 0) {
              bad.push(`slot ${sl.id} (${sl.kind}): a vehicle door point at (${x.toFixed(2)}, ${z.toFixed(2)}) lies on crossing ${c}'s roadway`);
              t = Infinity;
              break;
            }
          }
        }
      }
    }
    if (bad.length > 0) {
      throw new Error(`PedestrianSystem: crossing geometry violates the 8D.3a invariants (${bad.length}):\n  ${bad.slice(0, 20).join('\n  ')}`);
    }
  }

  private buildCrossingCells(): void {
    const C = CROSS_CELL;
    this.crossCw = Math.max(1, Math.ceil((this.gw * this.cell) / C));
    this.crossCh = Math.max(1, Math.ceil((this.gh * this.cell) / C));
    const cells: number[][] = [];
    for (let k = 0; k < this.crossCw * this.crossCh; k++) cells.push([]);
    const ci = (v: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor(v / C)));
    for (const cr of this.net.crossings) {
      const b = cr.band;
      const px = cr.roadAxis === 0 ? CROSS_PAD : 0;
      const pz = cr.roadAxis === 0 ? 0 : CROSS_PAD;
      const i1 = ci(b.x1 + px - this.gx0, this.crossCw);
      const j1 = ci(b.z1 + pz - this.gz0, this.crossCh);
      for (let j = ci(b.z0 - pz - this.gz0, this.crossCh); j <= j1; j++) {
        for (let i = ci(b.x0 - px - this.gx0, this.crossCw); i <= i1; i++) (cells[j * this.crossCw + i] as number[]).push(cr.id);
      }
    }
    this.crossCells = cells;
  }

  /** The crossing whose roadway (within `pad` ≤ CROSS_PAD of the zebra along the road) contains (x, z), or −1. */
  private crossingRoadwayAt(x: number, z: number, pad: number): number {
    const i = Math.floor((x - this.gx0) / CROSS_CELL);
    const j = Math.floor((z - this.gz0) / CROSS_CELL);
    const crossings = this.net.crossings;
    if (i < 0 || j < 0 || i >= this.crossCw || j >= this.crossCh) {
      // outside the indexed area (never on generated geometry): look at every crossing
      for (const cr of crossings) if (onCrossingRoadway(cr, x, z, pad)) return cr.id;
      return -1;
    }
    const ids = this.crossCells[j * this.crossCw + i] as number[];
    for (let k = 0; k < ids.length; k++) {
      const cr = crossings[ids[k] as number] as Crossing;
      if (onCrossingRoadway(cr, x, z, pad)) return cr.id;
    }
    return -1;
  }

  // ------------------------------------------------------------------ Phase 8D.1 dense outdoor index & spatial queries

  /** Synchronize `p`'s O(1) swap-remove membership in `activeOutdoorIds` (`building < 0 && ride < 0`). */
  private syncOutdoorIndex(p: Pedestrian): void {
    const id = p.id;
    const shouldBeActive = p.building < 0 && p.ride < 0;
    const pos = this.activeOutdoorPos[id] as number;
    if (shouldBeActive) {
      if (pos < 0) {
        const idx = this._activeOutdoorCount++;
        this.activeOutdoorIds[idx] = id;
        this.activeOutdoorPos[id] = idx;
      }
    } else if (pos >= 0) {
      const lastIdx = --this._activeOutdoorCount;
      const lastId = this.activeOutdoorIds[lastIdx] as number;
      if (pos !== lastIdx) {
        this.activeOutdoorIds[pos] = lastId;
        this.activeOutdoorPos[lastId] = pos;
      }
      this.activeOutdoorPos[id] = -1;
    }
  }

  /** Rebuild `activeOutdoorIds` and `activeOutdoorPos` cleanly from ground truth. */
  rebuildActiveOutdoorIndex(): void {
    this.activeOutdoorPos.fill(-1);
    let count = 0;
    const peds = this.peds;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i] as Pedestrian;
      if (p.building < 0 && p.ride < 0) {
        this.activeOutdoorIds[count] = p.id;
        this.activeOutdoorPos[p.id] = count;
        count++;
      }
    }
    this._activeOutdoorCount = count;
  }

  /** Refresh the uniform spatial hash from current outdoor pedestrian positions (zero allocations). */
  rebuildSpatialHash(): void {
    this.buildHash();
  }

  /**
   * Read-only, zero-allocation radius query over the spatial hash.
   *
   * - Returns the number of outdoor pedestrian IDs written into `outIds` (`<= outIds.length`).
   * - Ordering is strictly deterministic: ascending Euclidean distance squared, tie-broken by ascending `pedId`.
   * - Capacity behavior: when more than `outIds.length` pedestrians match, `outIds` receives the exact
   *   `outIds.length` nearest matches (independent of internal cell/swap-remove order). If `statsOut` is
   *   provided, `statsOut.totalMatched` and `statsOut.truncated` report exact overflow metadata.
   */
  queryPedestriansInRadius(
    x: number,
    z: number,
    radius: number,
    outIds: Int32Array,
    statsOut?: SpatialQueryMeta,
  ): number {
    if (statsOut) {
      statsOut.totalMatched = 0;
      statsOut.truncated = false;
    }
    if (radius < 0) return 0;

    const cap = outIds.length;
    if (cap > this.queryDist2.length) {
      this.queryDist2 = new Float64Array(cap);
    }
    const dist2 = this.queryDist2;
    const r2 = radius * radius;

    const ci0 = Math.max(0, Math.floor((x - radius - this.gx0) / this.cell));
    const ci1 = Math.min(this.gw - 1, Math.floor((x + radius - this.gx0) / this.cell));
    const cj0 = Math.max(0, Math.floor((z - radius - this.gz0) / this.cell));
    const cj1 = Math.min(this.gh - 1, Math.floor((z + radius - this.gz0) / this.cell));

    let written = 0;
    let totalMatched = 0;
    const cellStart = this.cellStart;
    const cellItems = this.cellItems;
    const peds = this.peds;
    const gw = this.gw;

    for (let cj = cj0; cj <= cj1; cj++) {
      const row = cj * gw;
      for (let ci = ci0; ci <= ci1; ci++) {
        const c = row + ci;
        const end = cellStart[c + 1] as number;
        for (let k = cellStart[c] as number; k < end; k++) {
          const id = cellItems[k] as number;
          const p = peds[id] as Pedestrian;
          if (p.building >= 0 || p.ride >= 0) continue;
          const dx = p.x - x;
          const dz = p.z - z;
          const d2 = dx * dx + dz * dz;
          if (d2 > r2) continue;

          totalMatched++;
          if (cap <= 0) continue;

          if (written < cap) {
            let pos = written;
            while (pos > 0) {
              const prevD2 = dist2[pos - 1] as number;
              const prevId = outIds[pos - 1] as number;
              if (prevD2 < d2 || (prevD2 === d2 && prevId < id)) break;
              dist2[pos] = prevD2;
              outIds[pos] = prevId;
              pos--;
            }
            dist2[pos] = d2;
            outIds[pos] = id;
            written++;
          } else {
            const last = cap - 1;
            const maxD2 = dist2[last] as number;
            const maxId = outIds[last] as number;
            if (d2 < maxD2 || (d2 === maxD2 && id < maxId)) {
              let pos = last;
              while (pos > 0) {
                const prevD2 = dist2[pos - 1] as number;
                const prevId = outIds[pos - 1] as number;
                if (prevD2 < d2 || (prevD2 === d2 && prevId < id)) break;
                dist2[pos] = prevD2;
                outIds[pos] = prevId;
                pos--;
              }
              dist2[pos] = d2;
              outIds[pos] = id;
            }
          }
        }
      }
    }

    if (statsOut) {
      statsOut.totalMatched = totalMatched;
      statsOut.truncated = totalMatched > cap;
    }
    return written;
  }

  /**
   * Read-only, zero-allocation snapshot of one pedestrian's world coordinates and graph location.
   * Returns `false` when `pedId` is out of bounds.
   */
  getPedestrianLocation(pedId: number, out: PedestrianLocationSnapshot): boolean {
    if (pedId < 0 || pedId >= this.peds.length) {
      out.pedId = -1;
      out.outdoor = false;
      out.onRoad = false;
      out.buildingId = -1;
      out.rideVehicleId = -1;
      out.edgeId = -1;
      out.nodeId = -1;
      out.crossingId = -1;
      return false;
    }
    const p = this.peds[pedId] as Pedestrian;
    out.pedId = p.id;
    out.buildingId = p.building;
    out.rideVehicleId = p.ride;
    out.crossingId = p.crossing;
    out.onRoad = p.onRoad;
    out.speed = p.v;
    out.state = p.state;
    out.hx = p.hx;
    out.hz = p.hz;

    if (p.building >= 0) {
      const b = this.city.buildings[p.building] as Building | undefined;
      out.x = b ? b.door.x : p.x;
      out.y = this.city.curbHeight;
      out.z = b ? b.door.z : p.z;
      out.edgeId = -1;
      out.nodeId = this.net.doorNode[p.building] ?? -1;
      out.outdoor = false;
      return true;
    }

    if (p.ride >= 0) {
      const v = this.traffic?.vehicles[p.ride];
      out.x = v ? v.x : p.x;
      out.y = v ? 0 : p.y;
      out.z = v ? v.z : p.z;
      out.hx = v ? v.hx : p.hx;
      out.hz = v ? v.hz : p.hz;
      out.edgeId = -1;
      out.nodeId = -1;
      out.outdoor = false;
      return true;
    }

    out.x = p.x;
    out.y = p.y;
    out.z = p.z;
    out.outdoor = true;
    const a = p.path[p.pi];
    const b = p.path[p.pi + 1];
    if (a !== undefined && b !== undefined) {
      const e = this.net.edgeBetween(a, b);
      out.edgeId = e ? e.id : -1;
      out.nodeId = a;
    } else {
      out.edgeId = -1;
      if (p.seat >= 0) out.nodeId = (this.net.seats[p.seat] as Seat).node;
      else if (p.spot >= 0) out.nodeId = (this.net.spots[p.spot] as Spot).node;
      else out.nodeId = p.fromNode;
    }
    return true;
  }

  // ------------------------------------------------------------------ population

  private populate(): void {
    const rng = this.rng.fork('population');
    if (this.homes.length === 0) return;
    const total = Math.round(this.city.blocks.length * RESIDENTS_PER_BLOCK * Math.max(0, this.population));
    const weights = this.homes.map((id) => Math.max(1, (this.city.buildings[id] as Building).occupants));
    const cum: number[] = [];
    let acc = 0;
    for (const w of weights) cum.push((acc += w));
    const pickHome = () => {
      const r = rng.next() * acc;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((cum[mid] as number) < r) lo = mid + 1;
        else hi = mid;
      }
      return this.homes[lo] as number;
    };
    while (this.peds.length < total) {
      const home = pickHome();
      const r = rng.next();
      const size = Math.min(total - this.peds.length, r < 0.3 ? 1 : r < 0.65 ? 2 : r < 0.85 ? 3 : 4);
      const hh = this.households.length;
      const members: number[] = [];
      for (let k = 0; k < size; k++) {
        const child = size >= 3 && k >= 2;
        const q = rng.next();
        const role: PedRole = child ? 'child' : q < 0.64 ? 'worker' : q < 0.84 ? 'retiree' : 'student';
        const p = this.makeDressed(this.peds.length, role, hh, home, rng);
        p.until = rng.range(0, 90);
        if (role === 'worker') p.work = this.pickJob(home, rng);
        else if (role === 'student') p.work = this.pickSchool(home, rng);
        members.push(p.id);
        this.peds.push(p);
      }
      this.households.push(members);
    }
    this.cellItems = new Int32Array(this.peds.length);
    this.cellOf = new Int32Array(this.peds.length);
  }

  /** Populate resident Pedestrians 1:1 from Phase 8C CitizenRegistry specs. */
  private populateFromCitizens(specs: readonly CitizenPedInit[]): void {
    const rng = this.rng.fork('citizen-appearance');
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i] as CitizenPedInit;
      const p = this.makeDressed(s.id, s.role, s.household, s.home, rng, s.baseV0);
      p.work = s.work;
      p.until = 0;
      this.peds.push(p);
      if (s.household >= 0) {
        while (this.households.length <= s.household) this.households.push([]);
        (this.households[s.household] as number[]).push(p.id);
      }
    }
    this.cellItems = new Int32Array(this.peds.length);
    this.cellOf = new Int32Array(this.peds.length);
  }

  /** Construct a pedestrian with immutable `baseV0` and seeded appearance (preserving exact RNG draw order). */
  private makeDressed(id: number, role: PedRole, household: number, home: number, rng: Rng, fixedBaseV0?: number): Pedestrian {
    const model = rng.int(0, PED_MODELS - 1);
    const top = rng.int(0, TOPS.length - 1);
    const bottom = rng.int(0, BOTTOMS.length - 1);
    const skin = rng.int(0, SKINS.length - 1);
    const hair = role === 'retiree' && rng.chance(0.75) ? 4 : rng.int(0, HAIRS.length - 1);
    const scale = role === 'child' ? rng.range(0.56, 0.7) : rng.range(0.93, 1.07);
    const baseV0 = fixedBaseV0 ?? (role === 'retiree' ? rng.range(0.95, 1.2) : role === 'child' ? 1.25 : rng.range(1.2, 1.55));
    const latPref = rng.range(0.15, 0.55);
    const phase = rng.range(0, Math.PI * 2);
    const p = makePedestrian(id, role, household, home, baseV0);
    p.model = model;
    p.top = top;
    p.bottom = bottom;
    p.skin = skin;
    p.hair = hair;
    p.scale = scale;
    p.latPref = latPref;
    p.phase = phase;
    return p;
  }

  private pickJob(home: number, rng: Rng): number {
    if (this.jobs.length === 0) return -1;
    const h = this.city.buildings[home] as Building;
    let acc = 0;
    const w = this.jobs.map((id) => {
      const b = this.city.buildings[id] as Building;
      const d = Math.hypot(b.door.x - h.door.x, b.door.z - h.door.z);
      return (acc += Math.max(1, b.occupants) / (1 + (d / 110) ** 3));
    });
    const r = rng.next() * acc;
    for (let i = 0; i < w.length; i++) if ((w[i] as number) >= r) return this.jobs[i] as number;
    return this.jobs[this.jobs.length - 1] as number;
  }

  private pickSchool(home: number, rng: Rng): number {
    if (this.schools.length === 0) return this.pickJob(home, rng);
    const h = this.city.buildings[home] as Building;
    let best = this.schools[0] as number;
    let bd = Infinity;
    for (const id of this.schools) {
      const b = this.city.buildings[id] as Building;
      const d = Math.hypot(b.door.x - h.door.x, b.door.z - h.door.z);
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    return best;
  }

  /** Umbrellas: a fixed share of people by id, growing with rain intensity. */
  private carriesUmbrella(id: number): boolean {
    return ((id * 2654435761) % 1000) / 1000 < umbrellaShare(this.rain);
  }

  // ------------------------------------------------------------------ stepping

  step(dt: number, hour: number, weekend: boolean, rain: number = this.rain, clock?: ClockView): void {
    if (this.citizenLifecycle) this.pedTick++;
    this.time += dt;
    this.rain = rain;
    if (clock) {
      this.absHour = clock.absHour;
      this.day = clock.day;
      this.hour = clock.hour;
      this.dayOfWeek = clock.dayOfWeek;
      this.dayKind = clock.dayKind;
      this.weekend = clock.dayKind !== 'weekday';
    } else {
      this.absHour = hour;
      this.day = Math.floor(hour / 24);
      this.hour = ((hour % 24) + 24) % 24;
      this.dayKind = weekend ? 'weekend' : 'weekday';
      this.weekend = weekend;
    }
    for (const c of this.net.crossings) {
      c.claim = false;
      c.waiting = 0;
    }
    this.findSirens();
    this.manageTimer -= dt;
    if (this.manageTimer <= 0) {
      this.manageTimer = 0.5;
      if (!this.citizenLifecycle) this.manageTrips(this.hour, this.weekend);
      else this.target = this.outdoors();
      this.manageStaff();
      this.manageEvents();
    }
    this.buildHash();
    if (this.citizenLifecycle) {
      // Phase 8D.1: dense outdoor iteration in CityLife mode (zero indoor/riding scan, snapshot-safe against mid-tick transitions)
      const snapCount = this._activeOutdoorCount;
      const snap = this.stepOutdoorSnap;
      const active = this.activeOutdoorIds;
      for (let k = 0; k < snapCount; k++) snap[k] = active[k] as number;
      for (let k = 0; k < snapCount; k++) {
        const p = this.peds[snap[k] as number] as Pedestrian;
        if (p.building >= 0 || p.ride >= 0) continue;
        p.px = p.x;
        p.pz = p.z;
        p.py = p.y;
        p.phx = p.hx;
        p.phz = p.hz;
        p.pphase = p.phase;
        p.umbrella = this.carriesUmbrella(p.id);
        if (isSettledOutdoorPed(p)) {
          // Phase 8D.2 LOD 2 settled-outdoor fast path: skips followRoute, avoid(), crossing checks, and groupWait
          // while keeping the pedestrian in activeOutdoorIds & spatial hash so LOD 3 walkers still avoid them.
          if (p.state === 'attending') {
            const ev = this.eventById(p.event);
            if (!ev || (ev.phase !== 'active' && ev.phase !== 'setup')) p.until = Math.min(p.until, this.time + (p.id % 20));
            if (this.time >= p.until) this.finishActivity(p);
          } else if (p.agent !== 'resident' && p.state !== 'held' && this.time >= p.until) {
            this.finishActivity(p);
          }
          this.animate(p, dt);
          continue;
        }
        if (p.group >= 0 && p.slot > 0) this.updateFollower(p, dt);
        else this.updateLeader(p, dt);
        this.animate(p, dt);
      }
      for (const c of this.net.crossings) c.onRoad = 0;
      const outCount = this._activeOutdoorCount;
      for (let k = 0; k < outCount; k++) {
        const p = this.peds[active[k] as number] as Pedestrian;
        if (p.onRoad && p.crossing >= 0) (this.net.crossings[p.crossing] as Crossing).onRoad++;
      }
      // Phase 8D.3a: the crossing side of token validity (tokenValid) — the last tick the roadway was empty
      const tick = this.pedTick;
      for (const c of this.net.crossings) if (c.onRoad === 0) c.lastZeroTick = tick;
    } else {
      // Legacy mode (`cityLife: false`): preserve exact ascending-ID execution for frozen Phase 6A v0.5.2 golden hashes
      for (const p of this.peds) {
        if (p.building >= 0 || p.ride >= 0) continue;
        p.px = p.x;
        p.pz = p.z;
        p.py = p.y;
        p.phx = p.hx;
        p.phz = p.hz;
        p.pphase = p.phase;
        p.umbrella = this.carriesUmbrella(p.id);
        if (p.group >= 0 && p.slot > 0) this.updateFollower(p, dt);
        else this.updateLeader(p, dt);
        this.animate(p, dt);
      }
      for (const c of this.net.crossings) c.onRoad = 0;
      for (const p of this.peds) if (p.building < 0 && p.ride < 0 && p.onRoad && p.crossing >= 0) (this.net.crossings[p.crossing] as Crossing).onRoad++;
    }
    this.statsTimer -= dt;
    if (this.statsTimer <= 0) {
      this.statsTimer = 1;
      this.stats = this.computeStats();
    }
  }

  /**
   * Authoritative clock-jump notification from `Simulation.setHour` / `setAbsHour`.
   * Keeps calendar state synchronized and clears future daily markers on backward jumps.
   */
  onTimeJump(beforeAbsH: number, afterAbsH: number, clock: ClockView): void {
    this.absHour = clock.absHour;
    this.day = clock.day;
    this.hour = clock.hour;
    this.dayOfWeek = clock.dayOfWeek;
    this.dayKind = clock.dayKind;
    this.weekend = clock.dayKind !== 'weekday';
    if (afterAbsH < beforeAbsH) {
      for (let i = 0; i < this.residents; i++) {
        const p = this.peds[i] as Pedestrian;
        if (p.workedDay > clock.day || (p.workedDay === clock.day && clock.hour < 6.8)) p.workedDay = -1;
        if (p.lunchDay > clock.day || (p.lunchDay === clock.day && clock.hour < 11.8)) p.lunchDay = -1;
      }
    }
  }

  /** Run for a while so a new city starts with people about. */
  warmUp(seconds: number, hour: number, weekend: boolean, rain = 0, dt = 1 / 30): void {
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) this.step(dt, hour, weekend, rain);
    for (const p of this.peds) {
      p.px = p.x;
      p.pz = p.z;
      p.py = p.y;
      p.phx = p.hx;
      p.phz = p.hz;
      p.pphase = p.phase;
    }
  }

  private findSirens(): void {
    const s = this.sirenNode;
    s.fill(0);
    const tr = this.traffic;
    if (!tr) return;
    for (const v of tr.vehicles) {
      if (!v.siren || v.state !== 'driving') continue;
      const e = tr.net.edge(v.edge);
      if (e.kind === 'turn' || e.length - v.s < 90) s[e.node] = 1;
    }
  }

  // ------------------------------------------------------------------ schedules

  /** Residents out of doors (on foot, at stops or on a bus). */
  private outdoors(): number {
    let n = 0;
    for (let i = 0; i < this.residents; i++) if ((this.peds[i] as Pedestrian).building < 0) n++;
    return n;
  }

  private manageTrips(hour: number, weekend: boolean): void {
    const out = this.outdoors();
    // events draw extra people out
    const open = this.events ? this.events.open().length : 0;
    const boost = 1 + Math.min(0.3, 0.12 * open);
    this.target = Math.round(this.residents * pedestrianDemand(hour, weekend) * rainDemand(this.rain) * boost);
    let budget = Math.min(30, Math.ceil(Math.max(0, this.target - out) * 0.2));
    const late = hour >= 23 || hour < 5;
    const n = this.residents;
    const scan = Math.min(n, 260);
    for (let k = 0; k < scan; k++) {
      const p = this.peds[(this.cursor + k) % n] as Pedestrian;
      if (p.building < 0 || p.until > this.time) continue;
      if (p.group >= 0 && p.slot > 0) continue; // followers leave with their leader
      if (budget <= 0) {
        // late at night people who are still out at work or shops have gone home by other means
        if (late && p.building !== p.home && p.group < 0) {
          const prevBld = p.building;
          p.building = p.home;
          this.syncOutdoorIndex(p);
          p.state = 'inside';
          p.purpose = 'home';
          if (this.buildingObserver && p.agent === 'resident') {
            if (prevBld >= 0) this.buildingObserver.onBuildingExit(p, prevBld);
            if (p.home >= 0) this.buildingObserver.onBuildingEnter(p, p.home);
          }
        }
        continue;
      }
      budget -= this.decide(p, hour);
    }
    this.cursor = (this.cursor + scan) % Math.max(1, n);
    // too many people out (evening, rain): cut outdoor activities short
    if (out > this.target * 1.3 + 5) {
      for (let i = 0; i < this.residents; i++) {
        const p = this.peds[i] as Pedestrian;
        if (p.building >= 0 || (p.group >= 0 && p.slot > 0)) continue;
        if ((p.state === 'resting' || p.state === 'socializing') && p.until > this.time + 8) p.until = this.time + this.rng.range(0, 8);
      }
    }
  }

  /** Decide what a person inside a building does next; returns how many people went out. */
  private decide(p: Pedestrian, hour: number): number {
    const rng = this.rng;
    const day = this.day;
    if (p.building === p.home) {
      if (p.role === 'child') {
        p.until = this.time + rng.range(30, 90);
        return 0;
      }
      // at weekends and on holidays only shift workers (a quarter of them) go in, and no school
      const working = !this.weekend || (p.role === 'worker' && p.id % 4 === 0);
      const commute =
        working && p.work >= 0 && p.workedDay !== day && ((p.role === 'worker' && hour >= 6.8 && hour < 9.8) || (p.role === 'student' && hour >= 7.2 && hour < 9));
      if (commute) {
        p.workedDay = day;
        return this.startTrip(p, [p.id], 'work', { kind: 'enter', building: p.work });
      }
      if (hour < 7.5 || hour > 21.7) {
        p.until = this.time + rng.range(30, 120);
        return 0;
      }
      const rain = this.rain > 0.2;
      // a market, concert or festival nearby?
      const ev = this.pickEvent(p);
      if (ev && rng.chance(ev.kind === 'market' ? 0.6 : 0.7)) {
        const ids = [p.id];
        if (rng.chance(0.5)) {
          for (const id of this.households[p.household] ?? []) {
            if (id === p.id || ids.length >= 4) continue;
            const q = this.peds[id] as Pedestrian;
            if (q.building === p.home && q.group < 0 && q.until <= this.time + 60) ids.push(id);
          }
        }
        const went = this.startTrip(p, ids, 'event', { kind: 'event', event: ev.id });
        if (went > 0) return went;
      }
      const r = rng.next();
      const purpose: Purpose = rain ? (r < 0.85 ? 'shop' : 'social') : p.role === 'retiree' ? (r < 0.3 ? 'shop' : r < 0.85 ? 'park' : 'social') : r < 0.42 ? 'shop' : r < 0.8 ? 'park' : 'social';
      // household outings: take family members who are home and free
      const ids = [p.id];
      if (rng.chance(0.5)) {
        for (const id of this.households[p.household] ?? []) {
          if (id === p.id || ids.length >= 4) continue;
          const q = this.peds[id] as Pedestrian;
          if (q.building === p.home && q.group < 0 && q.until <= this.time + 60) ids.push(id);
        }
      }
      return this.startLeisure(p, ids, purpose);
    }
    if (p.building === p.work) {
      const end = p.role === 'student' ? 15 + (p.id % 7) * 0.12 : 16.3 + ((p.id * 0.37) % 2.2);
      if (hour >= end || hour < 5) return this.startTrip(p, [p.id], 'home', { kind: 'enter', building: p.home }) || this.goHomeQuietly(p);
      if (p.role === 'worker' && hour >= 11.8 && hour < 13.4 && p.lunchDay !== day) {
        p.lunchDay = day;
        if (rng.chance(0.5)) return this.startLeisure(p, [p.id], 'lunch');
      }
      p.until = this.time + rng.range(20, 60);
      return 0;
    }
    // at a shop or café
    const ids = this.groupOf(p);
    if (p.purpose === 'lunch' && p.work >= 0) return this.startTrip(p, ids, 'work', { kind: 'enter', building: p.work });
    if (hour < 21 && rng.chance(0.3) && this.target > this.outdoors()) return this.startLeisure(p, ids, rng.chance(0.5) ? 'shop' : 'park');
    return this.startTrip(p, ids, 'home', { kind: 'enter', building: p.home }) || this.goHomeQuietly(p);
  }

  /** Attach Phase 8C/8D.2 CityLifeSystem lifecycle sink (replaces legacy demand-curve resident dispatch). */
  attachCityLife(lifecycle: PedestrianLifecycleSink): void {
    this.citizenLifecycle = lifecycle;
    // 8D.3a (audit C3): the onRoad cache was written by the legacy formulas (a follower at the curb counted
    // because its leader had committed; a follower on the tarmac without its own crossOk), so it is not
    // occ(). Re-derive it for every active outdoor walker, then republish the counts, before traffic reads
    // them again. A walker already on a roadway without its own walk decision is authorized to clear it:
    // it is there and must be counted (occ), and it must never be held at the curb behind it (a refused
    // canStart would otherwise park it on the tarmac, waiting, with its watchdog suppressed).
    const active = this.activeOutdoorIds;
    const n = this._activeOutdoorCount;
    for (let k = 0; k < n; k++) {
      const p = this.peds[active[k] as number] as Pedestrian;
      if (!p.crossOk) {
        const pe = this.edgeAt(p);
        if (pe && pe.e.crossing >= 0 && p.s > ROAD_EDGE && p.s < pe.e.len - ROAD_EDGE) p.crossOk = true;
      }
      this.refreshOcc(p);
    }
    for (const c of this.net.crossings) c.onRoad = 0;
    for (let k = 0; k < n; k++) {
      const p = this.peds[active[k] as number] as Pedestrian;
      if (p.onRoad && p.crossing >= 0) (this.net.crossings[p.crossing] as Crossing).onRoad++;
    }
    // 8D.3a: no recount ran while detached (or ran under another system's pedTick), so treat every
    // crossing as having been empty now: any token granted before this point is invalid (conservative).
    for (const c of this.net.crossings) c.lastZeroTick = this.pedTick;
  }

  /** Detach CityLifeSystem and restore standalone legacy fallback behavior. */
  detachCityLife(): void {
    this.citizenLifecycle = null;
  }

  /** Dispatch a citizen-planned trip (solo or group) through existing operational routing & group mechanics. */
  dispatchCitizenTrip(pedId: number, memberIds: readonly number[], purpose: Purpose, goal: Goal): boolean {
    const p = this.peds[pedId];
    if (!p || p.agent !== 'resident') return false;
    const ids = memberIds.length > 0 ? Array.from(memberIds) : [pedId];
    return this.startTrip(p, ids, purpose, goal) > 0;
  }

  /** Find an unoccupied reachable bench seat inside `blockId` nearest to `(x, z)`, or -1. */
  pickSeatInBlock(blockId: number, x: number, z: number): number {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < this.net.seats.length; i++) {
      const s = this.net.seats[i] as Seat;
      if (s.block !== blockId || s.occupant >= 0 || s.node < 0) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /** Find a reachable park/plaza talking spot inside `blockId` with room for `size` people, or -1. */
  pickSpotInBlock(blockId: number, x: number, z: number, size: number): number {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < this.net.spots.length; i++) {
      const s = this.net.spots[i] as Spot;
      if (s.block !== blockId || s.node < 0) continue;
      let free = 0;
      for (let m = 0; m < s.members.length; m++) if ((s.members[m] as number) < 0) free++;
      if (free < size) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  /**
   * Reconcile one citizen cleanly indoors at `buildingId` on authoritative clock jump
   * or initialization, releasing any active route, group, seat, spot, stop, or bus ride.
   */
  reconcileCitizenAtBuilding(pedId: number, buildingId: number, pedState: 'inside' | 'working' | 'shopping'): void {
    const p = this.peds[pedId];
    if (!p || p.agent !== 'resident') return;
    this.releasePlace(p);
    if (p.state === 'atStop' || p.goal?.kind === 'bus') {
      for (const st of this.stops.values()) {
        if (st.queue.includes(p.id) || (p.place >= 0 && st.used[p.place] === p.id)) {
          this.leaveStop(p, st);
        }
      }
    }
    if (p.ride >= 0) {
      const busId = p.ride;
      const list = this.riders.get(busId);
      if (list) {
        const k = list.indexOf(p.id);
        if (k >= 0) list.splice(k, 1);
        const bus = this.traffic?.vehicles[busId];
        if (bus) bus.passengers = list.length;
      }
      p.ride = -1;
    }
    if (p.job >= 0) {
      const b = this.boarding.get(p.job);
      if (b !== undefined && b > 0 && p.local?.then === 'board') {
        this.boarding.set(p.job, b - 1);
      }
      p.job = -1;
    }
    if (p.group >= 0) this.leaveGroup(p);
    p.local = null;
    p.goal = null;
    p.path = [];
    p.cum = [];
    p.pi = 0;
    p.s = 0;
    p.lat = 0;
    p.latAvoid = 0;
    p.v = 0;
    p.v0 = p.baseV0;
    p.amp = 0;
    p.sit = 0;
    p.talk = 0;
    p.onRoad = false;
    p.crossing = -1;
    p.crossOk = false;
    p.waitT = 0;
    p.stuck = 0;
    p.ghost = 0;
    p.fromNode = -1;
    const b = this.city.buildings[buildingId];
    if (b) {
      p.x = p.px = b.door.x;
      p.z = p.pz = b.door.z;
    }
    p.building = buildingId;
    this.syncOutdoorIndex(p);
    p.state = pedState;
    p.purpose = pedState === 'working' ? 'work' : 'home';
  }

  /**
   * Generic Phase 8D.2 outdoor hold: freezes an outdoor resident in place at exact `(x, y, z, hx, hz)`
   * as settled LOD 2 (`state = 'held'`), remaining in `activeOutdoorIds` and the spatial hash.
   * Strictly idempotent; never modifies building reservations directly (delegates to lifecycle sink).
   */
  setOutdoorHold(pedId: number): boolean {
    if (pedId < 0 || pedId >= this.peds.length) return false;
    const p = this.peds[pedId] as Pedestrian;
    if (p.agent !== 'resident' || p.building >= 0 || p.ride >= 0) return false;
    if (p.state === 'held') return false;
    // 8D.3a (N1): never freeze a walker on, or authorized onto, a crossing roadway — it would stand on the
    // tarmac uncounted by traffic. `false` = not held now; the producer retries once the walker has cleared.
    if (this.citizenLifecycle && this.occupiesRoadway(p)) return false;

    const hadActiveTrip = !isSettledOutdoorPed(p) && (p.goal !== null || p.local !== null || p.path.length >= 2);
    this.releasePlace(p);
    if (p.state === 'atStop' || p.goal?.kind === 'bus') {
      for (const st of this.stops.values()) {
        if (st.queue.includes(p.id) || (p.place >= 0 && st.used[p.place] === p.id)) {
          this.leaveStop(p, st);
        }
      }
    }
    if (p.job >= 0) {
      const b = this.boarding.get(p.job);
      if (b !== undefined && b > 0 && p.local?.then === 'board') {
        this.boarding.set(p.job, b - 1);
      }
      p.job = -1;
    }
    if (p.group >= 0) this.leaveGroup(p);

    p.px = p.x;
    p.pz = p.z;
    p.py = p.y;
    p.phx = p.hx;
    p.phz = p.hz;
    p.local = null;
    p.goal = null;
    p.path = [];
    p.cum = [];
    p.pi = 0;
    p.s = 0;
    p.v = 0;
    p.v0 = p.baseV0;
    p.amp = 0;
    p.sit = 0;
    p.talk = 0;
    p.onRoad = false;
    p.crossing = -1;
    p.crossOk = false;
    p.waitT = 0;
    p.stuck = 0;
    p.ghost = 0;
    p.fromNode = -1;
    p.state = 'held';

    if (hadActiveTrip) this.citizenLifecycle?.onCitizenTripAborted(p.id, 'external_hold');
    this.citizenLifecycle?.onCitizenHoldChanged(p.id, true);
    return true;
  }

  /**
   * Release a generic outdoor hold (`state: 'held' -> 'walking'`), keeping exact coordinates
   * and binding `fromNode` to the nearest PedNetwork node for seamless next-trip routing.
   * Strictly idempotent.
   */
  releaseOutdoorHold(pedId: number): boolean {
    if (pedId < 0 || pedId >= this.peds.length) return false;
    const p = this.peds[pedId] as Pedestrian;
    if (p.agent !== 'resident' || p.building >= 0 || p.ride >= 0 || p.state !== 'held') return false;

    p.v = 0;
    p.v0 = p.baseV0;
    p.fromNode = this.nearestNodeTo(p.x, p.z);
    p.state = 'walking';
    this.citizenLifecycle?.onCitizenHoldChanged(p.id, false);
    return true;
  }

  /**
   * Generic Phase 8D.2 indoor release: exits an indoor resident cleanly onto their building's
   * sidewalk door node via the standard outdoor-index and `onCitizenExitedBuilding` path.
   * Strictly idempotent.
   */
  releaseIndoorPedestrian(pedId: number): boolean {
    if (pedId < 0 || pedId >= this.peds.length) return false;
    const p = this.peds[pedId] as Pedestrian;
    if (p.agent !== 'resident' || p.building < 0 || p.ride >= 0) return false;
    const prevBuilding = p.building;
    const doorNode = this.net.doorNode[prevBuilding] ?? -1;
    if (doorNode < 0) return false;

    if (p.group >= 0) this.leaveGroup(p);
    const b = this.city.buildings[prevBuilding] as Building;
    const [dx, dz] = SIDE_DIR[b.front] as readonly [number, number];
    const N = this.net.nodes[doorNode] as PNode;
    p.x = p.px = N.x;
    p.z = p.pz = N.z;
    p.y = p.py = N.y;
    p.hx = p.phx = dx;
    p.hz = p.phz = dz;
    p.amp = 0;
    p.sit = 0;
    p.talk = 0;
    p.v = 0;
    p.v0 = p.baseV0;
    p.local = null;
    p.goal = null;
    p.path = [];
    p.cum = [];
    p.pi = 0;
    p.s = 0;
    p.onRoad = false;
    p.crossing = -1;
    p.crossOk = false;
    p.fromNode = doorNode;
    p.building = -1;
    this.syncOutdoorIndex(p);
    p.state = 'walking';
    this.counters.exits++;

    if (this.citizenLifecycle) this.citizenLifecycle.onCitizenExitedBuilding(p.id, prevBuilding);
    else if (this.buildingObserver) this.buildingObserver.onBuildingExit(p, prevBuilding);
    return true;
  }

  /** Deterministic nearest reachable PedNetwork node to `(x, z)` (ascending ID tie-break). */
  private nearestNodeTo(x: number, z: number): number {
    let best = -1;
    let bd = Infinity;
    const nodes = this.net.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i] as PNode;
      if (n.edges.length === 0) continue;
      const dx = n.x - x;
      const dz = n.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) {
        bd = d2;
        best = n.id;
      }
    }
    return best;
  }

  private goHomeQuietly(p: Pedestrian, abortReason?: TripAbortReason): number {
    for (const id of this.groupOf(p)) {
      const q = this.peds[id] as Pedestrian;
      const prevBld = q.building;
      const hadActive = prevBld < 0 && !isSettledOutdoorPed(q) && (q.goal !== null || q.local !== null || q.path.length >= 2);
      this.releasePlace(q);
      q.local = null;
      q.goal = null;
      q.path = [];
      q.cum = [];
      q.v = 0;
      q.amp = 0;
      q.onRoad = false;
      q.crossing = -1;
      q.crossOk = false;
      q.building = q.home;
      this.syncOutdoorIndex(q);
      q.state = 'inside';
      q.purpose = 'home';
      q.until = this.time + 30;
      if (q.agent === 'resident') {
        if (this.citizenLifecycle) {
          if (abortReason && hadActive) this.citizenLifecycle.onCitizenTripAborted(q.id, abortReason);
          if (prevBld !== q.home) this.citizenLifecycle.onCitizenEnteredBuilding(q.id, q.home);
        } else if (this.buildingObserver && prevBld !== q.home) {
          if (prevBld >= 0) this.buildingObserver.onBuildingExit(q, prevBld);
          if (q.home >= 0) this.buildingObserver.onBuildingEnter(q, q.home);
        }
      }
    }
    if (p.group >= 0) this.disband(p.group);
    return 0;
  }

  private groupOf(p: Pedestrian): number[] {
    if (p.group < 0) return [p.id];
    return (this.groups[p.group] as Group).members.slice();
  }

  private startLeisure(p: Pedestrian, ids: number[], purpose: Purpose): number {
    const orig = purpose;
    const { x, z } = this.whereIs(p);
    if (purpose === 'shop' || purpose === 'lunch') {
      const b = this.pickNear(this.shops, x, z, purpose === 'lunch' ? 150 : 200);
      if (b >= 0) {
        const browse = this.rng.chance(0.55);
        return this.startTrip(p, ids, purpose, browse ? { kind: 'browse', building: b } : { kind: 'enter', building: b });
      }
      purpose = 'park';
    }
    if (purpose === 'park' && ids.length === 1 && this.rng.chance(0.65)) {
      const seat = this.pickSeat(x, z);
      if (seat >= 0) return this.startTrip(p, ids, orig === 'lunch' ? 'lunch' : 'park', { kind: 'seat', seat });
    }
    const spot = this.pickSpot(x, z, ids.length);
    if (spot >= 0) return this.startTrip(p, ids, orig, { kind: 'spot', spot });
    p.until = this.time + this.rng.range(20, 60);
    return 0;
  }

  private whereIs(p: Pedestrian): { x: number; z: number } {
    if (p.building >= 0) {
      const b = this.city.buildings[p.building] as Building;
      return { x: b.door.x, z: b.door.z };
    }
    return { x: p.x, z: p.z };
  }

  private pickNear(list: number[], x: number, z: number, radius: number): number {
    let acc = 0;
    const w: number[] = [];
    for (const id of list) {
      const b = this.city.buildings[id] as Building;
      const d = Math.hypot(b.door.x - x, b.door.z - z);
      acc += d < radius ? 1 / (1 + d / 60) : 0;
      w.push(acc);
    }
    if (acc <= 0) return -1;
    const r = this.rng.next() * acc;
    for (let i = 0; i < w.length; i++) if ((w[i] as number) >= r) return list[i] as number;
    return -1;
  }

  private pickSeat(x: number, z: number): number {
    const seats = this.net.seats;
    let acc = 0;
    const w: number[] = [];
    for (const s of seats) {
      const d = Math.hypot(s.x - x, s.z - z);
      acc += s.occupant < 0 && s.node >= 0 && d < 260 ? 1 / (1 + d / 60) : 0;
      w.push(acc);
    }
    if (acc <= 0) return -1;
    const r = this.rng.next() * acc;
    for (let i = 0; i < w.length; i++) if ((w[i] as number) >= r) return i;
    return -1;
  }

  private pickSpot(x: number, z: number, size: number): number {
    const spots = this.net.spots;
    let acc = 0;
    const w: number[] = [];
    for (const s of spots) {
      const free = s.members.filter((m) => m < 0).length;
      const used = SPOT_SLOTS - free;
      const d = Math.hypot(s.x - x, s.z - z);
      // a lone walker joins a circle; groups take an empty spot
      const ok = s.node >= 0 && d < 260 && free >= size && (size > 1 ? used === 0 : true);
      acc += ok ? (1 + (size === 1 && used > 0 ? 2 : 0)) / (1 + d / 80) : 0;
      w.push(acc);
    }
    if (acc <= 0) return -1;
    const r = this.rng.next() * acc;
    for (let i = 0; i < w.length; i++) if ((w[i] as number) >= r) return i;
    return -1;
  }

  // ------------------------------------------------------------------ trips

  /** The node a person starts walking from, and the off-graph move that gets them there. */
  private startNode(p: Pedestrian): number {
    if (p.fromNode >= 0) return p.fromNode;
    if (p.building >= 0) return this.net.doorNode[p.building] as number;
    if (p.seat >= 0) return (this.net.seats[p.seat] as Seat).node;
    if (p.spot >= 0) return (this.net.spots[p.spot] as Spot).node;
    if (p.goal?.kind === 'browse') return this.net.doorFoot[p.goal.building] as number;
    return p.path.length ? (p.path[p.path.length - 1] as number) : -1;
  }

  /** Start a route for a leader and the people walking with them. Returns how many went out. */
  private startTrip(p: Pedestrian, ids: number[], purpose: Purpose, goal: Goal): number {
    // 8D.3a (audit C2, CityLife): a new trip replaces the route, resets crossOk/onRoad and walks each member
    // to the new path's first node, so it must never take someone off a crossing roadway they occupy (they
    // would leave it uncounted). No CityLife caller does this today (the planner dispatches only idle or
    // settled citizens); refuse with no side effects, so the walker finishes crossing under its own grant.
    if (this.citizenLifecycle && this.tripUproots(p, ids)) return 0;
    const from = this.startNode(p);
    p.fromNode = -1;
    // long trips by bus, when a line serves both ends
    if (ids.length === 1 && p.group < 0 && p.agent === 'resident' && p.building >= 0 && (goal.kind === 'enter' || goal.kind === 'browse' || goal.kind === 'event')) {
      const bus = this.planBus(p, goal);
      if (bus) goal = bus;
    }
    const to = this.targetNode(goal);
    if (from === undefined || from < 0 || to === undefined || to < 0) return 0;
    if (p.building >= 0 && goal.kind === 'enter' && goal.building === p.building) return 0;
    const path = from === to ? [from, from] : this.net.route(from, to);
    if (!path) {
      p.until = this.time + 30;
      return 0;
    }
    const cum = [0];
    for (let k = 0; k + 1 < path.length; k++) {
      const e = this.net.edgeBetween(path[k] as number, path[k + 1] as number);
      cum.push((cum[k] as number) + (e ? e.len : 0));
    }
    // grouping
    if (p.group >= 0 && ids.length === 1) this.leaveGroup(p);
    if (ids.length > 1 && p.group < 0) this.makeGroup(ids);
    const members = this.groupOf(p);
    const wentOut = members.filter((id) => (this.peds[id] as Pedestrian).building >= 0).length;
    const groupV = this.effectiveGroupSpeed(members);
    for (const id of members) {
      const q = this.peds[id] as Pedestrian;
      const wasSettledOutdoor = isSettledOutdoorPed(q);
      this.releasePlace(q);
      q.purpose = purpose;
      q.goal = goal;
      q.path = path;
      q.cum = cum;
      q.pi = 0;
      q.s = 0;
      q.progress = 0;
      q.crossing = -1;
      q.crossOk = false;
      q.onRoad = false;
      // 8D.3a (audit C2): a new path array is a new traversal, so a grant from the old route is stale even
      // when the new route crosses the same crossing at the same index. Members staying with their old route
      // (the rest of a unit a departing member leaves) are not in this loop and keep their token.
      if (this.citizenLifecycle) this.clearCrossToken(q);
      q.stuck = 0;
      q.waitT = 0;
      q.umbrella = this.carriesUmbrella(q.id);
      q.v = 0;
      q.fromNode = -1;
      if (q.building >= 0) this.exitBuilding(q, path[0] as number);
      else {
        // back from a bench or circle to the path first
        const N = this.net.nodes[path[0] as number] as PNode;
        q.local = { x: N.x, z: N.z, hx: q.hx, hz: q.hz, then: 'path', speed: 0.9 };
        q.state = 'walking';
        if (q.agent === 'resident' && wasSettledOutdoor) {
          this.citizenLifecycle?.onCitizenDepartedOutdoor(q.id);
        }
      }
      q.v0 = members.length > 1 ? groupV : q.baseV0;
    }
    return wentOut;
  }

  /** Derive temporary group walking speed from members' immutable `baseV0` (never mutating `baseV0`). */
  private effectiveGroupSpeed(members: readonly number[]): number {
    let minBase = Infinity;
    for (let i = 0; i < members.length; i++) {
      const bv = (this.peds[members[i] as number] as Pedestrian).baseV0;
      if (bv < minBase) minBase = bv;
    }
    return members.length > 1 ? minBase * 0.92 : minBase;
  }

  private exitBuilding(q: Pedestrian, doorNode: number): void {
    const prevBuilding = q.building;
    const b = this.city.buildings[prevBuilding] as Building;
    const [dx, dz] = SIDE_DIR[b.front] as readonly [number, number];
    const N = this.net.nodes[doorNode] as PNode;
    const off = q.group >= 0 ? q.slot * 0.35 * (q.slot % 2 ? 1 : -1) : this.rng.range(-0.5, 0.5);
    q.x = b.door.x - dx * 0.9 + dz * off;
    q.z = b.door.z - dz * 0.9 - dx * off;
    q.y = N.y;
    q.hx = dx;
    q.hz = dz;
    q.px = q.x;
    q.pz = q.z;
    q.py = q.y;
    q.phx = q.hx;
    q.phz = q.hz;
    q.amp = 0;
    q.sit = 0;
    q.talk = 0;
    q.building = -1;
    this.syncOutdoorIndex(q);
    q.state = 'walking';
    q.local = { x: N.x + dz * off * 0.4, z: N.z - dx * off * 0.4, hx: dx, hz: dz, then: 'path', speed: this.rng.range(0.6, 1.1) };
    this.counters.exits++;
    if (q.agent === 'resident' && prevBuilding >= 0) {
      if (this.citizenLifecycle) this.citizenLifecycle.onCitizenExitedBuilding(q.id, prevBuilding);
      else if (this.buildingObserver) this.buildingObserver.onBuildingExit(q, prevBuilding);
    }
  }

  // ------------------------------------------------------------------ Phase 8D.3a crossing tokens & unit state

  /**
   * 8D.3a token validity (amendment §2.2): unit leader `L` holds a token for crossing `c` at path index
   * `idx`, and every end-of-step recount since it was granted counted someone on `c`'s roadway.
   */
  tokenValid(L: Pedestrian, c: Crossing, idx: number): boolean {
    return L.crossCr === c.id && L.crossIdx === idx && c.lastZeroTick < L.crossAuthTick;
  }

  /**
   * 8D.3a per-member crossing authorization (amendment §2.3), for leader and follower alike at
   * s ≥ AUTH_S on crossing edge `idx` with `!p.crossOk`. Returns 0 when authorized (by inheriting the
   * unit token, or by a fresh `canStart` grant that also re-issues the token on `L`), else `canStart`'s code.
   */
  private authorizeCrossing(p: Pedestrian, L: Pedestrian, c: Crossing, idx: number): 0 | 1 | 2 {
    if (this.tokenValid(L, c, idx)) {
      p.crossOk = true;
      return 0;
    }
    const r = this.canStart(c);
    if (r === 0) {
      p.crossOk = true;
      L.crossCr = c.id;
      L.crossIdx = idx;
      L.crossAuthTick = this.pedTick;
    }
    return r;
  }

  /**
   * 8D.3a: the one transfer function for unit-scoped state, called whenever `dst` becomes the leader of a
   * unit whose state was held by `src` (promotion, follower departure, single-member disband). The token is
   * copied, never moved: its validity depends only on the crossing, so every copy is equally safe.
   * Members share one path array, so `crossIdx` names the same edge for `dst` as for `src`.
   */
  private adoptUnitState(dst: Pedestrian, src: Pedestrian): void {
    if (dst === src) return;
    dst.crossCr = src.crossCr;
    dst.crossIdx = src.crossIdx;
    dst.crossAuthTick = src.crossAuthTick;
    dst.stuck = 0;
    dst.ghost = 0;
  }

  /** 8D.3a: `p` is counted on, or physically stands on, a crossing roadway of its current edge. */
  private occupiesRoadway(p: Pedestrian): boolean {
    if (p.onRoad) return true;
    const pe = this.edgeAt(p);
    if (!pe || pe.e.crossing < 0) return false;
    return p.s > ROAD_EDGE && p.s < pe.e.len - ROAD_EDGE;
  }

  /** 8D.3a (audit C2): forget any crossing grant (installing a new route). */
  private clearCrossToken(q: Pedestrian): void {
    q.crossCr = -1;
    q.crossIdx = -1;
    q.crossAuthTick = -1;
  }

  /**
   * 8D.3a (audit C2): would `startTrip(p, ids, …)` give a new route to someone who occupies a crossing
   * roadway? Its targets, before any mutation: `p` alone when it travels solo (leaving its unit, if any);
   * p's whole unit when p is grouped and ids has more than one id; else every id (the unit it forms).
   */
  private tripUproots(p: Pedestrian, ids: readonly number[]): boolean {
    const g = ids.length > 1 && p.group >= 0 ? this.groups[p.group] : null;
    const targets = g ? g.members : ids.length > 1 ? ids : null;
    if (!targets) return this.outdoorOccupant(p);
    for (let i = 0; i < targets.length; i++) if (this.outdoorOccupant(this.peds[targets[i] as number] as Pedestrian)) return true;
    return false;
  }

  private outdoorOccupant(q: Pedestrian): boolean {
    return q.building < 0 && q.ride < 0 && this.occupiesRoadway(q);
  }

  /** 8D.3a W1: re-derive the `onRoad` cache (and its crossing) from `occ` at `p`'s final position. */
  private refreshOcc(p: Pedestrian): void {
    const pe = this.edgeAt(p);
    if (!pe) {
      p.onRoad = false;
      return;
    }
    p.onRoad = occ(p, pe.e);
    p.crossing = pe.e.crossing;
  }

  private makeGroup(ids: number[]): void {
    if (this.citizenLifecycle && ids.length > MAX_UNIT) {
      throw new Error(`PedestrianSystem.makeGroup: unit of ${ids.length} exceeds MAX_UNIT=${MAX_UNIT}`);
    }
    let gid = this.groups.indexOf(null);
    if (gid < 0) gid = this.groups.push(null) - 1;
    this.groups[gid] = { members: ids.slice() };
    ids.forEach((id, k) => {
      const q = this.peds[id] as Pedestrian;
      q.group = gid;
      q.slot = k;
    });
  }

  private leaveGroup(p: Pedestrian): void {
    const g = this.groups[p.group];
    if (g) {
      // 8D.3a (CityLife): unit state follows the unit through adoptUnitState; legacy keeps the plain body
      const city = this.citizenLifecycle !== null;
      const oldLeader = this.peds[g.members[0] as number] as Pedestrian;
      const wasLeader = oldLeader === p;
      g.members = g.members.filter((id) => id !== p.id);
      if (g.members.length <= 1) {
        const rest = g.members.length === 1 ? (this.peds[g.members[0] as number] as Pedestrian) : null;
        this.disband(p.group);
        // the survivor becomes a solo unit leader (no-op if it is the old leader itself)
        if (city && rest) this.adoptUnitState(rest, oldLeader);
      } else {
        const groupV = this.effectiveGroupSpeed(g.members);
        g.members.forEach((id, k) => {
          const m = this.peds[id] as Pedestrian;
          m.slot = k;
          m.v0 = groupV;
        });
        // promotion: the new members[0] keeps its own crossOk/pi/s and receives a copy of the unit state
        if (city && wasLeader) this.adoptUnitState(this.peds[g.members[0] as number] as Pedestrian, oldLeader);
      }
      // a follower leaving becomes its own unit leader with a copy; a leaving leader keeps the original.
      // Either way p keeps crossOk/onRoad/path/pi/s: if it occupies a crossing it is still counted.
      if (city && !wasLeader) this.adoptUnitState(p, oldLeader);
    }
    p.group = -1;
    p.slot = 0;
    p.v0 = p.baseV0;
  }

  private disband(gid: number): void {
    const g = this.groups[gid];
    if (!g) return;
    for (const id of g.members) {
      const q = this.peds[id] as Pedestrian;
      q.group = -1;
      q.slot = 0;
      q.v0 = q.baseV0;
    }
    this.groups[gid] = null;
  }

  private releasePlace(q: Pedestrian): void {
    if (q.event >= 0) {
      const used = this.eventUsed.get(q.event);
      if (used && q.place >= 0 && used[q.place] === q.id) used[q.place] = -1;
      const ev = this.eventById(q.event);
      if (ev) ev.attendees = Math.max(0, ev.attendees - 1);
      q.event = -1;
      q.place = -1;
    }
    if (q.seat >= 0) {
      const s = this.net.seats[q.seat] as Seat;
      if (s.occupant === q.id) s.occupant = -1;
      q.seat = -1;
    }
    if (q.spot >= 0) {
      const s = this.net.spots[q.spot] as Spot;
      const k = s.members.indexOf(q.id);
      if (k >= 0) s.members[k] = -1;
      q.spot = -1;
    }
  }

  // ------------------------------------------------------------------ movement

  private updateLeader(p: Pedestrian, dt: number): void {
    if (p.local) {
      this.moveLocal(p, dt);
      return;
    }
    if (p.state === 'atStop') {
      p.v = 0;
      if (this.time >= p.until) this.giveUpWaiting(p);
      return;
    }
    if (p.state === 'attending') {
      p.v = 0;
      const ev = this.eventById(p.event);
      // the event is closing: drift away over the next few seconds
      if (!ev || (ev.phase !== 'active' && ev.phase !== 'setup')) p.until = Math.min(p.until, this.time + (p.id % 20));
      if (this.time >= p.until) this.finishActivity(p);
      return;
    }
    if (p.state === 'resting' || p.state === 'socializing' || p.state === 'shopping' || (p.state === 'working' && p.agent !== 'resident')) {
      p.v = 0;
      // Under Phase 8C CityLifeSystem, resident outdoor resting/socializing/shopping stays are governed by game-hour activityEndAbsH
      if (this.citizenLifecycle && p.agent === 'resident' && (p.state === 'resting' || p.state === 'socializing' || p.state === 'shopping')) {
        return;
      }
      if (this.time >= p.until) this.finishActivity(p);
      return;
    }
    if (p.path.length >= 2) this.followRoute(p, dt);
  }

  /** Walk the current route, giving way at crossings and to other people. */
  private followRoute(p: Pedestrian, dt: number): void {
    const net = this.net;
    const A = net.nodes[p.path[p.pi] as number] as PNode;
    const B = net.nodes[p.path[p.pi + 1] as number] as PNode;
    const e = net.edgeBetween(A.id, B.id);
    if (!e || A.id === B.id) {
      this.arrive(p);
      return;
    }
    const rev = e.a !== A.id;
    const len = e.len;
    const dx = rev ? -e.dx : e.dx;
    const dz = rev ? -e.dz : e.dz;
    let limit = Infinity;
    let waiting = false;
    if (e.crossing >= 0) {
      const cr = net.crossings[e.crossing] as Crossing;
      p.crossing = cr.id;
      const waitS = WALK_C - 0.5;
      if (!p.crossOk && p.s >= waitS - 1.5) {
        // 8D.3a (CityLife): a leader may inherit its unit's token; legacy asks canStart only
        const r = this.citizenLifecycle ? this.authorizeCrossing(p, p, cr, p.pi) : this.canStart(cr);
        if (r === 0) {
          p.crossOk = true;
          this.counters.crossings++;
          this.counters.waitSum += p.waitT;
          this.onCrossingStart?.(p, cr);
        } else {
          limit = waitS;
          waiting = true;
          if (r === 1) cr.waiting++;
          else cr.claim = true;
        }
      }
      if (!p.crossOk) limit = Math.min(limit, waitS);
    } else p.crossing = -1;

    // speed: desired, slowed for people ahead, stopped at the curb
    const rain = 1 + 0.18 * Math.min(1, this.rain * 1.5);
    let vt = p.v0 * rain * (p.crossOk && e.crossing >= 0 ? 1.12 : 1);
    if (p.group >= 0) vt *= this.groupWait(p);
    const nx = e.nx;
    const nz = e.nz;
    if (p.ghost > 0) {
      p.ghost -= dt;
      this.queued = false;
    } else vt *= this.avoid(p, dx, dz, nx, nz, dt, false);
    if (limit < Infinity) vt = Math.min(vt, Math.max(0, limit - p.s) * 1.6);
    p.v += Math.max(-3 * dt, Math.min(1.4 * dt, vt - p.v));
    if (p.v < 0) p.v = 0;
    p.s += p.v * dt;
    if (limit < Infinity && p.s > limit) p.s = Math.max(p.s - p.v * dt, limit);

    // lateral position within the walkable band
    const t = rev ? len - p.s : p.s;
    const lo = net.latFloor(e, t);
    const hi = e.latMax;
    const mid = (Math.max(e.latMin, lo) + hi) / 2;
    const right = -dz * nx + dx * nz; // ±1: does the edge normal point to the walker's right?
    const want = Math.max(lo + 0.02, Math.min(hi - 0.02, mid + right * this.lateralPref(p, e, t) + p.latAvoid));
    const out = p.lat < lo || p.lat > hi;
    const rate = (out ? 1.4 : 0.55) * dt;
    p.lat += Math.max(-rate, Math.min(rate, want - p.lat));
    p.latAvoid *= Math.max(0, 1 - 1.2 * dt);

    // roadway occupancy and state
    // the roadway is held from the moment the walk is decided, so no vehicle is let in meanwhile
    if (this.citizenLifecycle) p.onRoad = occ(p, e);
    else p.onRoad = e.crossing >= 0 && p.crossOk && p.s < len - WALK_C + 0.35;
    // a queue at the curb counts as waiting too
    const nextCrossing = e.crossing >= 0 ? !p.crossOk : this.nextIsCrossing(p);
    const queuedHere = this.queued && nextCrossing;
    if ((waiting || queuedHere) && p.v < 0.15) {
      p.state = 'waiting';
      p.waitT += dt;
    } else p.state = p.onRoad ? 'crossing' : 'walking';

    this.placeOnEdge(p, e, A, dx, dz, len);
    // watchdog: stuck (not waiting at a curb) for a long time. A queue that has not
    // moved for 12 s is assumed locked (people meeting at a corner each waiting for
    // the other): walk through for a moment.
    if (p.v < 0.02 && !waiting) {
      p.stuck += dt;
      if (this.queued && p.stuck > 12 && p.ghost <= 0) {
        p.ghost = 2.5;
        p.stuck = 0;
      } else if (p.stuck > 40) {
        this.counters.rescues++;
        this.onRescue?.(p, e);
        p.stuck = 0;
        p.s = len;
        // 8D.3a (found by the audit C5 ground truth, CityLife): move the body to the snapped position too.
        // Otherwise nextEdge projects the stale mid-road x/z onto the next edge and the walker drifts off the
        // tarmac sideways for seconds while no longer counted.
        if (this.citizenLifecycle) this.placeOnEdge(p, e, A, dx, dz, len);
      }
    } else p.stuck = 0;

    if (p.s >= len - 1e-6) {
      if (p.pi + 2 >= p.path.length) {
        this.arrive(p);
        return;
      }
      this.nextEdge(p);
    }
    // 8D.3a W1: the last write of onRoad in a CityLife mover, after every position change
    // (limit clamp, watchdog snap, nextEdge), so the recount reads occ at the final position
    if (this.citizenLifecycle) this.refreshOcc(p);
  }

  private nextIsCrossing(p: Pedestrian): boolean {
    const a = p.path[p.pi + 1];
    const b = p.path[p.pi + 2];
    if (a === undefined || b === undefined) return false;
    const e = this.net.edgeBetween(a, b);
    return !!e && e.crossing >= 0;
  }

  private lateralPref(p: Pedestrian, e: PEdge, t: number): number {
    // groups walk abreast where there is room, else single file
    if (p.group >= 0) {
      const room = e.latMax - this.net.latFloor(e, t);
      if (room >= 1.3) return p.slot % 2 ? 0.37 : -0.37;
      return 0;
    }
    return p.latPref;
  }

  /** Moving onto the next edge of the route: carry the position over continuously. */
  private nextEdge(p: Pedestrian): void {
    p.pi++;
    p.crossOk = false;
    p.onRoad = false;
    p.waitT = 0;
    const net = this.net;
    const A = net.nodes[p.path[p.pi] as number] as PNode;
    const B = net.nodes[p.path[p.pi + 1] as number] as PNode;
    const e = net.edgeBetween(A.id, B.id);
    if (!e) return;
    const rev = e.a !== A.id;
    const dx = rev ? -e.dx : e.dx;
    const dz = rev ? -e.dz : e.dz;
    const rx = p.x - A.x;
    const rz = p.z - A.z;
    p.s = Math.max(-1.5, rx * dx + rz * dz);
    p.lat = rx * e.nx + rz * e.nz;
  }

  private placeOnEdge(p: Pedestrian, e: PEdge, A: PNode, dx: number, dz: number, len: number): void {
    p.x = A.x + dx * p.s + e.nx * p.lat;
    p.z = A.z + dz * p.s + e.nz * p.lat;
    const B = this.net.nodes[A.id === e.a ? e.b : e.a] as PNode;
    if (e.crossing >= 0) {
      // step down off the curb onto the road and back up
      const curb = this.city.curbHeight;
      const d = Math.min(p.s - WALK_C, len - WALK_C - p.s);
      p.y = d > 0.15 ? 0.012 : d < -0.15 ? curb : curb + ((0.012 - curb) * (d + 0.15)) / 0.3;
    } else {
      const k = len > 0 ? Math.max(0, Math.min(1, p.s / len)) : 0;
      p.y = A.y + (B.y - A.y) * k;
    }
    this.faceMotion(p, dx, dz);
  }

  /** Followers keep their place in the group a little behind or beside the leader. */
  private updateFollower(p: Pedestrian, dt: number): void {
    const g = this.groups[p.group];
    const L = g ? (this.peds[g.members[0] as number] as Pedestrian) : null;
    if (!L) {
      this.leaveGroup(p);
      return;
    }
    if (p.local) {
      this.moveLocal(p, dt);
      return;
    }
    if (p.state === 'resting' || p.state === 'socializing' || p.state === 'shopping' || p.state === 'attending') {
      p.v = 0;
      return;
    }
    if (p.path.length < 2) return;
    const total = p.cum[p.cum.length - 1] as number;
    const net = this.net;
    const leaderDone = L.building >= 0 || L.path !== p.path || !!L.local || L.state === 'resting' || L.state === 'socializing' || L.state === 'shopping' || L.state === 'attending';
    const lead = leaderDone ? total : (L.cum[L.pi] as number) + Math.max(0, L.s);
    // room for walking abreast decides the formation
    const pe = this.edgeAt(p);
    const tt = pe ? (pe.rev ? pe.e.len - p.s : p.s) : 0;
    const abreast = pe ? pe.e.latMax - net.latFloor(pe.e, tt) >= 1.3 : true;
    const row = abreast ? Math.floor(p.slot / 2) : p.slot;
    // keep formation while the leader walks; once it has arrived, close up to the end so the member arrives too.
    // A leader held up just past the kerb would leave the back of the group standing in the road: close up
    // level with them instead (side by side, lateralPref) to clear it.
    const back = leaderDone || (p.onRoad && !L.onRoad && L.v < 0.2) ? 0 : row * 0.9;
    let goal = Math.min(total, lead - back);
    // 8D.3a (CityLife): every member authorizes its own crossing (token inheritance or canStart) and is held
    // at the curb until it has; a member occupying a roadway always finishes it (F-CLEAR), whatever the lead.
    let authWait = false;
    if (this.citizenLifecycle) {
      let cap = Infinity;
      let clear = -Infinity;
      const k0 = p.pi;
      const ce = pe && pe.e.crossing >= 0 ? pe.e : null;
      if (ce) {
        if (p.onRoad) clear = (p.cum[k0] as number) + ce.len - ROAD_EDGE + CLEAR_PAD;
        else if (!p.crossOk && p.s <= ROAD_EDGE) {
          const cr = net.crossings[ce.crossing] as Crossing;
          const r = p.s >= AUTH_S ? this.authorizeCrossing(p, L, cr, k0) : -1;
          if (r === 1) cr.waiting++;
          else if (r === 2) cr.claim = true;
          if (!p.crossOk) {
            cap = (p.cum[k0] as number) + WAIT_S;
            authWait = r > 0;
          }
        }
      }
      // the next edge is a crossing: stop at its curb until authorized there (crossOk resets on entering it)
      const a1 = p.path[k0 + 1];
      const b1 = p.path[k0 + 2];
      if (a1 !== undefined && b1 !== undefined) {
        const ne = net.edgeBetween(a1, b1);
        if (ne && ne.crossing >= 0) cap = Math.min(cap, (p.cum[k0 + 1] as number) + WAIT_S);
      }
      goal = Math.max(Math.min(goal, cap), Math.min(total, clear));
    }
    const gap = goal - p.progress;
    let vt = Math.max(0, Math.min(p.v0 * 1.45, gap * 1.6 + (gap > -0.05 ? L.v : 0)));
    // keep clear of people outside the group (queue behind them, step aside), like any walker;
    // a member held up falls back and the leader waits for it (groupWait)
    let queued = false;
    if (pe) {
      const fdx = pe.rev ? -pe.e.dx : pe.e.dx;
      const fdz = pe.rev ? -pe.e.dz : pe.e.dz;
      if (p.ghost > 0) p.ghost -= dt;
      else {
        vt *= this.avoid(p, fdx, fdz, pe.e.nx, pe.e.nz, dt, p.onRoad);
        queued = this.queued;
      }
    }
    p.v += Math.max(-3 * dt, Math.min(2 * dt, vt - p.v));
    if (p.v < 0) p.v = 0;
    // 8D.3a (CityLife) I-MONO: follower progress never decreases (a goal behind it holds it still, never back)
    if (this.citizenLifecycle) p.progress = Math.max(p.progress, Math.min(goal + 0.02, p.progress + p.v * dt));
    else p.progress = Math.min(goal + 0.02, p.progress + p.v * dt);
    if (p.progress < 0) p.progress = 0;
    // locate on the route
    let k = Math.min(p.pi, p.path.length - 2);
    while (k + 2 < p.path.length && p.progress >= (p.cum[k + 1] as number)) k++;
    while (k > 0 && p.progress < (p.cum[k] as number)) k--;
    const changed = k !== p.pi;
    if (changed) {
      p.pi = k;
      p.crossOk = false;
    }
    p.s = p.progress - (p.cum[k] as number);
    const e2 = this.edgeAt(p);
    if (!e2) return;
    const { e, rev, A } = e2;
    const dx = rev ? -e.dx : e.dx;
    const dz = rev ? -e.dz : e.dz;
    const t = rev ? e.len - p.s : p.s;
    const lo = net.latFloor(e, t);
    const hi = e.latMax;
    const mid = (Math.max(e.latMin, lo) + hi) / 2;
    const right = -dz * e.nx + dx * e.nz;
    const want = Math.max(lo + 0.02, Math.min(hi - 0.02, mid + right * this.lateralPref(p, e, t) + p.latAvoid));
    const rate = (p.lat < lo || p.lat > hi ? 1.6 : 0.7) * dt;
    if (changed) p.lat = (p.x - A.x) * e.nx + (p.z - A.z) * e.nz;
    p.lat += Math.max(-rate, Math.min(rate, want - p.lat));
    p.latAvoid *= Math.max(0, 1 - 1.2 * dt);
    p.crossing = e.crossing;
    if (this.citizenLifecycle) {
      // 8D.3a W1: the follower's own authorization, never the leader's, decides its occupancy. Position is
      // final here (placeOnEdge only maps s to x/z; arriveMember below is a W2 remover).
      p.onRoad = occ(p, e);
      p.state = p.onRoad ? 'crossing' : (L.state === 'waiting' || authWait) && p.v < 0.15 ? 'waiting' : 'walking';
    } else {
      const onTarmac = e.crossing >= 0 && p.s > WALK_C - 0.35 && p.s < e.len - WALK_C + 0.35;
      // committed once the leader has started across (or is already past this edge). The leader's
      // position is not enough: a leader waiting at the curb stands exactly at the old threshold.
      const leaderCommitted = L.path !== p.path || L.pi > k || (L.pi === k && L.crossOk);
      p.onRoad = onTarmac || (e.crossing >= 0 && p.s < e.len - WALK_C + 0.35 && leaderCommitted);
      p.state = p.onRoad ? 'crossing' : L.state === 'waiting' && p.v < 0.15 ? 'waiting' : 'walking';
    }
    this.placeOnEdge(p, e, A, dx, dz, e.len);
    // held in a queue that has not moved for 12 s: walk through for a moment, as solo walkers do.
    // While the leader waits at the curb too the queue is just waiting for the light, so give it 30 s.
    // (Not when the leader has stopped to wait for this member: that leader's own watchdog runs.)
    if (queued && p.v < 0.02 && gap > 0.3) {
      p.stuck += dt;
      if (p.stuck > (L.state === 'waiting' ? 30 : 12)) {
        p.ghost = 2.5;
        p.stuck = 0;
      }
    } else p.stuck = 0;
    // the leader has arrived and so has this member
    if (p.goal && p.progress >= total - 0.05 && leaderDone) this.arriveMember(p, L);
  }

  private edgeAt(p: Pedestrian): { e: PEdge; rev: boolean; A: PNode } | null {
    const a = p.path[p.pi];
    const b = p.path[p.pi + 1];
    if (a === undefined || b === undefined) return null;
    const e = this.net.edgeBetween(a, b);
    if (!e) return null;
    return { e, rev: e.a !== a, A: this.net.nodes[a] as PNode };
  }

  /** Leaders slow down when a member falls behind. */
  private groupWait(p: Pedestrian): number {
    const g = this.groups[p.group];
    // never stop on the roadway to wait: finish crossing first
    if (!g || p.slot !== 0 || p.onRoad) return 1;
    const lead = (p.cum[p.pi] as number) + p.s;
    let worst = 0;
    for (const id of g.members) {
      if (id === p.id) continue;
      const q = this.peds[id] as Pedestrian;
      if (q.building >= 0) continue;
      if (q.local) worst = Math.max(worst, 3);
      else worst = Math.max(worst, lead - q.progress - Math.floor(q.slot / 2) * 0.9);
    }
    return worst > 3.5 ? 0 : worst > 2 ? 0.55 : 1;
  }

  /**
   * Local interaction with nearby people (grid lookup): slow down behind someone,
   * step aside to pass or to keep right of oncoming walkers. Returns a speed factor.
   */
  private avoid(p: Pedestrian, dx: number, dz: number, nx: number, nz: number, dt: number, passWaiting: boolean): number {
    let f = 1;
    let sep = 0;
    this.queued = false;
    const ci = Math.floor((p.x - this.gx0) / this.cell);
    const cj = Math.floor((p.z - this.gz0) / this.cell);
    for (let j = cj - 1; j <= cj + 1; j++) {
      if (j < 0 || j >= this.gh) continue;
      for (let i = ci - 1; i <= ci + 1; i++) {
        if (i < 0 || i >= this.gw) continue;
        const c = j * this.gw + i;
        for (let k = this.cellStart[c] as number; k < (this.cellStart[c + 1] as number); k++) {
          const q = this.peds[this.cellItems[k] as number] as Pedestrian;
          if (q === p || (p.group >= 0 && q.group === p.group) || q.building >= 0 || q.ride >= 0) continue;
          const rx = q.x - p.x;
          const rz = q.z - p.z;
          const ahead = rx * dx + rz * dz;
          const side = rx * nx + rz * nz;
          // level with someone, close enough to touch: add up a sideways push away from each such
          // neighbour, stronger the closer they are (no speed change, so it cannot lock up). By id
          // when exactly in line, so it is deterministic and the two go opposite ways.
          if (ahead > -LEVEL && ahead <= 0.05) {
            const a = Math.abs(side);
            if (a < SPACING) sep += (side > 0.02 ? -1 : side < -0.02 ? 1 : p.id < q.id ? 1 : -1) * (1 - a / SPACING);
            continue;
          }
          if (ahead <= 0.05 || ahead > 1.9) continue;
          if (Math.abs(side) > 0.62) continue;
          const moving = q.v > 0.2;
          // someone committed to the crossing walks round people still waiting at the curb
          const sameDir = q.hx * dx + q.hz * dz > 0.3 && (moving || (q.state === 'waiting' && !passWaiting) || q.state === 'walking');
          // step aside: away from them, or to our right for oncoming people
          const right = -dz * nx + dx * nz;
          const push = !sameDir && moving ? right * 0.7 : side > 0 ? -0.7 : 0.7;
          p.latAvoid += (push - p.latAvoid) * Math.min(1, 4 * dt);
          if (sameDir) {
            // queue behind slower people going our way (acyclic, so it cannot lock up)
            const follow = Math.max(0, Math.min(1, (ahead - 0.55) / 0.6));
            let g = Math.max(follow, Math.min(1, q.v / Math.max(0.1, p.v0)));
            // never stand on the roadway behind someone: edge past them to clear it
            if (p.onRoad && g < 0.35) g = 0.35;
            if (g < f) f = g;
            if (g < 0.1) this.queued = true;
          } else if (ahead < 0.9) f = Math.min(f, 0.45); // never stop dead for oncoming or crossing people

        }
      }
    }
    if (sep !== 0) p.latAvoid += (Math.max(-0.7, Math.min(0.7, sep * 1.4)) - p.latAvoid) * Math.min(1, 3 * dt);
    return f;
  }

  private buildHash(): void {
    const start = this.cellStart;
    const cells = this.gw * this.gh;
    if (this.cellFill.length < cells) this.cellFill = new Int32Array(cells);
    const fill = this.cellFill;
    start.fill(0);
    const n = this.peds.length;
    if (this.cellItems.length < n) this.cellItems = new Int32Array(n);
    if (this.cellOf.length < n) this.cellOf = new Int32Array(n);
    const cellOf = this.cellOf;
    const cellItems = this.cellItems;

    if (this.citizenLifecycle) {
      // Phase 8D.1: dense outdoor iteration (O(activeOutdoorCount), zero indoor/riding scans)
      const count = this._activeOutdoorCount;
      const active = this.activeOutdoorIds;
      const gw = this.gw;
      const gh = this.gh;
      const gx0 = this.gx0;
      const gz0 = this.gz0;
      const invCell = 1 / this.cell;
      for (let k = 0; k < count; k++) {
        const id = active[k] as number;
        const p = this.peds[id] as Pedestrian;
        let ci = Math.floor((p.x - gx0) * invCell);
        if (ci < 0) ci = 0;
        else if (ci >= gw) ci = gw - 1;
        let cj = Math.floor((p.z - gz0) * invCell);
        if (cj < 0) cj = 0;
        else if (cj >= gh) cj = gh - 1;
        const c = cj * gw + ci;
        cellOf[id] = c;
        start[c + 1] = (start[c + 1] as number) + 1;
      }
      for (let c = 0; c < cells; c++) {
        const s = start[c] as number;
        fill[c] = s;
        start[c + 1] = (start[c + 1] as number) + s;
      }
      for (let k = 0; k < count; k++) {
        const id = active[k] as number;
        const c = cellOf[id] as number;
        const dst = fill[c] as number;
        cellItems[dst] = id;
        fill[c] = dst + 1;
      }
      return;
    }

    // Legacy mode (`cityLife: false`): exact ascending-ID pass for frozen Phase 6A v0.5.2 golden hashes
    for (let i = 0; i < n; i++) {
      const p = this.peds[i] as Pedestrian;
      if (p.building >= 0 || p.ride >= 0) {
        cellOf[i] = -1;
        continue;
      }
      const ci = Math.max(0, Math.min(this.gw - 1, Math.floor((p.x - this.gx0) / this.cell)));
      const cj = Math.max(0, Math.min(this.gh - 1, Math.floor((p.z - this.gz0) / this.cell)));
      const c = cj * this.gw + ci;
      cellOf[i] = c;
      start[c + 1] = (start[c + 1] as number) + 1;
    }
    for (let c = 0; c < cells; c++) {
      const s = start[c] as number;
      fill[c] = s;
      start[c + 1] = (start[c + 1] as number) + s;
    }
    for (let i = 0; i < n; i++) {
      const c = cellOf[i] as number;
      if (c < 0) continue;
      cellItems[fill[c] as number] = i;
      fill[c] = (fill[c] as number) + 1;
    }
  }

  /** Short straight move off the graph. */
  private moveLocal(p: Pedestrian, dt: number): void {
    const m = p.local;
    if (!m) return;
    const dx = m.x - p.x;
    const dz = m.z - p.z;
    const d = Math.hypot(dx, dz);
    const step = m.speed * dt;
    p.state = p.state === 'resting' || p.state === 'socializing' || p.state === 'shopping' || p.state === 'attending' || p.state === 'atStop' || p.state === 'working' ? 'walking' : p.state;
    if (m.y !== undefined) p.y += (m.y - p.y) * Math.min(1, step / Math.max(d, 1e-4));
    if (d <= step + 1e-4) {
      p.x = m.x;
      p.z = m.z;
      if (m.y !== undefined) p.y = m.y;
      p.v = 0;
      p.local = null;
      this.turnTowards(p, m.hx, m.hz, dt);
      if (m.then === 'next' && m.next) {
        p.local = m.next;
        return;
      }
      this.finishLocal(p, m.then);
      return;
    }
    p.x += (dx / d) * step;
    p.z += (dz / d) * step;
    p.v = m.speed;
    this.faceMotion(p, dx / d, dz / d);
  }

  private finishLocal(p: Pedestrian, then: LocalMove['then']): void {
    switch (then) {
      case 'wait':
        this.startWaiting(p);
        break;
      case 'board':
        this.boardVehicle(p);
        break;
      case 'attend':
        p.state = 'attending';
        if (this.citizenLifecycle && p.agent === 'resident') this.citizenLifecycle.onCitizenArrivedOutdoor(p.id, 'attending');
        break;
      case 'work':
        p.state = 'working';
        break;
      case 'offstage':
      case 'next':
        this.offstage(p);
        break;
      case 'path':
        p.state = 'walking';
        p.s = 0;
        p.lat = 0;
        if (p.group >= 0 && p.slot > 0) p.progress = 0;
        if (p.path.length >= 2 && p.path[0] === p.path[1]) this.arrive(p);
        else if (p.path.length >= 2) {
          p.pi = -1;
          this.nextEdge(p);
        }
        break;
      case 'sit':
        p.state = 'resting';
        if (this.citizenLifecycle && p.agent === 'resident') this.citizenLifecycle.onCitizenArrivedOutdoor(p.id, 'resting');
        break;
      case 'stand':
        p.state = 'socializing';
        if (this.citizenLifecycle && p.agent === 'resident') this.citizenLifecycle.onCitizenArrivedOutdoor(p.id, 'socializing');
        break;
      case 'browse':
        p.state = 'shopping';
        if (this.citizenLifecycle && p.agent === 'resident') this.citizenLifecycle.onCitizenArrivedOutdoor(p.id, 'shopping');
        break;
      case 'enter':
        this.enterBuilding(p);
        break;
    }
  }

  /** End of the route: act on the goal. */
  private arrive(p: Pedestrian): void {
    const g = p.goal;
    p.onRoad = false;
    p.crossing = -1;
    if (!g) {
      p.state = 'walking';
      return;
    }
    this.counters.trips++;
    p.trips++;
    this.arriveMember(p, p);
  }

  /** One person (leader or member) reaching the route end does their part of the goal. */
  private arriveMember(p: Pedestrian, leader: Pedestrian): void {
    if (p.local) return;
    if (p !== leader && (p.state === 'resting' || p.state === 'socializing' || p.state === 'shopping' || p.state === 'attending')) return;
    const g = p.goal;
    if (!g) return;
    const rng = this.rng;
    p.onRoad = false;
    switch (g.kind) {
      case 'enter': {
        const b = this.city.buildings[g.building] as Building;
        const [dx, dz] = SIDE_DIR[b.front] as readonly [number, number];
        p.local = { x: b.door.x - dx * 0.9, z: b.door.z - dz * 0.9, hx: -dx, hz: -dz, then: 'enter', speed: 1.0 };
        break;
      }
      case 'seat': {
        const s = this.net.seats[g.seat] as Seat;
        if (p === leader && s.occupant < 0) {
          s.occupant = p.id;
          p.seat = s.id;
          p.local = { x: s.x, z: s.z, hx: s.hx, hz: s.hz, then: 'sit', speed: 0.8 };
          p.until = this.time + rng.range(40, 150);
        } else this.joinSpotNear(p, s.x, s.z);
        break;
      }
      case 'spot': {
        const s = this.net.spots[g.spot] as Spot;
        this.takeSpotSlot(p, s);
        break;
      }
      case 'bus':
        this.arriveAtStop(p, g.stop);
        break;
      case 'vehicle':
        this.arriveAtVehicle(p, g.vehicle, g.slot);
        break;
      case 'event':
        this.arriveAtEvent(p, g.event);
        break;
      case 'browse': {
        const b = this.city.buildings[g.building] as Building;
        const foot = this.net.nodes[this.net.doorFoot[g.building] as number] as PNode;
        const ix = b.door.x - foot.x;
        const iz = b.door.z - foot.z;
        const il = Math.hypot(ix, iz) || 1;
        const ux = ix / il;
        const uz = iz / il;
        const along = (p.slot % 2 ? 1 : -1) * (0.6 + 0.7 * Math.floor((p.slot + 1) / 2)) + rng.range(-0.3, 0.3);
        let bx = foot.x + ux * 0.5 - uz * along;
        let bz = foot.z + uz * 0.5 + ux * along;
        if (!this.net.standable(bx, bz, 0.2)) {
          bx = foot.x + ux * 0.4;
          bz = foot.z + uz * 0.4;
        }
        p.local = { x: bx, z: bz, hx: ux, hz: uz, then: 'browse', speed: 0.7 };
        p.until = this.time + rng.range(8, 25);
        break;
      }
    }
  }

  private takeSpotSlot(p: Pedestrian, s: Spot): void {
    const k = s.members.indexOf(-1);
    if (k < 0) {
      // full: stand at the edge of the path and just watch for a moment
      p.local = { x: p.x, z: p.z, hx: p.hx, hz: p.hz, then: 'stand', speed: 1 };
      p.until = this.time + 10;
      return;
    }
    s.members[k] = p.id;
    p.spot = s.id;
    const a = (k / SPOT_SLOTS) * Math.PI * 2 + s.id;
    const r = 0.85;
    const x = s.x + Math.cos(a) * r;
    const z = s.z + Math.sin(a) * r;
    p.local = { x, z, hx: -Math.cos(a), hz: -Math.sin(a), then: 'stand', speed: 0.8 };
    p.until = this.time + this.rng.range(30, 110);
  }

  private joinSpotNear(p: Pedestrian, x: number, z: number): void {
    let best: Spot | null = null;
    let bd = 25;
    for (const s of this.net.spots) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd && s.members.includes(-1)) {
        bd = d;
        best = s;
      }
    }
    if (best) this.takeSpotSlot(p, best);
    else {
      p.local = { x: p.x, z: p.z, hx: p.hx, hz: p.hz, then: 'stand', speed: 1 };
      p.until = this.time + 20;
    }
  }

  private enterBuilding(p: Pedestrian): void {
    if (p.agent !== 'resident') {
      this.staffEntered(p);
      return;
    }
    const g = p.goal;
    const b = g && g.kind === 'enter' ? g.building : g && g.kind === 'browse' ? g.building : p.home;
    const prevBuilding = p.building;
    p.building = b;
    this.syncOutdoorIndex(p);
    p.local = null;
    p.v = 0;
    p.amp = 0;
    p.onRoad = false;
    p.crossing = -1;
    p.goal = null;
    this.counters.entries++;
    if (this.citizenLifecycle) {
      this.citizenLifecycle.onCitizenEnteredBuilding(p.id, b);
    } else if (this.buildingObserver) {
      if (prevBuilding >= 0 && prevBuilding !== b) this.buildingObserver.onBuildingExit(p, prevBuilding);
      if (b >= 0 && prevBuilding !== b) this.buildingObserver.onBuildingEnter(p, b);
    }
    const rng = this.rng;
    if (b === p.home) {
      p.state = 'inside';
      p.purpose = 'home';
      p.until = this.time + rng.range(40, 200);
      if (p.group >= 0 && p.slot === 0) {
        // the family is home: the outing is over once everyone is in
        const g2 = this.groups[p.group];
        if (g2 && g2.members.every((id) => id === p.id || (this.peds[id] as Pedestrian).building === b)) this.disband(p.group);
      } else if (p.group >= 0) {
        const g2 = this.groups[p.group];
        if (g2 && g2.members.every((id) => (this.peds[id] as Pedestrian).building === b)) this.disband(p.group);
      }
    } else if (b === p.work && p.purpose !== 'lunch') {
      p.state = 'working';
      p.until = this.time + rng.range(30, 90);
    } else {
      p.state = 'shopping';
      p.until = this.time + (p.purpose === 'lunch' ? rng.range(25, 55) : rng.range(30, 110));
    }
  }

  /** An outdoor activity is over: browse → go in; otherwise head somewhere next. */
  private finishActivity(p: Pedestrian): void {
    if (p.agent !== 'resident') {
      this.offstage(p);
      return;
    }
    const g = p.goal;
    const ids = this.groupOf(p);
    if (g && g.kind === 'browse') {
      const foot = this.net.doorFoot[g.building] as number;
      const door = this.net.doorNode[g.building] as number;
      const path = [foot, door];
      const e = this.net.edgeBetween(foot, door);
      const cum = [0, e ? e.len : 0];
      const goal: Goal = { kind: 'enter', building: g.building };
      for (const id of ids) {
        const q = this.peds[id] as Pedestrian;
        q.goal = goal;
        q.path = path;
        q.cum = cum;
        q.pi = 0;
        q.progress = 0;
        // 8D.3a (audit C2): the other route installer; the door edge has no crossing, cleared for one rule
        if (this.citizenLifecycle) this.clearCrossToken(q);
        const N = this.net.nodes[foot] as PNode;
        q.local = { x: N.x, z: N.z, hx: q.hx, hz: q.hz, then: 'path', speed: 0.8 };
        q.state = 'walking';
      }
      return;
    }
    const hour = this.hour;
    const busy = this.outdoors() > this.target * 1.15 + 5;
    const before = p.path;
    if (p.purpose === 'lunch' && p.work >= 0) {
      this.startTrip(p, ids, 'work', { kind: 'enter', building: p.work });
      if (p.path !== before) return;
    }
    if (!busy && hour > 8 && hour < 22 && p.purpose !== 'event' && this.rng.chance(0.25)) {
      const ev = this.pickEvent(p);
      if (ev) {
        this.startTrip(p, ids, 'event', { kind: 'event', event: ev.id });
        if (p.path !== before) return;
      }
    }
    if (!busy && hour > 8 && hour < 20.5 && this.rng.chance(0.35)) {
      this.startLeisure(p, ids, this.rain > 0.2 || this.rng.chance(0.5) ? 'shop' : 'park');
      if (p.path !== before) return;
    }
    this.startTrip(p, ids, 'home', { kind: 'enter', building: p.home });
    if (p.path === before) p.until = this.time + 10;
  }

  // ------------------------------------------------------------------ crossings

  /**
   * May someone step off the curb now? 0 = yes, 1 = waiting for the walk signal,
   * 2 = the signal allows it but a vehicle is committed or cannot stop.
   */
  canStart(cr: Crossing): 0 | 1 | 2 {
    const tr = this.traffic;
    if (!tr) return 0;
    const sc = tr.signals[cr.junction];
    if (sc && !(sc.stage === 'green' && sc.phase === cr.walkAxis && sc.t < WALK_WINDOW && sc.preempt < 0)) return 1;
    if (this.sirenNode[cr.junction]) return 2;
    // a driver who has waited a long time for the stream of walkers to break gets to go first
    if (tr.starvedAt(cr.junction, cr.inLanes, cr.outLanes)) return 2;
    return this.lanesClear(cr) ? 0 : 2;
  }

  private lanesClear(cr: Crossing): boolean {
    const tr = this.traffic;
    if (!tr) return true;
    const net = tr.net;
    for (const l of cr.inLanes) {
      const e = net.edge(l);
      for (const id of tr.occ[l] as number[]) {
        const v = tr.vehicles[id];
        if (!v) continue;
        if (v.granted >= 0 || v.s > e.length - 3.9) return false;
        const d = e.stopS - v.s;
        if (d > 0 && (v.v * v.v) / (2 * 2.6) > d - 0.4) return false;
      }
    }
    const j = net.junctions[cr.junction];
    if (j) {
      for (const t of j.turns) {
        const te = net.edge(t);
        const inHit = cr.inLanes.includes(te.inLane);
        const outHit = cr.outLanes.includes(te.outLane);
        if (!inHit && !outHit) continue;
        if (outHit && (tr.reserved[t] as number) > 0) return false;
        for (const id of tr.occ[t] as number[]) {
          const v = tr.vehicles[id];
          if (!v) continue;
          if (outHit) return false;
          if (v.s - v.spec.length < 0.6) return false;
        }
      }
    }
    for (const l of cr.outLanes) {
      for (const id of tr.occ[l] as number[]) {
        const v = tr.vehicles[id];
        if (v && v.s - v.spec.length < 3.9) return false;
      }
    }
    return true;
  }

  // CrosswalkGate ------------------------------------------------------

  blocks(inLane: number, outLane: number, vehicleWait: number): boolean {
    const check = (ids: number[] | undefined) => {
      if (!ids) return false;
      for (const id of ids) {
        const c = this.net.crossings[id] as Crossing;
        if (c.onRoad > 0) return true;
        if (c.claim && vehicleWait < 6) return true;
      }
      return false;
    };
    return check(this.net.crossingByInLane.get(inLane)) || check(this.net.crossingByOutLane.get(outLane));
  }

  holdsPhase(node: number, axis: 0 | 1): boolean {
    for (const id of this.byJunction.get(node) ?? []) {
      const c = this.net.crossings[id] as Crossing;
      if (c.walkAxis === axis && c.onRoad > 0) return true;
    }
    return false;
  }

  demand(node: number, axis: 0 | 1): number {
    let n = 0;
    for (const id of this.byJunction.get(node) ?? []) {
      const c = this.net.crossings[id] as Crossing;
      if (c.walkAxis === axis) n += c.waiting;
    }
    return n;
  }

  // ------------------------------------------------------------------ pose & animation

  private faceMotion(p: Pedestrian, dx: number, dz: number): void {
    const mx = p.x - p.px;
    const mz = p.z - p.pz;
    const m = Math.hypot(mx, mz);
    if (m > 0.004) this.turnTowards(p, mx / m, mz / m, 1 / 30);
    else if (p.state === 'waiting') this.turnTowards(p, dx, dz, 1 / 30);
  }

  private turnTowards(p: Pedestrian, tx: number, tz: number, dt: number): void {
    const cur = Math.atan2(p.hz, p.hx);
    const want = Math.atan2(tz, tx);
    let d = want - cur;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const max = 6 * dt;
    const a = cur + Math.max(-max, Math.min(max, d));
    p.hx = Math.cos(a);
    p.hz = Math.sin(a);
  }

  private animate(p: Pedestrian, dt: number): void {
    const moved = Math.hypot(p.x - p.px, p.z - p.pz);
    p.phase += (moved * Math.PI * 2) / (1.45 * p.scale);
    if (p.phase > 1e4) p.phase -= Math.PI * 2 * 1000;
    const wantAmp = Math.min(1, moved / dt / 1.3);
    p.amp += (wantAmp - p.amp) * Math.min(1, 7 * dt);
    const wantSit = p.state === 'resting' && !p.local ? 1 : 0;
    p.sit += (wantSit - p.sit) * Math.min(1, 3 * dt);
    const wantTalk = p.state === 'socializing' && !p.local ? 1 : 0;
    p.talk += (wantTalk - p.talk) * Math.min(1, 2 * dt);
    // still standing people face their goal direction
    if (!p.local && (p.state === 'resting' || p.state === 'socializing' || p.state === 'shopping')) {
      if (p.seat >= 0) {
        const s = this.net.seats[p.seat] as Seat;
        this.turnTowards(p, s.hx, s.hz, dt);
      } else if (p.spot >= 0) {
        const s = this.net.spots[p.spot] as Spot;
        const dx = s.x - p.x;
        const dz = s.z - p.z;
        const d = Math.hypot(dx, dz) || 1;
        this.turnTowards(p, dx / d, dz / d, dt);
      }
    }
  }


  // ------------------------------------------------------------------ city life: staff

  /** Drivers, couriers and event crews, kept off stage until a job calls them out. */
  private createStaff(): void {
    if (this.city.buildings.length === 0) return;
    const rng = this.rng.fork('staff');
    const tr = this.traffic;
    const counts: [Exclude<Agent, 'resident'>, number][] = [
      ['driver', tr ? Math.min(320, Math.round(tr.civilian * 0.45)) : 0],
      ['courier', tr ? Math.min(40, 4 + Math.round(tr.civilian * 0.05)) : 0],
      ['crew', 30],
    ];
    for (const [agent, n] of counts) {
      for (let k = 0; k < n; k++) {
        const p = this.makeDressed(this.peds.length, 'worker', -1, this.offBuilding, rng);
        p.agent = agent;
        // couriers in brown, crews in hi-vis orange
        if (agent === 'courier') p.top = 10;
        if (agent === 'crew' && k < 12) p.top = 6;
        p.until = Infinity;
        this.peds.push(p);
        this.freeStaff[agent].push(p.id);
      }
      this.freeStaff[agent].reverse();
    }
  }

  private takeStaff(agent: Exclude<Agent, 'resident'>): Pedestrian | null {
    const id = this.freeStaff[agent].pop();
    if (id === undefined) return null;
    const p = this.peds[id] as Pedestrian;
    this.onDuty.add(id);
    return p;
  }

  /** Staff member off stage again (job done), or a resident vanishing as a last resort. */
  private offstage(p: Pedestrian): void {
    if (p.agent === 'resident') {
      this.goHomeQuietly(p);
      return;
    }
    this.releasePlace(p);
    p.building = this.offBuilding;
    p.state = 'inside';
    p.local = null;
    p.goal = null;
    p.path = [];
    p.ride = -1;
    this.syncOutdoorIndex(p);
    p.job = -1;
    p.carry = false;
    p.onRoad = false;
    p.crossing = -1;
    p.fromNode = -1;
    p.until = Infinity;
    p.v = 0;
    if (this.onDuty.delete(p.id)) this.freeStaff[p.agent as Exclude<Agent, 'resident'>].push(p.id);
  }

  /** Put someone outdoors at a point, standing still. */
  private appearAt(p: Pedestrian, x: number, z: number, y: number, hx: number, hz: number): void {
    // 8D.3a (audit C1): nobody materializes on a crossing's roadway, where they would stand uncounted
    if (this.citizenLifecycle) {
      const c = this.crossingRoadwayAt(x, z, 0);
      if (c >= 0) throw new Error(`PedestrianSystem.appearAt: ped ${p.id} would appear at (${x.toFixed(2)}, ${z.toFixed(2)}) on crossing ${c}'s roadway`);
    }
    p.building = -1;
    this.syncOutdoorIndex(p);
    p.x = p.px = x;
    p.z = p.pz = z;
    p.y = p.py = y;
    p.hx = p.phx = hx;
    p.hz = p.phz = hz;
    p.amp = 0;
    p.sit = 0;
    p.talk = 0;
    p.v = 0;
    p.state = 'walking';
    p.local = null;
    p.onRoad = false;
    p.crossing = -1;
    this.counters.exits++;
  }

  /** Chain straight moves in front of whatever local move is already set. */
  private prepend(p: Pedestrian, pts: { x: number; z: number; y?: number }[], speed = 1.1): void {
    let next: LocalMove | null = p.local;
    for (let k = pts.length - 1; k >= 0; k--) {
      const q = pts[k] as { x: number; z: number; y?: number };
      const prev = k > 0 ? (pts[k - 1] as { x: number; z: number }) : { x: p.x, z: p.z };
      const dx = q.x - prev.x;
      const dz = q.z - prev.z;
      const l = Math.hypot(dx, dz) || 1;
      const m: LocalMove = { x: q.x, z: q.z, hx: dx / l, hz: dz / l, then: next ? 'next' : 'offstage', speed, y: q.y };
      if (next) m.next = next;
      next = m;
    }
    p.local = next;
  }

  /** Curb access for a parking or bus slot (cached). */
  private slotAccess(slot: number): CurbAccess | null {
    const hit = this.slotAcc.get(slot);
    if (hit !== undefined) return hit;
    const tr = this.traffic;
    let acc: CurbAccess | null = null;
    if (tr) {
      const sl = tr.net.slots[slot] as Slot | undefined;
      if (sl) {
        const roads = this.city.roads;
        const o = { x: 0, z: 0, hx: 0, hz: 0 };
        tr.net.pointAt(sl.lane, sl.s, o, roads.roadWidth / 2 - roads.laneWidth / 2 + 0.6);
        acc = this.net.curbAccess(o.x, o.z);
      }
    }
    this.slotAcc.set(slot, acc);
    return acc;
  }

  /** Where to step in or out beside a vehicle parked at the curb (curb side, `along` metres from the centre). */
  private vehicleDoor(v: Vehicle, acc: CurbAccess, along: number): { x: number; z: number } {
    const k = v.spec.width / 2 + 0.3;
    // the curb is towards the block, i.e. along acc.in from the vehicle
    return { x: v.x + v.hx * along + acc.inx * k, z: v.z + v.hz * along + acc.inz * k };
  }

  /** Steps from a point at the vehicle to the network node: up onto the curb, along the inner line. */
  private curbToNode(acc: CurbAccess): { x: number; z: number; y?: number }[] {
    const curb = this.city.curbHeight;
    return [
      { x: acc.ex, z: acc.ez, y: curb },
      { x: acc.ix, z: acc.iz },
      { x: acc.nx, z: acc.nz },
    ];
  }

  private nearestDoor(block: number, x: number, z: number): number {
    let best = -1;
    let bd = Infinity;
    for (const id of this.doorsByBlock.get(block) ?? []) {
      const b = this.city.buildings[id] as Building;
      const d = Math.hypot(b.door.x - x, b.door.z - z);
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    return best;
  }

  /** Walk someone standing next to a vehicle at `acc` into a building. */
  private walkFromCurb(p: Pedestrian, acc: CurbAccess, building: number): boolean {
    const target = building >= 0 && (this.net.doorNode[building] ?? -1) >= 0 ? building : this.nearestDoor(acc.block, acc.ix, acc.iz);
    if (target < 0) return false;
    p.fromNode = acc.node;
    const before = p.path;
    this.startTrip(p, [p.id], p.agent === 'resident' ? p.purpose : 'job', { kind: 'enter', building: target });
    if (p.path === before || !p.local) return false;
    this.prepend(p, this.curbToNode(acc));
    return true;
  }

  // CityLifeGate: drivers ----------------------------------------------

  callDriver(v: Vehicle): boolean {
    const slot = v.slots[0];
    if (slot === undefined) return false;
    const acc = this.slotAccess(slot);
    if (!acc) return false;
    const b = this.nearestDoor(acc.block, acc.ix, acc.iz);
    if (b < 0) return false;
    const p = this.takeStaff('driver');
    if (!p) return false;
    p.building = b;
    this.syncOutdoorIndex(p);
    p.job = v.id;
    p.until = 0;
    const before = p.path;
    this.startTrip(p, [p.id], 'job', { kind: 'vehicle', vehicle: v.id, slot });
    if (p.path === before || p.building >= 0) {
      p.building = this.offBuilding;
      this.offstage(p);
      return false;
    }
    this.drivers.set(v.id, p.id);
    return true;
  }

  cancelDriver(v: Vehicle): void {
    const id = this.drivers.get(v.id);
    this.drivers.delete(v.id);
    if (id === undefined) return;
    const p = this.peds[id] as Pedestrian;
    // still walking: they will find the car gone and go back in at the nearest door
    if (p.job === v.id) p.job = -1;
  }

  driverOut(v: Vehicle, building: number): void {
    const slot = v.slots[0];
    if (slot === undefined) return;
    const acc = this.slotAccess(slot);
    if (!acc) return;
    const p = this.takeStaff('driver');
    if (!p) return;
    const d = this.vehicleDoor(v, acc, 0.3);
    this.appearAt(p, d.x, d.z, ROAD_Y, acc.inx, acc.inz);
    if (!this.walkFromCurb(p, acc, building)) this.offstage(p);
  }

  private arriveAtVehicle(p: Pedestrian, vid: number, slot: number): void {
    const v = this.traffic?.vehicles[vid];
    const acc = this.slotAccess(slot);
    // the car has gone (or the job was cancelled): back inside at the nearest door
    if (!v || !acc || p.job !== vid || !v.slots.includes(slot)) {
      if (!acc || !this.walkFromCurb(p, acc, -1)) this.offstage(p);
      return;
    }
    const d = this.vehicleDoor(v, acc, p.agent === 'courier' ? -v.spec.length / 2 + 0.6 : 0.3);
    const curb = this.city.curbHeight;
    p.local = { x: d.x, z: d.z, hx: -acc.inx, hz: -acc.inz, then: 'board', speed: 1.0, y: ROAD_Y };
    this.prepend(p, [{ x: acc.nx, z: acc.nz }, { x: acc.ix, z: acc.iz }, { x: acc.ex, z: acc.ez, y: curb }]);
  }

  // CityLifeGate: deliveries -------------------------------------------

  startDelivery(v: Vehicle, building: number): boolean {
    const slot = v.slots[0];
    if (slot === undefined || building < 0) return false;
    const acc = this.slotAccess(slot);
    if (!acc) return false;
    const p = this.takeStaff('courier');
    if (!p) return false;
    const d = this.vehicleDoor(v, acc, -v.spec.length / 2 + 0.6);
    this.appearAt(p, d.x, d.z, ROAD_Y, acc.inx, acc.inz);
    p.job = v.id;
    p.carry = true;
    v.driverSince = this.traffic ? this.traffic.time : 0;
    if (!this.walkFromCurb(p, acc, building)) {
      this.offstage(p);
      return false;
    }
    return true;
  }

  /** Staff reaching the door they were heading for. */
  private staffEntered(p: Pedestrian): void {
    const g = p.goal;
    if (p.agent === 'courier' && p.job >= 0 && g?.kind === 'enter') {
      // inside with the parcel for a moment, then back to the truck
      p.building = g.building;
      this.syncOutdoorIndex(p);
      p.state = 'working';
      p.carry = false;
      p.local = null;
      p.goal = null;
      p.until = this.time + this.rng.range(8, 18);
      this.counters.entries++;
      return;
    }
    this.counters.entries++;
    this.offstage(p);
  }

  /** Couriers inside shops go back to their trucks; crews follow their events. */
  private manageStaff(): void {
    for (const id of this.onDuty) {
      const p = this.peds[id] as Pedestrian;
      if (p.agent !== 'courier' || p.building < 0 || this.time < p.until) continue;
      const v = this.traffic?.vehicles[p.job];
      const slot = v?.slots[0];
      if (!v || v.state !== 'dwelling' || slot === undefined) {
        this.offstage(p);
        continue;
      }
      const before = p.path;
      this.startTrip(p, [p.id], 'job', { kind: 'vehicle', vehicle: v.id, slot });
      if (p.path === before || p.building >= 0) this.offstage(p);
    }
  }

  // CityLifeGate: buses ------------------------------------------------

  private buildStops(): void {
    const tr = this.traffic;
    if (!tr) return;
    const net = tr.net;
    for (const line of net.busLines) {
      const cum: number[] = [];
      let acc = 0;
      for (const e of line.edges) {
        cum.push(acc);
        acc += net.edge(e).length;
      }
      this.lineLength[line.id] = acc;
      const list: StopInfo[] = [];
      for (const slot of line.stops) {
        const sl = net.slots[slot] as Slot;
        const idx = line.edges.indexOf(sl.lane);
        const a = this.slotAccess(slot);
        if (idx < 0 || !a) continue;
        // places beside the shelter (it fills the sidewalk next to the stop)
        const places: StopInfo['places'] = [];
        const ax = a.inz;
        const az = -a.inx;
        const baseX = a.ex;
        const baseZ = a.ez;
        for (const along of [2.5, -2.5, 3.3, -3.3, 4.1, -4.1]) {
          for (const c of [1.0, 1.9]) {
            const x = baseX + ax * along + a.inx * c;
            const z = baseZ + az * along + a.inz * c;
            if (this.net.standable(x, z, 0.24)) places.push({ x, z, hx: -a.inx, hz: -a.inz });
          }
        }
        const st: StopInfo = { slot, line: line.id, along: (cum[idx] as number) + sl.s, acc: a, places, used: places.map(() => -1), queue: [] };
        list.push(st);
        this.stops.set(slot, st);
      }
      this.lineStops[line.id] = list;
    }
  }

  /** A bus trip for a walk from p's building to the goal, when it is clearly quicker. */
  private planBus(p: Pedestrian, goal: Goal): Goal | null {
    if (this.stops.size === 0 || p.building < 0) return null;
    const from = this.city.buildings[p.building] as Building;
    let tx: number;
    let tz: number;
    if (goal.kind === 'enter' || goal.kind === 'browse') {
      const b = this.city.buildings[goal.building] as Building;
      tx = b.door.x;
      tz = b.door.z;
    } else if (goal.kind === 'event') {
      const ev = this.eventById(goal.event);
      if (!ev) return null;
      tx = ev.x;
      tz = ev.z;
    } else return null;
    const fx = from.door.x;
    const fz = from.door.z;
    const dist = Math.hypot(tx - fx, tz - fz);
    const wet = this.rain > 0.2;
    if (dist < (wet ? 170 : 250)) return null;
    const v = Math.max(0.8, p.baseV0);
    const walkPenalty = 1 + 1.2 * this.rain;
    const walkOnly = ((dist * 1.3) / v) * walkPenalty;
    let best = walkOnly * 0.8;
    let pick: Goal | null = null;
    this.lineStops.forEach((list, line) => {
      const L = this.lineLength[line] ?? 1;
      for (const b of list) {
        const db = Math.hypot(b.acc.ix - fx, b.acc.iz - fz);
        if (db > 230) continue;
        for (const a of list) {
          if (a === b) continue;
          const da = Math.hypot(a.acc.ix - tx, a.acc.iz - tz);
          if (da > 230) continue;
          const ride = (((a.along - b.along) % L) + L) % L;
          const t = (((db + da) * 1.3) / v) * walkPenalty + 50 + ride / 7;
          if (t < best) {
            best = t;
            pick = { kind: 'bus', stop: b.slot, line, alight: a.slot, final: goal };
          }
        }
      }
    });
    return pick;
  }

  private targetNode(goal: Goal): number {
    switch (goal.kind) {
      case 'enter':
        return this.net.doorNode[goal.building] as number;
      case 'browse':
        return this.net.doorFoot[goal.building] as number;
      case 'seat':
        return (this.net.seats[goal.seat] as Seat).node;
      case 'spot':
        return (this.net.spots[goal.spot] as Spot).node;
      case 'bus':
        return this.stops.get(goal.stop)?.acc.node ?? -1;
      case 'vehicle':
        return this.slotAccess(goal.slot)?.node ?? -1;
      case 'event':
        return this.eventNode(goal.event);
    }
  }

  private arriveAtStop(p: Pedestrian, slot: number): void {
    const st = this.stops.get(slot);
    if (!st) {
      this.giveUpWaiting(p);
      return;
    }
    let k = st.used.indexOf(-1);
    if (k >= 0) st.used[k] = p.id;
    const place = k >= 0 ? (st.places[k] as StopInfo['places'][number]) : { x: st.acc.ix + (this.rng.next() - 0.5) * 2, z: st.acc.iz + (this.rng.next() - 0.5) * 2, hx: -st.acc.inx, hz: -st.acc.inz };
    p.place = k;
    p.local = { x: place.x, z: place.z, hx: place.hx, hz: place.hz, then: 'wait', speed: 0.9 };
    this.prepend(p, [{ x: st.acc.nx, z: st.acc.nz }, { x: st.acc.ix, z: st.acc.iz }]);
  }

  private startWaiting(p: Pedestrian): void {
    const g = p.goal;
    if (g?.kind !== 'bus') {
      p.state = 'walking';
      return;
    }
    const st = this.stops.get(g.stop);
    p.state = 'atStop';
    p.until = this.time + STOP_PATIENCE;
    if (st && !st.queue.includes(p.id)) st.queue.push(p.id);
  }

  private leaveStop(p: Pedestrian, st: StopInfo): void {
    const k = st.queue.indexOf(p.id);
    if (k >= 0) st.queue.splice(k, 1);
    if (p.place >= 0 && st.used[p.place] === p.id) st.used[p.place] = -1;
    p.place = -1;
  }

  /** Tired of waiting: walk the rest of the way. */
  private giveUpWaiting(p: Pedestrian): void {
    const g = p.goal;
    if (g?.kind !== 'bus') {
      this.finishActivity(p);
      return;
    }
    const st = this.stops.get(g.stop);
    if (st) this.leaveStop(p, st);
    p.fromNode = st ? st.acc.node : -1;
    const before = p.path;
    if (st) this.startTrip(p, [p.id], p.purpose, g.final);
    if (p.path === before || !p.local) {
      this.goHomeQuietly(p, 'bus_fallback');
      return;
    }
    if (st) this.prepend(p, [{ x: st.acc.ix, z: st.acc.iz }, { x: st.acc.nx, z: st.acc.nz }]);
  }

  /** The door of a bus standing at a stop. */
  private busDoor(bus: Vehicle, st: StopInfo): { x: number; z: number } {
    return this.vehicleDoor(bus, st.acc, bus.spec.length / 2 - 1.8);
  }

  busArrived(bus: Vehicle, stop: number): number {
    const st = this.stops.get(stop);
    if (!st) return 9;
    const door = this.busDoor(bus, st);
    // off first
    const on = this.riders.get(bus.id) ?? [];
    const stay: number[] = [];
    let off = 0;
    for (const id of on) {
      const q = this.peds[id] as Pedestrian;
      const g = q.goal;
      if (g?.kind === 'bus' && (g.alight === stop || this.time > q.until)) {
        this.alight(q, st, door);
        off++;
      } else stay.push(id);
    }
    this.riders.set(bus.id, stay);
    // then on, in the order people arrived
    let boarding = 0;
    for (const id of st.queue.slice()) {
      if (stay.length + boarding >= BUS_CAPACITY) break;
      const q = this.peds[id] as Pedestrian;
      const g = q.goal;
      if (g?.kind !== 'bus' || g.line !== bus.line || q.local) continue;
      this.leaveStop(q, st);
      q.job = bus.id;
      q.state = 'walking';
      q.local = { x: door.x, z: door.z, hx: -st.acc.inx, hz: -st.acc.inz, then: 'board', speed: 1.15, y: ROAD_Y };
      this.prepend(q, [{ x: st.acc.ex + (door.x - st.acc.ex) * 0.2, z: st.acc.ez + (door.z - st.acc.ez) * 0.2 }], 1.15);
      boarding++;
    }
    this.boarding.set(bus.id, boarding);
    bus.passengers = stay.length;
    return Math.max(7, Math.min(30, 4 + 1.1 * boarding + 0.8 * off));
  }

  busReady(bus: Vehicle): boolean {
    return (this.boarding.get(bus.id) ?? 0) <= 0;
  }

  private alight(q: Pedestrian, st: StopInfo, door: { x: number; z: number }): void {
    const g = q.goal;
    q.ride = -1;
    this.syncOutdoorIndex(q);
    q.job = -1;
    this.counters.alightings++;
    if (this.citizenLifecycle && q.agent === 'resident') this.citizenLifecycle.onCitizenAlightedBus(q.id);
    this.appearAt(q, door.x, door.z, ROAD_Y, st.acc.inx, st.acc.inz);
    q.fromNode = st.acc.node;
    const before = q.path;
    if (g?.kind === 'bus') this.startTrip(q, [q.id], q.purpose, g.final);
    if (q.path === before || !q.local) {
      this.goHomeQuietly(q, 'route_failed');
      return;
    }
    this.prepend(q, this.curbToNode(st.acc));
  }

  /** Reaching a vehicle door: bus passengers get on, drivers and couriers get in. */
  private boardVehicle(p: Pedestrian): void {
    const v = this.traffic?.vehicles[p.job];
    if (p.agent === 'resident') {
      const n = this.boarding.get(p.job);
      if (n !== undefined) this.boarding.set(p.job, n - 1);
      const g = p.goal;
      if (v && v.kind === 'bus' && v.state === 'dwelling' && g?.kind === 'bus' && v.slots.includes(g.stop)) {
        p.ride = v.id;
        this.syncOutdoorIndex(p);
        p.state = 'riding';
        p.until = this.time + 900;
        const list = this.riders.get(v.id) ?? [];
        list.push(p.id);
        this.riders.set(v.id, list);
        v.passengers = list.length;
        this.counters.boardings++;
        if (this.citizenLifecycle) this.citizenLifecycle.onCitizenBoardedBus(p.id, v.id);
        return;
      }
      // missed it: back to the stop
      p.job = -1;
      if (g?.kind === 'bus') this.arriveAtStop(p, g.stop);
      else this.goHomeQuietly(p, 'bus_fallback');
      return;
    }
    if (v && p.agent === 'driver' && v.driver === 'coming' && this.drivers.get(v.id) === p.id) {
      v.driver = 'aboard';
      this.drivers.delete(v.id);
    }
    if (v && p.agent === 'courier' && p.job === v.id) this.traffic?.deliveryDone(v);
    this.offstage(p);
  }

  // ------------------------------------------------------------------ city life: events

  private eventById(id: number): CityEvent | null {
    if (id < 0 || !this.events) return null;
    for (const e of this.events.events) if (e.id === id) return e;
    return null;
  }

  /** An open event within reach of p, weighted by distance. */
  private pickEvent(p: Pedestrian): CityEvent | null {
    const list = this.events?.open();
    if (!list || list.length === 0) return null;
    const { x, z } = this.whereIs(p);
    let best: CityEvent | null = null;
    let bw = 0;
    for (const e of list) {
      const used = this.eventUsed.get(e.id);
      const free = used ? used.filter((u) => u < 0).length : e.places.length;
      if (free < 2) continue;
      const d = Math.hypot(e.x - x, e.z - z);
      if (d > 520) continue;
      const w = (e.kind === 'festival' ? 2 : 1) / (1 + d / 150) * this.rng.next();
      if (w > bw) {
        bw = w;
        best = e;
      }
    }
    return best;
  }

  private eventNode(id: number): number {
    const hit = this.eventNodes.get(id);
    if (hit !== undefined) return hit;
    const ev = this.eventById(id);
    let n = -1;
    if (ev) {
      // the park path node nearest to where the crowd stands
      const ref = ev.places[Math.floor(ev.places.length / 2)] ?? { x: ev.x, z: ev.z };
      n = this.net.nearestInBlock(ev.block, ref.x, ref.z, ['path']);
      if (n < 0) n = this.net.nearestInBlock(ev.block, ref.x, ref.z);
    }
    this.eventNodes.set(id, n);
    return n;
  }

  private arriveAtEvent(p: Pedestrian, id: number): void {
    const ev = this.eventById(id);
    if (!ev || (ev.phase !== 'active' && ev.phase !== 'setup') || ev.places.length === 0) {
      p.local = { x: p.x, z: p.z, hx: p.hx, hz: p.hz, then: 'stand', speed: 1 };
      p.until = this.time + 5;
      return;
    }
    let used = this.eventUsed.get(id);
    if (!used || used.length !== ev.places.length) {
      // first visitor, or the site was laid out again after a rewind: keep the claims that still fit
      const fresh = new Int32Array(ev.places.length).fill(-1);
      if (used) fresh.set(used.subarray(0, Math.min(used.length, fresh.length)));
      this.eventUsed.set(id, (used = fresh));
    }
    // a free place near a random spot of the crowd (group members end up close together)
    const n = ev.places.length;
    const start = p.group >= 0 ? (p.group * 7919 + p.slot) % n : Math.floor(this.rng.next() * n);
    let k = -1;
    for (let i = 0; i < n; i++) {
      const j = (start + i) % n;
      if ((used[j] as number) < 0) {
        k = j;
        break;
      }
    }
    if (k < 0) {
      p.local = { x: p.x, z: p.z, hx: p.hx, hz: p.hz, then: 'stand', speed: 1 };
      p.until = this.time + 8;
      return;
    }
    used[k] = p.id;
    p.event = id;
    p.place = k;
    ev.attendees++;
    ev.visits++;
    const pl = ev.places[k] as CityEvent['places'][number];
    const stay = ev.kind === 'market' ? this.rng.range(60, 170) : this.rng.range(150, 420);
    p.until = Math.min(this.time + stay, this.time + 1e6);
    p.local = { x: pl.x, z: pl.z, hx: pl.hx, hz: pl.hz, then: 'attend', speed: 0.8 };
  }

  /** How full each kind of event gets (share of its places). */
  private static readonly EVENT_FILL: Partial<Record<CityEvent['kind'], number>> = { market: 0.7, concert: 0.85, festival: 0.8 };

  /**
   * Events fill up on their own schedule, beside everyday leisure: while one is
   * open, residents at home nearby are invited until the crowd (people there and
   * on their way) reaches its expected size. Rain thins the crowd.
   */
  private inviteToEvents(): void {
    if (this.citizenLifecycle) return;
    // invitations start while the set goes up, so the crowd is there when it opens
    const open = (this.events?.events ?? []).filter((e) => e.public && e.places.length > 0 && (e.phase === 'active' || (e.phase === 'setup' && e.progress > 0.15)));
    if (open.length === 0) return;
    const coming = new Map<number, number>();
    for (let i = 0; i < this.residents; i++) {
      const p = this.peds[i] as Pedestrian;
      const g = p.goal;
      const id = g?.kind === 'event' ? g.event : g?.kind === 'bus' && g.final.kind === 'event' ? g.final.event : -1;
      if (id >= 0 && p.event !== id) coming.set(id, (coming.get(id) ?? 0) + 1);
    }
    const hour = this.hour;
    for (const e of open) {
      const want = Math.round(e.places.length * (PedestrianSystem.EVENT_FILL[e.kind] ?? 0.5) * rainDemand(this.rain));
      let short = want - e.attendees - (coming.get(e.id) ?? 0);
      if (short <= 0 || hour < 7 || hour > 22.5) continue;
      let budget = Math.min(short, 8);
      // nearest households first: walking across town takes hours of game time
      let order = this.inviteOrder.get(e.id);
      if (!order) {
        const near: [number, number][] = [];
        for (let i = 0; i < this.residents; i++) {
          const b = this.city.buildings[(this.peds[i] as Pedestrian).home] as Building;
          const d = Math.hypot(b.door.x - e.x, b.door.z - e.z);
          if (d < 420) near.push([d + ((i * 37) % 50), i]);
        }
        near.sort((a, b) => a[0] - b[0]);
        order = Int32Array.from(near.map((x) => x[1]));
        this.inviteOrder.set(e.id, order);
      }
      for (let k = 0; k < order.length && budget > 0; k++) {
        const p = this.peds[order[k] as number] as Pedestrian;
        if (p.building !== p.home || p.role === 'child' || p.group >= 0 || p.until > this.time + 120 || p.event >= 0) continue;
        const ids = [p.id];
        for (const id of this.households[p.household] ?? []) {
          if (id === p.id || ids.length >= 3) continue;
          const q = this.peds[id] as Pedestrian;
          if (q.building === p.home && q.group < 0 && this.rng.chance(0.6)) ids.push(id);
        }
        if (this.startTrip(p, ids, 'event', { kind: 'event', event: e.id }) > 0) {
          budget -= ids.length;
          short -= ids.length;
        }
      }
    }
  }

  /** Crews: roadworks gangs, stallholders and performers, there while their event is up. */
  private manageEvents(): void {
    const evs = this.events;
    if (!evs) return;
    this.inviteToEvents();
    for (const e of evs.events) {
      const on = e.phase === 'setup' || e.phase === 'active' || e.phase === 'teardown';
      const crew = this.crewOf.get(e.id) ?? [];
      if (!on) {
        if (crew.length) {
          for (const id of crew) this.offstage(this.peds[id] as Pedestrian);
          this.crewOf.delete(e.id);
        }
        continue;
      }
      if (crew.length > 0 || e.kind === 'incident') continue;
      const spots = this.crewSpots(e);
      for (const c of spots) {
        const p = this.takeStaff('crew');
        if (!p) break;
        this.appearAt(p, c.x, c.z, c.y, c.hx, c.hz);
        p.job = e.id;
        p.state = c.perform ? 'socializing' : 'working';
        p.until = Infinity;
        crew.push(p.id);
      }
      this.crewOf.set(e.id, crew);
    }
  }

  private crewSpots(e: CityEvent): { x: number; z: number; y: number; hx: number; hz: number; perform: boolean }[] {
    const out: { x: number; z: number; y: number; hx: number; hz: number; perform: boolean }[] = [];
    const curb = this.city.curbHeight;
    if (e.kind === 'roadworks') {
      for (const pl of e.places) out.push({ x: pl.x, z: pl.z, y: ROAD_Y, hx: pl.hx, hz: pl.hz, perform: false });
      return out;
    }
    for (const pr of e.props) {
      const hx = Math.sin(pr.rot);
      const hz = Math.cos(pr.rot);
      if (pr.kind === 'stall') out.push({ x: pr.x - hx * 0.85, z: pr.z - hz * 0.85, y: curb + 0.015, hx, hz, perform: false });
      else if (pr.kind === 'stage') {
        const sx = hz;
        const sz = -hx;
        for (const w of [-1.8, 0, 1.8]) out.push({ x: pr.x + sx * w + hx * 0.4, z: pr.z + sz * w + hz * 0.4, y: STAGE_Y + curb + 0.01, hx, hz, perform: true });
      }
    }
    return out.slice(0, 16);
  }

  // ------------------------------------------------------------------ stats

  private computeStats(): PedestrianStats {
    const byState = Object.fromEntries(PED_STATES.map((s) => [s, 0])) as Record<PedState, number>;
    let outdoors = 0;
    let inParks = 0;
    let atShops = 0;
    let inGroups = 0;
    let drivers = 0;
    let couriers = 0;
    let crew = 0;
    for (const p of this.peds) {
      if (p.agent !== 'resident') {
        if (!this.onDuty.has(p.id)) continue;
        if (p.building < 0) {
          if (p.agent === 'driver') drivers++;
          else if (p.agent === 'courier') couriers++;
          else crew++;
        }
      }
      byState[p.state]++;
      if (p.group >= 0) inGroups++;
      if (p.building < 0 && p.ride < 0) {
        outdoors++;
        if (p.seat >= 0 || (p.spot >= 0 && (this.net.spots[p.spot] as Spot).kind === 'park')) inParks++;
        if (p.state === 'shopping') atShops++;
      } else if (p.state === 'shopping') atShops++;
    }
    const c = this.counters;
    return {
      population: this.residents,
      outdoors,
      target: this.target,
      byState,
      groups: this.groups.filter((g) => g !== null).length,
      inGroups,
      tripsCompleted: c.trips,
      entries: c.entries,
      exits: c.exits,
      crossingsStarted: c.crossings,
      avgCrossingWait: c.crossings ? c.waitSum / c.crossings : 0,
      inParks,
      atShops,
      rescues: c.rescues,
      atStops: byState.atStop,
      riding: byState.riding,
      boardings: c.boardings,
      alightings: c.alightings,
      drivers,
      couriers,
      crew,
      attending: byState.attending,
    };
  }
}
