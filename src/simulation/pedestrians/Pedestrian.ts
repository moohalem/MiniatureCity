/** Pedestrian record, roles, states and appearance tables. Plain data, no Three.js. */

export type PedState = 'inside' | 'walking' | 'waiting' | 'crossing' | 'shopping' | 'working' | 'resting' | 'socializing' | 'atStop' | 'riding' | 'attending' | 'held';
export const PED_STATES: readonly PedState[] = ['inside', 'walking', 'waiting', 'crossing', 'shopping', 'working', 'resting', 'socializing', 'atStop', 'riding', 'attending', 'held'];

/**
 * Pure predicate shared by PedestrianSystem's LOD 2 settled-outdoor fast path
 * and CityLifeSystem.checkLodConsistency(): true iff an outdoor pedestrian
 * (`building < 0 && ride < 0`) is settled in a stationary outdoor state.
 */
export function isSettledOutdoorPed(p: Pedestrian): boolean {
  return (
    p.building < 0 &&
    p.ride < 0 &&
    p.local === null &&
    p.v === 0 &&
    (p.state === 'resting' ||
      p.state === 'socializing' ||
      p.state === 'shopping' ||
      p.state === 'attending' ||
      p.state === 'held')
  );
}

/** Residents live in the city; staff are drivers, couriers and crews called up by traffic and events. */
export type Agent = 'resident' | 'driver' | 'courier' | 'crew';

export type PedRole = 'worker' | 'student' | 'retiree' | 'child';

/** Why someone is out: decides where they go and what they do there. */
export type Purpose = 'home' | 'work' | 'school' | 'shop' | 'park' | 'social' | 'lunch' | 'event' | 'job';

/** What happens at the end of the current route. */
export type Goal =
  | { kind: 'enter'; building: number }
  | { kind: 'seat'; seat: number }
  | { kind: 'spot'; spot: number }
  | { kind: 'browse'; building: number }
  /** Walk to a bus stop, ride from `stop` to `alight`, then carry on to `final`. */
  | { kind: 'bus'; stop: number; line: number; alight: number; final: Goal }
  /** Walk to a parked vehicle at the curb and get in (drivers, couriers going back). */
  | { kind: 'vehicle'; vehicle: number; slot: number }
  /** Visit a city event. */
  | { kind: 'event'; event: number };

/** A short straight move off the graph (into a door, onto a bench, to a place in a circle). */
export interface LocalMove {
  x: number;
  z: number;
  /** Facing once there. */
  hx: number;
  hz: number;
  then: 'enter' | 'sit' | 'stand' | 'path' | 'browse' | 'next' | 'wait' | 'board' | 'attend' | 'offstage' | 'work';
  speed: number;
  /** Ground height to arrive at (stepping on or off the curb). */
  y?: number;
  /** Move to make after this one (with then = 'next'). */
  next?: LocalMove;
}

/** Number of body models (see PedestrianView). */
export const PED_MODELS = 3;

export interface Pedestrian {
  id: number;
  role: PedRole;
  agent: Agent;
  /** Vehicle the person is riding in (bus passenger, driver), or −1. Riders are not drawn. */
  ride: number;
  /** Staff: vehicle or event they work for, or −1. */
  job: number;
  /** Start the next route from this node instead of where the person is (after leaving a bus or car). */
  fromNode: number;
  /** Event visited and the place taken there, or −1. */
  event: number;
  place: number;
  /** Carrying a parcel (couriers). */
  carry: boolean;
  household: number;
  home: number;
  /** Workplace or school building, or −1. */
  work: number;
  state: PedState;
  purpose: Purpose;
  /** Building the person is inside, or −1 when outdoors. */
  building: number;
  /** Simulation time when the current activity may end. */
  until: number;
  /** Game day of the last commute, lunch and day out. */
  workedDay: number;
  lunchDay: number;

  // --- route following (leaders and people on their own)
  path: number[];
  /** Cumulative route length at each path node. */
  cum: number[];
  /** Index into `path` of the node the current edge starts at. */
  pi: number;
  /** Distance travelled along the current edge from path[pi]. */
  s: number;
  /** Lateral offset in the edge's own normal frame. */
  lat: number;
  latPref: number;
  latAvoid: number;
  goal: Goal | null;
  local: LocalMove | null;
  /** Crossing being waited at or walked, or −1. */
  crossing: number;
  /** Counted on the crossing's roadway. */
  onRoad: boolean;
  /** Has the walk been decided for the current crossing? */
  crossOk: boolean;
  waitT: number;
  /** Seconds without progress, for the watchdog. */
  stuck: number;
  /** Seconds left of walking through other people (breaks queues that lock up at corners). */
  ghost: number;
  /**
   * Phase 8D.3a crossing authorization token (CityLife only, not hashed). Read only while this ped is a
   * unit leader (solo, or `slot === 0`); followers' copies are ignored until they are promoted.
   * Copied, never moved, by `PedestrianSystem.adoptUnitState`. Valid iff
   * `crossing.lastZeroTick < crossAuthTick` (see `PedestrianSystem.tokenValid`).
   */
  crossCr: number;
  /** Path index of the token's crossing edge in the unit's (shared) path array, or −1. */
  crossIdx: number;
  /** `PedestrianSystem.pedTick` at which `canStart(crossCr) === 0` granted the token, or −1. */
  crossAuthTick: number;

  // --- groups
  /** Group id, or −1. Slot 0 is the leader. */
  group: number;
  slot: number;
  /** Followers: distance along the leader's route. */
  progress: number;

  // --- activity places
  seat: number;
  spot: number;

  // --- motion
  v: number;
  /** Immutable baseline solo walking speed (m/s), established at creation. */
  readonly baseV0: number;
  /** Current effective desired walking speed (m/s), derived from `baseV0` and temporary group modifiers. */
  v0: number;
  x: number;
  z: number;
  y: number;
  hx: number;
  hz: number;
  px: number;
  pz: number;
  py: number;
  phx: number;
  phz: number;
  /** Gait phase (radians) and stride amplitude 0..1. */
  phase: number;
  pphase: number;
  amp: number;
  /** 0 standing … 1 seated. */
  sit: number;
  /** Talking gestures 0..1. */
  talk: number;
  umbrella: boolean;

  // --- look
  model: number;
  scale: number;
  top: number;
  bottom: number;
  skin: number;
  hair: number;

  trips: number;
}

export function makePedestrian(id: number, role: PedRole, household: number, home: number, baseV0 = 1.3): Pedestrian {
  return {
    id,
    role,
    agent: 'resident',
    ride: -1,
    job: -1,
    fromNode: -1,
    event: -1,
    place: -1,
    carry: false,
    household,
    home,
    work: -1,
    state: 'inside',
    purpose: 'home',
    building: home,
    until: 0,
    workedDay: -1,
    lunchDay: -1,
    path: [],
    cum: [],
    pi: 0,
    s: 0,
    lat: 0,
    latPref: 0,
    latAvoid: 0,
    goal: null,
    local: null,
    crossing: -1,
    onRoad: false,
    crossOk: false,
    waitT: 0,
    stuck: 0,
    ghost: 0,
    crossCr: -1,
    crossIdx: -1,
    crossAuthTick: -1,
    group: -1,
    slot: 0,
    progress: 0,
    seat: -1,
    spot: -1,
    v: 0,
    baseV0,
    v0: baseV0,
    x: 0,
    z: 0,
    y: 0,
    hx: 1,
    hz: 0,
    px: 0,
    pz: 0,
    py: 0,
    phx: 1,
    phz: 0,
    phase: 0,
    pphase: 0,
    amp: 0,
    sit: 0,
    talk: 0,
    umbrella: false,
    model: 0,
    scale: 1,
    top: 0,
    bottom: 0,
    skin: 0,
    hair: 0,
    trips: 0,
  };
}

/** Clothing and skin palettes (sRGB). */
export const TOPS: readonly (readonly [number, number, number])[] = [
  [0.85, 0.25, 0.22], [0.22, 0.4, 0.75], [0.95, 0.78, 0.3], [0.25, 0.6, 0.45], [0.92, 0.92, 0.9], [0.55, 0.3, 0.6],
  [0.95, 0.55, 0.25], [0.2, 0.22, 0.28], [0.5, 0.75, 0.85], [0.75, 0.15, 0.35], [0.6, 0.55, 0.45], [0.35, 0.5, 0.25],
];
export const BOTTOMS: readonly (readonly [number, number, number])[] = [
  [0.15, 0.2, 0.35], [0.2, 0.2, 0.22], [0.45, 0.38, 0.3], [0.3, 0.35, 0.45], [0.55, 0.5, 0.42], [0.12, 0.12, 0.14], [0.6, 0.25, 0.3],
];
export const SKINS: readonly (readonly [number, number, number])[] = [
  [0.96, 0.8, 0.68], [0.88, 0.68, 0.52], [0.72, 0.52, 0.38], [0.52, 0.36, 0.25], [0.36, 0.24, 0.17],
];
export const HAIRS: readonly (readonly [number, number, number])[] = [
  [0.1, 0.08, 0.07], [0.3, 0.2, 0.12], [0.55, 0.38, 0.2], [0.85, 0.7, 0.45], [0.7, 0.7, 0.7], [0.5, 0.18, 0.1],
];
