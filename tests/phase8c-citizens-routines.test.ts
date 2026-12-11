/**
 * Phase 8C: Citizens, Archetypes & Daily Routines — Verification Suite
 *
 * Covers:
 *  1. Population, identity, all 9 archetypes, household/companion graph, housing/work/school capacities, favorites
 *  2. Schedule templates: weekday/weekend/holiday, standard/early/late/night shifts, distinct archetype routines
 *  3. Public activities: discretionary availability windows, archetype-event affinity, routine park visits,
 *     companion meetups, household outings, closed/full venue fallbacks, school-grounds policy
 *  4. Clock correctness: 09:00->23:30, 23:30->08:30, 14:00->07:00, midnight rollover, day-kind transitions,
 *     missed windows, 0 stranded citizens, 0 occupancy drift, 0 leaked reservations
 *  5. Time-scale invariance across timeScale = 15, 60, 240
 *  6. Stateless 24-game-hour determinism (bit-identical citizens, schedules, pedestrians & occupancy)
 */
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/core/Config';
import { generateCity } from '../src/world/CityGenerator';
import { Simulation } from '../src/simulation/Simulation';
import type { ClockView } from '../src/simulation/SimTime';
import { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import { PedNetwork } from '../src/simulation/pedestrians/PedNetwork';
import { PedestrianSystem } from '../src/simulation/pedestrians/PedestrianSystem';
import {
  ARCHETYPE_EVENT_AFFINITY,
  ActivityBit,
  ActivityPlanner,
  BuildingRegistry,
  CITIZEN_ARCHETYPES,
  CitizenRegistry,
  CityLifeSystem,
  DestinationIndex,
  EVENT_CATEGORIES,
  createDestinationQueryBuffer,
  deriveBuildingProfiles,
  deriveParkVenueProfiles,
  evolveCitizenNeeds,
  resolveScheduleBlock,
} from '../src/simulation/citylife';
import { check, world } from './support/world';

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

function makeCityLifeWorld(seed: string, size = 6, pop = 0.6, startHour = 7, dow = 1, timeScale = 60) {
  const cfg = cloneConfig();
  cfg.city.seed = seed;
  cfg.city.blocksX = cfg.city.blocksZ = size;
  const city = generateCity(cfg.city);
  const sim = new Simulation({ ...cfg.sim, startHour, startDayOfWeek: dow, timeScale });
  sim.reseedEnvironment(city.seed);
  sim.setWeatherMode('clear');
  // Ensure deterministic weekday/weekend/holiday control
  sim.calendar.declare(0, false);
  const tr = new TrafficSystem(city, { incidents: false });
  const net = new PedNetwork(city, tr.net);
  const profiles = deriveBuildingProfiles(city);
  const venues = deriveParkVenueProfiles(city, net, tr.net);
  const reg = new BuildingRegistry(city, profiles, venues);
  const idx = new DestinationIndex(city, reg, venues, net, tr.net);
  const citizens = new CitizenRegistry(city, reg, idx, net, pop, sim.absHour);
  const ps = new PedestrianSystem(city, tr, {
    population: pop,
    net,
    citizens: citizens.toPedestrianInitSpecs(),
  });
  tr.crosswalks = ps;
  tr.life = ps;
  sim.traffic = tr;
  sim.pedestrians = ps;
  const cl = new CityLifeSystem(city, reg, idx, citizens);
  cl.attachPedestrians(ps, sim.clock);
  sim.setCityLifeFoundation(reg, idx, venues, cl);
  return { city, sim, tr, net, reg, idx, citizens, ps, cl };
}

// ------------------------------------------------------------------ 1. Population & Identity

describe('8C · Population, identity, archetypes & capacity constraints', () => {
  it('deterministically generates all 9 archetypes with stable IDs, valid households, companions, capacities & favorites', () => {
    const a = makeCityLifeWorld('miniature', 8, 1.0, 8, 1);
    const b = makeCityLifeWorld('miniature', 8, 1.0, 8, 1);

    expect(a.citizens.count).toBeGreaterThan(1000);
    expect(a.citizens.count).toBe(b.citizens.count);

    // Every archetype must be represented
    for (const arch of CITIZEN_ARCHETYPES) {
      expect(a.citizens.byArchetype[arch], `archetype ${arch}`).toBeGreaterThan(0);
    }

    // Stable IDs & identical generation across repeated runs
    const homeCounts = new Int32Array(a.city.buildings.length);
    const workCounts = new Int32Array(a.city.buildings.length);
    const stuCounts = new Int32Array(a.city.buildings.length);
    let pairedCompanions = 0;

    for (let i = 0; i < a.citizens.count; i++) {
      const ca = a.citizens.citizens[i]!;
      const cb = b.citizens.citizens[i]!;
      expect(ca.id).toBe(i);
      expect(ca.pedId).toBe(i);
      expect(cb.archetype).toBe(ca.archetype);
      expect(cb.homeBuildingId).toBe(ca.homeBuildingId);
      expect(cb.workBuildingId).toBe(ca.workBuildingId);
      expect(cb.companionId).toBe(ca.companionId);
      expect(cb.scheduleOffsetH).toBe(ca.scheduleOffsetH);
      expect(cb.favoriteDestIds).toEqual(ca.favoriteDestIds);

      // Schedule stagger strictly within ±40 minutes
      expect(Math.abs(ca.scheduleOffsetH)).toBeLessThanOrEqual(40 / 60 + 1e-9);

      // Home / anchor building is valid and reachable
      expect(ca.homeBuildingId).toBeGreaterThanOrEqual(0);
      expect(a.net.doorNode[ca.homeBuildingId]).toBeGreaterThanOrEqual(0);
      if (!ca.isTransient) {
        homeCounts[ca.homeBuildingId] = (homeCounts[ca.homeBuildingId] as number) + 1;
      }

      // Workplace & school assignments respect building roles
      if (ca.workBuildingId >= 0) {
        expect(a.net.doorNode[ca.workBuildingId]).toBeGreaterThanOrEqual(0);
        const wp = a.reg.profiles[ca.workBuildingId]!;
        if (ca.archetype === 'student' || ca.archetype === 'child') {
          expect(wp.primaryRole).toBe('educational');
          stuCounts[ca.workBuildingId] = (stuCounts[ca.workBuildingId] as number) + 1;
        } else {
          workCounts[ca.workBuildingId] = (workCounts[ca.workBuildingId] as number) + 1;
        }
      }

      // Bidirectional companion graph
      if (ca.companionId >= 0) {
        pairedCompanions++;
        const friend = a.citizens.citizens[ca.companionId]!;
        expect(friend.companionId).toBe(ca.id);
      }

      // Favorite destinations are valid and reachable
      for (const dId of ca.favoriteDestIds) {
        const dest = a.idx.destinations[dId]!;
        expect(dest).toBeDefined();
        expect(dest.nodeId).toBeGreaterThanOrEqual(0);
      }
    }

    expect(pairedCompanions).toBeGreaterThan(50);
    expect(a.citizens.households.length).toBeGreaterThan(200);

    // Every single building strictly respects housing, worker, and student capacities
    for (let id = 0; id < a.city.buildings.length; id++) {
      expect(homeCounts[id]).toBeLessThanOrEqual(a.reg.residentCapacity[id]!);
      expect(workCounts[id]).toBeLessThanOrEqual(a.reg.workerCapacity[id]!);
      expect(stuCounts[id]).toBeLessThanOrEqual(a.reg.studentCapacity[id]!);
    }

    // Initial exact 1:1 population conservation
    const cons = a.citizens.checkConservation(a.ps.peds);
    expect(cons.ok).toBe(true);
    expect(cons.drift).toBe(0);
    expect(cons.indoor + cons.outdoor + cons.inVehicle).toBe(cons.total);
  });
});

// ------------------------------------------------------------------ 2. Archetypes & Schedules

describe('8C · Archetype schedules across weekdays, weekends, holidays & shifts', () => {
  it('assigns distinct routines for office, service (early/late), night shift, student, retiree, child, shopper, tourist & delivery', () => {
    // Office worker: weekday commute/work -> lunch -> work -> evening -> sleep; weekend off
    expect(resolveScheduleBlock('resident_office', 'standard', 'weekday', 9.5, 0).activity).toBe('work');
    expect(resolveScheduleBlock('resident_office', 'standard', 'weekday', 12.5, 0).activity).toBe('eat');
    expect(resolveScheduleBlock('resident_office', 'standard', 'weekday', 15.0, 0).activity).toBe('work');
    expect(resolveScheduleBlock('resident_office', 'standard', 'weekday', 23.0, 0).activity).toBe('sleep');
    expect(resolveScheduleBlock('resident_office', 'standard', 'weekend', 15.0, 0).activity).toBe('park_visit');
    expect(resolveScheduleBlock('resident_office', 'standard', 'holiday', 15.0, 0).activity).toBe('park_visit');

    // Service workers: early shift vs late shift, off on holidays
    expect(resolveScheduleBlock('resident_service', 'early', 'weekday', 9.0, 0).activity).toBe('work');
    expect(resolveScheduleBlock('resident_service', 'early', 'weekday', 17.0, 0).activity).toBe('park_visit');
    expect(resolveScheduleBlock('resident_service', 'late', 'weekday', 9.5, 0).activity).toBe('shop');
    expect(resolveScheduleBlock('resident_service', 'late', 'weekday', 18.0, 0).activity).toBe('work');
    expect(resolveScheduleBlock('resident_service', 'late', 'holiday', 15.0, 0).activity).toBe('park_visit');

    // Night-shift industrial/emergency worker: works overnight (22:00 & 02:00), sleeps midday (10:00), leisure afternoon (15:00)
    expect(resolveScheduleBlock('resident_industrial', 'night', 'weekday', 22.5, 0).activity).toBe('work');
    expect(resolveScheduleBlock('resident_industrial', 'night', 'weekday', 2.0, 0).activity).toBe('work');
    expect(resolveScheduleBlock('resident_industrial', 'night', 'weekday', 10.0, 0).activity).toBe('sleep');
    expect(resolveScheduleBlock('resident_industrial', 'night', 'weekday', 15.0, 0).publicActivityEligible).toBe(true);

    // Students: study weekdays only, leisure weekends & holidays
    expect(resolveScheduleBlock('student', 'none', 'weekday', 10.0, 0).activity).toBe('study');
    expect(resolveScheduleBlock('student', 'none', 'weekday', 16.0, 0).activity).toBe('park_visit');
    expect(resolveScheduleBlock('student', 'none', 'weekend', 10.5, 0).activity).toBe('park_visit');
    expect(resolveScheduleBlock('student', 'none', 'holiday', 10.5, 0).activity).toBe('park_visit');

    // Retirees, children, shoppers, tourists, delivery workers
    expect(resolveScheduleBlock('retiree', 'none', 'weekday', 10.0, 0).activity).toBe('park_visit');
    expect(resolveScheduleBlock('retiree', 'none', 'weekday', 15.0, 0).activity).toBe('socialize');
    expect(resolveScheduleBlock('child', 'none', 'weekday', 16.0, 0).activity).toBe('playground');
    expect(resolveScheduleBlock('shopper_visitor', 'none', 'weekday', 11.5, 0).activity).toBe('shop');
    expect(resolveScheduleBlock('tourist', 'none', 'weekday', 10.5, 0).activity).toBe('park_visit');
    expect(resolveScheduleBlock('tourist', 'none', 'weekday', 16.0, 0).activity).toBe('visit');
    expect(resolveScheduleBlock('delivery_worker', 'early', 'weekday', 9.0, 0).activity).toBe('deliver');
    expect(resolveScheduleBlock('delivery_worker', 'early', 'holiday', 11.0, 0).mandatory).toBe(false);
  });

  it('executes live morning commute, lunch, park visits, social outings & exact conservation over multi-hour weekday run', () => {
    const w = makeCityLifeWorld('miniature', 6, 0.7, 6.8, 1, 120);
    // Run 8 game hours (06:48 -> 14:48) at 120× = 240 sim seconds = 7,200 ticks
    let sawWorkersAtWork = false;
    let sawStudentsAtSchool = false;
    let sawOutdoors = false;

    for (let i = 0; i < 7200; i++) {
      w.sim.step();
      if (i % 600 === 0) {
        const cons = w.citizens.checkConservation(w.ps.peds);
        expect(cons.ok, `conservation at tick ${i}: drift=${cons.drift}`).toBe(true);
        const st = w.cl.stats();
        if (st.outdoor > 15) sawOutdoors = true;
        if ((st.byActivity.work ?? 0) > 10) sawWorkersAtWork = true;
        if ((st.byActivity.study ?? 0) > 2) sawStudentsAtSchool = true;
      }
    }

    const finalStats = w.cl.stats();
    expect(sawOutdoors).toBe(true);
    expect(sawWorkersAtWork).toBe(true);
    expect(sawStudentsAtSchool).toBe(true);
    expect(finalStats.routinesCompleted).toBeGreaterThan(20);
    expect(finalStats.parkVisitsCompleted).toBeGreaterThan(0);
    expect(finalStats.socialOutingsCompleted).toBeGreaterThan(0);
    expect(finalStats.conservationOk).toBe(true);

    // Verify full cross-system invariants on cityLife: true world
    const wFull = world('harbor', 6, 0.6, 8, 2, 'clear', false, true, { cityLife: true });
    for (let i = 0; i < 3600; i++) wFull.sim.step();
    expect(check(wFull)).toEqual([]);
    expect(wFull.sim.cityLife!.citizens.checkConservation(wFull.ps.peds).ok).toBe(true);
  }, 90_000);
});

// ------------------------------------------------------------------ 3. Public Activities, Social & Fallbacks

describe('8C · Public-activity hooks, social meetups, fallbacks & school-grounds policy', () => {
  it('exposes Phase 8F public-activity eligibility windows and all 9×11 archetype-event affinities', () => {
    for (const arch of CITIZEN_ARCHETYPES) {
      for (const cat of EVENT_CATEGORIES) {
        const weight = ARCHETYPE_EVENT_AFFINITY[arch][cat];
        expect(weight).toBeGreaterThan(0);
        expect(weight).toBeLessThanOrEqual(1);
      }
    }

    const w = makeCityLifeWorld('harbor', 6, 0.6, 15, 5); // Saturday 15:00
    const office = w.citizens.citizens.find((c) => c.archetype === 'resident_office')!;
    const eligWkend = w.cl.publicActivityEligibility(office.id, makeClock(15, 'weekend'))!;
    expect(eligWkend.discretionaryWindow).toBe(true);
    expect(eligWkend.eligible).toBe(true);
    expect(eligWkend.eventAffinities).toBe(ARCHETYPE_EVENT_AFFINITY.resident_office);

    // During mandatory weekday office hours, office worker is NOT in a discretionary window
    const eligWkdayWork = w.cl.publicActivityEligibility(office.id, makeClock(10, 'weekday'))!;
    expect(eligWkdayWork.discretionaryWindow).toBe(false);
    expect(eligWkdayWork.eligible).toBe(false);
  });

  it('falls back gracefully when venues are closed or full and respects weekend/holiday school-grounds policy', () => {
    const w = makeCityLifeWorld('miniature', 6, 0.6, 12, 2);
    const planner = new ActivityPlanner(w.city, w.reg, w.idx);
    const buf = createDestinationQueryBuffer();
    const shopper = w.citizens.citizens.find((c) => c.archetype === 'shopper_visitor')!;

    // 1. Closed venues at 03:00 -> mandatory sleep / rest_home, never dispatched to closed shop
    const nightIntent = planner.planNextActivity(
      shopper,
      makeClock(3, 'weekday'),
      { rain: 0, daylight: 0 },
      w.citizens.citizens,
      w.citizens.households,
      buf,
    );
    expect(nightIntent.activity === 'sleep' || nightIntent.activity === 'rest_home').toBe(true);
    expect(nightIntent.buildingId).toBe(shopper.homeBuildingId);

    // 2. Fill EVERY open shop to full capacity -> shopper must fall back cleanly instead of stranding
    const noon = makeClock(11.5, 'weekday');
    shopper.lastNeedsAbsH = 11.5;
    shopper.hunger = 0.2;
    shopper.leisureNeed = 0.2;
    shopper.errandNeed = 0.6;
    const savedPending: [number, number][] = [];
    for (const d of w.idx.destinations) {
      if (d.buildingId >= 0 && (d.activityMask & ActivityBit.SHOP) !== 0) {
        const rem = w.reg.availableCapacity(d.buildingId);
        if (rem > 0 && w.reg.reserveArrival(d.buildingId, rem)) {
          savedPending.push([d.buildingId, rem]);
        }
      }
    }
    const fullFallback = planner.planNextActivity(
      shopper,
      noon,
      { rain: 0, daylight: 1 },
      w.citizens.citizens,
      w.citizens.households,
      buf,
    );
    expect(fullFallback.fallbackUsed).toBe(true);
    expect(fullFallback.buildingId >= 0 || fullFallback.venueId >= 0).toBe(true);
    for (const [bId, cnt] of savedPending) w.reg.releaseArrival(bId, cnt);

    // 3. School grounds unavailable on weekday discretionary leisure, available on weekend/holiday; school interior never leisure
    const schoolVenue = w.idx.venues.find((v) => v.archetype === 'school_grounds')!;
    const schoolBld = w.city.buildings.find((b) => b.category === 'school')!;
    expect(w.idx.isDestinationOpen(w.idx.destinations.find((d) => d.venueId === schoolVenue.venueId)!, makeClock(14, 'weekday'))).toBe(false);
    expect(w.idx.isDestinationOpen(w.idx.destinations.find((d) => d.venueId === schoolVenue.venueId)!, makeClock(14, 'weekend'))).toBe(true);
    expect(w.idx.isDestinationOpen(w.idx.destinations.find((d) => d.venueId === schoolVenue.venueId)!, makeClock(14, 'holiday'))).toBe(true);
    expect(w.reg.profiles[schoolBld.id]!.interiorRestricted).toBe(true);

    // 4. Analytical needs evolve strictly in game hours
    const retiree = w.citizens.citizens.find((c) => c.archetype === 'retiree')!;
    retiree.currentActivity = 'work';
    retiree.hunger = 0.1;
    retiree.lastNeedsAbsH = 10;
    evolveCitizenNeeds(retiree, 14);
    expect(retiree.hunger).toBeGreaterThan(0.5);
    retiree.currentActivity = 'eat';
    evolveCitizenNeeds(retiree, 15);
    expect(retiree.hunger).toBeLessThan(0.2);
  });
});

// ------------------------------------------------------------------ 4. Clock Jumps & Reconciliation

describe('8C · Authoritative clock jumps, rollover & zero-leak reconciliation', () => {
  it('reconciles 09:00->23:30, 23:30->08:30, and 14:00->07:00 with 0 stranded citizens, 0 drift & 0 leaked reservations', () => {
    const w = makeCityLifeWorld('harbor', 6, 0.7, 9, 1, 60);
    // Let morning activity get underway (people walking, on buses, at work, in parks)
    for (let i = 0; i < 1800; i++) w.sim.step();

    const assertClean = (label: string) => {
      const cons = w.citizens.checkConservation(w.ps.peds);
      expect(cons.ok, `${label} conservation drift=${cons.drift}`).toBe(true);
      expect(cons.outdoor).toBe(0);
      expect(cons.inVehicle).toBe(0);
      expect(cons.indoor).toBe(cons.total);
      expect(w.cl.stats().activeReservations, `${label} activeReservations`).toBe(0);
      for (let b = 0; b < w.reg.count; b++) {
        expect(w.reg.pendingArrivals[b], `${label} pending bld ${b}`).toBe(0);
      }
      expect(check({ city: w.city, sim: w.sim, tr: w.tr, ev: { events: [] } as never, ps: w.ps, attach: () => w.ps, cityLife: true })).toEqual([]);
    };

    // Jump 1: 09:00 -> 23:30 (night)
    w.sim.setHour(23.5);
    assertClean('09:00->23:30');
    const nightSleepers = w.citizens.citizens.filter((c) => c.currentActivity === 'sleep').length;
    expect(nightSleepers).toBeGreaterThan(w.citizens.count * 0.7);

    // Step briefly at night, then Jump 2: 23:30 -> 08:30 next day (forwardOnly crosses midnight!)
    for (let i = 0; i < 300; i++) w.sim.step();
    w.sim.setHour(8.5, true);
    expect(w.sim.clock.day).toBe(1);
    assertClean('23:30->08:30');
    // Workers should be reconciled into open workplaces at 08:30 weekday
    const morningWorkers = w.citizens.citizens.filter((c) => c.currentActivity === 'work' || c.currentActivity === 'study').length;
    expect(morningWorkers).toBeGreaterThan(w.citizens.count * 0.25);

    // Step into afternoon, then Jump 3: backward 14:00 -> 07:00
    w.sim.setHour(14.0);
    for (let i = 0; i < 600; i++) w.sim.step();
    w.sim.setHour(7.0);
    assertClean('14:00->07:00');
  }, 60_000);

  it('handles normal midnight rollover and weekday->weekend transition smoothly', () => {
    // Start Friday (dow 4) at 23:40 at 120×; step 40 game minutes (20 sim s = 600 ticks) into Saturday 00:20
    const w = makeCityLifeWorld('harbor', 6, 0.5, 23 + 40 / 60, 4, 120);
    for (let i = 0; i < 600; i++) w.sim.step();
    expect(w.sim.clock.day).toBe(1);
    expect(w.sim.clock.dayOfWeek).toBe(5);
    expect(w.sim.clock.dayKind).toBe('weekend');
    expect(w.citizens.checkConservation(w.ps.peds).ok).toBe(true);
  });
});

// ------------------------------------------------------------------ 5. Time-Scale Invariance

describe('8C · Time-scale invariance (timeScale = 15, 60, 240)', () => {
  it('preserves game-hour stay durations, departure hours, and routine completion across timeScale = 15, 60, 240', () => {
    const runAtScale = (timeScale: number) => {
      // Simulate 8 game hours across morning wake-up, commute, work & lunch (06:00 -> 14:00)
      // At 240×, 8 game hours = 120 sim s (~150 m walk), sufficient for trips across a 4×4 city to complete.
      const w = makeCityLifeWorld('harbor', 4, 0.5, 6.0, 2, timeScale);
      const simGameHours = 8.0;
      const ticks = Math.round((simGameHours * 3600 * 30) / timeScale);

      // Track the exact game-clock hour when each sleeping citizen first wakes up & transitions out of sleep
      const initiallySleeping = new Set<number>();
      for (const c of w.citizens.citizens) {
        if (c.currentActivity === 'sleep') initiallySleeping.add(c.id);
      }
      const actualWakeH = new Map<number, number>();

      for (let i = 0; i < ticks; i++) {
        w.sim.step();
        if (i % 15 === 0) {
          for (const cid of initiallySleeping) {
            if (actualWakeH.has(cid)) continue;
            const c = w.citizens.citizens[cid]!;
            if (c.currentActivity !== 'sleep') {
              actualWakeH.set(cid, w.sim.clock.absHour);
            }
          }
        }
      }

      let wakeSum = 0;
      let wakeCount = 0;
      for (const h of actualWakeH.values()) {
        wakeSum += h;
        wakeCount++;
      }

      // Record per-citizen scheduled block end hour (game clock) at end of window
      const indoorEndByCitizen = new Map<number, number>();
      for (const c of w.citizens.citizens) {
        if (c.presence !== 'indoor') continue;
        if (c.activityEndAbsH > w.sim.clock.absHour) {
          indoorEndByCitizen.set(c.id, c.activityEndAbsH);
        }
      }

      const st = w.cl.stats();
      expect(w.citizens.checkConservation(w.ps.peds).ok).toBe(true);
      return {
        avgWakeH: wakeSum / Math.max(1, wakeCount),
        wakeCount,
        indoorEndByCitizen,
        routinesPerCitizen: st.routinesCompleted / Math.max(1, st.totalCitizens),
        absHour: w.sim.clock.absHour,
      };
    };

    const r15 = runAtScale(15);
    const r60 = runAtScale(60);
    const r240 = runAtScale(240);

    expect(r15.absHour).toBeCloseTo(14.0, 2);
    expect(r60.absHour).toBeCloseTo(14.0, 2);
    expect(r240.absHour).toBeCloseTo(14.0, 2);

    // Morning wake-up / departure hour is strictly governed by game clock (NOT 16× scaled sim seconds!)
    expect(r15.wakeCount).toBeGreaterThan(10);
    expect(r60.wakeCount).toBeGreaterThan(10);
    expect(r240.wakeCount).toBeGreaterThan(10);
    expect(Math.abs(r15.avgWakeH - r60.avgWakeH)).toBeLessThan(0.15);
    expect(Math.abs(r240.avgWakeH - r60.avgWakeH)).toBeLessThan(0.25);

    // Scheduled block end hours on the shared indoor cohort stay phase-locked to game clock across 15×/60×/240×
    // (late-arrival clamping absorbs physical real-time walking lag without stretching stays past block end)
    let sharedCount = 0;
    let e15 = 0;
    let e60 = 0;
    let e240 = 0;
    for (const [cid, v15] of r15.indoorEndByCitizen) {
      const v60 = r60.indoorEndByCitizen.get(cid);
      const v240 = r240.indoorEndByCitizen.get(cid);
      if (v60 !== undefined && v240 !== undefined) {
        e15 += v15;
        e60 += v60;
        e240 += v240;
        sharedCount++;
      }
    }
    expect(sharedCount).toBeGreaterThan(10);
    expect(Math.abs(e15 / sharedCount - e60 / sharedCount)).toBeLessThan(0.35);
    expect(Math.abs(e240 / sharedCount - e60 / sharedCount)).toBeLessThan(0.35);

    // Routine completions remain active and comparable across all three time scales
    expect(r15.routinesPerCitizen).toBeGreaterThan(0.5);
    expect(r60.routinesPerCitizen).toBeGreaterThan(0.5);
    expect(r240.routinesPerCitizen).toBeGreaterThan(0.3);
  }, 90_000);
});

// ------------------------------------------------------------------ 6. Stateless 24-Hour Determinism

describe('8C · Stateless 24-hour determinism', () => {
  it('produces bit-identical citizen records, schedules, pedestrian states & occupancy across repeated 24-hour runs', () => {
    const run24h = () => {
      // 24 game hours at timeScale = 240 => 360 sim seconds = 10,800 ticks
      const w = makeCityLifeWorld('det-8c', 5, 0.5, 6, 1, 240);
      for (let i = 0; i < 10800; i++) w.sim.step();

      const cons = w.citizens.checkConservation(w.ps.peds);
      expect(cons.ok).toBe(true);
      expect(w.sim.clock.day).toBe(1);
      expect(w.sim.clock.hour).toBeCloseTo(6, 2);

      return {
        stats: w.cl.stats(),
        citizens: w.citizens.citizens.map((c) => [
          c.id,
          c.archetype,
          c.presence,
          c.currentBuildingId,
          c.currentActivity,
          c.decisionSeq,
          c.completedBlocksMask,
          c.routinesCompleted,
          c.parkVisitsCompleted,
          c.socialOutingsCompleted,
          Math.round(c.hunger * 10000),
          Math.round(c.restNeed * 10000),
          Math.round(c.leisureNeed * 10000),
          Math.round(c.errandNeed * 10000),
        ]),
        peds: w.ps.peds.slice(0, w.citizens.count).map((p) => [
          p.id,
          p.state,
          p.building,
          p.ride,
          Math.round(p.x * 1000),
          Math.round(p.z * 1000),
          p.baseV0,
        ]),
        occ: Array.from(w.reg.residentsInside).concat(
          Array.from(w.reg.workersInside),
          Array.from(w.reg.studentsInside),
          Array.from(w.reg.visitorsInside),
        ),
      };
    };

    const runA = run24h();
    const runB = run24h();
    expect(runA.stats.routinesCompleted).toBeGreaterThan(50);
    expect(runA.stats).toEqual(runB.stats);
    expect(runA.citizens).toEqual(runB.citizens);
    expect(runA.peds).toEqual(runB.peds);
    expect(runA.occ).toEqual(runB.occ);
  }, 120_000);
});
