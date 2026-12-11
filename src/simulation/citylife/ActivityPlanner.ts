/**
 * Deterministic tactical activity planner (Phase 8C).
 *
 * - Evaluates citizen schedule blocks, lightweight analytical needs, weather,
 *   building operating hours, venue capacities, favorite destinations, and
 *   household/companion availability to produce an `ActivityIntent`.
 * - Uses stateless per-citizen hash RNG (`hashInt(seedHash ^ citizenId ^ decisionSeq ^ salt)`)
 *   so one citizen's decision NEVER perturbs another citizen's random stream.
 * - Zero per-call scratch array allocations via reused `DestinationQueryBuffer`.
 * - Reuses Phase 8B `BuildingRegistry`, `DestinationIndex`, and `ParkVenueProfiles`
 *   (including the weekend/holiday school-grounds policy and restricted school interiors).
 *
 * Pure simulation module: zero Three.js imports.
 */
import { hashInt, hashString } from '../../core/Random';
import type { Building, City } from '../../world/City';
import type { ClockView } from '../SimTime';
import type { BuildingRegistry } from './BuildingRegistry';
import type { DestinationIndex } from './DestinationIndex';
import type {
  ActivityMask,
  DestinationKind,
  DestinationQueryBuffer,
  DestinationRecord,
  VenueFacilityMask,
} from './types';
import { ActivityBit, VenueFacilityBit } from './types';
import type {
  ActivityIntent,
  CitizenActivity,
  CitizenRecord,
  PublicActivityEligibility,
  ScheduleBlock,
} from './CitizenTypes';
import { ARCHETYPE_EVENT_AFFINITY } from './CitizenTypes';
import { remainingBlockHours, resolveScheduleBlock } from './ScheduleTemplates';

export interface PlannerEnvironment {
  readonly rain: number;
  readonly daylight: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Stateless per-citizen deterministic PRNG in [0, 1). Order-independent across citizens. */
export function citizenDecisionHash(seedHash: number, citizenId: number, decisionSeq: number, salt: number): number {
  const h = hashInt(
    seedHash ^
      Math.imul(citizenId + 1, 0x9e3779b1) ^
      Math.imul(decisionSeq + 1, 0x85ebca6b) ^
      Math.imul(salt + 1, 0xc2b2ae35),
  );
  return (h >>> 0) / 0x100000000;
}

/**
 * Evolve a citizen's 4 lightweight analytical needs strictly in authoritative game hours.
 * Never depends on wall-clock time or `timeScale`.
 */
export function evolveCitizenNeeds(c: CitizenRecord, absHour: number): void {
  const dtH = absHour - c.lastNeedsAbsH;
  c.lastNeedsAbsH = absHour;
  if (dtH <= 0 || dtH > 48) return;

  switch (c.currentActivity) {
    case 'sleep':
      c.restNeed = clamp01(c.restNeed - 0.15 * dtH);
      c.hunger = clamp01(c.hunger + 0.06 * dtH);
      c.leisureNeed = clamp01(c.leisureNeed + 0.02 * dtH);
      c.errandNeed = clamp01(c.errandNeed + 0.01 * dtH);
      break;
    case 'rest_home':
      c.restNeed = clamp01(c.restNeed - 0.08 * dtH);
      c.hunger = clamp01(c.hunger + 0.08 * dtH);
      c.leisureNeed = clamp01(c.leisureNeed + 0.04 * dtH);
      c.errandNeed = clamp01(c.errandNeed + 0.03 * dtH);
      break;
    case 'eat':
      c.hunger = clamp01(c.hunger - 0.85 * dtH);
      c.restNeed = clamp01(c.restNeed - 0.04 * dtH);
      c.leisureNeed = clamp01(c.leisureNeed - 0.1 * dtH);
      break;
    case 'shop':
    case 'browse':
      c.errandNeed = clamp01(c.errandNeed - 0.7 * dtH);
      c.hunger = clamp01(c.hunger + 0.12 * dtH);
      c.restNeed = clamp01(c.restNeed + 0.06 * dtH);
      break;
    case 'park_visit':
    case 'socialize':
    case 'playground':
    case 'rest_outdoor':
    case 'walk_stroll':
    case 'visit':
      c.leisureNeed = clamp01(c.leisureNeed - 0.6 * dtH);
      c.restNeed = clamp01(c.restNeed - 0.05 * dtH);
      c.hunger = clamp01(c.hunger + 0.12 * dtH);
      break;
    default:
      // work, study, deliver, commute, return_home
      c.hunger = clamp01(c.hunger + 0.14 * dtH);
      c.restNeed = clamp01(c.restNeed + 0.07 * dtH);
      c.leisureNeed = clamp01(c.leisureNeed + 0.06 * dtH);
      c.errandNeed = clamp01(c.errandNeed + 0.04 * dtH);
      break;
  }
}

function activityQuerySpec(activity: CitizenActivity): {
  mask: ActivityMask;
  facilities: VenueFacilityMask;
  kinds?: readonly DestinationKind[];
  radius: number;
} {
  switch (activity) {
    case 'eat':
      return { mask: ActivityBit.EAT, facilities: VenueFacilityBit.NONE, radius: 280 };
    case 'shop':
      return { mask: ActivityBit.SHOP, facilities: VenueFacilityBit.NONE, radius: 320 };
    case 'browse':
      return { mask: ActivityBit.BROWSE | ActivityBit.SHOP, facilities: VenueFacilityBit.NONE, radius: 320 };
    case 'park_visit':
    case 'rest_outdoor':
    case 'walk_stroll':
      return {
        mask: ActivityBit.REST_OUTDOOR | ActivityBit.WALK_STROLL | ActivityBit.SPORTS_RECREATION,
        facilities: VenueFacilityBit.NONE,
        kinds: ['park', 'plaza', 'school_grounds'],
        radius: 340,
      };
    case 'playground':
      return {
        mask: ActivityBit.PLAYGROUND | ActivityBit.REST_OUTDOOR,
        facilities: VenueFacilityBit.PLAYGROUND,
        kinds: ['park', 'school_grounds'],
        radius: 420,
      };
    case 'socialize':
      return {
        mask: ActivityBit.SOCIALIZE | ActivityBit.REST_OUTDOOR,
        facilities: VenueFacilityBit.NONE,
        kinds: ['park', 'plaza', 'restaurant_cafe'],
        radius: 360,
      };
    case 'visit':
      return {
        mask: ActivityBit.VISIT | ActivityBit.SOCIALIZE | ActivityBit.REST_OUTDOOR,
        facilities: VenueFacilityBit.NONE,
        kinds: ['plaza', 'park', 'civic', 'restaurant_cafe', 'shop_retail'],
        radius: 460,
      };
    default:
      return { mask: ActivityBit.REST_OUTDOOR, facilities: VenueFacilityBit.NONE, radius: 320 };
  }
}

export class ActivityPlanner {
  readonly seedHash: number;
  private readonly favScores = new Float64Array(12);

  constructor(
    private readonly city: City,
    private readonly registry: BuildingRegistry,
    private readonly destIndex: DestinationIndex,
  ) {
    this.seedHash = hashString(`citylife-plan:${city.seed}`);
  }

  /**
   * Evaluate Phase 8F public-activity eligibility & social companion availability
   * for `c` at `clock`. Pure, read-only, deterministic.
   */
  evaluatePublicActivityEligibility(
    c: CitizenRecord,
    clock: ClockView,
    citizens: readonly CitizenRecord[],
    households: readonly (readonly number[])[],
  ): PublicActivityEligibility {
    const block = resolveScheduleBlock(c.archetype, c.shift, clock.dayKind, clock.hour, c.scheduleOffsetH);
    const discretionaryWindow = !block.mandatory && block.publicActivityEligible;
    const eligible = discretionaryWindow && c.presence !== 'in_vehicle';
    const availableCompanions: number[] = [];

    if (eligible) {
      if (c.companionId >= 0 && c.companionId < citizens.length) {
        const friend = citizens[c.companionId] as CitizenRecord;
        if (this.isCompanionAvailable(c, friend, clock)) availableCompanions.push(friend.id);
      }
      if (c.householdId >= 0 && c.householdId < households.length) {
        const hh = households[c.householdId] as readonly number[];
        for (let i = 0; i < hh.length; i++) {
          const mid = hh[i] as number;
          if (mid === c.id || availableCompanions.includes(mid)) continue;
          const m = citizens[mid] as CitizenRecord;
          if (this.isCompanionAvailable(c, m, clock)) availableCompanions.push(m.id);
        }
      }
    }

    return {
      citizenId: c.id,
      archetype: c.archetype,
      eligible,
      discretionaryWindow,
      householdId: c.householdId,
      companionId: c.companionId,
      availableCompanionIds: availableCompanions,
      eventAffinities: ARCHETYPE_EVENT_AFFINITY[c.archetype],
    };
  }

  private isCompanionAvailable(lead: CitizenRecord, other: CitizenRecord, clock: ClockView): boolean {
    if (other.id === lead.id) return false;
    if (other.presence !== 'indoor' || other.currentBuildingId !== lead.currentBuildingId) return false;
    const b = resolveScheduleBlock(other.archetype, other.shift, clock.dayKind, clock.hour, other.scheduleOffsetH);
    if (b.mandatory && other.archetype !== 'child') return false;
    if (other.archetype === 'child' && (clock.hour < 8.5 || clock.hour >= 19.0)) return false;
    return b.publicActivityEligible || other.currentActivity === 'rest_home';
  }

  /**
   * Plan the next deterministic `ActivityIntent` for citizen `c`.
   * Reuses caller-provided `queryBuf` for zero-allocation spatial lookups.
   */
  planNextActivity(
    c: CitizenRecord,
    clock: ClockView,
    env: PlannerEnvironment,
    citizens: readonly CitizenRecord[],
    households: readonly (readonly number[])[],
    queryBuf: DestinationQueryBuffer,
  ): ActivityIntent {
    evolveCitizenNeeds(c, clock.absHour);

    // Reset daily completion mask on authoritative day rollover
    if (c.lastScheduleDay !== clock.day) {
      c.lastScheduleDay = clock.day;
      c.completedBlocksMask = 0;
    }

    const block = resolveScheduleBlock(c.archetype, c.shift, clock.dayKind, clock.hour, c.scheduleOffsetH);
    const remH = remainingBlockHours(block, clock.hour, c.scheduleOffsetH);
    const seq = c.decisionSeq++;

    // Edge case: missed activity window (< minDurationH remaining) -> skip gracefully
    const missedWindow = remH < block.minDurationH * 0.6 && !block.mandatory;
    if (missedWindow) {
      c.completedBlocksMask |= 1 << block.id;
      return this.makeHomeIntent(c, block, 'rest_home', Math.max(0.25, remH), true, 'missed_window');
    }

    // Clamp planned stay duration cleanly to remaining schedule window (timeScale invariant!)
    const rDur = citizenDecisionHash(this.seedHash, c.id, seq, 1);
    const desiredDur = block.minDurationH + rDur * (block.maxDurationH - block.minDurationH);
    const durationH = Math.max(0.2, Math.min(desiredDur, Math.max(0.25, remH)));

    // --- 1. Mandatory schedule blocks (never overridden by leisure needs)
    if (block.mandatory) {
      if (block.activity === 'sleep' || block.activity === 'rest_home' || block.activity === 'return_home') {
        return this.makeHomeIntent(c, block, block.activity === 'sleep' ? 'sleep' : 'rest_home', durationH, false, 'mandatory_home');
      }
      if (block.activity === 'work' || block.activity === 'study' || block.activity === 'deliver') {
        return this.planMandatoryWorkOrStudy(c, block, clock, durationH);
      }
    }

    // --- 2. Discretionary schedule blocks (influenced by needs, weather & favorites)
    let chosenActivity = this.chooseDiscretionaryActivity(c, block, env, seq);

    // Home rest / late evening stay-at-home / workplace lunch canteen stay
    if (chosenActivity === 'rest_home' || chosenActivity === 'sleep') {
      return this.makeHomeIntent(c, block, chosenActivity, durationH, false, 'discretionary_home');
    }
    if (chosenActivity === 'work' && c.workBuildingId >= 0) {
      return {
        citizenId: c.id,
        activity: 'work',
        mandatory: false,
        blockId: block.id,
        destId: -1,
        buildingId: c.workBuildingId,
        venueId: -1,
        targetKind: 'office',
        companionIds: [],
        durationH,
        fallbackUsed: false,
        reason: 'workplace_lunch_in',
      };
    }

    // Children do not wander solo far from home unless escorted or going to a nearby park/playground
    const companions = this.selectCompanions(c, chosenActivity, clock, citizens, households, seq);
    if (c.archetype === 'child' && companions.length === 0 && clock.hour >= 18.0) {
      return this.makeHomeIntent(c, block, 'rest_home', durationH, true, 'child_evening_home');
    }

    // Primary destination search via Phase 8B DestinationIndex
    const primary = this.selectDestinationFor(c, chosenActivity, clock, queryBuf, seq);
    if (primary) {
      return {
        citizenId: c.id,
        activity: chosenActivity,
        mandatory: false,
        blockId: block.id,
        destId: primary.destId,
        buildingId: primary.buildingId,
        venueId: primary.venueId,
        targetKind: primary.kind,
        companionIds: companions,
        durationH,
        fallbackUsed: false,
        reason: 'discretionary_selected',
      };
    }

    // Fallback activity when primary venues are closed or full
    const fbAct = block.fallback;
    if (fbAct !== chosenActivity && fbAct !== 'rest_home' && fbAct !== 'sleep') {
      const fbDest = this.selectDestinationFor(c, fbAct, clock, queryBuf, seq + 17);
      if (fbDest) {
        return {
          citizenId: c.id,
          activity: fbAct,
          mandatory: false,
          blockId: block.id,
          destId: fbDest.destId,
          buildingId: fbDest.buildingId,
          venueId: fbDest.venueId,
          targetKind: fbDest.kind,
          companionIds: companions,
          durationH,
          fallbackUsed: true,
          reason: 'venue_unavailable_fallback',
        };
      }
    }

    // Final safe fallback: return / rest at home anchor (never stranded!)
    return this.makeHomeIntent(c, block, 'rest_home', Math.min(durationH, 0.75), true, 'all_venues_unavailable');
  }

  private planMandatoryWorkOrStudy(
    c: CitizenRecord,
    block: ScheduleBlock,
    clock: ClockView,
    durationH: number,
  ): ActivityIntent {
    const workId = c.workBuildingId;
    if (workId < 0) {
      return this.makeHomeIntent(c, block, 'rest_home', durationH, true, 'no_workplace_assigned');
    }

    // Check workplace operating status (allow arriving up to 0.5h before opening, or night shift at 24/7 sites)
    const openNow = this.registry.isOpen(workId, clock);
    const soonClock: ClockView = openNow
      ? clock
      : {
          absHour: clock.absHour + 0.5,
          hour: (clock.hour + 0.5) % 24,
          day: clock.day,
          dayOfWeek: clock.dayOfWeek,
          dayKind: clock.dayKind,
          timeScale: clock.timeScale,
        };
    const openSoon = openNow || this.registry.isOpen(workId, soonClock);
    const alreadyThere = c.presence === 'indoor' && c.currentBuildingId === workId;
    const role = c.archetype === 'student' || c.archetype === 'child' ? 'student' : 'worker';
    const hasRoom = alreadyThere || this.registry.hasCapacity(workId, role, 1);

    if (openSoon && hasRoom) {
      const targetKind: DestinationKind =
        c.archetype === 'student' || c.archetype === 'child' ? 'school' : 'office';
      return {
        citizenId: c.id,
        activity: block.activity,
        mandatory: true,
        blockId: block.id,
        destId: -1,
        buildingId: workId,
        venueId: -1,
        targetKind,
        companionIds: [],
        durationH,
        fallbackUsed: false,
        reason: alreadyThere ? 'stay_at_work' : 'commute_work_or_school',
      };
    }

    return this.makeHomeIntent(c, block, 'rest_home', Math.min(durationH, 1.0), true, 'workplace_closed_or_full');
  }

  private chooseDiscretionaryActivity(
    c: CitizenRecord,
    block: ScheduleBlock,
    env: PlannerEnvironment,
    seq: number,
  ): CitizenActivity {
    let act = block.activity;
    const r = citizenDecisionHash(this.seedHash, c.id, seq, 2);

    // Analytical needs gently steer discretionary blocks without overriding mandatory blocks
    if (c.restNeed > 0.85) return 'rest_home';
    if (act === 'rest_home') {
      if (c.hunger > 0.72 && r < 0.55) act = 'eat';
      else if (c.leisureNeed > 0.58 && env.rain < 0.3 && r < 0.45) act = 'park_visit';
      else if (c.errandNeed > 0.68 && r < 0.4) act = 'shop';
      else return 'rest_home';
    } else if (c.hunger > 0.78 && act !== 'eat' && r < 0.5) {
      act = 'eat';
    } else if (c.errandNeed > 0.75 && act !== 'shop' && r < 0.4) {
      act = 'shop';
    } else if (c.leisureNeed > 0.65 && env.rain < 0.25 && r < 0.35) {
      act = c.archetype === 'child' ? 'playground' : 'park_visit';
    }

    // Weather sensitivity: rain shifts outdoor park/playground/socialize toward indoor venues
    const isOutdoorAct =
      act === 'park_visit' || act === 'playground' || act === 'rest_outdoor' || act === 'walk_stroll' || act === 'socialize';
    if (isOutdoorAct && env.rain > 0.35) {
      const rRain = citizenDecisionHash(this.seedHash, c.id, seq, 3);
      if (rRain > c.weatherTolerance) {
        return rRain > 0.7 ? 'rest_home' : c.hunger > 0.45 ? 'eat' : 'shop';
      }
    }

    // Office workers split midday lunch realistically: ~40% eat in at the workplace canteen, ~60% head out to cafés or parks
    if (act === 'eat' && c.archetype === 'resident_office' && c.presence === 'indoor' && c.currentBuildingId === c.workBuildingId) {
      if (r < 0.4) return 'work';
      if (env.rain < 0.2 && r > 0.78) return 'park_visit';
      return 'eat';
    }

    // Retirees & homebound discretionary citizens do not all leave simultaneously when needs are already satisfied
    if (
      c.presence === 'indoor' &&
      c.currentBuildingId === c.homeBuildingId &&
      (act === 'shop' || act === 'park_visit' || act === 'socialize' || act === 'browse') &&
      c.leisureNeed < 0.45 &&
      c.errandNeed < 0.45 &&
      r < 0.3
    ) {
      return 'rest_home';
    }

    // Retirees frequently socialize on park benches / civic plazas in fair weather
    if (act === 'park_visit' && c.archetype === 'retiree' && r > 0.55) {
      return 'socialize';
    }

    return act;
  }

  private selectCompanions(
    c: CitizenRecord,
    activity: CitizenActivity,
    clock: ClockView,
    citizens: readonly CitizenRecord[],
    households: readonly (readonly number[])[],
    seq: number,
  ): readonly number[] {
    const socialEligible =
      activity === 'park_visit' ||
      activity === 'playground' ||
      activity === 'socialize' ||
      activity === 'eat' ||
      activity === 'shop';
    if (!socialEligible || c.presence !== 'indoor') return [];

    // Keep plenty of independent solo trips: ~45% chance to form a household or friend outing
    const roll = citizenDecisionHash(this.seedHash, c.id, seq, 4);
    if (roll > 0.45) return [];

    const out: number[] = [];

    // 1. Household outing (e.g., family afternoon park/playground/shop trip)
    if (c.householdId >= 0 && c.householdId < households.length) {
      const hh = households[c.householdId] as readonly number[];
      for (let i = 0; i < hh.length && out.length < 3; i++) {
        const mid = hh[i] as number;
        if (mid === c.id) continue;
        const m = citizens[mid] as CitizenRecord;
        if (this.isCompanionAvailable(c, m, clock)) out.push(m.id);
      }
    }

    // 2. Paired companion meetup (e.g., retirees meeting at park/plaza, friends at café)
    if (out.length === 0 && c.companionId >= 0 && c.companionId < citizens.length) {
      const friend = citizens[c.companionId] as CitizenRecord;
      if (this.isCompanionAvailable(c, friend, clock)) out.push(friend.id);
    }

    return out;
  }

  private selectDestinationFor(
    c: CitizenRecord,
    activity: CitizenActivity,
    clock: ClockView,
    queryBuf: DestinationQueryBuffer,
    seq: number,
  ): DestinationRecord | null {
    const originBld = c.currentBuildingId >= 0 ? c.currentBuildingId : c.homeBuildingId;
    const b = this.city.buildings[originBld] as Building | undefined;
    const ox = b ? b.door.x : 0;
    const oz = b ? b.door.z : 0;
    const spec = activityQuerySpec(activity);

    const n = this.destIndex.queryInto(
      {
        x: ox,
        z: oz,
        activityMask: spec.mask,
        requiredFacilities: spec.facilities,
        kinds: spec.kinds,
        maxRadius: spec.radius,
        limit: 10,
        requireOpen: true,
        requireCapacity: true,
        reachableOnly: true,
        excludeBuildingId: c.currentBuildingId,
      },
      clock,
      queryBuf,
    );

    if (n === 0) return null;

    // Weighted deterministic selection over top-K candidates with 1.5× bonus for favorites
    let totalW = 0;
    for (let i = 0; i < n; i++) {
      const dId = queryBuf.destIds[i] as number;
      let w = queryBuf.scores[i] as number;
      if (c.favoriteDestIds.includes(dId)) w *= 1.5;
      this.favScores[i] = w;
      totalW += w;
    }

    if (totalW <= 0) return this.destIndex.destinations[queryBuf.destIds[0] as number] ?? null;

    const pick = citizenDecisionHash(this.seedHash, c.id, seq, 5) * totalW;
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += this.favScores[i] as number;
      if (acc >= pick) {
        return this.destIndex.destinations[queryBuf.destIds[i] as number] ?? null;
      }
    }
    return this.destIndex.destinations[queryBuf.destIds[n - 1] as number] ?? null;
  }

  private makeHomeIntent(
    c: CitizenRecord,
    block: ScheduleBlock,
    activity: 'sleep' | 'rest_home',
    durationH: number,
    fallbackUsed: boolean,
    reason: string,
  ): ActivityIntent {
    return {
      citizenId: c.id,
      activity,
      mandatory: block.mandatory,
      blockId: block.id,
      destId: -1,
      buildingId: c.homeBuildingId,
      venueId: -1,
      targetKind: 'home',
      companionIds: [],
      durationH,
      fallbackUsed,
      reason,
    };
  }
}
