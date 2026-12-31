# Cityscape 3.0: System Architecture

**Status:** Proposed for approval · **Authority:** this is the authoritative architecture document.
Domain documents refine it; they may not contradict it. Decisions are recorded in
`ARCHITECTURAL_DECISIONS.md` (ADR-nnn references below).

---

## 0. Document map

| Document | Answers |
| --- | --- |
| `PROJECT_OVERVIEW.md` | What are we building, for whom, what is in and out of scope? |
| **`ARCHITECTURE.md`** | How is the system structured, who owns what, how do parts talk? |
| `SIMULATION_DESIGN.md` | Time, scheduling, the tick pipeline, determinism, save/load, debugging. |
| `CITIZEN_SYSTEM.md` | Citizen data, needs, agendas, decisions, reactions, social ties. |
| `MOBILITY_SYSTEM.md` | Networks, routing, journeys, traffic, transit, rail, passengers. |
| `WORLD_GENERATION.md` | Terrain to validated city: the generation pipeline and world model. |
| `EVENT_SYSTEM.md` | City events: the small framework of 3.0, and what can come later. |
| Economy contract (this document §6.7; household side in `CITIZEN_SYSTEM.md` §10; `ECONOMY_SYSTEM.md` refines it in Phase 7) | Entities, ownership, ports, messages and phasing for jobs, wages, budgets, purchases, inventory and freight. |
| `RENDERING_ARCHITECTURE.md` | Presentation pipeline, synchronization, assets, visuals. |
| `PERFORMANCE_STRATEGY.md` | Fidelity tiers, indexing, budgets, M1 Pro feasibility, benchmarks. |
| `DEVELOPMENT_ROADMAP.md` | Phases, milestones, acceptance criteria, testing strategy. |
| `ARCHITECTURAL_DECISIONS.md` | ADRs with alternatives and reasons. |
| `ARCHITECTURE_VALIDATION.md` | The seven validation scenarios walked through the architecture. |
| `../v2-audit/ASSET_AUDIT.md` | What can be reused from Version 2 and how. |

The economy's domain contract (entities, ownership, ports, messages, phasing) is in §6.7 of this
document; the household side of it is in `CITIZEN_SYSTEM.md` §10. A dedicated `ECONOMY_SYSTEM.md`
with implementation detail is a Phase 7 deliverable and must conform to §6.7.

---

## 1. Context and goals

Cityscape 3.0 simulates a city of 10,000 (launch) to 50,000 (long-term) citizens, each a
persistent agent, together with the facilities, vehicles, networks, events and money flows they
interact with, and presents it with a high-end Three.js renderer. The simulation must run
headless, deterministically, at time scales from real time to several hundred times real time.

**Quality attributes, in priority order:**

1. **Correctness of the simulation model** (conservation, plausibility, consistency).
2. **Determinism and reproducibility** (debuggable, testable, replayable).
3. **Modifiability** (new building types, modes, events without touching unrelated code).
4. **Performance and scalability** (fidelity tiers, budgets).
5. **Visual quality** (V2 level or better).

When attributes conflict, the higher one wins. For example, a faster algorithm that breaks
determinism is rejected; a visual effect that needs simulation data the sim does not own is
derived in presentation, never added to the simulation.

---

## 2. Architectural principles and how they are enforced

| # | Principle | Enforcement |
| --- | --- | --- |
| P1 | **Simulation first.** The simulation is a complete program without any renderer. | `apps/headless` runs every scenario in CI. No sim package depends on a DOM, WebGL or Three.js type (lint + dependency rules). |
| P2 | **Complete separation of simulation and rendering.** | Sim runs in its own worker/process. The only channel is the `protocol` package (messages and typed-array frames). Presentation cannot call sim code; it can only send *commands*. |
| P3 | **Modular, explicit boundaries.** | pnpm workspace packages with TypeScript project references; `dependency-cruiser` rules in CI forbid undeclared edges and cycles; each package exports one `index.ts` public API. |
| P4 | **Data-driven configuration.** | Building types, activities, vehicle classes, event templates, schedules, prices and tuning live in versioned JSON data packs validated by schemas at load (ADR-025). |
| P5 | **Deterministic where practical.** | Integer time, keyed RNG, deterministic math, ordered iteration, logged inputs (ADR-007/008/009). CI compares state hashes across runs. |
| P6 | **Explicit ownership of world state.** | Each store has exactly one owning domain. Other domains read through read-only views and change state only via the owner's request API (ADR-011). Enforced by types (`Readonly` views) and by store write guards in debug builds. |
| P7 | **Multimodal mobility as a foundation.** | One `mobility` domain owns all networks, journeys and vehicles; every trip is a `Journey` of `Legs` (ADR-014). No subsystem may move a citizen or vehicle except Mobility. |
| P8 | **Headless support.** | Same packages, same pipeline, run by `apps/headless` in Node. |
| P9 | **Independently testable subsystems.** | Each domain is constructed from ports (interfaces) and can be run with fakes. Domain test harnesses exist from the first commit of the domain. |
| P10 | **Scalable fidelity.** | Fidelity tiers per agent/vehicle/area with conservation invariants (ADR-013). Lower fidelity changes *how* something moves, never *whether* it participates. |
| P11 | **Extensibility without uncontrolled dependencies.** | Extension points are registries (capabilities, imposition kinds, leg executors, event templates, need definitions). New content registers; it does not edit switch statements elsewhere. |
| P12 | **Domain / infrastructure / presentation separation.** | Three package layers (§4). Domain packages contain no I/O, no timers, no `Date`, no `Math.random`, no `performance.now` (lint-banned). |

---

## 3. Version 2 assessment (summary)

Version 2 (tag `v2.0-final`) proved the visual ambition and much useful technique. Its
architecture cannot carry autonomous city simulation. Evidence from the code:

| V2 limitation | Evidence | Consequence | V3 answer |
| --- | --- | --- | --- |
| Two incompatible time bases | `SimTime.advance` adds `dt × timeScale` (60×) to the clock, while `TrafficSystem.step(stepDt)` and `PedestrianSystem.step(stepDt)` move agents with the *unscaled* 1/30 s. A 400 m walk takes 5 min of motion but 5 *game hours*. | Schedules, commute times and opening hours cannot be consistent with movement. | One honest game-time base (ADR-005). |
| Everything is a 30 Hz scan | `Simulation.step` steps every system every 30 Hz tick; `PedestrianSystem` iterates every person 2–3× per tick. | Cost grows with population, not activity; no scheduling of future activity. | Next-event DES with micro steps only where needed (ADR-006). |
| Subsystems invent their own demand | `TrafficSystem.manageTrips` picks random parked cars and random targets; `pedestrianDemand` curves push people outdoors; drivers and couriers are anonymous staff pools. | Traffic and people are not the same population; nothing is caused by anyone's life. | Citizens are the only source of personal travel; businesses the only source of freight (ADR-014). |
| Monolithic, multi-responsibility systems | `PedestrianSystem.ts` (3,432 lines at `v2.0-final`) owns population, schedules, routing, physics, crossings, bus riding, event crowds. | Every new feature touches it; ownership unclear. | Domain packages with single owners (ADR-001/011). |
| Grid-only world | `RoadNetwork` is an `nx × nz` grid; blocks are rectangles. | No terrain, no organic streets, no rail corridors. | General planar road graph (ADR-019). |
| Buildings are visual first | `Building` holds geometry plus a static `occupants` estimate; function was inferred later by Phase 8B. | Capacity, hours, services are retrofits. | Semantic facility first, visual recipe derived (ADR-020). |
| Transit as a side feature | 1–2 cyclic bus lines, no timetable, no transfers, no rail; riders hidden while aboard. | No multimodal journeys. | Timetabled transit and rail, RAPTOR routing, passenger manifests. |
| Rendering-adjacent simulation state | `VehicleDynamics` (suspension, Ackermann) lives in `src/simulation/` though it never feeds back. | Blurs the sim/presentation boundary. | Visual dynamics move to presentation (ADR-022). |
| Composition root drives the sim | `Application` warm-up loop steps `cityLife` and `peds` directly. | Orchestration leaks into the app shell. | `sim-host` is the only orchestrator. |
| Single-file `file://` build only | `vite-plugin-singlefile` + `finalize.mjs`. | No workers with shared memory, no IndexedDB-heavy saves. | Static site primary; single file optional (ADR-024). |

V2's strengths kept as *ideas* (re-implemented against V3 interfaces): fork-per-stage seeded
generation, golden-hash determinism tests, no Three.js in simulation, chunked static batching,
instanced vehicles and shader-posed pedestrians, IDM car following, actuated signals with
pedestrian demand, the crossing-safety invariants of Phase 8D.3a, the deterministic weather
model, and the full lighting/wet-surface/optics stack. See `../v2-audit/ASSET_AUDIT.md`.

---

## 4. Runtime topology

```mermaid
flowchart LR
  subgraph Main["Browser main thread"]
    UI["ui\n(DOM: HUD, inspector, controls)"]
    PRES["presentation\n(Three.js renderer,\ninterpolation, visual dynamics)"]
    CLIENT["sim-client\n(protocol endpoint)"]
    UI --> CLIENT
    PRES --> CLIENT
  end
  subgraph Worker["Simulation worker (one thread)"]
    HOST["sim-host\n(orchestrator, pipeline,\nfidelity governor, save/load)"]
    DOM["domain packages\n(world, environment, facilities,\ncitizens, mobility, economy,\ncityevents)"]
    K["kernel\n(time, DES, RNG, stores,\nmessages, serialization)"]
    HOST --> DOM --> K
  end
  subgraph Pool["Optional route workers (0..N)"]
    RW["mobility/route-service\n(pure queries over\nimmutable graph snapshots)"]
  end
  CLIENT <-- "commands ⇄ frames,\nevents, query results\n(postMessage + transfer)" --> HOST
  HOST <-- "route requests ⇄ results\n(applied at tick barrier)" --> RW
  subgraph Node["Headless (Node.js)"]
    HL["apps/headless\n(CLI, scenario runner,\nbenchmarks)"] --> HOST2["sim-host (same code)"]
  end
```

- **Main thread** renders and handles input. It never blocks on the simulation.
- **Simulation worker** owns all simulation state. Exactly one thread mutates sim state (ADR-027).
- **Route workers** are optional (enabled when profiling shows routing dominates). They hold
  read-only copies of network graphs and cost tables, answer pure queries, and their answers are
  applied by the sim thread in request order at a tick barrier, so determinism does not depend on
  how many workers exist or how fast they are.
- **Headless** runs `sim-host` in-process in Node with no worker indirection.

---

## 5. Package structure and dependency rules

```
packages/
  kernel/         infrastructure: ids, SimTime, DES scheduler, tick pipeline, keyed RNG, dmath,
                  SoA stores, message bus, command queue, serialization, invariants, logging
  data/           data-pack loader + JSON schemas (building types, activities, vehicles, events…)
  contracts/      shared vocabulary: domain names, kind registries, message and imposition types, and
                  the domain contract (DomainModule); lets domains exchange messages without
                  importing each other
  world/          WorldDefinition (immutable) + WorldState overlays; geometry, spatial indexes
  worldgen/       generation pipeline stages + validators (produces WorldDefinition)
  environment/    calendar, weather, daylight, surface conditions
  facilities/     facility runtime: capabilities, occupancy, hours, admission, services
  citizens/       population synthesis, citizens, households, social graph, needs, agenda,
                  decision making, behaviour execution
  mobility/       networks, route-service, journey planner, journey manager, leg executors:
                  walk, road (micro + meso), transit ops, rail ops, parking
  economy/        accounts, ledger, jobs, wages, prices, businesses, inventory, freight orders
  cityevents/     city events: one table, a list of event types as data, four effects (ADR-043)
  sim-host/       composition root: builds domains, owns the pipeline, fidelity governor,
                  save/load, snapshot publisher, inspection API, worker + node adapters
  protocol/       commands, frame layouts (typed-array schemas), queries, event-log records
  presentation/   Three.js renderer, asset/recipe builders, interpolation, visual dynamics
  ui/             DOM user interface
  testkit/        test-only fixtures: toy domain, synthetic stores (Phase 0 plan deviation D5);
                  importable only from tests, apps/headless and tools
apps/
  web/            browser shell: boots worker + presentation + ui
  headless/       Node CLI: run, replay, bench, scenario, verify
tools/            bench harnesses, determinism diff, verify-dist, profiling helpers
```

**After Phase 1** these packages exist: `kernel`, `data`, `contracts`, `world`, `worldgen`, `facilities`, `citizens`,
`mobility`, `economy`, `sim-host`, `protocol` and `testkit`, and both apps. The map of the district is part of `apps/web`.
Phase 6 adds `presentation`. `cityevents` comes with Phase 7, and `environment` and `ui` with later phases.
There is no `emergency` package in 3.0 (ADR-043).

### 5.1 Layering

```mermaid
flowchart TB
  subgraph L4["Applications"]
    WEB["apps/web"]; HL["apps/headless"]
  end
  subgraph L3["Hosting & presentation"]
    HOST["sim-host"]; PRES["presentation"]; UI["ui"]
  end
  subgraph L2["Simulation domains"]
    CIT["citizens"] --> MOB["mobility"]
    CIT --> FAC["facilities"]
    CIT --> ECO["economy"]
    CIT --> CE["cityevents"]
    MOB --> FAC
    MOB --> ECO
    MOB --> CE
    FAC --> CE
    CE --> ENV["environment"]
    MOB --> ENV
    FAC --> ENV
  end
  subgraph L1["World"]
    WG["worldgen"] --> W["world"]
  end
  subgraph L0["Foundation"]
    K["kernel"]; D["data"]; P["protocol"]; CT["contracts"]
  end
  WEB --> HOST & PRES & UI
  HL --> HOST
  HOST --> L2 & WG & P
  PRES --> W & P
  WG --> D
  UI --> P
  L2 --> W --> K
  L2 --> D
  L2 --> CT
  P --> K
  CT --> K
  CT --> D & W
```

**Rules (checked by `dependency-cruiser` in CI):**

1. Arrows are the only allowed compile-time dependencies. No cycles.
2. Domains depend on other domains only through the target's `ports.ts` interfaces (queries and
   request APIs), never on its internals. The arrows above are "may call the public API of".
   Domains *not* connected by an arrow communicate only via messages and impositions (§7).
   Notably `cityevents` imports no other domain: the other domains read from it which effects
   (impositions) are active (ADR-043). `economy` imports no other
   domain: `citizens` hears from `mobility` who boards, and pays the ticket for the household (ADR-047).
   Freight, after 3.0, is handed to mobility by message (`FreightOrderCreated`), and the subscribing
   domain owns the resulting journey. Message and imposition types live in `contracts`, so a
   subscriber never imports the emitter.
3. `presentation` and `ui` may import `world` (immutable definition types and static geometry
   data, for building meshes) and `protocol`. They may not import any L2 package.
4. `kernel` imports nothing from the project. `protocol` imports only `kernel`. `contracts` imports
   `kernel`, and from `data` and `world` only types, because the domain contract mentions packs and the
   world (Phase 1 PR 4). `data` and `world` never import `contracts`.
5. Lint bans in L0–L2: `Math.random`, `Date`, `performance`, `setTimeout`, DOM globals,
   `three`, transcendental `Math.*` functions (use `kernel/dmath`, ADR-009), iteration over
   `Map`/`Set` whose insertion order is not deterministic by construction (allowed only via
   kernel collections).
6. `testkit` is test-only: no runtime package or app imports it except `apps/headless` (for
   `verify` and `bench`) and `tools`; package tests may use it (Phase 0 plan deviation D5).
   More generally, runtime code (package `src/`, apps outside `e2e/`) never imports test-only code
   (`packages/*/test/`, `apps/*/e2e/`).

The rules live in `.dependency-cruiser.cjs` (rules 1–4, 6) and `tools/lint/eslint.config.js`
(rule 5). Both are proven by deliberate-violation fixtures in `tools/lint-fixtures/`, which CI
requires to fail.

---

## 6. Domains: responsibilities and ownership

Every domain follows the same shape:

```ts
// packages/<domain>/src/index.ts — the only public entry (contract: packages/contracts/src/domain.ts)
export interface DomainModule {
  readonly name: string;
  readonly order: number;                 // same-time order class
  readonly requires?: readonly string[];  // domains whose ports it may use; constructed first
  /** Stores, event/message/command kinds, subscriptions, ports. */
  register(ctx: RegisterContext): void;
  /** Initial state of a fresh run; audited like a handler. */
  init(ctx: InitContext): void;
  /** State kept outside stores (rare); stores are snapshotted by the kernel. */
  extraChunks?(): readonly ExtraChunk[];
  checkInvariants(ctx: InvariantContext): InvariantReport;
}

// In register(): publish ports once, and take those of required domains (ADR-032).
ctx.exposePorts({ read: { occupancy }, request: { requestEntry, leave } });
const facilities = ctx.portsOf<FacilitiesPorts>('facilities');
```

### 6.1 Ownership matrix

| State | Owner | Readers | Writers other than owner |
| --- | --- | --- | --- |
| Terrain, road/ped/rail/transit *infrastructure* geometry and topology | `world` (immutable `WorldDefinition`) | all | none (immutable) |
| Network *status* (closures, lane restrictions, speed limits, failed signals) | `mobility` (network state overlay) | all via ports | none; changed by impositions handled by mobility |
| Weather, daylight, wetness, calendar | `environment` | all | none; commands from host |
| Facility runtime (occupancy, open/closed, queues, damage, staffing) | `facilities` | all | none; requests (`requestEntry`, `leave`), impositions |
| Citizens, households, social graph, needs, agendas, activity state | `citizens` | all (read-only views) | none |
| Citizen *location* while travelling, journeys, legs, all vehicles (private, bus, train, freight, service vehicle), passengers, parking | `mobility` | all | none; requests (`planJourney`, `startJourney`, `cancelJourney`, `dispatchVehicle`) |
| Accounts, balances, ledger, prices, jobs, businesses, inventory | `economy` | all | none; requests (`purchase`, `payFare`, `book`, `hire`) |
| City events and their effects (impositions) | `cityevents` | all | none; the command that starts an event |
| Simulation clock, scheduler, RNG keys, command log, fidelity assignment | `sim-host`/`kernel` | all | none |

Where a citizen *is* is split by design: when performing an activity the citizen is located at a
facility (owned by `citizens` as `location = AtFacility(id)`, mirrored in the facility's occupancy
by `facilities`); when travelling, location is `InJourney(journeyId)` and the position is owned by
`mobility`. The hand-over is a two-phase protocol (§7.3) so there is never a moment where both or
neither own the citizen.

### 6.2 `kernel` (infrastructure)
Time types and the clock; the DES scheduler and tick pipeline; keyed RNG; deterministic math;
generational handles and SoA store primitives; deterministic collections; the message bus; the
command queue; snapshot reader/writer; invariant and log infrastructure. Specified in
`SIMULATION_DESIGN.md`.

### 6.3 `world` and `worldgen`
`world` defines the immutable `WorldDefinition` (terrain, networks, parcels, facilities'
static definitions, transit infrastructure and schedules, visual recipe parameters) and the
spatial indexes over it. `worldgen` is a pipeline of stages from seed to validated
`WorldDefinition`. Specified in `WORLD_GENERATION.md`.

### 6.4 `environment`
Calendar (weekday/weekend/holiday), weather state machine and automatic weather (V2 model
ported), daylight, visibility, wetness, temperature. Publishes `WeatherChanged`/`DayStarted`
messages and offers `conditionsAt(time)` queries. Weather that causes city events can
come after 3.0 (ADR-043).

### 6.5 `facilities`
The runtime of every building and site: capabilities (Residence, Workplace, Education, Retail,
FoodService, Healthcare, EmergencyStation, Venue, TransitStation, Lodging, Parking, Park …),
occupancy by role, opening hours, staffing state, queues, admission decisions, service times,
damage/closure state. Specified in `CITIZEN_SYSTEM.md` §9 (interaction) and in this document
§6.5.1.

#### 6.5.1 Facility capability model

```ts
type FacilityId = Handle<'Facility'>;

interface FacilityDef {                    // immutable, in WorldDefinition
  id: FacilityId;
  typeId: FacilityTypeId;                  // from data pack, e.g. "retail.grocery.small"
  parcel: ParcelId;
  footprint: Polygon;
  floors: number; grossFloorArea: number;  // m²
  entrances: EntranceDef[];                // pedestrian, vehicle, service; each linked to networks
  capabilities: CapabilityInstanceDef[];   // e.g. [{kind:'Retail', cfg:{category:'grocery', ...}}]
  visual: VisualRecipeRef;                 // used only by presentation
}

interface CapabilityModule<Cfg, State> {   // registered once per capability kind
  kind: CapabilityKind;
  schema: Schema<Cfg>;
  createState(def: FacilityDef, cfg: Cfg): State;          // stored in a SoA table per kind
  activities(cfg: Cfg): ActivityKind[];                    // what citizens can do here
  isOpen(state: State, t: SimTime, cal: CalendarView): boolean;
  admit(state: State, req: AdmissionRequest): AdmissionResult; // accept | queue | reject(reason)
  serviceTime(state: State, req: AdmissionRequest, rng: KeyedRng): Duration;
  onImposition?(state: State, imp: Imposition): void;     // closure, damage, evacuation
}
```

A building type in the data pack is a *composition* of capabilities (a mixed-use block =
`Residence` + `Retail(ground floor)`; a stadium = `Venue` + `FoodService` + `Workplace`; a
station = `TransitStation` + `Retail`). Adding a building type is data only. Adding a new
capability kind means one new module registered in `facilities`; no other domain changes,
because citizens search by `ActivityKind` and facilities answer through the generic interface.

**Built today is a simpler form (ADR-017 with its Phase 1 amendment, ADR-039):** a type is data that lists hours, activities and room for each role, and one set of rules serves all types. There are no capability modules,
so `Healthcare` and `Venue` below are names in this design, and not code. A module comes when a building needs rules of its own. What this means for hospitals and venues after 3.0 is in `EVENT_SYSTEM.md` §8.

| Building | Capabilities (default data pack) |
| --- | --- |
| House / apartment | Residence(units, bedrooms) |
| Office | Workplace(jobs by shift) |
| Factory / warehouse | Workplace, Production(goods in/out), FreightDock |
| School / university | Education(levels, seats, timetable), Workplace |
| Shop / supermarket / shopping centre | Retail(category, floor area → customer capacity), Workplace, Stock |
| Restaurant / café / bar | FoodService(seats, meal periods), Workplace, Stock |
| Hospital / clinic | Healthcare(beds, ER bays), Workplace, EmergencyStation(ambulance) |
| Police / fire station | EmergencyStation(unit types, bays), Workplace |
| Stadium / arena / concert venue | Venue(seated/standing capacity, gates), FoodService, Workplace |
| Transit station | TransitStation(platforms, concourse capacity), Retail |
| Park / plaza | Park(areas, seats, event zones) — a site, not a building |
| Parking garage / lot | Parking(spaces) |

**In 3.0 (ADR-043),** there is no hospital and no arena, no building is damaged, and no street or lane is closed. Where this document names them, also in §6.1, it means the time after 3.0.

### 6.6 `citizens`
Population synthesis, households, demographics, social graph, needs, preferences, agendas,
decision making (agenda planner + utility selection + execution HFSM), reactions to messages,
and the household side of the economy (budget decisions). Specified in `CITIZEN_SYSTEM.md`.

### 6.7 `economy` (domain contract)

> **3.0 builds a smaller economy (ADR-047, Phase 8).** Its rules are in [PHASE_8_PLAN.md](../implementation/phase-8/PHASE_8_PLAN.md) §5 and in the README of the package.
> There is one payday a week for wages, pensions, rent and all other bills. A `Business` is all shops of one type. Instead of `LedgerDay`, there is one row of sums for the last week of each account.
> There is no stock, production, freight, lease, labour market or change of prices or opening hours, and `mobility` does not pay fares itself, because it does not know households.
> The rest of this section is the design for what may come after 3.0.

The economy is **event-driven**: postings happen when something completes (a purchase at checkout,
wages on payday, rent monthly), never per step.

#### 6.7.1 Entities and ownership (all owned by `economy`)

| Entity | Key fields | Notes |
| --- | --- | --- |
| `Account` | id, holder (household, business, operator, city, external), balance (int cents), creditLimit | Balances change only through postings. |
| `Posting` | time, debit account, credit account, amount, reason code, ref (facility, journey, commitment, order) | Double entry: every posting moves money between two accounts. |
| `LedgerDay` | per account: opening, closing, totals by reason | Detailed postings kept 7 days, then compacted into `LedgerDay` rows. |
| `Business` | id, facilities[], account, type (data), price list, staffing plan by shift, stock by goods category, KPIs (revenue, costs, footfall, lateness) | One business may operate several facilities. Stock is economic state, so it lives here, not in facilities. |
| `JobPosition` | id, business, facility, occupation, shift template, wage rate, holder (citizen or vacant) | Created from Workplace capacities at generation; the job of every employed citizen. |
| `Lease` | residence unit, household, rent, landlord account, due day | Created at population synthesis. |
| `GoodsCategory` | id (groceries, retail goods, food supplies, fuel, industrial inputs…), unit, base price | Data pack. |
| `ProductionProcess` | facility, inputs → outputs per shift-hour, staffing requirement | Industrial facilities (DES per shift). |
| `FreightOrder` | id, supplier business, receiver business, category, units, window, status | Fulfilled by mobility freight journeys. |

Not owned by economy: household budget *decisions* (citizens), opening hours and admission
(facilities), vehicles and journeys (mobility). The external world is an explicit account (imports,
exports, visitors' spending), so money is conserved.

#### 6.7.2 Ports

```ts
// Queries
balance(account: AccountId): Cents;
discretionaryBudget(h: HouseholdId, t: SimTime): Cents;              // this week's remaining
price(business: BusinessId, item: PriceItemId, t: SimTime): Cents;
stockLevel(business: BusinessId, category: GoodsCategoryId): number;  // 0..1 of target
positionOf(c: CitizenId): JobPositionId | null;
shift(position: JobPositionId, day: number): { start: SimTime; end: SimTime } | null;
vacancies(occupation: OccupationId, near: Vec2, maxCommute: Duration): JobPositionId[];
staffingPlan(business: BusinessId, day: number): ShiftRequirement[];

// Requests (validated by economy; return Result)
purchase(payer: AccountId, business: BusinessId, basket: BasketRef, t: SimTime): Receipt | Refusal; // insufficient funds | out of stock
payFare(payer: AccountId, operator: AccountId, amount: Cents, t: SimTime): Receipt | Refusal;
book(payer: AccountId, business: BusinessId, item: PriceItemId, qty: number, t): Receipt | Refusal; // tickets
refund(receipt: ReceiptId, t: SimTime): void;
hire(position: JobPositionId, c: CitizenId, from: number): Result;
release(position: JobPositionId, from: number): void;
recordAttendance(position: JobPositionId, day: number, arrived: SimTime | null): void; // lateness, absence
```

#### 6.7.3 Messages

| Message | Emitted when | Typical subscribers |
| --- | --- | --- |
| `WagesPaid{household, amount}` | payroll DES | citizens (budget refresh) |
| `RentCharged{household, amount}` | monthly DES | citizens |
| `HouseholdInDistress{household}` | balance below limit for 2 weeks | citizens (budget mode), future migration |
| `StockLow{business, category}` | stock below reorder point | economy itself (creates `FreightOrder`) |
| `FreightOrderCreated{order}` | order created | mobility (subscribes; creates and owns the freight journey) |
| `FreightDelivered{order, units}` | from mobility | economy (stock += units, supplier paid) |
| `ShiftChanged{business, day}` / `ShiftCancelled{position, day}` | staffing plan change, facility closure | citizens (agenda) |
| `PositionVacated` / `PositionFilled` | release / hire | citizens (job search), UI |
| `BusinessHoursChanged{business}` | policy change (low revenue → shorter hours) | facilities (opening hours) |

#### 6.7.4 Interactions

| With | Interaction |
| --- | --- |
| citizens | Agendas read shifts; utilities read `discretionaryBudget` and prices; activities complete with `purchase`; tickets via `book`; job search uses `vacancies` + `hire`; attendance recorded at work arrival. |
| facilities | No compile-time dependency either way. Citizens' utilities read `stockLevel` before choosing a shop; `purchase` refuses when out of stock. Facilities apply `BusinessHoursChanged` (message). Closures and damage (facilities messages) make economy emit `ShiftCancelled`; lost revenue is simply the absence of purchases. |
| mobility | Freight orders (message) → freight journeys → `FreightDelivered` (message); mobility calls `payFare`, posts fuel/car costs per car-km daily, and reads job positions for transit crew rosters (`MOBILITY_SYSTEM.md` §7.5). |
| cityevents | None in 3.0: the concert is free, and nothing is damaged (ADR-043). |

#### 6.7.5 Phasing

| Phase | Economy capability |
| --- | --- |
| 2 | **Economy core:** accounts, postings, leases, `JobPosition`s and shifts from synthesis, fixed price lists, `purchase`/`book` always succeed if affordable (stock assumed infinite), weekly payroll, budgets. Enough for citizens' decisions to be money-aware. |
| 4 | Fares and transit operator account. |
| 7 | Full economy: stock and reorder, production, freight orders and deliveries, business KPIs, labour market (vacancies and hiring), hours policies, ledger compaction, distress. |
| 9+ | Ticketing for gatherings, incident costs, business openings/closures, dynamic prices, migration from distress or job availability. |

**Invariant:** the sum of all account balances (including external and city accounts) is constant
except through explicitly modelled external flows, which are themselves postings against the
external account; checked daily (A7-1).

### 6.8 `mobility`
Network state, route service, journey planner, journey manager, leg executors (walk micro/meso,
road micro/meso, transit operations, rail operations), parking, the transit and rail
operators, and passenger management. Specified in `MOBILITY_SYSTEM.md`.

### 6.9 `cityevents`
City events with a place, stages, a beginning and an end, and the four effects (impositions) that other
domains read. Specified in `EVENT_SYSTEM.md`. The service vehicle belongs to `mobility`.

### 6.10 `sim-host`
The only orchestrator. Builds domains in dependency order, wires ports, owns the tick pipeline
and scheduler, applies commands, runs the fidelity governor, publishes frames and event-log
records, serves inspection queries, saves and loads. Hosts: `WorkerHost` (browser) and
`NodeHost` (headless).

### 6.11 `presentation` and `ui`
Consume frames, static world data and event-log records; produce pixels and DOM. Never own
simulation truth. Specified in `RENDERING_ARCHITECTURE.md`.

---

## 7. Interaction model

Four mechanisms, each with a fixed purpose. Using the wrong one is a review failure.

| Mechanism | Direction | Timing | Use for | Example |
| --- | --- | --- | --- | --- |
| **Query** | A reads B via B's port | synchronous, read-only | Facts needed to decide now | `facilities.findOpen(Activity.Eat, near, t, k)` |
| **Request** | A asks B to change B's state | synchronous call; B validates and applies or enqueues; returns a result or ticket | Changes owned by someone else | `mobility.startJourney(plan)` → `JourneyId` |
| **Message** | B notifies subscribers | queued; delivered at the end of the current pipeline phase in deterministic order | Facts others may react to | `JourneyDisrupted{journeyId, cause}` |
| **Imposition** | `cityevents` → `facilities`, `citizens`, `mobility` | read from the active events; a message says when they change | One of the four effects of a city event (ADR-043) | a building is closed |

### 7.1 Messages

```ts
interface Message<K extends MessageKind = MessageKind> {
  kind: K;               // discriminant, from a closed registry
  time: SimTime;         // when it happened
  seq: number;           // global monotonic sequence (deterministic order)
  source: DomainName;
  payload: PayloadOf<K>; // plain numbers / handles only; no object graphs
}
```

- Subscribers register per kind at `register()` time; delivery order = subscription order, which
  is fixed by domain construction order. This makes delivery deterministic.
- Handlers must not perform heavy work; they enqueue DES events or set flags. A handler may send
  messages; those are delivered in the same flush (bounded by a depth limit of 8 to catch loops).
- All messages are also offered to the event log (filtered by level) and to the client protocol
  (subscribed kinds only).

### 7.2 Requests and validation

Requests are the *only* way to change another domain's state. The owner validates against its
own invariants and may refuse (`Result<T, Refusal>`). Example: `facilities.requestEntry(citizen,
facility, activity, t)` → `Admitted | Queued(ticket) | Refused(Closed|Full|NotEligible)`.

Queries and requests go through **ports** (ADR-032), which the host wraps once at registration:

- **Read ports** answer queries. They run in a read-only context: writing any store (the owner's
  included), calling a request port, sending a message or changing the schedule throws
  `ReadOnlyViolation`, in release builds too. The owner reads its own stores through `view()` there.
- **Request ports** run in the owner's **request scope**. The owner may write its own stores and
  request from the domains it requires; the ownership audit still reports any other write, with the
  request path. A request back into a domain already on the path throws `ReentrantRequest`.
- A domain reaches only the ports of domains in its `requires`, from `init` on. Requests are possible
  only from a handler or `init`.
- Never keep a raw `col()` or `data` array across calls: with the audit off, a write through one is
  not detected.

### 7.3 The citizen location hand-over (two-phase)

```mermaid
sequenceDiagram
  participant C as citizens
  participant F as facilities
  participant M as mobility
  C->>M: planJourney(from=AtFacility A, to=Facility B, prefs)
  M-->>C: JourneyPlan (legs, ETA, cost)
  C->>M: startJourney(plan)  — M takes ownership of position
  M->>F: leave(citizen, A)  — occupancy decremented
  C->>C: location = InJourney(j)
  Note over M: legs executed (micro or meso)
  M-->>C: message JourneyArrived{j, at B entrance}
  C->>M: enter(citizen, activity)
  M->>F: requestEntry(citizen, B, activity)
  F-->>M: Admitted
  M-->>C: Admitted, journey over
  C->>C: location = AtFacility(B), activity starts (DES end event)
```

If entry is refused (closed, full), the citizen is still at B's entrance under Mobility
ownership (`journey.state = AwaitingDecision`); the citizen decides (queue, wait, go elsewhere),
and Mobility continues or extends the journey. Ownership never lapses.

---

## 8. Data model overview

- **Handles:** every entity is a `Handle<T>`: 24-bit index + 8-bit generation in one 32-bit
  integer (`kernel/ids`). Stale handles are detected on access.
- **Stores:** each domain keeps its entities in SoA tables of typed arrays (ADR-010), with free
  lists, grow-by-doubling, and serialization by column. Variable-length data (agendas, paths,
  passenger lists) lives in pooled arenas referenced by (offset, length).
- **Immutable world vs mutable state:** `WorldDefinition` is built once (generation or load),
  frozen, and shared (also with route workers and presentation). Mutable runtime state lives only
  in domain stores, including "overlays" on the world (closures, damage).
- **Units:** metres, seconds of game time (integer ms in `SimTime`), money in integer cents,
  angles in radians, y-up right-handed coordinates, origin at the city centre.

Representative models are given in each domain document.

---

## 9. Simulation ↔ presentation contract (summary)

| Direction | Content | Rate |
| --- | --- | --- |
| client → sim | `Command`s: time control, attention region (camera footprint + detail level), follow target, director actions, save/load, inspection queries | as issued; applied at next tick start; all logged |
| sim → client | `Frame`: time, entities in the attention region (pedestrians, vehicles, transit, event props, facility visual state deltas), aggregate layers (link densities, stop crowding) | once per published tick (≤ 10 Hz at 1×; at most 30 Hz real time at high speed) |
| sim → client | `EventLogRecord`s (subscribed kinds), query results | as produced |

Presentation renders at display rate by interpolating the two most recent frames
(`RENDERING_ARCHITECTURE.md` §3). Frame layout is defined in `protocol` as typed-array schemas,
versioned, transferred without copying.

---

## 10. Technology recommendations

Each choice has an ADR with alternatives. Summary:

| Area | Recommendation | Main trade-off |
| --- | --- | --- |
| Language | **TypeScript 7 (strict)** for everything (ADR-002). | JS performance ceiling vs. one language, one toolchain, browser + Node parity and team knowledge. Hot kernels may later move to Rust→WASM behind stable interfaces if profiling proves it. |
| Runtime | Browser (sim in a Web Worker) + Node ≥ 24 for headless (ADR-003). | Worker messaging cost vs. isolation and frame-rate independence. |
| Simulation architecture | Modular monolith; next-event DES + gated fixed micro step; data-oriented SoA domain stores (ADR-001/006/010). | More upfront structure than "one loop", in exchange for scaling with activity. |
| Rendering | **Three.js** (WebGL2 renderer, ported V2 shaders), WebGPU evaluated in Phase 5 (ADR-021). | Mature, known stack vs. WebGPU compute benefits later. |
| Data structures | SoA typed arrays, CSR graphs, binary heaps / calendar queue, STR R-tree, uniform grids, arenas. | Less ergonomic than objects; much less GC and memory. |
| Navigation | A* with ALT landmarks (walk, road), time-dependent link costs, RAPTOR (transit), skims for choice, meso link-queue model (ADR-015/016). | Implementation effort vs. proven scalability. |
| AI | Agenda planner + utility selection + hierarchical FSM (ADR-012). No BT/GOAP. | Less expressive per agent than GOAP; far cheaper, debuggable, deterministic. |
| Persistence | Versioned chunked binary snapshots + command logs; `CompressionStream`; IndexedDB (browser) / files (Node) (ADR-023). | Custom format vs. JSON simplicity; JSON is 5–10× larger and slower. |
| Config | JSON data packs + Zod schemas, generated TS types (ADR-025). | Runtime validation cost at load only. |
| Testing | Vitest (unit, property with fast-check), headless scenario tests, golden determinism hashes, Playwright visual tests (ADR-026). | — |
| Build | pnpm workspaces, TypeScript project references, Vite for the web app, esbuild/tsx for Node, dependency-cruiser (ADR-024). | — |
| Asset pipeline | Procedural first (ported V2 recipes); optional authored assets as glTF 2.0 + KTX2 (Basis) via a build step; Git LFS for sources (`RENDERING_ARCHITECTURE.md` §8). | — |
| Profiling | Chrome DevTools Performance + `performance.measure` marks in host (not in domains), Node `--cpu-prof`, built-in per-phase tick telemetry, Spector.js / Safari GPU tools for rendering, custom bench harness (`PERFORMANCE_STRATEGY.md` §8). | — |

---

## 11. Cross-cutting concerns

- **Configuration:** `SimConfig` (seed, size preset, data-pack ids and versions, fidelity policy,
  feature flags) is part of every snapshot and log header. Changing config changes the
  deterministic identity of a run.
- **Errors:** domains never throw for expected outcomes (use `Result`). Invariant violations throw
  `InvariantError` in debug/test and are counted + logged in release (with an option to halt).
- **Logging:** structured, levelled, sim-time stamped, written through `kernel/log` into a ring
  buffer; the host forwards to console or file. No `console.*` in domains (lint).
- **Observability:** per-phase timings, counters (journeys started, admissions refused, events
  active), histograms. Exposed through the inspection API and the bench harness.
- **Security/privacy:** none of note (offline, local). Save files are untrusted input: the loader
  validates versions, bounds and checksums.

---

## 12. Architectural risks and bottlenecks

| # | Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- | --- |
| R1 | Routing cost dominates at 50k citizens (≈150k journeys/day). | High | High | Plan reuse (habitual routes), skims for choice, ALT, route cache keyed by (origin node, dest node, time band), bounded per-tick replanning queue, optional route workers (ADR-027). |
| R2 | Micro↔meso transitions cause visible pops or conservation bugs. | High | Medium | Transitions only at link/edge boundaries; conservation invariants after every transition batch; fade in presentation; fuzz tests crossing the boundary. |
| R3 | Honest time makes 1× feel slow and 60× feel frantic. | Medium | Medium | Speed presets, automatic fidelity, cinematic follow; product decision U1 in §13. |
| R4 | Determinism broken by iteration order, floating point or worker timing. | Medium | High | Lint bans, kernel collections, dmath, order-applied route results, CI hash comparison every PR. |
| R5 | General road-graph junction geometry is hard (V2 had only grids). | High | Medium | Constrain generator to 3–4-leg junctions with 60°–120° angles in 3.0; junction builder with validation; fallback simplification. |
| R6 | Event consequences become spaghetti. | Medium | High | Impositions as the only effect channel; four kinds in 3.0 (ADR-043); scenario tests for each event type. |
| R7 | Worker ↔ main bandwidth or latency causes stutter. | Low | Medium | Interest management (attention region), transferable buffers, interpolation delay of one frame. |
| R8 | Memory growth over months (logs, journeys, ledgers). | Medium | Medium | Ring buffers, daily compaction of ledgers into summaries, arenas with free lists, soak tests. |
| R9 | Scope: too many domains before anything is visible. | High | Medium | Roadmap delivers a visible, headless-tested vertical slice per phase. |
| R10 | Safari/WebKit differences (worker perf, WebGL extensions). | Medium | Low | Chrome is the reference; Safari in the browser test matrix from Phase 5. |

---

## 13. Assumptions and unresolved decisions

### 13.1 Assumptions

| # | Assumption |
| --- | --- |
| A1 | Desktop browsers only; mobile devices are not targets for 3.0. |
| A2 | One city per session, up to ~4 × 4 km developed area at the "large" preset. |
| A3 | Right-hand traffic (configurable later in the data pack). |
| A4 | Offline operation: no server component, no network at runtime. |
| A5 | The team (human + AI agents) works in TypeScript; no dedicated Rust/C++ engineers. |
| A6 | Determinism is required bit-exact on V8 (Chrome, Edge, Node) and best-effort elsewhere. |
| A7 | Demographic modelling stays abstract (age, life stage, education, income band); no sensitive attributes are modelled. |

### 13.2 Unresolved decisions (owner: product/architecture)

| # | Question | Default until decided |
| --- | --- | --- |
| U1 | Default viewing speed and whether to offer a "diorama time" presentation mode. | Honest time; default 5×; presets up to 600×. |
| U2 | Single-file offline HTML as a required deliverable? | Optional secondary build; primary is a static site. |
| U3 | WebGPU migration timing. | Evaluate in Phase 5; WebGL2 until then. |
| U4 | Rail: grade-separated only, or level crossings too? | Grade-separated in 3.0; level crossings designed, implemented later. |
| U5 | Taxis as a separate fleet or citizens' jobs? | Open until after 3.0, which has no taxis (ADR-043). |
| U6 | Depth of business simulation in 3.0 (fixed prices vs. dynamic). | **Decided (2026-12-29, ADR-047):** fixed prices in 3.0. |
| U7 | Maximum supported city size. | 50,000 citizens, 4 × 4 km. |
