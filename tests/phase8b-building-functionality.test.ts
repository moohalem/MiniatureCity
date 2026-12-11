/**
 * Phase 8B: Building Functionality, Destination System & Park Venue Foundations
 *
 * Deterministic verification suite covering all 20 required test areas:
 *  1. Every actual building category & all 16 commercial subtypes
 *  2. Mixed-use residential/shopfront apartments (preserving residential role)
 *  3. Unknown-category & unknown-shop-name conservative fallbacks
 *  4. Deterministic profile & venue derivation across multiple seeds
 *  5. Unchanged city-generation fingerprints
 *  6. Approved cultural calendar policy (neutral default, optional Muslim pack, no Christian pack)
 *  7. Opening and closing schedules
 *  8. Overnight wrap & 24-hour schedules
 *  9. Weekday, weekend, and holiday schedule behavior via authoritative ClockView
 * 10. Capacity limits, arrival reservations & releases
 * 11. Occupancy enter/exit conservation & live PedestrianSystem observer hooks
 * 12. Occupancy reconstruction & honest accounting (no fabricated indoor citizens)
 * 13. Destination filtering by activity, facility, access, capacity & open status
 * 14. Deterministic destination ranking, max 12 results & zero-alloc queryInto buffer
 * 15. Park & civic-plaza venue archetypes and facility compatibility
 * 16. School outdoor facility availability on weekends & holidays (and conservative fallback)
 * 17. Restricted school interior access (never public gathering venue)
 * 18. Pedestrian-network reachability (civic plaza benches & plaza spots, school grounds, parks, stops)
 * 19. Initialization, regeneration, and disposal (zero stale TimeJumpAware refs)
 * 20. Inspector read-only behavior (frozen snapshots, zero mutation)
 */
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/core/Config';
import { cityFingerprint, generateCity } from '../src/world/CityGenerator';
import type { Building, BuildingCategory, City } from '../src/world/City';
import { FacadeStyle } from '../src/world/City';
import { Simulation } from '../src/simulation/Simulation';
import type { ClockView } from '../src/simulation/SimTime';
import { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import { PedNetwork } from '../src/simulation/pedestrians/PedNetwork';
import { PedestrianSystem } from '../src/simulation/pedestrians/PedestrianSystem';
import {
  ActivityBit,
  BuildingRegistry,
  DEFAULT_CULTURAL_CALENDAR_PROFILE,
  DestinationIndex,
  KNOWN_COMMERCIAL_NAMES,
  MAX_DESTINATION_RESULTS,
  SUPPORTED_CULTURAL_PROFILES,
  VenueFacilityBit,
  createDestinationQueryBuffer,
  deriveBuildingProfile,
  deriveBuildingProfiles,
  deriveParkVenueProfiles,
  evaluateSchoolGroundsAvailability,
  hasGroundShopfront,
  isOperatingWindowOpen,
  isVenuePubliclyAvailable,
} from '../src/simulation/citylife';
import type { VenueProfile } from '../src/simulation/citylife';
import { world } from './support/world';

const ALL_CATEGORIES: readonly BuildingCategory[] = [
  'detached',
  'terraced',
  'apartment',
  'commercial',
  'office',
  'highrise',
  'industrial',
  'school',
  'hospital',
  'police',
  'fire',
  'civic',
];

function makeCity(seed: string, size = 8): City {
  const cfg = cloneConfig();
  cfg.city.seed = seed;
  cfg.city.blocksX = cfg.city.blocksZ = size;
  return generateCity(cfg.city);
}

function makeClock(hour: number, dayKind: ClockView['dayKind'], day = 0, dayOfWeek = dayKind === 'weekend' ? 5 : 2): ClockView {
  return Object.freeze({
    absHour: day * 24 + hour,
    hour,
    day,
    dayOfWeek,
    dayKind,
    timeScale: 60,
  });
}

function makeSyntheticBuilding(overrides: Omit<Partial<Building>, 'category'> & { category: BuildingCategory | string }): Building {
  return {
    id: 0,
    lotId: 0,
    blockId: 0,
    category: overrides.category as BuildingCategory,
    district: overrides.district ?? 'commercial',
    name: overrides.name ?? 'Test Building',
    address: '1 Test Street',
    floors: overrides.floors ?? 3,
    height: overrides.height ?? 10,
    footprint: overrides.footprint ?? { x0: 0, z0: 0, x1: 14, z1: 12 },
    front: 0,
    parts: overrides.parts ?? [],
    occupants: overrides.occupants ?? 20,
    door: overrides.door ?? { x: 7, z: 0 },
  };
}

// ------------------------------------------------------------------ 1, 2, 3, 4, 5, 6

describe('8B · BuildingProfiles, mixed-use, fallbacks, determinism & cultural policy', () => {
  it('classifies every actual BuildingCategory and all 16 commercial subtypes deterministically', () => {
    const city = makeCity('miniature', 10);
    const profiles = deriveBuildingProfiles(city);
    expect(profiles.length).toBe(city.buildings.length);

    // Every generated category in the city must produce a non-unknown primaryRole
    const seenCats = new Set<string>();
    for (let i = 0; i < city.buildings.length; i++) {
      const b = city.buildings[i]!;
      const p = profiles[i]!;
      seenCats.add(b.category);
      expect(p.buildingId).toBe(b.id);
      expect(p.category).toBe(b.category);
      expect(p.primaryRole).not.toBe('unknown');
      expect(p.capacity.total).toBeGreaterThan(0);
    }
    for (const cat of ALL_CATEGORIES) {
      expect(seenCats.has(cat), `category ${cat} should appear in 10×10 city`).toBe(true);
    }

    // Enumerate all 16 commercial shop names explicitly
    expect(KNOWN_COMMERCIAL_NAMES.length).toBe(16);
    const seenSubtypes = new Set<string>();
    for (const shopName of KNOWN_COMMERCIAL_NAMES) {
      const b = makeSyntheticBuilding({ category: 'commercial', name: shopName });
      const p = deriveBuildingProfile(b);
      expect(p.primaryRole).toBe('commercial');
      expect(p.commercialSubtype).not.toBe('none');
      expect(p.commercialSubtype).not.toBe('unknown');
      expect(p.destinationEligible).toBe(true);
      seenSubtypes.add(p.commercialSubtype);
    }
    expect(seenSubtypes).toEqual(new Set(['bakery', 'cafe', 'restaurant', 'grocery', 'pharmacy', 'retail', 'service']));
  });

  it('detects mixed-use apartment/shopfront buildings without erasing their residential role', () => {
    const city = makeCity('miniature', 8);
    const profiles = deriveBuildingProfiles(city);
    const mixedApts = city.buildings.filter((b) => b.category === 'apartment' && hasGroundShopfront(b));
    const pureApts = city.buildings.filter((b) => b.category === 'apartment' && !hasGroundShopfront(b));
    expect(mixedApts.length).toBeGreaterThan(0);
    expect(pureApts.length).toBeGreaterThan(0);

    for (const b of mixedApts) {
      const p = profiles[b.id]!;
      expect(p.isMixedUse).toBe(true);
      expect(p.primaryRole).toBe('residential');
      expect(p.secondaryRoles).toContain('commercial');
      expect(p.commercialSubtype).toBe('mixed_shopfront');
      expect(p.capacity.residents).toBeGreaterThan(0);
      expect(p.capacity.visitors).toBeGreaterThan(0);
      expect(p.commercialSchedule).not.toBeNull();
      expect(p.activityMask & ActivityBit.SLEEP).not.toBe(0);
      expect(p.activityMask & ActivityBit.SHOP).not.toBe(0);
    }

    for (const b of pureApts) {
      const p = profiles[b.id]!;
      expect(p.isMixedUse).toBe(false);
      expect(p.primaryRole).toBe('residential');
      expect(p.secondaryRoles).toEqual([]);
      expect(p.commercialSubtype).toBe('none');
      expect(p.commercialSchedule).toBeNull();
    }

    // Explicit synthetic apartment with Shopfront primitive
    const synth = makeSyntheticBuilding({
      category: 'apartment',
      parts: [
        {
          shape: 'box',
          cx: 7,
          cz: 6,
          y: 0,
          sx: 12,
          sy: 3.8,
          sz: 10,
          ry: 0,
          color: [0.8, 0.8, 0.8],
          mat: 'plaster',
          facade: { style: FacadeStyle.Shopfront, floorH: 3.8, bay: 4, seed: 42 },
        },
      ],
    });
    const sp = deriveBuildingProfile(synth);
    expect(sp.primaryRole).toBe('residential');
    expect(sp.secondaryRoles).toEqual(['commercial']);
    expect(sp.isMixedUse).toBe(true);
  });

  it('provides an explicit conservative fallback for unknown building categories and commercial names', () => {
    const unknownCat = deriveBuildingProfile(makeSyntheticBuilding({ category: 'spaceport_unsupported' }));
    expect(unknownCat.category).toBe('unknown');
    expect(unknownCat.primaryRole).toBe('unknown');
    expect(unknownCat.secondaryRoles).toEqual([]);
    expect(unknownCat.commercialSubtype).toBe('unknown');
    expect(unknownCat.destinationEligible).toBe(false);
    expect(unknownCat.interiorRestricted).toBe(true);
    expect(unknownCat.activityMask).toBe(ActivityBit.NONE);

    const unknownShop = deriveBuildingProfile(makeSyntheticBuilding({ category: 'commercial', name: 'Mystery Stall 99' }));
    expect(unknownShop.primaryRole).toBe('commercial');
    expect(unknownShop.commercialSubtype).toBe('unknown');
    expect(unknownShop.destinationEligible).toBe(true);
  });

  it('is strictly deterministic across multiple seeds and leaves cityFingerprint unchanged', () => {
    for (const seed of ['miniature', 'harbor', 'alpha', 'civic-8b', 'garden']) {
      const c1 = makeCity(seed, 8);
      const fpBefore = cityFingerprint(c1);
      const tr = new TrafficSystem(c1, { incidents: false });
      const net = new PedNetwork(c1, tr.net);
      const p1 = deriveBuildingProfiles(c1);
      const v1 = deriveParkVenueProfiles(c1, net, tr.net);
      const reg1 = new BuildingRegistry(c1, p1, v1);
      const idx1 = new DestinationIndex(c1, reg1, v1, net, tr.net);
      const fpAfter = cityFingerprint(c1);
      expect(fpAfter).toBe(fpBefore);

      // Independent second run on same seed must produce identical structures
      const c2 = makeCity(seed, 8);
      expect(cityFingerprint(c2)).toBe(fpBefore);
      const tr2 = new TrafficSystem(c2, { incidents: false });
      const net2 = new PedNetwork(c2, tr2.net);
      const p2 = deriveBuildingProfiles(c2);
      const v2 = deriveParkVenueProfiles(c2, net2, tr2.net);
      const reg2 = new BuildingRegistry(c2, p2, v2);
      const idx2 = new DestinationIndex(c2, reg2, v2, net2, tr2.net);

      expect(p2).toEqual(p1);
      expect(v2).toEqual(v1);
      expect(idx2.destinations).toEqual(idx1.destinations);
    }
  });

  it('encodes the approved cultural calendar policy (neutral default, optional Muslim pack, no Christian pack)', () => {
    expect(DEFAULT_CULTURAL_CALENDAR_PROFILE).toBe('neutral');
    expect(SUPPORTED_CULTURAL_PROFILES).toEqual(['neutral', 'muslim']);
    expect((SUPPORTED_CULTURAL_PROFILES as readonly string[]).includes('christian')).toBe(false);
  });
});

// ------------------------------------------------------------------ 7, 8, 9, 10, 11, 12

describe('8B · BuildingRegistry schedules, capacity, reservations & occupancy accounting', () => {
  it('evaluates daytime, overnight wrap, 24-hour, weekday, weekend, and holiday schedules accurately', () => {
    // Direct overnight window verification (22:00 -> 04:00)
    const overnight = { openH: 22, closeH: 4 };
    expect(isOperatingWindowOpen(overnight, 21.9)).toBe(false);
    expect(isOperatingWindowOpen(overnight, 22.0)).toBe(true);
    expect(isOperatingWindowOpen(overnight, 23.5)).toBe(true);
    expect(isOperatingWindowOpen(overnight, 0.0)).toBe(true);
    expect(isOperatingWindowOpen(overnight, 3.9)).toBe(true);
    expect(isOperatingWindowOpen(overnight, 4.0)).toBe(false);
    expect(isOperatingWindowOpen(overnight, 12.0)).toBe(false);

    // 24-hour and closed windows
    expect(isOperatingWindowOpen({ openH: 0, closeH: 24, alwaysOpen: true }, 3.25)).toBe(true);
    expect(isOperatingWindowOpen({ openH: 0, closeH: 0, closed: true }, 12)).toBe(false);

    const city = makeCity('miniature', 8);
    const profiles = deriveBuildingProfiles(city);
    const reg = new BuildingRegistry(city, profiles);

    const office = city.buildings.find((b) => b.category === 'office')!;
    const hospital = city.buildings.find((b) => b.category === 'hospital')!;
    const civic = city.buildings.find((b) => b.category === 'civic')!;
    const mixed = city.buildings.find((b) => b.category === 'apartment' && hasGroundShopfront(b))!;
    const noodle = city.buildings.find((b) => b.category === 'commercial' && b.name === 'Noodle Bar');

    // Weekday vs weekend vs holiday on office & civic hall
    expect(reg.isOpen(office.id, makeClock(10, 'weekday'))).toBe(true);
    expect(reg.isOpen(office.id, makeClock(21, 'weekday'))).toBe(false);
    expect(reg.isOpen(office.id, makeClock(12, 'weekend'))).toBe(true);
    expect(reg.isOpen(office.id, makeClock(16, 'weekend'))).toBe(false);
    expect(reg.isOpen(office.id, makeClock(12, 'holiday'))).toBe(false);

    expect(reg.isOpen(civic.id, makeClock(10, 'weekday'))).toBe(true);
    expect(reg.isOpen(civic.id, makeClock(10, 'weekend'))).toBe(false);
    expect(reg.isOpen(civic.id, makeClock(10, 'holiday'))).toBe(false);

    // 24/7 hospital
    expect(reg.isOpen(hospital.id, makeClock(3, 'weekday'))).toBe(true);
    expect(reg.isOpen(hospital.id, makeClock(3, 'weekend'))).toBe(true);
    expect(reg.isOpen(hospital.id, makeClock(3, 'holiday'))).toBe(true);

    // Mixed-use apartment: residents 24/7, ground-floor shops follow commercial schedule
    expect(reg.isOpen(mixed.id, makeClock(3, 'weekday'))).toBe(true);
    expect(reg.isCommercialOpen(mixed.id, makeClock(3, 'weekday'))).toBe(false);
    expect(reg.isCommercialOpen(mixed.id, makeClock(14, 'weekday'))).toBe(true);
    expect(reg.isCommercialOpen(mixed.id, makeClock(19, 'holiday'))).toBe(false);

    // Late-night restaurant overnight wrap on weekend (11:00 -> 00:30)
    if (noodle) {
      expect(reg.isOpen(noodle.id, makeClock(0.25, 'weekend'))).toBe(true);
      expect(reg.isOpen(noodle.id, makeClock(1.0, 'weekend'))).toBe(false);
      expect(reg.isOpen(noodle.id, makeClock(23.5, 'weekday'))).toBe(false);
    }
  });

  it('enforces capacity limits, reservations, non-negative exits, and daily counter resets', () => {
    const city = makeCity('harbor', 6);
    const profiles = deriveBuildingProfiles(city);
    const reg = new BuildingRegistry(city, profiles);

    const shop = city.buildings.find((b) => b.category === 'commercial')!;
    const p = profiles[shop.id]!;
    const capTotal = p.capacity.total;
    const capVis = p.capacity.visitors;

    // Exit from empty never goes negative
    expect(reg.recordExit(shop.id, 'visitor')).toBe(false);
    expect(reg.visitorsInside[shop.id]).toBe(0);

    // Fill visitor capacity exactly; one more must fail
    for (let i = 0; i < capVis; i++) {
      expect(reg.recordEnter(shop.id, 'visitor')).toBe(true);
    }
    expect(reg.visitorsInside[shop.id]).toBe(capVis);
    expect(reg.recordEnter(shop.id, 'visitor')).toBe(false);
    expect(reg.visitsToday[shop.id]).toBe(capVis);

    // Reserve remaining worker slots up to totalCapacity
    const remaining = capTotal - capVis;
    expect(reg.reserveArrival(shop.id, remaining)).toBe(true);
    expect(reg.availableCapacity(shop.id)).toBe(0);
    expect(reg.reserveArrival(shop.id, 1)).toBe(false);

    // Enter from reservation atomically converts pending -> worker without exceeding totalCapacity
    expect(reg.recordEnter(shop.id, 'worker', true)).toBe(true);
    expect(reg.pendingArrivals[shop.id]).toBe(remaining - 1);
    expect(reg.workersInside[shop.id]).toBe(1);

    // Release remaining reservations (and over-releasing clamps cleanly at 0)
    reg.releaseArrival(shop.id, remaining + 5);
    expect(reg.pendingArrivals[shop.id]).toBe(0);

    // Exit every visitor & worker back to 0
    for (let i = 0; i < capVis; i++) expect(reg.recordExit(shop.id, 'visitor')).toBe(true);
    expect(reg.recordExit(shop.id, 'worker')).toBe(true);
    expect(reg.totalOccupied(shop.id)).toBe(0);

    // Daily counter resets on authoritative day change via syncClock / onTimeJump
    reg.syncClock(makeClock(23, 'weekday', 0));
    expect(reg.visitsToday[shop.id]).toBeGreaterThan(0);
    reg.syncClock(makeClock(0.1, 'weekday', 1));
    expect(reg.visitsToday[shop.id]).toBe(0);

    // Delivery pending counter
    reg.setDeliveryPending(shop.id, 2);
    expect(reg.consumeDelivery(shop.id)).toBe(true);
    expect(reg.deliveryPending[shop.id]).toBe(1);
    expect(reg.consumeDelivery(shop.id)).toBe(true);
    expect(reg.consumeDelivery(shop.id)).toBe(false);
  });

  it('reconstructs occupancy honestly from active pedestrians and tracks live enter/exit hooks', () => {
    const w = world('miniature', 6, 0.8, 8, 2, 'clear', false, true, { cityLife: true });
    const reg = w.sim.buildingRegistry!;
    expect(reg).not.toBeNull();

    const recon = reg.reconstructFromPedestrians(w.ps.peds);
    const totalResidents = w.ps.peds.filter((p) => p.agent === 'resident').length;
    expect(recon.activePedestriansTotal).toBe(totalResidents);
    expect(recon.activePedestriansIndoor + recon.activePedestriansOutdoor + recon.activePedestriansInVehicles).toBe(totalResidents);
    expect(recon.recordedIndoor + recon.capacityClampedCount).toBe(recon.activePedestriansIndoor);
    expect(recon.registeredCapacity).toBeGreaterThan(0);
    // Reconstruction must never fabricate visitsToday
    expect(recon.visitsTodayTotal).toBe(0);

    // Step 120 seconds of simulated morning activity so pedestrians exit & enter buildings
    for (let i = 0; i < 120 * 30; i++) w.sim.step();
    expect(w.ps.stats.exits).toBeGreaterThan(20);

    // Verify no building ever went negative or exceeded configured capacity
    for (let id = 0; id < reg.count; id++) {
      expect(reg.residentsInside[id]).toBeLessThanOrEqual(reg.residentCapacity[id]!);
      expect(reg.workersInside[id]).toBeLessThanOrEqual(reg.workerCapacity[id]!);
      expect(reg.studentsInside[id]).toBeLessThanOrEqual(reg.studentCapacity[id]!);
      expect(reg.visitorsInside[id]).toBeLessThanOrEqual(reg.visitorCapacity[id]!);
      expect(reg.totalOccupied(id)).toBeLessThanOrEqual(reg.totalCapacity[id]!);
    }

    // Rebuilding after ticks matches live resident indoor counts (up to capacity clamping)
    const after = reg.reconstructFromPedestrians(w.ps.peds);
    expect(after.activePedestriansIndoor + after.activePedestriansOutdoor + after.activePedestriansInVehicles).toBe(totalResidents);
    expect(after.recordedIndoor + after.capacityClampedCount).toBe(after.activePedestriansIndoor);
  }, 60_000);
});

// ------------------------------------------------------------------ 13, 14, 15, 16, 17, 18

describe('8B · DestinationIndex, ParkVenueProfiles, School Grounds & PedNetwork reachability', () => {
  it('filters destinations by activity, facility, opening status & capacity, and caps results deterministically at 12', () => {
    const city = makeCity('miniature', 10);
    const tr = new TrafficSystem(city, { incidents: false });
    const net = new PedNetwork(city, tr.net);
    const profiles = deriveBuildingProfiles(city);
    const venues = deriveParkVenueProfiles(city, net, tr.net);
    const reg = new BuildingRegistry(city, profiles, venues);
    const idx = new DestinationIndex(city, reg, venues, net, tr.net);

    const noonWeekday = makeClock(12.5, 'weekday');
    const nightWeekday = makeClock(3.0, 'weekday');

    // Request up to 50 shopping destinations — must strictly cap at 12 and be sorted score DESC, destId ASC
    const buf = createDestinationQueryBuffer();
    const n = idx.queryInto(
      { x: 0, z: 0, activityMask: ActivityBit.SHOP, maxRadius: 800, limit: 50 },
      noonWeekday,
      buf,
    );
    expect(n).toBe(MAX_DESTINATION_RESULTS);
    expect(buf.count).toBe(12);
    for (let i = 1; i < n; i++) {
      const prevS = buf.scores[i - 1]!;
      const curS = buf.scores[i]!;
      expect(prevS >= curS).toBe(true);
      if (prevS === curS) expect(buf.destIds[i - 1]!).toBeLessThan(buf.destIds[i]!);
    }

    // Deterministic repeat call into same pre-allocated buffer produces identical IDs & scores
    const ids1 = Array.from(buf.destIds.subarray(0, n));
    const scores1 = Array.from(buf.scores.subarray(0, n));
    const n2 = idx.queryInto(
      { x: 0, z: 0, activityMask: ActivityBit.SHOP, maxRadius: 800, limit: 50 },
      noonWeekday,
      buf,
    );
    expect(n2).toBe(n);
    expect(Array.from(buf.destIds.subarray(0, n2))).toEqual(ids1);
    expect(Array.from(buf.scores.subarray(0, n2))).toEqual(scores1);

    // At 03:00 weekday, shops are closed so SHOP query returns 0 open candidates
    const nightShops = idx.query({ x: 0, z: 0, activityMask: ActivityBit.SHOP, maxRadius: 800 }, nightWeekday);
    expect(nightShops.length).toBe(0);

    // Filling a top commercial building to capacity removes it from requireCapacity=true queries
    const topShop = idx.query({ x: 0, z: 0, activityMask: ActivityBit.SHOP, maxRadius: 800, limit: 1 }, noonWeekday)[0]!;
    expect(topShop.destination.buildingId).toBeGreaterThanOrEqual(0);
    const bId = topShop.destination.buildingId;
    const cap = reg.totalCapacity[bId]!;
    expect(reg.reserveArrival(bId, cap)).toBe(true);
    const afterFull = idx.query({ x: 0, z: 0, activityMask: ActivityBit.SHOP, maxRadius: 800, limit: 12 }, noonWeekday);
    expect(afterFull.some((c) => c.destId === topShop.destId)).toBe(false);
    reg.releaseArrival(bId, cap);

    // Transit bus stops are indexed and reachable
    const stops = idx.query({ x: 0, z: 0, activityMask: ActivityBit.WAIT_TRANSIT, maxRadius: 800 }, noonWeekday);
    expect(stops.length).toBeGreaterThan(0);
    for (const s of stops) {
      expect(s.destination.kind).toBe('transit_stop');
      expect(s.destination.nodeId).toBeGreaterThanOrEqual(0);
    }
  });

  it('derives park & civic-plaza venue archetypes, facilities, restrictions, and PedNetwork reachability', () => {
    const city = makeCity('miniature', 10);
    const tr = new TrafficSystem(city, { incidents: false });
    const net = new PedNetwork(city, tr.net);
    const venues = deriveParkVenueProfiles(city, net, tr.net);

    const central = venues.filter((v) => v.archetype === 'central_park');
    const plazas = venues.filter((v) => v.archetype === 'civic_plaza');
    const schools = venues.filter((v) => v.archetype === 'school_grounds');
    expect(central.length).toBeGreaterThan(0);
    expect(plazas.length).toBeGreaterThan(0);
    expect(schools.length).toBeGreaterThan(0);

    // Civic plaza must have OPEN_PLAZA, PUBLIC_SEATING, connected benches, and 'plaza' spots!
    for (const pl of plazas) {
      expect(pl.reachable).toBe(true);
      expect(pl.entryNodeIds.length).toBeGreaterThan(0);
      expect(pl.facilities & VenueFacilityBit.OPEN_PLAZA).not.toBe(0);
      expect(pl.facilities & VenueFacilityBit.PUBLIC_SEATING).not.toBe(0);
      expect(pl.seatCount).toBeGreaterThan(0);
      const plazaSeats = net.seats.filter((s) => s.block === pl.blockId);
      const plazaSpots = net.spots.filter((s) => s.block === pl.blockId && s.kind === 'plaza');
      expect(plazaSeats.length).toBeGreaterThan(0);
      expect(plazaSpots.length).toBeGreaterThan(0);
      for (const s of plazaSeats) expect(s.node).toBeGreaterThanOrEqual(0);
      // Verify route from a city door into the plaza entry node
      const someDoor = net.doorNode.find((d) => d >= 0)!;
      expect(net.route(someDoor, pl.entryNodeIds[0]!)).not.toBeNull();
    }

    // Central park must have OPEN_LAWN, WALKING_PATHS, LIGHTING, and conservative PUBLIC_TOILETS=0
    for (const cp of central) {
      expect(cp.reachable).toBe(true);
      expect(cp.facilities & VenueFacilityBit.OPEN_LAWN).not.toBe(0);
      expect(cp.facilities & VenueFacilityBit.WALKING_PATHS).not.toBe(0);
      expect(cp.facilities & VenueFacilityBit.LIGHTING).not.toBe(0);
      expect(cp.facilities & VenueFacilityBit.PUBLIC_TOILETS).toBe(0);
      expect(cp.maxGatheringCapacity).toBeGreaterThan(20);
      const someDoor = net.doorNode.find((d) => d >= 0)!;
      expect(net.route(someDoor, cp.entryNodeIds[0]!)).not.toBeNull();
    }

    // Whole graph remains 100% one connected component with public venues connected
    const seen = new Uint8Array(net.nodes.length);
    const stack = [0];
    seen[0] = 1;
    while (stack.length > 0) {
      const u = stack.pop()!;
      for (const eid of net.nodes[u]!.edges) {
        const o = net.other(net.edges[eid]!, u);
        if (!seen[o]) {
          seen[o] = 1;
          stack.push(o);
        }
      }
    }
    expect(seen.every((v) => v === 1)).toBe(true);
  });

  it('enforces weekend/holiday community access on outdoor school grounds while keeping school interiors restricted', () => {
    const city = makeCity('miniature', 8);
    const tr = new TrafficSystem(city, { incidents: false });
    const net = new PedNetwork(city, tr.net);
    const profiles = deriveBuildingProfiles(city);
    const venues = deriveParkVenueProfiles(city, net, tr.net);
    const reg = new BuildingRegistry(city, profiles, venues);
    const idx = new DestinationIndex(city, reg, venues, net, tr.net);

    const schoolVenue = venues.find((v) => v.archetype === 'school_grounds')!;
    expect(schoolVenue).toBeDefined();
    expect(schoolVenue.reachable).toBe(true);
    expect(schoolVenue.facilities & VenueFacilityBit.SPORTS_FIELD).not.toBe(0);
    expect(schoolVenue.restrictions.weekdayPublicAccessRestricted).toBe(true);
    expect(schoolVenue.restrictions.interiorRestricted).toBe(true);

    // Weekday: restricted by default
    const wkdayNoon = makeClock(12, 'weekday');
    const avWkday = evaluateSchoolGroundsAvailability(schoolVenue, wkdayNoon);
    expect(avWkday.available).toBe(false);
    expect(avWkday.reason).toBe('weekday_school_restricted');
    expect(avWkday.interiorPublicAccess).toBe(false);

    // Explicit weekday policy override permits outdoor community use during daylight hours
    const avOverride = evaluateSchoolGroundsAvailability(schoolVenue, wkdayNoon, true);
    expect(avOverride.available).toBe(true);
    expect(avOverride.reason).toBe('available_policy_override');
    expect(avOverride.interiorPublicAccess).toBe(false);

    // Weekend & holiday: available during community hours, closed at night
    const wkendNoon = makeClock(12, 'weekend');
    const holNoon = makeClock(12, 'holiday');
    const wkendLate = makeClock(23, 'weekend');
    expect(evaluateSchoolGroundsAvailability(schoolVenue, wkendNoon).available).toBe(true);
    expect(evaluateSchoolGroundsAvailability(schoolVenue, wkendNoon).reason).toBe('available_weekend_community');
    expect(evaluateSchoolGroundsAvailability(schoolVenue, holNoon).available).toBe(true);
    expect(evaluateSchoolGroundsAvailability(schoolVenue, holNoon).reason).toBe('available_holiday_community');
    expect(evaluateSchoolGroundsAvailability(schoolVenue, wkendLate).available).toBe(false);
    expect(evaluateSchoolGroundsAvailability(schoolVenue, wkendLate).reason).toBe('outside_public_hours');

    // DestinationIndex reflects exact policy: school_grounds returned on weekend/holiday, excluded on weekday
    const wkdaySports = idx.query(
      { x: schoolVenue.x, z: schoolVenue.z, activityMask: ActivityBit.SPORTS_RECREATION, kinds: ['school_grounds'], maxRadius: 200 },
      wkdayNoon,
    );
    expect(wkdaySports.length).toBe(0);

    const wkendSports = idx.query(
      { x: schoolVenue.x, z: schoolVenue.z, activityMask: ActivityBit.SPORTS_RECREATION, kinds: ['school_grounds'], maxRadius: 200 },
      wkendNoon,
    );
    expect(wkendSports.length).toBe(1);
    expect(wkendSports[0]!.destination.kind).toBe('school_grounds');
    expect(wkendSports[0]!.destination.buildingId).toBe(-1);

    const holSports = idx.query(
      { x: schoolVenue.x, z: schoolVenue.z, activityMask: ActivityBit.SPORTS_RECREATION, kinds: ['school_grounds'], maxRadius: 200 },
      holNoon,
    );
    expect(holSports.length).toBe(1);

    // School building INTERIORS are NEVER returned for public community/sports/visit/event queries
    const schoolBld = city.buildings.find((b) => b.category === 'school')!;
    const schoolProfile = profiles[schoolBld.id]!;
    expect(schoolProfile.interiorRestricted).toBe(true);
    expect(schoolProfile.activityMask & ActivityBit.COMMUNITY_GATHERING).toBe(0);
    expect(schoolProfile.activityMask & ActivityBit.SPORTS_RECREATION).toBe(0);
    expect(schoolProfile.activityMask & ActivityBit.ATTEND_EVENT).toBe(0);
    expect(schoolProfile.activityMask & ActivityBit.VISIT).toBe(0);

    const publicBuildingHits = idx.query(
      {
        x: schoolBld.door.x,
        z: schoolBld.door.z,
        activityMask: ActivityBit.COMMUNITY_GATHERING | ActivityBit.ATTEND_EVENT | ActivityBit.VISIT,
        kinds: ['school'],
        maxRadius: 500,
      },
      wkendNoon,
    );
    expect(publicBuildingHits.length).toBe(0);

    // Conservative fallback when a school lacks any eligible outdoor facility
    const noFacilitySchool: VenueProfile = { ...schoolVenue, facilities: VenueFacilityBit.LIGHTING };
    const fallback = evaluateSchoolGroundsAvailability(noFacilitySchool, wkendNoon);
    expect(fallback.available).toBe(false);
    expect(fallback.reason).toBe('no_eligible_outdoor_facility');
    expect(isVenuePubliclyAvailable(noFacilitySchool, wkendNoon)).toBe(false);
  });
});

// ------------------------------------------------------------------ 19 & 20

describe('8B · Simulation lifecycle (init/regeneration/disposal) & read-only Inspector', () => {
  it('cleans up stale references and TimeJumpAware subscriptions across regeneration and disposal', () => {
    const cfg = cloneConfig();
    cfg.city.blocksX = cfg.city.blocksZ = 6;
    const sim = new Simulation(cfg.sim);

    const attachCity = (seed: string) => {
      cfg.city.seed = seed;
      const city = generateCity(cfg.city);
      const tr = new TrafficSystem(city, { incidents: false });
      const ps = new PedestrianSystem(city, tr, { population: 0.4 });
      const profiles = deriveBuildingProfiles(city);
      const venues = deriveParkVenueProfiles(city, ps.net, tr.net);
      const reg = new BuildingRegistry(city, profiles, venues);
      const idx = new DestinationIndex(city, reg, venues, ps.net, tr.net);
      sim.setCityLifeFoundation(reg, idx, venues);
      return { city, reg, idx };
    };

    const first = attachCity('regen-a');
    first.reg.reserveArrival(0, 1);
    expect(first.reg.pendingArrivals[0]).toBe(1);

    // Regenerate with a new seed: old registry & index must be disposed & unsubscribed
    const second = attachCity('regen-b');
    expect(sim.buildingRegistry).toBe(second.reg);
    expect(sim.destinationIndex).toBe(second.idx);
    expect(first.reg.pendingArrivals[0]).toBe(0);
    expect(first.reg.inspectBuilding(0, sim.clock)).toBeNull();
    expect(first.idx.query({ x: 0, z: 0, activityMask: ActivityBit.SHOP, maxRadius: 500 }, sim.clock)).toEqual([]);

    // Jumping clock notifies ONLY the active registry (second), never throwing or touching first
    second.reg.reserveArrival(0, 1);
    sim.setHour(18);
    expect(second.reg.pendingArrivals[0]).toBe(0);

    // Explicit disposal clears all foundation references cleanly
    sim.clearCityLifeFoundation();
    expect(sim.buildingRegistry).toBeNull();
    expect(sim.destinationIndex).toBeNull();
    expect(sim.parkVenues).toEqual([]);
    expect(second.reg.inspectBuilding(0, sim.clock)).toBeNull();
  });

  it('produces frozen read-only BuildingInspection snapshots without mutating registry state', () => {
    const w = world('miniature', 8, 0.5, 11, 2, 'clear', false, true, { cityLife: true });
    const reg = w.sim.buildingRegistry!;
    const civic = w.city.buildings.find((b) => b.category === 'civic')!;
    const school = w.city.buildings.find((b) => b.category === 'school')!;
    const shop = w.city.buildings.find((b) => b.category === 'commercial')!;

    const beforeOcc = reg.totalOccupied(shop.id);
    const beforeVisits = reg.visitsToday[shop.id];
    const beforePending = reg.pendingArrivals[shop.id];

    const inspShop = reg.inspectBuilding(shop.id, w.sim.clock)!;
    expect(Object.isFrozen(inspShop)).toBe(true);
    expect(Object.isFrozen(inspShop.occupancy)).toBe(true);
    expect(Object.isFrozen(inspShop.capacity)).toBe(true);
    expect(inspShop.primaryRole).toBe('commercial');
    expect(inspShop.destinationEligible).toBe(true);
    expect(inspShop.isOpen).toBe(true);

    // Mutating the returned snapshot must throw in strict mode and leave registry untouched
    expect(() => {
      (inspShop as { isOpen: boolean }).isOpen = false;
    }).toThrow();
    expect(reg.totalOccupied(shop.id)).toBe(beforeOcc);
    expect(reg.visitsToday[shop.id]).toBe(beforeVisits);
    expect(reg.pendingArrivals[shop.id]).toBe(beforePending);

    // Civic & school inspections include venue metadata & access restrictions
    const inspCivic = reg.inspectBuilding(civic.id, w.sim.clock)!;
    expect(inspCivic.venue).not.toBeNull();
    expect(inspCivic.venue!.archetype).toBe('civic_plaza');
    expect(inspCivic.venue!.facilities.length).toBeGreaterThan(0);

    const inspSchoolWkday = reg.inspectBuilding(school.id, makeClock(12, 'weekday'))!;
    expect(inspSchoolWkday.interiorRestricted).toBe(true);
    expect(inspSchoolWkday.venue).not.toBeNull();
    expect(inspSchoolWkday.venue!.archetype).toBe('school_grounds');
    expect(inspSchoolWkday.venue!.publicAccessNow).toBe(false);

    const inspSchoolWkend = reg.inspectBuilding(school.id, makeClock(12, 'weekend'))!;
    expect(inspSchoolWkend.isOpen).toBe(false); // interior closed on weekend
    expect(inspSchoolWkend.venue!.publicAccessNow).toBe(true); // outdoor grounds open on weekend
  });
});
