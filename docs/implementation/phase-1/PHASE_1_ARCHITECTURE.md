# Phase 1 architecture: the living district (Deliverable A)

**Status:** Accepted scope. This version implements the owner's acceptance of the Phase 1 scope
review ([PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md), decisions D1–D12, 2026-12-24). The
ADR status of each decision is in [PHASE_1_DECISIONS.md](PHASE_1_DECISIONS.md). ADR-001…029 keep
their status (Proposed); this document says which parts of them Phase 1 builds.
**Baseline:** `v3-development` with Phase 0 and PR 0 merged.
**Authority:** `docs/architecture/ARCHITECTURE.md` stays authoritative. Where Phase 1 needs
something it does not say, or says differently, the difference is listed in §14 and decided in an
ADR. Nothing is silently overridden.

---

## 1. What Phase 1 is

**A living district.** About 100 citizens in about 40 households live in one small, hand-authored
district of roughly 1.8 × 0.4 km. It has:

- homes, one school, two offices, three shops and a café;
- a pedestrian network and one timetabled bus route.

**Each citizen:**

- plans a day from its obligations (sleep, work or school);
- decides meals, shopping and free time when they come up;
- chooses where to go and how, on foot or by bus;
- travels through real journeys owned by mobility;
- is admitted by facilities with capacities and opening hours;
- earns and spends money through double-entry postings, and comes home.

Weekdays and weekends differ.

**The run** is deterministic, can be saved at any instant, runs headless and in the browser
worker, and is visible on a 2D debug map with an inspector and follow.

**What it proves:**

| Mechanism | Where Phase 1 proves it |
| --- | --- |
| Single-owner state with queries, requests and messages (ADR-011, ADR-032) | citizens ↔ facilities ↔ mobility ↔ economy, under the ownership audit |
| The two-phase location hand-over (ARCHITECTURE §7.3) | every trip: facility → journey → facility, with conservation checked |
| Agenda + utility + HFSM at DES cost (ADR-012, ADR-006) | ~15 decision points per citizen per day; no per-step citizen updates |
| One Journey/Leg model (ADR-014) | walk, wait and ride legs in one journey |
| Shared resources with contention | bus capacity and denied boarding; shop and school capacity; opening hours |
| Money coupled to behaviour (ADR-029) | wages, purchases and household budgets that change choices |
| Immutable world + mutable domain state (ARCHITECTURE §8) | the world is hashed, regenerated and verified on load |
| Determinism, snapshots, replay (ADR-008/009/023) | real domain state saved mid-journey and mid-ride |
| Simulation/presentation separation | frames with entity sections; a renderer that can be restarted without changing the hash |

**Not in Phase 1.** Each item is left out deliberately (§3.2):

- procedural generation, and scale beyond the district;
- cars;
- micro simulation;
- rail and multi-route transit;
- city events;
- social commitments;
- holidays;
- Three.js visuals.

**Roadmap.** Phase 1 re-sequences the roadmap: world generation moves to Phase 2 (ADR-030).

---

## 2. What Phase 0 provides, and the gaps Phase 1 closes

### 2.1 Reused as is

| Phase 0 capability | Phase 1 use |
| --- | --- |
| Next-event advance loop | All Phase 1 activity is DES. No micro participant is registered, so no 100 ms step runs. |
| DES scheduler (`(time, order, seq)`, reschedule, recurring series) | One pending wake-up per citizen; bus stop events; facility opening and closing; payroll. |
| Keyed RNG (`rand`) | Choices keyed by `(stream, citizen handle, day·64 + slot)`. |
| `dmath` | `exp` for softmax and response curves. |
| SoA tables, arenas, generational handles | Every domain store. |
| Message bus | `journeyArrived`, `JourneyDisrupted`, `FacilityClosed`. |
| Command queue and log | `setFacilityOpen`; replay. |
| State hashing, minute hashes, `hashDetail` | Determinism checks on real domains. |
| CSSNAP snapshots, all-or-nothing restore | Save and load of every domain store. |
| Ownership audit (D7) | Extended with request scopes and the read-only context (ADR-032). |
| Closed kind registries | Each domain declares its kinds. |
| Data-pack loader, pack hash | The `packs/core` pack; section schemas owned by consuming packages. |
| `ClockView.dayKind` (weekday or weekend) | Day templates, opening hours and timetables by day kind. |
| Pacer, `WorkerHost`, `WorkerClient`, `NodeHost` | Unchanged; the worker runs the city modules instead of the shell domain. |
| Headless `run`, `verify`, `bench`, `probe`; determinism-diff; Chrome harness | Extended to the district in PR 14. |
| Dependency rules | Already declare `world`, `worldgen`, the domains and `presentation`. |

### 2.2 Gaps closed in Phase 1

| # | Gap | Closed by |
| --- | --- | --- |
| G1 | No world lifecycle: domains get no world, and restore refuses a non-zero `worldHash` | ADR-031, PR 3 |
| G2 | The audit reports a legitimate cross-domain request as an `OwnershipViolation` | ADR-032, PR 1 |
| G3 | No port mechanism in `DomainModule` | ADR-032, PR 1 |
| G4 | Client queries are a fixed host list | ADR-036, PR 12 |
| G5 | Frames carry a header only | ADR-036, PR 12 |
| G6 | NaN in hashed f64 columns was CPU-dependent | PR 0 (merged) |
| G7 | `worldgen` may not import `data` | ADR-031, PR 3 |
| G8 | Handles reuse slots after free | ADR-033 (revised): no Phase 1 long-lived row is ever freed; invariant |

---

## 3. Scope

### 3.1 In Phase 1

| Area | Included |
| --- | --- |
| **World** | An immutable world built from the authored `district` template: <ul><li>a pedestrian graph (CSR, node positions, edge lengths);</li><li>facilities with type, footprint, entrances and capacity per role;</li><li>one bus route as a polyline with stops.</li></ul>Also validation and a hash. No replicas, generation RNG or spatial indexes. |
| **Facilities** | <ul><li>Data-defined types: activities offered, capacity per role, opening hours by day kind.</li><li>Occupancy by role and admission with refusal reasons.</li><li>Scheduled opening and closing.</li><li>`setFacilityOpen`.</li></ul> |
| **Economy core** | <ul><li>Accounts: household, business and one external account.</li><li>Double-entry postings in integer cents, and starting balances.</li><li>Positions from staff capacity, weekly payroll.</li><li>Fixed prices, and purchases that refuse only for insufficient funds.</li></ul> |
| **Citizens** | <ul><li>Households placed from templates, persons aged 11+, school seats and jobs.</li><li>Hunger as a fixed-point need, household supplies, and one wake-up per citizen.</li><li>A daily agenda of obligations, utility choice at decision points, and an execution HFSM.</li><li>Reactions to refusals and denied boarding.</li><li>The last decision kept for the followed citizen.</li></ul> |
| **Mobility** | Meso only: <ul><li>walk legs routed by Dijkstra;</li><li>one bus route with a headway timetable, fixed fleet, fixed dwell, FIFO stop queues, capacity, boarding and alighting;</li><li>wait and ride legs, and a walk or walk+bus option per trip;</li><li>positions for frames.</li></ul> |
| **Host and protocol** | <ul><li>Read and request ports, request scopes and the read-only context.</li><li>The world lifecycle.</li><li>Three inspector queries.</li><li>Frame entity sections.</li><li>A one-time map-geometry copy.</li></ul> |
| **Presentation** | `packages/presentation` with a frame buffer, interpolation and a Canvas 2D debug map. `apps/web` shows the map, clock, inspector and follow. |
| **Tooling** | <ul><li>TypeScript scenario tests.</li><li>`run`/`verify` and Chrome equivalence on the district.</li><li>The `g1s` suite at district size.</li></ul> |

### 3.2 Deferred, and where each item goes

| Deferred | Why it is safe to defer | Goes to |
| --- | --- | --- |
| Procedural generation; the replicator; 1k/10k presets and gates | Generation produces no behaviour; scale needs a real larger world | World-generation phase |
| `environment` domain (holidays, `DayStarted`, daylight) | Weekday and weekend come from the clock; nothing renders daylight | The phase that first needs holidays or daylight |
| Persistent `uid` | No Phase 1 long-lived row is freed, so handles are stable | When citizens can be freed (births, deaths, migration) |
| Policy seam for learned policies; habits; flexible-window agenda planning | The utility is a pure function and can be replaced later; simple agenda first | When needed by behaviour |
| Capability modules and registry; staffed opening | All Phase 1 facility kinds behave alike | When a capability needs its own behaviour |
| Cars, parking, congestion; micro simulation; A*/ALT | No cars in Phase 1; the district graph is small | Mobility-core phase |
| Bus blocks, depot, delay propagation, dwell formula; transfers; `noService`; RAPTOR | One route on free roads, on schedule | Mobility-core and public-transport phases |
| Walk-time cache | Dijkstra on the district is microseconds | When routing shows in profiles |
| Ledger summaries and compaction; attendance; stock, freight, rent, fares | Not needed for wages-in, purchases-out | Economy phase |
| World serialization; main-thread `WorldView`; facility change tracking; Three.js | The debug map needs geometry only | Presentation phase |
| Children under 11, escort, commitments (ADR-028) | Need party journeys | Citizens phase |
| City events, impositions, emergency, weather | No event model yet | Events phase |
| JSON scenario runner; `inspect` CLI commands | TypeScript tests and the inspector cover them | Not planned |

---

## 4. System overview

```mermaid
flowchart LR
  subgraph Main["Browser main thread"]
    WEB["apps/web\n(clock, controls, inspector)"]
    PRES["presentation\nframe buffer · interpolation ·\ndebug map (Canvas 2D)"]
    CLIENT["WorkerClient"]
    WEB --> PRES
    WEB --> CLIENT
  end
  subgraph Worker["Simulation worker (one thread)"]
    HOST["sim-host\nadvance loop · ports & request scopes ·\nworld lifecycle · queries · frames · save/load"]
    subgraph Domains["Domains (Phase 1)"]
      FAC["facilities"]
      ECO["economy"]
      CIT["citizens"]
      MOB["mobility (meso)"]
    end
    WG["worldgen\n(district builder)"]
    W["world\n(WorldView)"]
    K["kernel · contracts · data"]
    HOST --> Domains
    HOST --> WG --> W
    Domains --> W
    Domains --> K
  end
  CLIENT <-- "commands, queries ⇄\nframes, query results,\nmap geometry (once)" --> HOST
  subgraph Node["apps/headless"]
    CLI["run · verify · probe · bench"] --> HOST2["sim-host (same code)"]
  end
```

- **One thread.** A single simulation thread mutates all state (ADR-027).
- **Composition root.** `sim-host`:
  - builds the world;
  - constructs the domains in dependency order and wires their ports;
  - is the only code that calls the advance loop.
- **Presentation imports.** `presentation` imports only `protocol`. It never imports a domain or
  `world`; it receives map geometry as plain data.

---

## 5. Domain boundaries and data ownership

### 5.1 Ownership matrix

| State | Owner | Stores | Other writers |
| --- | --- | --- | --- |
| District geometry, pedestrian graph, facility definitions, bus route | `world` (immutable) | private typed arrays behind `WorldView` (not kernel stores) | none |
| Facility runtime: open state, occupancy by role | `facilities` | `facilityState`, `occupant` | request ports `requestEntry`, `leave` |
| Accounts, postings, positions | `economy` | `account`, `posting`, `position` | request ports `openHousehold`, `purchase`, `hire` |
| Citizens, households, needs, agenda, HFSM state | `citizens` | `citizen`, `household` | none |
| Journeys with their current leg, buses, stop queues, riders | `mobility` | `journey`, `vehicle`, `stopQueue`, `rider` | request ports `start`, `enter`, `chooseWait`, `walkInstead` |
| Clock, scheduler, command log, world hash | `sim-host`/`kernel` | kernel objects | none |

**Rows that are never freed.** In Phase 1, these tables are never freed:

- `citizen`, `household`;
- `account`, `position`;
- `vehicle`;
- `facilityState`.

A debug invariant checks this, so their handles are stable identifiers (ADR-033 as revised).

### 5.2 Domain responsibilities, ports and messages

**How domains interact.**

- **Ports file.** Each domain declares its ports in `src/ports.ts`, the only file another domain may
  import (`domain-ports-only`).
- **Registration.** Each domain registers its ports with `exposePorts({ read, request })`.
- **Request ports** run in the owner's request scope (ADR-032).
- **Read ports** run in the read-only context: they cannot call request ports, and the kernel
  write path refuses any write while it is active.

**`world` (no state).**

- **Contents:**
  - the pedestrian graph in CSR form (node positions, edge lengths);
  - facilities (`typeId`, footprint polygon, entrances to pedestrian nodes, capacity per role);
  - the bus route (a polyline, and stops at pedestrian nodes with their distance along the
    route).
- **Construction.** `WorldParts` is the construction input. `createWorld(parts)` copies every
  array into private storage, then validates and hashes the copy. It returns a `WorldView`, an
  opaque class with read-only scalar accessors and neighbour iteration.
- **Immutability.** No public member returns a backing array. Tests re-hash the world at the end of
  runs.
- **Validation and hash.** `createWorld` validates and returns every issue it finds. `WorldView.hash` is
  computed at creation, and `computeHash()` recomputes it for integrity checks.

**`worldgen` (no state).** `buildDistrict(district, types) → Result<WorldView, WorldIssue[]>` translates
the authored JSON template (the `district` section, schema owned here) into `WorldParts`. It uses no
replicas and no RNG.

**`facilities` (order 30).**

- **Types from data:** each type lists its activities, capacity per role (`staff`, `visitor`,
  `resident`, `student`) and opening hours by day kind.
- **Events:** opening and closing per facility.
- **Read ports:**
  - `placesFor(activity)`, the facilities that offer it to visitors, in index order;
  - `isOpen`;
  - `occupancy`;
  - `placeOf(traveller)`, the facility they are in, if any.
- **Request ports:**
  - `requestEntry(citizen, facility, activity)`, which returns `admitted`, `closed`, `full` or
    `notEligible`; the facility type gives the role for each activity;
  - `leave`.
- **Message:** `FacilityClosed{facility}`, after which occupants leave.
- **Command:** `setFacilityOpen{facility, open}`.

**`economy` (order 40, imports no domain).**

- **Accounts:** households, businesses (non-residential facilities) and one external account.
- **Read ports:**
  - `balance`;
  - `discretionaryBudget(household)`, the balance minus a reserve;
  - `price(activity)`;
  - `positionOf(citizen)`.
- **Request ports:**
  - `openHousehold(household, savings)`;
  - `purchase(household, facility, activity)`, which returns `paid` or `insufficientFunds`;
  - `hire(citizen, household, facility)`, which returns `hired` or `noVacancy`.
- **Init:** positions are created at `init` from the world's staff capacities. The economy reads
  the world, never the facilities domain.
- **Payroll:** weekly, from business to household. The external account covers what a business cannot
  pay, which for offices and the school is everything.

**`citizens` (order 50).**

- Owns the population, needs, agenda, decisions and execution (§6).
- Consumes the `facilities`, `economy` and `mobility` ports.
- Subscribes to `journeyArrived`, `JourneyDisrupted` and `FacilityClosed`.

**`mobility` (order 60).**

- **Read ports:**
  - `walkTime(from, to)`; the walk+bus+walk option is added in PR 10;
  - `positionOf`;
  - `vehicleState`.
- **Request ports:**
  - `start(traveller, to)`, which calls `facilities.leave` inside its own request scope (the
    hand-over); the way to travel is added with the bus;
  - `enter(traveller, activity)`, which calls `facilities.requestEntry` on arrival and ends the journey if
    admitted;
  - `chooseWait`, `walkInstead`, the reactions to denied boarding.
- **Messages:**
  - `journeyArrived{traveller, facility}`;
  - `JourneyDisrupted{journey, cause: deniedBoarding}`.

### 5.3 Dependencies

```mermaid
flowchart TB
  CIT["citizens"] --> MOB["mobility"]
  CIT --> FAC["facilities"]
  CIT --> ECO["economy"]
  MOB --> FAC
  FAC & ECO & CIT & MOB --> W["world"]
  WG["worldgen"] --> W
  WG --> D["data"]
  W --> K["kernel"]
  HOST["sim-host"] --> CIT & MOB & FAC & ECO & WG
  PRES["presentation"] --> P["protocol"]
```

Every arrow already exists in `.dependency-cruiser.cjs` except `worldgen → data` (G7, ADR-031; added in
PR 3). PR 4 also lets `contracts` import types from `data` and `world`, because the domain contract
mentions them ([PR_4_PLAN.md](PR_4_PLAN.md) §4).
`mobility → economy` stays allowed but is unused, because fares are deferred. No rule changes for
`environment`, which is simply not built.

---

## 6. Citizen decision architecture

### 6.1 Approach

ADR-012 stands: agenda + utility + HFSM. It was re-examined against the DES kernel:

- Behaviour trees need ticking.
- GOAP needs a search per decision.
- An agenda of day templates is already a one-level HTN.

Phase 1 builds only what this behaviour uses.

| # | Layer | Phase 1 form |
| --- | --- | --- |
| 1 | Needs | Hunger only: a fixed-point i32 (0 to 10⁹) with an integer rate per millisecond set by the current activity (data). Household supplies are whole portions, not a need. `n(t) = clamp(n0 + rate·(t − t0))`; the time to reach a threshold is computed exactly by integer ceil division. |
| 2 | Agenda | Planned once a day, at 03:00. It holds the sleep window and the obligation (work shift or school hours), taken from the day template for the citizen's life stage and day kind. Departure = obligation start − travel estimate. Meals and free time are not pre-planned. |
| 3 | Decision | A utility function in `citizens`. Candidates (activity, place) lose points for the walk and the price, with weights from data; closed, full and unaffordable places are left out; softmax uses `dmath.exp`; the sample is keyed by `(citizen handle, day·64 + slot)`; the candidates have a fixed order (own food, then facility index). |
| 4 | Decision points | The next activity when an item ends or a need turns urgent; the place for an activity; the mode for a trip; a refusal; denied boarding. |
| 5 | Execution | The stored state is the activity, where `walk` is the journey. Deciding and entering take no time, so they are not stored. One function decides what comes next ([PR_9_PLAN.md](PR_9_PLAN.md) §3). |
| 6 | Scheduling | **Exactly one pending wake-up per citizen**, holding a reason code. On every change it is rescheduled to `min(activity end, earliest need-threshold crossing, next obligation departure)`. |

**What is not built:**

- a policy interface for learned policies;
- habits;
- flexible windows filled by projected needs;
- feasibility rescheduling;
- a reusable trace component.

The inspector shows the followed citizen's last decision (candidates and scores) from a side
channel that never affects the state hash.

### 6.2 Decision triggers

| Trigger | Mechanism |
| --- | --- |
| Activity end, obligation departure, need crossing a threshold | wake-up |
| Journey arrived | `journeyArrived` message |
| Entry refused | return value of `mobility.enter` |
| Denied boarding | `JourneyDisrupted` message |
| Facility closed while inside | `FacilityClosed` message |
| New day | the citizen's own planning wake-up at 03:00 |

---

## 7. Flows

### 7.1 A commute (hand-over and admission)

```mermaid
sequenceDiagram
  participant S as scheduler
  participant C as citizens
  participant M as mobility
  participant F as facilities
  S->>C: wake(citizen) at departure time
  C->>M: options(home, office, now) [read port]
  M-->>C: [walk 22 min, walk+bus+walk 14 min]
  C->>C: utility choice (keyed draw)
  C->>M: start(citizen, option) [request scope: mobility]
  M->>F: leave(citizen, home) [request scope: facilities]
  M-->>C: journey
  Note over M: walk leg = one DES event at its end; position interpolated for frames
  M--)C: journeyArrived{citizen, office}
  C->>M: enter(citizen, work) [request scope: mobility]
  M->>F: requestEntry(citizen, office, work) [request scope: facilities]
  F-->>M: admitted
  M-->>C: admitted, and the journey is over
```

**Ownership never lapses:**

- During `start`, the citizen moves from facility occupancy to the journey inside one request.
- On arrival, it stays in the journey until `enter` returns `admitted`.
- If entry is refused, the citizen decides at once: another place, or home. Mobility starts the
  next journey from the entrance.

### 7.2 A bus ride

- **Waiting.** The walk leg to the stop ends, and the traveller joins the stop's FIFO queue (a
  `wait` leg).
- **At each stop**, the bus arrives at its scheduled time (headway timetable, fixed dwell, so it is
  always on schedule). Then:
  1. riders for this stop alight, in manifest order;
  2. the queue boards in FIFO order, up to capacity;
  3. those left behind get `JourneyDisrupted{deniedBoarding}`, and the citizen calls
     `chooseWait` or `walkInstead`.
- **Departure.** The bus departs after the fixed dwell, and its next stop arrival is the scheduled
  time.
- **Fleet.** A fixed fleet loops the route. Trips are assigned to buses in order.

### 7.3 Money

- **Grocery shopping.** On entering a shop, the citizen calls `economy.purchase`. The posting goes
  from the household to the business, and the household's supplies are restored (the supplies are
  citizens state).
- **Eating out** works the same way.
- **Payroll.** Weekly payroll posts business → household.
- **Budgets.** The utility reads `discretionaryBudget`, so short budgets change choices: eat at
  home, buy less.

---

## 8. Time and fidelity

- **Game time.** One honest game time (ADR-005), in integer ms. Speed changes only pacing.
- **Whole seconds.** Durations computed from floats are rounded with one rule,
  `ceilSeconds(x)`, so walking times and planned times are whole seconds. The moment a need reaches a
  limit is exact to the millisecond.
- **Daily structure:**
  - planning at 03:00;
  - facilities open and close by their hours;
  - payroll weekly;
  - no daily compaction.
- **Positions.** Meso legs store their start time, duration and path endpoints. Positions are
  interpolated when frames are published.
- **Travel-time estimates for planning and options:**
  - walk time is Dijkstra on the pedestrian graph;
  - the bus option adds walk to the stop + half the headway + scheduled run time + walk from the
    stop.

  There is no cache: the district graph has a few hundred nodes.
- **Fidelity.** Phase 1 is canonical and all-meso. Micro walking later changes how a walk leg is
  executed, not how citizens decide.

---

## 9. Simulation lifecycle

```mermaid
flowchart TB
  A["SimConfig + data packs\n(validated, hashed)"] --> B["worldgen.buildDistrict(template)"]
  B --> C["world.validate + world.hash → worldHash"]
  C --> D["sim-host: construct modules in requires order\nfacilities → economy → mobility → citizens"]
  D --> E["register(): stores, kinds, ports, queries, frame sections; seal registries"]
  E --> F{"fresh or restore?"}
  F -->|fresh| G["init() per domain inside audit.run(domain):\npositions (economy), facility state,\nhouseholds and hiring (citizens), fleet (mobility)"]
  F -->|restore| H["rebuild world, verify worldHash = header,\nrestore stores all-or-nothing"]
  G --> R["run"]
  H --> R
  R --> S["save: stores + kernel chunks, header.worldHash ≠ 0"]
```

- **Initialization is not a cross-domain request.** Each `init` builds its own domain's state
  inside `audit.run(domain)`, so it may write only its own stores. It may call other domains'
  read ports and request ports like any handler, and gains no extra authority.
- **Construction order** follows `requires`: `mobility` comes before `citizens`, because citizens
  requires it. Same-time event order classes (30–60) are separate from construction order.
- **Order.** Economy creates positions before citizens hire into them through `economy.hire`, a
  request port.
- **Restore** never re-runs initialization. The world is rebuilt, and its hash must equal the
  header's, or restore fails with `incompatible`.

---

## 10. Size and cost at district scale [E]

- **Events.** About 25–40 per citizen per day (wake-ups, walk legs, bus waits and rides,
  messages), about 4,000 per game day at 100 citizens. The bus adds about 2 events per stop per
  trip.
- **Decisions.** At ~15 per citizen-day and ≤ 40 µs each [E], decisions cost ≤ 60 ms per game day
  at 100 citizens.
- **Memory.** About 0.6 KB of store data per citizen, including agenda rows. The posting table
  grows about 500 rows a day.
- **Basis.** The Phase 0 toy day ran 1.59 M events in 3.56 s on the M1 Pro (≈ 2.2 µs per event),
  so the district is far inside the `g1s` gates. [E] values become [M] in PR 14.
- **Larger scales.** 1k/10k, routing cost on large graphs and congestion are gates of later phases
  (scope review D2).

---

## 11. Integration with Phase 0

| Package | Change |
| --- | --- |
| `kernel` | PR 0 (merged): NaN canonicalization, `-0` rejected in commands. PR 1: `OwnershipAudit` request scopes; the read-only context and write-path guards on owner `Table`/`Arena`; `ReentrantRequest`, `ReadOnlyViolation` |
| `contracts` | The domain contract types (`DomainModule`, `RegisterContext`), from PR 4. Each domain still declares its own kinds |
| `sim-host` | `exposePorts`/`portsOf` (PR 1); `RegisterContext.world` and the world lifecycle (PR 3); `query`, `frame` (PR 12); `createCityModules()`, and the domain contract types move to `contracts` (PR 4) |
| `protocol` | Frame schema 2; the map-geometry message; query kinds |
| `data` | None (section schemas live in consuming packages) |
| `.dependency-cruiser.cjs` | Allow `worldgen → data` |
| `apps/headless` | `run`/`verify`/`probe` accept the district (PR 14) |
| `apps/web` | The shell domain is replaced by the city modules; debug map and inspector (PR 13) |
| `tools/bench`, `tools/chrome-determinism` | District workloads (PR 14) |

The toy domain stays as the kernel's test fixture. Phase 0 tests do not change.

---

## 12. Rendering integration

### 12.1 What the renderer receives

1. **Map geometry, once.** The worker builds a plain object and posts it by structured clone. It
   holds:
   - pedestrian node positions and edges;
   - facility footprints and types;
   - stops and the route polyline.

   It is a copy, so it cannot detach or alias the worker's world. The main thread never builds a
   `WorldView`.
2. **Frames.** Frame schema 2 keeps the 24-byte header and adds a section table and three
   fixed-stride sections:
   - `travellers`: citizen handle u32, x f32, z f32, mode u8, state u8, flags u16;
   - `vehicles`: vehicle handle u32, x f32, z f32, load u16, pad;
   - `facilities`: every row, with occupancy u16 and open u8.

   Domains fill sections through `RegisterContext.frame(section, write)`, read-only. Publishing
   never creates instants.
3. **Queries.** `citizen`, `facility` and `bus` are registered with `RegisterContext.query` and
   answered between instants. Each runs in the read-only context and is audited under a dispatcher
   that owns no store.

### 12.2 What the renderer shows

`packages/presentation` holds:

- a frame buffer;
- interpolation: render time = latest − 100 ms of game time;
- a Canvas 2D map with pedestrian edges, the route, stops, facility footprints coloured by type and
  occupancy, buses with load, and travellers as dots;
- the followed citizen highlighted.

`apps/web` adds:

- the clock and speed controls (existing);
- an inspector panel, with plain-text query results;
- follow: a client-side highlight, plus the host setting that keeps the followed citizen's last
  decision. It is not a domain command and not part of the state hash.

### 12.3 Why not Three.js now

ADR-021 stays the renderer decision. Phase 1 proves the contract: frames, interpolation, renderer
isolation and queries. A Canvas 2D map does that with no new dependency.

### 12.4 Commands from the client

- **Host-level** (not logged, hash-neutral): `setSpeed`, `pause`, `resume`, `save`, `load`,
  `follow`.
- **Domain command** (logged): `setFacilityOpen{facility, open}`.

---

## 13. Determinism

| Part | How it stays deterministic |
| --- | --- |
| District building, household placement | No randomness in either; ties go to the lower index; golden world hash |
| Citizen decisions | Keyed RNG per citizen handle, day and slot; `dmath`; total-order candidates; weights hashed via the pack |
| Needs, money | Fixed-point needs; integer cents |
| Routing | Dijkstra with deterministic tie-breaks over an immutable world |
| Bus | Integer-second headway timetable; FIFO queues; fixed dwell |
| Snapshots | CSSNAP; world rebuilt and hash-verified |
| Commands | Command log; `-0` refused (PR 0) |
| Frames, rendering, follow side channel | Not deterministic by design; tests assert that they leave the state hash unchanged |
| Identifiers | Handles; long-lived rows never freed (invariant) |

---

## 14. Differences from the existing specification

| # | Spec says | Phase 1 | Resolution |
| --- | --- | --- | --- |
| C1 | Roadmap: Phase 1 = world generation | A behavioural vertical slice first | ADR-030 (roadmap re-sequenced) |
| C2 | `WORLD_GENERATION.md`: worldgen depends on `data`; dependency rules forbid it | The template is a data-pack section | ADR-031: add `worldgen → data` |
| C3 | ARCHITECTURE §6 `DomainModule` has `ports`, `serialize`, `init(ctx)` with world | The implemented contract snapshots stores automatically and has no ports or world | ADR-032 and ADR-031 extend it; ARCHITECTURE §6 updated in PR 1 |
| C4 | ARCHITECTURE §7.2: synchronous requests; D7 audit flags foreign writes | Both | ADR-032 (Accepted): request scopes; read/request ports; read-only context |
| C5 | Roadmap: stub mobility that teleports | Real meso journeys from the start | ADR-035 |
| C6 | `CITIZEN_SYSTEM.md` §5: feasibility with zone skims | No zones | Departure time from a Dijkstra estimate (§8) |
| C7 | `CITIZEN_SYSTEM.md` §14: escort for young children | No commitments | No children under 11 in Phase 1 |
| C8 | ARCHITECTURE §8: variable-length data in arenas | Arena per-element length overhead | Tables with handle links in Phase 1 |
| C9 | RENDERING §3.1: frames carry entities in the attention region | No attention regions | All travellers are sent |
| C10 | ARCHITECTURE §6.4: an `environment` domain | Not needed without holidays or daylight | Deferred (scope review D1, D11) |
| C11 | `SIMULATION_DESIGN.md` §7.1: RNG keyed by entity handle | Same | Handles are stable because long-lived rows are never freed (ADR-033 revised) |
| C12 | ARCHITECTURE §8: the world is "frozen" | Typed arrays cannot be frozen | Immutability by encapsulation plus re-hash checks (ADR-031) |
| C13 | ARCHITECTURE §9: the world is "transferred" to the main thread | Transfer detaches the sender's buffers | Phase 1 sends a geometry copy; full world transfer is deferred (ADR-036) |
| C14 | ADR-017: capability modules with a common interface | All Phase 1 facilities behave alike | Data-defined types with one admission function (scope review D7) |
| C15 | ARCHITECTURE §6.7: economy owns shifts, `shift(position, day)` | Only citizens use the hours | Working hours per facility type in `dayTemplates`, owned by `citizens` ([PR_8_PLAN.md](PR_8_PLAN.md) §2) |

No Phase 1 decision depends on the open product questions U1–U7. Accepting ADR-001…029 remains a
separate owner decision (O4).
