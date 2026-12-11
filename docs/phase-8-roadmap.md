# Phase 8 Implementation Roadmap: City Life & Behavioral Intelligence

**Status:** Phase 8A Complete · Foundation Prerequisites P1–P4 Complete · Phase 8B Complete · **Phase 8C Complete** · Phase 8D Not Started  
**Audit & Design References:**
- `docs/phase-8a-city-life-audit.md`
- `docs/phase-8a-city-life-architecture.md`
- `docs/phase-8-foundation-prerequisites.md`
- `docs/phase-8-park-events-design.md`
- `docs/phase-8b-building-functionality.md`
- `docs/phase-8c-citizens-routines.md`

---

## 1. Prerequisites & Recommended Subphase Ordering

### Mandatory Prerequisites Before Phase 8B Begins *(Completed in Phase 8 Foundation)*

The audit identified **4 small foundational prerequisites** that have now been implemented, tested, and verified (see `docs/phase-8-foundation-prerequisites.md`):

1. **[Done] P1 — Golden-Hash Migration Policy (Decision Q1):** Preserved v0.5.2 traffic/people golden hashes under explicit legacy mode (`cityLife: false`) in `tests/vehicle-dynamics.test.ts` and `tests/support/world.ts`, with an isolated placeholder for future Phase 8B+ `cityLife: true` golden hashes in `tests/phase8-foundation.test.ts`.
2. **[Done] P2 — Authoritative Game-Clock Plumbing:** Added frozen, allocation-free `ClockView` (`absHour`, `hour`, `day`, `dayOfWeek`, `dayKind`, `timeScale`), `TimeJumpAware.onTimeJump(beforeAbsH, afterAbsH, clock)`, `Simulation.registerTimeJumpAware()`, and `setHour() → setAbsHour()` delegation in `Simulation.ts`/`SimTime.ts`; removed the `hour < lastHour - 12` heuristic from `PedestrianSystem`.
3. **[Done] P3 — Zero-Allocation `buildHash()` Fix:** Replaced per-tick `new Int32Array(start.subarray(0, cells))` in `PedestrianSystem.buildHash()` with a pre-allocated private `cellFill: Int32Array` scratch buffer (0 GC events, 0 KB ArrayBuffer delta, -95% 14×14 p99 latency).
4. **[Done] P4 — Immutable `baseV0` on `Pedestrian`:** Added `readonly baseV0` on `Pedestrian`, derived temporary group speed from `baseV0`, and restored `v0 = baseV0` on `leaveGroup()`/`disband()`.

### Recommended Ordering Adjustment (Swapping Initial 8B and 8C)

The initial outline placed **Citizens & Daily Routines (8B)** ahead of **Building Activity & Destination System (8C)**. Based on the codebase audit, **we recommend executing Building Functionality & Destinations first, then Citizens & Daily Routines**:

- **Why:** In Miniature City 2.0, citizen archetypes (`resident_office`, `resident_service`, `resident_industrial`, `student`, `tourist`) and daily schedules depend directly on typed building metadata (distinguishing `Bean There Café` from `Hardware Co.`, detecting mixed-use ground-floor shop apartments, knowing workplace/visitor capacities, and exposing `civic-plaza` destinations).
- **Benefit:** Building `BuildingProfiles`, `BuildingRegistry`, and `DestinationIndex` first eliminates throwaway stubs, lets us immediately validate building occupancy invariants and `Inspector.ts` live readouts against existing pedestrian traffic, and allows Citizen Archetypes & Schedules to bind cleanly to real destinations on day one.
- **Alternative:** If strict adherence to the original 8B → 8C numbering is preferred, include read-only `BuildingProfiles.ts` as a thin step inside 8B and defer mutable `BuildingRegistry` occupancy/attraction/delivery demand to 8C.

The roadmap below uses the **recommended sequence** (noting the original outline mapping in parentheses).

---

## 2. Subphase Roadmap (8A–8F)

```mermaid
flowchart LR
    P8A["Phase 8A\nAudit & Design\n(Complete)"] --> PRE["Prereqs P1–P4\nGolden Policy, Clock,\nZero-Alloc Hash, baseV0\n(Done)"]
    PRE --> P8B["Phase 8B\nBuilding Functionality &\nDestination System\n(Complete)"]
    P8B --> P8C["Phase 8C\nCitizens, Archetypes &\nDaily Routines\n(Complete)"]
    P8C --> P8D["Phase 8D\nPedestrian Intelligence &\nBehavior LOD"]
    P8D --> P8E["Phase 8E\nUrban Economy &\nTraffic Demand Integration"]
    P8E --> P8F["Phase 8F\nCity Events, Park Hubs &\nEmergent Urban Behavior"]
```

---

### Phase 8A: City Life Architecture Audit & Design *(Current Phase — Complete)*
- **Scope:** Full codebase audit, architecture specification, Mermaid data-flow diagram, performance budgets, and roadmap.
- **Exclusions:** Zero application code or test edits.

---

### Phase 8B: Building Activity & Destination System *(Originally 8C — Completed; see `docs/phase-8b-building-functionality.md`)*

**Scope:**
- Transform buildings, parks, plazas, and transit stops from static visual props into typed, capacity-bounded functional destinations with operating hours, attraction scores, and live indoor/park occupancy counters.
- Establish **parks and civic plazas as typed public destinations** with deterministic venue capability metadata (`ParkVenueProfiles.ts`): available facilities (14-facility bitmask covering lawns, stages, amphitheater fans, picnic tables, market/food-stall areas, sports courts, playgrounds, walking paths, seating, open plaza, parking access, lighting, and power access), usable gathering area, physical capacity metadata consumable by future event instances, and event suitability / noise-restriction metadata (see `docs/phase-8-park-events-design.md` Section 5).
- Provide spatial access to park lawns, plazas, benches/seating, and gathering locations, including connecting `civic-plaza` walkways in `PedNetwork` so existing Town Hall plaza benches and `SpotKind = 'plaza'` spots become usable destinations without modifying `CityGenerator.ts`.
- Surface read-only live occupancy, role, and open/closed status in `Inspector.ts`.

**Dependencies:**
- Phase 8A approval + Prerequisites P1, P2 *(done)*.

**New Modules & Interfaces (`src/simulation/citylife/`):**
- `types.ts`: `BuildingRole`, `ActivityKind`, `ActivityMask`, `DestinationKind`, `DestinationRecord`, `VenueFacility`, `ParkArchetype`, `ClockView`.
- `BuildingProfiles.ts`: Pure `deriveBuildingProfiles(city: City): BuildingProfile[]` classifying all 12 categories + 16 commercial shop subtypes (`restaurant_cafe`, `grocery_market`, `shop_retail`, `service`) + mixed-use ground-floor `apartment` detection via `FacadeStyle.Shopfront`.
- `ParkVenueProfiles.ts`: Pure deterministic derivation of typed park/plaza venue capabilities (`central_park`, `community_park`, `neighborhood_park`, `civic_plaza`, optional `school_grounds`), facility bitmasks, usable dry gathering area, spatial gathering anchors, nearby curb/bus access counts, and physical capacity metadata.
- `BuildingRegistry.ts`: Mutable typed-array indoor occupancy store (`residentsInside`, `workersInside`, `studentsInside`, `visitorsInside`, `pendingArrivals`, `visitsToday`, `deliveryPending`), `isOpen(buildingId, hour, dayKind)`, `hasCapacity(buildingId, slotKind)`, `recordEnter/recordExit`, `rebuildOccupancy()`, read-only `inspectBuilding(id)`.
- `DestinationIndex.ts`: Pre-indexed spatial & activity-tag lookup buckets for buildings, typed parks, plazas, bus stops, and future active event venues; zero-allocation bounded candidate scoring (`queryCandidates(...)`).

**Existing Modules to Integrate With:**
- `src/simulation/pedestrians/PedNetwork.ts`: Add `civic-plaza` walkway/bench/plaza-spot linking and expose spatial gathering spots (lawns, plazas, seating) without altering `CityGenerator`.
- `src/simulation/pedestrians/PedestrianSystem.ts`: Wire optional enter/exit observer callbacks into `BuildingRegistry`.
- `src/simulation/Simulation.ts`: Expose `ClockView` and optional `buildingRegistry` reference.
- `src/ui/Inspector.ts` & `src/core/Application.ts`: Read-only display of building role, open/closed status, and live occupancy.

**Test Requirements:**
- Deterministic `BuildingProfiles` and `ParkVenueProfiles` classification across ≥5 seeds (verifying `cityFingerprint` is unchanged).
- Park capability & capacity metadata tests (small neighborhood park vs. large central park vs. `civic-plaza` facility flags, usable area, and gathering spot reachability).
- Operating hours & capacity enforcement unit tests (weekday vs. weekend/holiday, 24/7 services, full venue rejection).
- Occupancy conservation invariant test (`sum(indoor) + outdoors + riding === totalResidents`) across multi-hour runs and `setHour()` jumps.
- `PedNetwork` civic-plaza reachability test (plaza benches and `'plaza'` spots created and routable).

**Performance Risks:**
- Spatial destination queries scanning all buildings on 14×14 (~800+ buildings). *Mitigation:* Pre-bucket destinations by block/cell and cap candidate scoring at `MAX_CANDIDATES = 12` using pre-allocated typed arrays.

**Acceptance Criteria:**
- Zero Three.js imports in `src/simulation/`.
- `cityFingerprint()` bit-identical for all existing seeds.
- Every building, park, and civic plaza in 8×8 and 14×14 cities has valid functional/venue metadata, capacities, reachable spatial access points, and accurate live occupancy.
- Civic plazas have reachable benches and plaza spots.
- Existing test suite passes 100%; total sim tick overhead ≤ `+0.05 ms/tick`.

**Explicit Exclusions:**
- **No event scheduler or event lifecycle orchestration in 8B** (deferred to 8F; 8B supplies only static park venue capabilities, gathering spots, and capacity metadata).
- No citizen archetypes or daily routine replacement yet (existing `PedestrianSystem.decide` still runs until 8C).
- No traffic demand modifications yet.
- No modifications to Phase 6 or Phase 7A–7D (including `cityFacade.glsl`).

---

### Phase 8C: Citizens, Archetypes & Daily Routines *(Originally 8B — Completed; see `docs/phase-8c-citizens-routines.md`)*

**Scope:**
- Introduce `CitizenRecord`, 9 citizen archetypes (office workers, service/shopkeepers, industrial/shift workers, students, retirees, children, shoppers, tourists, delivery workers), household/companion links, personal favorite venues, and 4 lightweight analytical needs (`hunger`, `restNeed`, `leisureNeed`, `errandNeed`).
- Build deterministic game-hour `ScheduleEngine` supporting weekday, weekend, holiday, and shift schedules (`standard`, `early`, `late`, `night`), staggered per citizen.
- Support **leisure, social, and public-activity participation hooks**:
  - Assign citizens leisure and social destinations (favorite parks, plazas, cafés) alongside home/work anchors.
  - Expose explicit citizen availability windows for discretionary public activities (`!mandatory` blocks and leisure-need readiness).
  - Model household (`householdId`) and companion (`companionId`) participation intents for shared outings.
  - Define citizen archetype compatibility weights for public event categories (consumed by 8F without restructuring `CitizenRecord`).
  - Enable ordinary daily **routine park visits and informal small-group meetups** (retirees on benches, lunchtime park rests, family afternoon visits, friends meeting in parks).
- Implement full edge-case handling: `Simulation.setHour()`/`setAbsHour()` forward/backward reconciliation, missed activity windows, closed/full venue fallbacks, late arrivals, and `timeScale` invariance.

**Dependencies:**
- Phase 8B (`BuildingProfiles`, `ParkVenueProfiles`, `BuildingRegistry`, `DestinationIndex`) + Prerequisites P2, P3, P4 *(done)*.

**New Modules & Interfaces (`src/simulation/citylife/`):**
- `CitizenTypes.ts`: `CitizenArchetype`, `ShiftKind`, `MobilityPref`, `BehaviorLod`, `CitizenRecord`, `ScheduleBlock`, and static archetype-to-event-category affinity weights.
- `ScheduleTemplates.ts`: Pure static schedule tables per `(archetype, shift, dayKind)` including discretionary leisure/public-activity availability windows.
- `CitizenRegistry.ts`: Deterministic population builder assigning homes (within housing capacity), workplaces/schools (matching role & capacity), household groups, companions, favorite leisure/social venues, `scheduleOffsetH`, and `hasCarAccess`.
- `ActivityPlanner.ts`: Evaluates schedule blocks + analytical needs + weather + open destinations (including routine park visits & informal meetups) → produces `ActivityIntent` with top-K destination fallback and per-citizen stateless hash RNG.
- `CityLifeSystem.ts`: Staggered Strategic/Tactical tick coordinator + `onTimeJump()` reconciliation + summary stats.

**Existing Modules to Integrate With:**
- `src/simulation/Simulation.ts`: Step `CityLifeSystem` before `traffic`/`pedestrians`; register `CityLifeSystem` via `registerTimeJumpAware()`.
- `src/simulation/pedestrians/PedestrianSystem.ts`: Delegate resident trip initiation to `CityLifeSystem` when attached (replacing demand-curve `manageTrips` random pushing while retaining operational trip execution and legacy fallback when detached).
- `src/core/Application.ts`: Wire `CityLifeSystem` in `buildCity()`/`buildPedestrians()` and expose routine/archetype telemetry in `statsRows()`.

**Test Requirements:**
- Deterministic citizen generation & 24-hour routine trace test (office workers commute → work → lunch at `restaurant_cafe` → work → evening/home; students attend `school` weekdays only; night-shift workers commute evenings; retirees/families perform routine park visits and informal social meetups).
- Citizen public-activity availability & archetype-category compatibility unit tests.
- `timeScale` invariance test: 24-hour routine completion ratios remain consistent at `timeScale = 15`, `60`, and `240`.
- Clock-jump reconciliation test: jumping `09:00 → 23:30`, `23:30 → 08:30`, and `14:00 → 07:00` leaves zero stranded citizens and exact occupancy conservation.
- Missed-window, closed-venue fallback, and late-arrival unit tests.
- Stateless determinism test: identical seed produces bit-identical `CitizenRecord` & `Pedestrian` states across repeated 24-hour runs.

**Performance Risks:**
- Synchronized rush-hour planning spikes (08:00 / 12:30 / 17:30). *Mitigation:* Per-citizen `scheduleOffsetH` (±40 min), staggered 1/30th-per-tick indoor scan slices, and `LOD 0` sleep bypass.

**Acceptance Criteria:**
- All 9 archetypes spawn proportionally and execute distinct, believable 24-hour routines across weekdays, weekends, and holidays, including routine park visits and companion/household social outings.
- Zero `timeScale` distortion on stay durations.
- Clean clock-jump reconciliation with 0 occupancy drift.
- Busy 8×8 (~500 active) tick avg ≤ `0.85 ms`, p95 ≤ `1.35 ms`.

**Explicit Exclusions:**
- **No full mass-event system, event scheduler, or event-catalogue orchestration in 8C** (deferred to 8F; 8C covers routine park visits, informal meetups, availability hooks, and archetype-category compatibility only).
- No new low-level pedestrian steering/queue physics yet (8D).
- No car/taxi/delivery traffic demand linkage yet (8E).

---

### Phase 8D: Pedestrian Intelligence & Behavior LOD

**Scope:**
- Upgrade `PedestrianSystem` operational intelligence (reusing the existing single pedestrian architecture — zero second pedestrian engine) to execute rich `CityLifeSystem` intents cleanly:
  - Destination-aware storefront browsing, waiting outside closed/full venues, and bounded **queueing around storefronts, event stalls, and park facilities**.
  - **Group arrivals and departures** for paired companions and household outings (reusing existing `Group` mechanics and immutable `baseV0`).
  - **Event-area crowd movement**, **audience gathering behavior** (seated benches + ordered facing zones for stages/screens/ceremonies), and **spectator behavior** (pathside viewing spots for courses/performances/incidents).
  - **Crowd-aware pedestrian routing** via per-edge `edgeCrowd` congestion cost in `PedNetwork.route()` and weather-sensitive shelter-seeking.
- Implement dense `activeOutdoorIds` iteration and budgeted A* route queue (`MAX_ROUTES_PER_TICK`) to enforce strict **Behavior LOD 0–3** CPU scaling for both normal traffic and **large public gatherings** up to 1,000+ active citizens on 14×14 grids.

**Dependencies:**
- Phase 8C (`CityLifeSystem`, `ActivityPlanner`) + Prerequisites P3, P4 *(done)*.

**New Modules & Interfaces:**
- Extended `Goal` union in `src/simulation/pedestrians/Pedestrian.ts` (`waitOutside`, `queueShop`, `plaza`, `audienceZone`, `spectatorSpot`).
- `PedestrianCommand` & `PedestrianLifecycleSink` interfaces in `src/simulation/citylife/types.ts`.
- `RouteQueue` (bounded deterministic FIFO ring buffer for A* requests inside `PedestrianSystem` or `ActivityPlanner`).

**Existing Modules to Integrate With:**
- `src/simulation/pedestrians/PedestrianSystem.ts`: Dense `activeOutdoorIds` swap-remove list, storefront/stall queue slots, `waitOutside` state handling, audience/spectator zone positioning, companion/household group arrivals & departures, rain shelter interrupts, lifecycle callbacks to `CityLifeSystem`.
- `src/simulation/pedestrians/PedNetwork.ts`: Optional per-edge `edgeCrowd: Float32Array` congestion cost term in `route()`.
- `tests/group-spacing.test.ts` & `tests/support/world.ts`: Ensure L3 overlap/sway/cohesion limits remain green.

**Test Requirements:**
- Storefront & stall queue and waiting-outside tests (no sidewalk blockage, ordered entry/service, patience timeout fallback).
- Audience gathering, spectator positioning, and event-area crowd navigation tests (respecting `standableDry` bounds and L3 overlap limits).
- Crowded sidewalk rerouting test (walkers prefer parallel uncrowded edge when primary edge is saturated).
- Companion & household group arrival/departure completion test + `baseV0` non-decay test across 20+ outings.
- All L3 overlap/sway tests (`tests/group-spacing.test.ts`) pass at 100%, 200%, 300%.
- Headless benchmark at 200 / 500 / 1,000 active citizens (including dense gathering stress) on 8×8 and 14×14 meeting CPU & max-spike budgets.

**Performance Risks:**
- Storefront/stall queue contention and dense event-area crowding causing curb lockups or rescues. *Mitigation:* Hard cap 4–6 queue slots placed strictly inside `standable()` bands; bounded `RouteQueue`; watchdog timeout routes overflow walkers to alternate spots.

**Acceptance Criteria:**
- Zero per-tick heap allocations in `buildHash()` and outdoor movement loop.
- `pedRescues ≤ 2` over 24-hour 8×8 and 14×14 runs; L3 overlap limits met during dense gatherings.
- Stress workload (1,000 active on 8×8 and 14×14) stays within target tick p95/p99 and heap budgets under Behavior LOD 0–3.

**Explicit Exclusions:**
- No private car / taxi / school-dropoff citizen trips yet (8E).
- No second pedestrian simulation or per-event custom steering classes.
- No changes to `PedestrianView` shaders/geometry beyond reading existing state/pose fields.

---

### Phase 8E: Urban Economy & Traffic Demand Integration

**Scope:**
- Connect citizen mobility, public-event transport demand, and commercial building stock demand to the single existing `TrafficSystem` via `TrafficDemandGate` — **without creating a second traffic simulation or altering Phase 6 vehicle mechanics/dynamics**.
- Support citizen car commutes, parent school drop-offs (`dropOffOnly`), shopping/dining car & taxi trips, **event-related car and taxi trips, park/event curb parking demand** (fixing empty `TrafficSystem.classes.park` via `targetBlockId`), **bus and pedestrian event arrivals**, **curb drop-off and pickup behavior**, **post-event staggered traffic and pedestrian dispersal**, and commercial/event setup truck deliveries from industrial hubs.
- Bind actual `CitizenRecord`s to car/taxi rides so real citizens walk to/from parked cars instead of anonymous staff whenever a trip is citizen-initiated, while keeping synthetic staff fallback for residual background vehicles.

**Dependencies:**
- Phase 8D (`PedestrianCommand`, `PedestrianLifecycleSink`, `BuildingRegistry.deliveryPending`, `RouteQueue`).

**New Modules & Interfaces (`src/simulation/citylife/`):**
- `TrafficDemandCoordinator.ts`: Implements `TrafficDemandGate`; translates `ActivityPlanner` vehicle intents (including event arrival/dispersal waves, taxi/car drop-offs & pickups) and `BuildingRegistry` commercial/event delivery triggers into prioritized, rate-limited `VehicleTripRequest`s; tracks in-flight citizen-vehicle bindings and handles rejections cleanly (bus/walk fallback).
- `TrafficDemandGate` & `VehicleTripRequest` interfaces exported from `src/simulation/traffic/TrafficSystem.ts` (parallel to `CrosswalkGate` and `CityLifeGate`).

**Existing Modules to Integrate With:**
- `src/simulation/traffic/TrafficSystem.ts`: Add optional `demandGate: TrafficDemandGate | null = null`. When null, behavior is bit-identical to v0.5.2. When attached, `manageTrips()` drains bounded `pollRequests()` into existing `findSlots`/`planTrip`/`tryDepart`, adds short curb `dropOffOnly` dwell handling (`8–15 s`) for school/event drop-off & pickup, enables block-level slot targeting for parks/events (`targetBlockId`), and emits `onTripArrived`/`onTripRejected`.
- `src/simulation/pedestrians/PedestrianSystem.ts`: Extend `CityLifeGate` (`callDriver`, `driverOut`) to walk a specific bound `citizenId` when provided by `Vehicle`, falling back to staff pool for ambient vehicles; coordinate bus arrivals for park/event destinations.
- `src/core/Application.ts`: Wire `traffic.demandGate = cityLife.trafficDemand`.

**Test Requirements:**
- Standalone `TrafficSystem` (with `demandGate = null`) passes 100% of v0.5.2 golden hash tests (`tests/vehicle-dynamics.test.ts`).
- Citizen car commute round-trip test (citizen exits home → walks to curb → drives to office → parks → walks into office → occupancy updates).
- School & event curb drop-off/pickup test (`dropOffOnly` car/taxi dwells briefly at curb → passenger exits/boards → vehicle departs).
- Park/event curb parking & post-event staggered traffic/pedestrian dispersal test (parking saturation gracefully redirects overflow citizens to bus/walk without deadlock).
- Commercial delivery demand test (active commercial buildings trigger industrial truck deliveries with parcel couriers).
- Parking saturation / rejection fallback test (when destination slots are full, `onTripRejected` cleanly switches citizen to bus or walking with 0 stranded agents and 0 traffic rescues).
- Full 24-hour rush-hour stability test on 8×8 and 14×14 (`trafficRescues ≤ 1`, zero vehicle overlaps, zero signal/conflict violations).

**Performance Risks:**
- Higher route-planning rate during morning/evening car commutes and post-event departures. *Mitigation:* `TrafficSystem`'s existing fleet cap (`PEAK_SHARE = 0.75`), 0.5 s `manageTrips` cadence, bounded `pollRequests(maxCount)` per check, and staggered dispersal windows cap Dijkstra calls strictly.

**Acceptance Criteria:**
- All Phase 6A–6D vehicle dynamics/mechanics/wheels/bodies tests pass unmodified.
- Rush-hour road volume, shopping curb turnover, school drop-offs, park/event parking & drop-offs, bus/pedestrian arrivals, and morning commercial deliveries emerge organically from citizen routines and building/event demand.
- Zero traffic deadlocks (`trafficRescues ≤ 1` over 24 h); `trafficMsAvg ≤ 0.18 ms` (8×8) / `≤ 0.50 ms` (14×14).

**Explicit Exclusions:**
- No second traffic simulation.
- No multi-line bus transfers, dynamic bus headway scheduling, rail/trams, or multi-lane road widening.
- No changes to IDM equations, signal controller timing constants, junction conflict geometry, or `VehicleDynamics`.

---

### Phase 8F: City Events, Park Social Hubs & Emergent Urban Behavior

*(Full park-events specification, 11-category event catalogue, 14-facility capability matrix, 16 participant roles, reusable behavior profiles, 12-stage lifecycle, and 14-case test matrix are detailed in **`docs/phase-8-park-events-design.md`**.)*

**Scope:**
- **Principal implementation phase for the Park Social Hubs & Public Gathering Event System**, unifying existing `EventSystem` events (markets, concerts, festivals, roadworks, active emergency incidents + onlooker ring) with a data-driven, template-based public event architecture:
  - **Event definitions & reusable templates (`EventCatalogue.ts`):** Data-driven `EventDefinition` templates spanning the 11-category event catalogue under the **approved cultural calendar policy** (culturally neutral default calendar, optional opt-in Muslim cultural pack covering Ramadan activities/bazaars and Eid al-Fitr / Eid al-Adha community activities, no Christian-specific cultural pack) and reusing existing `EventView.ts` / `EventPropKind` instanced primitives — zero bespoke per-event simulation classes and no parallel event renderer.
  - **Deterministic event scheduling (`EventScheduler.ts`):** Clean separation of `EventDefinition` (template) → `ScheduledEvent` (booked occurrence) → `EventInstance` (active runtime state), supporting all three occurrence classes: **recurring** (weekly markets, Sunday exercise, cycling meetups), **scheduled special** (concerts, festivals, holidays, tournaments), and **spontaneous community activities** (lightweight bounded picnics, informal sports, street musicians, meetups).
  - **Venue capability matching, fallback & reservations:** Evaluate `ParkVenueProfiles` (facilities, area, capacity, access, lighting, noise limits), reserve venues by `priority` without double-booking, relocate/downscale deterministically on conflict, and support `civic-plaza` as an eligible public venue.
  - **12-stage event lifecycle, interruption & teardown:** Candidate selection → venue compatibility → reservation → scheduling → setup → citizen attraction & arrival → active event → attendance/activity updates → completion/interruption (weather, capacity, competition, low interest, disruption) → teardown → **zero-teleportation staggered citizen dispersal** → venue release & stats.
  - **Attendance, behavior profiles & urban demand:** Replace push-scripted `inviteToEvents()` with schedule/archetype/companion/weather/capacity-driven attraction, reusable zone behavior profiles (`stage_audience`, `social_picnic`, `market_browse`, `course_event`, `micro_meetup`), **cross-neighborhood attendance**, **weather-driven attendance/cancellation/relocation**, and **event-driven transport demand** (walk, bus, car, taxi, drop-off, parking, setup trucks) routed strictly through existing `PedestrianSystem` and `TrafficSystem`.
  - **Existing `EventSystem` cleanup:** Fix `EventSystem.streetName()` to use real `city.roads.segments[lane.segment].name`, unlock `layoutIncident`'s onlooker ring without obstructing responders, and verify city-wide emergent patterns (lunch surges, office waves, weather shifts, evening clusters).
- Run comprehensive 24-hour, 72-hour soak, and browser regression benchmarks across 8×8 and 14×14 cities.

**Dependencies:**
- Phases 8B–8E complete (`ParkVenueProfiles`, `DestinationIndex`, `CitizenRegistry`, `ActivityPlanner`, 8D crowd/queue/LOD, 8E `TrafficDemandCoordinator`).

**New Modules & Interfaces (`src/simulation/citylife/`):**
- `EventCatalogue.ts`: Pure data-driven `EventDefinition` templates, cultural calendar pack hooks, and reusable `EventBehaviorProfile` specifications.
- `EventScheduler.ts`: Deterministic `ScheduledEvent` generator (`recurring`, `special`, `spontaneous`), venue compatibility evaluator with deterministic fallback, priority-based venue reservation table, and `TimeJumpAware` clock-jump handler.
- Event-venue destination adapter in `DestinationIndex.ts` (live synchronization with `EventInstance` phases `setup`/`active`/`teardown` and hard capacity caps).
- Emergent & event metrics collector (`CityLifeMetrics` + `EventMetricsSnapshot` covering all 12 event metrics in `docs/phase-8-park-events-design.md` Section 11 plus district/lunch/weather metrics).

**Existing Modules to Integrate With:**
- `src/simulation/events/CityEvents.ts`: Extend `EventSystem` to manage active `EventInstance` runtime state (`setup → active → teardown → dispersal → ended/cancelled`), fix `streetName()` to read actual road names, expose onlooker capacity for active incidents, and support `civic-plaza` venues.
- `src/simulation/citylife/ActivityPlanner.ts` & `TrafficDemandCoordinator.ts`: Event attraction scoring, participant role assignment, cross-neighborhood bus/car/taxi event attendance, staggered post-event dispersal, and weather-driven indoor/outdoor rebalancing.
- `bench/pedestrians.bench.test.ts` & `scripts/bench-soak.mjs`: Add Phase 8 workloads (200 / 500 / 1,000 active citizens, large park gathering stress, and 24-hour cycle checks).

**Test Requirements:**
- **Emergent city-life verification suite (`tests/citylife-emergent.test.ts`):**
  - Midday lunch hours produce statistically higher occupancy in `restaurant_cafe` buildings than retail/offices.
  - Office/highrise occupancy peaks during weekday 09:00–16:30 and drops >75% at night and on weekends/holidays.
  - Fair weather produces ≥2× higher baseline park/plaza occupancy than rain (`rain ≥ 0.6`).
  - Active emergency incidents attract brief nearby onlookers outside the tape cordon without interfering with responders.
- **Deterministic park-events suite (`tests/citylife-events.test.ts` — all 14 required test cases from `docs/phase-8-park-events-design.md` Section 11):**
  1. Venue capability matching (reject incompatible park, select compatible venue).
  2. Event capacity enforcement (`attendees + pendingArrivals ≤ capacity`).
  3. Deterministic event scheduling (bit-identical across runs and `setHour()`/`setAbsHour()` jumps).
  4. Recurring event behavior (multi-week `dayOfWeek` accuracy).
  5. Spontaneous activity generation (bounded, yields to scheduled events).
  6. Citizen attraction and rejection (archetype, availability, full-venue redirect).
  7. Weather cancellation and relocation (`maxSetupRain`, `maxActiveRain`).
  8. Multiple competing events (priority resolution, fallback relocation, zero double-booking).
  9. Venue reservation and release across full lifecycle.
  10. Event attendance and departure across typed activity zones.
  11. Crowd dispersal without teleportation (staggered exit waves).
  12. Cross-neighborhood attendance (walk + bus + car/taxi).
  13. Traffic demand integration (event parking/drop-off via `TrafficDemandGate`, `trafficRescues ≤ 1`).
  14. Long-duration 24–72 hour stability & exact occupancy conservation (`0` NaN, flat heap).

**Performance Risks:**
- Post-concert or festival dispersal bursts (100+ citizens leaving simultaneously). *Mitigation:* Stagger dispersal delays (`dispersalProfile.windowSimSec`, e.g. `0–30 s` per citizen/group) and strictly enforce Phase 8D Behavior LOD 0–3, budgeted A* `RouteQueue`, `TrafficDemandGate` request caps, and city population caps.

**Acceptance Criteria:**
- All emergent urban behaviors and all 14 deterministic park-event tests pass reproducibly.
- All 12 event metrics and district/weather metrics populate cleanly in `CityLifeMetrics`.
- All performance budgets in Section 3 met across headless Node, browser, and soak benchmarks — large events never bypass Behavior LOD, route queues, traffic limits, or population caps.
- Single-file offline build (`npm run build && npm run verify`) passes with 0 network requests, 0 console errors, and all Phase 6–7D visual/unit checks green.

**Explicit Exclusions:**
- No second pedestrian simulation, second traffic simulation, or duplicate citizen registry.
- No bespoke simulation class per event catalogue entry; no unbounded crowd spawning; no teleportation dispersal.
- No ticketing, pricing, wages, vendor economics, building construction/demolition, interior 3D rendering, audio/dialogue UI, or modifications to frozen Phase 6 / Phase 7A–7D rendering systems.

---

## 3. Performance & Scale Budgets

All Phase 8 subphases — including large park gatherings and city-wide events in Phase 8F — are gated against both **headless 30 Hz Node benchmarks** (`npm run bench`) and **browser soak benchmarks** (`npm run bench:soak`). Large events must never bypass Behavior LOD, route queues, traffic request limits, or population caps.

| Scenario | Active Citizens | Grid | Measured Baseline (v0.5.2) Sim Avg / p95 | Phase 8 Hard Budget Sim Avg / p95 / p99 | Heap Ceiling (Headless) | Max Rescues (24 h) |
| --- | ---: | --- | :---: | :---: | :---: | :---: |
| Normal city | ~200 | 8×8 | 0.355–0.498 / 0.431–0.755 ms | **≤ 0.70 / 1.10 / 1.80 ms** | ≤ 48 MB | ≤ 1 ped / 0 trf |
| Busy city (rush/lunch) | ~500 | 8×8 | 0.498 / 0.755 ms | **≤ 0.90 / 1.40 / 2.40 ms** | ≤ 52 MB | ≤ 2 ped / 0 trf |
| Stress (rush + events) | ~1,000 | 8×8 | ~0.85 ms *(1,569 out = 1.176 ms)* | **≤ 1.45 / 2.20 / 3.60 ms** | ≤ 65 MB | ≤ 3 ped / ≤ 1 trf |
| Large city normal/busy | 500–1,000 | 14×14 | 1.603 / 2.260 ms *(1,467 out)* | **≤ 1.90 / 2.80 / 4.50 ms** | ≤ 82 MB | ≤ 3 ped / ≤ 1 trf |
| Large city event stress | 1,000–2,000 | 14×14 | 2.478 / 3.235 ms *(2,426 out)* | **≤ 2.90 / 4.20 / 6.50 ms** | ≤ 106 MB | ≤ 5 ped / ≤ 2 trf |
| Long-duration soak (24–72 h) | Full diurnal cycle | 8×8 & 14×14 | 0.32–2.00 ms; flat heap | **≤ 5% tick drift; 0 NaN; exact occupancy conservation** | Flat steady-state (±5%) | ≤ 2 ped / ≤ 1 trf per 24 h |

---

## 4. Explicitly Deferred Capabilities (Post-Phase 8)

To prevent scope creep and protect established systems, the following capabilities are explicitly **deferred** beyond Phase 8:

1. **Multi-line transit transfers, dynamic bus schedules, and rail/tram networks** (single-line bus transit already works and is leveraged in Phase 8E).
2. **Occupancy-driven dynamic building window shaders** (would modify frozen Phase 7B `cityFacade.glsl` and static chunk vertex attributes).
3. **Full building interiors or per-room indoor simulation** (lightweight typed-array indoor occupancy counters are sufficient for diorama scale).
4. **Individual citizen click-picking, follow-camera, and biography UI** (deferred to a dedicated UI polish phase after 8F; Phase 8B includes read-only building live occupancy in `Inspector.ts`).
5. **Microeconomic pricing, event ticketing, wages, household budgets, or real-estate/land-value evolution.**
6. **Multi-day seasonal weather / climate cycles and school term calendars.**
7. **Individual citizen psychology, emotions, dialogue bubbles, or relationship dynamics beyond static household/companion pairs.**
8. **Off-map regional highway portals / external intercity traffic spawning.**
