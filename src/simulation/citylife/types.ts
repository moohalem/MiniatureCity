/**
 * Shared pure-data types, enums, capability bitmasks, and read-only inspection
 * snapshots for Phase 8B City Life foundations (Building Functionality,
 * Destination Index, and Park/Plaza/School Venue Foundations).
 *
 * Pure simulation module: zero Three.js, renderer, or UI imports.
 */
import type { BuildingCategory, District } from '../../world/City';
import type { ScheduleDay } from '../Calendar';
import type { ClockView } from '../SimTime';

// ------------------------------------------------------------------ cultural calendar policy

/**
 * Approved cultural calendar profiles for future Phase 8F event scheduling.
 * - `'neutral'`: default culturally neutral city calendar (no Christian-specific events).
 * - `'muslim'`: optional opt-in pack (Ramadan activities, Ramadan bazaars,
 *   Eid al-Fitr gatherings, Eid al-Adha community activities, etc.).
 *
 * Phase 8B stores this policy boundary only; no event scheduler runs in 8B.
 */
export type CulturalCalendarProfile = 'neutral' | 'muslim';
export const DEFAULT_CULTURAL_CALENDAR_PROFILE: CulturalCalendarProfile = 'neutral';
export const SUPPORTED_CULTURAL_PROFILES: readonly CulturalCalendarProfile[] = ['neutral', 'muslim'] as const;

// ------------------------------------------------------------------ roles & subtypes

export type BuildingRole =
  | 'residential'
  | 'commercial'
  | 'office'
  | 'industrial'
  | 'civic'
  | 'educational'
  | 'healthcare'
  | 'emergency'
  | 'recreational'
  | 'unknown';

export type CommercialSubtype =
  | 'none'
  | 'bakery'
  | 'cafe'
  | 'restaurant'
  | 'grocery'
  | 'pharmacy'
  | 'retail'
  | 'service'
  | 'mixed_shopfront'
  | 'unknown';

export type OccupancyRole = 'resident' | 'worker' | 'student' | 'visitor';

// ------------------------------------------------------------------ activity bitmask

/** Power-of-two activity compatibility bits for O(1) destination filtering. */
export const ActivityBit = {
  NONE: 0,
  SLEEP: 1 << 0,
  REST_HOME: 1 << 1,
  WORK: 1 << 2,
  STUDY: 1 << 3,
  SHOP: 1 << 4,
  BROWSE: 1 << 5,
  EAT: 1 << 6,
  WALK_STROLL: 1 << 7,
  SOCIALIZE: 1 << 8,
  REST_OUTDOOR: 1 << 9,
  VISIT: 1 << 10,
  WAIT_TRANSIT: 1 << 11,
  ATTEND_EVENT: 1 << 12,
  SPORTS_RECREATION: 1 << 13,
  PLAYGROUND: 1 << 14,
  DELIVER_ORIGIN: 1 << 15,
  DELIVER_DEST: 1 << 16,
  COMMUNITY_GATHERING: 1 << 17,
} as const;

export type ActivityMask = number;

export const ACTIVITY_LABELS: readonly (readonly [number, string])[] = [
  [ActivityBit.SLEEP, 'Sleep'],
  [ActivityBit.REST_HOME, 'Home rest'],
  [ActivityBit.WORK, 'Work'],
  [ActivityBit.STUDY, 'Study'],
  [ActivityBit.SHOP, 'Shopping'],
  [ActivityBit.BROWSE, 'Browsing'],
  [ActivityBit.EAT, 'Dining'],
  [ActivityBit.WALK_STROLL, 'Walking'],
  [ActivityBit.SOCIALIZE, 'Socializing'],
  [ActivityBit.REST_OUTDOOR, 'Outdoor rest'],
  [ActivityBit.VISIT, 'Visiting'],
  [ActivityBit.WAIT_TRANSIT, 'Transit'],
  [ActivityBit.ATTEND_EVENT, 'Public events'],
  [ActivityBit.SPORTS_RECREATION, 'Sports & fitness'],
  [ActivityBit.PLAYGROUND, 'Playground'],
  [ActivityBit.DELIVER_ORIGIN, 'Freight origin'],
  [ActivityBit.DELIVER_DEST, 'Deliveries'],
  [ActivityBit.COMMUNITY_GATHERING, 'Community gatherings'],
];

// ------------------------------------------------------------------ operating schedules

/**
 * Operating hours for one day kind.
 * - `closed: true` => closed all day.
 * - `alwaysOpen: true` => open 24 hours.
 * - `openH < closeH` => standard daytime window `[openH, closeH)`.
 * - `openH > closeH` => overnight wrap window `hour >= openH || hour < closeH`.
 */
export interface OperatingWindow {
  readonly openH: number;
  readonly closeH: number;
  readonly alwaysOpen?: boolean;
  readonly closed?: boolean;
}

export type OperatingSchedule = Readonly<Record<ScheduleDay, OperatingWindow>>;

// ------------------------------------------------------------------ building profile

export interface BuildingCapacity {
  readonly residents: number;
  readonly workers: number;
  readonly students: number;
  readonly visitors: number;
  readonly total: number;
}

export interface BuildingProfile {
  readonly buildingId: number;
  readonly category: BuildingCategory | 'unknown';
  readonly district: District;
  readonly primaryRole: BuildingRole;
  readonly secondaryRoles: readonly BuildingRole[];
  readonly commercialSubtype: CommercialSubtype;
  readonly isMixedUse: boolean;
  readonly interiorRestricted: boolean;
  readonly destinationEligible: boolean;
  readonly activityMask: ActivityMask;
  readonly commercialActivityMask: ActivityMask;
  readonly schedule: OperatingSchedule;
  readonly commercialSchedule: OperatingSchedule | null;
  readonly capacity: BuildingCapacity;
  readonly baseAttraction: number;
  readonly acceptsDeliveries: boolean;
  readonly originatesDeliveries: boolean;
}

// ------------------------------------------------------------------ venue facilities & profiles

export const VenueFacilityBit = {
  NONE: 0,
  OPEN_LAWN: 1 << 0,
  STAGE: 1 << 1,
  AMPHITHEATER: 1 << 2,
  PICNIC_TABLES: 1 << 3,
  MARKET_AREA: 1 << 4,
  SPORTS_FIELD: 1 << 5,
  SPORTS_COURT: 1 << 6,
  PLAYGROUND: 1 << 7,
  WALKING_PATHS: 1 << 8,
  PUBLIC_SEATING: 1 << 9,
  OPEN_PLAZA: 1 << 10,
  FOOD_STALL_AREA: 1 << 11,
  PARKING_ACCESS: 1 << 12,
  LIGHTING: 1 << 13,
  POWER_ACCESS: 1 << 14,
  PUBLIC_TOILETS: 1 << 15,
} as const;

export type VenueFacilityMask = number;

export const VENUE_FACILITY_LABELS: readonly (readonly [number, string])[] = [
  [VenueFacilityBit.OPEN_LAWN, 'Open lawn'],
  [VenueFacilityBit.STAGE, 'Stage area'],
  [VenueFacilityBit.AMPHITHEATER, 'Amphitheater'],
  [VenueFacilityBit.PICNIC_TABLES, 'Picnic area'],
  [VenueFacilityBit.MARKET_AREA, 'Market area'],
  [VenueFacilityBit.SPORTS_FIELD, 'Sports field'],
  [VenueFacilityBit.SPORTS_COURT, 'Sports court'],
  [VenueFacilityBit.PLAYGROUND, 'Playground'],
  [VenueFacilityBit.WALKING_PATHS, 'Walking paths'],
  [VenueFacilityBit.PUBLIC_SEATING, 'Public seating'],
  [VenueFacilityBit.OPEN_PLAZA, 'Open plaza'],
  [VenueFacilityBit.FOOD_STALL_AREA, 'Food-stall area'],
  [VenueFacilityBit.PARKING_ACCESS, 'Parking / drop-off'],
  [VenueFacilityBit.LIGHTING, 'Lighting'],
  [VenueFacilityBit.POWER_ACCESS, 'Power access'],
  [VenueFacilityBit.PUBLIC_TOILETS, 'Public toilets'],
];

export type VenueArchetype =
  | 'central_park'
  | 'community_park'
  | 'neighborhood_park'
  | 'civic_plaza'
  | 'school_grounds';

export interface VenueRestrictions {
  readonly quietAfterH: number | null;
  readonly allowAmplifiedSound: boolean;
  readonly weekdayPublicAccessRestricted: boolean;
  readonly interiorRestricted: boolean;
  readonly notes: readonly string[];
}

export interface SchoolFacilityAvailability {
  readonly available: boolean;
  readonly eligibleOutdoorFacilities: VenueFacilityMask;
  readonly interiorPublicAccess: false;
  readonly reason:
    | 'available_weekend_community'
    | 'available_holiday_community'
    | 'available_policy_override'
    | 'weekday_school_restricted'
    | 'outside_public_hours'
    | 'no_eligible_outdoor_facility'
    | 'unreachable';
}

export interface VenueProfile {
  readonly venueId: number;
  readonly blockId: number;
  readonly buildingId: number; // Associated Town Hall / School building id, or -1 for parks
  readonly name: string;
  readonly archetype: VenueArchetype;
  readonly x: number;
  readonly z: number;
  readonly totalAreaM2: number;
  readonly usableAreaM2: number;
  readonly facilities: VenueFacilityMask;
  readonly supportedActivities: ActivityMask;
  readonly maxGatheringCapacity: number;
  readonly seatCount: number;
  readonly spotCount: number;
  readonly nearbyParkingSlots: number;
  readonly lampCount: number;
  readonly publicSchedule: OperatingSchedule;
  readonly entryNodeIds: readonly number[];
  readonly reachable: boolean;
  readonly baseAttraction: number;
  readonly restrictions: VenueRestrictions;
}

// ------------------------------------------------------------------ destinations

export type DestinationKind =
  | 'home'
  | 'office'
  | 'industrial'
  | 'service_station'
  | 'school'
  | 'shop_retail'
  | 'restaurant_cafe'
  | 'grocery_market'
  | 'civic'
  | 'park'
  | 'plaza'
  | 'school_grounds'
  | 'transit_stop';

export interface DestinationRecord {
  readonly destId: number;
  readonly kind: DestinationKind;
  readonly label: string;
  readonly blockId: number;
  readonly buildingId: number; // -1 if venue or transit stop
  readonly venueId: number; // -1 if building or transit stop
  readonly slotId: number; // Bus slot id for transit_stop, else -1
  readonly nodeId: number; // Reachable PedNetwork node, or -1
  readonly x: number;
  readonly z: number;
  readonly activityMask: ActivityMask;
  readonly facilityMask: VenueFacilityMask;
  readonly baseAttraction: number;
  readonly capacity: number;
  /** True when this record represents the commercial ground floor of a mixed-use building. */
  readonly commercialSubEntry: boolean;
}

export const MAX_DESTINATION_RESULTS = 12;

export interface DestinationQuery {
  readonly x: number;
  readonly z: number;
  readonly activityMask: ActivityMask;
  readonly maxRadius?: number;
  readonly limit?: number;
  readonly requiredFacilities?: VenueFacilityMask;
  readonly requireOpen?: boolean;
  readonly requireCapacity?: boolean;
  readonly reachableOnly?: boolean;
  readonly excludeBuildingId?: number;
  readonly kinds?: readonly DestinationKind[];
  /** Explicit override allowing weekday public access to eligible outdoor school grounds. */
  readonly allowWeekdaySchoolGrounds?: boolean;
}

export interface DestinationCandidate {
  readonly destId: number;
  readonly score: number;
  readonly distance: number;
  readonly destination: DestinationRecord;
}

/** Pre-allocated zero-allocation query result buffer for hot-path callers. */
export interface DestinationQueryBuffer {
  readonly destIds: Int32Array;
  readonly scores: Float64Array;
  readonly distances: Float64Array;
  count: number;
}

// ------------------------------------------------------------------ occupancy & inspection

export interface OccupancyBreakdown {
  readonly residents: number;
  readonly workers: number;
  readonly students: number;
  readonly visitors: number;
  readonly total: number;
}

/**
 * Explicit accounting snapshot distinguishing registered capacity, recorded
 * indoor occupancy, pending arrivals, and live pedestrian entities.
 * Note: Total population conservation awaits Phase 8C CitizenRegistry.
 */
export interface OccupancyAccountingSummary {
  readonly registeredCapacity: number;
  readonly recordedIndoor: number;
  readonly pendingArrivals: number;
  readonly visitsTodayTotal: number;
  readonly activePedestriansTotal: number;
  readonly activePedestriansIndoor: number;
  readonly activePedestriansOutdoor: number;
  readonly activePedestriansInVehicles: number;
  readonly capacityClampedCount: number;
}

export interface BuildingInspection {
  readonly buildingId: number;
  readonly category: BuildingCategory | 'unknown';
  readonly commercialSubtype: CommercialSubtype;
  readonly primaryRole: BuildingRole;
  readonly secondaryRoles: readonly BuildingRole[];
  readonly isMixedUse: boolean;
  readonly interiorRestricted: boolean;
  readonly destinationEligible: boolean;
  readonly isOpen: boolean;
  readonly isCommercialOpen: boolean;
  readonly scheduleSummary: string;
  readonly commercialScheduleSummary: string | null;
  readonly capacity: BuildingCapacity;
  readonly occupancy: OccupancyBreakdown;
  readonly pendingArrivals: number;
  readonly visitsToday: number;
  readonly deliveryPending: number;
  readonly supportedActivities: readonly string[];
  readonly venue: {
    readonly name: string;
    readonly archetype: VenueArchetype;
    readonly facilities: readonly string[];
    readonly maxGatheringCapacity: number;
    readonly reachable: boolean;
    readonly publicAccessNow: boolean;
    readonly accessNote: string;
    readonly restrictions: readonly string[];
  } | null;
}

export interface ClockContext {
  readonly clock: ClockView;
}

// ------------------------------------------------------------------ spatial & location snapshots (Phase 8D.1)

/** Reusable, zero-allocation overflow metadata for `PedestrianSystem.queryPedestriansInRadius`. */
export interface SpatialQueryMeta {
  /** Total matching outdoor pedestrians within the queried radius (including any beyond `outIds.length`). */
  totalMatched: number;
  /** True when `totalMatched > outIds.length` and results were truncated to the nearest `outIds.length` matches. */
  truncated: boolean;
}

export function createSpatialQueryMeta(): SpatialQueryMeta {
  return { totalMatched: 0, truncated: false };
}

/** Reusable, zero-allocation snapshot of one pedestrian's world and graph location. */
export interface PedestrianLocationSnapshot {
  pedId: number;
  x: number;
  y: number;
  z: number;
  hx: number;
  hz: number;
  /** Building id if indoors, else -1. */
  buildingId: number;
  /** Vehicle id if riding in a vehicle, else -1. */
  rideVehicleId: number;
  /** Current PedNetwork edge id when walking along a path edge, else -1. */
  edgeId: number;
  /** Current/nearest PedNetwork node id (door node when indoors, path/seat/spot node outdoors), else -1. */
  nodeId: number;
  /** Active crossing id when approaching or on a crossing, else -1. */
  crossingId: number;
  outdoor: boolean;
  onRoad: boolean;
  speed: number;
  state: string;
}

export function createPedestrianLocationSnapshot(): PedestrianLocationSnapshot {
  return {
    pedId: -1,
    x: 0,
    y: 0,
    z: 0,
    hx: 1,
    hz: 0,
    buildingId: -1,
    rideVehicleId: -1,
    edgeId: -1,
    nodeId: -1,
    crossingId: -1,
    outdoor: false,
    onRoad: false,
    speed: 0,
    state: 'inside',
  };
}

// ------------------------------------------------------------------ lifecycle sink & LOD diagnostics (Phase 8D.2)

export type TripAbortReason =
  | 'route_failed'
  | 'bus_fallback'
  | 'external_hold'
  | 'watchdog_fallback';

export type SettledOutdoorState = 'resting' | 'socializing' | 'shopping' | 'attending';

/**
 * Complete operational-to-tactical pedestrian lifecycle sink.
 * Each callback fires strictly once per actual physical or settled-state transition;
 * bulk clock-jump reconciliation never emits synthetic physical callbacks.
 */
export interface PedestrianLifecycleSink {
  onCitizenExitedBuilding(pedId: number, prevBuildingId: number): void;
  onCitizenEnteredBuilding(pedId: number, buildingId: number): void;
  onCitizenArrivedOutdoor(pedId: number, state: SettledOutdoorState): void;
  onCitizenDepartedOutdoor(pedId: number): void;
  onCitizenBoardedBus(pedId: number, busId: number): void;
  onCitizenAlightedBus(pedId: number): void;
  onCitizenTripAborted(pedId: number, reason: TripAbortReason): void;
  onCitizenHoldChanged(pedId: number, held: boolean): void;
}

/** One diagnostic mismatch reported by read-only `CityLifeSystem.checkLodConsistency()`. */
export interface LodMismatch {
  readonly citizenId: number;
  readonly recordedLod: number;
  readonly expectedLod: number;
  readonly presence: string;
  readonly activity: string;
  readonly pedBuilding: number;
  readonly pedRide: number;
  readonly pedState: string;
  readonly reason: string;
}

/** Read-only diagnostic report returned by `CityLifeSystem.checkLodConsistency()`. */
export interface LodConsistencyReport {
  readonly ok: boolean;
  readonly mismatches: readonly LodMismatch[];
  readonly lodCounts: readonly [number, number, number, number];
}
