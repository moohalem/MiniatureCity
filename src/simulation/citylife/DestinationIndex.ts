/**
 * Deterministic spatial destination index for buildings, mixed-use storefronts,
 * parks, civic plazas, eligible outdoor school grounds, and transit bus stops.
 *
 * - Bounded flat CSR spatial buckets (zero per-query array allocation via
 *   `queryInto` + pre-allocated `DestinationQueryBuffer`).
 * - Filters by reachability, activity compatibility bitmask, facility bitmask,
 *   opening status, and live capacity.
 * - Deterministic ranking (`score DESC`, tie-break `destId ASC`), strictly
 *   capped at `MAX_DESTINATION_RESULTS = 12`.
 * - No citizen-specific preference scoring in Phase 8B (belongs to Phase 8C+).
 *
 * Pure simulation module: zero Three.js imports.
 */
import type { Building, City } from '../../world/City';
import type { ClockView } from '../SimTime';
import type { PedNetwork } from '../pedestrians/PedNetwork';
import type { TrafficNetwork } from '../traffic/TrafficNetwork';
import { PARK_OFFSET } from '../traffic/TrafficNetwork';
import type { BuildingRegistry } from './BuildingRegistry';
import { isVenuePubliclyAvailable } from './ParkVenueProfiles';
import type {
  BuildingProfile,
  DestinationCandidate,
  DestinationKind,
  DestinationQuery,
  DestinationQueryBuffer,
  DestinationRecord,
  VenueProfile,
} from './types';
import { ActivityBit, MAX_DESTINATION_RESULTS, VenueFacilityBit } from './types';

function buildingDestKind(p: BuildingProfile): DestinationKind {
  switch (p.category) {
    case 'detached':
    case 'terraced':
    case 'apartment':
      return 'home';
    case 'office':
    case 'highrise':
      return 'office';
    case 'industrial':
      return 'industrial';
    case 'hospital':
    case 'police':
    case 'fire':
      return 'service_station';
    case 'school':
      return 'school';
    case 'civic':
      return 'civic';
    case 'commercial':
      if (p.commercialSubtype === 'bakery' || p.commercialSubtype === 'cafe' || p.commercialSubtype === 'restaurant') {
        return 'restaurant_cafe';
      }
      if (p.commercialSubtype === 'grocery') return 'grocery_market';
      return 'shop_retail';
    default:
      return 'office';
  }
}

function venueDestKind(v: VenueProfile): DestinationKind {
  if (v.archetype === 'civic_plaza') return 'plaza';
  if (v.archetype === 'school_grounds') return 'school_grounds';
  return 'park';
}

/** Allocate a reusable zero-allocation result buffer for hot-path destination queries. */
export function createDestinationQueryBuffer(): DestinationQueryBuffer {
  return {
    destIds: new Int32Array(MAX_DESTINATION_RESULTS),
    scores: new Float64Array(MAX_DESTINATION_RESULTS),
    distances: new Float64Array(MAX_DESTINATION_RESULTS),
    count: 0,
  };
}

export class DestinationIndex {
  readonly destinations: readonly DestinationRecord[];
  readonly venues: readonly VenueProfile[];

  private readonly gx0: number;
  private readonly gz0: number;
  private readonly cellSize: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly bucketStart: Int32Array;
  private readonly bucketItems: Int32Array;
  private readonly venueOccupancy: Uint16Array;
  private readonly venueById: readonly VenueProfile[];
  private disposed = false;

  constructor(
    city: City,
    private readonly registry: BuildingRegistry,
    venues: readonly VenueProfile[],
    pedNet: PedNetwork,
    trafficNet: TrafficNetwork | null = null,
  ) {
    this.venues = venues;
    this.venueById = venues;
    this.venueOccupancy = new Uint16Array(venues.length);

    const records: DestinationRecord[] = [];
    const push = (rec: Omit<DestinationRecord, 'destId'>) => {
      records.push(Object.freeze({ ...rec, destId: records.length }));
    };

    // 1. Buildings (and ground-floor commercial sub-entries for mixed-use apartments)
    for (let i = 0; i < city.buildings.length; i++) {
      const b = city.buildings[i] as Building;
      const p = registry.profiles[i];
      if (!p || !p.destinationEligible) continue;
      const nodeId = pedNet.doorNode[b.id] ?? -1;
      const primaryMask = p.isMixedUse
        ? p.activityMask & ~p.commercialActivityMask
        : p.activityMask;

      push({
        kind: buildingDestKind(p),
        label: b.name,
        blockId: b.blockId,
        buildingId: b.id,
        venueId: -1,
        slotId: -1,
        nodeId,
        x: b.door.x,
        z: b.door.z,
        activityMask: primaryMask,
        facilityMask: VenueFacilityBit.NONE,
        baseAttraction: p.baseAttraction,
        capacity: p.capacity.total,
        commercialSubEntry: false,
      });

      if (p.isMixedUse && p.commercialActivityMask !== ActivityBit.NONE) {
        push({
          kind: 'shop_retail',
          label: `${b.name} (Shops)`,
          blockId: b.blockId,
          buildingId: b.id,
          venueId: -1,
          slotId: -1,
          nodeId,
          x: b.door.x,
          z: b.door.z,
          activityMask: p.commercialActivityMask,
          facilityMask: VenueFacilityBit.NONE,
          baseAttraction: 1.0,
          capacity: p.capacity.visitors,
          commercialSubEntry: true,
        });
      }
    }

    // 2. Public venues: parks, civic plazas, and eligible outdoor school grounds
    for (let i = 0; i < venues.length; i++) {
      const v = venues[i] as VenueProfile;
      if (v.supportedActivities === ActivityBit.NONE || v.maxGatheringCapacity <= 0) continue;
      const entryNode = v.entryNodeIds.length > 0 ? (v.entryNodeIds[0] as number) : -1;
      push({
        kind: venueDestKind(v),
        label: v.name,
        blockId: v.blockId,
        buildingId: -1,
        venueId: v.venueId,
        slotId: -1,
        nodeId: entryNode,
        x: v.x,
        z: v.z,
        activityMask: v.supportedActivities,
        facilityMask: v.facilities,
        baseAttraction: v.baseAttraction,
        capacity: v.maxGatheringCapacity,
        commercialSubEntry: false,
      });
    }

    // 3. Transit bus stops from TrafficNetwork (when present)
    if (trafficNet) {
      const pt = { x: 0, z: 0, hx: 0, hz: 0 };
      const curbOffset = trafficNet.roads.roadWidth / 2 - trafficNet.roads.laneWidth / 2 - PARK_OFFSET + 1.4;
      for (let i = 0; i < trafficNet.slots.length; i++) {
        const s = trafficNet.slots[i];
        if (!s || s.kind !== 'bus') continue;
        trafficNet.pointAt(s.lane, s.s, pt, PARK_OFFSET + curbOffset);
        const acc = pedNet.curbAccess(pt.x, pt.z);
        push({
          kind: 'transit_stop',
          label: `Bus Stop #${s.id}`,
          blockId: s.block,
          buildingId: -1,
          venueId: -1,
          slotId: s.id,
          nodeId: acc ? acc.node : -1,
          x: pt.x,
          z: pt.z,
          activityMask: ActivityBit.WAIT_TRANSIT,
          facilityMask: VenueFacilityBit.NONE,
          baseAttraction: 1.0,
          capacity: 12,
          commercialSubEntry: false,
        });
      }
    }

    this.destinations = records;

    // Build flat CSR spatial grid buckets (cell size = road pitch for compact, bounded lookups)
    const bb = city.bounds;
    this.cellSize = Math.max(24, city.roads.pitch);
    this.gx0 = bb.x0 - this.cellSize * 0.5;
    this.gz0 = bb.z0 - this.cellSize * 0.5;
    this.cols = Math.max(1, Math.ceil((bb.x1 - bb.x0 + this.cellSize) / this.cellSize));
    this.rows = Math.max(1, Math.ceil((bb.z1 - bb.z0 + this.cellSize) / this.cellSize));
    const totalCells = this.cols * this.rows;

    const counts = new Int32Array(totalCells);
    const cellOf = new Int32Array(records.length);
    for (let i = 0; i < records.length; i++) {
      const d = records[i] as DestinationRecord;
      const ci = this.clampCol(Math.floor((d.x - this.gx0) / this.cellSize));
      const cj = this.clampRow(Math.floor((d.z - this.gz0) / this.cellSize));
      const cell = cj * this.cols + ci;
      cellOf[i] = cell;
      counts[cell] = (counts[cell] as number) + 1;
    }

    const start = new Int32Array(totalCells + 1);
    for (let c = 0; c < totalCells; c++) {
      start[c + 1] = (start[c] as number) + (counts[c] as number);
    }
    const items = new Int32Array(records.length);
    const fill = new Int32Array(totalCells);
    fill.set(start.subarray(0, totalCells));
    for (let i = 0; i < records.length; i++) {
      const cell = cellOf[i] as number;
      const idx = fill[cell] as number;
      items[idx] = i;
      fill[cell] = idx + 1;
    }
    this.bucketStart = start;
    this.bucketItems = items;
  }

  private clampCol(ci: number): number {
    return ci < 0 ? 0 : ci >= this.cols ? this.cols - 1 : ci;
  }

  private clampRow(cj: number): number {
    return cj < 0 ? 0 : cj >= this.rows ? this.rows - 1 : cj;
  }

  /** Set current observed occupancy for a public venue (clamped to `[0, maxGatheringCapacity]`). */
  setVenueOccupancy(venueId: number, count: number): void {
    if (this.disposed || venueId < 0 || venueId >= this.venueOccupancy.length) return;
    const cap = (this.venueById[venueId] as VenueProfile).maxGatheringCapacity;
    this.venueOccupancy[venueId] = Math.max(0, Math.min(cap, Math.round(count)));
  }

  venueOccupancyOf(venueId: number): number {
    if (this.disposed || venueId < 0 || venueId >= this.venueOccupancy.length) return 0;
    return this.venueOccupancy[venueId] as number;
  }

  /** Check whether a destination record is currently open/accessible at `clock`. */
  isDestinationOpen(d: DestinationRecord, clock: ClockView, allowWeekdaySchoolGrounds = false): boolean {
    if (this.disposed) return false;
    if (d.buildingId >= 0) {
      return d.commercialSubEntry
        ? this.registry.isCommercialOpen(d.buildingId, clock)
        : this.registry.isOpen(d.buildingId, clock);
    }
    if (d.venueId >= 0) {
      const v = this.venueById[d.venueId];
      if (!v) return false;
      return isVenuePubliclyAvailable(v, clock, allowWeekdaySchoolGrounds);
    }
    // Transit bus stops are always open when reachable
    return d.nodeId >= 0;
  }

  /** Remaining available capacity for `d` (>= 0). */
  availableCapacityOf(d: DestinationRecord): number {
    if (this.disposed) return 0;
    if (d.buildingId >= 0) {
      if (d.commercialSubEntry) {
        const cap = this.registry.visitorCapacity[d.buildingId] as number;
        const used = (this.registry.visitorsInside[d.buildingId] as number) + (this.registry.pendingArrivals[d.buildingId] as number);
        return cap > used ? cap - used : 0;
      }
      return this.registry.availableCapacity(d.buildingId);
    }
    if (d.venueId >= 0) {
      const used = this.venueOccupancy[d.venueId] as number;
      return d.capacity > used ? d.capacity - used : 0;
    }
    return d.capacity;
  }

  /**
   * Zero-allocation hot-path spatial query.
   * Writes up to `min(12, query.limit ?? 12)` highest-scoring deterministic
   * candidates into `out`, sorted by `score DESC`, tie-broken by `destId ASC`.
   */
  queryInto(query: DestinationQuery, clock: ClockView, out: DestinationQueryBuffer): number {
    out.count = 0;
    if (this.disposed) return 0;

    const limit = Math.max(0, Math.min(MAX_DESTINATION_RESULTS, query.limit ?? MAX_DESTINATION_RESULTS));
    if (limit === 0) return 0;

    const maxRadius = query.maxRadius ?? 450;
    const maxRadiusSq = maxRadius * maxRadius;
    const refRadius = Math.max(40, maxRadius * 0.45);
    const invRefSq = 1 / (refRadius * refRadius);
    const requireOpen = query.requireOpen ?? true;
    const requireCap = query.requireCapacity ?? true;
    const reachableOnly = query.reachableOnly ?? true;
    const reqFac = query.requiredFacilities ?? 0;
    const exclBld = query.excludeBuildingId ?? -1;
    const actMask = query.activityMask;
    const kinds = query.kinds;
    const allowWeekdaySchool = query.allowWeekdaySchoolGrounds ?? false;

    const cMin = this.clampCol(Math.floor((query.x - maxRadius - this.gx0) / this.cellSize));
    const cMax = this.clampCol(Math.floor((query.x + maxRadius - this.gx0) / this.cellSize));
    const rMin = this.clampRow(Math.floor((query.z - maxRadius - this.gz0) / this.cellSize));
    const rMax = this.clampRow(Math.floor((query.z + maxRadius - this.gz0) / this.cellSize));

    const outIds = out.destIds;
    const outScores = out.scores;
    const outDists = out.distances;
    let count = 0;

    for (let cj = rMin; cj <= rMax; cj++) {
      const rowBase = cj * this.cols;
      for (let ci = cMin; ci <= cMax; ci++) {
        const cell = rowBase + ci;
        const s0 = this.bucketStart[cell] as number;
        const s1 = this.bucketStart[cell + 1] as number;
        for (let k = s0; k < s1; k++) {
          const id = this.bucketItems[k] as number;
          const d = this.destinations[id] as DestinationRecord;

          if (reachableOnly && d.nodeId < 0) continue;
          if (exclBld >= 0 && d.buildingId === exclBld) continue;
          if (actMask !== 0 && (d.activityMask & actMask) === 0) continue;
          if (reqFac !== 0 && (d.facilityMask & reqFac) !== reqFac) continue;
          if (kinds !== undefined && kinds.length > 0 && !kinds.includes(d.kind)) continue;

          const dx = d.x - query.x;
          const dz = d.z - query.z;
          const distSq = dx * dx + dz * dz;
          if (distSq > maxRadiusSq) continue;

          if (requireOpen && !this.isDestinationOpen(d, clock, allowWeekdaySchool)) continue;

          const avail = this.availableCapacityOf(d);
          if (requireCap && avail <= 0) continue;

          const capFactor = d.capacity > 0 ? Math.min(1, avail / d.capacity) : 0;
          const score = d.baseAttraction * (0.25 + 0.75 * capFactor) / (1 + distSq * invRefSq);
          if (score <= 0) continue;

          // Bounded deterministic insertion into top-`limit` (score DESC, destId ASC)
          if (count === limit) {
            const worstScore = outScores[count - 1] as number;
            const worstId = outIds[count - 1] as number;
            if (score < worstScore || (score === worstScore && id >= worstId)) continue;
          }

          let pos = count < limit ? count : limit - 1;
          while (pos > 0) {
            const prevScore = outScores[pos - 1] as number;
            const prevId = outIds[pos - 1] as number;
            if (score > prevScore || (score === prevScore && id < prevId)) {
              outIds[pos] = prevId;
              outScores[pos] = prevScore;
              outDists[pos] = outDists[pos - 1] as number;
              pos--;
            } else {
              break;
            }
          }
          outIds[pos] = id;
          outScores[pos] = score;
          outDists[pos] = Math.sqrt(distSq);
          if (count < limit) count++;
        }
      }
    }

    out.count = count;
    return count;
  }

  /** Convenience query returning up to 12 `DestinationCandidate` objects (non-hot-path). */
  query(query: DestinationQuery, clock: ClockView): DestinationCandidate[] {
    const buf = createDestinationQueryBuffer();
    const n = this.queryInto(query, clock, buf);
    const results: DestinationCandidate[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const destId = buf.destIds[i] as number;
      results[i] = {
        destId,
        score: buf.scores[i] as number,
        distance: buf.distances[i] as number,
        destination: this.destinations[destId] as DestinationRecord,
      };
    }
    return results;
  }

  dispose(): void {
    this.disposed = true;
    this.venueOccupancy.fill(0);
  }
}
