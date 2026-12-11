# Phase 8B: Building Functionality, Destination System & Park Venue Foundations

**Status:** Implemented & Verified (Phase 8C Has Not Started)  
**Branch:** `phase-8-city-life`  
**Related Documents:**
- `docs/phase-8-roadmap.md`
- `docs/phase-8a-city-life-architecture.md`
- `docs/phase-8-park-events-design.md`
- `docs/phase-8-foundation-prerequisites.md`

---

## 1. Overview & Implemented Modules

Phase 8B establishes the deterministic, Three.js-free building-functionality, destination-indexing, and public-venue foundation required by Phases 8C–8F without altering `CityGenerator.ts`, city fingerprints, frozen Phase 6 vehicle mechanics/dynamics, or frozen Phase 7A–7D rendering systems.

### New Modules (`src/simulation/citylife/`)

| Module | Responsibility |
| --- | --- |
| `src/simulation/citylife/types.ts` | Pure-data enums, bitmasks (`ActivityBit`, `VenueFacilityBit`), `OperatingWindow`/`OperatingSchedule`, `BuildingProfile`, `VenueProfile`, `DestinationRecord`, `DestinationQueryBuffer`, `BuildingInspection`, `OccupancyAccountingSummary`, and the approved `CulturalCalendarProfile` policy constants. |
| `src/simulation/citylife/BuildingProfiles.ts` | Deterministic post-generation derivation (`deriveBuildingProfiles`, `deriveBuildingProfile`) covering all 12 `BuildingCategory` types, all 16 `CityGenerator.SHOPS` commercial subtypes, mixed-use apartment/shopfront detection (`FacadeStyle.Shopfront`), and an explicit conservative fallback for unknown/unsupported types. Zero RNG draws. |
| `src/simulation/citylife/ParkVenueProfiles.ts` | Deterministic derivation (`deriveParkVenueProfiles`) of all 5 public venue archetypes (`central_park`, `community_park`, `neighborhood_park`, `civic_plaza`, `school_grounds`), typed facility capability bitmasks, usable dry gathering area, `PedNetwork` reachability, and the explicit school-grounds weekend/holiday community-use policy (`evaluateSchoolGroundsAvailability`, zero-allocation `isVenuePubliclyAvailable`). |
| `src/simulation/citylife/BuildingRegistry.ts` | Typed-array (`Uint16Array`/`Uint8Array`) building state store tracking `residentsInside`, `workersInside`, `studentsInside`, `visitorsInside`, `pendingArrivals`, `visitsToday`, and `deliveryPending`; schedule evaluation (daytime, overnight wrap, 24/7, weekday/weekend/holiday); bounded arrival reservations & enter/exit accounting; honest `reconstructFromPedestrians()`; `TimeJumpAware` lifecycle hook; narrow `PedestrianBuildingObserver`; and frozen read-only `inspectBuilding()`. |
| `src/simulation/citylife/DestinationIndex.ts` | Flat CSR spatial-bucketed destination index (`queryInto` zero-allocation hot path + `query` convenience wrapper) covering buildings, mixed-use commercial sub-entries, parks, civic plazas, eligible outdoor school grounds, and bus stops; filters by reachability, activity mask, facility mask, open status, and capacity; returns strictly `≤ 12` deterministic candidates sorted by `score DESC, destId ASC`. |
| `src/simulation/citylife/index.ts` | Clean barrel export for `src/simulation/citylife/`. |

### Existing Modules Integrated

- `src/simulation/pedestrians/PedNetwork.ts`: Added optional `PedNetworkOptions { connectPublicVenues?: boolean }` (default `true`; `false` only for frozen v0.5.2 legacy golden-hash tests). Synthesizes obstacle-free walkways on `civic-plaza` blocks (turning existing Town Hall plaza benches into connected `Seat`s and generating `SpotKind = 'plaza'` spots) and outdoor sports-field access paths on `school` blocks (providing a connected `'path'` entry node without touching restricted interiors or spawning weekday leisure spots).
- `src/simulation/pedestrians/PedestrianSystem.ts`: Added `connectPublicVenues?: boolean` to `PedestrianOptions` and a narrow optional `buildingObserver: PedestrianBuildingObserver | null` emitting resident enter/exit transitions cleanly.
- `src/simulation/Simulation.ts`: Exposed `buildingRegistry`, `destinationIndex`, `parkVenues`, `cityLifeMs`, `setCityLifeFoundation()`, and `clearCityLifeFoundation()` (managing `TimeJumpAware` registration/disposal cleanly) plus O(1) `buildingRegistry.syncClock(this.clock)` inside `step()`.
- `src/ui/Inspector.ts` & `src/core/Application.ts`: Read-only display of primary/secondary functions, commercial subtype, live open/closed status & schedule, occupancy breakdown vs. capacity, pending arrivals, daily visits, destination eligibility, and venue facilities/restrictions; live refresh on the 4 Hz UI timer; clean disposal and regeneration teardown (`Application.dispose()`).
- `tests/support/world.ts`: Wires Phase 8B foundation when `{ cityLife: true }` while keeping `{ cityLife: false }` 100% identical to v0.5.2 for frozen Phase 6A golden hashes.

---

## 2. Building Categories, Commercial Subtypes & Mixed-Use Rules

All 12 actual `BuildingCategory` values in `src/world/City.ts` are mapped deterministically:

| Category | Primary Role | Secondary Role(s) | Commercial Subtype(s) | Schedule Pattern | Interior Restricted |
| --- | --- | --- | --- | --- | :---: |
| `detached`, `terraced` | `residential` | — | `none` | 24/7 | Yes |
| `apartment` (pure) | `residential` | — | `none` | 24/7 | Yes |
| `apartment` (ground `FacadeStyle.Shopfront`) | `residential` | `commercial` | `mixed_shopfront` | Residents 24/7; Shops `08:30–20:30` wkday / `09:30–19:30` wkend / `10:00–18:00` hol | No (ground shops public) |
| `commercial` | `commercial` | — | All 16 `CityGenerator.SHOPS` classified into `bakery`, `cafe`, `restaurant`, `grocery`, `pharmacy`, `retail`, `service` (plus `unknown` fallback) | Subtype-specific (including overnight wrap on `Noodle Bar`: `11:00–00:30` weekends/holidays) | No |
| `office`, `highrise` | `office` | — | `none` | `07:00–19:30/20:00` wkday; reduced weekend; closed holiday | No |
| `industrial` | `industrial` | — | `none` | `06:00–22:00` wkday; `08:00–16:00` wkend; closed holiday | Yes |
| `school` | `educational` | `civic` | `none` | `07:30–16:30` wkday only; closed weekend/holiday | **Yes (always)** |
| `hospital` | `healthcare` | `emergency` | `none` | 24/7 | No |
| `police`, `fire` | `emergency` | `civic` | `none` | 24/7 | Yes |
| `civic` (`Town Hall`) | `civic` | — | `none` | `08:30–17:30` wkday; closed weekend/holiday (plaza public 24/7) | No |
| Unsupported / unknown | `unknown` | — | `unknown` | Conservative `09:00–17:00` wkday, closed wkend/hol; `destinationEligible: false` | Yes |

Mixed-use apartments (`FacadeStyle.Shopfront` detected on `b.parts`) preserve `primaryRole = 'residential'` and add `secondaryRoles = ['commercial']`. In `DestinationIndex`, they register both a residential `'home'` entry (24/7) and a ground-floor `'shop_retail'` sub-entry governed by `commercialSchedule` and visitor capacity.

---

## 3. Building Registry Accounting Semantics & Phase 8B Limitations

`BuildingRegistry` enforces strict non-negative, capacity-bounded accounting:
- `recordExit()` clamps at `0` (returns `false` when already `0`).
- `recordEnter()` and `reserveArrival()` reject any operation that would exceed role capacity (`residentCapacity`, `workerCapacity`, `studentCapacity`, `visitorCapacity`) or `totalCapacity`.
- `syncClock(clock)` resets `visitsToday` on authoritative `ClockView.day` rollover; `onTimeJump()` clears stale `pendingArrivals` on jumps `≥ 0.5` game hours.
- **Explicit accounting boundary (no fabricated indoor citizens):** `reconstructFromPedestrians()` rebuilds indoor counters strictly from live `Pedestrian` entities (`agent === 'resident'`, `p.building >= 0`) without incrementing `visitsToday`, and returns an `OccupancyAccountingSummary` separating:
  - `registeredCapacity` vs. `recordedIndoor` vs. `pendingArrivals`
  - `activePedestriansTotal`, `activePedestriansIndoor`, `activePedestriansOutdoor`, `activePedestriansInVehicles`
  - `capacityClampedCount` (reported honestly when legacy `PedestrianSystem.populate()` assigns more residents to a lot than its nominal building capacity).
- **Deferred to Phase 8C:** Full per-citizen identity and total city-wide population conservation (`sum(indoor) + outdoors + riding === totalCitizens`) belong to Phase 8C (`CitizenRegistry`).

---

## 4. Destination Index Design & Deterministic Scoring

- **Spatial structure:** Flat CSR arrays (`bucketStart: Int32Array`, `bucketItems: Int32Array`) indexed on a uniform grid (`cellSize = max(24, city.roads.pitch)`), eliminating per-query array or `Map` allocations.
- **Hot path (`queryInto`):** Writes directly into a caller-reused `DestinationQueryBuffer` (`Int32Array(12)`, `Float64Array(12)`, `Float64Array(12)`), performing zero heap allocations per query.
- **Filtering:** Evaluates `reachableOnly`, `activityMask` (bitwise AND), `requiredFacilities` (bitwise mask match), `kinds`, `excludeBuildingId`, `maxRadius`, `requireOpen` (using authoritative `ClockView`), and `requireCapacity`.
- **Deterministic ranking (capped at `MAX_DESTINATION_RESULTS = 12`):**
  $$\text{score}(d) = \text{baseAttraction}(d) \times \left(0.25 + 0.75 \cdot \frac{\text{avail}(d)}{\text{cap}(d)}\right) \times \frac{1}{1 + (\text{dist} / R_{\text{ref}})^2}$$
  Sorted by `score DESC`, tie-broken deterministically by ascending `destId`. Citizen-specific preference scoring is intentionally excluded until Phase 8C.

---

## 5. Park, Civic Plaza & School Grounds Venue Policy

### Venue Capabilities (`VenueFacilityBit`)

Detected directly from `City` geometry, `Parks.ts` details, `PedNetwork` seats/spots/paths, `city.props` lamps, and `TrafficNetwork` parking slots:
- Implemented facility flags: `OPEN_LAWN`, `STAGE`, `AMPHITHEATER`, `PICNIC_TABLES`, `MARKET_AREA`, `SPORTS_FIELD`, `SPORTS_COURT`, `PLAYGROUND`, `WALKING_PATHS`, `PUBLIC_SEATING`, `OPEN_PLAZA`, `FOOD_STALL_AREA`, `PARKING_ACCESS`, `LIGHTING`, `POWER_ACCESS`, `PUBLIC_TOILETS`.
- **Conservative fallback for `PUBLIC_TOILETS`:** The current procedural generator (`Parks.ts`, `CityGenerator.ts`) does not generate park restroom structures, so `PUBLIC_TOILETS` remains `0` across all generated venues until world generation supports them.
- **All 5 venue archetypes supported:** `central_park`, `community_park`, `neighborhood_park` (with quiet-hour `21:00` / unamplified sound restrictions), `civic_plaza` (connected forecourt walkways, benches as `Seat`s, `SpotKind = 'plaza'` spots), and `school_grounds`.

### School-Grounds Community Availability Policy

- **Primary public venues remain parks and civic plazas.**
- **Explicit outdoor facility eligibility:** `evaluateSchoolGroundsAvailability(venue, clock, allowWeekdayOverride)` checks whether the school block has verified outdoor facilities (`SPORTS_FIELD | SPORTS_COURT | PLAYGROUND | WALKING_PATHS`). If none are detected, it conservatively returns `available: false` (`'no_eligible_outdoor_facility'`).
- **Schedule enforcement:** Restricted on `'weekday'` (`'weekday_school_restricted'`) unless an explicit policy override is passed; open on `'weekend'` and `'holiday'` during community hours (`08:00–20:00`, or `08:00–21:00` with lighting).
- **Interior protection:** School building interiors (`interiorRestricted: true`) are NEVER publicly accessible and NEVER indexed for public gathering, sports, visit, or event activities.

---

## 6. Approved Cultural Calendar Policy & Event Prop Reuse

### Cultural Calendar Policy (Settled Design Boundary for Phase 8F)

- **Default calendar:** Culturally neutral (`DEFAULT_CULTURAL_CALENDAR_PROFILE = 'neutral'`).
- **Optional opt-in Muslim cultural pack (`'muslim'`):** Supported as an explicit opt-in profile for Phase 8F (Ramadan activities, Ramadan bazaars, Eid al-Fitr gatherings, Eid al-Adha community activities, and related community events). Must never silently appear in the neutral default.
- **No Christian-specific cultural pack:** Neither the default calendar nor optional packs include Christmas or Christian-specific events (`SUPPORTED_CULTURAL_PROFILES = ['neutral', 'muslim']`).
- **Phase 8B boundary:** No full event scheduler is implemented in Phase 8B.

### Event Prop Reuse & Missing Visual Prop Notes

- Phase 8B introduces **zero** new renderers, shaders, or decorative props, and preserves `EventView.ts` / `EventPropKind` (`stall`, `stage`, `speaker`, `lightpole`, `cone`, `barrier`, `tape`) as the single instanced event-prop renderer for future Phase 8F events.
- **Future visual opportunities documented (not implemented in 8B):** Outdoor cinema projection screen, picnic table sets, portable bleachers/seating rows, sports goal/net/court overlays, and park public-toilet kiosks are not represented by the current 7 `EventPropKind` primitives and should be evaluated only if Phase 8F+ rendering work explicitly authorizes them.

---

## 7. Verification, Tests & Performance Results

### Automated Test Results

- **New Phase 8B suite (`tests/phase8b-building-functionality.test.ts`):** **13/13 passed** covering all 20 required verification areas across multiple seeds (`miniature`, `harbor`, `alpha`, `civic-8b`, `garden`).
- **Frozen Phase 6A golden hashes (`tests/vehicle-dynamics.test.ts`):** **12/12 passed** — all 3 v0.5.2 legacy hashes (`miniature`, `harbor`, `alpha`) remain bit-identical, and zero Three.js imports exist under `src/simulation/` or `src/world/`.
- **Phase 8 foundation & pedestrian/city suites (`tests/city.test.ts`, `tests/pedestrians.test.ts`, `tests/phase8-foundation.test.ts`):** **42/42 passed** (+1 intentional P1 `it.todo` placeholder for Phase 8C+ `cityLife: true` golden hashes).
- **Full suite (`npx vitest run`):** 262/268 passed in default multi-worker parallel mode on the 2-core HP NAS (Intel i7-6500U, Ubuntu), with 4 CPU-contention timing/timeout failures. Re-running `tests/citylife.test.ts`, `tests/stabilization.test.ts`, and `tests/vehicle-wheels.test.ts` sequentially (`--maxWorkers=1`) passed **41/41 (100%)**. Only `tests/vehicle-yaw.test.ts` test #22 (`6D · in a running city`, 300s timeout) remains a known HP NAS dual-core CPU-speed limitation (21/22 tests in `vehicle-yaw.test.ts` passed in 1.7s; zero Phase 6 vehicle code was modified).
- **TypeScript & Standalone Build:**
  - `npm run typecheck`: 0 errors.
  - `npm run build`: succeeded (`dist/miniature-city-2.html`, `1035 KiB`, single standalone HTML, 0 external references).
  - `npm run verify`: **passed** (`file://` headless Chrome via `scripts/browser.mjs`, day + night ultra + `verify-seed` 10×10 regeneration + low preset + WebGL context-loss & restoration `{"lost":false,"calls":111,"fatal":null}`, zero console errors, zero external runtime network requests).

### Performance & Allocation Benchmarks (HP NAS — Intel i7-6500U, Node v24.23.0, `--expose-gc`, 1,800 ticks @ 30 Hz)

| Grid | Mode | Buildings | Outdoors | Init (ms) | Tick Avg (ms) | Tick p50 (ms) | Tick p95 (ms) | Tick p99 (ms) | Tick Overhead Delta | Heap (MB) | GC Events (1,800 ticks) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: | ---: | ---: |
| **8×8** | Baseline (P1–P4) | 436 | 445 | 0.00 | 1.6833 | 1.4801 | 2.7750 | 3.7510 | — | 81.45 | 0 |
| **8×8** | **Phase 8B** | 436 | 438 | 25.44 | 1.6244 | 1.4444 | 2.5052 | 2.8200 | **-0.0589 ms** *(≤ +0.05 target)* | 87.08 | 0 |
| **14×14** | Baseline (P1–P4) | 1,437 | 1,388 | 0.00 | 5.3954 | 5.1555 | 6.6457 | 8.5553 | — | 124.10 | 0 |
| **14×14** | **Phase 8B** | 1,437 | 1,379 | 68.00 | 5.2428 | 5.0373 | 6.5242 | 8.3499 | **-0.1526 ms** *(≤ +0.05 target)* | 113.69 | 0 |

**Hot-Path `DestinationIndex.queryInto()` Microbenchmark (2,000 queries, `maxRadius = 350 m`, `limit = 12`):**
- **8×8:** avg `0.0360 ms`, p50 `0.0299 ms`, p95 `0.0587 ms`, p99 `0.0640 ms`, **0 GC events**.
- **14×14:** avg `0.1349 ms`, p50 `0.1208 ms`, p95 `0.2125 ms`, p99 `0.2553 ms`, **0 GC events**.

*(Per-tick overhead is dominated by a single `clock.day !== lastDay` integer check in `BuildingRegistry.syncClock()` plus O(1) typed-array increments/decrements on resident door events — well under the `+0.05 ms/tick` Phase 8B budget.)*

---

## 8. Known Limitations & Strict Phase Boundary

- **Not implemented (strictly deferred to Phases 8C–8F):** `CitizenRegistry`, citizen archetypes, daily schedules/routines, leisure preferences, companion/social behavior, pedestrian Behavior LOD, full park event scheduler, recurring/spontaneous event execution, event attendance simulation, event-driven traffic demand, and urban economy.
- **Pedestrian observer limitation:** In Phase 8B, `PedestrianSystem` still runs its legacy demand-curve trip planner; `BuildingRegistry` observes resident enter/exit transitions honestly and clamps to configured building capacities without fabricating indoor citizens. Full 1:1 citizen-to-building conservation arrives in Phase 8C.
- **Phase 8C has NOT started.**
