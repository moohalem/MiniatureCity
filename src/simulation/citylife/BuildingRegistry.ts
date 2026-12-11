/**
 * Typed-array building state registry for Phase 8B: operating-hour queries,
 * capacity limits, arrival reservations, enter/exit accounting, occupancy
 * reconstruction, TimeJumpAware daily resets, and read-only inspection.
 *
 * Important Phase 8B boundary:
 * - Counters reflect observed/recorded entries and active Pedestrian entities.
 * - No indoor citizens are fabricated; total population conservation awaits
 *   Phase 8C CitizenRegistry.
 *
 * Pure simulation module: zero Three.js imports.
 */
import type { City } from '../../world/City';
import type { ClockView, TimeJumpAware } from '../SimTime';
import type { Pedestrian } from '../pedestrians/Pedestrian';
import type {
  BuildingInspection,
  BuildingProfile,
  OccupancyAccountingSummary,
  OccupancyBreakdown,
  OccupancyRole,
  OperatingSchedule,
  OperatingWindow,
  VenueProfile,
} from './types';
import { ACTIVITY_LABELS, VENUE_FACILITY_LABELS } from './types';
import {
  evaluateSchoolGroundsAvailability,
  isOperatingWindowOpen,
  isVenuePubliclyAvailable,
} from './ParkVenueProfiles';

/** Narrow observer contract passed to PedestrianSystem for live enter/exit tracking. */
export interface PedestrianBuildingObserver {
  onBuildingEnter(ped: Pedestrian, buildingId: number): void;
  onBuildingExit(ped: Pedestrian, buildingId: number): void;
}

function fmtHour(h: number): string {
  const norm = ((h % 24) + 24) % 24;
  const hh = Math.floor(norm);
  const mm = Math.round((norm - hh) * 60) % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatOperatingWindow(w: OperatingWindow): string {
  if (w.closed) return 'Closed';
  if (w.alwaysOpen || (w.openH <= 0 && w.closeH >= 24)) return '24 hours';
  return `${fmtHour(w.openH)}–${fmtHour(w.closeH)}`;
}

function labelsFromMask(mask: number, table: readonly (readonly [number, string])[]): readonly string[] {
  const out: string[] = [];
  for (let i = 0; i < table.length; i++) {
    const entry = table[i] as readonly [number, string];
    if ((mask & entry[0]) !== 0) out.push(entry[1]);
  }
  return Object.freeze(out);
}

/**
 * Classifies a resident Pedestrian's occupancy role in `buildingId` using the
 * existing Pedestrian fields (`home`, `work`, `role`).
 */
export function classifyPedestrianRoleForBuilding(ped: Pedestrian, buildingId: number): OccupancyRole {
  if (buildingId === ped.home) return 'resident';
  if (buildingId === ped.work) return ped.role === 'student' ? 'student' : 'worker';
  return 'visitor';
}

export class BuildingRegistry implements TimeJumpAware {
  readonly count: number;
  readonly profiles: readonly BuildingProfile[];

  readonly residentsInside: Uint16Array;
  readonly workersInside: Uint16Array;
  readonly studentsInside: Uint16Array;
  readonly visitorsInside: Uint16Array;
  readonly pendingArrivals: Uint16Array;
  readonly visitsToday: Uint16Array;
  readonly deliveryPending: Uint8Array;

  readonly residentCapacity: Uint16Array;
  readonly workerCapacity: Uint16Array;
  readonly studentCapacity: Uint16Array;
  readonly visitorCapacity: Uint16Array;
  readonly totalCapacity: Uint16Array;

  private readonly venueByBlock = new Map<number, VenueProfile>();
  private readonly blockByBuilding: Int32Array;
  private lastDay = -1;
  private disposed = false;

  constructor(
    city: City,
    profiles: readonly BuildingProfile[],
    venues: readonly VenueProfile[] = [],
  ) {
    this.profiles = profiles;
    this.count = profiles.length;
    this.residentsInside = new Uint16Array(this.count);
    this.workersInside = new Uint16Array(this.count);
    this.studentsInside = new Uint16Array(this.count);
    this.visitorsInside = new Uint16Array(this.count);
    this.pendingArrivals = new Uint16Array(this.count);
    this.visitsToday = new Uint16Array(this.count);
    this.deliveryPending = new Uint8Array(this.count);

    this.residentCapacity = new Uint16Array(this.count);
    this.workerCapacity = new Uint16Array(this.count);
    this.studentCapacity = new Uint16Array(this.count);
    this.visitorCapacity = new Uint16Array(this.count);
    this.totalCapacity = new Uint16Array(this.count);
    this.blockByBuilding = new Int32Array(this.count);

    for (let i = 0; i < this.count; i++) {
      const p = profiles[i] as BuildingProfile;
      this.residentCapacity[i] = p.capacity.residents;
      this.workerCapacity[i] = p.capacity.workers;
      this.studentCapacity[i] = p.capacity.students;
      this.visitorCapacity[i] = p.capacity.visitors;
      this.totalCapacity[i] = p.capacity.total;
      this.blockByBuilding[i] = city.buildings[i]?.blockId ?? -1;
    }

    for (let i = 0; i < venues.length; i++) {
      const v = venues[i] as VenueProfile;
      this.venueByBlock.set(v.blockId, v);
    }
  }

  private valid(buildingId: number): boolean {
    return !this.disposed && buildingId >= 0 && buildingId < this.count;
  }

  // ------------------------------------------------------------------ schedules

  /** True if the building's primary schedule is open at `clock`. */
  isOpen(buildingId: number, clock: ClockView): boolean {
    if (!this.valid(buildingId)) return false;
    const p = this.profiles[buildingId] as BuildingProfile;
    return isOperatingWindowOpen(p.schedule[clock.dayKind], clock.hour);
  }

  /**
   * True if the building's commercial storefront is open at `clock`.
   * For mixed-use apartments, evaluates `commercialSchedule` independently of
   * 24/7 resident access. For non-commercial buildings returns `false`.
   */
  isCommercialOpen(buildingId: number, clock: ClockView): boolean {
    if (!this.valid(buildingId)) return false;
    const p = this.profiles[buildingId] as BuildingProfile;
    if (!p.commercialSchedule) return false;
    return isOperatingWindowOpen(p.commercialSchedule[clock.dayKind], clock.hour);
  }

  /** Evaluate an arbitrary OperatingSchedule against `clock`. */
  static isScheduleOpen(schedule: OperatingSchedule, clock: ClockView): boolean {
    return isOperatingWindowOpen(schedule[clock.dayKind], clock.hour);
  }

  // ------------------------------------------------------------------ occupancy & capacity

  totalOccupied(buildingId: number): number {
    if (!this.valid(buildingId)) return 0;
    return (
      (this.residentsInside[buildingId] as number) +
      (this.workersInside[buildingId] as number) +
      (this.studentsInside[buildingId] as number) +
      (this.visitorsInside[buildingId] as number)
    );
  }

  availableCapacity(buildingId: number): number {
    if (!this.valid(buildingId)) return 0;
    const used = this.totalOccupied(buildingId) + (this.pendingArrivals[buildingId] as number);
    const rem = (this.totalCapacity[buildingId] as number) - used;
    return rem > 0 ? rem : 0;
  }

  roleCount(buildingId: number, role: OccupancyRole): number {
    if (!this.valid(buildingId)) return 0;
    switch (role) {
      case 'resident':
        return this.residentsInside[buildingId] as number;
      case 'worker':
        return this.workersInside[buildingId] as number;
      case 'student':
        return this.studentsInside[buildingId] as number;
      case 'visitor':
        return this.visitorsInside[buildingId] as number;
    }
  }

  roleCapacity(buildingId: number, role: OccupancyRole): number {
    if (!this.valid(buildingId)) return 0;
    switch (role) {
      case 'resident':
        return this.residentCapacity[buildingId] as number;
      case 'worker':
        return this.workerCapacity[buildingId] as number;
      case 'student':
        return this.studentCapacity[buildingId] as number;
      case 'visitor':
        return this.visitorCapacity[buildingId] as number;
    }
  }

  hasCapacity(buildingId: number, role?: OccupancyRole, count = 1): boolean {
    if (!this.valid(buildingId) || count <= 0) return false;
    if (this.availableCapacity(buildingId) < count) return false;
    if (role !== undefined) {
      return this.roleCount(buildingId, role) + count <= this.roleCapacity(buildingId, role);
    }
    return true;
  }

  /** Reserve `count` arrival slots; fails cleanly if total capacity would be exceeded. */
  reserveArrival(buildingId: number, count = 1): boolean {
    if (!this.valid(buildingId) || count <= 0) return false;
    const cur = this.totalOccupied(buildingId) + (this.pendingArrivals[buildingId] as number);
    if (cur + count > (this.totalCapacity[buildingId] as number)) return false;
    this.pendingArrivals[buildingId] = (this.pendingArrivals[buildingId] as number) + count;
    return true;
  }

  /** Release `count` pending arrival slots (clamped at 0). */
  releaseArrival(buildingId: number, count = 1): void {
    if (!this.valid(buildingId) || count <= 0) return;
    const cur = this.pendingArrivals[buildingId] as number;
    this.pendingArrivals[buildingId] = cur > count ? cur - count : 0;
  }

  /**
   * Record one entity entering `buildingId` under `role`.
   * Rejects (returns `false`) if role capacity or total capacity would be exceeded.
   * When `fromReservation` is true, atomically consumes 1 pending arrival slot.
   */
  recordEnter(buildingId: number, role: OccupancyRole, fromReservation = false): boolean {
    if (!this.valid(buildingId)) return false;
    const rCount = this.roleCount(buildingId, role);
    const rCap = this.roleCapacity(buildingId, role);
    if (rCount >= rCap) return false;
    const occ = this.totalOccupied(buildingId);
    const pending = this.pendingArrivals[buildingId] as number;
    const effectivePending = fromReservation && pending > 0 ? pending - 1 : pending;
    if (occ + 1 + effectivePending > (this.totalCapacity[buildingId] as number)) return false;

    if (fromReservation && pending > 0) this.pendingArrivals[buildingId] = pending - 1;
    switch (role) {
      case 'resident':
        this.residentsInside[buildingId] = rCount + 1;
        break;
      case 'worker':
        this.workersInside[buildingId] = rCount + 1;
        break;
      case 'student':
        this.studentsInside[buildingId] = rCount + 1;
        break;
      case 'visitor':
        this.visitorsInside[buildingId] = rCount + 1;
        break;
    }
    const visits = this.visitsToday[buildingId] as number;
    if (visits < 65535) this.visitsToday[buildingId] = visits + 1;
    return true;
  }

  /** Record one entity exiting `buildingId` under `role`; never drops below 0. */
  recordExit(buildingId: number, role: OccupancyRole): boolean {
    if (!this.valid(buildingId)) return false;
    const rCount = this.roleCount(buildingId, role);
    if (rCount <= 0) return false;
    switch (role) {
      case 'resident':
        this.residentsInside[buildingId] = rCount - 1;
        break;
      case 'worker':
        this.workersInside[buildingId] = rCount - 1;
        break;
      case 'student':
        this.studentsInside[buildingId] = rCount - 1;
        break;
      case 'visitor':
        this.visitorsInside[buildingId] = rCount - 1;
        break;
    }
    return true;
  }

  setDeliveryPending(buildingId: number, count: number): void {
    if (!this.valid(buildingId)) return;
    this.deliveryPending[buildingId] = Math.max(0, Math.min(255, Math.round(count)));
  }

  consumeDelivery(buildingId: number): boolean {
    if (!this.valid(buildingId)) return false;
    const cur = this.deliveryPending[buildingId] as number;
    if (cur <= 0) return false;
    this.deliveryPending[buildingId] = cur - 1;
    return true;
  }

  // ------------------------------------------------------------------ clock & reconstruction

  /** Zero-allocation per-tick clock sync: resets daily counters on authoritative day rollover. */
  syncClock(clock: ClockView): void {
    if (this.disposed) return;
    const day = clock.day;
    if (this.lastDay === -1) {
      this.lastDay = day;
      return;
    }
    if (day !== this.lastDay) {
      this.lastDay = day;
      this.visitsToday.fill(0);
    }
  }

  onTimeJump(beforeAbsH: number, afterAbsH: number, clock: ClockView): void {
    if (this.disposed) return;
    if (clock.day !== this.lastDay) {
      this.lastDay = clock.day;
      this.visitsToday.fill(0);
    }
    if (Math.abs(afterAbsH - beforeAbsH) >= 0.5) {
      this.pendingArrivals.fill(0);
    }
  }

  /**
   * Reconstruct indoor occupancy counters deterministically from live resident
   * Pedestrian entities without fabricating citizens.
   */
  reconstructFromPedestrians(peds: readonly Pedestrian[]): OccupancyAccountingSummary {
    this.residentsInside.fill(0);
    this.workersInside.fill(0);
    this.studentsInside.fill(0);
    this.visitorsInside.fill(0);

    let activeTotal = 0;
    let activeIndoor = 0;
    let activeOutdoor = 0;
    let activeInVehicles = 0;
    let clamped = 0;

    for (let i = 0; i < peds.length; i++) {
      const p = peds[i] as Pedestrian;
      if (p.agent !== 'resident') continue;
      activeTotal++;
      if (p.ride >= 0 || p.state === 'riding') {
        activeInVehicles++;
        continue;
      }
      if (p.building >= 0 && p.building < this.count) {
        activeIndoor++;
        const role = classifyPedestrianRoleForBuilding(p, p.building);
        if (!this.recordEnterNoVisit(p.building, role)) clamped++;
      } else {
        activeOutdoor++;
      }
    }

    return this.accountingSummary(activeTotal, activeIndoor, activeOutdoor, activeInVehicles, clamped);
  }

  /** Internal helper used during reconstruction so rebuilding counters does not inflate `visitsToday`. */
  private recordEnterNoVisit(buildingId: number, role: OccupancyRole): boolean {
    const rCount = this.roleCount(buildingId, role);
    const rCap = this.roleCapacity(buildingId, role);
    if (rCount >= rCap) return false;
    if (this.totalOccupied(buildingId) + 1 > (this.totalCapacity[buildingId] as number)) return false;
    switch (role) {
      case 'resident':
        this.residentsInside[buildingId] = rCount + 1;
        break;
      case 'worker':
        this.workersInside[buildingId] = rCount + 1;
        break;
      case 'student':
        this.studentsInside[buildingId] = rCount + 1;
        break;
      case 'visitor':
        this.visitorsInside[buildingId] = rCount + 1;
        break;
    }
    return true;
  }

  /** Compute an explicit accounting summary distinguishing capacity, recorded occupancy, and live entities. */
  accountingSummary(
    activePedestriansTotal = 0,
    activePedestriansIndoor = 0,
    activePedestriansOutdoor = 0,
    activePedestriansInVehicles = 0,
    capacityClampedCount = 0,
  ): OccupancyAccountingSummary {
    let registeredCapacity = 0;
    let recordedIndoor = 0;
    let pending = 0;
    let visits = 0;
    for (let i = 0; i < this.count; i++) {
      registeredCapacity += this.totalCapacity[i] as number;
      recordedIndoor += this.totalOccupied(i);
      pending += this.pendingArrivals[i] as number;
      visits += this.visitsToday[i] as number;
    }
    return Object.freeze({
      registeredCapacity,
      recordedIndoor,
      pendingArrivals: pending,
      visitsTodayTotal: visits,
      activePedestriansTotal,
      activePedestriansIndoor,
      activePedestriansOutdoor,
      activePedestriansInVehicles,
      capacityClampedCount,
    });
  }

  /** Narrow, allocation-free observer for PedestrianSystem enter/exit events. */
  createPedestrianObserver(): PedestrianBuildingObserver {
    const reg = this;
    return {
      onBuildingEnter(ped: Pedestrian, buildingId: number): void {
        if (ped.agent !== 'resident') return;
        const role = classifyPedestrianRoleForBuilding(ped, buildingId);
        reg.recordEnter(buildingId, role, false);
      },
      onBuildingExit(ped: Pedestrian, buildingId: number): void {
        if (ped.agent !== 'resident') return;
        const role = classifyPedestrianRoleForBuilding(ped, buildingId);
        reg.recordExit(buildingId, role);
      },
    };
  }

  // ------------------------------------------------------------------ read-only inspection

  occupancyOf(buildingId: number): OccupancyBreakdown {
    if (!this.valid(buildingId)) {
      return Object.freeze({ residents: 0, workers: 0, students: 0, visitors: 0, total: 0 });
    }
    const residents = this.residentsInside[buildingId] as number;
    const workers = this.workersInside[buildingId] as number;
    const students = this.studentsInside[buildingId] as number;
    const visitors = this.visitorsInside[buildingId] as number;
    return Object.freeze({
      residents,
      workers,
      students,
      visitors,
      total: residents + workers + students + visitors,
    });
  }

  /** Read-only snapshot for Inspector.ts and diagnostics. Never mutates registry state. */
  inspectBuilding(buildingId: number, clock: ClockView): BuildingInspection | null {
    if (!this.valid(buildingId)) return null;
    const p = this.profiles[buildingId] as BuildingProfile;
    const blkId = this.blockByBuilding[buildingId] as number;
    const venue = this.venueByBlock.get(blkId) ?? null;

    let venueSnap: BuildingInspection['venue'] = null;
    if (venue) {
      let publicAccessNow = isVenuePubliclyAvailable(venue, clock);
      let accessNote = publicAccessNow ? 'Open to public' : 'Closed to public';
      if (venue.archetype === 'school_grounds') {
        const av = evaluateSchoolGroundsAvailability(venue, clock);
        publicAccessNow = av.available;
        accessNote =
          av.reason === 'available_weekend_community'
            ? 'Outdoor grounds open (weekend community use; interiors restricted)'
            : av.reason === 'available_holiday_community'
              ? 'Outdoor grounds open (holiday community use; interiors restricted)'
              : av.reason === 'weekday_school_restricted'
                ? 'Weekday school hours — public access restricted'
                : av.reason === 'outside_public_hours'
                  ? 'Outside community hours'
                  : 'No eligible outdoor community facility';
      }
      venueSnap = Object.freeze({
        name: venue.name,
        archetype: venue.archetype,
        facilities: labelsFromMask(venue.facilities, VENUE_FACILITY_LABELS),
        maxGatheringCapacity: venue.maxGatheringCapacity,
        reachable: venue.reachable,
        publicAccessNow,
        accessNote,
        restrictions: venue.restrictions.notes,
      });
    }

    return Object.freeze({
      buildingId,
      category: p.category,
      commercialSubtype: p.commercialSubtype,
      primaryRole: p.primaryRole,
      secondaryRoles: p.secondaryRoles,
      isMixedUse: p.isMixedUse,
      interiorRestricted: p.interiorRestricted,
      destinationEligible: p.destinationEligible,
      isOpen: this.isOpen(buildingId, clock),
      isCommercialOpen: this.isCommercialOpen(buildingId, clock),
      scheduleSummary: formatOperatingWindow(p.schedule[clock.dayKind]),
      commercialScheduleSummary: p.commercialSchedule ? formatOperatingWindow(p.commercialSchedule[clock.dayKind]) : null,
      capacity: p.capacity,
      occupancy: this.occupancyOf(buildingId),
      pendingArrivals: this.pendingArrivals[buildingId] as number,
      visitsToday: this.visitsToday[buildingId] as number,
      deliveryPending: this.deliveryPending[buildingId] as number,
      supportedActivities: labelsFromMask(p.activityMask, ACTIVITY_LABELS),
      venue: venueSnap,
    });
  }

  /** Clear state and mark disposed on city regeneration/teardown. */
  dispose(): void {
    this.disposed = true;
    this.residentsInside.fill(0);
    this.workersInside.fill(0);
    this.studentsInside.fill(0);
    this.visitorsInside.fill(0);
    this.pendingArrivals.fill(0);
    this.visitsToday.fill(0);
    this.deliveryPending.fill(0);
    this.venueByBlock.clear();
  }
}
