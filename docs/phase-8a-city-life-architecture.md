# Phase 8A: City Life & Behavioral Intelligence Architecture

**Status:** Architecture Specification (Phase 8A Complete · Foundation P1–P4 Complete · Phase 8B Implemented · **Phase 8C Accepted & Frozen** · Phase 8D Next · Roadmap Amended for Phase 8E.1 & 8G)  
**Target Branch Baseline:** `phase-8-city-life`  
**Related Design Specs:** `docs/phase-8a-city-life-audit.md`, `docs/phase-8-park-events-design.md`, `docs/phase-8-roadmap.md`, `docs/phase-8-foundation-prerequisites.md`, `docs/phase-8b-building-functionality.md`, `docs/phase-8c-citizens-routines.md`  
**Constraints:** Zero Three.js in `src/simulation/` and `src/world/`; fixed 30 Hz deterministic simulation; rendering strictly decoupled; Phases 6A–7D frozen; single-file offline HTML distribution preserved.

---

## 1. Architectural Overview & Evaluation of the 3-Layer Hierarchy

### Why the Strategic / Tactical / Operational Hierarchy Fits Miniature City 2.0

The audit (`docs/phase-8a-city-life-audit.md`) shows that Miniature City 2.0 **already possesses a battle-tested Operational layer** (`PedNetwork`, `PedestrianSystem` movement/avoidance/groups/crossings/bus-boarding, and `TrafficSystem` IDM/signals/junctions/parking), whereas higher-level intelligence is collapsed into a shallow demand-curve loop (`PedestrianSystem.manageTrips` / `decide` and `TrafficSystem.manageTrips`).

Adopting a three-layer behavioral hierarchy maps naturally onto the existing codebase **without rewriting or duplicating operational physics**:

| Layer | Responsibility | Update Cadence | Ownership (New vs. Existing) |
| --- | --- | --- | --- |
| **Strategic Layer** *(Daily Routine & Identity)* | Citizen archetypes, home/work/school bindings, household/social ties, weekday/weekend/holiday/shift templates, personal needs, clock-jump reconciliation | Event-driven + low-frequency staggered slices (`~0.25–0.5 Hz` per citizen, `0 Hz` while sleeping indoors) | **New:** `src/simulation/citylife/` (`CitizenRegistry`, `ScheduleEngine`, `NeedsModel`) |
| **Tactical Layer** *(Activity, Destination & Mode Planning)* | Building functional profiles, occupancy/capacity/operating hours, destination scoring & attraction, weather/event reactivity, trip mode selection (`walk` / `bus` / `car` / `taxi`), traffic & delivery demand generation | On activity transition + staggered refresh (`~1 Hz` budgeted queue, capped A* per tick) | **New:** `src/simulation/citylife/` (`BuildingRegistry`, `DestinationIndex`, `ActivityPlanner`, `TrafficDemandCoordinator`) |
| **Operational Layer** *(Navigation, Movement & Micro-Interaction)* | Sidewalk A* routing, obstacle avoidance, curb queues, zebra crossings, group formations, bus stops/boarding, IDM traffic, signals, parking, deliveries, event prop/place management | Fixed `30 Hz` (`stepDt = 1/30 s`) for active outdoor/moving agents only | **Reused (extended via clean gates):** `PedestrianSystem`, `PedNetwork`, `TrafficSystem`, `EventSystem` |

---

## 2. System Architecture & Data Flow Diagram

```mermaid
flowchart TB
    subgraph Core["Authoritative World & Simulation State (Existing, Pure Data)"]
        TIME["SimTime & Calendar\n(ClockView: absHour, day, dow, dayKind)"]
        ENV["Environment\n(weather, rain, wetness,\nvisibility, daylight)"]
        CITY["City & PedNetwork\n(buildings, blocks, parks,\ndoors, seats, spots)"]
    end

    subgraph EventLayers["Public Gathering & Event Architecture (8F, Reusing EventSystem)"]
        EVDEF["EventCatalogue\n(EventDefinition templates:\n11 categories, profiles, weather rules)"]
        EVSCHED["EventScheduler\n(ScheduledEvent: recurring,\nspecial, spontaneous + reservations)"]
        EVENTS["EventSystem\n(EventInstance runtime: setup,\nactive, attendance, teardown, dispersal)"]
    end

    subgraph Strategic["Strategic Layer (src/simulation/citylife/)"]
        CIT["CitizenRegistry\n(identities, archetypes,\nhouseholds, companions, home/work)"]
        SCHED["ScheduleEngine\n(daily templates, shifts,\nclock-jump reconciliation)"]
        NEEDS["Lightweight Needs\n(rest, hunger, errands, leisure)"]
    end

    subgraph Tactical["Tactical Layer (src/simulation/citylife/)"]
        BLDG["BuildingRegistry & ParkVenueProfiles\n(subtypes, hours, capacity,\npark facilities, live occupancy)"]
        DEST["DestinationIndex\n(spatial buckets: homes, offices,\nshops, cafes, parks, plazas, stops, events)"]
        PLAN["ActivityPlanner & TripQueue\n(activity selection, event attraction,\nfallbacks, mode choice, A* budget)"]
        DEMAND["TrafficDemandCoordinator\n(commute, school drop-off, shop,\nevent parking/drop-off, deliveries)"]
    end

    subgraph Operational["Operational Layer (Existing Systems, 30 Hz)"]
        PED["PedestrianSystem\n(movement, avoidance, groups, queues,\naudience/spectator spots, crossings, buses)"]
        TRF["TrafficSystem\n(IDM, signals, junctions, parking,\nbuses, taxis, trucks, emergencies)"]
    end

    subgraph Frozen["Protected Downstream Layers (Unchanged)"]
        DYN["Phase 6: VehicleDynamics & Mechanics"]
        REND["Phase 7A–7D: Renderers, Views, Lighting, Optics"]
        UI["UI: HUD, Controls, Inspector"]
    end

    TIME --> SCHED
    TIME --> BLDG
    TIME --> EVSCHED
    TIME --> EVENTS
    ENV --> PLAN
    ENV --> PED
    ENV --> TRF
    ENV --> EVENTS
    CITY --> BLDG
    CITY --> DEST

    EVDEF --> EVSCHED
    BLDG -->|"venue capability &\nreservation check"| EVSCHED
    EVSCHED -->|"spawn / schedule"| EVENTS
    EVENTS -->|"active event venue &\nactivity zones"| DEST
    EVENTS -->|"arrival / dispersal\ntransport demand"| DEMAND

    CIT --> SCHED
    NEEDS --> SCHED
    SCHED --> PLAN
    BLDG --> DEST
    DEST --> PLAN

    PLAN -->|"CitizenTripIntent\n(walk / bus / group / queue / event)"| PED
    PLAN -->|"VehicleTripRequest\n(car / taxi / drop-off / event)"| DEMAND
    BLDG -->|"DeliveryRequest\n(commercial stock demand)"| DEMAND

    DEMAND -->|"TrafficDemandGate\n(bounded, slot-safe)"| TRF
    PED <-->|"CrosswalkGate &\nCityLifeGate"| TRF
    PED -->|"enter / exit / arrive / cancel"| BLDG
    PED -->|"attend / leave / disperse"| EVENTS
    PED -->|"trip complete / blocked"| PLAN
    TRF -->|"trip arrived / aborted"| DEMAND

    TRF --> DYN
    TRF --> REND
    PED --> REND
    EVENTS --> REND
    BLDG -.->|"read-only live occupancy"| UI
```

---

## 3. Module Boundaries & Interfaces

All new simulation modules live under **`src/simulation/citylife/`** with zero imports from `three`, `src/renderer/`, or `src/ui/`.

```text
src/simulation/citylife/
├── index.ts                    # Barrel exports (Implemented in 8B/8C)
├── types.ts                    # Shared enums, bitmasks, cultural policy, IDs, read-only snapshots (Implemented in 8B)
├── BuildingProfiles.ts         # Pure deterministic derivation: Building -> BuildingProfile (Implemented in 8B)
├── ParkVenueProfiles.ts        # Deterministic park/plaza/school-grounds facility, capacity & availability policy (Implemented in 8B)
├── BuildingRegistry.ts         # Live indoor occupancy, operating hours, capacity, reservations, inspection (Implemented in 8B)
├── DestinationIndex.ts         # Flat CSR spatial buckets (buildings, mixed shops, parks, plazas, school grounds, bus stops) (Implemented in 8B)
├── CitizenTypes.ts             # Archetypes, traits, ScheduleBlock, Needs, CitizenRecord, 9x11 event affinities (Implemented in 8C)
├── ScheduleTemplates.ts        # Deterministic archetype schedules (weekday, weekend, holiday, shift) (Implemented in 8C)
├── CitizenRegistry.ts          # Deterministic population builder, household/companion graph, conservation check (Implemented in 8C)
├── ActivityPlanner.ts          # Tactical decision engine: schedule + needs + weather + fallbacks + 8F eligibility (Implemented in 8C; extended 8F)
├── TrafficDemandCoordinator.ts # Translates citizen, commercial & event intents into bounded TrafficSystem requests (Planned 8E/8F)
├── [Emergency Response Layer]  # Fire, medical, police pursuit & emergency traffic priority coordinating with EventSystem/Traffic/Peds (Planned 8E.1; detailed brief pending)
├── EventCatalogue.ts           # Data-driven EventDefinition templates & reusable behavior profiles (Planned 8F)
├── EventScheduler.ts           # Deterministic recurring/special/spontaneous scheduler & venue reservations (Planned 8F)
└── CityLifeSystem.ts           # Orchestrator stepped by Simulation; staggered slices, TimeJumpAware & stats (Implemented in 8C; extended 8D–8F)
```

### Fixed-Step Integration Order in `Simulation.step()`

Existing order is preserved and augmented cleanly:

1. `time.advance(stepDt)` — single authoritative game clock (`ClockView`: `absHour`, `hour`, `day`, `dayOfWeek`, `dayKind`, `timeScale`).
2. `environment.step(gameDt, absHour)` — weather, wetness, puddles, visibility, daylight.
3. `cityEvents.step(absHour, env)` — event lifecycle phases (`scheduled → setup → active → teardown → dispersal → ended / cancelled`), synchronized with `EventScheduler` in Phase 8F.
4. **`cityLife.step(stepDt, clockView, env, cityEvents)`** — updates building/venue open states, steps staggered citizen Strategic/Tactical buckets, issues bounded trip intents to `PedestrianSystem` and bounded vehicle requests to `TrafficDemandCoordinator`.
5. `traffic.step(stepDt, hour, weekend)` — processes accepted `TrafficDemandGate` requests alongside buses, patrols, emergencies, and residual background traffic; runs IDM, signals, reservations, and frozen `VehicleDynamics`.
6. `pedestrians.step(stepDt, hour, weekend, env.rain)` — runs 30 Hz operational movement, avoidance, crossings, groups, queues, audience/spectator zones, and bus boarding; emits `enter`/`exit`/`arrive`/`aborted` callbacks back to `CityLifeSystem`, `BuildingRegistry`, and active `EventInstance`s.

> **Clock-jump hook (Implemented in P2):** `Simulation.setHour(hour)` delegates to `Simulation.setAbsHour(absHour)`, which calls `environment.settle()`, `cityEvents.rewind()/planEvents()`, and notifies all `TimeJumpAware` subscribers registered via `Simulation.registerTimeJumpAware()` (`onTimeJump(beforeAbsH, afterAbsH, clock)`). `CityLifeSystem` and `EventScheduler` will register as `TimeJumpAware` listeners.

---

## 4. Detailed Subsystem Designs

### A. Citizen Identity & Archetypes

Citizens are compact, flat records (no heavy OOP hierarchies, no emotional/psychology trees, no string allocations per tick).

#### Supported Archetypes

| Archetype | Share (Typical City) | Home | Primary Anchor | Schedule Pattern | Mobility Preference |
| --- | :---: | --- | --- | --- | --- |
| `resident_office` | ~30% | Residential (`detached`/`terraced`/`apartment`) | `office` / `highrise` / `civic` | Mon–Fri 08:30–17:30 (±45m stagger), midday lunch near work, evening errands/dining/park | Walk (<350 m), bus (medium), car (if household car) |
| `resident_service` | ~14% | Residential | `commercial` / mixed-use ground shop | Opening shift (07:30–15:30) or late shift (12:00–20:30); 60% work Saturdays | Walk / bus |
| `resident_industrial` | ~10% | Residential | `industrial` / `hospital` / `police` / `fire` | Early shift (06:30–14:30), day shift (08:00–16:00), or night shift (21:00–05:00, 24/7 sites) | Car / bus / walk |
| `student` | ~14% | Residential (with adult household) | `school` | Mon–Fri 08:15–15:00; off weekends & holidays; afternoon park/shop/home | Walk, parent car drop-off (children), bus |
| `retiree` | ~12% | Residential | None (home-anchored) | Later morning (09:00+), morning errands/markets, midday café/park bench, early return | Walk (slower `baseV0`), bus |
| `child` | ~8% | Residential (paired with adult) | `school` (school-age) or household-escorted | School hours + escorted family park/market/event outings; indoors after 20:00 | Escorted walk or parent car drop-off |
| `shopper_visitor` | ~6% | Residential or city-edge entry | Dynamic (`commercial` clusters, markets) | Midday & evening commercial browsing, café stops, weekend retail surges | Car / taxi / bus / walk |
| `tourist` | ~4% | Transient anchor (civic plaza / transit stop / hotel-like downtown tower) | Landmarks (`civic`, `park`, `commercial`, active events) | 09:30–21:00 sightseeing loops: plaza → park → café → shop → concert/festival | Walk / bus / taxi |
| `delivery_worker` | ~2% | Industrial depot / commercial hub | `industrial` → `commercial` delivery routes | Morning peak (07:00–11:30) + afternoon restock (13:30–17:00) | Delivery truck (`TrafficDemandCoordinator`) + parcel courier walk |

*Notes on bounded population:* Total citizens scale deterministically from city housing & job capacity (`Math.min(MAX_CITIZENS, Math.round(blocks * 30 * population))`), matching the current ~1,920 citizens (8×8 @ 100%) and ~5,880 citizens (14×14 @ 100%) while ensuring **active outdoor citizens** naturally stay within ~200 (quiet/normal), ~500 (busy rush/lunch), and ~1,000+ (stress/large events).

#### Compact `CitizenRecord` Data Model

```ts
export type CitizenArchetype =
  | 'resident_office'
  | 'resident_service'
  | 'resident_industrial'
  | 'student'
  | 'retiree'
  | 'child'
  | 'shopper_visitor'
  | 'tourist'
  | 'delivery_worker';

export type ShiftKind = 'standard' | 'early' | 'late' | 'night' | 'none';
export type MobilityPref = 'walk' | 'transit' | 'car' | 'escorted';
export type BehaviorLod = 0 | 1 | 2 | 3; // 0=SLEEP_INDOOR, 1=INDOOR_ACTIVE, 2=IN_TRANSIT, 3=OUTDOOR_FULL

export interface CitizenRecord {
  readonly id: number;
  readonly archetype: CitizenArchetype;
  readonly shift: ShiftKind;
  readonly householdId: number;       // -1 for solo tourists/workers without household
  readonly companionId: number;       // Deterministic friend/partner citizenId, or -1
  readonly homeBuildingId: number;    // -1 for transient visitors entering via transit/curb
  readonly workBuildingId: number;    // Workplace or school buildingId, or -1
  readonly favoriteDestIds: readonly number[]; // 2–3 pre-seeded preferred shops/cafés/parks
  readonly scheduleOffsetH: number;   // Deterministic per-citizen stagger in [-0.65, +0.65] hours
  readonly mobility: MobilityPref;
  readonly hasCarAccess: boolean;
  readonly baseV0: number;            // Immutable preferred walk speed (fixes v0 decay bug!)
  readonly weatherTolerance: number;  // 0..1: likelihood of staying outdoors in light rain

  // --- Lightweight personal needs (0 = satisfied, 1 = urgent; updated in game hours)
  hunger: number;                     // Rises ~0.16 / game-hr; reset by 'eat'
  restNeed: number;                   // Rises ~0.06 / game-hr awake; drops indoors at home
  leisureNeed: number;                // Rises ~0.05 / game-hr; reset by 'park'/'socialize'/'event'
  errandNeed: number;                 // Rises ~0.04 / game-hr; reset by 'shop'/'service'

  // --- Live behavioral state (game-hour timestamps!)
  lod: BehaviorLod;
  currentActivity: ActivityKind;
  currentDestId: number;              // DestinationId (building, park, plaza, stop, event), or -1
  activityStartAbsH: number;
  activityEndAbsH: number;
  nextDecisionAbsH: number;           // Next game hour this citizen needs Strategic/Tactical evaluation
  lastScheduleDay: number;            // Authoritative SimTime.day
  completedBlocksMask: number;        // Bitmask of daily routine slots completed today
  pedId: number;                      // Bound Pedestrian index in PedestrianSystem (or -1 if virtual/indoor-only)
  vehicleId: number;                  // Currently assigned/riding Vehicle id, or -1
}
```

**Why this model avoids over-engineering:** Needs are 4 scalar floats updated analytically via `elapsedGameHours * rate` *only when the citizen is evaluated* (never per-tick for sleeping/indoor citizens). There are no mood graphs, memory logs, or utility neural nets — just deterministic weighted scoring over 4 needs + time-of-day schedule window + weather + active events.

---

### B. Daily Routines & Deterministic Scheduling

Each `(archetype, shift, dayKind)` maps to an ordered static table of `ScheduleBlock` entries defined in **game hours `[0, 24)`**:

```ts
export interface ScheduleBlock {
  readonly id: number;                // Bit index 0..15 for completedBlocksMask
  readonly startH: number;            // Nominal start hour (shifted by citizen.scheduleOffsetH)
  readonly endH: number;              // Nominal end hour
  readonly activity: ActivityKind;    // Primary scheduled activity
  readonly fallback: ActivityKind;    // Used if destination closed/full or rained out
  readonly mandatory: boolean;        // True for work/school/return-home; false for discretionary leisure
  readonly minDurationH: number;      // Minimum stay in game hours
  readonly maxDurationH: number;      // Maximum stay in game hours
}
```

#### Example Archetype Routine Profiles (Staggered per Citizen by `scheduleOffsetH`)

- **Office Worker (Weekday):**
  - `00:00–07:00` Home / Sleep (`LOD 0`)
  - `07:15–08:45` Commute to `workBuildingId` (`mandatory`)
  - `08:45–12:00` Work indoors (`LOD 1`)
  - `12:00–13:30` Lunch window → `eat` (café/restaurant near work) or `park` (fair weather) or stay indoors (heavy rain)
  - `13:30–17:15` Afternoon Work indoors (`LOD 1`)
  - `17:15–19:30` Post-work window → 45% direct commute home; 55% `shop` / `eat` / `socialize` / `event` en route
  - `19:30–22:00` Evening home or local dining/concert (Fri/Sat)
  - `22:00–24:00` Return home & Sleep (`LOD 0`)
- **Shopkeeper / Service Worker:**
  - Early shift (`07:15–15:30`) opens `commercial` venues slightly before shoppers arrive; late shift (`12:00–20:30`) staffs evening dining/retail; 60% work Saturdays, off Sundays/holidays (or shift to market/festival attendance).
- **Student (Weekday vs. Weekend/Holiday):**
  - Weekday: `07:45–08:30` commute/drop-off to `school` → `08:30–14:45` `study` → `14:45–17:30` park/shop/home → `17:30+` home.
  - Weekend/Holiday: No school; late morning family outing (park, market, festival, shops).
- **Shift Worker (`night` shift — hospital/police/fire/industrial):**
  - `20:30–21:15` commute to work → `21:15–05:15` night work → `05:15–06:00` commute home → `06:00–14:00` sleep (`LOD 0`) → `14:00–20:00` afternoon errands/leisure.
- **Tourist / Visitor:**
  - Active `09:30–21:30` (weekends/holidays boosted `+40%`): chains `civic-plaza` → `park` → `cafe`/`restaurant` → `retail` → `concert`/`festival` with shorter dwell times (`0.35–1.0` game hours).

#### Deterministic Edge-Case Handling Rules

| Edge Case | Deterministic Resolution Rule |
| --- | --- |
| **1. Simulation clock jumps forward or backward (`Simulation.setHour`)** | `CityLifeSystem.onTimeJump()` cancels in-flight trips cleanly, resets `completedBlocksMask` for any block starting after the new hour, evaluates each citizen's expected anchor at `afterAbsHour` (home, work, school, or open leisure venue), places them deterministically at that indoor anchor (`LOD 0/1`) with staggered `nextDecisionAbsH ∈ [now, now + 0.25 h]`, and rebuilds `BuildingRegistry` occupancy counts from scratch in O(N) so occupancy conservation is exact. |
| **2. Citizen misses an activity window** | If `nowH >= block.endH - block.minDurationH`, mark the block skipped in `completedBlocksMask` and immediately evaluate the next valid block (never initiate a 0-minute commute at 16:55 for a shift ending at 17:00). |
| **3. Destination unavailable (closed, full, or incident-cordoned)** | `ActivityPlanner` scores top-K (`K = 5`) candidate destinations; if the best is closed/full, picks the next open compatible venue within reach. If all fail, falls back to `block.fallback` (e.g., `eat` → `park` or `home`; `shop` → `browse` or `home`). If a citizen arrives and discovers the venue just closed or filled, they either `wait_outside` (if opening within 0.35 game hours and queue has room) or immediately replan. |
| **4. Weather changes mid-routine** | Rain intensity `> 0.35` cuts outdoor `park`/`socialize`/`browse` `activityEndAbsH` short (`min(end, now + 0.1–0.25 h)`), shifts new leisure weights from outdoor parks/plazas toward indoor `commercial`/`cafe`/`home`, and raises bus/car mode preference. Fair clear weather (`rain === 0 && cloud < 0.5 && daylight > 0.6`) boosts `park` and `plaza` attraction by `1.45×`. |
| **5. City event attracts citizens** | When `EventSystem` enters late `setup` (`progress > 0.2`) or `active`, `DestinationIndex` exposes the event as a high-attraction temporary destination (`market`, `concert`, `festival`). Citizens in discretionary/leisure blocks (or whose `leisureNeed > 0.45`) naturally select the event via the same destination scoring loop — replacing the separate push-only `inviteToEvents()` hack, while still respecting venue capacity (`e.places.length`). |
| **6. Citizen reaches destination late** | Stay duration clamps to `Math.max(minStayFloor, block.endAbsH - nowAbsH)`. If already past `block.endAbsH`, stay briefly (`0.15 h` grace to avoid instant door U-turns) then transition cleanly to the next routine block. |

---

### C. Destination & Activity System

#### Unified `Destination` Abstraction

Every place a citizen can go is indexed in `DestinationIndex` with a stable integer `destId`:

| Destination Kind | Backing World/Sim Entity | Supported Activities | Capacity Source |
| --- | --- | --- | --- |
| `home` | Residential `Building` (`detached`, `terraced`, `apartment`) | `sleep`, `rest_home`, `eat_home` | Assigned residents (`Building.occupants`) |
| `office` | `office`, `highrise`, `civic` | `work`, `visit` (`civic`) | `workers` from `Building.occupants` |
| `industrial` | `industrial` | `work`, `deliver_origin` | `workers` from `Building.occupants` |
| `service_station` | `hospital`, `police`, `fire` | `work` (24/7 shifts), `visit` (`hospital`) | `workers` + visitor slots (`hospital`) |
| `school` | `school` | `study`, `work` (teachers), `dropoff` | Students + staff |
| `shop_retail` | `commercial` (book, florist, hardware, tailor, pharmacy, bike, vinyl, toy, optician, launderette) + mixed-use ground-floor `apartment` | `shop`, `browse`, `work`, `deliver_dest` | Derived from frontage & floors (`6–28` customers) |
| `restaurant_cafe` | `commercial` (`Corner Bakery`, `Bean There Café`, `Noodle Bar`, `Deli & Co.`, `Gelato Lab`) | `eat`, `socialize`, `work`, `deliver_dest` | Derived from footprint (`8–32` diners) |
| `grocery_market` | `commercial` (`Fresh Market`) & temporary `market` `CityEvent` | `shop`, `eat`, `browse`, `work` | Building capacity or `event.places.length` |
| `park` | `park` `Block` (`Seat`s + lawn `Spot`s) | `rest`, `walk`, `socialize`, `recreate` | `seats.length + spots.length * 6` |
| `plaza` | `civic-plaza` `Block` (forecourt around fountain & benches — walkways connected in 8C/8D) | `rest`, `socialize`, `visit`, `wait` | Plaza benches + plaza `Spot`s |
| `transit_stop` | `TrafficNetwork` bus `Slot` (`kind === 'bus'`) | `wait_transit`, `commute` | `StopInfo.places.length` (up to 12 waiting) |
| `event_venue` | Active `CityEvent` (`market`, `concert`, `festival`, `incident` onlooker ring) | `attend`, `shop` (`market`), `watch` (`incident`) | `event.places.length` |

#### Activity Set (`ActivityKind`)
`sleep`, `rest_home`, `commute`, `work`, `study`, `shop`, `browse`, `eat`, `walk_stroll`, `socialize`, `wait`, `rest_outdoor`, `visit`, `attend_event`, `deliver`.

#### Destination Selection Algorithm (Zero-Allocation Bounded Scoring)

When `ActivityPlanner` selects a destination for `(citizen, activity)`:
1. **Anchored activities (`sleep`, `rest_home`, `work`, `study`):** Direct O(1) lookup of `homeBuildingId` or `workBuildingId` (no search).
2. **Discretionary activities (`shop`, `eat`, `rest_outdoor`, `socialize`, `visit`, `attend_event`):**
   - Query `DestinationIndex` spatial buckets around the citizen's current block (radius `150–450 m` depending on activity & mobility) + citizen's `favoriteDestIds` + any active `event_venue` matching the activity.
   - Evaluate up to `MAX_CANDIDATES = 12` deterministic candidates (selected by stride/hash if bucket is larger — guarantees O(1) bounded work even on 14×14!).
   - Score each candidate:
     $$\text{score}(d) = \text{baseAttraction}(d) \times \text{openFactor}(d) \times \text{capacityFactor}(d) \times \text{weatherFactor}(d) \times \text{familiarityBonus}(c, d) \times \frac{1}{1 + (\text{dist} / R_a)^2}$$
     where:
     - `openFactor = 0` if closed (or closing within `minDurationH`), `1` if open.
     - `capacityFactor = clamp(1 - (occupancy + pendingArrivals) / capacity, 0, 1)` (naturally spreads crowds across multiple shops/cafés/parks instead of piling into one!).
     - `weatherFactor`: drops outdoor parks/plazas to `0.15` in rain (`rain > 0.3`), boosts to `1.45` in clear daylight; keeps indoor cafés/shops at `1.15` in rain.
     - `familiarityBonus = 1.6` if `d` is in `citizen.favoriteDestIds` (creates believable repeat habits!).
   - Pick deterministically via softmax/weighted draw using a citizen-scoped `Rng` stream (`hashInt(seed ^ citizenId ^ decisionSeq)`), so one citizen's decision never perturbs another citizen's random numbers!

---

### D. Building Functionality & Occupancy

#### Deriving Functional Metadata Without Perturbing `CityGenerator`

Because `tests/city.test.ts` guards `cityFingerprint(city)` and `CityGenerator.ts` uses sequential RNG draws per lot, **`BuildingProfiles.ts` derives functional metadata purely from existing `Building` fields** (`category`, `name`, `district`, `floors`, `footprint`, `occupants`, `parts` checking for `FacadeStyle.Shopfront` on apartments!) plus a dedicated forked RNG (`new Rng(city.seed).fork('building-profiles')`):

- **Commercial subtype classification (zero ambiguity from `CityGenerator.SHOPS`):**
  - `restaurant_cafe`: `Corner Bakery`, `Bean There Café`, `Noodle Bar`, `Deli & Co.`, `Gelato Lab` (plus ~30% of commercial buildings if custom names appear).
  - `grocery_market`: `Fresh Market`.
  - `shop_retail`: `Bloom Florist`, `Page & Quill Books`, `Hardware Co.`, `Tailor & Thread`, `Pharmacy`, `Bike Works`, `Vinyl Records`, `Toy Box`.
  - `service`: `Opticians`, `Launderette`.
- **Mixed-use apartment detection:** Inspect `b.parts.some(p => p.facade?.style === FacadeStyle.Shopfront)` — directly detects the ground-floor shopfronts already built by `apartment(..., shops: true)` (`Buildings.ts#L217`)! These buildings expose **both** a residential anchor (upper floors) and a `shop_retail`/`restaurant_cafe` visitor destination (ground floor).

#### Operating Hours & Capacities

| Functional Role | Weekday Hours | Weekend / Holiday Hours | Capacity Model | Delivery Demand |
| --- | --- | --- | --- | --- |
| Residential (`detached`/`terraced`/`apartment`) | 24/7 | 24/7 | `residents = assigned` | None (future parcel) |
| Office / High-rise (`office`/`highrise`) | `07:00–19:30` | `09:00–15:00` (20% skeleton staff) | `workers = cap(occupants)` | Low |
| School (`school`) | `07:30–16:30` | Closed (grounds open `09:00–18:00`) | `students + staff` | Low |
| Café / Bakery (`restaurant_cafe`, morning bias) | `06:30–19:00` | `07:30–20:00` | `8–24` visitors + `2–5` staff | Daily morning |
| Restaurant / Bistro (`Noodle Bar`, `Deli & Co.`, `Gelato Lab`) | `11:00–22:30` | `11:00–23:00` | `12–32` visitors + `3–6` staff | Daily morning/midday |
| Retail / Grocery (`shop_retail`, `grocery_market`) | `08:30–20:30` | `09:30–19:30` | `8–28` visitors + `2–6` staff | High (1–2/day) |
| Civic (`civic`) | `08:30–17:30` | Closed (plaza open 24/7) | `workers + 20` visitors | Low |
| Industrial (`industrial`) | `06:00–22:00` (shifts) | `08:00–16:00` (reduced) | `workers` | Truck origin hub |
| Emergency / Hospital (`hospital`/`police`/`fire`) | 24/7 (3 shifts) | 24/7 (3 shifts) | `workers + hospital visitors` | Medical/supply |

#### Lightweight Indoor Population Representation

- Buildings do **not** simulate interior rooms or spawn meshes for indoor citizens.
- `BuildingRegistry` maintains compact typed arrays indexed by `buildingId`:
  - `residentsInside: Uint16Array`, `workersInside: Uint16Array`, `studentsInside: Uint16Array`, `visitorsInside: Uint16Array`, `pendingArrivals: Uint16Array`, `deliveryPending: Uint8Array`, `visitsToday: Uint16Array`.
- Total indoor count `occ(b) = residentsInside[b] + workersInside[b] + studentsInside[b] + visitorsInside[b]` is updated in O(1) on every `enterBuilding()` and `exitBuilding()`, and exposed read-only to `Inspector.ts` so clicking any building shows live occupancy, operating status (`Open` / `Closed`), role, and daily visits.
- **Invariant enforced in tests:** `sum(all buildings indoor counts) + outdoors + ridingBus + ridingCar === totalCitizens`.

---

### E. Pedestrian Behavior & Navigation

`PedestrianSystem` remains the sole owner of 30 Hz walking physics, `PedNetwork` A* routing, spatial-hash avoidance, zebra crossings (`CrosswalkGate`), and `PedestrianView` rendering inputs. Phase 8 cleanly separates **intent** from **locomotion**:

#### Clean Interface Between `CityLifeSystem` and `PedestrianSystem`

```ts
export interface PedestrianCommand {
  citizenId: number;
  companionIds?: readonly number[];   // Optional household/friend group members
  activity: ActivityKind;
  goal: Goal;                         // Extended with 'waitOutside' | 'queueShop' | 'plaza' | 'dropoff'
  maxWaitSimSec?: number;
  preferredMode: 'walk' | 'bus';
}

export interface PedestrianLifecycleSink {
  onEnteredBuilding(citizenId: number, buildingId: number): void;
  onExitedBuilding(citizenId: number, buildingId: number): void;
  onArrivedDestination(citizenId: number, goal: Goal): void;
  onTripAborted(citizenId: number, reason: 'unreachable' | 'bus_timeout' | 'venue_closed' | 'rescued'): void;
}
```

#### Operational Enhancements Reusing Existing `PedestrianSystem` & `PedNetwork`

1. **Operational foundations & `PedNetwork` extensions:**
   - **Zero-allocation `buildHash()` *(Completed in P3)*:** Replaced per-tick `new Int32Array(start.subarray(0, cells))` with a pre-allocated reusable `cellFill: Int32Array` scratch buffer.
   - **Immutable `baseV0` *(Completed in P4)*:** Added `readonly baseV0` on `Pedestrian` so temporary group speed adjustments never permanently decay walking speed.
   - **Connect `civic-plaza` walkways & spots *(Planned in 8B)*:** Extend `PedNetwork` (without altering `CityGenerator`) to synthesize perimeter-to-forecourt walkway links on `block.kind === 'civic-plaza'` blocks so existing plaza benches become valid `Seat`s and `SpotKind = 'plaza'` spots are actually created!
2. **Destination-aware local behaviors:**
   - **Storefront browsing & waiting outside:** When a shop/café is near capacity or about to open, citizens use `doorFoot` + standable frontage offsets (`browse` / `waitOutside`) facing the facade; a bounded storefront queue (max 4–6 slots ordered along the inner walking line, respecting `standable()`) prevents sidewalk blocking.
   - **Crowded sidewalk awareness:** Maintain a lightweight per-edge congestion EMA (`edgeCrowd: Float32Array`, updated every 1 s from the existing spatial hash — zero extra passes). Add a small congestion penalty (`edge.cost + edgeCrowd[e] * 2.5`) inside `PedNetwork.route()` so newly planned walkers gently route around jammed sidewalks and busy event corridors.
   - **Group travel:** Extend existing `Group` mechanics to support both household outings (parent + child to school/park/market) and paired `companionId` social meetups (café/concert/plaza).
   - **Weather-sensitive outdoor behavior:** Reuse `umbrellaShare`, `+18%` rain walking speed, and add rain shelter-seeking (citizens caught in sudden rain > 0.5 while strolling/resting either head to nearest open café/shop or return home early).
   - **Incident onlookers:** Allow up to 4–6 nearby non-busy citizens to pause briefly at `EventSystem.layoutIncident`'s already-computed onlooker `places` outside the cordon tape during `active` incidents!

---

### F. Urban Demand & Traffic Integration

#### Core Rule: One Unified `TrafficSystem` — Zero Duplicate Traffic Simulation

`TrafficSystem` (IDM, signals, junction reservations, curb slots, buses, taxis, trucks, emergency vehicles) and Phase 6 (`VehicleMechanics`, `VehicleDynamics`) are **not duplicated and not mechanically altered**. Instead, Phase 8 introduces a clean, optional **`TrafficDemandGate`** interface mirroring the existing `CrosswalkGate` and `CityLifeGate` pattern:

```ts
export type VehicleTripPurpose =
  | 'commute'
  | 'school_dropoff'
  | 'shop'
  | 'recreation'
  | 'event'
  | 'delivery'
  | 'return_home';

export interface VehicleTripRequest {
  readonly requestId: number;
  readonly purpose: VehicleTripPurpose;
  readonly vehicleKind: 'car' | 'taxi' | 'truck';
  readonly originBuildingId: number;      // Building nearest origin parking/curb
  readonly destBuildingId: number;        // Target building (or -1 if targetBlockId used for park/event)
  readonly targetBlockId: number;         // Enables park/plaza/event parking! (Fixes empty classes.park)
  readonly citizenIds: readonly number[]; // Rider(s) bound to this trip (empty for generic background)
  readonly dropOffOnly: boolean;          // True: short 8–15s curb stop (school drop-off / taxi), then depart
}

export interface TrafficDemandGate {
  /** Poll up to `maxCount` ready citizen/commercial vehicle trip requests for this planning step. */
  pollRequests(maxCount: number, hour: number, weekend: boolean): readonly VehicleTripRequest[];
  /** Called by TrafficSystem when a citizen-bound vehicle parks/dwells at its destination. */
  onTripArrived(requestId: number, vehicleId: number, destBuildingId: number, slotId: number): void;
  /** Called if a request could not find a vehicle, parking slot, or route (citizen falls back to bus/walk). */
  onTripRejected(requestId: number, reason: 'no_vehicle' | 'no_parking' | 'no_route' | 'rescued'): void;
}
```

#### How `TrafficSystem` Integrates `TrafficDemandGate` Safely
1. **Default / Legacy Compatibility:** When `traffic.demandGate === null`, `TrafficSystem.manageTrips()` behaves **100% identically to v0.5.2** (preserving standalone traffic tests and v0.5.2 golden hashes when legacy mode is selected!).
2. **Fleet Cap & Stability Guarantee:** `TrafficSystem` still enforces its own `target` active ceiling (`Math.round(civilian * PEAK_SHARE * density * conditions.demand)`) and curb slot reservation rules (`planTrip` reserves destination slots before pull-out). When `demandGate` is attached:
   - `TrafficSystem.manageTrips()` first drains `demandGate.pollRequests(budget)` (prioritized: deliveries → school drop-off → commuter/shopper/event trips).
   - For each request, `TrafficSystem` finds an available parked vehicle of `vehicleKind` near `originBuildingId` (or nearest free taxi for `'taxi'`), reserves a parking/drop-off slot near `destBuildingId`/`targetBlockId` via existing `findSlots()`, and runs existing `planTrip()` + `tryDepart()`.
   - If the slot or vehicle cannot be allocated, `onTripRejected()` notifies `CityLifeSystem`, which seamlessly switches the citizen to **bus** or **walking** (no stranded citizens, no traffic deadlocks, no unbounded vehicle spawning!).
   - Any remaining fleet deficit up to a low ambient floor (e.g., 25% background pass-through traffic) can still be filled by existing `pickTarget()` so roads never feel artificially empty while citizens are transitioning.
3. **Real Citizen Drivers & Passengers (Replacing Synthetic Staff Where Bound):**
   - When a `car` trip carries `citizenIds`, `callDriver(v)` walks the **actual citizen** (not a synthetic anonymous staff member!) from `originBuildingId` to the curb, boards them (`p.ride = v.id`, hidden while driving), and `driverOut(v, destBuilding)` alights the **actual citizen** at the destination curb to walk into `destBuildingId` (updating `BuildingRegistry` occupancy!).
   - For `dropOffOnly = true` (parent school drop-off or taxi): the vehicle dwells briefly (`8–15 s`, hazard/blinker on), alights the passenger citizen (`student` walks into `school`), and then the vehicle continues to the parent's workplace/home (or next taxi fare).
   - Commercial buildings track `deliveryPending` based on daily visitor volume & opening hours, issuing targeted `truck` `'delivery'` requests to `industrial` depots that reuse the existing `startDelivery` / parcel courier animation!
4. **Public Transport Assessment:**
   - **Already supported:** `TrafficNetwork.buildBusLines` creates Ring and Crosstown bus loops with curb shelters; `PedestrianSystem` already plans bus legs (`planBus`), queues riders (`atStop`), boards/alights (`busArrived`, `busReady`, `BUS_CAPACITY = 40`).
   - **Phase 8 enhancement:** Move mode-choice evaluation (`walk` vs `bus` vs `car` vs `taxi`) into `ActivityPlanner` so citizens consider bus transit for cross-city commutes, shopping, and concert/festival trips, and respect `archetype.mobility` + rain.
   - **Explicitly deferred (not forced into Phase 8):** Multi-line bus transfers, dynamic bus timetables/headway dispatch, trams/metro/rail, and dedicated bus-only lanes.

---

### G. Emergent Urban Behavior Matrix

Every emergent pattern arises from interactions of the modular rules above — zero scripted crowd spawning or visual fakery:

| Urban Phenomenon | Interacting Systems | Emergent Mechanism |
| --- | --- | --- |
| **Morning & evening office-district waves** | `ScheduleEngine` + `BuildingRegistry` + `ActivityPlanner` + `TrafficDemandCoordinator` | `resident_office` citizens (staggered 07:15–08:45) commute from residential blocks to downtown `office`/`highrise` towers by foot, bus, and car; reverse wave at 17:00–18:30. |
| **Midday lunch surge around restaurants & cafés** | `NeedsModel` (`hunger`) + `BuildingProfiles` (`restaurant_cafe`) + `DestinationIndex` | Office/service workers hit lunch block (`12:00–13:30`) with rising `hunger` and select nearby `restaurant_cafe` venues within `150–250 m`; capacity damping spreads spillover to neighboring cafés and park benches. |
| **Fair-weather park & plaza liveliness** | `Environment` (`rain`, `cloud`, `daylight`) + `DestinationIndex` (`weatherFactor`) | Clear sunny weather raises `park` and `civic-plaza` scores `1.45×`; retirees, tourists, lunching workers, and afternoon families populate benches and lawns. |
| **Rain-driven indoor shift & transit/car bump** | `Environment` (`rain`) + `ActivityPlanner` + `TrafficDemandCoordinator` | Rain > 0.35 shortens outdoor park stays, shifts leisure weights from parks to indoor shops/cafés/homes, increases bus/car mode choice, and raises umbrellas (`umbrellaShare`). |
| **Markets, concerts & festivals + local parking pressure** | `EventSystem` + `DestinationIndex` + `TrafficDemandCoordinator` | Open events register as high-attraction temporary venues; nearby residents walk, distant visitors ride buses or request `event` car/taxi trips targeting `event.block`, creating localized curb parking saturation and post-event dispersal waves. |
| **Commercial morning deliveries & busy shopping curb turnover** | `BuildingRegistry` (`deliveryPending`, `visitsToday`) + `TrafficDemandCoordinator` | Active `commercial` shops/restaurants emit morning stock-delivery requests from `industrial` depots and attract midday/evening shopper cars & taxis, generating natural curb turnover. |
| **Quiet nights with realistic skeleton activity** | `ScheduleEngine` (`LOD 0` sleep) + `BuildingRegistry` (`operatingHours`) | Non-24/7 venues close after 20:30–23:00; >90% of residents sleep indoors (`LOD 0`); only night-shift hospital/emergency/industrial workers and late diners/concert-goers remain active. |

---

### H. Park Social Hubs & Public Gathering Events

*(Planned capability — full catalogue, 14-facility capability matrix, 16 participant roles, 12-stage lifecycle, metrics, and 14 deterministic tests are specified in **`docs/phase-8-park-events-design.md`**.)*

Parks and civic plazas serve as **typed social hubs and public event venues** that host both ordinary daily activity (retirees on benches, picnics, casual play) and scheduled or spontaneous gatherings of varying scale (markets, concerts, barbecues, fun runs, outdoor cinema, cultural festivals).

#### Three-Layer Event Representation (Data-Driven, Zero Per-Event Classes)

Rather than implementing bespoke simulation classes for every event type, the architecture separates three distinct layers:

1. **`EventDefinition` *(Static Reusable Template — `EventCatalogue.ts`)*:** Pure immutable configuration describing an event archetype (category, venue/facility requirements, min area, expected/max attendance, setup/teardown durations, target citizen archetypes, reusable activity-zone behavior profile, weather suitability, transport demand profile, dispersal profile, priority, and seeded variation ranges). Covers all 11 event categories without per-event subclasses.
2. **`ScheduledEvent` *(Planned Occurrence — `EventScheduler.ts`)*:** A concrete deterministic calendar booking tying an `EventDefinition` to a specific `venueId` (after venue compatibility evaluation and deterministic fallback), `startAbsH`, `endAbsH`, occurrence class (`recurring`, `special`, or `spontaneous`), venue reservation token, and seeded variation parameters. Driven strictly by the authoritative `ClockView` (`SimTime` + `Calendar`).
3. **`EventInstance` *(Active Runtime State — extending `EventSystem`)*:** The live simulation record created when a `ScheduledEvent` enters `setup`. Tracks current lifecycle stage (`setup → arriving → active → teardown → dispersal → ended / cancelled`), bound `activityZones` (stage viewing, stalls, picnic tables, route waypoints), live attendee/role counts, weather interruptions, and post-event staggered dispersal timers.

#### How Active Event Instances Interact With Existing City-Life Systems

The event system **never creates a second pedestrian simulation, a second traffic simulation, or a duplicate citizen population**. Every event runs strictly through the existing Phase 8 interfaces:

- **With `ParkVenueProfiles` & `DestinationIndex` (8B / 8F):** `ParkVenueProfiles` derives each park/plaza's deterministic facility bitmask (`open_lawn`, `stage`, `amphitheater`, `picnic_tables`, `market_area`, `sports_court`, `playground`, `walking_paths`, `public_seating`, `open_plaza`, `food_stall_area`, `parking_access`, `lighting`, `power_access`), usable area, and physical capacity without modifying `CityGenerator.ts`. When an `EventInstance` enters late `setup` or `active`, `DestinationIndex` registers its temporary `event_venue` destination record (with hard `maxAttendance` capacity and activity-zone slots) and removes it upon `teardown` / `cancelled`.
- **With `CitizenRegistry`, `ScheduleEngine` & `ActivityPlanner` (8C / 8F):** Citizens evaluate active `event_venue` destinations inside the same bounded `ActivityPlanner` scoring loop used for shops, cafés, and parks — weighted by archetype compatibility, discretionary schedule availability, household/companion ties, distance, weather suitability, popularity, competing events, and remaining venue capacity. Accepted citizens receive a lightweight participant role (`attendee`, `family_group`, `market_shopper`, `spectator`, `vendor`, `performer`, etc.) drawn from existing residents/visitors, never spawned outside `CitizenRegistry`.
- **With `PedestrianSystem` (8D / 8F):** Event participation reuses `PedestrianSystem`'s existing locomotion, `PedNetwork` A* routing (through the budgeted `RouteQueue`), group travel, storefront/stall queues, seated/standing audience spots, crowd-aware edge costs, and Behavior LOD 0–3. Reusable behavior profiles (`stage_audience`, `social_picnic`, `market_browse`, `course_event`, `micro_meetup`) issue standard `PedestrianCommand` intents to `PedestrianSystem`, which reports arrival, departure, and abort callbacks back to the `EventInstance`.
- **With `TrafficDemandCoordinator` & `TrafficSystem` (8E / 8F):** Citizens attending distant or large events request `event` car, taxi, or drop-off trips through `TrafficDemandGate` (targeting `targetBlockId` for nearby park/event curb slots) or ride existing bus lines. At `teardown` or weather cancellation, `EventInstance` schedules **staggered dispersal windows** (`0–30 s` per citizen/group) rather than teleporting or clearing crowds instantaneously, keeping A* route queues, sidewalk density, and traffic requests strictly inside Phase 8 budgets.

---

### I. Emergency Response & Incident Simulation Boundaries (Phase 8E.1 Preparation)

*(Roadmap amendment — scheduled between Phase 8E and Phase 8F. Full data schemas and behavioral details will be specified in the dedicated Phase 8E.1 brief; this section defines the architectural seams that Phases 8D and 8E must preserve or expose without implementing emergency logic prematurely.)*

Phase 8E.1 expands the existing emergency fleet (`fire`, `ambulance`, `police` in `TrafficSystem`), responder `crew` agents (`PedestrianSystem`), and `incident` events (`EventSystem`) across five functional pillars:

1. **Fire & Rescue:** Building fire progression, smoke, and damage tied to real `BuildingRegistry` records; fire truck dispatch and operational staging; firefighters deploying hoses and extinguishing fires; post-response building recovery.
2. **Ambulance & Medical Response:** Real outdoor citizen collapse/medical emergencies; ambulance dispatch to live patient coordinates; paramedic on-scene treatment including observable CPR for cardiac emergencies; stabilization and hospital transport (`outdoor → in_vehicle → indoor(hospital) → recovery`).
3. **Police & Pursuit:** Speeding offenders and traffic violations; police dispatch and suspect pursuit; suspect evasion and civilian traffic reactions; police interception and apprehension.
4. **Emergency Traffic Priority:** Coordinated intersection priority and temporary signal preemption (upgrading the current single-axis `sc.preempt` overwrite); traffic yielding and queue propagation; safe opposing-lane bypass and lane return; multi-responder coordination.
5. **Incident Interface:** Dedicated UI **Incident List** showing incident type, severity, location, assigned responders, and live status, paired with a **Locate** action framing the active incident via `CameraController`.

#### Architectural Seams to Preserve / Expose in Phase 8D *(Pedestrian Intelligence & Behavior LOD)*

Phase 8D must **not** implement emergency response systems, but its general-purpose pedestrian architecture should preserve and expose six clean seams:

| Preparation Area | Codebase Touchpoints | Interface Requirement for Phase 8D |
| --- | --- | --- |
| **1. Incapacitation & recovery readiness** | `Pedestrian.ts` (`PedState`, `Goal`), `PedestrianSystem.ts` (`activeOutdoorIds`), `CitizenTypes.ts` | Ensure `PedestrianSystem` can cleanly interrupt any outdoor citizen's route, group, seat, spot, or queue into a stationary outdoor override state and restore them later without corrupting `baseV0`, group links, or `activeOutdoorIds` swap-remove indices. |
| **2. Lifecycle & population conservation** | `PedestrianLifecycleSink`, `CitizenRegistry.checkConservation()`, `BuildingRegistry` | Route every outdoor override, dispersal interrupt, and vehicle boarding/alighting through deterministic lifecycle callbacks so `indoor + outdoor + inVehicle === totalCitizens` (`drift === 0`) remains exact, including future ambulance-to-hospital citizen transfers. |
| **3. Emergency-interaction availability** | `CitizenRegistry` (`pedId === citizen.id`), `PedestrianSystem` | Keep O(1) bidirectional citizen/pedestrian lookup and clear state inspection (free outdoor vs. indoor vs. in-vehicle vs. grouped) so future incidents can deterministically select eligible citizens without breaking bus or group invariants. |
| **4. Spatial queries & target location tracking** | `PedestrianSystem` (`cellStart`, `cellItems`, `cellOf`, `x`, `z`, `pi`, `s`) | Expose lightweight, zero-allocation read-only radius/nearest queries over the existing pedestrian spatial hash and stable world-position accessors usable by both 8D crowd mechanics and 8E.1 responder/patient tracking. |
| **5. Priority-aware routing & crowd behavior** | `PedNetwork.route()` (`edgeCrowd`), `RouteQueue` | Support a simple priority tier in `RouteQueue` (`normal` vs. `high`) and dynamic edge-cost/avoidance penalties in `PedNetwork.route()` so urgent routing and hazard/congestion avoidance reuse the single existing pathfinder. |
| **6. Responder movement through crowds** | `PedestrianSystem.avoid()`, storefront/event queues, `agent === 'crew'` | Ensure sidewalk avoidance and bounded queue bands (`standable()`) let priority walkers/crews pass through crowded areas toward doors or outdoor spots without corner deadlocks or watchdog rescues. |

#### Architectural Seams to Preserve / Expose in Phase 8E *(Urban Economy & Traffic Demand)*

Phase 8E must **not** implement emergency pursuits, opposing-lane bypass, or incident dispatch, but its traffic-demand architecture should preserve three clean seams:

1. **Priority Coexistence in `TrafficDemandGate`:** Civilian commute, taxi, event, and commercial delivery requests polled via `TrafficDemandGate` must remain strictly subordinate to emergency vehicle dispatches and never monopolize `fire`/`police`/`hospital` station bays or emergency drop-off curbs.
2. **Intersection & Signal-Preemption Compatibility:** Keep `TrafficDemandCoordinator` decoupled from low-level intersection arbitration (`SignalController.preempt`, junction priority, `yieldFlag`) so Phase 8E.1 can upgrade multi-responder signal preemption, yielding propagation, and safe opposing-lane bypass cleanly inside `TrafficSystem`.
3. **Curb Reservation & `dropOffOnly` Composability:** Keep `TrafficSystem`'s curb-slot reservation and short `dropOffOnly` dwell primitives general enough for both Phase 8E school/taxi/event drop-offs and Phase 8E.1 ambulance hospital drop-offs / fire-staging curb holds.

> **Strict Guardrail:** Neither Phase 8D nor Phase 8E should introduce emergency-specific classes, fire/medical state machines, or pursuit logic prematurely. Preserve frozen Phase 6 vehicle dynamics, frozen Phase 7A–7D lighting/wet-surface/optics systems, accepted Phase 8C citizen routines, and `{ cityLife: false }` v0.5.2 golden hashes.

---

## 5. Determinism Strategy

1. **Isolated Forked RNG Streams (`src/core/Random.ts`):**
   - Every new module derives an independent stream via `root.fork(label)`:
     - `'building-profiles'` (static building subtype derivation — never touches `CityGenerator` streams)
     - `'citizens'` (population, households, archetypes, home/work/favorites)
     - `'citylife-plan'` (or stateless per-decision hash `hashInt(seed ^ citizenId ^ decisionSeq)` so decision ordering across LOD buckets is completely order-independent!)
   - **Key design win:** Using a stateless deterministic hash `(seed, citizenId, decisionSeq)` for each citizen's tactical choice guarantees that changing one citizen's trip timing never cascades RNG shifts to other citizens.
2. **Single Authoritative Clock:**
   - All schedules, activity durations, operating hours, and daily resets read `SimTime` (`absHour`, `day`, `hour`, `dayOfWeek`) and `Calendar.kind()`.
   - Zero `Math.random()`, zero `Date.now()`, zero `performance.now()` inside simulation logic (timings used strictly for external profiling metrics).
3. **Stable Tie-Breaking:**
   - All candidate lists, spatial buckets, and request queues sort/tie-break by ascending numeric ID (`destId`, `citizenId`, `buildingId`, `requestId`).
4. **Camera-Independent Simulation LOD:**
   - Simulation logic never reads `CameraController` position, frustum, or quality preset. Identical `(seed, config, inputs)` produces identical state hashes at 1×, 4×, 8× speed and across Low/Medium/High/Ultra presets.

---

## 6. Behavior LOD, Performance & Scale Design

### Clarifying Population Terminology

Existing benchmarks measure **total registered residents** vs. **simultaneously active/outdoor citizens**:
- On **8×8 @ 100%**: `1,920` total citizens → `~200` active outdoors in off-peak/evening, `~500` active outdoors at peak lunch/commute.
- On **14×14 @ 100%**: `5,880` total citizens → `~500–1,000+` active outdoors at peak (up to `1,467` in current benchmark).

Phase 8 must remain smooth across all three target active-citizen workloads (**200 normal**, **500 busy**, **1,000 stress**) on both **8×8** and **14×14** grids, over full **24-hour** cycles and multi-hour soaks.

### Deterministic 4-Tier Simulation Behavior LOD

Rather than camera-dependent LOD (which would break determinism), Phase 8 uses **state-based Behavior LOD** combined with **staggered tick slicing**, plus **render-side LOD** in `PedestrianView`:

| LOD Tier | Citizen State | Per-Tick (30 Hz) Work | Planning Cadence | Memory / Pool Impact |
| --- | --- | --- | --- | --- |
| **LOD 0 (`SLEEP_INDOOR`)** | Asleep at home (`22:30–06:30` or night-shift day sleep) | **0 ops/tick** (skipped via active-index list!) | Checked only when `absHour >= nextDecisionAbsH` (bucketed every 15 game min) | Pure `CitizenRecord` (~128 B); **no active `Pedestrian` locomotion** |
| **LOD 1 (`INDOOR_ACTIVE`)** | Working, studying, dining, or shopping indoors | **0 ops/tick** (not in spatial hash, not in outdoor movement loop, not rendered) | Checked on `absHour >= nextDecisionAbsH` via staggered ring slice (1/30th of indoor citizens per tick = 1 Hz scan) | Contributes to `BuildingRegistry` occupancy counter only |
| **LOD 2 (`IN_TRANSIT`)** | Riding inside a bus, car, or taxi (`ride >= 0`) | **0 ops/tick** in pedestrian physics (carried by `TrafficSystem` vehicle) | Event-driven wakeup on `busArrived` / `onTripArrived` | Zero pedestrian spatial-hash or rendering cost |
| **LOD 3 (`OUTDOOR_FULL`)** | Walking, crossing, browsing, queuing, resting, socializing, attending event | Full 30 Hz `PedestrianSystem` movement, spatial-hash avoidance, crossing, animation | Event-driven on arrival/timeout + 0.5 Hz weather/event interrupt check | Active in `activeOutdoorIds` compact list + `PedestrianView` instancing |

**Key algorithmic optimizations eliminating existing bottlenecks:**
1. **Compact `activeOutdoorIds` dense array (`Int32Array`):** Instead of looping over all 2,000–12,000 `peds` three times per tick in `PedestrianSystem.step()` and `buildHash()`, maintain a swap-remove dense list of outdoor indices. At 200–1,000 active citizens, the 30 Hz loop touches *only* 200–1,000 entries regardless of whether 6,000 or 12,000 total citizens are indoors!
2. **Pre-allocated `cellFill: Int32Array` in `PedestrianSystem.buildHash()`:** Eliminates ~760 KB/tick (22.8 MB/s) GC allocation on 14×14, slashing `totalMsMax` spikes from 15.4 ms toward <4 ms.
3. **Budgeted A* Routing Queue (`MAX_ROUTES_PER_TICK = 12` on 8×8, `20` on 14×14):** Even if 80 office workers finish work in the same 5-minute window, their `PedNetwork.route()` calls are spread smoothly across 4–6 ticks (~0.15 s real time), eliminating rush-hour frame-time spikes.
4. **Zero-allocation scratch buffers in `ActivityPlanner`:** Pre-allocated candidate score arrays (`candIds: Int32Array(16)`, `candScores: Float64Array(16)`) reused across all citizen decisions.
5. **Render-side LOD (strictly in `PedestrianView`, optional future enhancement):** Distant outdoor pedestrians (>180 m from camera) already draw in 3 instanced calls total; if needed on Low preset, contact-shadow blobs can be distance-culled without affecting simulation.

### Measured Baseline vs. Proposed Phase 8 Performance Budgets

> **Distinction:** "Measured Baseline" comes directly from `bench/results/pedestrians.json` and `bench/results/soak.json` (Node v26 / Chrome M1 Pro). "Phase 8 Target Budget" represents hard acceptance gates for Phases 8B–8F.

| Workload Scenario | Active Citizens (Outdoors) | Grid | Measured Baseline Total Sim Avg / p95 (ms/tick) | Proposed Phase 8 CityLife Overhead Budget (ms/tick) | Proposed Phase 8 Total Sim Avg / p95 / p99 (ms/tick) | Proposed Heap Delta vs. Baseline |
| --- | ---: | --- | :---: | :---: | :---: | :---: |
| **Normal city** (day/evening, clear) | ~200 | 8×8 | 0.355–0.498 / 0.431–0.755 | ≤ 0.15 avg / ≤ 0.35 p95 | **≤ 0.70 / ≤ 1.10 / ≤ 1.80** | ≤ +4 MB |
| **Busy city** (rush/lunch peak) | ~500 | 8×8 | 0.498 / 0.755 *(502 out)* | ≤ 0.25 avg / ≤ 0.55 p95 | **≤ 0.90 / ≤ 1.40 / ≤ 2.40** | ≤ +6 MB |
| **Stress scenario** (rush + events) | ~1,000 | 8×8 | ~0.85 est. *(1,569 out = 1.176)* | ≤ 0.40 avg / ≤ 0.85 p95 | **≤ 1.45 / ≤ 2.20 / ≤ 3.60** | ≤ +10 MB |
| **Large city normal/busy** | 500–1,000 | 14×14 | 1.603 / 2.260 *(1,467 out)* | ≤ 0.45 avg / ≤ 0.95 p95 | **≤ 1.90 / ≤ 2.80 / ≤ 4.50** | ≤ +14 MB |
| **Large city event stress** | 1,000–2,000 | 14×14 | 2.478 / 3.235 *(2,426 out)* | ≤ 0.65 avg / ≤ 1.30 p95 | **≤ 2.90 / ≤ 4.20 / ≤ 6.50** | ≤ +20 MB |
| **24-hour / multi-day soak** | Variable (night trough → rush) | 8×8 & 14×14 | 0.32–2.00 avg; `0/0` rescues | Zero monotonic drift | **≤ 5% tick drift over 24–72 game hrs; 0 NaN; ≤ 2 ped / ≤ 1 trf rescues** | Flat steady-state heap (±5% after warmup) |

*(Note: With the `buildHash()` zero-allocation fix + `activeOutdoorIds` dense iteration, operational pedestrian cost on 14×14 is expected to **decrease** enough to offset most of the Strategic/Tactical CityLife planning cost!)*

---

## 7. Key Architectural Decisions & Unresolved Questions

### Summary of Key Decisions Made
1. **Extend, do not replace, `PedestrianSystem` and `TrafficSystem`:** Keep 30 Hz operational physics and Phase 6 dynamics intact; extract high-level citizen planning into `src/simulation/citylife/`.
2. **Derive building functional profiles post-generation:** Preserves `cityFingerprint(city)` and `CityGenerator` determinism while unlocking café/restaurant/retail/grocery/mixed-use semantics from existing `Building.name` and `FacadeStyle.Shopfront` parts.
3. **Game-hour authoritative scheduling:** Move all schedules, durations, and operating hours to `SimTime.absHour` so Day Length (`timeScale`) and `setHour()` jumps behave consistently.
4. **State-based deterministic Behavior LOD:** `LOD 0`–`LOD 3` + dense `activeOutdoorIds` + budgeted A* queue achieves large-city scaling with zero camera coupling.
5. **Bounded `TrafficDemandGate`:** Citizen cars, school drop-offs, taxis, and shop deliveries feed into the existing `TrafficSystem` fleet and slot reservation model with graceful fallback to bus/walk.

### Unresolved Questions Requiring Approval Before Phase 8B
1. **Q1 — v0.5.2 Golden Hash Policy (`tests/vehicle-dynamics.test.ts`) *(Resolved in P1)*:**
   - Implemented Option A in Phase 8 Foundation: `tests/vehicle-dynamics.test.ts` runs explicitly with `{ cityLife: false }` so v0.5.2 hashes remain frozen forever, while `tests/phase8-foundation.test.ts` isolates the future `{ cityLife: true }` contract.
2. **Q2 — Population Cap vs. Density Scaling:**
   - Currently `population = 1` produces `30 × blocks` total residents (`1,920` on 8×8, `5,880` on 14×14), yielding ~200–500 outdoors on 8×8 and ~1,400 outdoors on 14×14. Should Phase 8 preserve `30 × blocks × population` (with ~15–25% peak outdoor share) or bind total population directly to sum of `Building.occupants` (housing capacity)? *(Recommendation: Bind residential citizens proportionally to housing capacity, normalized so 8×8 @ 100% stays near ~1,800–2,000 total / 200–500 peak active outdoors.)*
3. **Q3 — Tourist / External Visitor Entry Points:**
   - The diorama sits on a finite tabletop plinth (`baseBounds`) with closed perimeter roads (no off-map highway portals). Should tourists spawn/despawn at existing **central bus stops / downtown towers / civic plaza** (zero road-edge teleportation artifacts), or at perimeter road endpoints? *(Recommendation: Spawn/retire tourists cleanly through downtown/hotel-like highrises and bus stops so nobody pops in/out at the diorama edge.)*
4. **Q4 — UI / Inspector Scope in Phase 8:**
   - Should Phase 8 include lightweight read-only Inspector upgrades (live building occupancy, open/closed status, role, daily visits) and optional citizen click-inspection, or defer citizen click-picking to a later UI polish pass? *(Recommendation: Include read-only building live occupancy in `Inspector.ts` in Phase 8B/8C; defer individual citizen picking/following UI to post-8F.)*
5. **Q5 — Roadmap Ordering (8B vs. 8C):**
   - Should we adopt our recommended swap — building **Building Functionality & Destination Registry** first (so citizens can immediately bind to typed cafés/shops/offices/plazas with zero throwaway stubs), followed by **Citizens & Daily Routines** — or strictly keep the original 8B → 8C order with a minimal static building stub in 8B? *(Both options are detailed in `docs/phase-8-roadmap.md`.)*
6. **Q6 — Park Events Policy Decisions *(Approved in Phase 8B)*:**
   - **Cultural calendar:** Neutral default calendar (`'neutral'`); optional opt-in Muslim cultural pack (`'muslim'`: Ramadan activities, Ramadan bazaars, Eid al-Fitr gatherings, Eid al-Adha community activities); no Christian-specific pack; no full event scheduler in 8B.
   - **Event props:** Reuse existing `EventView.ts` / `EventPropKind` instanced primitives (`stall`, `stage`, `speaker`, `lightpole`, `cone`, `barrier`, `tape`); no parallel event-prop renderer.
   - **School grounds:** Eligible outdoor sports/play grounds may open for community use on weekends and holidays under explicit availability policy (`evaluateSchoolGroundsAvailability`), while school building interiors remain strictly restricted.
