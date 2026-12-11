# Phase 8A: City Life Architecture Audit

**Branch:** `phase-7d-camera-optics` (audit baseline commit `58b23fe`)  
**Scope:** Strictly read-only audit of existing simulation, world, environment, event, UI, and test/benchmark systems prior to designing Phase 8 (City Life & Behavioral Intelligence). No application code or tests were modified.

---

## 1. Executive Summary of Audit Findings

Miniature City 2.0 already contains a mature, deterministic, Three.js-free fixed-step (30 Hz) urban simulation built across Phases 1–5B, plus protected vehicle mechanics/dynamics (Phases 6A–6D) and lighting/wet-surface/camera-optics rendering stacks (Phases 7A–7D). Crucially, **many foundational "city life" mechanics already exist** — sidewalk/crossing/door/park graph navigation, household groups, bus routes with boarding/alighting, driver/courier/crew staff pools, deterministic weather, a holiday calendar, and a 5-type city event lifecycle.

However, the audit reveals that **citizen behavior is currently demand-curve-driven rather than routine- or need-driven**, and **buildings are mostly visual shells with static metadata**:

1. **Population dispatch is top-down statistical balancing, not personal routines.** `PedestrianSystem.manageTrips` computes a single global outdoor target from `pedestrianDemand(hour, weekend)` and scans indoor residents round-robin to push people outdoors until `outdoors === target`. Aside from a narrow weekday commute window (`06:48–09:48`, i.e., `hour ∈ [6.8, 9.8)`) and a 50% lunch roll (`11:48–13:24`, i.e., `hour ∈ [11.8, 13.4)`), citizens have no persistent daily schedules, activity chains, or personal needs.
2. **Buildings lack functional identity, occupancy, operating hours, and capacity.** `Building` records hold only a coarse `category` (12 values) and a static `occupants` integer. Ground-floor shops on mixed-use apartments are discarded after geometry generation; all 16 named commercial venues (bakeries, cafés, noodle bars, bookstores, pharmacies) collapse into a single `'commercial'` bucket; and entering/leaving buildings never updates live occupancy or respects capacity or opening hours.
3. **Traffic and citizens are structurally decoupled.** `TrafficSystem` generates vehicle trips independently from its own demand curve (`trafficDemand`) and random building-class picks (`pickTarget`). Car drivers and delivery couriers are anonymous `staff` agents materialized from the nearest door (`callDriver`, `startDelivery`) and erased off-stage on completion (`offstage`). Citizens never commute by car, visit shops by car/taxi, or generate vehicle demand (only bus riding links residents to transit).
4. **Several latent defects and architectural bottlenecks exist in the current layer:**
   - **Time-scale drift:** `Pedestrian.until` is tracked in *simulation seconds* (`this.time`) rather than *game hours*, so changing the Day Length slider (`timeScale` 15–240) warps activity durations relative to the 24-hour clock.
   - **Clock-jump desynchronization:** `PedestrianSystem` infers day rollovers from `hour < lastHour - 12` and does not reconcile citizen locations or `workedDay`/`lunchDay` flags when `Simulation.setHour()` jumps forward or backward.
   - **Per-tick spatial-hash allocation:** `PedestrianSystem.buildHash()` allocates `new Int32Array(start.subarray(0, cells))` on every 30 Hz tick (~760 KB/tick on 14×14, or ~22.8 MB/s at 1× speed).
   - **Permanent walking-speed decay in groups:** `PedestrianSystem.startTrip()` overwrites `p.v0 = groupV` (multiplied by `0.92`) without restoring base speed on group disbandment, causing residents who take repeated household outings to slow down permanently.
   - **Unreachable civic plazas & unused incident onlookers:** `buildCivicPlaza()` places benches without `walkways`, so `PedNetwork.buildParks()` skips them; `SpotKind = 'plaza'` is never created; `EventSystem.layoutIncident()` creates 6 onlooker places that are never used because `e.public = false`.
   - **v0.5.2 golden-hash lock:** `tests/vehicle-dynamics.test.ts` asserts bit-identical v0.5.2 FNV-1a hashes for both `traffic` and `people` across 3-hour runs of `world()`. Phase 8 must explicitly resolve how new city-life behavior coexists with or migrates this regression gate.

---

## 2. Protected & Established Systems Inventory

Per project constraints, the following subsystems are verified as cleanly isolated and must remain untouched by Phase 8:

| System | Key Files | Isolation / Protection Boundary |
| --- | --- | --- |
| **Phase 6: Vehicle mechanics, dynamics, wheels, bodies & motion** | `src/simulation/traffic/VehicleMechanics.ts`, `VehicleDynamics.ts`, `src/renderer/vehicles/*` | `VehicleDynamics` is a strictly downstream, read-only observer of `TrafficSystem` (`DYN_STRIDE = 14`); `TrafficSystem` never reads dynamics back. |
| **Phase 7A: Lighting & day/night** | `src/environment/DayNight.ts`, `Atmosphere.ts`, `src/renderer/Lighting.ts`, `Shadows.ts` | Reads `Simulation.renderHour(alpha)` and `Environment.state` only. |
| **Phase 7B: Vehicle & street lighting** | `src/renderer/DynamicLightPool.ts`, `vehicles/VehicleLights.ts`, `src/assets/shaders/cityFacade.glsl` | Reads `TrafficSystem.vehicles`, `City.props` (`lamp`), and lighting uniforms. Window glow is purely procedural in `cityFacade.glsl`. |
| **Phase 7C: Wet surfaces, puddles & planar reflections** | `src/renderer/WetSurface.ts`, `PlanarReflection.ts`, `src/assets/shaders/*Wet.glsl`, `cityRefl.glsl` | Reads `Environment.state` (`wetness`, `puddles`, `rain`) and scene layers. |
| **Phase 7D: Camera optics, DoF, tilt-shift & grading** | `src/renderer/CameraOptics.ts`, `OpticsBlurPass.ts`, `PostProcessing.ts`, `src/assets/shaders/optics*.glsl`, `grade.frag.glsl` | Pure post-processing over `RenderPass` + `CameraController.distance`. |
| **Zero Three.js in simulation/world** | `src/simulation/**`, `src/world/**` | Enforced automatically by `tests/vehicle-dynamics.test.ts#L215-L231`. Verified clean (`0` imports). |
| **Single-file offline build** | `vite.config.ts`, `scripts/finalize.mjs`, `scripts/verify-dist.mjs` | All code/CSS/GLSL inlined into `dist/miniature-city-2.html`; zero network requests. |

---

## 3. Subsystem Audit

### A. Pedestrian Simulation

**Primary files:** `src/simulation/pedestrians/Pedestrian.ts`, `PedNetwork.ts`, `PedestrianSystem.ts`, `src/renderer/PedestrianView.ts`.

#### Existing Capabilities (Verified in Code)
- **Fixed-size population & household grouping (`PedestrianSystem.populate`, lines 233–274):**
  - Spawns `Math.round(city.blocks.length * RESIDENTS_PER_BLOCK * population)` residents (`RESIDENTS_PER_BLOCK = 30`; 8×8 @ 100% = 1,920 residents; 14×14 @ 100% = 5,880 residents).
  - Groups residents into households of 1–4 (`30%` 1, `35%` 2, `20%` 3, `15%` 4) assigned to residential buildings (`detached`, `terraced`, `apartment`) weighted by `Building.occupants`.
  - Assigns 4 `PedRole` values: `child` (if household size ≥ 3 and index ≥ 2), otherwise `worker` (64%), `retiree` (20%), `student` (16%).
  - Assigns `home` and (for `worker`/`student`) a fixed `work` building via `pickJob()` (gravity-weighted by `occupants / (1 + (d / 110)^3)`) or `pickSchool()` (nearest `school` building).
  - Separate off-stage `staff` pool (`createStaff`, lines 1549–1572): `driver` (`min(320, round(tr.civilian * 0.45))`), `courier` (`min(40, 4 + round(tr.civilian * 0.05))`), `crew` (30). Never counted in `stats.population` (`this.residents`).
- **Navigation graph (`PedNetwork`):**
  - Sidewalk ring at `WALK_C = 2.25 m` from each block curb, with lateral bounds (`MIN_C = 1.05`, `MAX_C = 2.78`) and `LatLimit` narrowings past street trees and bus shelters.
  - Crosswalk edges (`Crossing`) through every zebra band, linked to `inLanes` and `outLanes` of `TrafficNetwork`, routed with a `+7 m` crossing penalty so walkers prefer staying on one side of the street.
  - Direct `door` edges (`doorFoot` → `doorNode`) for >95% of buildings (`tests/pedestrians.test.ts#L69`).
  - Park `walkways`, bench `Seat`s (2 seats/bench, `occupant` slot), and lawn talking `Spot`s (`SPOT_SLOTS = 6` circle slots).
  - Static `Obstacles` 4 m grid (`standable`, `standableDry` excluding `mat === 'water'` ellipses, `segmentClear`) and `curbAccess` for parking/bus curb transfers.
  - Allocation-light A* (`route(from, to)`) using stamped reusable `Float64Array`/`Int32Array` buffers (`gScore`, `came`, `stamp`).
- **Low-level movement & local interactions (`followRoute`, `updateFollower`, `avoid`, `buildHash`):**
  - 11 states (`PED_STATES`): `inside`, `walking`, `waiting`, `crossing`, `shopping`, `working`, `resting`, `socializing`, `atStop`, `riding`, `attending`.
  - 2 m uniform spatial hash (`buildHash`) for O(1) neighbor avoidance: right-hand bias (`latPref`), stepping aside for oncoming walkers, acyclic queueing behind slower walkers, side-by-side separation (`SPACING = 0.6 m`), corner-deadlock `ghost` pass-through (12 s) and rescue watchdog (40 s).
  - Group cohesion (`updateFollower`, `groupWait`): abreast formation when sidewalk width ≥ 1.3 m, single file in narrow gaps, leader slows/waits if a follower lags >2 m / >3.5 m (never stopping on roadway).
  - Bidirectional vehicle-crossing safety via `CrosswalkGate` (`blocks`, `holdsPhase`, `demand`) and `canStart` (`WALK_WINDOW = 15 s`, emergency `sirenNode` hold, `starvedAt` anti-starvation after `STARVE_WAIT = 40 s`, vehicle braking-distance clearance `lanesClear`).
- **Bus transit & staff micro-choreography (`CityLifeGate`):**
  - `planBus()` switches solo long trips (`>250 m` dry, `>170 m` rain) to a single bus line when stops are within `230 m` and bus+walk is ≥20% faster than walking. Stop queues (`STOP_PATIENCE = 150 s`), `BUS_CAPACITY = 40`, ordered boarding/alighting, dwell time 7–30 s.
  - Drivers walk from nearest door to curb (`callDriver`) and from parked car to door (`driverOut`); couriers carry parcels (`carry = true`) from truck to shop door and back (`startDelivery`, `staffEntered`, `manageStaff`); event crews staff stalls, stages, and roadworks (`manageEvents`, `crewSpots`).
- **Weather responses:**
  - `rainDemand(rain)` reduces outdoor target down to `38%` in heavy rain; `umbrellaShare(rain)` raises umbrellas up to `97%` (deterministic hash by `id`); walking speed increases up to `+18%`; leisure shifts from parks to shops (`rain > 0.2` → 85% shop, 15% social).
- **Rendering (`PedestrianView`):**
  - 3 instanced box models (`modelTrousers`, `modelSkirt`, `modelCoat`) + contact-shadow blob `InstancedMesh`, GPU vertex-shader posing (stride, knees, arms, sit, talk, umbrella, parcel). Only outdoor, non-riding pedestrians (`building < 0 && ride < 0`) are compacted and drawn each frame.

#### Meaningful Behavior vs. Movement/Cosmetic Simulation

| Behavior | Current Classification | Evidence |
| --- | --- | --- |
| Sidewalk following, avoidance, queueing, zebra crossing, signal compliance | **Meaningful operational layer** | `PedestrianSystem.followRoute`, `avoid`, `canStart`, `CrosswalkGate` |
| Bus mode choice, stop queuing, boarding/alighting | **Meaningful operational/tactical bridge** | `planBus`, `busArrived`, `busReady`, `arriveAtStop` |
| Household group walking & park bench/circle usage | **Meaningful operational layer** | `makeGroup`, `updateFollower`, `takeSpotSlot`, `pickSeat` |
| Morning commute & lunch trigger | **Partially meaningful (skeleton only)** | `decide` lines 448–454, 487–495; gated by global `budget`, fixed narrow windows, no afternoon/evening routine |
| General outdoor population & leisure dispatch | **Statistical filler (not routine-driven)** | `manageTrips` lines 402–436 pushes residents out to match global `pedestrianDemand` curve; indoor stays are 40–200 sim seconds |
| Drivers & couriers | **Cosmetic choreography** | Anonymous `staff` pool summoned from nearest door (`callDriver`) and erased (`offstage`), disconnected from citizens |
| Event crowds | **Push-scripted filler** | `inviteToEvents` pulls idle home residents within `420 m` to fill `EVENT_FILL` quota; no schedule integration |

#### Missing Capabilities & Identified Defects
1. **No citizen archetypes beyond 4 coarse roles** (`worker`, `student`, `retiree`, `child`): no shopkeepers/service workers, shift workers (only `id % 4 === 0` weekend work check), dedicated shoppers, tourists, visitors, or citizen delivery workers.
2. **No personal daily schedules or needs:** Citizens do not follow multi-phase daily routines (wake → commute → work/study → lunch → afternoon work → evening shopping/dining/recreation → return home → sleep). `Purpose` includes `'school'` (`Pedestrian.ts#L12`) which is dead/unused (`decide` line 453 sends students with `purpose = 'work'`).
3. **Simulation-second vs. game-hour unit mismatch:** `p.until` uses `this.time` (sim seconds). At default `timeScale = 60`, `40–200 s` equals `40–200` game minutes; at `timeScale = 240` (6-min day) it equals `2.7–13.3` game hours; at `timeScale = 15` (96-min day) it equals `10–50` game minutes!
4. **No clock-jump reconciliation:** Calling `Simulation.setHour()` jumps `SimTime` and `Environment` immediately, and rewinds `EventSystem`, but `PedestrianSystem` has no `onTimeJump()` handler. Citizens stay stranded at work at 03:00 until `manageTrips` silently teleports them home (`goHomeQuietly`), and `this.day` drifts whenever `hour < lastHour - 12`.
5. **No building-side indoor representation or occupancy enforcement:** Entering a building sets `p.building = b` with zero tracking on the building, zero capacity check, and zero operating-hours check.
6. **No simulation LOD:** Every tick iterates all `peds` (`for (const p of this.peds)` twice per tick in `step()` plus once in `buildHash()`), even when 75–98% are indoors. On 14×14 @ 200% (`12,127` peds), this adds measurable loop overhead.
7. **Per-tick `Int32Array` allocation in `buildHash()` (`PedestrianSystem.ts#L1130`):** Allocates a copy of `start.subarray(0, cells)` every 30 Hz tick (~190k ints ≈ 760 KB/tick on 14×14).
8. **Permanent `v0` speed decay on repeated group outings (`PedestrianSystem.ts#L638, L664-L666`):** `p.v0` is mutated to `min(v0) * 0.92` and never restored when groups disband.
9. **No sidewalk crowd rerouting or storefront queue formation:** Walkers queue linearly behind slow walkers and at bus stops, but there are no storefront/venue queues, no congestion-aware path cost, and no waiting-outside behavior when a venue is full or closed.

---

### B. Traffic Simulation

**Primary files:** `src/simulation/traffic/TrafficSystem.ts`, `TrafficNetwork.ts`, `Vehicle.ts`, `Routing.ts`, `Signals.ts`, `VehicleMechanics.ts`, `VehicleDynamics.ts`.

#### Existing Capabilities (Verified in Code)
- **Bounded fleet (`TrafficSystem.spawnFleet`, lines 369–423):**
  - Civilian count: `Math.round(blocks.length * 3.4)` (8×8 = 218; 14×14 = 666), split into `7%` trucks (if industrial exists), `7%` taxis, `86%` private cars (4 body variants).
  - Emergency fleet: 3 police (2 patrol, 1 station), 2 ambulances (hospital), 2 fire engines (fire station), with `homeSlots` for station return.
  - Transit fleet: 1–2 cyclic `BusLine`s (`Line 1 · Ring`, `Line 2 · Crosstown` on grids ≥ 5×5), `Math.max(1, Math.round(line.length / 260))` buses per line, with curb bus stops (`kind = 'bus'`) every alternate lane.
- **Stable micro-traffic & intersection control:**
  - Directed lane + Bézier turn graph (`TrafficNetwork`), precomputed turn conflict matrices (`CONFLICT_CLEARANCE = 2.6 m`), front-to-back per-edge occupancy lists (`occ`, no all-pairs checks).
  - IDM car-following (`idmAccel`), weather-scaled `drivingConditions` (`speed`, `headway`, `demand`), actuated two-phase `SignalController`s with pedestrian `demand`/`holdsPhase` and emergency `preempt`, stop signs on T-junction stems, siren pull-over (`updateYielding`), dynamic speed-observing Dijkstra `Router` (`observeSpeeds` every 1 s), and gridlock watchdog (`STUCK_LIMIT = 150 s`).
- **Parking, stopping, deliveries & roadworks:**
  - Curb parking `Slot`s spaced at `SLOT_PITCH = 7 m`, indexed by `slotsByLane` and `slotsByBlock`. Long vehicles (>6.6 m) reserve 2 contiguous slots.
  - `planTrip()` reserves destination slots before departure so vehicles never circle hopelessly without a slot.
  - Delivery trucks targeting `commercial` buildings enter `mission = 'deliver'`, turn on `hazard` lights, dwell while `CityLifeGate.startDelivery()` sends a courier, and depart after `deliveryDone()`.
  - `openWorks()`/`closeWorks()` reserve 4 contiguous curb slots (`WORKS = -2`) and slow passing traffic to `4.2 m/s` within `22 m`.
- **Rush-hour & emergency behavior:**
  - Piecewise linear `trafficDemand(hour, weekend)` (`WEEKDAY` peaks at 08:00 and 17:30 = `1.0`, trough 05:00 = `0.1`; `WEEKEND` peak 13:00 = `0.7`).
  - Deterministic stochastic incidents (~1 per 2.5 game hours) dispatch police/ambulance/fire to random buildings and emit `onDispatch` to `EventSystem`.

#### Missing Capabilities & Integration Gaps
1. **Random OD trips instead of citizen-driven demand:** `TrafficSystem.manageTrips` (lines 788–822) picks random idle parked vehicles and random target buildings via `pickTarget(v, hour, weekend)` weighted by coarse hour buckets. Notice `this.classes.park` is hardcoded empty (`[]`, line 280), so **no vehicle ever drives to a park or event venue**.
2. **No external trip-request interface:** `TrafficSystem` has no method such as `requestTrip(...)` or `TrafficDemandGate` for a city-life layer to dispatch a commuter car, school drop-off, shopper car/taxi, or targeted commercial delivery while keeping `TrafficSystem`'s internal fleet bounds, slot reservations, IDM, and signal/junction safety intact.
3. **No passenger/citizen binding on private cars or taxis:** `Vehicle` tracks `passengers` (integer count for buses only) and `driver: 'none' | 'coming' | 'aboard'`, with no citizen/household ownership or rider binding.
4. **No short drop-off / pick-up dwell mode:** Cars always park for `12–80 s` (`arrive`, line 1298). There is no short curb drop-off/pick-up mission (e.g., parents dropping children at school, taxis picking up/dropping off shoppers, event drop-offs).
5. **No event-driven traffic demand:** Concerts, markets, and festivals do not increase parking/drop-off demand near their venue block.
6. **Public transport assessment:** Bus lines, shelters, stop queues, boarding, alighting, and ride time estimation **already exist** (`TrafficNetwork.buildBusLines`, `PedestrianSystem.planBus`/`busArrived`). Multi-line transfers, dynamic bus frequency scaling, and rail/tram networks are **not** supported and should remain deferred beyond Phase 8.

---

### C. Buildings and Urban Environment

**Primary files:** `src/world/City.ts`, `Zoning.ts`, `Blocks.ts`, `Buildings.ts`, `Parks.ts`, `CityGenerator.ts`, `LotFrame.ts`, `src/ui/Inspector.ts`.

#### Inventory of Existing Building Categories & Urban Spaces

| Category | District / Block | Recipe (`Buildings.ts`) | `occupants` Formula | Current Functional Use in Sim |
| --- | --- | --- | --- | --- |
| `detached` | `residential` | `detachedHouse` | `1–5` | Pedestrian `homes`, traffic `home` |
| `terraced` | `residential` | `terracedHouse` | `2–5` | Pedestrian `homes`, traffic `home` |
| `apartment` | `residential`, `commercial` | `apartment(..., shops)` | `(area × floors) / 38` | Pedestrian `homes`, traffic `home` (**ground-floor `shops` flag lost!**) |
| `commercial` | `commercial` | `shops` (16 named venues) | `(3–15) × floors` | Pedestrian `shops` & `jobs`, traffic `shop`, truck deliveries |
| `office` | `downtown` | `office` (6–13 floors) | `(w × d × floors) / 14` | Pedestrian `jobs`, traffic `work` |
| `highrise` | `downtown` | `highrise` (14–40 floors) | `(tw² × floors) / 14` | Pedestrian `jobs`, traffic `work` |
| `industrial` | `industrial` | `industrial` (loading doors, silos) | `20–120` | Pedestrian `jobs`, traffic `work` & `industry` |
| `school` | `school` block | `schoolBuilding` + track/playground | `250–700` | Pedestrian `schools` & `jobs`, traffic `work` |
| `hospital` | `commercial`/`residential` special | `hospital` (helipad, canopy) | `250–600` | Pedestrian `jobs`, ambulance station |
| `police` | `commercial`/`residential` special | `policeStation` | `30–80` | Pedestrian `jobs`, police station |
| `fire` | `commercial`/`residential` special | `fireStation` | `15–35` | Pedestrian `jobs`, fire station |
| `civic` | `civic-plaza` block | `townHall` + fountain + planters + benches | `60–160` | Pedestrian `jobs`, traffic `work` (plaza benches unreachable!) |
| *Park block* | `park` block (`cross`/`diagonal`/`pond`) | `generatePark` (`Parks.ts`) | N/A | `walkways`, bench `Seat`s, lawn `Spot`s, event venues |

#### Audit Findings on Buildings & Public Spaces
1. **Buildings are primarily visual scenery with minimal routing tags.** `Building` (`City.ts#L172-L190`) stores geometry (`parts`, `footprint`, `floors`, `height`), presentation (`name`, `address`), a single `door: { x, z }`, and a static `occupants` estimate.
2. **Lost semantic richness from `CityGenerator.ts`:**
   - `SHOPS` (`CityGenerator.ts#L43`) already names 16 distinct establishments: food/dining (`Corner Bakery`, `Bean There Café`, `Noodle Bar`, `Deli & Co.`, `Gelato Lab`), grocery (`Fresh Market`), retail (`Bloom Florist`, `Page & Quill Books`, `Hardware Co.`, `Tailor & Thread`, `Pharmacy`, `Bike Works`, `Vinyl Records`, `Toy Box`), and services (`Opticians`, `Launderette`). None of this subtype information is exposed to simulation — a worker eating lunch at 12:30 is equally likely to "eat" at `Hardware Co.` or `Launderette` as at `Bean There Café`!
   - `apartment()` (`Buildings.ts#L204`) generates ground-floor shopfronts (`shops = true`, `FacadeStyle.Shopfront` + awning) on 40% of commercial-district apartments and 100% of commercial special-block apartments (`CityGenerator.ts#L389, L406`), yet records `category: 'apartment'` with no `hasGroundFloorShops` metadata.
3. **Public squares / civic plazas are functionally dead:** `buildCivicPlaza()` (`CityGenerator.ts#L482-L506`) builds a paved forecourt, central fountain, planters, and benches, but emits zero `walkways`. Because `PedNetwork.buildParks()` only creates `Seat`s within `3.2 m` of a `walkway` and only creates `Spot`s along `walkways`, civic-plaza benches and plazas are never entered by pedestrians and never used as venues by `EventSystem` (which filters `b.kind === 'park'`).
4. **School grounds are unused outside the front door:** `buildSchool()` builds a sports track and playground (`CityGenerator.ts#L508-L553`) with no walkways or outdoor activity spots.
5. **No building occupancy, operating hours, capacity, or attraction model:**
   - `Inspector.ts` shows only static `occupants` (`Residents` or `Workers`).
   - `cityFacade.glsl` (Phase 7B, frozen) lights windows from a global `uLit` uniform + per-cell hash, independent of actual occupancy.
6. **Minimum building metadata required for Phase 8 (derivable deterministically without altering `CityGenerator` RNG):**
   - `buildingId`, `category`, `district`, `blockId`, `doorNode`, `doorFoot`, `nearestCurbSlots`.
   - `functionalRole` / `subtypes` (e.g., `residential`, `mixed_use`, `office`, `retail`, `cafe`, `restaurant`, `grocery`, `service`, `school`, `hospital`, `civic`, `industrial`, `emergency`).
   - `capacities`: `{ residents, workers, students, visitors }` (derived from `occupants`, `floors`, `footprint`).
   - `operatingHours`: weekday & weekend/holiday open/close windows (plus 24/7 flag for `hospital`, `police`, `fire`, residential).
   - `supportedActivities`: bitmask/set of compatible activities (`work`, `study`, `shop`, `eat`, `visit`, `service`, `rest`, `home`).
   - `baseAttraction`: static attractiveness weight by subtype/floors/centrality.
   - `liveState` (mutable simulation state): `{ residentsInside, workersInside, studentsInside, visitorsInside, pendingArrivals, deliveriesToday, openNow }`.

---

### D. Time, Weather, and Events

**Primary files:** `src/simulation/Simulation.ts`, `SimTime.ts`, `Calendar.ts`, `Weather.ts`, `Environment.ts`, `src/simulation/events/CityEvents.ts`.

#### Existing Capabilities (Verified in Code)
- **Single authoritative simulation clock (`Simulation.time: SimTime`):**
  - Advances strictly on 30 Hz fixed steps (`stepDt = 1/30`, `seconds += stepDt * timeScale`).
  - Default `timeScale = 60` (1 real second = 1 game minute; 24-minute full day). User UI supports Day Length `6–96 min` (`timeScale` `240–15`) and playback speed `0×` (pause) and `1×–4×` (`Application.setSpeed`).
  - Exposes `day`, `hour ∈ [0, 24)`, `dayOfWeek` (`0 = Monday`), `dayType`, `absHour = seconds / 3600`, and emits `hour` and `day` events on `Simulation.events`.
- **Deterministic calendar (`Calendar`):**
  - Pure `holidayOn(seed, day, dayOfWeek)` yields ~1 weekday public holiday every 3 weeks, plus user overrides (`declare(day, on)`). Holidays run on the weekend timetable (`weekend = this.dayKind !== 'weekday'`).
- **Deterministic smooth weather (`Environment`):**
  - 7 `Weather` kinds with smooth transitions (clouds close before rain starts; rain ends before clouds break), `wetness` and `puddles` dynamics, and derived `daylight`, `visibility`, `lights`, `sunElevation`.
  - Automatic weather (`autoWeather(seed, absHour)`) is a pure function of `(seed, 3-hour slot)` with persistence, guaranteeing deterministic time jumps (`settle(absHour)`).
- **Deterministic event lifecycle (`EventSystem`):**
  - `planDay()` deterministically schedules `market` (Wed/Sat/holiday 08:00–13:00), `concert` (Fri/Sat 19:00–22:30), `festival` (holidays 11:00–19:00), `roadworks` (65% weekdays, 7 h).
  - Emergency calls create `incident` events via `TrafficSystem.onDispatch → EventSystem.addIncident`.
  - Weather gates: `RAIN_OFF = 0.45` cancels outdoor setup; `RAIN_STOP = 0.75` cuts active outdoor events to `teardown`.
  - Clock rewind (`rewind(absHour)`) cleanly resets unstarted future events back to `scheduled`.

#### Audit Findings & Clock-Consistency Risks
1. **No duplicated master clock should be added** — `SimTime` (`absHour`, `day`, `hour`, `dayOfWeek`, `timeScale`) + `Calendar` (`dayKind`) + `Environment.state` + `EventSystem` already form a clean single source of truth inside `Simulation`.
2. **Duplicated/drifting local clocks in subsystems:**
   - Both `TrafficSystem.time` and `PedestrianSystem.time` track elapsed *simulation seconds* (`+= dt`), while `PedestrianSystem` also keeps its own `this.day` counter via heuristic wrap detection (`hour < lastHour - 12`).
   - **Rule for Phase 8:** All schedule windows, activity end times, operating hours, and daily reset checks MUST be expressed in **game time (`absHour`, `day`, `hour`)** from `Simulation.time`, reserving `simTime` (`dt`) strictly for physical motion integration (walking speed, vehicle IDM, crossing wait timers, bus boarding seconds).
3. **Minor inconsistencies in `EventSystem`:**
   - `EventSystem.streetName()` (`CityEvents.ts#L634-L642`) ignores actual `city.roads.segments[lane.segment].name` and synthesizes `"1st Street"` / `"2nd Avenue"`.
   - `EventSystem.layoutIncident()` creates 6 onlooker `places` that remain unused (`public = false`).
   - Events only attend to `block.kind === 'park'`, never `civic-plaza`.
   - `EventSystem.step()` runs *before* `PedestrianSystem.step()` in `Simulation.step()` (lines 122–132), which is the right order for citizens to react to event phase changes on the same tick.

---

### E. Existing Architecture, Dependencies, Benchmarks & Testing

#### Module Dependency Map (Current)

```text
Application (src/core/Application.ts)
 ├── generateCity() ──► City (src/world/*, pure data)
 ├── Simulation (src/simulation/Simulation.ts)
 │    ├── SimTime, Calendar, Environment (pure, no Three.js)
 │    ├── TrafficSystem ──► TrafficNetwork, Router, Signals, Vehicle, VehicleDynamics
 │    │      ▲        ▲
 │    │      │        └── CrosswalkGate & CityLifeGate (interfaces)
 │    │      │                      ▲
 │    ├── EventSystem ──► (reads TrafficSystem for roadworks/incidents; standable fn from PedNetwork)
 │    └── PedestrianSystem ──► PedNetwork, Pedestrian (implements CrosswalkGate & CityLifeGate; reads TrafficSystem & EventSystem)
 └── Renderers & UI (CityView, TrafficView, PedestrianView, EventView, WeatherView, Lighting, PostProcessing, Inspector, Controls, HUD)
```

#### Tight Coupling & Duplicate Responsibilities Found
1. **`PedestrianSystem.ts` is a 2,315-line monolith** mixing 6 distinct responsibilities: population generation, trip scheduling/decisions, A* trip orchestration, low-level walking/avoidance/group physics, crossing arbitration, bus/driver/courier `CityLifeGate` choreography, and event crowd/crew management.
2. **Duplicate demand curves & building classification:** Both `TrafficSystem` (`this.classes`, `trafficDemand`) and `PedestrianSystem` (`this.homes/shops/jobs/schools`, `pedestrianDemand`) independently classify `city.buildings` and maintain separate hardcoded demand curves with no shared urban activity source.
3. **Tight direct reference `PedestrianSystem → TrafficSystem`:** Although `TrafficSystem` talks to `PedestrianSystem` through clean interfaces (`CrosswalkGate`, `CityLifeGate`), `PedestrianSystem` reaches directly into `TrafficSystem.vehicles`, `TrafficSystem.signals`, `TrafficSystem.occ`, `TrafficSystem.reserved`, and `TrafficSystem.net.slots` (for `lanesClear`, `findSirens`, `buildStops`, `boardVehicle`). This is fine for the operational layer, but high-level Phase 8 citizen planning should NOT reach into `TrafficSystem` internals.
4. **Tight coupling in `tests/support/world.ts` and `tests/vehicle-dynamics.test.ts`:**
   - `tests/vehicle-dynamics.test.ts#L19-L44` hardcodes 3 v0.5.2 golden hashes (`miniature`, `harbor`, `alpha`) covering both `traffic` and `people` via `world()`.
   - `tests/support/world.ts#L44, L91-L103` inspects private internals of `PedestrianSystem` (`(ps as any).freeStaff`, `.onDuty`, `.stops`).
   - `tests/group-spacing.test.ts#L45-L57` monkey-patches private methods `(ps as any).arriveMember` and `.leaveGroup`.

#### Measured Baseline Performance (Existing Benchmarks)

All numbers below are **measured** from repository benchmark artifacts (`bench/results/pedestrians.json`, `bench/results/soak.json`, `bench/results/browser.json`, dated Dec 2026):

| Benchmark Source | Scenario | Grid | Total Peds (incl. staff) | Outdoors Active | Vehicles Driving | Ped Tick Avg / p95 (ms) | Traffic Tick Avg (ms) | Total Sim Tick Avg / p95 / p99 (ms) | Heap (MB) | Rescues (Ped/Trf) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `pedestrians.json` (Node headless) | Normal (`pop=1`, 12:30 clear) | 8×8 | 2,063 | 502 | 111 | 0.394 / 0.571 | 0.102 | 0.498 / 0.755 / 0.983 | 41.0 | 0 / 0 |
| `pedestrians.json` (Node headless) | Stress (`pop=3.3`, 12:30 clear) | 8×8 | 6,479 | 1,569 | 115 | 1.074 / 1.310 | 0.101 | 1.176 / 1.462 / 1.909 | 56.4 | 0 / 0 |
| `pedestrians.json` (Node headless) | Large city (`pop=1`, 12:30 clear) | 14×14 | 6,247 | 1,467 | 360 | 1.238 / 1.535 | 0.364 | 1.603 / 2.260 / 4.078 | 67.1 | 0 / 0 |
| `pedestrians.json` (Node headless) | Large stress (`pop=2.6`, heavy rain, 1.7× trf) | 14×14 | 15,655 | 1,425 | 576 | 1.515 / 2.044 | 0.524 | 2.042 / 2.743 / 3.289 | 91.2 | 0 / 0 |
| `pedestrians.json` (Node headless) | Events (evening concert+festival+works) | 8×8 | 2,063 | 410 (188 att.) | 93 | 0.276 / 0.322 | 0.078 | 0.355 / 0.431 / 0.706 | 28.7 | 0 / 0 |
| `pedestrians.json` (Node headless) | Events stress (`pop=2`, concert+fest+mkt) | 14×14 | 12,127 | 2,426 (234 att.) | 383 | 2.046 / 2.543 | 0.429 | 2.478 / 3.235 / 3.882 | 85.9 | 0 / 0 |
| `soak.json` (Chrome High, 8× speed) | 3-min soak (`pop=1`) | 8×8 | ~2,063 | ≤449 | ~47–107 | — | — | 0.32–0.59 / ≤0.80 | 64.8–112.7 | 0 / 0 |
| `soak.json` (Chrome High, 8× speed) | 3-min soak (`pop=1`) | 14×14 | ~6,247 | ≤1,325 | — | — | — | 0.78–2.00 / ≤2.60 | 146.7–185.4 | 0 / 0 |
| `soak.json` (Chrome High, 8× speed) | 3-min soak (`pop=2`) | 14×14 | ~12,127 | ≤2,593 | — | — | — | 1.01–3.29 / ≤4.60 | 131.1–193.0 | 0 / 0 |

**Key takeaway:** At 30 Hz (33.33 ms real-time tick period, or 4.17 ms/tick effective budget at 8× speed), current simulation runs comfortably at ~0.5 ms/tick (8×8, ~500 active outdoors) and ~1.6 ms/tick (14×14, ~1,467 active outdoors). However, `totalMsMax` spikes to **15.4 ms** on 14×14 (`pedestrians.json` row 3), driven by GC pauses (such as the 760 KB/tick `buildHash()` allocation) and burst A* routing.

#### Test Coverage Inventory & Gaps

**Existing coverage (18 test files):**
- `core.test.ts` (`Rng`, `FixedStepClock`, `SimTime`, `EventBus`)
- `city.test.ts` (`RoadNetwork`, `cityFingerprint` determinism, lot/building containment)
- `traffic.test.ts` (network, conflicts, routing, IDM, signals, stop signs, blinkers, emergencies, determinism)
- `pedestrians.test.ts` (graph connectivity, crossings, vehicle collision freedom, states, demand curve, rain, determinism)
- `citylife.test.ts` (`Calendar`, `EventSystem` lifecycle/weather/rewind, roadworks, 14-hour Saturday integration: buses, drivers, couriers, incidents, tick cost <2 ms)
- `stabilization.test.ts` (H1/H2/M1/M2/L1/L2/N1/5A regressions + 12-hour cross-system invariants)
- `group-spacing.test.ts` (L3 overlap & curb sway across 100/200/300% pop)
- `vehicle-dynamics.test.ts` (Phase 6A v0.5.2 golden hashes, Ackermann/spin/roll/pitch, Three.js isolation)
- Plus Phase 6B–7D visual/unit suites (`vehicle-mechanics`, `vehicle-wheels`, `vehicle-bodies`, `vehicle-yaw`, `lighting`, `vehicle-street-lights`, `wet-surfaces-reflections`, `camera-optics`, `weather`, `environment`, `verify-browser`).

**Test Coverage Gaps for Phase 8:**
- No test verifies **individual citizen routine continuity** across a 24-hour cycle (home → work → lunch → work → evening activity → home).
- No test verifies **building occupancy conservation** (`sum(building.occupancy) + outdoors + riding === totalResidents`) or capacity/operating-hour enforcement.
- No test verifies **clock-jump schedule reconciliation** (`sim.setHour()` forward & backward across day boundaries).
- No test verifies **`timeScale` invariance** of schedule durations (6-min day vs. 24-min day vs. 96-min day).
- No test verifies **citizen-to-traffic demand linkage** (commuters/shoppers/deliveries generating real vehicle journeys without destabilizing IDM/junction rescues).
- No test catches **`v0` speed decay** over multi-day group outings.

---

## 4. Architectural Risks Register

| ID | Risk | Severity | Evidence | Mitigation Strategy for Phase 8 |
| --- | --- | :---: | --- | --- |
| **R1** | **v0.5.2 Golden Hash Breakage** | **High** | `tests/vehicle-dynamics.test.ts#L19-L44` hashes `world()` traffic & people against v0.5.2 | Decouple Phase 8 via opt-in `CityLifeController` / mode flag or formally split legacy v0.5.2 golden tests from Phase 8 golden hashes (requires user decision before 8B). |
| **R2** | **Game-Time vs. Sim-Time Drift** | **High** | `Pedestrian.until` in sim seconds (`PedestrianSystem.ts#L69, L1342`) | Express all schedules, durations, and operating hours in game hours (`absHour`); keep `simDt` strictly for physics/motion. |
| **R3** | **Per-Tick GC Spikes on Large Grids** | **High** | `buildHash()` allocates `Int32Array` every tick (`PedestrianSystem.ts#L1130`); 15.4 ms max spike on 14×14 | Pre-allocate reusable `cellFill: Int32Array` scratch buffer; use fixed-size typed arrays and zero-allocation planning queues in Phase 8. |
| **R4** | **Traffic Destabilization / Parking Exhaustion** | **High** | Curb slots are finite (`SLOT_PITCH = 7 m`); `TrafficSystem` caps active fleet at `PEAK_SHARE = 0.75` | Funnel citizen vehicle requests through a bounded, rate-limited `TrafficDemandGate` that reuses `TrafficSystem.planTrip()` & existing fleet/slot caps; fall back to bus/walk if no car or parking is available. |
| **R5** | **Camera-Dependent LOD Breaking Determinism** | **High** | Requirement: deterministic simulation independent of rendering/camera | Never tie simulation LOD to camera position. Base **Simulation Behavior LOD** strictly on deterministic agent state (`INDOOR_SLEEP`, `INDOOR_ACTIVE`, `IN_TRANSIT`, `OUTDOOR_FULL`). Reserve distance-based LOD strictly for `PedestrianView` rendering. |
| **R6** | **`CityGenerator` Fingerprint Perturbation** | **Medium** | `tests/city.test.ts#L39-L42` checks `cityFingerprint()` | Derive building functional profiles in a post-generation simulation layer (`BuildingRegistry`) using its own forked RNG (`new Rng(city.seed).fork('city-life')`) without touching `CityGenerator` RNG draws. |
| **R7** | **Private-Field Test Coupling** | **Medium** | `tests/support/world.ts#L92`, `tests/group-spacing.test.ts#L48` | Preserve `PedestrianSystem`'s operational movement methods (`arriveMember`, `leaveGroup`, `stops`, `freeStaff`/`onDuty`) or expose stable read-only inspection methods when extracting planning logic. |
| **R8** | **Rush-Hour A* & Decision Spikes** | **Medium** | Synchronized 08:00/17:00 departures could trigger hundreds of A* calls on one tick | Stagger citizen wake/shift times deterministically per citizen ID (±30–60 min), stagger planning across deterministic tick buckets (e.g., 1–2 Hz staggered slices), and cap A* pathfinds per tick (budgeted route queue). |
| **R9** | **Multi-Day `v0` Speed Decay** | **Low–Med** | `PedestrianSystem.ts#L638, L664-L666` mutates `v0` per group trip | Separate immutable `baseV0` from effective group `targetV0` during Phase 8D operational integration. |
