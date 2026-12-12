/**
 * Phase 8C citizen identity, archetypes, schedules, analytical needs,
 * activity intents, and Phase 8F public-activity compatibility types.
 *
 * Pure simulation module: zero Three.js, renderer, or UI imports.
 */
import type { DestinationKind, OccupancyRole } from './types';

// ------------------------------------------------------------------ archetypes & core enums

export type CitizenArchetype =
  | 'resident_office'
  | 'resident_service'
  | 'resident_industrial'
  | 'student'
  | 'retiree'
  | 'child'
  | 'shopper_visitor'
  | 'tourist'
  | 'delivery_worker';

export const CITIZEN_ARCHETYPES: readonly CitizenArchetype[] = [
  'resident_office',
  'resident_service',
  'resident_industrial',
  'student',
  'retiree',
  'child',
  'shopper_visitor',
  'tourist',
  'delivery_worker',
] as const;

export const ARCHETYPE_LABEL: Readonly<Record<CitizenArchetype, string>> = {
  resident_office: 'Office workers',
  resident_service: 'Service & shop staff',
  resident_industrial: 'Industrial & shift',
  student: 'Students',
  retiree: 'Retirees',
  child: 'Children',
  shopper_visitor: 'Shoppers',
  tourist: 'Tourists',
  delivery_worker: 'Delivery workers',
};

export type ShiftKind = 'standard' | 'early' | 'late' | 'night' | 'none';
export type MobilityPref = 'walk' | 'transit' | 'car' | 'escorted';

/** Deterministic state-based Behavior LOD tiers (active operational LOD execution in Phase 8D). */
export type BehaviorLod = 0 | 1 | 2 | 3;

export type CitizenPresence = 'indoor' | 'outdoor' | 'in_vehicle';

export type CitizenActivity =
  | 'sleep'
  | 'rest_home'
  | 'commute'
  | 'work'
  | 'study'
  | 'shop'
  | 'browse'
  | 'eat'
  | 'walk_stroll'
  | 'socialize'
  | 'rest_outdoor'
  | 'visit'
  | 'park_visit'
  | 'playground'
  | 'deliver'
  | 'return_home';

// ------------------------------------------------------------------ Phase 8F event-category affinity hook

export type EventCategory =
  | 'music_entertainment'
  | 'food_social'
  | 'markets_exhibitions'
  | 'sports_fitness'
  | 'cultural_civic_religious'
  | 'family_children'
  | 'educational'
  | 'environmental_community'
  | 'special_interest'
  | 'seasonal_spectacular'
  | 'fundraising_support';

export const EVENT_CATEGORIES: readonly EventCategory[] = [
  'music_entertainment',
  'food_social',
  'markets_exhibitions',
  'sports_fitness',
  'cultural_civic_religious',
  'family_children',
  'educational',
  'environmental_community',
  'special_interest',
  'seasonal_spectacular',
  'fundraising_support',
] as const;

/**
 * Static archetype-to-event-category compatibility weights (0..1).
 * Exposed in Phase 8C for future Phase 8F event participation scoring.
 */
export const ARCHETYPE_EVENT_AFFINITY: Readonly<Record<CitizenArchetype, Readonly<Record<EventCategory, number>>>> = Object.freeze({
  resident_office: Object.freeze({
    music_entertainment: 0.85,
    food_social: 0.85,
    markets_exhibitions: 0.75,
    sports_fitness: 0.65,
    cultural_civic_religious: 0.7,
    family_children: 0.55,
    educational: 0.65,
    environmental_community: 0.6,
    special_interest: 0.7,
    seasonal_spectacular: 0.9,
    fundraising_support: 0.65,
  }),
  resident_service: Object.freeze({
    music_entertainment: 0.8,
    food_social: 0.85,
    markets_exhibitions: 0.8,
    sports_fitness: 0.55,
    cultural_civic_religious: 0.7,
    family_children: 0.6,
    educational: 0.5,
    environmental_community: 0.55,
    special_interest: 0.65,
    seasonal_spectacular: 0.85,
    fundraising_support: 0.6,
  }),
  resident_industrial: Object.freeze({
    music_entertainment: 0.7,
    food_social: 0.8,
    markets_exhibitions: 0.65,
    sports_fitness: 0.75,
    cultural_civic_religious: 0.65,
    family_children: 0.6,
    educational: 0.4,
    environmental_community: 0.5,
    special_interest: 0.75,
    seasonal_spectacular: 0.8,
    fundraising_support: 0.55,
  }),
  student: Object.freeze({
    music_entertainment: 0.9,
    food_social: 0.75,
    markets_exhibitions: 0.6,
    sports_fitness: 0.9,
    cultural_civic_religious: 0.65,
    family_children: 0.65,
    educational: 0.9,
    environmental_community: 0.75,
    special_interest: 0.85,
    seasonal_spectacular: 0.9,
    fundraising_support: 0.7,
  }),
  retiree: Object.freeze({
    music_entertainment: 0.65,
    food_social: 0.8,
    markets_exhibitions: 0.95,
    sports_fitness: 0.6,
    cultural_civic_religious: 0.9,
    family_children: 0.55,
    educational: 0.8,
    environmental_community: 0.85,
    special_interest: 0.7,
    seasonal_spectacular: 0.8,
    fundraising_support: 0.85,
  }),
  child: Object.freeze({
    music_entertainment: 0.5,
    food_social: 0.7,
    markets_exhibitions: 0.4,
    sports_fitness: 0.75,
    cultural_civic_religious: 0.6,
    family_children: 1.0,
    educational: 0.75,
    environmental_community: 0.55,
    special_interest: 0.5,
    seasonal_spectacular: 0.95,
    fundraising_support: 0.4,
  }),
  shopper_visitor: Object.freeze({
    music_entertainment: 0.75,
    food_social: 0.9,
    markets_exhibitions: 1.0,
    sports_fitness: 0.45,
    cultural_civic_religious: 0.65,
    family_children: 0.6,
    educational: 0.5,
    environmental_community: 0.5,
    special_interest: 0.75,
    seasonal_spectacular: 0.85,
    fundraising_support: 0.7,
  }),
  tourist: Object.freeze({
    music_entertainment: 0.95,
    food_social: 0.95,
    markets_exhibitions: 0.95,
    sports_fitness: 0.45,
    cultural_civic_religious: 0.95,
    family_children: 0.6,
    educational: 0.8,
    environmental_community: 0.5,
    special_interest: 0.7,
    seasonal_spectacular: 1.0,
    fundraising_support: 0.45,
  }),
  delivery_worker: Object.freeze({
    music_entertainment: 0.6,
    food_social: 0.75,
    markets_exhibitions: 0.6,
    sports_fitness: 0.65,
    cultural_civic_religious: 0.55,
    family_children: 0.5,
    educational: 0.35,
    environmental_community: 0.45,
    special_interest: 0.7,
    seasonal_spectacular: 0.75,
    fundraising_support: 0.5,
  }),
});

// ------------------------------------------------------------------ schedule & citizen record

export interface ScheduleBlock {
  readonly id: number;
  /** Nominal start hour in [0, 24). When startH > endH, wraps across midnight. */
  readonly startH: number;
  /** Nominal end hour in (0, 24]. */
  readonly endH: number;
  readonly activity: CitizenActivity;
  readonly fallback: CitizenActivity;
  /** Mandatory blocks (sleep, work, study, return home) cannot be overridden by leisure needs. */
  readonly mandatory: boolean;
  /** Explicit discretionary public-activity availability window for Phase 8C/8F. */
  readonly publicActivityEligible: boolean;
  /** Minimum stay duration in game hours. */
  readonly minDurationH: number;
  /** Maximum stay duration in game hours. */
  readonly maxDurationH: number;
}

/** Compact flat citizen record — 1:1 with resident Pedestrian (`pedId === id`). */
export interface CitizenRecord {
  readonly id: number;
  readonly pedId: number;
  readonly archetype: CitizenArchetype;
  readonly shift: ShiftKind;
  /** True for transient tourists anchored at a downtown/civic visitor hub rather than housing. */
  readonly isTransient: boolean;
  readonly householdId: number;
  readonly companionId: number;
  readonly homeBuildingId: number;
  readonly workBuildingId: number;
  readonly favoriteDestIds: readonly number[];
  /** Deterministic per-citizen stagger in [-0.667, +0.667] game hours (±40 min). */
  readonly scheduleOffsetH: number;
  readonly mobility: MobilityPref;
  readonly hasCarAccess: boolean;
  /** Immutable baseline solo walking speed (m/s). */
  readonly baseV0: number;
  /** 0..1 tolerance for staying outdoors in light rain. */
  readonly weatherTolerance: number;

  // --- Lightweight analytical needs (0 = satisfied, 1 = urgent), evolved in game hours
  hunger: number;
  restNeed: number;
  leisureNeed: number;
  errandNeed: number;
  lastNeedsAbsH: number;

  // --- Live behavioral & presence state (authoritative game-hour timestamps)
  lod: BehaviorLod;
  presence: CitizenPresence;
  /** True when the citizen is paused in a generic stationary outdoor hold (`PedState = 'held'`). */
  held: boolean;
  /** Current indoor building id (>= 0 iff presence === 'indoor', else -1). */
  currentBuildingId: number;
  /** Occupancy role under which the citizen is currently accounted in `currentBuildingId`. */
  currentOccupancyRole: OccupancyRole | null;
  /** Building id where this citizen currently holds a BuildingRegistry arrival reservation, or -1. */
  reservedBuildingId: number;
  currentActivity: CitizenActivity;
  currentBlockId: number;
  currentDestId: number;
  currentVenueId: number;
  activityStartAbsH: number;
  activityEndAbsH: number;
  nextDecisionAbsH: number;
  lastScheduleDay: number;
  completedBlocksMask: number;
  /** Monotonic per-citizen decision sequence for stateless hash RNG. */
  decisionSeq: number;
  /** Routine completion counters (diagnostics & timeScale invariance verification). */
  routinesCompleted: number;
  parkVisitsCompleted: number;
  socialOutingsCompleted: number;
}

/** Deterministic tactical output produced by ActivityPlanner for one citizen. */
export interface ActivityIntent {
  readonly citizenId: number;
  readonly activity: CitizenActivity;
  readonly mandatory: boolean;
  readonly blockId: number;
  readonly destId: number;
  readonly buildingId: number;
  readonly venueId: number;
  readonly targetKind: DestinationKind | 'home';
  /** Co-travelling household or companion citizen IDs (excluding `citizenId`). */
  readonly companionIds: readonly number[];
  /** Intended stay duration at destination in game hours. */
  readonly durationH: number;
  readonly fallbackUsed: boolean;
  readonly reason: string;
}

/** Phase 8F public-activity eligibility & social participation hook. */
export interface PublicActivityEligibility {
  readonly citizenId: number;
  readonly archetype: CitizenArchetype;
  readonly eligible: boolean;
  readonly discretionaryWindow: boolean;
  readonly householdId: number;
  readonly companionId: number;
  readonly availableCompanionIds: readonly number[];
  readonly eventAffinities: Readonly<Record<EventCategory, number>>;
}

/** Init spec passed from CitizenRegistry to PedestrianSystem for exact 1:1 resident binding. */
export interface CitizenPedInit {
  readonly id: number;
  readonly role: 'worker' | 'student' | 'retiree' | 'child';
  readonly household: number;
  readonly home: number;
  readonly work: number;
  readonly baseV0: number;
}

/** Summary telemetry snapshot exposed to Application.statsRows() and tests. */
export interface CityLifeStats {
  readonly totalCitizens: number;
  readonly indoor: number;
  readonly outdoor: number;
  readonly inVehicle: number;
  /** Citizen distribution across Behavior LOD tiers [LOD 0, LOD 1, LOD 2, LOD 3]. */
  readonly lodCounts: readonly [number, number, number, number];
  readonly byArchetype: Readonly<Record<CitizenArchetype, number>>;
  readonly byActivity: Readonly<Partial<Record<CitizenActivity, number>>>;
  readonly routinesCompleted: number;
  readonly parkVisitsCompleted: number;
  readonly socialOutingsCompleted: number;
  readonly activeReservations: number;
  readonly conservationOk: boolean;
}
