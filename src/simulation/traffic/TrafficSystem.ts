/**
 * Vehicle traffic: demand, trips, routing, car following, signals, intersection
 * reservations, parking, buses and emergency vehicles. Pure simulation code,
 * advanced in fixed steps; no Three.js.
 *
 * Interaction between vehicles never needs an all-pairs search:
 *   - along a road, each edge keeps its occupants ordered front to back, so the
 *     leader is the neighbour in that list (or the first vehicle further along the route);
 *   - inside a junction, vehicles hold reservations on turn paths; a path can only be
 *     reserved while no conflicting path is reserved and the exit lane has room.
 */
import { Rng } from '../../core/Random';
import type { Building, City } from '../../world/City';
import { Router } from './Routing';
import { SignalColor, SignalController } from './Signals';
import type { Edge, Slot } from './TrafficNetwork';
import { PARK_OFFSET, TrafficNetwork } from './TrafficNetwork';
import type { Mission, Vehicle, VehicleKind } from './Vehicle';
import { SIREN_BOOST, VEHICLE_KINDS, idmAccel, isEmergency, makeVehicle } from './Vehicle';
import { VehicleDynamics } from './VehicleDynamics';

type Key = [number, number];
function sampleCurve(tab: readonly Key[], x: number): number {
  const first = tab[0] as Key;
  if (x <= first[0]) return first[1];
  for (let i = 1; i < tab.length; i++) {
    const b = tab[i] as Key;
    if (x <= b[0]) {
      const a = tab[i - 1] as Key;
      return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
    }
  }
  return (tab[tab.length - 1] as Key)[1];
}

const WEEKDAY: readonly Key[] = [
  [0, 0.12],
  [5, 0.1],
  [6.5, 0.45],
  [8, 1.0],
  [9.5, 0.6],
  [12.5, 0.65],
  [15, 0.6],
  [17.3, 1.0],
  [19, 0.55],
  [22, 0.28],
  [24, 0.12],
];
const WEEKEND: readonly Key[] = [
  [0, 0.16],
  [7, 0.1],
  [10, 0.45],
  [13, 0.7],
  [17, 0.6],
  [20, 0.45],
  [23, 0.2],
  [24, 0.16],
];

/** Share of the civilian fleet that wants to be on the road at a given hour (0–1). */
export function trafficDemand(hour: number, weekend: boolean): number {
  const h = ((hour % 24) + 24) % 24;
  return sampleCurve(weekend ? WEEKEND : WEEKDAY, h);
}

export interface DrivingConditions {
  speed: number;
  headway: number;
  demand: number;
}

/** Driving conditions for a weather state: slower and with longer gaps on wet roads and in poor visibility. */
export function drivingConditions(wetness: number, rain: number, visibility: number): DrivingConditions {
  return {
    speed: 1 - 0.12 * wetness - 0.25 * (1 - visibility),
    headway: 1 + 0.45 * wetness + 0.5 * (1 - visibility),
    // some people who would walk take the car instead
    demand: 1 + 0.12 * rain,
  };
}

/** Pedestrian crossings as seen by traffic (implemented by the pedestrian system). */
export interface CrosswalkGate {
  /** A vehicle about to drive from `inLane` into `outLane` must wait for people on (or claiming) a zebra. */
  blocks(inLane: number, outLane: number, vehicleWait: number): boolean;
  /** People are on a crosswalk that walks with signal axis `axis` at this junction. */
  holdsPhase(node: number, axis: 0 | 1): boolean;
  /** People waiting to walk with axis `axis` at this junction. */
  demand(node: number, axis: 0 | 1): number;
}

/**
 * City-life hooks implemented by the pedestrian system: people board and leave
 * buses, walk to and from parked cars, and carry deliveries into shops.
 */
export interface CityLifeGate {
  /** A bus has pulled in at stop slot `stop`: people get off and on. Returns the dwell time (s). */
  busArrived(bus: Vehicle, stop: number): number;
  /** Everyone heading for the bus door has boarded. */
  busReady(bus: Vehicle): boolean;
  /** A parked car is about to leave: send its driver. False if nobody is available. */
  callDriver(v: Vehicle): boolean;
  /** The car gave up waiting for its driver. */
  cancelDriver(v: Vehicle): void;
  /** A car has parked: the driver gets out and walks to `building` (−1: the nearest door). */
  driverOut(v: Vehicle, building: number): void;
  /** A delivery truck has parked at a shop. True if a courier carries the goods in (the truck then waits for `deliveryDone`). */
  startDelivery(v: Vehicle, building: number): boolean;
}

/** A stretch of curb closed for roadworks. */
export interface Works {
  id: number;
  lane: number;
  slots: number[];
  /** Centre along the lane. */
  s: number;
}

export interface TrafficStats {
  driving: number;
  parked: number;
  dwelling: number;
  waiting: number;
  avgSpeed: number;
  byKind: Record<VehicleKind, number>;
  target: number;
  tripsCompleted: number;
  avgTripSeconds: number;
  rescues: number;
  emergencyActive: number;
  /** Cars waiting for their driver to walk up. */
  awaitingDriver: number;
  deliveriesActive: number;
  deliveriesDone: number;
  busPassengers: number;
  signals: number;
  reservations: number;
}

export interface TrafficOptions {
  /** Multiplier on the time-of-day demand (0 = no civilian traffic). */
  density?: number;
  /** Civilian fleet size; default scales with the number of blocks. */
  population?: number;
  /** Random incidents that dispatch emergency vehicles. */
  incidents?: boolean;
  /** Derived steering, wheel spin and body dynamics (read-only for traffic); default on. */
  dynamics?: boolean;
}

const CAR_COLORS: readonly (readonly [number, number, number])[] = [
  [0.82, 0.18, 0.16],
  [0.16, 0.36, 0.7],
  [0.92, 0.92, 0.9],
  [0.16, 0.17, 0.19],
  [0.56, 0.58, 0.6],
  [0.2, 0.52, 0.36],
  [0.95, 0.6, 0.18],
  [0.42, 0.28, 0.55],
  [0.72, 0.74, 0.76],
  [0.3, 0.6, 0.78],
  [0.64, 0.12, 0.2],
  [0.86, 0.82, 0.68],
];
const TRUCK_COLORS: readonly (readonly [number, number, number])[] = [
  [0.95, 0.95, 0.93],
  [0.26, 0.42, 0.66],
  [0.88, 0.5, 0.16],
  [0.3, 0.45, 0.3],
];
const BUS_COLORS: readonly (readonly [number, number, number])[] = [
  [0.86, 0.26, 0.2],
  [0.18, 0.5, 0.78],
];

/** Reserved exit-lane room per vehicle beyond its length. */
const EXIT_MARGIN = 2.5;
const LOOKAHEAD = 90;
const STUCK_LIMIT = 150;
/** A vehicle waiting this long (s) at the stop line on a green is let through by people at the curb. */
export const STARVE_WAIT = 40;

type Cls = 'home' | 'work' | 'shop' | 'industry' | 'park' | 'any';

export class TrafficSystem {
  readonly net: TrafficNetwork;
  readonly router: Router;
  readonly vehicles: Vehicle[] = [];
  /** Signal controller per node (null where unsignalised). */
  readonly signals: (SignalController | null)[];
  readonly signalList: SignalController[] = [];
  /** Occupants of each edge, front-most first. */
  readonly occ: number[][];
  /** Turn paths currently reserved (count of holders per edge id). */
  readonly reserved: Int16Array;
  /** Room promised on each lane to vehicles granted a turn into it. */
  private readonly incoming: Float64Array;
  /** Rear of vehicles whose front has already left an edge (min position on that edge). */
  private readonly tail: Float64Array;
  private readonly tailV: Float64Array;
  private readonly gapBuf: Float64Array;
  private readonly leadBuf: Float64Array;
  private readonly yieldFlag: Uint8Array;
  /** Distance each vehicle advanced along its path this tick (for the dynamics). */
  private readonly dsBuf: Float64Array;
  /**
   * Derived mechanical dynamics (steering, wheel spin, roll/pitch/heave), computed after each tick
   * from the pose; never read by traffic. Null when disabled.
   */
  readonly dynamics: VehicleDynamics | null;
  private readonly rng: Rng;
  private readonly classes: Record<Cls, Building[]>;
  private readonly city: City;
  private readonly tmp = { x: 0, z: 0, hx: 0, hz: 0 };
  private readonly tmp2 = { x: 0, z: 0, hx: 0, hz: 0 };

  density: number;
  incidents: boolean;
  /**
   * Driving conditions set from the environment each tick: desired-speed factor,
   * time-headway factor and demand factor (all 1 in dry, clear weather).
   */
  conditions: DrivingConditions = { speed: 1, headway: 1, demand: 1 };
  /** Pedestrian crossings to respect, when a pedestrian system is attached. */
  crosswalks: CrosswalkGate | null = null;
  /** Boarding, drivers and couriers, when a pedestrian system is attached. */
  private lifeGate: CityLifeGate | null = null;
  /** Curb closures by roadworks. */
  readonly works: Works[] = [];
  /** Called when an emergency vehicle is sent out (for the event log). */
  onDispatch: ((v: Vehicle, target: Building, kind: 'police' | 'ambulance' | 'fire') => void) | null = null;
  /** Simulation seconds since the system was created. */
  time = 0;
  readonly civilian: number;
  stats: TrafficStats;
  /** Most recent dispatch messages, newest first. */
  readonly log: string[] = [];

  private checkTimer = 0;
  private observeTimer = 0;
  private lastHour = -1;
  private tripTimeSum = 0;
  private trips = 0;
  private rescues = 0;
  private deliveries = 0;
  /** Lane id → works centre along it (−1 when open). */
  private readonly worksAt: Float64Array;

  constructor(city: City, opts: TrafficOptions = {}) {
    this.city = city;
    this.net = new TrafficNetwork(city.roads, city);
    this.router = new Router(this.net);
    this.rng = new Rng(city.seed).fork('traffic');
    this.density = opts.density ?? 1;
    this.incidents = opts.incidents ?? true;
    const nE = this.net.edges.length;
    this.occ = this.net.edges.map(() => []);
    this.reserved = new Int16Array(nE);
    this.incoming = new Float64Array(nE);
    this.tail = new Float64Array(nE).fill(Infinity);
    this.tailV = new Float64Array(nE);
    this.worksAt = new Float64Array(nE).fill(-1);

    this.signals = city.roads.nodes.map((n) => {
      const j = this.net.junctions[n.id];
      if (!j?.signalised) return null;
      // offsets ripple across the grid so neighbouring signals are not in lock-step
      const sc = new SignalController(n.id, ((n.i + n.j) % 2) as 0 | 1, ((n.i * 3.1 + n.j * 5.3) % 12) + 0.5);
      this.signalList.push(sc);
      return sc;
    });

    const by = (pred: (b: Building) => boolean) => city.buildings.filter(pred);
    this.classes = {
      home: by((b) => b.category === 'detached' || b.category === 'terraced' || b.category === 'apartment'),
      work: by((b) => ['office', 'highrise', 'industrial', 'civic', 'school', 'hospital', 'police', 'fire'].includes(b.category)),
      shop: by((b) => b.category === 'commercial'),
      industry: by((b) => b.category === 'industrial'),
      park: [],
      any: city.buildings,
    };

    this.civilian = opts.population ?? Math.round(city.blocks.length * 3.4);
    this.spawnFleet();
    this.gapBuf = new Float64Array(this.vehicles.length);
    this.leadBuf = new Float64Array(this.vehicles.length);
    this.yieldFlag = new Uint8Array(this.vehicles.length);
    this.dsBuf = new Float64Array(this.vehicles.length);
    this.dynamics = opts.dynamics === false ? null : new VehicleDynamics(this.vehicles);
    this.stats = this.computeStats(0);
  }

  get life(): CityLifeGate | null {
    return this.lifeGate;
  }

  /**
   * Attach (or replace) the city-life hooks. Anything waiting on the previous
   * pedestrian system is released: cars stop waiting for drivers, buses empty.
   */
  set life(g: CityLifeGate | null) {
    this.lifeGate = g;
    for (const v of this.vehicles) {
      v.passengers = 0;
      if (v.driver === 'coming') v.driver = 'none';
      if (v.state === 'parked') v.driver = 'none';
      if (v.state === 'dwelling' && v.mission === 'deliver' && v.until === Infinity) v.until = this.time + 5;
    }
  }

  /** Close a run of free curb slots for roadworks. Returns false if none of them is free. */
  openWorks(id: number, lane: number, slots: number[]): boolean {
    const free = slots.filter((sid) => (this.net.slots[sid] as Slot).occupant === -1);
    if (free.length === 0) return false;
    for (const sid of free) (this.net.slots[sid] as Slot).occupant = WORKS;
    let s = 0;
    for (const sid of free) s += (this.net.slots[sid] as Slot).s;
    const w: Works = { id, lane, slots: free, s: s / free.length };
    this.works.push(w);
    this.worksAt[lane] = w.s;
    return true;
  }

  closeWorks(id: number): void {
    const k = this.works.findIndex((w) => w.id === id);
    if (k < 0) return;
    const w = this.works[k] as Works;
    for (const sid of w.slots) {
      const sl = this.net.slots[sid] as Slot;
      if (sl.occupant === WORKS) sl.occupant = -1;
    }
    this.works.splice(k, 1);
    this.worksAt[w.lane] = this.works.find((o) => o.lane === w.lane)?.s ?? -1;
  }

  /** Runs of free parking slots (at least `n` in a row) on lanes along blocks, for roadworks. */
  freeRuns(n: number): { lane: number; slots: number[] }[] {
    const out: { lane: number; slots: number[] }[] = [];
    this.net.slotsByLane.forEach((list, lane) => {
      if (this.worksAt[lane] >= 0) return;
      let run: number[] = [];
      for (const id of list) {
        const sl = this.net.slots[id] as Slot;
        if (sl.kind === 'park' && sl.occupant === -1 && sl.block >= 0) run.push(id);
        else run = [];
        if (run.length === n) {
          out.push({ lane, slots: run.slice() });
          break;
        }
      }
    });
    return out;
  }

  /** Called by the pedestrian system when a courier is back in the cab. */
  deliveryDone(v: Vehicle): void {
    if (v.state === 'dwelling' && v.mission === 'deliver') v.until = this.time + 2;
  }

  // ================================================================== fleet

  private add(kind: VehicleKind, color: readonly [number, number, number]): Vehicle {
    const v = makeVehicle(this.vehicles.length, kind, color);
    this.vehicles.push(v);
    return v;
  }

  private spawnFleet(): void {
    const rng = this.rng.fork('fleet');
    const nTruck = this.classes.industry.length > 0 ? Math.round(this.civilian * 0.07) : 0;
    const nTaxi = Math.round(this.civilian * 0.07);
    const nCar = Math.max(0, this.civilian - nTruck - nTaxi);
    const park = (v: Vehicle, near: Building | null) => {
      const slots = near ? this.findSlots(v, near.footprint, near.blockId) : null;
      const s = slots ?? this.findSlots(v, null, -1, rng);
      if (s) this.parkAt(v, s);
      return !!s;
    };
    for (let i = 0; i < nCar; i++) {
      const v = this.add('car', rng.pick(CAR_COLORS));
      v.variant = rng.weighted([[0, 4], [1, 3], [2, 2], [3, 1]]);
      const home = this.classes.home.length ? rng.pick(this.classes.home) : null;
      park(v, home);
      v.until = rng.range(0, 60);
    }
    for (let i = 0; i < nTaxi; i++) {
      const v = this.add('taxi', [0.97, 0.78, 0.12]);
      park(v, this.classes.shop.length ? rng.pick(this.classes.shop) : null);
      v.until = rng.range(0, 20);
    }
    for (let i = 0; i < nTruck; i++) {
      const v = this.add('truck', rng.pick(TRUCK_COLORS));
      park(v, rng.pick(this.classes.industry));
      v.until = rng.range(0, 90);
    }
    // emergency services, parked at their stations
    const station = (cat: Building['category']) => this.city.buildings.find((b) => b.category === cat) ?? null;
    const services: [VehicleKind, Building['category'], number, readonly [number, number, number]][] = [
      ['police', 'police', 3, [0.94, 0.95, 0.97]],
      ['ambulance', 'hospital', 2, [0.96, 0.96, 0.95]],
      ['fire', 'fire', 2, [0.8, 0.1, 0.08]],
    ];
    for (const [kind, cat, n, col] of services) {
      const st = station(cat);
      for (let i = 0; i < n; i++) {
        const v = this.add(kind, col);
        if (park(v, st)) v.homeSlots = [...v.slots];
        v.mission = kind === 'police' && i > 0 ? 'patrol' : 'trip';
        v.until = rng.range(5, 40);
      }
    }
    // buses, spread along their lines and already moving
    for (const line of this.net.busLines) {
      const n = Math.max(1, Math.round(line.length / 260));
      for (let k = 0; k < n; k++) {
        const v = this.add('bus', BUS_COLORS[line.id % BUS_COLORS.length] as readonly [number, number, number]);
        v.line = line.id;
        v.mission = 'bus';
        this.placeOnLine(v, (line.length * k) / n);
      }
    }
  }

  private placeOnLine(v: Vehicle, offset: number): void {
    const line = this.net.busLines[v.line];
    if (!line) return;
    let acc = 0;
    let ri = 0;
    for (; ri < line.edges.length; ri++) {
      const e = this.net.edge(line.edges[ri] as number);
      if (acc + e.length > offset && e.kind === 'lane') break;
      acc += e.length;
    }
    ri = ri % line.edges.length;
    const e = this.net.edge(line.edges[ri] as number);
    const s = Math.max(v.spec.length + 0.5, Math.min(e.stopS - 1, offset - acc));
    v.route = line.edges;
    v.loop = true;
    v.ri = ri;
    v.edge = e.id;
    v.s = s;
    v.v = 0;
    v.state = 'driving';
    v.lat = 0;
    this.insertSorted(e.id, v);
    v.nextStop = this.nextStopIndex(v);
    this.updatePose(v);
    this.snapPose(v);
    this.dynamics?.snap(v.id);
  }

  private nextStopIndex(v: Vehicle): number {
    const line = this.net.busLines[v.line];
    if (!line || line.stops.length === 0) return 0;
    const n = line.edges.length;
    let best = 0;
    let bestD = Infinity;
    line.stops.forEach((sid, k) => {
      const sl = this.net.slots[sid] as Slot;
      const idx = line.edges.indexOf(sl.lane);
      let d = (idx - v.ri + n) % n;
      if (d === 0 && sl.s + v.spec.length / 2 < v.s) d = n;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    });
    return best;
  }

  // ================================================================== slots

  /** Contiguous free slots (2 for long vehicles) nearest a target area. */
  private findSlots(v: Vehicle, near: { x0: number; z0: number; x1: number; z1: number } | null, block: number, rng?: Rng): number[] | null {
    const need = v.spec.length > SLOT_FIT ? 2 : 1;
    const net = this.net;
    const tryList = (ids: readonly number[], cx: number, cz: number): number[] | null => {
      let best: number[] | null = null;
      let bestD = Infinity;
      for (const id of ids) {
        const sl = net.slots[id] as Slot;
        if (sl.kind !== 'park' || sl.occupant !== -1) continue;
        let pair: number[] = [id];
        if (need === 2) {
          const list = net.slotsByLane[sl.lane] as number[];
          const nextId = list[list.indexOf(id) + 1];
          const nx = nextId === undefined ? null : (net.slots[nextId] as Slot);
          if (!nx || nx.kind !== 'park' || nx.occupant !== -1) continue;
          pair = [id, nx.id];
        }
        const d = Math.hypot(sl.x - cx, sl.z - cz);
        if (d < bestD) {
          bestD = d;
          best = pair;
        }
      }
      return best;
    };
    if (near) {
      const cx = (near.x0 + near.x1) / 2;
      const cz = (near.z0 + near.z1) / 2;
      const own = net.slotsByBlock.get(block);
      const r = own ? tryList(own, cx, cz) : null;
      if (r) return r;
      // any free slot nearby
      return tryList(net.slots.map((s) => s.id), cx, cz);
    }
    if (rng) {
      for (let k = 0; k < 40; k++) {
        const sl = rng.pick(net.slots);
        const r = tryList([sl.id], sl.x, sl.z);
        if (r) return r;
      }
    }
    return tryList(net.slots.map((s) => s.id), 0, 0);
  }

  private claim(v: Vehicle, ids: number[]): void {
    for (const id of ids) (this.net.slots[id] as Slot).occupant = v.id;
  }

  private release(ids: number[], owner: number): void {
    for (const id of ids) {
      const sl = this.net.slots[id] as Slot;
      if (sl.occupant === owner) sl.occupant = -1;
    }
  }

  private slotCentre(ids: number[]): { lane: number; s: number } {
    let s = 0;
    for (const id of ids) s += (this.net.slots[id] as Slot).s;
    return { lane: (this.net.slots[ids[0] as number] as Slot).lane, s: s / ids.length };
  }

  private parkAt(v: Vehicle, ids: number[]): void {
    this.claim(v, ids);
    v.slots = ids;
    v.state = 'parked';
    v.v = 0;
    v.lat = 1;
    v.edge = -1;
    v.siren = false;
    v.braking = false;
    const c = this.slotCentre(ids);
    this.net.pointAt(c.lane, c.s, this.tmp, PARK_OFFSET);
    v.x = v.px = this.tmp.x;
    v.z = v.pz = this.tmp.z;
    v.hx = v.phx = this.tmp.hx;
    v.hz = v.phz = this.tmp.hz;
    this.dynamics?.snap(v.id);
  }

  // ================================================================== trips

  private pickTarget(v: Vehicle, hour: number, weekend: boolean): Building | null {
    const rng = this.rng;
    let cls: Cls;
    // shops take their deliveries mostly in the morning
    if (v.kind === 'truck') cls = rng.chance(hour < 11 ? 0.72 : 0.4) ? 'shop' : 'industry';
    else if (v.kind === 'taxi' || v.kind === 'police') cls = 'any';
    else if (weekend) cls = hour < 9 ? rng.weighted<Cls>([['home', 6], ['shop', 3], ['any', 1]]) : hour < 20 ? rng.weighted<Cls>([['shop', 5], ['any', 2], ['home', 3]]) : rng.weighted<Cls>([['home', 6], ['shop', 4]]);
    else if (hour < 6) cls = rng.weighted<Cls>([['home', 7], ['shop', 2], ['work', 1]]);
    else if (hour < 10) cls = rng.weighted<Cls>([['work', 65], ['shop', 10], ['home', 25]]);
    else if (hour < 16) cls = rng.weighted<Cls>([['shop', 45], ['work', 30], ['home', 20], ['any', 5]]);
    else if (hour < 20) cls = rng.weighted<Cls>([['home', 60], ['shop', 30], ['any', 10]]);
    else cls = rng.weighted<Cls>([['home', 60], ['shop', 35], ['any', 5]]);
    const list = this.classes[cls].length ? this.classes[cls] : this.classes.any;
    return list.length ? rng.pick(list) : null;
  }

  /** Decide a trip for a parked vehicle and reserve its destination. */
  private planTrip(v: Vehicle, target: Building | null, mission: Mission, siren: boolean): boolean {
    let slots: number[] | null;
    let name: string;
    if (target) {
      slots = this.findSlots(v, target.footprint, target.blockId);
      name = target.name;
    } else {
      slots = this.findSlots(v, null, -1, this.rng);
      name = 'a parking space';
    }
    if (!slots) return false;
    // don't "travel" to the slot you are already in
    if (slots.some((s) => v.slots.includes(s))) return false;
    this.claim(v, slots);
    // a truck going to a shop is a delivery
    if (v.kind === 'truck' && mission === 'trip' && target?.category === 'commercial') mission = 'deliver';
    v.plan = { slots, name, mission, siren, building: target ? target.id : -1 };
    return true;
  }

  private dropPlan(v: Vehicle): void {
    if (!v.plan) return;
    this.release(v.plan.slots, v.id);
    // keep our own parked slots claimed
    this.claim(v, v.slots);
    v.plan = null;
  }

  /** Pull out of the current slot and start the planned trip, if traffic allows. */
  private tryDepart(v: Vehicle): boolean {
    const plan = v.plan;
    if (!plan) return false;
    // a private car needs its driver to walk up first
    const life = this.lifeGate;
    if (life && v.kind === 'car' && v.driver !== 'aboard') {
      if (v.driver === 'none') {
        if (life.callDriver(v)) {
          v.driver = 'coming';
          v.driverSince = this.time;
        } else v.driver = 'aboard';
      }
      if (v.driver === 'coming') {
        if (this.time - v.driverSince < DRIVER_PATIENCE) return false;
        life.cancelDriver(v);
        v.driver = 'aboard';
      }
    }
    const fromIds = v.slots;
    const from = this.slotCentre(fromIds);
    const L = v.spec.length;
    const front = from.s + L / 2;
    const lane = this.net.edge(from.lane);
    // gap check against vehicles on the lane
    for (const id of this.occ[lane.id] as number[]) {
      const w = this.vehicles[id] as Vehicle;
      if (w.s >= front) {
        if (w.s - w.spec.length < front + 2) return false;
      } else if (from.s - L / 2 - w.s < w.v * 1.6 + 3) return false;
    }
    if ((this.tail[lane.id] as number) < front + 2) return false;
    if ((this.incoming[lane.id] as number) > 0 && front - L < 14) return false;
    const dest = this.slotCentre(plan.slots);
    const destEdge = this.net.edge(dest.lane);
    const destFront = Math.min(destEdge.stopS - 0.6, dest.s + L / 2);
    const route = this.router.route(lane.id, front, dest.lane, destFront);
    if (!route) return false;
    this.release(fromIds, v.id);
    v.slots = [];
    v.destSlots = plan.slots;
    v.destName = plan.name;
    v.mission = plan.mission;
    v.siren = plan.siren;
    v.destBuilding = plan.building;
    v.plan = null;
    v.hazard = false;
    v.route = route;
    v.ri = 0;
    v.loop = false;
    v.destFront = destFront;
    v.edge = lane.id;
    v.s = front;
    v.v = 0;
    v.prevEdge = v.prevEdge2 = -1;
    v.state = 'driving';
    v.departLane = lane.id;
    v.departFront = front;
    v.lat = 1;
    v.wait = 0;
    v.stopped = 0;
    v.granted = v.holding = -1;
    v.stoppedAtLine = false;
    v.tripStart = this.time;
    this.insertSorted(lane.id, v);
    return true;
  }

  /** Bus leaving a stop. */
  private tryRejoin(v: Vehicle): boolean {
    const e = this.net.edge(v.edge);
    const front = v.s;
    for (const id of this.occ[e.id] as number[]) {
      const w = this.vehicles[id] as Vehicle;
      if (w.s >= front) {
        if (w.s - w.spec.length < front + 2) return false;
      } else if (front - v.spec.length - w.s < w.v * 1.6 + 3) return false;
    }
    if ((this.tail[e.id] as number) < front + 2) return false;
    this.release(v.slots, v.id);
    v.slots = [];
    v.state = 'driving';
    v.departLane = e.id;
    v.departFront = front;
    v.stopped = 0;
    this.insertSorted(e.id, v);
    return true;
  }

  private insertSorted(edge: number, v: Vehicle): void {
    const list = this.occ[edge] as number[];
    let i = 0;
    while (i < list.length && (this.vehicles[list[i] as number] as Vehicle).s > v.s) i++;
    list.splice(i, 0, v.id);
  }

  private removeOcc(edge: number, id: number): void {
    const list = this.occ[edge] as number[];
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1);
  }

  private nextEdge(v: Vehicle, k = 1): number {
    const n = v.route.length;
    if (v.loop) return v.route[(v.ri + k) % n] as number;
    return v.ri + k < n ? (v.route[v.ri + k] as number) : -1;
  }

  private isFinal(v: Vehicle): boolean {
    return !v.loop && v.ri === v.route.length - 1;
  }

  /** Bus: front position of the next stop if it lies on `edge`, else -1. */
  private stopFrontOn(v: Vehicle, edge: number): number {
    if (v.line < 0) return -1;
    const line = this.net.busLines[v.line];
    const sid = line?.stops[v.nextStop];
    if (sid === undefined) return -1;
    const sl = this.net.slots[sid] as Slot;
    if (sl.lane !== edge) return -1;
    return Math.min(this.net.edge(edge).stopS - 0.6, sl.s + v.spec.length / 2);
  }

  // ================================================================== emergencies

  /** Send an emergency vehicle to a random address. Returns a description, or null if none is free. */
  dispatch(kind?: 'police' | 'ambulance' | 'fire'): string | null {
    const rng = this.rng;
    const k = kind ?? rng.weighted<'police' | 'ambulance' | 'fire'>([['ambulance', 5], ['police', 4], ['fire', 1.5]]);
    const free = this.vehicles.filter((v) => v.kind === k && v.state === 'parked' && !v.plan && v.mission !== 'respond');
    if (free.length === 0 || this.city.buildings.length === 0) return null;
    const v = rng.pick(free);
    const target = rng.pick(this.city.buildings);
    if (!this.planTrip(v, target, 'respond', true)) return null;
    v.until = 0;
    this.onDispatch?.(v, target, k);
    const msg = `${k === 'fire' ? 'Fire engine' : k === 'ambulance' ? 'Ambulance' : 'Police'} responding to ${target.name}, ${target.address}`;
    this.log.unshift(msg);
    if (this.log.length > 6) this.log.pop();
    return msg;
  }

  // ================================================================== step

  step(dt: number, hour: number, weekend: boolean): void {
    this.time += dt;
    const dHour = this.lastHour < 0 ? 0 : (hour - this.lastHour + 24) % 24;
    this.lastHour = hour;

    this.checkTimer -= dt;
    if (this.checkTimer <= 0) {
      this.checkTimer = 0.5;
      this.manageTrips(hour, weekend);
    }
    if (this.incidents && dHour > 0 && dHour < 1) {
      // about one call every 2.5 game hours
      if (this.rng.chance(dHour * 0.4)) this.dispatch();
    }

    this.updateSignals(dt);
    this.updateReservations();
    this.updateYielding(dt);
    this.computeAccelerations();
    this.integrate(dt);
    this.resortOvertakes();
    this.updateBlinkers();
    this.updateTails();
    this.updateDwelling();
    if (this.dynamics) this.dynamics.step(this.vehicles, this.dsBuf, dt, this.net);

    this.observeTimer -= dt;
    if (this.observeTimer <= 0) {
      this.observeTimer = 1;
      this.observeSpeeds();
      this.stats = this.computeStats(trafficDemand(hour, weekend));
    }
  }

  /** Run the system for a while so a new city starts with traffic already flowing. */
  warmUp(seconds: number, hour: number, weekend: boolean, dt = 1 / 30): void {
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) this.step(dt, hour, weekend);
    for (const v of this.vehicles) this.snapPose(v);
    if (this.dynamics) this.dynamics.syncPrev();
  }

  /** Start trips so the number of civilian vehicles on the road tracks demand. */
  private manageTrips(hour: number, weekend: boolean): void {
    const rng = this.rng;
    // vehicles with a decided trip waiting for a gap
    for (const v of this.vehicles) {
      if (v.state !== 'parked') continue;
      if (v.plan) {
        if (!this.tryDepart(v) && v.plan && !isEmergency(v.kind) && v.driver !== 'coming' && this.time - v.until > 30) this.dropPlan(v);
        continue;
      }
      if (v.until > this.time) continue;
      // police patrols and taxis keep circulating regardless of commuter demand
      if (v.mission === 'patrol' || (v.kind === 'taxi' && this.density > 0 && rng.chance(0.25 + 0.6 * trafficDemand(hour, weekend)))) {
        if (this.planTrip(v, this.pickTarget(v, hour, weekend), v.mission === 'patrol' ? 'patrol' : 'trip', false)) this.tryDepart(v);
        else v.until = this.time + 5;
      }
    }
    const target = Math.round(this.civilian * PEAK_SHARE * trafficDemand(hour, weekend) * this.density * this.conditions.demand);
    let active = 0;
    const cands: Vehicle[] = [];
    for (const v of this.vehicles) {
      if (v.kind !== 'car' && v.kind !== 'truck') continue;
      if (v.state !== 'parked' || v.plan) active++;
      else if (!v.plan && v.until <= this.time && (v.kind !== 'truck' || (hour > 6 && hour < 19))) cands.push(v);
    }
    let deficit = target - active;
    let attempts = Math.min(deficit, Math.max(2, Math.ceil(deficit * 0.2)));
    while (attempts-- > 0 && cands.length > 0 && deficit > 0) {
      const i = Math.floor(rng.next() * cands.length);
      const v = cands[i] as Vehicle;
      cands.splice(i, 1);
      if (!this.planTrip(v, this.pickTarget(v, hour, weekend), 'trip', false)) continue;
      if (this.tryDepart(v)) deficit--;
      else v.until = this.time; // keep the plan; retried next check
    }
  }

  private updateSignals(dt: number): void {
    for (const sc of this.signalList) sc.preempt = -1;
    for (const v of this.vehicles) {
      if (!v.siren || v.state !== 'driving') continue;
      const e = this.net.edge(v.edge);
      if (e.kind !== 'lane') continue;
      const sc = this.signals[e.node];
      if (sc && e.length - v.s < 80 && !this.isFinal(v)) sc.preempt = e.axis;
    }
    const demand: [number, number] = [0, 0];
    const near: [number, number] = [0, 0];
    for (const sc of this.signalList) {
      demand[0] = demand[1] = near[0] = near[1] = 0;
      const j = this.net.junctions[sc.node];
      if (!j) continue;
      for (const a of j.approaches) {
        const e = this.net.edge(a);
        let head = true;
        for (const id of this.occ[a] as number[]) {
          const w = this.vehicles[id] as Vehicle;
          const d = e.stopS - w.s;
          if (d < 45 && d > -2) demand[e.axis]++;
          // a queue whose exit is jammed cannot use the green, so it does not hold it
          if (head && d < 25 && d > -2 && w.granted < 0 && w.v < 0.5) {
            const nx = this.nextEdge(w);
            if (nx >= 0 && this.exitRoom(this.net.edge(nx).outLane) < w.spec.length + EXIT_MARGIN) break;
          }
          head = false;
          if (d < 25 && d > -2) near[e.axis]++;
        }
      }
      const gate = this.crosswalks;
      if (gate) {
        demand[0] += gate.demand(sc.node, 0);
        demand[1] += gate.demand(sc.node, 1);
      }
      sc.step(dt, demand, near, gate ? gate.holdsPhase(sc.node, sc.phase) : false);
    }
  }

  private signalAllows(v: Vehicle, lane: Edge, d: number): boolean {
    const sc = this.signals[lane.node];
    if (!sc || v.siren) return true;
    const c = sc.color(lane.axis);
    if (c === SignalColor.Green) return true;
    // amber: go only if stopping comfortably is no longer possible
    return c === SignalColor.Yellow && d < (v.v * v.v) / (2 * 3.5);
  }

  private exitRoom(lane: number): number {
    const list = this.occ[lane] as number[];
    const last = list.length ? (this.vehicles[list[list.length - 1] as number] as Vehicle) : null;
    const free = last ? last.s - last.spec.length : this.net.edge(lane).length;
    return free - (this.incoming[lane] as number);
  }

  private grant(v: Vehicle, turn: number): void {
    v.granted = turn;
    this.reserved[turn] = (this.reserved[turn] as number) + 1;
    const out = this.net.edge(turn).outLane;
    this.incoming[out] = (this.incoming[out] as number) + v.spec.length + EXIT_MARGIN;
  }

  private cancelGrant(v: Vehicle): void {
    if (v.granted < 0) return;
    const t = v.granted;
    this.reserved[t] = Math.max(0, (this.reserved[t] as number) - 1);
    const out = this.net.edge(t).outLane;
    this.incoming[out] = Math.max(0, (this.incoming[out] as number) - v.spec.length - EXIT_MARGIN);
    v.granted = -1;
  }

  private readonly requests: { v: Vehicle; turn: number; d: number; lane: Edge; pri: number }[] = [];

  private updateReservations(): void {
    const reqs = this.requests;
    for (const j of this.net.junctions) {
      reqs.length = 0;
      for (const a of j.approaches) {
        const lane = this.net.edge(a);
        let held = false; // an ungranted vehicle ahead will stop at the line
        for (const id of this.occ[a] as number[]) {
          const v = this.vehicles[id] as Vehicle;
          const d = lane.stopS - v.s;
          if (held && !v.siren) {
            // a grant behind a car that is not going yet only blocks the junction for others
            this.cancelGrant(v);
            continue;
          }
          if (held) continue;
          if (v.granted >= 0) {
            // a red light revokes a grant the driver can still comfortably give up
            if (!v.siren && !this.signalAllows(v, lane, d) && d > (v.v * v.v) / (2 * 3.5) + 0.5) this.cancelGrant(v);
            else continue;
          }
          held = true;
          if (this.isFinal(v) || this.stopFrontOn(v, a) >= v.s - 0.1) continue; // stops on this lane
          if (!v.siren && !v.stoppedAtLine && j.stopLanes.includes(a)) {
            // stop sign: come to a complete stop at the line before asking to go
            if (d < 1.2 && v.v < 0.3) v.stoppedAtLine = true;
            else continue;
          }
          const turn = this.nextEdge(v);
          if (turn < 0) continue;
          const sp = v.spec;
          const window = sp.s0 + v.v * sp.T + (v.v * v.v) / (2 * Math.sqrt(sp.a * sp.b)) + 6;
          if (d > window) continue;
          const pri = v.siren ? 1e6 : v.wait > 2 ? v.wait : 0;
          reqs.push({ v, turn, d, lane, pri });
          // only the first ungranted vehicle of each lane asks
        }
      }
      if (reqs.length === 0) continue;
      reqs.sort((p, q) => q.pri - p.pri || p.d - q.d);
      const blocked = new Set<number>();
      for (const r of reqs) {
        const { v, turn, d, lane } = r;
        if (!this.signalAllows(v, lane, d)) continue;
        const e = this.net.edge(turn);
        const cannotStop = d < (v.v * v.v) / (2 * 4.5);
        let ok = !(blocked.has(turn) && !cannotStop);
        if (ok) for (const c of e.conflicts) if ((this.reserved[c] as number) > 0) ok = false;
        if (ok && this.exitRoom(e.outLane) < v.spec.length + EXIT_MARGIN) ok = false;
        let yielding = false;
        // give way to people on the zebras before and after the junction
        if (ok && this.crosswalks?.blocks(lane.id, e.outLane, v.wait)) ok = !(yielding = true);
        if (ok && !v.siren && j.stopLanes.includes(lane.id) && this.priorityTrafficNear(j.approaches, j.stopLanes, e)) ok = !(yielding = true);
        if (ok) this.grant(v, turn);
        // a stop-sign driver giving way must not in turn hold up the priority road
        else if (r.pri > 0 && !yielding) for (const c of e.conflicts) blocked.add(c);
      }
    }
  }

  /**
   * Is a vehicle starved at this junction: at the head of its lane, allowed by the
   * signal, but held for over STARVE_WAIT s by people on a crossing its turn passes
   * (in `inLanes` before the junction or `outLanes` after it)?
   */
  starvedAt(node: number, inLanes: readonly number[], outLanes: readonly number[]): boolean {
    const j = this.net.junctions[node];
    if (!j) return false;
    for (const a of j.approaches) {
      const head = (this.occ[a] as number[])[0];
      if (head === undefined) continue;
      const v = this.vehicles[head] as Vehicle;
      if (v.granted >= 0 || v.wait < STARVE_WAIT) continue;
      const lane = this.net.edge(a);
      if (lane.stopS - v.s > 3) continue;
      const sc = this.signals[lane.node];
      if (sc && sc.color(lane.axis) !== SignalColor.Green) continue;
      const nx = this.nextEdge(v);
      if (nx < 0) continue;
      const t = this.net.edge(nx);
      if (inLanes.includes(t.inLane) || outLanes.includes(t.outLane)) return true;
    }
    return false;
  }

  /** True when a vehicle on the priority road will reach the junction within a few seconds. */
  private priorityTrafficNear(approaches: number[], stopLanes: number[], turn: Edge): boolean {
    for (const a of approaches) {
      if (stopLanes.includes(a)) continue;
      const e = this.net.edge(a);
      for (const id of this.occ[a] as number[]) {
        const w = this.vehicles[id] as Vehicle;
        const d = e.stopS - w.s;
        if (d < -1) continue;
        // only drivers actually rolling towards the junction on a path that crosses ours;
        // someone stopped and waiting is handled by the reservation itself
        const next = w.granted >= 0 ? w.granted : this.nextEdge(w);
        if (next >= 0 && !turn.conflicts.includes(next)) break;
        if (w.granted >= 0 || (w.v > 1 && d / w.v < 4.5)) return true;
        break;
      }
    }
    return false;
  }

  /** Vehicles ahead of an emergency vehicle on the same street pull towards the curb. */
  private updateYielding(dt: number): void {
    const flag = this.yieldFlag;
    flag.fill(0);
    for (const v of this.vehicles) {
      if (!v.siren || v.state !== 'driving') continue;
      const e = this.net.edge(v.edge);
      if (e.kind !== 'lane') continue;
      let behind = false;
      for (const id of this.occ[e.id] as number[]) {
        const w = this.vehicles[id] as Vehicle;
        if (w === v) {
          behind = true;
          continue;
        }
        // a car just overtaken stays pulled over until the siren vehicle's tail has cleared it
        if (behind && w.s <= v.s - v.spec.length - 1.5) break;
        if (w.siren || w.granted >= 0 || w.s - v.s > 70 || this.isFinal(w)) continue;
        // once pulled over with the siren vehicle beside it, a car stays over (even near the junction)
        const alongside = behind || (w.yieldT > 0.05 && w.s - w.spec.length < v.s + 1);
        if (!alongside && (e.stopS - w.s < 12 || this.curbBlocked(e.id, w.s - w.spec.length / 2))) continue;
        flag[w.id] = 1;
      }
    }
    for (const v of this.vehicles) {
      const target = v.state === 'driving' ? (flag[v.id] as number) : 0;
      v.yieldT = target > v.yieldT ? Math.min(1, v.yieldT + dt * 1.1) : Math.max(0, v.yieldT - dt * 0.6);
    }
  }

  /** Something parked at the curb next to this point of the lane? */
  private curbBlocked(lane: number, centre: number): boolean {
    for (const id of this.net.slotsByLane[lane] ?? []) {
      const sl = this.net.slots[id] as Slot;
      if (Math.abs(sl.s - centre) < 6.5 && (sl.occupant !== -1 || sl.kind === 'bus')) return true;
    }
    return false;
  }

  /** Restore front-to-back order on lanes where an emergency vehicle overtook someone. */
  private resortOvertakes(): void {
    for (const v of this.vehicles) {
      if (!v.siren || v.state !== 'driving') continue;
      const list = this.occ[v.edge] as number[];
      for (let i = 1; i < list.length; i++) {
        const id = list[i] as number;
        const s = (this.vehicles[id] as Vehicle).s;
        let k = i - 1;
        while (k >= 0 && (this.vehicles[list[k] as number] as Vehicle).s < s) {
          list[k + 1] = list[k] as number;
          k--;
        }
        list[k + 1] = id;
      }
    }
  }

  /** Indicators: before turning, when pulling out, when pulling in to park or at a bus stop. */
  private updateBlinkers(): void {
    for (const v of this.vehicles) {
      v.blinker = 0;
      if (v.state !== 'driving') continue;
      const e = this.net.edge(v.edge);
      if (v.departLane === v.edge) v.blinker = -1;
      else if (e.kind === 'turn') v.blinker = e.turn === 'left' ? -1 : e.turn === 'right' ? 1 : 0;
      else if (this.isFinal(v) && v.destFront - v.s < 30) v.blinker = 1;
      else if (this.stopFrontOn(v, v.edge) >= 0 && this.stopFrontOn(v, v.edge) - v.s < 30) v.blinker = 1;
      else if (v.yieldT > 0.05 && v.yieldT < 0.95) v.blinker = 1;
      else if (e.length - v.s < 35) {
        const nt = this.nextEdge(v);
        if (nt >= 0) {
          const t = this.net.edge(nt);
          v.blinker = t.turn === 'left' ? -1 : t.turn === 'right' ? 1 : 0;
        }
      }
    }
  }

  private computeAccelerations(): void {
    const net = this.net;
    for (const v of this.vehicles) {
      if (v.state !== 'driving') continue;
      const sp = v.spec;
      const e = net.edge(v.edge);
      let v0 = sp.v0 * (v.siren ? SIREN_BOOST : this.conditions.speed);
      v0 = Math.min(v0, e.speedLimit * (v.siren ? 1.2 : this.conditions.speed));
      if (this.yieldFlag[v.id]) v0 = Math.min(v0, 2.5);
      // past roadworks at walking pace
      if (e.kind === 'lane' && (this.worksAt[e.id] as number) >= 0 && Math.abs(v.s - v.spec.length / 2 - (this.worksAt[e.id] as number)) < 22) v0 = Math.min(v0, v.siren ? 6 : 4.2);
      let gap = Infinity;
      let lead = 0;
      const consider = (g: number, lv: number) => {
        if (g < gap) {
          gap = g;
          lead = lv;
        }
      };
      // leader on the same edge
      const list = this.occ[e.id] as number[];
      const idx = list.indexOf(v.id);
      let li = idx - 1;
      // an emergency vehicle passes traffic that has pulled over to let it through
      if (v.siren && e.kind === 'lane') {
        while (li >= 0) {
          const w = this.vehicles[list[li] as number] as Vehicle;
          // only cars pulled over for it right now (not ones easing back out near the junction)
          if (this.yieldFlag[w.id] && w.yieldT > 0.75 && w.granted < 0 && e.stopS - w.s > 6) li--;
          else break;
        }
      }
      if (li >= 0) {
        const w = this.vehicles[list[li] as number] as Vehicle;
        consider(w.s - w.spec.length - v.s, w.v);
      } else if (idx > 0) {
        // everything ahead on this street has pulled over: look past the lane end
      } else if ((this.tail[e.id] as number) < Infinity) consider((this.tail[e.id] as number) - v.s, this.tailV[e.id] as number);
      // stops on this edge
      if (e.kind === 'lane') {
        if (this.isFinal(v)) consider(v.destFront - v.s + sp.s0 - 0.2, 0);
        const sf = this.stopFrontOn(v, e.id);
        if (sf >= 0 && sf >= v.s - 0.3) consider(sf - v.s + sp.s0 - 0.2, 0);
        const nt = this.nextEdge(v);
        if (nt >= 0 && v.granted !== nt && !this.isFinal(v)) {
          const line = v.s <= e.stopS + 0.3 ? e.stopS : e.length;
          consider(line - v.s + sp.s0 - 0.2, 0);
        }
      }
      // look further along the route
      let dist = e.length - v.s;
      let k = 1;
      let cur = e;
      while (dist < LOOKAHEAD && gap > dist) {
        const nid = this.nextEdge(v, k);
        if (nid < 0) break;
        // the junction at the end of `cur` must be granted before we can plan through it
        if (cur.kind === 'lane' && !(k === 1 && v.granted === nid)) {
          if (k > 1) consider(dist - (cur.length - cur.stopS) + sp.s0 - 0.2, 0);
          break;
        }
        const n = net.edge(nid);
        v0 = Math.min(v0, Math.sqrt(n.speedLimit * n.speedLimit * (v.siren ? 1.44 : 1) + 2 * 1.8 * dist));
        const nl = this.occ[nid] as number[];
        if (nl.length) {
          const w = this.vehicles[nl[nl.length - 1] as number] as Vehicle;
          consider(dist + w.s - w.spec.length, w.v);
          break;
        }
        if ((this.tail[nid] as number) < Infinity) {
          consider(dist + (this.tail[nid] as number), this.tailV[nid] as number);
          break;
        }
        if (n.kind === 'lane') {
          const final = !v.loop && v.ri + k === v.route.length - 1;
          if (final) {
            consider(dist + v.destFront + sp.s0 - 0.2, 0);
            break;
          }
          const sf = this.stopFrontOn(v, nid);
          if (sf >= 0) {
            consider(dist + sf + sp.s0 - 0.2, 0);
            break;
          }
        }
        dist += n.length;
        cur = n;
        k++;
        if (k > 8) break;
      }
      let a = idmAccel(sp, v.v, v0, gap, v.v - lead, v.siren ? 1 : this.conditions.headway);
      a = Math.max(-9, Math.min(sp.a, a));
      v.acc = a;
      this.gapBuf[v.id] = gap;
      this.leadBuf[v.id] = lead;
    }
  }

  private integrate(dt: number): void {
    const net = this.net;
    for (const v of this.vehicles) {
      v.px = v.x;
      v.pz = v.z;
      v.phx = v.hx;
      v.phz = v.hz;
      this.dsBuf[v.id] = 0;
      if (v.state !== 'driving') continue;
      let nv = Math.max(0, v.v + v.acc * dt);
      let ds = ((v.v + nv) / 2) * dt;
      const gap = this.gapBuf[v.id] as number;
      if (ds > gap - 0.05) {
        ds = Math.max(0, gap - 0.05);
        nv = Math.min(nv, this.leadBuf[v.id] as number);
      }
      v.v = nv;
      v.s += ds;
      this.dsBuf[v.id] = ds;
      v.braking = v.acc < -0.6 || v.v < 0.3;
      if (v.v < 0.5) {
        v.wait += dt;
        v.stopped += dt;
      } else v.stopped = 0;

      // cross edge boundaries
      for (let guard = 0; guard < 4; guard++) {
        const e = net.edge(v.edge);
        if (v.s <= e.length) break;
        const nxt = this.nextEdge(v);
        if (nxt < 0 || (e.kind === 'lane' && v.granted !== nxt)) {
          this.dsBuf[v.id] = Math.max(0, (this.dsBuf[v.id] as number) - (v.s - e.length));
          v.s = e.length;
          v.v = 0;
          break;
        }
        this.removeOcc(e.id, v.id);
        v.s -= e.length;
        v.prevEdge2 = v.prevEdge;
        v.prevEdge = e.id;
        v.edge = nxt;
        v.ri = v.loop ? (v.ri + 1) % v.route.length : v.ri + 1;
        (this.occ[nxt] as number[]).push(v.id);
        const n = net.edge(nxt);
        if (n.kind === 'turn') {
          v.holding = nxt;
          v.granted = -1;
          v.wait = 0;
        } else {
          this.incoming[nxt] = Math.max(0, (this.incoming[nxt] as number) - v.spec.length - EXIT_MARGIN);
          v.stoppedAtLine = false;
        }
      }
      // release the junction once the rear has cleared it
      if (v.holding >= 0 && v.edge !== v.holding && v.s - v.spec.length >= 0) {
        this.reserved[v.holding] = Math.max(0, (this.reserved[v.holding] as number) - 1);
        v.holding = -1;
      }

      // lateral blend for pulling out / in
      let lat = 0;
      if (v.departLane === v.edge) {
        const t = (v.s - v.departFront) / 7;
        if (t >= 1) v.departLane = -1;
        else lat = 1 - smooth01(t);
      }
      if (this.isFinal(v) && v.destSlots.length) lat = Math.max(lat, smooth01(1 - (v.destFront - v.s) / 9));
      const sf = this.stopFrontOn(v, v.edge);
      if (sf >= 0) lat = Math.max(lat, smooth01(1 - (sf - v.s) / 12) * 0.85);
      v.lat = Math.max(lat, v.yieldT * 0.9);

      // arrivals
      if (this.isFinal(v) && v.s >= v.destFront - 0.5 && v.v < 1) this.arrive(v);
      else if (sf >= 0 && v.s >= sf - 0.5 && v.v < 1) this.atBusStop(v);
      else if (v.stopped > STUCK_LIMIT) this.rescue(v);

      if (v.state === 'driving') this.updatePose(v);
    }
  }

  private leaveRoad(v: Vehicle): void {
    this.removeOcc(v.edge, v.id);
    this.cancelGrant(v);
    if (v.holding >= 0) {
      this.reserved[v.holding] = Math.max(0, (this.reserved[v.holding] as number) - 1);
      v.holding = -1;
    }
    v.departLane = -1;
  }

  private arrive(v: Vehicle): void {
    this.leaveRoad(v);
    const slots = v.destSlots;
    v.destSlots = [];
    this.trips++;
    this.tripTimeSum += this.time - v.tripStart;
    v.trips++;
    this.parkAt(v, slots);
    const rng = this.rng;
    const life = this.lifeGate;
    if (v.kind === 'car' && v.driver === 'aboard') {
      v.driver = 'none';
      life?.driverOut(v, v.destBuilding);
    }
    if (v.mission === 'deliver') {
      v.state = 'dwelling';
      v.hazard = true;
      v.until = life && life.startDelivery(v, v.destBuilding) ? Infinity : this.time + rng.range(30, 50);
      return;
    }
    if (v.mission === 'respond') {
      v.state = 'dwelling';
      v.siren = true; // lights stay on while on scene
      v.until = this.time + rng.range(20, 40);
    } else if (v.mission === 'return') {
      v.mission = v.kind === 'police' ? 'patrol' : 'trip';
      v.until = this.time + rng.range(10, 30);
    } else if (v.mission === 'patrol') v.until = this.time + rng.range(8, 30);
    else if (v.kind === 'taxi') v.until = this.time + rng.range(4, 20);
    else v.until = this.time + rng.range(12, 80);
  }

  private atBusStop(v: Vehicle): void {
    const line = this.net.busLines[v.line];
    const sid = line?.stops[v.nextStop];
    this.leaveRoad(v);
    v.state = 'dwelling';
    v.v = 0;
    v.lat = 0.85;
    v.slots = sid === undefined ? [] : [sid];
    v.until = this.time + (this.lifeGate && sid !== undefined ? this.lifeGate.busArrived(v, sid) : 9);
    v.nextStop = line && line.stops.length ? (v.nextStop + 1) % line.stops.length : 0;
  }

  /** Gridlock watchdog: lift a vehicle that has not moved for a long time into a free slot. */
  private rescue(v: Vehicle): void {
    const slots = this.findSlots(v, { x0: v.x, x1: v.x, z0: v.z, z1: v.z }, -1);
    if (!slots) {
      v.stopped = 0;
      return;
    }
    this.leaveRoad(v);
    this.release(v.destSlots, v.id);
    v.destSlots = [];
    if (v.line >= 0) {
      // buses go back on their line instead
      v.stopped = 0;
      this.placeOnLine(v, this.rng.range(0, this.net.busLines[v.line]?.length ?? 0));
      this.rescues++;
      return;
    }
    this.parkAt(v, slots);
    if (v.driver === 'aboard') {
      v.driver = 'none';
      this.lifeGate?.driverOut(v, -1);
    }
    v.hazard = false;
    v.mission = v.kind === 'police' && v.homeSlots.length === 0 ? 'patrol' : v.mission === 'respond' || v.mission === 'return' ? 'trip' : v.mission;
    v.until = this.time + 10;
    this.rescues++;
  }

  private updateDwelling(): void {
    for (const v of this.vehicles) {
      // a courier who never came back: leave without them
      if (v.state === 'dwelling' && v.mission === 'deliver' && v.until === Infinity && this.time - v.driverSince > 240) v.until = this.time;
      if (v.state !== 'dwelling' || v.until > this.time) continue;
      if (v.kind === 'bus') {
        // wait for people still stepping in, but not for ever
        if (this.lifeGate && !this.lifeGate.busReady(v) && this.time < v.until + 15) continue;
        this.tryRejoin(v);
        continue;
      }
      if (v.mission === 'deliver') {
        v.state = 'parked';
        v.hazard = false;
        v.mission = 'trip';
        v.until = this.time + this.rng.range(10, 40);
        this.deliveries++;
        continue;
      }
      // emergency vehicle leaving the scene: head home without the siren
      v.state = 'parked';
      v.siren = false;
      if (v.homeSlots.length && v.homeSlots.every((s) => (this.net.slots[s] as Slot).occupant === -1)) {
        this.claim(v, v.homeSlots);
        v.plan = { slots: v.homeSlots, name: 'station', mission: 'return', siren: false, building: -1 };
      } else {
        v.mission = v.kind === 'police' ? 'patrol' : 'trip';
        v.until = this.time + 5;
      }
    }
  }

  private updateTails(): void {
    this.tail.fill(Infinity);
    for (const v of this.vehicles) {
      if (v.state !== 'driving') continue;
      let rear = v.s - v.spec.length;
      if (rear >= 0) continue;
      for (const pe of [v.prevEdge, v.prevEdge2]) {
        if (pe < 0) break;
        const e = this.net.edge(pe);
        const pos = e.length + rear;
        if (pos < (this.tail[pe] as number)) {
          this.tail[pe] = pos;
          this.tailV[pe] = v.v;
        }
        if (pos >= 0) break;
        rear = pos;
      }
    }
  }

  private observeSpeeds(): void {
    const n = this.net.edges.length;
    for (let i = 0; i < n; i++) {
      const list = this.occ[i] as number[];
      const e = this.net.edge(i);
      if (list.length === 0) {
        this.router.observe(i, e.speedLimit, 0.05);
        continue;
      }
      let s = 0;
      for (const id of list) s += (this.vehicles[id] as Vehicle).v;
      this.router.observe(i, s / list.length, 0.25);
    }
  }

  // ================================================================== pose

  /** Body centre and heading from the front and rear axle points on the path. */
  private updatePose(v: Vehicle): void {
    const latM = v.lat * PARK_OFFSET;
    const f = this.tmp;
    const r = this.tmp2;
    this.net.pointAt(v.edge, v.s, f, latM);
    let rs = v.s - v.spec.length;
    let re = v.edge;
    if (rs < 0 && v.prevEdge >= 0) {
      re = v.prevEdge;
      rs += this.net.edge(re).length;
      if (rs < 0 && v.prevEdge2 >= 0) {
        re = v.prevEdge2;
        rs += this.net.edge(re).length;
      }
    }
    this.net.pointAt(re, rs, r, latM);
    let hx = f.x - r.x;
    let hz = f.z - r.z;
    const len = Math.hypot(hx, hz);
    if (len > 0.01) {
      hx /= len;
      hz /= len;
    } else {
      hx = f.hx;
      hz = f.hz;
    }
    v.x = (f.x + r.x) / 2;
    v.z = (f.z + r.z) / 2;
    v.hx = hx;
    v.hz = hz;
  }

  private snapPose(v: Vehicle): void {
    v.px = v.x;
    v.pz = v.z;
    v.phx = v.hx;
    v.phz = v.hz;
  }

  // ================================================================== stats

  private computeStats(demand: number): TrafficStats {
    const byKind = Object.fromEntries(VEHICLE_KINDS.map((k) => [k, 0])) as Record<VehicleKind, number>;
    let driving = 0;
    let parked = 0;
    let dwelling = 0;
    let waiting = 0;
    let speed = 0;
    let emergency = 0;
    let awaiting = 0;
    let delivering = 0;
    let riders = 0;
    for (const v of this.vehicles) {
      if (v.driver === 'coming') awaiting++;
      if (v.mission === 'deliver' && v.state === 'dwelling') delivering++;
      riders += v.passengers;
      if (v.state === 'driving') {
        driving++;
        byKind[v.kind]++;
        speed += v.v;
        if (v.v < 0.5) waiting++;
      } else if (v.state === 'parked') parked++;
      else dwelling++;
      if (v.siren) emergency++;
    }
    let reservations = 0;
    for (let i = 0; i < this.reserved.length; i++) reservations += this.reserved[i] as number;
    return {
      driving,
      parked,
      dwelling,
      waiting,
      avgSpeed: driving ? speed / driving : 0,
      byKind,
      target: Math.round(this.civilian * PEAK_SHARE * demand * this.density * this.conditions.demand),
      tripsCompleted: this.trips,
      avgTripSeconds: this.trips ? this.tripTimeSum / this.trips : 0,
      rescues: this.rescues,
      emergencyActive: emergency,
      awaitingDriver: awaiting,
      deliveriesActive: delivering,
      deliveriesDone: this.deliveries,
      busPassengers: riders,
      signals: this.signalList.length,
      reservations,
    };
  }
}

/** Share of the civilian fleet on the road at the busiest moment of a weekday. */
const PEAK_SHARE = 0.75;

/** Slot occupant marking a curb closed by roadworks. */
export const WORKS = -2;
/** Seconds a car waits for its driver before leaving anyway. */
const DRIVER_PATIENCE = 120;

/** Vehicles longer than this take two parking slots. */
const SLOT_FIT = 6.6;

function smooth01(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}
