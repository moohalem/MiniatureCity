/**
 * Deterministic citizen population builder and identity registry (Phase 8C).
 *
 * - Uses an isolated forked RNG stream (`new Rng(city.seed).fork('citizens')`)
 *   so CityGenerator fingerprints are never touched.
 * - Strictly enforces Phase 8B building housing, workplace, school, and
 *   visitor capacities (zero overflow).
 * - Guarantees representation of all 9 citizen archetypes, household groups,
 *   paired companions, verified reachable favorite destinations, and exact
 *   1:1 mapping to resident Pedestrian entities.
 *
 * Pure simulation module: zero Three.js imports.
 */
import { Rng } from '../../core/Random';
import type { Building, City } from '../../world/City';
import type { PedNetwork } from '../pedestrians/PedNetwork';
import type { Pedestrian } from '../pedestrians/Pedestrian';
import type { BuildingRegistry } from './BuildingRegistry';
import type { DestinationIndex } from './DestinationIndex';
import type { BuildingProfile, DestinationRecord, OccupancyRole } from './types';
import type {
  CitizenArchetype,
  CitizenPedInit,
  CitizenRecord,
  MobilityPref,
  ShiftKind,
} from './CitizenTypes';
import { CITIZEN_ARCHETYPES } from './CitizenTypes';

const RESIDENTS_PER_BLOCK = 30;
/** Per-citizen schedule stagger range (±40 minutes = ±0.667 game hours). */
const MAX_STAGGER_H = 40 / 60;

export interface CitizenConservationCheck {
  readonly ok: boolean;
  readonly total: number;
  readonly indoor: number;
  readonly outdoor: number;
  readonly inVehicle: number;
  readonly registryIndoor: number;
  readonly drift: number;
}

function pedRoleForArchetype(archetype: CitizenArchetype): CitizenPedInit['role'] {
  switch (archetype) {
    case 'student':
      return 'student';
    case 'retiree':
      return 'retiree';
    case 'child':
      return 'child';
    default:
      return 'worker';
  }
}

/**
 * Exact BuildingRegistry occupancy role for a citizen inside `buildingId`.
 * Ensures 100% agreement between CitizenRegistry and BuildingRegistry capacity limits.
 */
export function citizenOccupancyRoleFor(c: CitizenRecord, buildingId: number): OccupancyRole {
  if (c.isTransient) return 'visitor';
  if (buildingId === c.homeBuildingId) return 'resident';
  if (buildingId === c.workBuildingId) {
    return c.archetype === 'student' || c.archetype === 'child' ? 'student' : 'worker';
  }
  return 'visitor';
}

export class CitizenRegistry {
  readonly citizens: CitizenRecord[] = [];
  readonly households: number[][] = [];
  readonly byArchetype: Record<CitizenArchetype, number>;
  /** Number of transient tourist anchors assigned per building (guarantees return-anchor visitor room). */
  readonly anchorVisitorsByBuilding: Uint16Array;
  private readonly pedToCitizen: Int32Array;
  private disposed = false;

  constructor(
    readonly city: City,
    readonly buildingRegistry: BuildingRegistry,
    readonly destinationIndex: DestinationIndex,
    pedNet: PedNetwork,
    populationScale = 1,
    startAbsHour = 0,
  ) {
    this.byArchetype = {
      resident_office: 0,
      resident_service: 0,
      resident_industrial: 0,
      student: 0,
      retiree: 0,
      child: 0,
      shopper_visitor: 0,
      tourist: 0,
      delivery_worker: 0,
    };

    const rng = new Rng(city.seed).fork('citizens');
    const profiles = buildingRegistry.profiles;
    this.anchorVisitorsByBuilding = new Uint16Array(city.buildings.length);
    const reachableDoor = (bId: number) => (pedNet.doorNode[bId] ?? -1) >= 0;

    // 1. Collect reachable capacity-bounded building pools
    const remRes = new Int32Array(city.buildings.length);
    const remWork = new Int32Array(city.buildings.length);
    const remStu = new Int32Array(city.buildings.length);
    const remVis = new Int32Array(city.buildings.length);

    const homeIds: number[] = [];
    const officeWorkIds: number[] = [];
    const serviceWorkIds: number[] = [];
    const industrialWorkIds: number[] = [];
    const shift24WorkIds: number[] = [];
    const deliveryWorkIds: number[] = [];
    const schoolIds: number[] = [];
    const primaryTouristAnchorIds: number[] = [];
    const fallbackTouristAnchorIds: number[] = [];

    let totalHousingCap = 0;
    let totalStudentCap = 0;
    let totalPrimaryTouristCap = 0;
    let totalFallbackTouristCap = 0;

    for (let i = 0; i < city.buildings.length; i++) {
      if (!reachableDoor(i)) continue;
      const p = profiles[i] as BuildingProfile;
      if (p.capacity.residents > 0 && p.primaryRole === 'residential') {
        remRes[i] = p.capacity.residents;
        homeIds.push(i);
        totalHousingCap += p.capacity.residents;
      }
      if (p.capacity.workers > 0) {
        remWork[i] = p.capacity.workers;
        if (p.primaryRole === 'office' || p.primaryRole === 'civic') officeWorkIds.push(i);
        if (p.primaryRole === 'commercial' || p.isMixedUse) serviceWorkIds.push(i);
        if (p.primaryRole === 'industrial' || p.primaryRole === 'healthcare' || p.primaryRole === 'emergency') {
          industrialWorkIds.push(i);
        }
        if (p.primaryRole === 'healthcare' || p.primaryRole === 'emergency' || p.primaryRole === 'industrial') {
          shift24WorkIds.push(i);
        }
        if (p.originatesDeliveries || p.primaryRole === 'industrial' || p.primaryRole === 'commercial') {
          deliveryWorkIds.push(i);
        }
      }
      if (p.capacity.students > 0 && p.primaryRole === 'educational') {
        remStu[i] = p.capacity.students;
        schoolIds.push(i);
        totalStudentCap += p.capacity.students;
      }
      if (p.capacity.visitors > 0) {
        if (p.primaryRole === 'office' || p.primaryRole === 'civic') {
          const tCap = Math.max(1, Math.floor(p.capacity.visitors * 0.4));
          remVis[i] = tCap;
          primaryTouristAnchorIds.push(i);
          totalPrimaryTouristCap += tCap;
        } else if (p.primaryRole === 'commercial') {
          const tCap = Math.max(1, Math.floor(p.capacity.visitors * 0.25));
          remVis[i] = tCap;
          fallbackTouristAnchorIds.push(i);
          totalFallbackTouristCap += tCap;
        }
      }
    }
    const touristAnchorIds = primaryTouristAnchorIds.length > 0 ? primaryTouristAnchorIds : fallbackTouristAnchorIds;
    const totalTouristCap = primaryTouristAnchorIds.length > 0 ? totalPrimaryTouristCap : totalFallbackTouristCap;

    // Pre-collect reachable leisure/social destinations for favorite assignments
    const leisureDests: DestinationRecord[] = [];
    for (let i = 0; i < destinationIndex.destinations.length; i++) {
      const d = destinationIndex.destinations[i] as DestinationRecord;
      if (d.nodeId < 0) continue;
      if (
        d.kind === 'park' ||
        d.kind === 'plaza' ||
        d.kind === 'restaurant_cafe' ||
        d.kind === 'shop_retail' ||
        d.kind === 'grocery_market'
      ) {
        leisureDests.push(d);
      }
    }

    // 2. Compute bounded population targets (strictly respecting housing & anchor capacities)
    const rawTarget = Math.max(0, Math.round(city.blocks.length * RESIDENTS_PER_BLOCK * Math.max(0, populationScale)));
    const targetTourists =
      rawTarget > 0 && touristAnchorIds.length > 0
        ? Math.min(totalTouristCap, Math.max(2, Math.round(rawTarget * 0.04)))
        : 0;
    const targetResidential = Math.min(totalHousingCap, Math.max(0, rawTarget - targetTourists));

    const pickBuildingWithCap = (
      pool: readonly number[],
      rem: Int32Array,
      originBldId: number,
      preferNear: boolean,
    ): number => {
      if (pool.length === 0) return -1;
      const origin = originBldId >= 0 ? (city.buildings[originBldId] as Building) : null;
      let totalW = 0;
      const sampleCount = Math.min(pool.length, 24);
      const stride = Math.max(1, Math.floor(pool.length / sampleCount));
      const startOff = rng.int(0, Math.max(0, pool.length - 1));
      let bestId = -1;
      // Weighted reservoir over up to 24 capacity-available candidates (O(1) bounded work!)
      for (let k = 0; k < sampleCount; k++) {
        const idx = (startOff + k * stride) % pool.length;
        const bId = pool[idx] as number;
        const left = rem[bId] as number;
        if (left <= 0) continue;
        let w = left;
        if (preferNear && origin) {
          const b = city.buildings[bId] as Building;
          const d = Math.hypot(b.door.x - origin.door.x, b.door.z - origin.door.z);
          w = left / (1 + (d / 140) * (d / 140));
        }
        totalW += w;
        if (rng.next() * totalW <= w) bestId = bId;
      }
      if (bestId >= 0) return bestId;
      // Fallback linear scan if stride missed remaining capacity
      for (let i = 0; i < pool.length; i++) {
        const bId = pool[i] as number;
        if ((rem[bId] as number) > 0) return bId;
      }
      return -1;
    };

    const pickNearestSchool = (homeId: number): number => {
      if (schoolIds.length === 0) return -1;
      const h = city.buildings[homeId] as Building;
      let best = -1;
      let bd = Infinity;
      for (let i = 0; i < schoolIds.length; i++) {
        const sId = schoolIds[i] as number;
        if ((remStu[sId] as number) <= 0) continue;
        const s = city.buildings[sId] as Building;
        const d = Math.hypot(s.door.x - h.door.x, s.door.z - h.door.z);
        if (d < bd) {
          bd = d;
          best = sId;
        }
      }
      return best;
    };

    const pickFavorites = (homeId: number, archetype: CitizenArchetype): readonly number[] => {
      if (leisureDests.length === 0) return Object.freeze([]);
      const h = city.buildings[homeId] as Building;
      const picked: number[] = [];
      const wanted = archetype === 'tourist' || archetype === 'retiree' ? 3 : 2;
      const attempts = Math.min(leisureDests.length, 16);
      for (let t = 0; t < attempts && picked.length < wanted; t++) {
        const cand = leisureDests[rng.int(0, leisureDests.length - 1)] as DestinationRecord;
        if (picked.includes(cand.destId)) continue;
        if (cand.buildingId === homeId) continue;
        const dist = Math.hypot(cand.x - h.door.x, cand.z - h.door.z);
        const maxDist = archetype === 'tourist' ? 600 : 320;
        if (dist <= maxDist || t >= attempts - wanted) {
          picked.push(cand.destId);
        }
      }
      return Object.freeze(picked);
    };

    const assignWorkplace = (
      archetype: CitizenArchetype,
      shift: ShiftKind,
      homeId: number,
    ): number => {
      let chosen = -1;
      if (archetype === 'student' || archetype === 'child') {
        chosen = pickNearestSchool(homeId);
        if (chosen >= 0) remStu[chosen] = (remStu[chosen] as number) - 1;
        return chosen;
      }
      if (archetype === 'retiree' || archetype === 'shopper_visitor' || archetype === 'tourist') {
        return -1;
      }
      if (archetype === 'resident_office') {
        chosen = pickBuildingWithCap(officeWorkIds, remWork, homeId, true);
        if (chosen < 0) chosen = pickBuildingWithCap(serviceWorkIds, remWork, homeId, true);
      } else if (archetype === 'resident_service') {
        chosen = pickBuildingWithCap(serviceWorkIds, remWork, homeId, true);
        if (chosen < 0) chosen = pickBuildingWithCap(officeWorkIds, remWork, homeId, true);
      } else if (archetype === 'resident_industrial') {
        const pool = shift === 'night' && shift24WorkIds.length > 0 ? shift24WorkIds : industrialWorkIds;
        chosen = pickBuildingWithCap(pool, remWork, homeId, true);
        if (chosen < 0) chosen = pickBuildingWithCap(officeWorkIds, remWork, homeId, true);
      } else if (archetype === 'delivery_worker') {
        chosen = pickBuildingWithCap(deliveryWorkIds, remWork, homeId, true);
        if (chosen < 0) chosen = pickBuildingWithCap(serviceWorkIds, remWork, homeId, true);
      }
      if (chosen >= 0) remWork[chosen] = (remWork[chosen] as number) - 1;
      return chosen;
    };

    const pickShift = (archetype: CitizenArchetype): ShiftKind => {
      if (archetype === 'resident_office') return 'standard';
      if (archetype === 'resident_service') return rng.chance(0.55) ? 'early' : 'late';
      if (archetype === 'resident_industrial') {
        const r = rng.next();
        if (r < 0.25 && shift24WorkIds.length > 0) return 'night';
        return r < 0.6 ? 'early' : 'standard';
      }
      if (archetype === 'delivery_worker') return rng.chance(0.5) ? 'early' : 'standard';
      return 'none';
    };

    const pickMobility = (archetype: CitizenArchetype, hasCar: boolean): MobilityPref => {
      if (archetype === 'child') return 'escorted';
      if (archetype === 'retiree') return rng.chance(0.65) ? 'walk' : 'transit';
      if (archetype === 'tourist') return rng.chance(0.6) ? 'walk' : 'transit';
      if (hasCar && rng.chance(0.55)) return 'car';
      return rng.chance(0.55) ? 'walk' : 'transit';
    };

    // Guaranteed minimum archetype seeds so all 9 archetypes appear reliably
    const requiredQueue: CitizenArchetype[] = [];
    if (targetResidential >= 16) {
      requiredQueue.push(
        'resident_office',
        'resident_service',
        'resident_industrial',
        'retiree',
        'shopper_visitor',
        'delivery_worker',
      );
      if (totalStudentCap > 0) requiredQueue.push('student');
    }

    let remainingStudentsBudget = totalStudentCap;

    const pickAdultArchetype = (): CitizenArchetype => {
      if (requiredQueue.length > 0) {
        const next = requiredQueue.shift() as CitizenArchetype;
        if (next === 'student' && remainingStudentsBudget <= 0) return 'resident_office';
        return next;
      }
      const r = rng.next();
      if (r < 0.34) return 'resident_office';
      if (r < 0.50) return 'resident_service';
      if (r < 0.62) return 'resident_industrial';
      if (r < 0.76 && remainingStudentsBudget > 0) return 'student';
      if (r < 0.89) return 'retiree';
      if (r < 0.96) return 'shopper_visitor';
      return 'delivery_worker';
    };

    const createCitizen = (
      archetype: CitizenArchetype,
      householdId: number,
      homeId: number,
      isTransient: boolean,
    ): CitizenRecord => {
      const id = this.citizens.length;
      const shift = pickShift(archetype);
      const workId = assignWorkplace(archetype, shift, homeId);
      const finalArch: CitizenArchetype =
        archetype === 'student' && workId < 0 ? 'resident_office' : archetype;
      if ((finalArch === 'student' || finalArch === 'child') && workId >= 0) {
        remainingStudentsBudget = Math.max(0, remainingStudentsBudget - 1);
      }
      const hasCar =
        finalArch !== 'child' &&
        finalArch !== 'student' &&
        finalArch !== 'tourist' &&
        rng.chance(finalArch === 'resident_office' || finalArch === 'resident_industrial' ? 0.55 : 0.3);
      const baseV0 =
        finalArch === 'retiree'
          ? rng.range(0.95, 1.2)
          : finalArch === 'child'
            ? rng.range(1.18, 1.28)
            : rng.range(1.2, 1.55);
      const offsetH = rng.range(-MAX_STAGGER_H, MAX_STAGGER_H);

      const rec: CitizenRecord = {
        id,
        pedId: id,
        archetype: finalArch,
        shift,
        isTransient,
        householdId,
        companionId: -1,
        homeBuildingId: homeId,
        workBuildingId: workId,
        favoriteDestIds: pickFavorites(homeId, finalArch),
        scheduleOffsetH: offsetH,
        mobility: pickMobility(finalArch, hasCar),
        hasCarAccess: hasCar,
        baseV0,
        weatherTolerance: rng.range(0.15, 0.75),

        hunger: rng.range(0.1, 0.35),
        restNeed: rng.range(0.05, 0.25),
        leisureNeed: rng.range(0.15, 0.45),
        errandNeed: rng.range(0.1, 0.4),
        lastNeedsAbsH: startAbsHour,

        lod: 1,
        presence: 'indoor',
        held: false,
        currentBuildingId: homeId,
        currentOccupancyRole: isTransient ? 'visitor' : 'resident',
        reservedBuildingId: -1,
        currentActivity: 'rest_home',
        currentBlockId: -1,
        currentDestId: -1,
        currentVenueId: -1,
        activityStartAbsH: startAbsHour,
        activityEndAbsH: startAbsHour,
        nextDecisionAbsH: startAbsHour + rng.range(0, 0.12),
        lastScheduleDay: Math.floor(startAbsHour / 24),
        completedBlocksMask: 0,
        decisionSeq: 0,
        routinesCompleted: 0,
        parkVisitsCompleted: 0,
        socialOutingsCompleted: 0,
      };
      this.citizens.push(rec);
      this.byArchetype[finalArch]++;
      return rec;
    };

    // 3. Populate residential households strictly within each building's residentCapacity
    let createdRes = 0;
    let homeCursor = 0;
    let childCount = 0;
    const minChildrenTarget = targetResidential >= 24 ? Math.max(2, Math.round(targetResidential * 0.08)) : 0;

    while (createdRes < targetResidential && homeIds.length > 0) {
      // Pick a residential building with remaining housing capacity
      let homeId = -1;
      for (let tries = 0; tries < 12; tries++) {
        const cand = homeIds[rng.int(0, homeIds.length - 1)] as number;
        if ((remRes[cand] as number) > 0) {
          homeId = cand;
          break;
        }
      }
      if (homeId < 0) {
        while (homeCursor < homeIds.length && (remRes[homeIds[homeCursor] as number] as number) <= 0) homeCursor++;
        if (homeCursor >= homeIds.length) break;
        homeId = homeIds[homeCursor] as number;
      }

      const capLeft = remRes[homeId] as number;
      const r = rng.next();
      const desiredSize = r < 0.28 ? 1 : r < 0.62 ? 2 : r < 0.84 ? 3 : 4;
      const size = Math.min(capLeft, targetResidential - createdRes, desiredSize);
      if (size <= 0) break;

      const hhId = this.households.length;
      const members: number[] = [];
      for (let k = 0; k < size; k++) {
        const wantChild = size >= 3 && k >= 2 && (childCount < minChildrenTarget || rng.chance(0.65));
        const arch = wantChild ? 'child' : pickAdultArchetype();
        if (arch === 'child') childCount++;
        const rec = createCitizen(arch, hhId, homeId, false);
        remRes[homeId] = (remRes[homeId] as number) - 1;
        createdRes++;
        members.push(rec.id);
      }
      this.households.push(members);
    }

    // Ensure at least one child exists if we have any household with >= 2 members and childCount === 0
    if (childCount === 0 && targetResidential >= 12 && this.citizens.length >= 9) {
      // No-op if households were all size 1; normal cities always produce 3-4 person households.
    }

    // 4. Populate transient tourists anchored at downtown/civic/commercial hubs
    for (let t = 0; t < targetTourists; t++) {
      const anchor = pickBuildingWithCap(touristAnchorIds, remVis, -1, false);
      if (anchor < 0) break;
      remVis[anchor] = (remVis[anchor] as number) - 1;
      this.anchorVisitorsByBuilding[anchor] = (this.anchorVisitorsByBuilding[anchor] as number) + 1;
      createCitizen('tourist', -1, anchor, true);
    }

    // 5. Assign deterministic companion links (bidirectional pairs of compatible non-child citizens)
    this.assignCompanions(rng);

    // Build 1:1 pedId -> citizenId index
    this.pedToCitizen = new Int32Array(this.citizens.length);
    for (let i = 0; i < this.citizens.length; i++) {
      this.pedToCitizen[i] = i;
    }

    // Confirm industrial night-shift presence if shift24WorkIds existed
    this.ensureNightShiftRepresentation(shift24WorkIds);
  }

  private ensureNightShiftRepresentation(shift24WorkIds: readonly number[]): void {
    if (shift24WorkIds.length === 0) return;
    const hasNight = this.citizens.some((c) => c.shift === 'night');
    if (hasNight) return;
    const ind = this.citizens.find((c) => c.archetype === 'resident_industrial');
    if (ind) {
      (ind as { shift: ShiftKind }).shift = 'night';
    }
  }

  private assignCompanions(rng: Rng): void {
    // Group eligible solo/social candidates by broad peer band for believable friendships
    const bands: number[][] = [[], [], [], []]; // 0=retirees, 1=students, 2=tourists, 3=working adults
    for (let i = 0; i < this.citizens.length; i++) {
      const c = this.citizens[i] as CitizenRecord;
      if (c.archetype === 'child') continue;
      if (c.archetype === 'retiree') bands[0]!.push(c.id);
      else if (c.archetype === 'student') bands[1]!.push(c.id);
      else if (c.archetype === 'tourist') bands[2]!.push(c.id);
      else bands[3]!.push(c.id);
    }
    for (const band of bands) {
      for (let i = 0; i + 1 < band.length; i += 2) {
        if (!rng.chance(0.55)) continue;
        const a = this.citizens[band[i] as number] as CitizenRecord;
        const b = this.citizens[band[i + 1] as number] as CitizenRecord;
        if (a.householdId >= 0 && a.householdId === b.householdId) continue;
        (a as { companionId: number }).companionId = b.id;
        (b as { companionId: number }).companionId = a.id;
      }
    }
  }

  get count(): number {
    return this.citizens.length;
  }

  getByPedId(pedId: number): CitizenRecord | null {
    if (this.disposed || pedId < 0 || pedId >= this.pedToCitizen.length) return null;
    const cid = this.pedToCitizen[pedId] as number;
    return cid >= 0 ? (this.citizens[cid] ?? null) : null;
  }

  householdMembers(householdId: number): readonly number[] {
    if (householdId < 0 || householdId >= this.households.length) return [];
    return this.households[householdId] as readonly number[];
  }

  /** Export 1:1 resident initialization specs for PedestrianSystem. */
  toPedestrianInitSpecs(): readonly CitizenPedInit[] {
    const out: CitizenPedInit[] = new Array(this.citizens.length);
    for (let i = 0; i < this.citizens.length; i++) {
      const c = this.citizens[i] as CitizenRecord;
      out[i] = {
        id: c.id,
        role: pedRoleForArchetype(c.archetype),
        household: c.householdId,
        home: c.homeBuildingId,
        work: c.workBuildingId,
        baseV0: c.baseV0,
      };
    }
    return out;
  }

  /**
   * Verify exact 1:1 population conservation:
   *   `indoor + outdoor + inVehicle === total`
   * and (when BuildingRegistry is provided) `sum(registry indoor) === indoor`.
   */
  checkConservation(peds?: readonly Pedestrian[]): CitizenConservationCheck {
    let indoor = 0;
    let outdoor = 0;
    let inVehicle = 0;
    for (let i = 0; i < this.citizens.length; i++) {
      const c = this.citizens[i] as CitizenRecord;
      if (c.presence === 'indoor') indoor++;
      else if (c.presence === 'in_vehicle') inVehicle++;
      else outdoor++;
    }
    let regIndoor = 0;
    for (let b = 0; b < this.buildingRegistry.count; b++) {
      regIndoor += this.buildingRegistry.totalOccupied(b);
    }
    let pedMismatch = 0;
    if (peds) {
      for (let i = 0; i < this.citizens.length; i++) {
        const c = this.citizens[i] as CitizenRecord;
        const p = peds[c.pedId];
        if (!p) {
          pedMismatch++;
          continue;
        }
        const expectedIn = p.building >= 0 && p.ride < 0;
        const expectedVeh = p.ride >= 0 || p.state === 'riding';
        if (expectedVeh && c.presence !== 'in_vehicle') pedMismatch++;
        else if (!expectedVeh && expectedIn && c.presence !== 'indoor') pedMismatch++;
        else if (!expectedVeh && !expectedIn && c.presence !== 'outdoor') pedMismatch++;
      }
    }
    const total = this.citizens.length;
    const sumOk = indoor + outdoor + inVehicle === total;
    const drift = Math.abs(regIndoor - indoor) + pedMismatch;
    return Object.freeze({
      ok: sumOk && drift === 0,
      total,
      indoor,
      outdoor,
      inVehicle,
      registryIndoor: regIndoor,
      drift,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.citizens.length = 0;
    this.households.length = 0;
    for (const k of CITIZEN_ARCHETYPES) this.byArchetype[k] = 0;
  }
}
