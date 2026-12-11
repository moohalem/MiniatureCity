/**
 * Deterministic derivation of park, civic-plaza, and outdoor school-ground
 * venue capability profiles from generated City, PedNetwork, and optional
 * TrafficNetwork data.
 *
 * - Zero RNG consumption, zero CityGenerator edits, zero Three.js imports.
 * - Supports all 5 venue archetypes: central_park, community_park,
 *   neighborhood_park, civic_plaza, and school_grounds.
 * - Enforces explicit weekend/holiday community-use policy on outdoor school
 *   grounds while keeping school building interiors permanently restricted.
 */
import type { Block, City, Primitive } from '../../world/City';
import { rectCx, rectCz, rectD, rectHas, rectW } from '../../world/City';
import type { ClockView } from '../SimTime';
import { parkName } from '../events/CityEvents';
import type { PedNetwork } from '../pedestrians/PedNetwork';
import type { TrafficNetwork } from '../traffic/TrafficNetwork';
import type {
  ActivityMask,
  OperatingSchedule,
  OperatingWindow,
  SchoolFacilityAvailability,
  VenueArchetype,
  VenueFacilityMask,
  VenueProfile,
  VenueRestrictions,
} from './types';
import { ActivityBit, VenueFacilityBit } from './types';
import { SCHED_24_7 } from './BuildingProfiles';

const CLOSED_WIN: OperatingWindow = Object.freeze({ openH: 0, closeH: 0, closed: true });
const SCHOOL_GROUNDS_PUBLIC_WIN: OperatingWindow = Object.freeze({ openH: 8.0, closeH: 20.0 });
const SCHOOL_GROUNDS_LIT_WIN: OperatingWindow = Object.freeze({ openH: 8.0, closeH: 21.0 });

const SCHED_SCHOOL_GROUNDS: OperatingSchedule = Object.freeze({
  weekday: CLOSED_WIN,
  weekend: SCHOOL_GROUNDS_PUBLIC_WIN,
  holiday: SCHOOL_GROUNDS_PUBLIC_WIN,
});

const SCHED_SCHOOL_GROUNDS_LIT: OperatingSchedule = Object.freeze({
  weekday: CLOSED_WIN,
  weekend: SCHOOL_GROUNDS_LIT_WIN,
  holiday: SCHOOL_GROUNDS_LIT_WIN,
});

const ELIGIBLE_SCHOOL_OUTDOOR_MASK: VenueFacilityMask =
  VenueFacilityBit.SPORTS_FIELD |
  VenueFacilityBit.SPORTS_COURT |
  VenueFacilityBit.PLAYGROUND |
  VenueFacilityBit.WALKING_PATHS;

// ------------------------------------------------------------------ spatial helpers

function blockHasPlayground(details: readonly Primitive[], blk: Block): boolean {
  // Matches Parks.ts#L155-L160 and CityGenerator.ts#L541-L545: sand pad + play equipment (paint/metal >= 1.5 m)
  const sandPads: Primitive[] = [];
  for (let i = 0; i < details.length; i++) {
    const d = details[i] as Primitive;
    if (d.mat === 'sand' && d.sx >= 6 && d.sz >= 4 && rectHas(blk.inner, d.cx, d.cz)) {
      sandPads.push(d);
    }
  }
  if (sandPads.length === 0) return false;
  for (let i = 0; i < details.length; i++) {
    const d = details[i] as Primitive;
    if ((d.mat === 'paint' || d.mat === 'metal') && d.sy >= 1.5 && rectHas(blk.inner, d.cx, d.cz)) {
      for (let j = 0; j < sandPads.length; j++) {
        const s = sandPads[j] as Primitive;
        if (Math.hypot(d.cx - s.cx, d.cz - s.cz) <= 6.5) return true;
      }
    }
  }
  return false;
}

function blockHasBandstand(details: readonly Primitive[], blk: Block): boolean {
  for (let i = 0; i < details.length; i++) {
    const d = details[i] as Primitive;
    if (d.shape === 'cone' && d.mat === 'roof' && d.y > 2 && rectHas(blk.inner, d.cx, d.cz)) {
      return true;
    }
  }
  return false;
}

function blockHasSportsField(details: readonly Primitive[], blk: Block): boolean {
  // Matches CityGenerator.ts#L523-L537: rubber running track enclosing marked grass field
  let hasTrack = false;
  let hasFieldGrass = false;
  for (let i = 0; i < details.length; i++) {
    const d = details[i] as Primitive;
    if (!rectHas(blk.inner, d.cx, d.cz)) continue;
    if (d.mat === 'rubber' && d.sx * d.sz >= 80) hasTrack = true;
    if (d.mat === 'grass' && d.sx * d.sz >= 60) hasFieldGrass = true;
  }
  return hasTrack && hasFieldGrass;
}

function blockHasPavedHub(details: readonly Primitive[], blk: Block): boolean {
  let pavedArea = 0;
  for (let i = 0; i < details.length; i++) {
    const d = details[i] as Primitive;
    if (d.mat === 'paving' && rectHas(blk.inner, d.cx, d.cz)) {
      pavedArea += d.sx * d.sz;
    }
  }
  return pavedArea >= 40;
}

function probeUsableDryArea(blk: Block, pedNet: PedNetwork): { usableAreaM2: number; hasStagePad: boolean } {
  const I = blk.inner;
  const step = 2.5;
  const cellArea = step * step;
  const cols = Math.max(1, Math.floor((I.x1 - I.x0 - 2) / step));
  const rows = Math.max(1, Math.floor((I.z1 - I.z0 - 2) / step));
  const dry = new Uint8Array(cols * rows);
  let dryCells = 0;
  for (let r = 0; r < rows; r++) {
    const z = I.z0 + 1 + (r + 0.5) * step;
    for (let c = 0; c < cols; c++) {
      const x = I.x0 + 1 + (c + 0.5) * step;
      if (pedNet.standableDry(x, z, 0.45)) {
        dry[r * cols + c] = 1;
        dryCells++;
      }
    }
  }
  // Check for a contiguous 10 m × 6 m clear dry pad (4 × 3 or 3 × 4 cells at 2.5 m)
  let hasStagePad = false;
  const checkRect = (wCells: number, hCells: number): boolean => {
    if (cols < wCells || rows < hCells) return false;
    for (let r = 0; r <= rows - hCells; r++) {
      for (let c = 0; c <= cols - wCells; c++) {
        let ok = true;
        for (let dr = 0; dr < hCells && ok; dr++) {
          const base = (r + dr) * cols + c;
          for (let dc = 0; dc < wCells; dc++) {
            if (dry[base + dc] === 0) {
              ok = false;
              break;
            }
          }
        }
        if (ok) return true;
      }
    }
    return false;
  };
  if (checkRect(4, 3) || checkRect(3, 4)) hasStagePad = true;
  return { usableAreaM2: Math.round(dryCells * cellArea), hasStagePad };
}

function adjacentToCommercialOrDowntown(city: City, blk: Block): boolean {
  if (blk.district === 'downtown' || blk.district === 'commercial') return true;
  for (let i = 0; i < city.blocks.length; i++) {
    const o = city.blocks[i] as Block;
    if (Math.abs(o.i - blk.i) + Math.abs(o.j - blk.j) === 1) {
      if (o.district === 'downtown' || o.district === 'commercial' || o.kind === 'civic-plaza') return true;
    }
  }
  return false;
}

function computeMainConnectedComponent(pedNet: PedNetwork): Uint8Array {
  const n = pedNet.nodes.length;
  const seen = new Uint8Array(n);
  if (n === 0) return seen;
  const stack: number[] = [0];
  seen[0] = 1;
  while (stack.length > 0) {
    const cur = stack.pop() as number;
    const node = pedNet.nodes[cur];
    if (!node) continue;
    for (let i = 0; i < node.edges.length; i++) {
      const e = pedNet.edges[node.edges[i] as number];
      if (!e) continue;
      const nb = e.a === cur ? e.b : e.a;
      if (!seen[nb]) {
        seen[nb] = 1;
        stack.push(nb);
      }
    }
  }
  return seen;
}

// ------------------------------------------------------------------ school availability policy

/**
 * Check whether an operating window is open at `hour` (in `[0, 24)`).
 * Correctly handles `closed`, `alwaysOpen`, normal `[openH, closeH)`, and overnight wrap (`openH > closeH`).
 */
export function isOperatingWindowOpen(window: OperatingWindow, hour: number): boolean {
  if (window.closed) return false;
  if (window.alwaysOpen || (window.openH <= 0 && window.closeH >= 24)) return true;
  const h = ((hour % 24) + 24) % 24;
  if (window.openH === window.closeH) return false;
  if (window.openH < window.closeH) return h >= window.openH && h < window.closeH;
  // Overnight wrap (e.g. 11:00..00:30 or 20:00..04:00)
  return h >= window.openH || h < window.closeH;
}

/**
 * Evaluate the approved Phase 8B school-grounds community-use policy.
 * - Outdoor facilities (sports field, court, playground, walking paths) may open
 *   for community activities on weekends and holidays during public hours.
 * - Weekday school use remains restricted unless `allowWeekdayOverride` is true.
 * - School building interiors (classrooms) are NEVER publicly accessible.
 */
export function evaluateSchoolGroundsAvailability(
  venue: VenueProfile,
  clock: ClockView,
  allowWeekdayOverride = false,
): SchoolFacilityAvailability {
  const eligibleOutdoor = venue.facilities & ELIGIBLE_SCHOOL_OUTDOOR_MASK;
  if (eligibleOutdoor === 0) {
    return {
      available: false,
      eligibleOutdoorFacilities: 0,
      interiorPublicAccess: false,
      reason: 'no_eligible_outdoor_facility',
    };
  }
  if (!venue.reachable) {
    return {
      available: false,
      eligibleOutdoorFacilities: eligibleOutdoor,
      interiorPublicAccess: false,
      reason: 'unreachable',
    };
  }
  if (clock.dayKind === 'weekday') {
    if (!allowWeekdayOverride) {
      return {
        available: false,
        eligibleOutdoorFacilities: eligibleOutdoor,
        interiorPublicAccess: false,
        reason: 'weekday_school_restricted',
      };
    }
    const open = isOperatingWindowOpen(venue.publicSchedule.weekend, clock.hour);
    return {
      available: open,
      eligibleOutdoorFacilities: eligibleOutdoor,
      interiorPublicAccess: false,
      reason: open ? 'available_policy_override' : 'outside_public_hours',
    };
  }
  const win = venue.publicSchedule[clock.dayKind];
  if (!isOperatingWindowOpen(win, clock.hour)) {
    return {
      available: false,
      eligibleOutdoorFacilities: eligibleOutdoor,
      interiorPublicAccess: false,
      reason: 'outside_public_hours',
    };
  }
  return {
    available: true,
    eligibleOutdoorFacilities: eligibleOutdoor,
    interiorPublicAccess: false,
    reason: clock.dayKind === 'holiday' ? 'available_holiday_community' : 'available_weekend_community',
  };
}

/**
 * Evaluate whether any public venue (park, civic plaza, or school grounds) is
 * publicly open now. Zero-allocation hot-path equivalent of
 * `evaluateSchoolGroundsAvailability(...).available`.
 */
export function isVenuePubliclyAvailable(
  venue: VenueProfile,
  clock: ClockView,
  allowWeekdaySchoolGrounds = false,
): boolean {
  if (!venue.reachable) return false;
  if (venue.archetype === 'school_grounds') {
    if ((venue.facilities & ELIGIBLE_SCHOOL_OUTDOOR_MASK) === 0) return false;
    if (clock.dayKind === 'weekday') {
      return allowWeekdaySchoolGrounds && isOperatingWindowOpen(venue.publicSchedule.weekend, clock.hour);
    }
    return isOperatingWindowOpen(venue.publicSchedule[clock.dayKind], clock.hour);
  }
  return isOperatingWindowOpen(venue.publicSchedule[clock.dayKind], clock.hour);
}

// ------------------------------------------------------------------ main derivation

/**
 * Derive typed venue capability profiles for all parks, civic plazas, and
 * outdoor school grounds in `city`. Deterministic, zero RNG, zero Three.js.
 */
export function deriveParkVenueProfiles(
  city: City,
  pedNet: PedNetwork,
  trafficNet: TrafficNetwork | null = null,
): readonly VenueProfile[] {
  const connected = computeMainConnectedComponent(pedNet);

  // Pre-count seats, spots, path edges, lamps, parking slots, and buildings per block
  const seatsByBlock = new Int32Array(city.blocks.length);
  const spotsByBlock = new Int32Array(city.blocks.length);
  const pathEdgesByBlock = new Int32Array(city.blocks.length);
  const lampsByBlock = new Int32Array(city.blocks.length);
  const parkingByBlock = new Int32Array(city.blocks.length);
  const entryNodesByBlock: number[][] = city.blocks.map(() => []);

  for (const s of pedNet.seats) {
    if (s.block >= 0 && s.block < seatsByBlock.length && s.node >= 0 && connected[s.node]) {
      seatsByBlock[s.block] = (seatsByBlock[s.block] as number) + 1;
    }
  }
  for (const sp of pedNet.spots) {
    if (sp.block >= 0 && sp.block < spotsByBlock.length && sp.node >= 0 && connected[sp.node]) {
      spotsByBlock[sp.block] = (spotsByBlock[sp.block] as number) + 1;
    }
  }
  for (const e of pedNet.edges) {
    if (e.kind === 'path' && e.block >= 0 && e.block < pathEdgesByBlock.length) {
      pathEdgesByBlock[e.block] = (pathEdgesByBlock[e.block] as number) + 1;
    }
  }
  for (const n of pedNet.nodes) {
    if (n.block >= 0 && n.block < entryNodesByBlock.length && n.kind === 'path' && connected[n.id]) {
      (entryNodesByBlock[n.block] as number[]).push(n.id);
    }
  }
  for (const pr of city.props) {
    if (pr.kind !== 'lamp') continue;
    for (let i = 0; i < city.blocks.length; i++) {
      if (rectHas((city.blocks[i] as Block).rect, pr.x, pr.z)) {
        lampsByBlock[i] = (lampsByBlock[i] as number) + 1;
        break;
      }
    }
  }
  if (trafficNet) {
    for (const sl of trafficNet.slots) {
      if (sl.kind === 'park' && sl.block >= 0 && sl.block < parkingByBlock.length) {
        parkingByBlock[sl.block] = (parkingByBlock[sl.block] as number) + 1;
      }
    }
  }

  // First pass: probe parks so we can deterministically identify central_park vs community/neighborhood parks
  interface RawVenue {
    block: Block;
    totalAreaM2: number;
    usableAreaM2: number;
    hasStagePad: boolean;
    centralityRank: number;
  }
  const parkCandidates: RawVenue[] = [];
  const otherCandidates: RawVenue[] = [];
  const cxCity = rectCx(city.bounds);
  const czCity = rectCz(city.bounds);

  for (const blk of city.blocks) {
    if (blk.kind !== 'park' && blk.kind !== 'civic-plaza' && blk.kind !== 'school') continue;
    const totalAreaM2 = Math.round(rectW(blk.inner) * rectD(blk.inner));
    const probe = probeUsableDryArea(blk, pedNet);
    const distCenter = Math.hypot(rectCx(blk.inner) - cxCity, rectCz(blk.inner) - czCity);
    const raw: RawVenue = {
      block: blk,
      totalAreaM2,
      usableAreaM2: probe.usableAreaM2,
      hasStagePad: probe.hasStagePad,
      centralityRank: distCenter,
    };
    if (blk.kind === 'park') parkCandidates.push(raw);
    else otherCandidates.push(raw);
  }

  // Determine central park(s): highest usable dry area (tie-break by centrality, then ascending block.id)
  const sortedParks = parkCandidates
    .slice()
    .sort((a, b) => b.usableAreaM2 - a.usableAreaM2 || a.centralityRank - b.centralityRank || a.block.id - b.block.id);
  const centralParkIds = new Set<number>();
  if (sortedParks.length > 0) {
    const centralCount = sortedParks.length >= 6 ? 2 : 1;
    for (let k = 0; k < centralCount && k < sortedParks.length; k++) {
      const p = sortedParks[k] as RawVenue;
      if (p.usableAreaM2 >= 260) centralParkIds.add(p.block.id);
    }
  }

  // Assemble all venue profiles sorted deterministically by ascending block.id
  const allRaw = [...parkCandidates, ...otherCandidates].sort((a, b) => a.block.id - b.block.id);
  const profiles: VenueProfile[] = [];

  for (const raw of allRaw) {
    const blk = raw.block;
    const seatCount = seatsByBlock[blk.id] as number;
    const spotCount = spotsByBlock[blk.id] as number;
    const pathEdges = pathEdgesByBlock[blk.id] as number;
    const lampCount = lampsByBlock[blk.id] as number;
    const nearbyParkingSlots = trafficNet ? (parkingByBlock[blk.id] as number) : Math.floor((rectW(blk.rect) + rectD(blk.rect)) / 12);
    const hasPower = blk.kind === 'civic-plaza' || blk.kind === 'school' || centralParkIds.has(blk.id) || adjacentToCommercialOrDowntown(city, blk);
    const hasLighting = lampCount >= 4;
    const hasParking = nearbyParkingSlots >= 6;
    const hasPlayground = blockHasPlayground(city.details, blk);
    const hasSportsField = blockHasSportsField(city.details, blk);
    const hasBandstand = blockHasBandstand(city.details, blk);

    // Entry nodes: prefer connected interior 'path' nodes; for parks/plazas without interior paths, fall back to sidewalk only if non-school
    let entryNodes = (entryNodesByBlock[blk.id] as number[]).slice().sort((a, b) => a - b);
    if (entryNodes.length === 0 && blk.kind !== 'school') {
      // Fallback: connected sidewalk nodes bordering this block
      const sideFallbacks: number[] = [];
      for (const n of pedNet.nodes) {
        if (n.block === blk.id && (n.kind === 'side' || n.kind === 'corner') && connected[n.id]) sideFallbacks.push(n.id);
      }
      entryNodes = sideFallbacks.sort((a, b) => a - b);
    }
    const reachable = entryNodes.length > 0;

    let archetype: VenueArchetype;
    let facilities: VenueFacilityMask = VenueFacilityBit.NONE;
    let activities: ActivityMask = ActivityBit.NONE;
    let maxCapacity: number;
    let baseAttraction: number;
    let schedule: OperatingSchedule = SCHED_24_7;
    let restrictions: VenueRestrictions;
    let name: string;
    let buildingId = -1;

    if (blk.kind === 'civic-plaza') {
      archetype = 'civic_plaza';
      const hall = city.buildings.find((b) => b.blockId === blk.id && b.category === 'civic');
      buildingId = hall ? hall.id : -1;
      name = hall ? `${hall.name} Plaza` : 'Civic Plaza';
      facilities |= VenueFacilityBit.OPEN_PLAZA;
      if (seatCount > 0) facilities |= VenueFacilityBit.PUBLIC_SEATING;
      if (pathEdges >= 2) facilities |= VenueFacilityBit.WALKING_PATHS;
      if (raw.usableAreaM2 >= 180) facilities |= VenueFacilityBit.MARKET_AREA;
      if (raw.hasStagePad) facilities |= VenueFacilityBit.STAGE;
      if (hasParking) facilities |= VenueFacilityBit.PARKING_ACCESS;
      if ((facilities & VenueFacilityBit.MARKET_AREA) && hasParking) facilities |= VenueFacilityBit.FOOD_STALL_AREA;
      if (hasLighting) facilities |= VenueFacilityBit.LIGHTING;
      if (hasPower) facilities |= VenueFacilityBit.POWER_ACCESS;

      activities =
        ActivityBit.WALK_STROLL |
        ActivityBit.SOCIALIZE |
        ActivityBit.REST_OUTDOOR |
        ActivityBit.VISIT |
        ActivityBit.ATTEND_EVENT |
        ActivityBit.COMMUNITY_GATHERING;
      maxCapacity = Math.max(24, Math.min(260, Math.round(raw.usableAreaM2 / 4.5) + seatCount));
      baseAttraction = 1.25;
      restrictions = Object.freeze({
        quietAfterH: 22,
        allowAmplifiedSound: true,
        weekdayPublicAccessRestricted: false,
        interiorRestricted: false,
        notes: ['Town Hall interior follows weekday office hours; outdoor plaza remains public.'],
      });
    } else if (blk.kind === 'school') {
      archetype = 'school_grounds';
      const sch = city.buildings.find((b) => b.blockId === blk.id && b.category === 'school');
      buildingId = sch ? sch.id : -1;
      name = sch ? `${sch.name} Grounds` : 'School Grounds';

      // Only outdoor athletic & play facilities are eligible — classrooms remain restricted!
      if (hasSportsField) {
        facilities |= VenueFacilityBit.SPORTS_FIELD | VenueFacilityBit.SPORTS_COURT | VenueFacilityBit.WALKING_PATHS;
      }
      if (hasPlayground) facilities |= VenueFacilityBit.PLAYGROUND;
      if (raw.usableAreaM2 >= 140 && hasSportsField) facilities |= VenueFacilityBit.OPEN_LAWN;
      if (hasParking) facilities |= VenueFacilityBit.PARKING_ACCESS;
      if (hasLighting) facilities |= VenueFacilityBit.LIGHTING;
      if (hasPower) facilities |= VenueFacilityBit.POWER_ACCESS;

      const hasEligibleOutdoor = (facilities & ELIGIBLE_SCHOOL_OUTDOOR_MASK) !== 0;
      if (hasEligibleOutdoor) {
        activities =
          ActivityBit.SPORTS_RECREATION |
          ActivityBit.COMMUNITY_GATHERING |
          ActivityBit.WALK_STROLL |
          ActivityBit.ATTEND_EVENT;
        if (hasPlayground) activities |= ActivityBit.PLAYGROUND;
      }
      maxCapacity = hasEligibleOutdoor ? Math.max(20, Math.min(200, Math.round(raw.usableAreaM2 / 5.5))) : 0;
      baseAttraction = hasEligibleOutdoor ? 0.95 : 0;
      schedule = hasLighting ? SCHED_SCHOOL_GROUNDS_LIT : SCHED_SCHOOL_GROUNDS;
      restrictions = Object.freeze({
        quietAfterH: hasLighting ? 21 : 20,
        allowAmplifiedSound: false,
        weekdayPublicAccessRestricted: true,
        interiorRestricted: true,
        notes: hasEligibleOutdoor
          ? [
              'Outdoor sports field & playground open to community on weekends and holidays only.',
              'School classrooms and building interiors remain strictly restricted.',
            ]
          : ['No verified eligible outdoor community facility; conservatively closed to public use.'],
      });
    } else {
      // Park block: classify central_park vs community_park vs neighborhood_park
      const isCentral = centralParkIds.has(blk.id);
      const isCommunity = !isCentral && raw.usableAreaM2 >= 280;
      archetype = isCentral ? 'central_park' : isCommunity ? 'community_park' : 'neighborhood_park';
      name = parkName(blk);

      if (raw.usableAreaM2 >= 120) facilities |= VenueFacilityBit.OPEN_LAWN;
      if (hasBandstand || raw.hasStagePad) facilities |= VenueFacilityBit.STAGE;
      if ((facilities & VenueFacilityBit.STAGE) && raw.usableAreaM2 >= 360) facilities |= VenueFacilityBit.AMPHITHEATER;
      if (seatCount > 0) facilities |= VenueFacilityBit.PUBLIC_SEATING;
      if ((facilities & VenueFacilityBit.OPEN_LAWN) && raw.usableAreaM2 >= 180 && (seatCount >= 2 || spotCount >= 2)) {
        facilities |= VenueFacilityBit.PICNIC_TABLES;
      }
      if (hasPlayground) facilities |= VenueFacilityBit.PLAYGROUND;
      if (pathEdges >= 2) facilities |= VenueFacilityBit.WALKING_PATHS;
      if (raw.usableAreaM2 >= 260 && (facilities & VenueFacilityBit.WALKING_PATHS)) {
        facilities |= VenueFacilityBit.MARKET_AREA;
      }
      if ((facilities & VenueFacilityBit.MARKET_AREA) && hasParking) {
        facilities |= VenueFacilityBit.FOOD_STALL_AREA;
      }
      if (isCentral && blockHasPavedHub(city.details, blk)) {
        facilities |= VenueFacilityBit.OPEN_PLAZA;
      }
      if (raw.usableAreaM2 >= 450 && (isCentral || isCommunity)) {
        facilities |= VenueFacilityBit.SPORTS_COURT;
      }
      if (hasParking) facilities |= VenueFacilityBit.PARKING_ACCESS;
      if (hasLighting) facilities |= VenueFacilityBit.LIGHTING;
      if (hasPower) facilities |= VenueFacilityBit.POWER_ACCESS;
      // Note: PUBLIC_TOILETS intentionally remains unset (0) because Parks.ts does not generate toilet structures.

      activities =
        ActivityBit.WALK_STROLL |
        ActivityBit.SOCIALIZE |
        ActivityBit.REST_OUTDOOR |
        ActivityBit.VISIT |
        ActivityBit.COMMUNITY_GATHERING;
      if (facilities & (VenueFacilityBit.STAGE | VenueFacilityBit.MARKET_AREA | VenueFacilityBit.OPEN_LAWN)) {
        activities |= ActivityBit.ATTEND_EVENT;
      }
      if (facilities & (VenueFacilityBit.SPORTS_COURT | VenueFacilityBit.OPEN_LAWN | VenueFacilityBit.WALKING_PATHS)) {
        activities |= ActivityBit.SPORTS_RECREATION;
      }
      if (facilities & VenueFacilityBit.PLAYGROUND) {
        activities |= ActivityBit.PLAYGROUND;
      }

      const capScale = isCentral ? 3.5 : isCommunity ? 4.5 : 5.5;
      maxCapacity = Math.max(16, Math.min(360, Math.round(raw.usableAreaM2 / capScale) + seatCount + spotCount * 4));
      baseAttraction = isCentral ? 1.45 : isCommunity ? 1.15 : 0.9;
      restrictions = Object.freeze({
        quietAfterH: archetype === 'neighborhood_park' ? 21 : 23,
        allowAmplifiedSound: archetype !== 'neighborhood_park',
        weekdayPublicAccessRestricted: false,
        interiorRestricted: false,
        notes:
          archetype === 'neighborhood_park'
            ? ['Neighborhood park: quiet hours after 21:00; unamplified community gatherings only.']
            : ['Public park open daily; evening events require venue lighting and power access.'],
      });
    }

    profiles.push(
      Object.freeze({
        venueId: profiles.length,
        blockId: blk.id,
        buildingId,
        name,
        archetype,
        x: rectCx(blk.inner),
        z: rectCz(blk.inner),
        totalAreaM2: raw.totalAreaM2,
        usableAreaM2: raw.usableAreaM2,
        facilities,
        supportedActivities: activities,
        maxGatheringCapacity: maxCapacity,
        seatCount,
        spotCount,
        nearbyParkingSlots,
        lampCount,
        publicSchedule: schedule,
        entryNodeIds: Object.freeze(entryNodes),
        reachable,
        baseAttraction,
        restrictions,
      }),
    );
  }

  return profiles;
}
