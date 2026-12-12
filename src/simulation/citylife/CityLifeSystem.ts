/**
 * Phase 8C CityLifeSystem orchestrator.
 *
 * - Coordinates CitizenRegistry, ScheduleTemplates, and ActivityPlanner against
 *   Phase 8B BuildingRegistry & DestinationIndex and the authoritative ClockView.
 * - Uses staggered 1/30th-per-tick citizen scan slices and bounded per-tick
 *   dispatches to prevent synchronized rush-hour A* spikes.
 * - Registers as `TimeJumpAware` via `Simulation.registerTimeJumpAware()` and
 *   reconciles all citizens, reservations, and building occupancy deterministically
 *   on forward/backward clock jumps with zero drift.
 * - Delegates actual walking, routing, crossings, groups, and bus transit to
 *   the existing `PedestrianSystem` (no teleportation during normal stepping).
 *
 * Pure simulation module: zero Three.js imports.
 */
import type { City } from '../../world/City';
import type { ClockView, TimeJumpAware } from '../SimTime';
import type { Goal, Pedestrian, Purpose } from '../pedestrians/Pedestrian';
import { isSettledOutdoorPed } from '../pedestrians/Pedestrian';
import type { PedestrianSystem } from '../pedestrians/PedestrianSystem';
import type { BuildingRegistry } from './BuildingRegistry';
import type { DestinationIndex } from './DestinationIndex';
import { createDestinationQueryBuffer } from './DestinationIndex';
import type {
  DestinationQueryBuffer,
  LodConsistencyReport,
  LodMismatch,
  PedestrianLifecycleSink,
  SettledOutdoorState,
  TripAbortReason,
} from './types';
import { ActivityPlanner, citizenDecisionHash, evolveCitizenNeeds } from './ActivityPlanner';
import type { PlannerEnvironment } from './ActivityPlanner';
import { CitizenRegistry, citizenOccupancyRoleFor } from './CitizenRegistry';
import type {
  ActivityIntent,
  CitizenActivity,
  CitizenArchetype,
  CitizenRecord,
  CityLifeStats,
  PublicActivityEligibility,
} from './CitizenTypes';
import { remainingBlockHours, resolveScheduleBlock } from './ScheduleTemplates';

/** Backward-compatible alias for `PedestrianLifecycleSink` (Phase 8C/8D.2). */
export type PedestrianCitizenLifecycle = PedestrianLifecycleSink;

function purposeForActivity(act: CitizenActivity): Purpose {
  switch (act) {
    case 'work':
    case 'deliver':
      return 'work';
    case 'study':
      return 'school';
    case 'eat':
      return 'lunch';
    case 'shop':
    case 'browse':
      return 'shop';
    case 'park_visit':
    case 'playground':
    case 'rest_outdoor':
    case 'walk_stroll':
      return 'park';
    case 'socialize':
    case 'visit':
      return 'social';
    default:
      return 'home';
  }
}

export class CityLifeSystem implements TimeJumpAware, PedestrianCitizenLifecycle {
  readonly citizens: CitizenRegistry;
  readonly planner: ActivityPlanner;

  private readonly queryBuf: DestinationQueryBuffer = createDestinationQueryBuffer();
  private readonly plannedDurationH: Float32Array;
  private readonly plannedEndAbsH: Float64Array;
  private readonly maxDispatchesPerTick: number;
  private pedestrians: PedestrianSystem | null = null;
  private scanCursor = 0;
  private lastAbsHour = 0;
  private disposed = false;

  constructor(
    readonly city: City,
    readonly buildingRegistry: BuildingRegistry,
    readonly destinationIndex: DestinationIndex,
    citizens: CitizenRegistry,
  ) {
    this.citizens = citizens;
    this.planner = new ActivityPlanner(city, buildingRegistry, destinationIndex);
    this.plannedDurationH = new Float32Array(citizens.count);
    this.plannedDurationH.fill(0.5);
    this.plannedEndAbsH = new Float64Array(citizens.count);
    this.maxDispatchesPerTick = Math.max(6, Math.min(16, Math.ceil(city.blocks.length / 8)));
  }

  /** Bind to the operational PedestrianSystem and reconcile initial indoor states at `clock`. */
  attachPedestrians(pedestrians: PedestrianSystem, clock: ClockView): void {
    this.pedestrians = pedestrians;
    pedestrians.attachCityLife(this);
    this.reconcileAllAtClock(clock);
  }

  /** Step 1/30th staggered citizen slice before traffic and pedestrian updates. */
  step(clock: ClockView, env: PlannerEnvironment): void {
    if (this.disposed) return;
    this.lastAbsHour = clock.absHour;
    const ps = this.pedestrians;
    const list = this.citizens.citizens;
    const n = list.length;
    if (!ps || n === 0) return;

    const slice = Math.max(1, Math.ceil(n / 30));
    let dispatched = 0;

    for (let k = 0; k < slice; k++) {
      const idx = (this.scanCursor + k) % n;
      const c = list[idx] as CitizenRecord;

      // Fast O(1) bypass for held or sleeping/busy/not-yet-due citizens
      if (c.held || clock.absHour < c.nextDecisionAbsH) continue;

      const ped = ps.peds[c.pedId];
      if (!ped) continue;
      // Followers move with their group leader
      if (ped.group >= 0 && ped.slot > 0) continue;
      // Skip citizens currently in transit (walking, waiting, crossing, at bus stop, or riding bus)
      if (c.presence === 'in_vehicle') continue;
      if (c.presence === 'outdoor') {
        const idleUnrouted = ped.local === null && ped.goal === null && ped.path.length === 0 && ped.state === 'walking';
        const settledPlanEligible =
          ped.local === null && (ped.state === 'resting' || ped.state === 'socializing' || ped.state === 'shopping');
        if (!idleUnrouted && !settledPlanEligible) continue;
      }

      const intent = this.planner.planNextActivity(
        c,
        clock,
        env,
        list,
        this.citizens.households,
        this.queryBuf,
      );

      if (this.executeIntent(c, intent, clock, ps)) {
        dispatched++;
        if (dispatched >= this.maxDispatchesPerTick) {
          this.scanCursor = (idx + 1) % n;
          return;
        }
      }
    }

    this.scanCursor = (this.scanCursor + slice) % n;
  }

  /** Authoritative clock-jump reconciliation: zero stranded citizens, zero leaked reservations, exact occupancy. */
  onTimeJump(_beforeAbsH: number, afterAbsH: number, clock: ClockView): void {
    if (this.disposed) return;
    this.lastAbsHour = afterAbsH;
    this.reconcileAllAtClock(clock);
  }

  /**
   * Deterministically reconcile every citizen's anchor, activity, needs, and
   * PedestrianSystem state to `clock`, rebuilding BuildingRegistry indoor counts
   * from scratch so occupancy conservation is exact (0 drift, 0 leaked reservations).
   */
  reconcileAllAtClock(clock: ClockView): void {
    const ps = this.pedestrians;
    const list = this.citizens.citizens;
    const reg = this.buildingRegistry;

    // Clear all indoor occupancy and pending reservations before exact O(N) rebuild
    reg.residentsInside.fill(0);
    reg.workersInside.fill(0);
    reg.studentsInside.fill(0);
    reg.visitorsInside.fill(0);
    reg.pendingArrivals.fill(0);
    for (let v = 0; v < this.destinationIndex.venues.length; v++) {
      this.destinationIndex.setVenueOccupancy(v, 0);
    }

    const absH = clock.absHour;
    const day = clock.day;

    for (let i = 0; i < list.length; i++) {
      const c = list[i] as CitizenRecord;
      c.held = false;
      c.reservedBuildingId = -1;
      c.currentVenueId = -1;
      c.currentDestId = -1;
      c.lastNeedsAbsH = absH;
      c.lastScheduleDay = day;
      c.completedBlocksMask = 0;

      const block = resolveScheduleBlock(c.archetype, c.shift, clock.dayKind, clock.hour, c.scheduleOffsetH);
      const remH = remainingBlockHours(block, clock.hour, c.scheduleOffsetH);

      let anchorId = c.homeBuildingId;
      let act: CitizenActivity = block.activity === 'sleep' ? 'sleep' : 'rest_home';
      let pedState: 'inside' | 'working' | 'shopping' = 'inside';

      if (
        block.mandatory &&
        (block.activity === 'work' || block.activity === 'study' || block.activity === 'deliver') &&
        c.workBuildingId >= 0 &&
        reg.isOpen(c.workBuildingId, clock)
      ) {
        const wRole = citizenOccupancyRoleFor(c, c.workBuildingId);
        if (reg.hasCapacity(c.workBuildingId, wRole, 1)) {
          anchorId = c.workBuildingId;
          act = block.activity;
          pedState = 'working';
        }
      }

      const role = citizenOccupancyRoleFor(c, anchorId);
      // Record citizen cleanly inside anchor building (guaranteed within capacity!)
      const entered = reg.recordEnter(anchorId, role, false);
      if (!entered && anchorId !== c.homeBuildingId) {
        anchorId = c.homeBuildingId;
        act = block.activity === 'sleep' ? 'sleep' : 'rest_home';
        pedState = 'inside';
        reg.recordEnter(anchorId, citizenOccupancyRoleFor(c, anchorId), false);
      }

      // Reset daily visit counter increment caused by reconciliation
      if (reg.visitsToday[anchorId]! > 0) reg.visitsToday[anchorId] = (reg.visitsToday[anchorId] as number) - 1;

      c.presence = 'indoor';
      c.currentBuildingId = anchorId;
      c.currentOccupancyRole = citizenOccupancyRoleFor(c, anchorId);
      c.currentActivity = act;
      c.currentBlockId = block.id;
      c.lod = act === 'sleep' ? 0 : 1;
      c.activityStartAbsH = absH;

      // Reset needs sensibly for time of day after a jump
      if (act === 'sleep') {
        c.restNeed = 0.2;
        c.hunger = 0.25;
      } else if (act === 'work' || act === 'study' || act === 'deliver') {
        c.restNeed = 0.35;
        c.hunger = clock.hour >= 11.5 && clock.hour <= 13.5 ? 0.65 : 0.3;
      }

      // Stagger next decision smoothly so clock jumps don't create synchronized bursts,
      // while allowing a deterministic share of awake discretionary citizens to head out immediately
      const jitter = citizenDecisionHash(this.planner.seedHash, c.id, day * 31 + block.id, 99);
      if (act === 'sleep' || act === 'work' || act === 'study' || act === 'deliver') {
        const waitH = Math.max(0.1, remH - 0.1 + jitter * 0.15);
        c.activityEndAbsH = absH + waitH;
        c.nextDecisionAbsH = c.activityEndAbsH;
        this.plannedDurationH[c.id] = waitH;
        this.plannedEndAbsH[c.id] = c.activityEndAbsH;
      } else {
        const delayH = jitter < 0.35 ? 0 : (jitter - 0.35) * 0.3;
        c.activityEndAbsH = absH + delayH;
        c.nextDecisionAbsH = c.activityEndAbsH;
        this.plannedDurationH[c.id] = delayH;
        this.plannedEndAbsH[c.id] = c.activityEndAbsH;
      }

      ps?.reconcileCitizenAtBuilding(c.pedId, anchorId, pedState);
    }
  }

  // ------------------------------------------------------------------ intent execution

  private executeIntent(
    c: CitizenRecord,
    intent: ActivityIntent,
    clock: ClockView,
    ps: PedestrianSystem,
  ): boolean {
    const absH = clock.absHour;
    const prevBlockId = c.currentBlockId;
    c.currentBlockId = intent.blockId;

    // Case 1: Citizen stays at their current indoor building (sleep, rest_home, stay at work)
    if (
      c.presence === 'indoor' &&
      intent.buildingId >= 0 &&
      intent.buildingId === c.currentBuildingId &&
      intent.venueId < 0
    ) {
      const changed = c.currentActivity !== intent.activity || prevBlockId !== intent.blockId;
      c.currentActivity = intent.activity;
      c.lod = intent.activity === 'sleep' ? 0 : 1;
      c.activityStartAbsH = absH;
      c.activityEndAbsH = absH + intent.durationH;
      c.nextDecisionAbsH = c.activityEndAbsH;
      if (changed) c.routinesCompleted++;
      if (!intent.mandatory) c.completedBlocksMask |= 1 << intent.blockId;
      return false;
    }

    // Build member list (leader + verified available companions still indoors at same building)
    const members: number[] = [c.pedId];
    if (c.presence === 'indoor' && intent.companionIds.length > 0) {
      for (let i = 0; i < intent.companionIds.length; i++) {
        const mid = intent.companionIds[i] as number;
        const m = this.citizens.citizens[mid];
        const mp = m ? ps.peds[m.pedId] : undefined;
        if (
          m &&
          mp &&
          m.presence === 'indoor' &&
          m.currentBuildingId === c.currentBuildingId &&
          mp.group < 0 &&
          m.reservedBuildingId < 0
        ) {
          members.push(m.pedId);
        }
      }
    }

    const purpose = purposeForActivity(intent.activity);
    let goal: Goal | null = null;
    let reserveBuilding = -1;

    // Case 2: Public venue destination (park, civic plaza, or weekend/holiday outdoor school grounds)
    if (intent.venueId >= 0) {
      const venue = this.destinationIndex.venues[intent.venueId];
      if (!venue) {
        c.nextDecisionAbsH = absH + 0.15;
        return false;
      }
      if (members.length === 1 && (intent.activity === 'park_visit' || intent.activity === 'rest_outdoor')) {
        const seatId = ps.pickSeatInBlock(venue.blockId, venue.x, venue.z);
        if (seatId >= 0) goal = { kind: 'seat', seat: seatId };
      }
      if (!goal) {
        const spotId = ps.pickSpotInBlock(venue.blockId, venue.x, venue.z, members.length);
        if (spotId >= 0) goal = { kind: 'spot', spot: spotId };
      }
      if (!goal && members.length === 1) {
        const seatId = ps.pickSeatInBlock(venue.blockId, venue.x, venue.z);
        if (seatId >= 0) goal = { kind: 'seat', seat: seatId };
      }
      if (!goal) {
        // Venue spots temporarily full -> try home or defer briefly
        if (c.presence === 'outdoor') {
          goal = { kind: 'enter', building: c.homeBuildingId };
          reserveBuilding = c.homeBuildingId;
        } else {
          c.nextDecisionAbsH = absH + 0.15;
          return false;
        }
      }
    } else if (intent.buildingId >= 0) {
      // Case 3: Building destination (home, work, school, café, restaurant, shop, civic)
      goal = { kind: 'enter', building: intent.buildingId };
      reserveBuilding = intent.buildingId;
    }

    if (!goal) {
      c.nextDecisionAbsH = absH + 0.15;
      return false;
    }

    // Reserve visitor arrival capacity for discretionary trips (home/work/school anchors have dedicated pre-assigned slots)
    const reservedMembers: CitizenRecord[] = [];
    if (reserveBuilding >= 0) {
      const reg = this.buildingRegistry;
      const anchorFloor = this.citizens.anchorVisitorsByBuilding[reserveBuilding] ?? 0;
      for (let i = 0; i < members.length; i++) {
        const mc = this.citizens.citizens[members[i] as number] as CitizenRecord;
        const role = citizenOccupancyRoleFor(mc, reserveBuilding);
        const isOwnHome = reserveBuilding === mc.homeBuildingId;
        const isOwnWork = reserveBuilding === mc.workBuildingId;
        // Dedicated home, workplace, and school slots are pre-allocated within role capacities by CitizenRegistry
        if (isOwnHome || isOwnWork) continue;

        // Keep all discretionary visitor reservations strictly inside visitorCapacity minus tourist anchor floor
        const visUsed = reg.visitorsInside[reserveBuilding] as number;
        const visCap = reg.visitorCapacity[reserveBuilding] as number;
        const pending = reg.pendingArrivals[reserveBuilding] as number;
        const visFits =
          role === 'visitor' &&
          visUsed + pending + anchorFloor + 1 <= visCap &&
          reg.availableCapacity(reserveBuilding) >= 1 + anchorFloor;

        if (!visFits || !reg.reserveArrival(reserveBuilding, 1)) {
          if (i === 0) {
            c.nextDecisionAbsH = absH + 0.12;
            return false;
          }
          members.splice(i, 1);
          i--;
          continue;
        }
        mc.reservedBuildingId = reserveBuilding;
        reservedMembers.push(mc);
      }
    }

    const started = ps.dispatchCitizenTrip(c.pedId, members, purpose, goal);
    if (!started) {
      // Cleanly roll back every reservation on dispatch failure (zero leaked reservations!)
      for (let i = 0; i < reservedMembers.length; i++) {
        const mc = reservedMembers[i] as CitizenRecord;
        if (mc.reservedBuildingId >= 0) {
          this.buildingRegistry.releaseArrival(mc.reservedBuildingId, 1);
          mc.reservedBuildingId = -1;
        }
      }
      c.nextDecisionAbsH = absH + 0.15;
      return false;
    }

    // Commit intent metadata for leader & companions
    for (let i = 0; i < members.length; i++) {
      const mc = this.citizens.citizens[members[i] as number] as CitizenRecord;
      mc.currentActivity = intent.activity;
      mc.currentBlockId = intent.blockId;
      mc.currentDestId = intent.destId;
      mc.currentVenueId = intent.venueId;
      mc.activityStartAbsH = absH;
      mc.activityEndAbsH = absH + intent.durationH;
      // Hold next decision until arrival + stay duration completes (prevent double-dispatch mid-walk)
      mc.nextDecisionAbsH = absH + Math.max(0.25, intent.durationH);
      this.plannedDurationH[mc.id] = intent.durationH;
      this.plannedEndAbsH[mc.id] = absH + intent.durationH;
      if (members.length > 1) mc.socialOutingsCompleted++;
    }

    return true;
  }

  // ------------------------------------------------------------------ single-owner idempotent accounting helpers

  /** Single authoritative owner of building arrival reservation rollback (strictly idempotent). */
  private releaseReservationIfAny(c: CitizenRecord): void {
    if (c.reservedBuildingId >= 0) {
      this.buildingRegistry.releaseArrival(c.reservedBuildingId, 1);
      c.reservedBuildingId = -1;
    }
  }

  /** Idempotently decrement public-venue occupancy if `c` currently occupies a tracked venue. */
  private releaseVenueOccupancyIfAny(c: CitizenRecord): void {
    if (c.currentVenueId >= 0) {
      const curV = this.destinationIndex.venueOccupancyOf(c.currentVenueId);
      if (curV > 0) this.destinationIndex.setVenueOccupancy(c.currentVenueId, curV - 1);
      c.currentVenueId = -1;
    }
  }

  // ------------------------------------------------------------------ PedestrianSystem lifecycle callbacks

  onCitizenExitedBuilding(pedId: number, prevBuildingId: number): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    if (c.presence === 'indoor' && c.currentBuildingId === prevBuildingId && c.currentOccupancyRole) {
      this.buildingRegistry.recordExit(prevBuildingId, c.currentOccupancyRole);
    }
    c.presence = 'outdoor';
    c.currentBuildingId = -1;
    c.currentOccupancyRole = null;
    c.held = false;
    c.lod = 3;
    // Allow immediate replanning if exited via generic `releaseIndoorPedestrian` (overwritten by `executeIntent` on planned trips)
    c.nextDecisionAbsH = Math.min(c.nextDecisionAbsH, this.lastAbsHour);
  }

  onCitizenEnteredBuilding(pedId: number, buildingId: number): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;

    // If citizen transitioned directly from another building (e.g. silent fallback), exit previous first
    if (c.presence === 'indoor' && c.currentBuildingId >= 0 && c.currentBuildingId !== buildingId && c.currentOccupancyRole) {
      this.buildingRegistry.recordExit(c.currentBuildingId, c.currentOccupancyRole);
    }

    // Release any venue occupancy if leaving a public venue
    this.releaseVenueOccupancyIfAny(c);

    // Single-owner reservation consumption / rollback (zero leaks, zero double-release)
    const fromReservation = c.reservedBuildingId === buildingId;
    if (c.reservedBuildingId >= 0 && !fromReservation) {
      this.releaseReservationIfAny(c);
    } else {
      c.reservedBuildingId = -1;
    }

    const role = citizenOccupancyRoleFor(c, buildingId);
    if (c.presence !== 'indoor' || c.currentBuildingId !== buildingId) {
      this.buildingRegistry.recordEnter(buildingId, role, fromReservation);
    }

    c.presence = 'indoor';
    c.currentBuildingId = buildingId;
    c.currentOccupancyRole = role;
    c.held = false;
    c.lod = c.currentActivity === 'sleep' ? 0 : 1;

    const durH = this.plannedDurationH[c.id] ?? 0.5;
    const plannedEnd = this.plannedEndAbsH[c.id] ?? this.lastAbsHour + durH;
    // Late-arrival clamp (Phase 8A Section 4B): keep stay within the block's scheduled end with a 9-min grace floor
    const stayH = Math.min(durH, Math.max(0.15, plannedEnd - this.lastAbsHour));
    c.activityStartAbsH = this.lastAbsHour;
    c.activityEndAbsH = this.lastAbsHour + stayH;
    c.nextDecisionAbsH = c.activityEndAbsH;
    c.routinesCompleted++;
    if (c.currentBlockId >= 0) c.completedBlocksMask |= 1 << c.currentBlockId;
  }

  onCitizenArrivedOutdoor(pedId: number, _state: SettledOutdoorState): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    this.releaseReservationIfAny(c);
    if (c.currentVenueId >= 0) {
      const curV = this.destinationIndex.venueOccupancyOf(c.currentVenueId);
      this.destinationIndex.setVenueOccupancy(c.currentVenueId, curV + 1);
    }
    c.lod = 2;
    const durH = this.plannedDurationH[c.id] ?? 0.45;
    const plannedEnd = this.plannedEndAbsH[c.id] ?? this.lastAbsHour + durH;
    const stayH = Math.min(durH, Math.max(0.15, plannedEnd - this.lastAbsHour));
    c.activityStartAbsH = this.lastAbsHour;
    c.activityEndAbsH = this.lastAbsHour + stayH;
    c.nextDecisionAbsH = c.activityEndAbsH;
    c.routinesCompleted++;
    if (
      c.currentActivity === 'park_visit' ||
      c.currentActivity === 'playground' ||
      c.currentActivity === 'rest_outdoor' ||
      c.currentActivity === 'walk_stroll'
    ) {
      c.parkVisitsCompleted++;
    } else if (c.currentActivity === 'socialize') {
      c.socialOutingsCompleted++;
    }
    if (c.currentBlockId >= 0) c.completedBlocksMask |= 1 << c.currentBlockId;
  }

  onCitizenDepartedOutdoor(pedId: number): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    this.releaseVenueOccupancyIfAny(c);
    c.lod = 3;
  }

  onCitizenBoardedBus(pedId: number, _busId: number): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    c.presence = 'in_vehicle';
    c.lod = 2;
  }

  onCitizenAlightedBus(pedId: number): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    c.presence = 'outdoor';
    c.lod = 3;
  }

  onCitizenTripAborted(pedId: number, _reason: TripAbortReason): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    this.releaseReservationIfAny(c);
    c.nextDecisionAbsH = this.lastAbsHour + 0.05;
  }

  onCitizenHoldChanged(pedId: number, held: boolean): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    if (held) {
      this.releaseReservationIfAny(c);
      this.releaseVenueOccupancyIfAny(c);
      c.held = true;
      c.lod = 2;
      c.nextDecisionAbsH = Infinity;
    } else {
      c.held = false;
      c.lod = 3;
      c.nextDecisionAbsH = this.lastAbsHour;
    }
  }

  // ------------------------------------------------------------------ Phase 8D.2 read-only diagnostics

  /**
   * Strictly read-only bidirectional diagnostic verifying `CitizenRecord.lod` / presence / hold
   * against paired `Pedestrian` physical & settled state. Never mutates or repairs state.
   */
  checkLodConsistency(peds: readonly Pedestrian[]): LodConsistencyReport {
    const list = this.citizens.citizens;
    const counts: [number, number, number, number] = [0, 0, 0, 0];
    const mismatches: LodMismatch[] = [];

    for (let i = 0; i < list.length; i++) {
      const c = list[i] as CitizenRecord;
      if (c.lod >= 0 && c.lod <= 3) counts[c.lod]++;
      const p = peds[c.pedId];
      if (!p) {
        mismatches.push({
          citizenId: c.id,
          recordedLod: c.lod,
          expectedLod: -1,
          presence: c.presence,
          activity: c.currentActivity,
          pedBuilding: -1,
          pedRide: -1,
          pedState: 'missing',
          reason: 'missing_pedestrian',
        });
        continue;
      }

      let expectedLod: number;
      let reason = '';

      // Direction 1: Pedestrian physical/activity state -> expected CitizenRecord LOD & presence
      if (p.building >= 0) {
        expectedLod = c.currentActivity === 'sleep' ? 0 : 1;
        if (c.presence !== 'indoor' || c.currentBuildingId !== p.building) {
          reason = 'ped_indoor_but_citizen_presence_mismatch';
        } else if (c.held) {
          reason = 'ped_indoor_but_citizen_held';
        } else if (c.lod !== expectedLod) {
          reason = 'ped_indoor_lod_mismatch';
        }
      } else if (p.ride >= 0) {
        expectedLod = 2;
        if (c.presence !== 'in_vehicle' || c.currentBuildingId !== -1) {
          reason = 'ped_riding_but_citizen_presence_mismatch';
        } else if (c.held) {
          reason = 'ped_riding_but_citizen_held';
        } else if (c.lod !== 2) {
          reason = 'ped_riding_lod_mismatch';
        }
      } else {
        const settled = isSettledOutdoorPed(p);
        expectedLod = settled ? 2 : 3;
        if (c.presence !== 'outdoor' || c.currentBuildingId !== -1) {
          reason = 'ped_outdoor_but_citizen_presence_mismatch';
        } else if (c.held !== (p.state === 'held')) {
          reason = 'citizen_hold_flag_mismatch';
        } else if (c.lod !== expectedLod) {
          reason = settled ? 'ped_settled_outdoor_expected_lod2' : 'ped_active_outdoor_expected_lod3';
        }
      }

      // Direction 2: CitizenRecord.lod -> required Pedestrian invariants (catches invalid LOD tags)
      if (!reason) {
        if (c.lod === 0 && !(p.building >= 0 && p.ride < 0 && c.currentActivity === 'sleep')) {
          reason = 'lod0_requires_indoor_sleep';
        } else if (c.lod === 1 && !(p.building >= 0 && p.ride < 0 && c.currentActivity !== 'sleep')) {
          reason = 'lod1_requires_indoor_awake';
        } else if (c.lod === 2 && !(p.ride >= 0 || isSettledOutdoorPed(p))) {
          reason = 'lod2_requires_vehicle_or_settled_outdoor';
        } else if (c.lod === 3 && !(p.building < 0 && p.ride < 0 && !isSettledOutdoorPed(p))) {
          reason = 'lod3_requires_active_outdoor';
        }
      }

      if (reason) {
        mismatches.push({
          citizenId: c.id,
          recordedLod: c.lod,
          expectedLod,
          presence: c.presence,
          activity: c.currentActivity,
          pedBuilding: p.building,
          pedRide: p.ride,
          pedState: p.state,
          reason,
        });
      }
    }

    return Object.freeze({
      ok: mismatches.length === 0 && counts[0] + counts[1] + counts[2] + counts[3] === list.length,
      mismatches: Object.freeze(mismatches),
      lodCounts: Object.freeze(counts),
    });
  }

  /** Read-only reservation drift diagnostic: `sum(BuildingRegistry.pendingArrivals) - count(c.reservedBuildingId >= 0)`. */
  reservationDrift(): number {
    let regPending = 0;
    const pa = this.buildingRegistry.pendingArrivals;
    for (let i = 0; i < pa.length; i++) regPending += pa[i] as number;
    let citPending = 0;
    const list = this.citizens.citizens;
    for (let i = 0; i < list.length; i++) {
      if ((list[i] as CitizenRecord).reservedBuildingId >= 0) citPending++;
    }
    return regPending - citPending;
  }

  // ------------------------------------------------------------------ Phase 8F public-activity hook & telemetry

  /** Evaluate whether citizen `citizenId` is currently eligible for public activities (Phase 8F hook). */
  publicActivityEligibility(citizenId: number, clock: ClockView): PublicActivityEligibility | null {
    if (this.disposed || citizenId < 0 || citizenId >= this.citizens.count) return null;
    const c = this.citizens.citizens[citizenId] as CitizenRecord;
    return this.planner.evaluatePublicActivityEligibility(c, clock, this.citizens.citizens, this.citizens.households);
  }

  /** Read-only summary statistics for Application.statsRows() and tests. */
  stats(): CityLifeStats {
    const list = this.citizens.citizens;
    let indoor = 0;
    let outdoor = 0;
    let inVehicle = 0;
    const lodCounts: [number, number, number, number] = [0, 0, 0, 0];
    let routines = 0;
    let parkVisits = 0;
    let socialOutings = 0;
    let activeRes = 0;
    const byActivity: Partial<Record<CitizenActivity, number>> = {};

    for (let i = 0; i < list.length; i++) {
      const c = list[i] as CitizenRecord;
      if (c.presence === 'indoor') indoor++;
      else if (c.presence === 'in_vehicle') inVehicle++;
      else outdoor++;
      if (c.lod >= 0 && c.lod <= 3) lodCounts[c.lod]++;
      routines += c.routinesCompleted;
      parkVisits += c.parkVisitsCompleted;
      socialOutings += c.socialOutingsCompleted;
      if (c.reservedBuildingId >= 0) activeRes++;
      byActivity[c.currentActivity] = (byActivity[c.currentActivity] ?? 0) + 1;
    }

    const byArchetype: Record<CitizenArchetype, number> = { ...this.citizens.byArchetype };
    const conservationOk = indoor + outdoor + inVehicle === list.length;

    return Object.freeze({
      totalCitizens: list.length,
      indoor,
      outdoor,
      inVehicle,
      lodCounts: Object.freeze(lodCounts),
      byArchetype: Object.freeze(byArchetype),
      byActivity: Object.freeze(byActivity),
      routinesCompleted: routines,
      parkVisitsCompleted: parkVisits,
      socialOutingsCompleted: socialOutings,
      activeReservations: activeRes,
      conservationOk,
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (let i = 0; i < this.citizens.citizens.length; i++) {
      const c = this.citizens.citizens[i] as CitizenRecord;
      if (c.reservedBuildingId >= 0) {
        this.buildingRegistry.releaseArrival(c.reservedBuildingId, 1);
        c.reservedBuildingId = -1;
      }
    }
    this.pedestrians?.detachCityLife();
    this.pedestrians = null;
    this.citizens.dispose();
  }
}

export { evolveCitizenNeeds };
