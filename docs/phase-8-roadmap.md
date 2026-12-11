# Phase 8 Implementation Roadmap: City Life & Behavioral Intelligence

**Status:** Proposed Roadmap (Phase 8A Deliverable — Implementation Not Started)  
**Audit & Design References:**
- `docs/phase-8a-city-life-audit.md`
- `docs/phase-8a-city-life-architecture.md`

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
    P8A["Phase 8A\nAudit & Design\n(Complete)"] --> PRE["Prereqs P1–P4\nGolden Policy, Clock,\nZero-Alloc Hash, baseV0"]
    PRE --> P8B["Phase 8B\nBuilding Functionality &\nDestination System"]
    P8B --> P8C["Phase 8C\nCitizens, Archetypes &\nDaily Routines"]
    P8C --> P8D["Phase 8D\nPedestrian Intelligence &\nBehavior LOD"]
    P8D --> P8E["Phase 8E\nUrban Economy &\nTraffic Demand Integration"]
    P8E --> P8F["Phase 8F\nCity Events, Weather &\nEmergent Urban Behavior"]
```

---

### Phase 8A: City Life Architecture Audit & Design *(Current Phase — Complete)*
- **Scope:** Full codebase audit, architecture specification, Mermaid data-flow diagram, performance budgets, and roadmap.
- **Exclusions:** Zero application code or test edits.

---

### Phase 8B: Building Activity & Destination System *(Originally 8C — Recommended First)*

**Scope:**
- Transform buildings, parks, plazas, and transit stops from static visual props into typed, capacity-bounded functional destinations with operating hours, attraction scores, and live indoor occupancy counters.
- Connect `civic-plaza` walkways in `PedNetwork` so existing Town Hall plaza benches and `SpotKind = 'plaza'` spots become usable destinations without modifying `CityGenerator.ts`.
- Surface read-only live occupancy, role, and open/closed status in `Inspector.ts`.

**Dependencies:**
- Phase 8A approval + Prerequisites P1, P2.

**New Modules & Interfaces (`src/simulation/citylife/`):**
- `types.ts`: `BuildingRole`, `ActivityKind`, `ActivityMask`, `DestinationKind`, `DestinationRecord`, `ClockView`.
- `BuildingProfiles.ts`: Pure `deriveBuildingProfiles(city: City): BuildingProfile[]` classifying all 12 categories + 16 commercial shop subtypes (`restaurant_cafe`, `grocery_market`, `shop_retail`, `service`) + mixed-use ground-floor `apartment` detection via `FacadeStyle.Shopfront`.
- `BuildingRegistry.ts`: Mutable typed-array indoor occupancy store (`residentsInside`, `workersInside`, `studentsInside`, `visitorsInside`, `pendingArrivals`, `visitsToday`, `deliveryPending`), `isOpen(buildingId, hour, dayKind)`, `hasCapacity(buildingId, slotKind)`, `recordEnter/recordExit`, `rebuildOccupancy()`, read-only `inspectBuilding(id)`.
- `DestinationIndex.ts`: Pre-indexed spatial & activity-tag lookup buckets for buildings, parks, plazas, bus stops, and active events; zero-allocation bounded candidate scoring (`queryCandidates(...)`).

**Existing Modules to Integrate With:**
- `src/simulation/pedestrians/PedNetwork.ts`: Add `civic-plaza` walkway/bench/plaza-spot linking (without altering `CityGenerator`).
- `src/simulation/pedestrians/PedestrianSystem.ts`: Wire optional enter/exit observer callbacks into `BuildingRegistry`.
- `src/simulation/Simulation.ts`: Expose `ClockView` and optional `buildingRegistry` reference.
- `src/ui/Inspector.ts` & `src/core/Application.ts`: Read-only display of building role, open/closed status, and live occupancy.

**Test Requirements:**
- Deterministic `BuildingProfiles` classification across ≥5 seeds (verifying `cityFingerprint` is unchanged).
- Operating hours & capacity enforcement unit tests (weekday vs. weekend/holiday, 24/7 services, full venue rejection).
- Occupancy conservation invariant test (`sum(indoor) + outdoors + riding === totalResidents`) across multi-hour runs and `setHour()` jumps.
- `PedNetwork` civic-plaza reachability test (plaza benches and `'plaza'` spots created and routable).

**Performance Risks:**
- Spatial destination queries scanning all buildings on 14×14 (~800+ buildings). *Mitigation:* Pre-bucket destinations by block/cell and cap candidate scoring at `MAX_CANDIDATES = 12` using pre-allocated typed arrays.

**Acceptance Criteria:**
- Zero Three.js imports in `src/simulation/`.
- `cityFingerprint()` bit-identical for all existing seeds.
- Every building in 8×8 and 14×14 cities has a valid `BuildingProfile`, operating hours, capacity, and accurate live occupancy.
- Civic plazas have reachable benches and plaza spots.
- Existing test suite passes 100%; total sim tick overhead ≤ `+0.05 ms/tick`.

**Explicit Exclusions:**
- No citizen archetypes or daily routine replacement yet (existing `PedestrianSystem.decide` still runs until 8C).
- No traffic demand modifications yet.
- No modifications to Phase 6 or Phase 7A–7D (including `cityFacade.glsl`).

---

### Phase 8C: Citizens, Archetypes & Daily Routines *(Originally 8B)*

**Scope:**
- Introduce `CitizenRecord`, 9 citizen archetypes (office workers, service/shopkeepers, industrial/shift workers, students, retirees, children, shoppers, tourists, delivery workers), household/companion links, personal favorite venues, and 4 lightweight analytical needs (`hunger`, `restNeed`, `leisureNeed`, `errandNeed`).
- Build deterministic game-hour `ScheduleEngine` supporting weekday, weekend, holiday, and shift schedules (`standard`, `early`, `late`, `night`), staggered per citizen.
- Implement full edge-case handling: `Simulation.setHour()` forward/backward reconciliation, missed activity windows, closed/full venue fallbacks, late arrivals, and `timeScale` invariance.

**Dependencies:**
- Phase 8B (`BuildingProfiles`, `BuildingRegistry`, `DestinationIndex`) + Prerequisites P2, P3, P4.

**New Modules & Interfaces (`src/simulation/citylife/`):**
- `CitizenTypes.ts`: `CitizenArchetype`, `ShiftKind`, `MobilityPref`, `BehaviorLod`, `CitizenRecord`, `ScheduleBlock`.
- `ScheduleTemplates.ts`: Pure static schedule tables per `(archetype, shift, dayKind)`.
- `CitizenRegistry.ts`: Deterministic population builder assigning homes (within housing capacity), workplaces/schools (matching role & capacity), household groups, companions, favorites, `scheduleOffsetH`, and `hasCarAccess`.
- `ActivityPlanner.ts`: Evaluates schedule blocks + analytical needs + weather + open destinations → produces `ActivityIntent` with top-K destination fallback and per-citizen stateless hash RNG.
- `CityLifeSystem.ts`: Staggered Strategic/Tactical tick coordinator + `onTimeJump()` reconciliation + summary stats.

**Existing Modules to Integrate With:**
- `src/simulation/Simulation.ts`: Step `CityLifeSystem` before `traffic`/`pedestrians`; call `cityLife.onTimeJump()` inside `setHour()`.
- `src/simulation/pedestrians/PedestrianSystem.ts`: Delegate resident trip initiation to `CityLifeSystem` when attached (replacing demand-curve `manageTrips` random pushing while retaining operational trip execution and legacy fallback when detached).
- `src/core/Application.ts`: Wire `CityLifeSystem` in `buildCity()`/`buildPedestrians()` and expose routine/archetype telemetry in `statsRows()`.

**Test Requirements:**
- Deterministic citizen generation & 24-hour routine trace test (office workers commute → work → lunch at `restaurant_cafe` → work → evening/home; students attend `school` weekdays only; night-shift workers commute evenings).
- `timeScale` invariance test: 24-hour routine completion ratios remain consistent at `timeScale = 15`, `60`, and `240`.
- Clock-jump reconciliation test: jumping `09:00 → 23:30`, `23:30 → 08:30`, and `14:00 → 07:00` leaves zero stranded citizens and exact occupancy conservation.
- Missed-window, closed-venue fallback, and late-arrival unit tests.
- Stateless determinism test: identical seed produces bit-identical `CitizenRecord` & `Pedestrian` states across repeated 24-hour runs.

**Performance Risks:**
- Synchronized rush-hour planning spikes (08:00 / 12:30 / 17:30). *Mitigation:* Per-citizen `scheduleOffsetH` (±40 min), staggered 1/30th-per-tick indoor scan slices, and `LOD 0` sleep bypass.

**Acceptance Criteria:**
- All 9 archetypes spawn proportionally and execute distinct, believable 24-hour routines across weekdays, weekends, and holidays.
- Zero `timeScale` distortion on stay durations.
- Clean clock-jump reconciliation with 0 occupancy drift.
- Busy 8×8 (~500 active) tick avg ≤ `0.85 ms`, p95 ≤ `1.35 ms`.

**Explicit Exclusions:**
- No new low-level pedestrian steering/queue physics yet (8D).
- No car/taxi/delivery traffic demand linkage yet (8E).
- No complex event-traffic or emergent tuning yet (8F).

---

### Phase 8D: Pedestrian Intelligence & Behavior LOD

**Scope:**
- Upgrade `PedestrianSystem` operational intelligence to execute rich `CityLifeSystem` intents cleanly: destination-aware storefront browsing, waiting outside closed/full venues, bounded storefront queues, paired companion & household group outings, congested-sidewalk awareness in A*, and weather-sensitive shelter-seeking.
- Implement dense `activeOutdoorIds` iteration and budgeted A* route queue (`MAX_ROUTES_PER_TICK`) to enforce strict **Behavior LOD 0–3** CPU scaling up to 1,000+ active citizens on 14×14 grids.

**Dependencies:**
- Phase 8C (`CityLifeSystem`, `ActivityPlanner`) + Prerequisites P3, P4.

**New Modules & Interfaces:**
- Extended `Goal` union in `src/simulation/pedestrians/Pedestrian.ts` (`waitOutside`, `queueShop`, `plaza`).
- `PedestrianCommand` & `PedestrianLifecycleSink` interfaces in `src/simulation/citylife/types.ts`.
- `RouteQueue` (bounded deterministic FIFO ring buffer for A* requests inside `PedestrianSystem` or `ActivityPlanner`).

**Existing Modules to Integrate With:**
- `src/simulation/pedestrians/PedestrianSystem.ts`: Dense `activeOutdoorIds` swap-remove list, pre-allocated `cellFill`, `baseV0` preservation, storefront queue slots, `waitOutside` state handling, companion group formation, rain shelter interrupts, lifecycle callbacks to `CityLifeSystem`.
- `src/simulation/pedestrians/PedNetwork.ts`: Optional per-edge `edgeCrowd: Float32Array` congestion cost term in `route()`.
- `tests/group-spacing.test.ts` & `tests/support/world.ts`: Ensure L3 overlap/sway/cohesion limits remain green.

**Test Requirements:**
- Storefront queue & waiting-outside tests (no sidewalk blockage, ordered entry when capacity opens, patience timeout fallback).
- Crowded sidewalk rerouting test (walkers prefer parallel uncrowded edge when primary edge is saturated).
- Companion & household group trip completion test + `baseV0` non-decay test across 20+ outings.
- All L3 overlap/sway tests (`tests/group-spacing.test.ts`) pass at 100%, 200%, 300%.
- Headless benchmark at 200 / 500 / 1,000 active citizens on 8×8 and 14×14 meeting CPU & max-spike budgets.

**Performance Risks:**
- Storefront queue contention near narrow commercial sidewalks causing curb lockups or rescues. *Mitigation:* Hard cap 4–6 queue slots placed strictly inside `standable()` frontage band; watchdog timeout routes overflow walkers to alternate open shops.

**Acceptance Criteria:**
- Zero per-tick heap allocations in `buildHash()` and outdoor movement loop.
- `pedRescues ≤ 2` over 24-hour 8×8 and 14×14 runs; L3 overlap limits met.
- Stress workload (1,000 active on 8×8 and 14×14) stays within target tick p95/p99 and heap budgets.

**Explicit Exclusions:**
- No private car / taxi / school-dropoff citizen trips yet (8E).
- No changes to `PedestrianView` shaders/geometry beyond reading existing state/pose fields.

---

### Phase 8E: Urban Economy & Traffic Demand Integration

**Scope:**
- Connect citizen mobility and commercial building stock demand to the single existing `TrafficSystem` via `TrafficDemandGate` — **without creating a second traffic simulation or altering Phase 6 vehicle mechanics/dynamics**.
- Support citizen car commutes, parent school drop-offs (`dropOffOnly`), shopping/dining car & taxi trips, park/event parking visits (fixing empty `TrafficSystem.classes.park`), and commercial building-driven truck deliveries from industrial hubs.
- Bind actual `CitizenRecord`s to car/taxi rides so real citizens walk to/from parked cars instead of anonymous staff whenever a trip is citizen-initiated, while keeping synthetic staff fallback for residual background vehicles.

**Dependencies:**
- Phase 8D (`PedestrianCommand`, `PedestrianLifecycleSink`, `BuildingRegistry.deliveryPending`).

**New Modules & Interfaces (`src/simulation/citylife/`):**
- `TrafficDemandCoordinator.ts`: Implements `TrafficDemandGate`; translates `ActivityPlanner` vehicle intents and `BuildingRegistry` commercial delivery triggers into prioritized, rate-limited `VehicleTripRequest`s; tracks in-flight citizen-vehicle bindings and handles rejections cleanly (bus/walk fallback).
- `TrafficDemandGate` & `VehicleTripRequest` interfaces exported from `src/simulation/traffic/TrafficSystem.ts` (parallel to `CrosswalkGate` and `CityLifeGate`).

**Existing Modules to Integrate With:**
- `src/simulation/traffic/TrafficSystem.ts`: Add optional `demandGate: TrafficDemandGate | null = null`. When null, behavior is bit-identical to v0.5.2. When attached, `manageTrips()` drains bounded `pollRequests()` into existing `findSlots`/`planTrip`/`tryDepart`, adds short curb `dropOffOnly` dwell handling (`8–15 s`), enables block-level slot targeting for parks/events (`targetBlockId`), and emits `onTripArrived`/`onTripRejected`.
- `src/simulation/pedestrians/PedestrianSystem.ts`: Extend `CityLifeGate` (`callDriver`, `driverOut`) to walk a specific bound `citizenId` when provided by `Vehicle`, falling back to staff pool for ambient vehicles.
- `src/core/Application.ts`: Wire `traffic.demandGate = cityLife.trafficDemand`.

**Test Requirements:**
- Standalone `TrafficSystem` (with `demandGate = null`) passes 100% of v0.5.2 golden hash tests (`tests/vehicle-dynamics.test.ts`).
- Citizen car commute round-trip test (citizen exits home → walks to curb → drives to office → parks → walks into office → occupancy updates).
- School drop-off test (parent car dwells briefly at school curb → student enters school → car departs to workplace/home).
- Commercial delivery demand test (active commercial buildings trigger industrial truck deliveries with parcel couriers).
- Parking saturation / rejection fallback test (when destination slots are full, `onTripRejected` cleanly switches citizen to bus or walking with 0 stranded agents and 0 traffic rescues).
- Full 24-hour rush-hour stability test on 8×8 and 14×14 (`trafficRescues ≤ 1`, zero vehicle overlaps, zero signal/conflict violations).

**Performance Risks:**
- Higher route-planning rate during morning/evening car commutes. *Mitigation:* `TrafficSystem`'s existing fleet cap (`PEAK_SHARE = 0.75`), 0.5 s `manageTrips` cadence, and bounded `pollRequests(maxCount)` per check cap Dijkstra calls strictly.

**Acceptance Criteria:**
- All Phase 6A–6D vehicle dynamics/mechanics/wheels/bodies tests pass unmodified.
- Rush-hour road volume, shopping curb turnover, school drop-offs, and morning commercial deliveries emerge organically from citizen routines and building demand.
- Zero traffic deadlocks (`trafficRescues ≤ 1` over 24 h); `trafficMsAvg ≤ 0.18 ms` (8×8) / `≤ 0.50 ms` (14×14).

**Explicit Exclusions:**
- No multi-line bus transfers, dynamic bus headway scheduling, rail/trams, or multi-lane road widening.
- No changes to IDM equations, signal controller timing constants, junction conflict geometry, or `VehicleDynamics`.

---

### Phase 8F: City Events & Emergent Urban Behavior

**Scope:**
- Replace push-scripted `inviteToEvents()` with genuine schedule- and attraction-driven event participation across markets, concerts, festivals, and active incidents (unlocking `EventSystem.layoutIncident`'s existing onlooker ring).
- Allow `civic-plaza` as an eligible secondary venue for daytime markets/events where space fits, and fix `EventSystem.streetName()` to use real `city.roads.segments[lane.segment].name`.
- Integrate event-generated traffic/parking/drop-off demand and weather-sensitive urban patterns (fair-weather park/plaza surges, rain indoor migration, evening dining/concert clusters).
- Run comprehensive 24-hour, 72-hour soak, and browser regression benchmarks across 8×8 and 14×14 cities.

**Dependencies:**
- Phases 8B–8E complete.

**New Modules & Interfaces:**
- Event-venue destination adapter in `DestinationIndex.ts` (live synchronization with `EventSystem.events` phases `setup`/`active`/`teardown`).
- Emergent metrics collector (`CityLifeMetrics` snapshot for tests & benchmarks: district occupancy curves, lunch restaurant share, park weather delta, event attendance & nearby parking load).

**Existing Modules to Integrate With:**
- `src/simulation/events/CityEvents.ts`: Fix `streetName()` to read actual road names; expose onlooker capacity for active incidents; optionally allow `civic-plaza` market venue fallback when parks are small.
- `src/simulation/citylife/ActivityPlanner.ts` & `TrafficDemandCoordinator.ts`: Event attraction scoring, cross-city bus/car/taxi event attendance, post-event staggered dispersal, and weather-driven indoor/outdoor rebalancing.
- `bench/pedestrians.bench.test.ts` & `scripts/bench-soak.mjs`: Add Phase 8 workloads (200 / 500 / 1,000 active citizens + 24-hour cycle check).

**Test Requirements:**
- **Emergent behavior verification suite (`tests/citylife-emergent.test.ts`):**
  - Midday lunch hours produce statistically higher occupancy in `restaurant_cafe` buildings than retail/offices.
  - Office/highrise occupancy peaks during weekday 09:00–16:30 and drops >75% at night and on weekends/holidays.
  - Fair weather produces ≥2× higher park/plaza occupancy than rain (`rain ≥ 0.6`).
  - Markets, concerts, and festivals draw cross-neighborhood visitors (walk + bus + car) and raise nearby curb parking occupancy while active, then disperse cleanly on teardown/rain-off.
  - Active emergency incidents attract brief nearby onlookers outside the tape cordon without interfering with responders.
- **24-hour & 72-hour long-duration stability test:** Zero NaNs, zero occupancy conservation drift, zero stuck citizens, flat heap profile, deterministic hash match on repeat run.

**Performance Risks:**
- Post-concert dispersal burst (100+ citizens leaving simultaneously at 22:30). *Mitigation:* Stagger dispersal delays (`0–30 s` per citizen/group) and rely on Phase 8D's budgeted A* queue + `TrafficDemandCoordinator` rate cap.

**Acceptance Criteria:**
- All emergent urban behaviors verified deterministically by automated tests.
- All performance budgets in Section 3 met across headless Node, browser, and soak benchmarks.
- Single-file offline build (`npm run build && npm run verify`) passes with 0 network requests, 0 console errors, and all Phase 6–7D visual/unit checks green.

**Explicit Exclusions:**
- No financial/currency/price simulation, no building construction/demolition, no interior 3D rendering, no audio/dialogue UI.

---

## 3. Performance & Scale Budgets

All Phase 8 subphases are gated against both **headless 30 Hz Node benchmarks** (`npm run bench`) and **browser soak benchmarks** (`npm run bench:soak`).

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
5. **Microeconomic pricing, wages, household budgets, or real-estate/land-value evolution.**
6. **Multi-day seasonal weather / climate cycles and school term calendars.**
7. **Individual citizen psychology, emotions, dialogue bubbles, or relationship dynamics beyond static household/companion pairs.**
8. **Off-map regional highway portals / external intercity traffic spawning.**
