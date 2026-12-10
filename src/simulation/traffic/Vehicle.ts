/** Vehicle categories, their driving parameters and the per-vehicle state record. */

export type VehicleKind = 'car' | 'taxi' | 'bus' | 'truck' | 'police' | 'ambulance' | 'fire';
export const VEHICLE_KINDS: readonly VehicleKind[] = ['car', 'taxi', 'bus', 'truck', 'police', 'ambulance', 'fire'];

export const VEHICLE_LABEL: Record<VehicleKind, string> = {
  car: 'Car',
  taxi: 'Taxi',
  bus: 'Bus',
  truck: 'Truck',
  police: 'Police car',
  ambulance: 'Ambulance',
  fire: 'Fire engine',
};

/** Intelligent Driver Model parameters plus body size. */
export interface VehicleSpec {
  length: number;
  width: number;
  /** Desired speed, m/s. */
  v0: number;
  /** Maximum acceleration, m/s². */
  a: number;
  /** Comfortable deceleration, m/s². */
  b: number;
  /** Jam distance, m. */
  s0: number;
  /** Time headway, s. */
  T: number;
}

export const SPECS: Record<VehicleKind, VehicleSpec> = {
  car: { length: 4.4, width: 1.8, v0: 11, a: 1.6, b: 2.2, s0: 2, T: 1.2 },
  taxi: { length: 4.6, width: 1.8, v0: 11.5, a: 1.8, b: 2.4, s0: 2, T: 1.1 },
  bus: { length: 10.5, width: 2.5, v0: 9, a: 1.0, b: 1.8, s0: 2.5, T: 1.4 },
  truck: { length: 7.8, width: 2.4, v0: 9.5, a: 0.9, b: 1.8, s0: 2.5, T: 1.5 },
  police: { length: 4.8, width: 1.9, v0: 11.5, a: 2.0, b: 2.6, s0: 2, T: 1.1 },
  ambulance: { length: 6.2, width: 2.2, v0: 11.5, a: 1.6, b: 2.4, s0: 2, T: 1.2 },
  fire: { length: 9, width: 2.5, v0: 10.5, a: 1.1, b: 2.0, s0: 2.5, T: 1.3 },
};

export const isEmergency = (k: VehicleKind): boolean => k === 'police' || k === 'ambulance' || k === 'fire';

/** Speed multiplier while a siren is on. */
export const SIREN_BOOST = 1.35;

export type VehicleState = 'parked' | 'driving' | 'dwelling';

export type Mission = 'trip' | 'bus' | 'patrol' | 'respond' | 'return' | 'deliver';

/** Who is at the wheel of a private car: nobody yet, someone walking to it, or a driver aboard. */
export type DriverState = 'none' | 'coming' | 'aboard';

export interface TripPlan {
  /** Destination slot ids (already reserved). */
  slots: number[];
  name: string;
  mission: Mission;
  siren: boolean;
  /** Destination building id, or −1. */
  building: number;
}

export interface Vehicle {
  id: number;
  kind: VehicleKind;
  spec: VehicleSpec;
  /** sRGB body colour. */
  color: readonly [number, number, number];
  state: VehicleState;
  mission: Mission;

  // --- position on the network (valid while driving)
  edge: number;
  /** Front bumper position along `edge`. */
  s: number;
  v: number;
  acc: number;
  prevEdge: number;
  prevEdge2: number;
  route: number[];
  /** Index of `edge` in `route`. */
  ri: number;
  /** Bus routes repeat. */
  loop: boolean;
  /** Front position at which to stop on the final lane of the route. */
  destFront: number;
  /** Slot(s) reserved at the destination. */
  destSlots: number[];
  /** Slot(s) occupied while parked or dwelling. */
  slots: number[];

  // --- intersection reservation
  /** Turn edge granted but not yet entered, or -1. */
  granted: number;
  /** Turn edge whose reservation is held while crossing, or -1. */
  holding: number;
  /** Seconds spent (nearly) stopped while waiting at the current junction. */
  wait: number;
  /** Seconds stopped in a row, for the gridlock watchdog. */
  stopped: number;

  // --- lateral blend between the lane and the curb (0 = lane centre, 1 = parked)
  lat: number;
  departLane: number;
  departFront: number;

  // --- flags & timers
  siren: boolean;
  braking: boolean;
  /** Simulation time after which a parked vehicle may leave; dwell end for dwelling vehicles. */
  until: number;
  /** Slot to return to after an emergency call. */
  homeSlots: number[];
  /** Bus line index, or -1. */
  line: number;
  /** Index into the line's stop list of the next stop. */
  nextStop: number;
  tripStart: number;
  trips: number;
  /** Short destination description for the inspector. */
  destName: string;
  /** Body style for kinds with several models (cars), 0-based. */
  variant: number;
  /** Came to a full stop at a stop sign on the current lane. */
  stoppedAtLine: boolean;
  /** 0..1 how far the vehicle has pulled over for an emergency vehicle behind it. */
  yieldT: number;
  /** Turn indicator: −1 left, 0 off, 1 right. */
  blinker: number;
  /** A trip decided but not yet started (waiting for a gap to pull out). */
  plan: TripPlan | null;
  /** Building the current trip ends at, or −1. */
  destBuilding: number;
  /** Private cars: driver walking to the car / aboard. */
  driver: DriverState;
  /** Simulation time the driver was called. */
  driverSince: number;
  /** Buses: people on board. */
  passengers: number;
  /** Hazard lights (deliveries, roadworks vehicles). */
  hazard: boolean;

  // --- render state (world x/z of the body centre and heading), current and previous tick
  x: number;
  z: number;
  hx: number;
  hz: number;
  px: number;
  pz: number;
  phx: number;
  phz: number;
}

export function makeVehicle(id: number, kind: VehicleKind, color: readonly [number, number, number]): Vehicle {
  return {
    id,
    kind,
    spec: SPECS[kind],
    color,
    state: 'parked',
    mission: kind === 'bus' ? 'bus' : 'trip',
    edge: -1,
    s: 0,
    v: 0,
    acc: 0,
    prevEdge: -1,
    prevEdge2: -1,
    route: [],
    ri: 0,
    loop: false,
    destFront: 0,
    destSlots: [],
    slots: [],
    granted: -1,
    holding: -1,
    wait: 0,
    stopped: 0,
    lat: 0,
    departLane: -1,
    departFront: 0,
    siren: false,
    braking: false,
    until: 0,
    homeSlots: [],
    line: -1,
    nextStop: 0,
    tripStart: 0,
    trips: 0,
    destName: '',
    plan: null,
    destBuilding: -1,
    driver: 'none',
    driverSince: 0,
    passengers: 0,
    hazard: false,
    variant: 0,
    stoppedAtLine: false,
    yieldT: 0,
    blinker: 0,
    x: 0,
    z: 0,
    hx: 1,
    hz: 0,
    px: 0,
    pz: 0,
    phx: 1,
    phz: 0,
  };
}

/** Intelligent Driver Model acceleration. `gap` is bumper-to-bumper, `dv` = v − v_leader. */
export function idmAccel(spec: VehicleSpec, v: number, v0: number, gap: number, dv: number, headway = 1): number {
  const free = Math.max(-2, 1 - Math.pow(v / Math.max(0.1, v0), 4));
  if (!Number.isFinite(gap)) return spec.a * free;
  const sStar = spec.s0 + Math.max(0, v * spec.T * headway + (v * dv) / (2 * Math.sqrt(spec.a * spec.b)));
  const g = Math.max(gap, 0.05);
  return spec.a * (free - (sStar / g) * (sStar / g));
}
