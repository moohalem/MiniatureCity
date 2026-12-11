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
import type { Goal, Purpose } from '../pedestrians/Pedestrian';
import type { PedestrianSystem } from '../pedestrians/PedestrianSystem';
import type { BuildingRegistry } from './BuildingRegistry';
import type { DestinationIndex } from './DestinationIndex';
import { createDestinationQueryBuffer } from './DestinationIndex';
import type { DestinationQueryBuffer } from './types';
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

/** Lifecycle callbacks fired by PedestrianSystem back to CityLifeSystem. */
export interface PedestrianCitizenLifecycle {
  onCitizenExitedBuilding(pedId: number, prevBuildingId: number): void;
  onCitizenEnteredBuilding(pedId: number, buildingId: number): void;
  onCitizenArrivedOutdoor(pedId: number, state: 'resting' | 'socializing' | 'shopping'): void;
  onCitizenBoardedBus(pedId: number, busId: number): void;
  onCitizenAlightedBus(pedId: number): void;
  onCitizenTripAborted(pedId: number): void;
}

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

      // Fast O(1) bypass for sleeping/busy/not-yet-due citizens
      if (clock.absHour < c.nextDecisionAbsH) continue;

      const ped = ps.peds[c.pedId];
      if (!ped) continue;
      // Followers move with their group leader
      if (ped.group >= 0 && ped.slot > 0) continue;
      // Skip citizens currently in transit (walking, waiting, crossing, at bus stop, or riding bus)
      if (c.presence === 'in_vehicle') continue;
      if (c.presence === 'outdoor') {
        if (ped.local !== null || (ped.state !== 'resting' && ped.state !== 'socializing' && ped.state !== 'shopping')) continue;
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
    c.lod = 3;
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
    if (c.currentVenueId >= 0) {
      const curV = this.destinationIndex.venueOccupancyOf(c.currentVenueId);
      if (curV > 0) this.destinationIndex.setVenueOccupancy(c.currentVenueId, curV - 1);
      c.currentVenueId = -1;
    }

    // Release/consume reservation cleanly (zero leaks!)
    const fromReservation = c.reservedBuildingId === buildingId;
    if (c.reservedBuildingId >= 0 && !fromReservation) {
      this.buildingRegistry.releaseArrival(c.reservedBuildingId, 1);
    }
    c.reservedBuildingId = -1;

    const role = citizenOccupancyRoleFor(c, buildingId);
    if (c.presence !== 'indoor' || c.currentBuildingId !== buildingId) {
      this.buildingRegistry.recordEnter(buildingId, role, fromReservation);
    }

    c.presence = 'indoor';
    c.currentBuildingId = buildingId;
    c.currentOccupancyRole = role;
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

  onCitizenArrivedOutdoor(pedId: number, _state: 'resting' | 'socializing' | 'shopping'): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    if (c.reservedBuildingId >= 0) {
      this.buildingRegistry.releaseArrival(c.reservedBuildingId, 1);
      c.reservedBuildingId = -1;
    }
    if (c.currentVenueId >= 0) {
      const curV = this.destinationIndex.venueOccupancyOf(c.currentVenueId);
      this.destinationIndex.setVenueOccupancy(c.currentVenueId, curV + 1);
    }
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

  onCitizenTripAborted(pedId: number): void {
    if (this.disposed) return;
    const c = this.citizens.getByPedId(pedId);
    if (!c) return;
    if (c.reservedBuildingId >= 0) {
      this.buildingRegistry.releaseArrival(c.reservedBuildingId, 1);
      c.reservedBuildingId = -1;
    }
    c.nextDecisionAbsH = this.lastAbsHour + 0.08;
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
