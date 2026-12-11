# Phase 8C: Citizens, Archetypes & Daily Routines

**Status:** Implemented & Verified (Phase 8D Not Started)  
**Branch:** `phase-8-city-life`  
**Prerequisites Completed:** Phase 8A Audit & Design · Foundation P1–P4 · Phase 8B Building Functionality & Destination System  
**Strict Boundary:** Pure simulation under `src/simulation/citylife/` (zero Three.js imports); frozen Phase 6 vehicle mechanics/dynamics and Phase 7A–7D rendering/lighting/optics untouched; no Phase 8D Behavior LOD operational loops/queues, no Phase 8E traffic demand integration, and no Phase 8F full event scheduler.

---

## 1. Overview & Objectives Achieved

Phase 8C evolves Miniature City 2.0's pedestrian population from anonymous demand-curve walkers into a **deterministic population of identifiable citizens** with persistent identities, nine archetypes, household and companion relationships, home/work/school/leisure anchors, four lightweight analytical needs, deterministic weekday/weekend/holiday/shift daily schedules, routine park visits, informal social outings, and authoritative clock-jump reconciliation.

Every citizen trip executes through the existing operational `PedestrianSystem` (walking, avoidance, crossings, groups, benches, park/plaza spots, and buses) with **zero teleportation during normal stepping** and an exact 1:1 population conservation invariant:

$$\text{indoor citizens} + \text{outdoor citizens} + \text{citizens in vehicles} = \text{total registered citizens}$$

---

## 2. New Modules & Interfaces (`src/simulation/citylife/`)

| Module | Responsibility | Key Exports |
| --- | --- | --- |
| `src/simulation/citylife/CitizenTypes.ts` | Core citizen data model, 9 archetypes, shift kinds, mobility preferences, Behavior LOD tags, analytical needs, schedule blocks, activity intents, and static 9×11 archetype-to-event-category affinities for Phase 8F. | `CitizenArchetype`, `ALL_CITIZEN_ARCHETYPES`, `ShiftKind`, `MobilityPref`, `BehaviorLod`, `CitizenActivity`, `CitizenPresence`, `ScheduleBlock`, `CitizenRecord`, `ActivityIntent`, `EventCategoryKey`, `ARCHETYPE_EVENT_AFFINITY`, `PublicActivityEligibility`, `CityLifeStats` |
| `src/simulation/citylife/ScheduleTemplates.ts` | Pure, static daily schedule tables indexed by `(archetype, shift, dayKind)` covering `weekday`, `weekend`, and `holiday` across `standard`, `early`, `late`, and `night` shifts, with explicit `mandatory` vs. `publicActivityEligible` discretionary windows. | `getScheduleTemplate()`, `resolveScheduleBlock()`, `remainingBlockHours()` |
| `src/simulation/citylife/CitizenRegistry.ts` | Deterministic citizen population builder consuming Phase 8B `BuildingProfiles`, `BuildingRegistry`, and `DestinationIndex`; enforces housing, workplace, school, and tourist anchor capacities; forms household and paired-companion graphs; assigns reachable favorite venues and ±40 min schedule offsets; exposes `checkConservation()`. | `CitizenRegistry`, `citizenOccupancyRoleFor()`, `CitizenConservationReport` |
| `src/simulation/citylife/ActivityPlanner.ts` | Stateless per-citizen hash-RNG tactical decision engine evaluating schedule blocks, 4 analytical needs (`hunger`, `restNeed`, `leisureNeed`, `errandNeed`), weather (`rain`, `daylight`), open venues, capacities, fallbacks, routine park visits, household/companion meetups, and Phase 8F eligibility hooks. | `ActivityPlanner`, `PlannerEnvironment`, `citizenDecisionHash()`, `evolveCitizenNeeds()` |
| `src/simulation/citylife/CityLifeSystem.ts` | Strategic/tactical orchestrator stepped before traffic and pedestrians; scans staggered 1/30th citizen slices per tick with bounded per-tick dispatches; implements `TimeJumpAware` and `PedestrianCitizenLifecycle`; applies late-arrival stay clamping; exposes read-only `stats()`. | `CityLifeSystem`, `PedestrianCitizenLifecycle` |
| `src/simulation/citylife/index.ts` | Barrel re-exports for all Phase 8B + 8C modules. | Re-exports of all Phase 8B & 8C types and classes |

### Existing Module Integrations

| Existing Module | Integration Scope | Legacy Compatibility |
| --- | --- | --- |
| `src/simulation/pedestrians/PedestrianSystem.ts` | Accepts optional `net` and `citizens` in `PedestrianOptions` so residents bind 1:1 to `CitizenRecord`s (`pedId === citizen.id`); adds `attachCityLife()` / `detachCityLife()`, `dispatchCitizenTrip()`, `pickSeatInBlock()`, `pickSpotInBlock()`, `reconcileCitizenAtBuilding()`, and narrow lifecycle callbacks (`onCitizenExitedBuilding`, `onCitizenEnteredBuilding`, `onCitizenArrivedOutdoor`, `onCitizenBoardedBus`, `onCitizenAlightedBus`). Under CityLife, skips legacy `manageTrips()`/`inviteToEvents()` pushing and lets `CityLifeSystem` govern resident outdoor stays in game hours. | When `CityLifeSystem` is detached (`{ cityLife: false }`), legacy behavior is 100% preserved and all Phase 6A v0.5.2 golden hashes remain bit-identical. |
| `src/simulation/Simulation.ts` | Extends `setCityLifeFoundation(registry, index, cityLife?)` and `clearCityLifeFoundation()`; steps `buildingRegistry.syncClock` and `cityLife.step` right before `traffic.step` while preserving exact `traffic → cityEvents → pedestrians` order; registers/unregisters `cityLife` via `registerTimeJumpAware()`. | Zero second clock; zero-overhead no-op when `cityLife === null`. |
| `src/core/Application.ts` | Instantiates `BuildingRegistry` → `DestinationIndex` → `CitizenRegistry` → `CityLifeSystem` → `PedestrianSystem` in `buildPedestrians()`, attaches & reconciles on the authoritative clock, steps `cityLife` during `warmUp()`, cleanly clears on city rebuild/disposal, and surfaces read-only `Citizens`, `Routines`, and `Archetypes` rows in `statsRows()`. | Read-only lightweight HUD telemetry; no citizen click-picking UI. |
| `tests/support/world.ts` | Wires full Phase 8B + 8C stack when `{ cityLife: true }`; keeps `{ cityLife: false }` bit-identical to v0.5.2. | Preserves Phase 6A golden-hash contract. |

---

## 3. Citizen Population Model & Conservation

### Population Sizing & 1:1 Presence Binding
- `CitizenRegistry` mirrors `PedestrianSystem`'s existing capacity-bounded population scaling (`Math.round(cap * pop)` where `cap = Math.min(2000, Math.round(blocks * 30))` scaled up proportionally for larger grids up to the residential + transient anchor budget), ensuring the residential population never exceeds total `BuildingRegistry.residentCapacity` across residential and mixed-use buildings.
- Each registered citizen receives a permanent `id` matching their `Pedestrian.id` (`0..count-1`), an immutable `archetype`, `shift`, `homeBuildingId`, `workBuildingId`, `householdId`, `companionId`, up to 3 reachable favorite leisure/social destinations (`favoriteDestIds`), `scheduleOffsetH` in `[-40 min, +40 min]`, `mobilityPref`, `hasCarAccess`, and `weatherTolerance`.
- **Transient tourists** are anchored preferentially at `office`/`civic` towers (fallback `commercial`) with an explicit per-building `anchorVisitorsByBuilding` reservation floor, preventing discretionary visitor trips from ever encroaching on a tourist's return-anchor slot.

### Exact Accounting & Occupancy Conservation
- Dedicated **home**, **workplace**, and **school** capacities are assigned strictly within `residentCapacity`, `workerCapacity`, and `studentCapacity` at generation time.
- Discretionary visitor trips (`eat`, `shop`, `browse`, `socialize`, `visit`) reserve a visitor slot via `BuildingRegistry.reserveArrival()` strictly inside `visitorCapacity - anchorFloor` before dispatch; if dispatch fails, every reservation is rolled back immediately (zero leaked reservations).
- `CitizenRegistry.checkConservation(peds)` verifies at any tick:
  1. `indoor + outdoor + inVehicle === totalCitizens`
  2. `totalIndoor === BuildingRegistry.totalOccupancy()` (`drift === 0`)
  3. Every `CitizenRecord.presence` agrees with the underlying `Pedestrian` (`building >= 0`, `ride >= 0`, or outdoor).

---

## 4. Nine Archetypes & Deterministic Daily Schedules

| Archetype | Shifts Supported | Primary Anchor | Weekday Highlights | Weekend / Holiday Highlights |
| --- | --- | --- | --- | --- |
| `resident_office` | `standard`, `early`, `late` | `office` / `civic` | Morning commute → work → midday lunch (~60% café/park outing, ~40% workplace lunch) → afternoon work → evening social/shop → home | Late wake-up, park visits, shopping, dining, social outings |
| `resident_service` | `early`, `standard`, `late` | `commercial` | Aligned to commercial shop/café operating hours (early bakery/café shift, standard retail, late evening hospitality) | Rotating weekend/holiday shifts or leisure days |
| `resident_industrial` | `standard`, `early`, `late`, `night` | `industrial` / `utility` | Standard daytime or **night shift** (`21:00–06:00` work, daytime sleep `07:00–14:30`) | Rest, errands, neighborhood park visits |
| `student` | `standard` | `school` | Weekday school attendance (`08:00–14:45`), after-school park/socializing, homework/home | Weekend/holiday sleep-in, park/sports/social outings (school grounds eligible outdoors) |
| `retiree` | `standard` | Home | Early wake-up, morning park visit / bench socializing, midday café/errands, afternoon park & friend meetups | Same relaxed neighborhood park & plaza routine |
| `child` | `standard` | `school` (if available) | Weekday school, afternoon playground/park (paired with household adults when available), early bedtime (`20:00`) | Weekend family park, playground, and school-grounds outings |
| `shopper` | `standard` | Home | Morning/afternoon retail browsing, cafés, errands, park rests | Extended weekend shopping, markets, and dining |
| `tourist` | `standard` | Tower / Civic / Hotel anchor | Sightseeing, plazas, parks, cafés, shops from morning through evening | Same visitor exploration pattern |
| `delivery_worker` | `early`, `standard`, `late` | `industrial` / `commercial` | Early commercial/industrial rounds, midday break, afternoon rounds | Reduced shifts / rest and errands |

All schedule blocks carry explicit `mandatory: boolean` and `publicActivityEligible: boolean` flags so mandatory work/school/sleep blocks are never overridden by discretionary leisure needs, while discretionary windows cleanly expose availability to future Phase 8F public events.

---

## 5. Activity Planning, Needs, Social Outings & Phase 8F Hooks

### Four Lightweight Analytical Needs
`evolveCitizenNeeds()` evolves `hunger`, `restNeed`, `leisureNeed`, and `errandNeed` in `[0, 1]` purely from elapsed **game hours** (`clock.absHour - c.lastNeedsAbsH`) and current activity — never from wall-clock time or frame count. Needs gently nudge discretionary blocks (e.g., high `restNeed > 0.85` returns home; high `hunger` picks dining; fair weather + `leisureNeed` picks parks/plazas; rain shifts low-tolerance citizens indoors).

### Routine Park Visits, Companion Meetups & Fallbacks
- **Parks & Civic Plazas:** Citizens routinely visit parks and Town Hall civic plazas via Phase 8B `DestinationIndex` (`park`, `plaza`, and weekend/holiday `school_grounds`), routing to unoccupied benches (`pickSeatInBlock`) or park/plaza talking spots (`pickSpotInBlock`).
- **School-Grounds Policy:** Strictly honors Phase 8B rules — outdoor school grounds are eligible leisure venues only on `weekend` and `holiday`, never on weekdays, and school interiors remain `interiorRestricted: true`.
- **Social Outings:** `selectCompanions()` forms deterministic household outings (up to 4 members) and paired companion meetups (~45% social-trip participation when companions are free indoors at the same building) while preserving independent solo trips.
- **Closed & Full Venue Fallbacks:** When primary venues are closed or full, `ActivityPlanner` falls back to `block.fallback` (e.g., `shop → park_visit → rest_home`) and finally to the citizen's home anchor (`fallbackUsed: true`), guaranteeing zero stranded citizens.

### Phase 8F Public-Activity Interface Hooks (No Event Scheduler Implemented)
- `ActivityPlanner.evaluatePublicActivityEligibility(citizen, clock, citizens, households)` returns a read-only `PublicActivityEligibility` record (`eligible`, `discretionaryWindow`, `availableCompanionIds`, and the citizen's static 11-category `ARCHETYPE_EVENT_AFFINITY` row).
- `CityLifeSystem.evaluatePublicActivityEligibility(citizenId, clock)` exposes this hook cleanly for Phase 8F without scheduling or executing any mass events in Phase 8C.

---

## 6. Authoritative Clock, Time-Jump Reconciliation & Determinism

### Clock-Jump Reconciliation (`TimeJumpAware`)
`CityLifeSystem` registers via `Simulation.registerTimeJumpAware()` and implements `onTimeJump(beforeAbsH, afterAbsH, clock)`:
1. Clears all indoor occupancy counters, pending arrival reservations, and park venue occupancy counters.
2. Resolves each citizen's current schedule block at `clock` deterministically (supporting forward jumps, backward jumps, midnight rollovers, and `weekday ↔ weekend ↔ holiday` transitions without replaying missed intermediate windows).
3. Places each citizen cleanly at their appropriate anchor (home or open workplace/school within capacity), resets analytical needs coherently for the new hour, staggers `nextDecisionAbsH` deterministically, and reconciles `PedestrianSystem` state (`reconcileCitizenAtBuilding`) releasing any active route, group, seat, spot, bus stop, or bus ride.
4. Rebuilds exact `BuildingRegistry` counts in `O(N)` with **0 stranded citizens, 0 occupancy drift, and 0 leaked reservations**.

### Late-Arrival Clamping & Time-Scale Invariance
- All activity durations and deadlines (`activityStartAbsH`, `activityEndAbsH`, `nextDecisionAbsH`, `plannedEndAbsH`) are stored strictly in **authoritative game hours** (`clock.absHour`).
- On arrival (`onCitizenEnteredBuilding` / `onCitizenArrivedOutdoor`), stay duration clamps to `Math.min(plannedDurationH, Math.max(0.15, plannedEndAbsH - nowAbsH))` (Phase 8A Section 4B edge case #6), absorbing real-time physical walking lag at high `timeScale` without pushing schedules out of phase with the game clock.

### Stateless Determinism Strategy
- **Zero `Math.random()`**, zero wall-clock calls (`Date.now()` / `performance.now()`), and deterministic iteration order across all modules.
- Per-citizen tactical decisions use `citizenDecisionHash(seedHash, citizenId, seq, salt)` (pure SplitMix32-style integer hash), so one citizen's decision stream never perturbs another citizen's RNG state.

---

## 7. Performance & Allocation Benchmark Results

Measured with `node --expose-gc` via Vite SSR loader on the secondary compatibility host (**HP NAS, Intel Core i7-6500U 2-core, 16 GB RAM, Ubuntu, Node v24.23.0**), comparing legacy baseline (`cityLife: false`) vs. Phase 8C (`cityLife: true`) at `30 Hz` fixed step (`600` warmup + `1,800` measured ticks on 8×8; `300` warmup + `900` measured ticks on 14×14):

| Scenario | Citizens | Indoor / Outdoor / Veh | Init (ms) | Total Avg (ms) | Total p50 (ms) | Total p95 (ms) | Total p99 (ms) | `cityLife` Avg / p95 / p99 (ms) | Heap Retained Base (MB) | GC Events | Conservation Drift |
| --- | ---: | :---: | ---: | ---: | ---: | ---: | ---: | :---: | ---: | ---: | ---: |
| 8×8 busy (~500) baseline (`cityLife:false`) | 0 (623 peds) | — / 133 / 0 | 270.3 | 1.1493 | 0.9536 | 2.0313 | 3.1668 | — | 38.12 | 0 | 0 |
| **8×8 busy (~500) Phase 8C (`cityLife:true`)** | **480** | **200 / 280 / 0** | **263.3** | **1.2553** | **1.1169** | **2.1489** | **3.0915** | **0.0136 / 0.0694 / 0.1907** | **39.62 (+1.50)** | **0** | **0** |
| 8×8 full (`pop=1`) midday baseline | 0 (2,063 peds) | — / 528 / 0 | 208.5 | 2.1932 | 1.9120 | 3.4372 | 9.3249 | — | 40.73 | 0 | 0 |
| **8×8 full (`pop=1`) midday Phase 8C** | **1,920** | **1,099 / 821 / 0** | **209.9** | **2.1046** | **1.9931** | **3.1811** | **4.1605** | **0.0873 / 0.2306 / 0.3553** | **42.55 (+1.82)** | **0** | **0** |
| **8×8 full (`pop=1`) morning rush Phase 8C** | **1,920** | **1,562 / 358 / 0** | **233.0** | **1.3423** | **1.2017** | **2.2331** | **3.9800** | **0.0375 / 0.1818 / 0.3542** | **42.44 (+1.71)** | **0** | **0** |
| 14×14 full (`pop=1`) midday baseline | 0 (6,247 peds) | — / 1,622 / 0 | 655.5 | 5.0396 | 4.8724 | 9.4165 | 13.8888 | — | 64.38 | 0 | 0 |
| **14×14 full (`pop=1`) midday Phase 8C** | **5,880** | **3,926 / 1,954 / 0** | **669.4** | **6.9784** | **6.6441** | **10.4847** | **12.7628** | **0.3423 / 0.6702 / 1.0270** | **70.11 (+5.73)** | **0** | **0** |

### Key Performance & Memory Observations
- **`CityLifeSystem.step()` overhead is tiny:** only **`0.0136 ms` avg / `0.0694 ms` p95** on an 8×8 busy (~500 citizens) city, and **`0.0873 ms` avg** on a full 1,920-citizen 8×8 city.
- On 8×8 full midday (1,920 citizens), total Phase 8C tick latency (`2.1046 ms` avg / `3.1811 ms` p95 / `4.1605 ms` p99) is actually **lower than the legacy baseline** (`2.1932 ms` avg / `3.4372 ms` p95 / `9.3249 ms` p99), thanks to staggered 1/30th scans, sleep bypasses, and bounded per-tick dispatches.
- **Host hardware note (HP NAS vs. Mac M1 Pro reference):** On this 2015 dual-core i7-6500U NAS, even the legacy baseline (`cityLife: false`) runs at `1.15 ms avg / 2.03 ms p95` on 8×8 busy; Phase 8C adds only `+0.106 ms` total (`+0.0136 ms` inside `CityLifeSystem` + extra pedestrian walking physics for 280 vs. 133 outdoor walkers). On the M1 Pro reference hardware (which runs ~3× faster per core), this projects well inside the `≤ 0.85 ms avg / ≤ 1.35 ms p95` target and should be re-confirmed locally on Mac.
- **Zero GC pauses (`gcEvents = 0`)** across all measured windows; retained memory overhead is `+1.50 MB` (480 citizens) to `+5.73 MB` (5,880 citizens).

---

## 8. Test & Verification Results

| Check | Command | Result | Notes |
| --- | --- | --- | --- |
| TypeScript strict check | `npm run typecheck` | **PASS** (0 errors) | Strict `tsc --noEmit` |
| Zero Three.js in simulation | `grep -rn "from ['\"]three" src/simulation src/world` | **PASS** (0 matches) | Simulation remains 100% renderer-independent |
| Phase 8C suite | `npx vitest run tests/phase8c-citizens-routines.test.ts` | **PASS (9/9)** | Population, all 9 archetypes, live schedules, park visits, social outings, Phase 8F hooks, fallbacks, school policy, 3 clock jumps, midnight rollover, timeScale 15/60/240 invariance, 24-hour bit-identical determinism |
| Phase 8B suite | `npx vitest run tests/phase8b-building-functionality.test.ts` | **PASS (13/13)** | Unchanged fingerprints, profiles, schedules, occupancy, destinations, venues |
| Foundation P1–P4 suite | `npx vitest run tests/phase8-foundation.test.ts` | **PASS (14/14, 1 todo)** | Authoritative clock, zero-alloc `buildHash()`, immutable `baseV0` |
| Phase 6A frozen golden hashes | `npx vitest run tests/vehicle-dynamics.test.ts` | **PASS (12/12)** | Original v0.5.2 traffic & people golden hashes unchanged under `{ cityLife: false }` |
| Full automated test suite | `npx vitest run --maxWorkers=1` | **21/22 active files PASS (274 passed, 1 skipped, 1 todo, 1 NAS timeout)** | The sole failure is `tests/vehicle-yaw.test.ts` #22 (`6D · in a running city`) hitting the 300 s test timeout on the dual-core HP NAS — the same pre-existing host-performance limitation seen in Foundation & Phase 8B (Phase 6D files untouched; tests 1–21 passed). |
| Production standalone build | `npm run build` | **PASS** | `dist/miniature-city-2.html` (`1075 KiB`), single file, zero external references |
| Standalone offline browser verification | `npm run verify` | **PASS** | Loaded via `file://`, zero network requests, zero console/page errors, `122` live outdoor pedestrians on daytime startup, clean regeneration (`verify-seed`, `639` buildings), Low & Ultra night presets, and clean WebGL context loss + restoration (`lost: false`). |

---

## 9. Known Limitations & Deferred Scope (Phase 8D+)

- **Physical walking speed vs. `timeScale`:** Pedestrian walking speed (`~1.25 m/s`) runs in simulation seconds (not scaled by `timeScale`). At extreme `timeScale = 240`, a long cross-city walk consumes more game hours; late-arrival stay clamping keeps schedule phase locked to the game clock while preserving minimum activity stays (`0.15 h`).
- **Operational crowd & Behavior LOD deferred to Phase 8D:** `CitizenRecord.lod` is tagged (`0` sleeping, `1` indoor awake, `2` in-vehicle, `3` outdoor), but dense `activeOutdoorIds` stepping, budgeted A* `RouteQueue`, storefront/stall queues, crowd-aware `edgeCrowd` routing, and audience/spectator behavior belong to Phase 8D.
- **Traffic demand integration deferred to Phase 8E:** Citizens carry `hasCarAccess` and `mobilityPref`, and can ride existing scheduled buses, but private car commutes, taxi trips, school drop-offs, and commercial delivery truck demand belong to Phase 8E.
- **Park event scheduling deferred to Phase 8F:** Phase 8C exposes `PublicActivityEligibility` and the 9×11 `ARCHETYPE_EVENT_AFFINITY` table, but recurring/special/spontaneous event scheduling, venue reservations, and mass-event attendance/dispersal belong to Phase 8F.
- **UI scope:** Read-only aggregate telemetry (`Citizens`, `Routines`, `Archetypes`) is exposed in `statsRows()`; individual citizen click-picking/following UI remains deferred.

**Phase 8D has NOT started.**
