# Phase 1 architecture proposal: the living district (Deliverable A)

> **Scope review pending (2026-12-24).** [PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md) proposes
> reducing the Phase 1 scope, and [PHASE_1_PLAN.md](PHASE_1_PLAN.md) has been revised to match. Where
> this document differs, the review's proposals apply once the owner decides (review §7). This
> document will be updated after those decisions; until then it describes the original proposal.

**Status:** Proposed, for review. Nothing here is implemented. No source code changes until the
owner approves this proposal and the decisions in [PHASE_1_DECISIONS.md](PHASE_1_DECISIONS.md).
**Baseline:** `v3-development` at `e5be25c` (Phase 0 merged, post-merge audit merged).
**Authority:** `docs/architecture/ARCHITECTURE.md` stays authoritative. Where this proposal needs
something the specification does not say, or says differently, it is listed in §15 and decided in
an ADR (ADR-030 onwards). Nothing is silently overridden.

---

## 1. The question and the short answer

> What is the smallest meaningful simulation that proves the architecture can support an
> autonomous living city, and can be extended toward the long-term vision without major rework?

**Answer: a "living district" vertical slice.** About 100 citizens in about 40 households live in a
small, hand-authored district of roughly 1.8 × 0.4 km with homes, one school, two offices, three
shops and a café, a pedestrian network and one timetabled bus route. Each citizen plans a day from
its obligations and needs, chooses where to go and how (walk or bus), travels through real
journeys owned by mobility, is admitted by facilities with capacities and opening hours, earns and
spends money through a double-entry economy core, and comes home. The run is deterministic,
saveable at any instant, runs headless and in the browser worker, and is visible on a 2D debug map
with a citizen inspector.

It is the smallest slice that exercises **every architectural mechanism that later phases depend
on** with real state transitions:

| Mechanism the long-term city needs | Where Phase 1 proves it |
| --- | --- |
| Single-owner state with queries, requests and messages (ADR-011) | citizens ↔ facilities ↔ mobility ↔ economy, under the ownership audit |
| The two-phase location hand-over (ARCHITECTURE §7.3) | every trip: facility → journey → facility; conservation checked every game minute |
| Agenda + utility + HFSM decisions (ADR-012) at DES cost (ADR-006) | ~15 decision points per citizen per day, no per-step citizen updates |
| One Journey/Leg model for all modes (ADR-014) | walk, wait, ride and transfer legs in one journey |
| Shared resources with contention | bus capacity, shop and school capacity, opening hours gated by staff presence |
| Money coupled to behaviour (ADR-029) | wages, purchases and household budgets that change choices |
| Immutable world + mutable domain overlays (ARCHITECTURE §8) | world definition hashed, regenerated and verified on load |
| Determinism, snapshots and replay (ADR-008/009/023) | real domain state, saved mid-journey and mid-bus-ride |
| Simulation/presentation separation (P1, P2) | frames with entity sections, a renderer that can be killed without changing the hash |
| Scalability path (P10) | same code at 100, 1,000 and 10,000 citizens on synthetic replicated districts |

Everything else (procedural city generation, cars, micro simulation, rail, events, emergency
services, weather, social commitments, Three.js visuals) is deliberately left out and arrives on
interfaces that Phase 1 already uses (§3.2).

This **re-sequences the roadmap**: `DEVELOPMENT_ROADMAP.md` puts world generation alone in Phase 1
and citizens in Phase 2. ADR-030 records the conflict and the proposed new order.

---

## 2. What Phase 0 provides, and the gaps Phase 1 must close

### 2.1 Reused as is

| Phase 0 capability | Location | Phase 1 use |
| --- | --- | --- |
| Next-event advance loop, same-time passes, per-instant flushes | `packages/sim-host/src/simulation.ts` | Unchanged. All Phase 1 activity is DES. No micro participant is registered, so no 100 ms step ever runs (SD-9). |
| DES scheduler: `(time, order, seq)`, lazy cancel, reschedule, recurring series, far queue | `packages/kernel/src/scheduler/` | One pending wake-up per citizen; bus stop arrivals; facility opening/closing; payroll. |
| Keyed RNG (`rand`, `rand53`) and sequential streams | `packages/kernel/src/rng/` | Runtime choices keyed by `(stream, citizen, day·64+slot)`; population synthesis and district building use sequential streams. |
| `dmath` | `packages/kernel/src/dmath/` | `exp` for softmax and logistic response curves. |
| SoA tables, arenas, generational handles, `forEachLive` | `packages/kernel/src/store/` | Every domain store. |
| Message bus (numbers-only payloads, depth limit 8) | `packages/kernel/src/messages/bus.ts` | `JourneyArrived`, `FacilityOpened`, `WagesPaid`, `DayStarted`, … |
| Command queue and log (D1) | `packages/kernel/src/commands/` | A few domain commands (§12.4); replay. |
| State hashing per store column, minute hashes, `hashDetail` | `packages/kernel/src/hash/`, sim-host | Determinism checks on real domains. |
| CSSNAP snapshots, all-or-nothing restore, migrations hook | `packages/kernel/src/snapshot/` | Save/load of every domain store; first real schema manifests. |
| Ownership audit (D7) | `packages/kernel/src/store/audit.ts` | Kept on in tests; extended for request scopes (§2.2 G2). |
| Closed kind registries (events, streams, messages, commands) | `packages/contracts/src/kinds.ts` | Each Phase 1 domain declares its own kinds. |
| Data-pack loader, strict JSON, pack hash | `packages/data/src/` | First content pack (`core`), section schemas owned by consuming packages. |
| `SimConfig`, run identity | `packages/sim-host/src/config.ts` | `sizePreset` selects the district preset; `domains.*` carries per-domain settings. |
| Pacer, `PacedHost`, `WorkerHost`, `WorkerClient`, `NodeHost` | sim-host | Unchanged pacing; worker hosts the city modules instead of the shell domain. |
| Headless CLI (`run`, `verify`, `bench`, `probe`), determinism-diff, Chrome determinism harness, bench harness | `apps/headless`, `tools/*` | Extended from the toy domain to the district (§13). |
| Dependency rules for future packages | `.dependency-cruiser.cjs` | Already declare `world`, `worldgen`, the L2 domains and `presentation`. |

### 2.2 Gaps found in the code (each closed by a named PR in the plan)

| # | Gap | Evidence | Consequence if ignored | Closed by |
| --- | --- | --- | --- | --- |
| G1 | No world lifecycle: domains receive no world, and restore refuses any snapshot with a world | `RegisterContext` has no world; `simulation.ts` line ~302 returns `incompatible` when `worldHash !== 0`; `worldHash: 0` at save | No domain can be built on a city; no save/load of a city | ADR-031, PR 3 |
| G2 | **Synchronous cross-domain requests are not supported by the ownership audit.** The audit hashes every store the *dispatching* domain does not own before and after the handler. A citizens handler calling `facilities.requestEntry` (which writes facility occupancy) is reported as an `OwnershipViolation`. | `packages/kernel/src/store/audit.ts` `run(dispatcher, fn)`; `simulation.ts` wraps every event, message and command handler | ARCHITECTURE §7.2 cannot be implemented without either disabling the audit or turning every request into an asynchronous message | ADR-032, PR 1 |
| G3 | No port mechanism: the implemented `DomainModule` (PHASE_0_PLAN §4.7) has no `ports`; ARCHITECTURE §6 does | `packages/sim-host/src/domain.ts` | Domains would wire each other ad hoc in apps, twice (web and headless) | ADR-032, PR 1 |
| G4 | Client queries are a fixed host list (`host.*`) | `WORKER_QUERY_KINDS` in `worker-host.ts` | No citizen/facility inspection; scenario assertions have nothing to read | ADR-036, PR 4 |
| G5 | Frames carry a header only; no entity sections, no static world hand-off | `packages/protocol/src/frame.ts` ("entity sections arrive with the systems that fill them") | Nothing to render | ADR-036, PR 14 |
| G6 | NaN in hashed or snapshotted `f64` columns is CPU-dependent (sign bit) | Post-merge audit O2 | Cross-CPU determinism break as soon as a domain stores a NaN | PR 0 (owner already chose this in principle) |
| G7 | `worldgen` may not import `data`, but `WORLD_GENERATION.md` says it depends on data packs | `.dependency-cruiser.cjs` `worldgen: ['world', 'kernel']` vs `WORLD_GENERATION.md` header | The district template cannot be validated with the data loader inside worldgen | ADR-031, PR 3 |
| G8 | No persistent external identity: handles reuse slots | `store/table.ts` (8-bit generations, LIFO reuse) | Logs, tests, UI follow and future births/deaths would refer to reused handles | ADR-033, PR 2 onward |
| G9 | No scenario runner with assertions | `apps/headless/src/cli.ts` has `run`, `verify`, `bench`, `probe` | The end-to-end district scenario cannot be an automated test | PR 4 |
| G10 | Arenas store one u32 length word per element | PHASE_0_REPORT §2.1 | Snapshot size overhead for agenda/path arenas | Avoided by design (§10.3): Phase 1 keeps variable-length data in tables; the format change stays deferred |

---

## 3. Scope

### 3.1 In Phase 1

| Area | Included |
| --- | --- |
| World | Immutable `WorldDefinition` subset: pedestrian graph, road links used by the bus, facilities with capabilities, capacities and entrances, one transit route with stop points, pattern, timetable and depot. Spatial and capability indexes. Validation and hash. Built deterministically from an authored district template; a replicator builds larger synthetic worlds for scale tests. |
| Environment | Calendar (weekday/weekend, holidays from data), `DayStarted`, sunrise/sunset values for presentation. No weather. |
| Facilities | Capabilities `Residence`, `Workplace`, `Education`, `Retail`, `FoodService`, `Depot`; occupancy by role; opening hours from type templates; staffed opening; admission with capacity; refusal reasons. |
| Economy core | Accounts (household, business, external), double-entry postings, daily ledger summaries with bounded detail retention, job positions from Workplace capacity, weekly payroll, fixed price lists, purchases, attendance and lateness records. |
| Citizens | Population synthesis (households, persons aged 11+, schooling, jobs, traits), analytic needs (energy, hunger, leisure; household supplies), daily agenda planner, utility selection at decision points, execution HFSM, reactions to refusals and missed buses, decision traces for followed citizens. |
| Mobility | Meso only: walk legs on the pedestrian graph (A*), one bus route operated by timetable with capacity, dwell, boarding queues and onboard manifests, wait/ride/transfer legs, journey planner with walk and walk+bus options, position derivation for frames. |
| Host and protocol | Ports and request scopes, world lifecycle, domain query registry, frame entity sections, static world hand-off. |
| Presentation | `packages/presentation` with frame buffering, interpolation and a Canvas 2D debug map; `apps/web` shows the map, the clock, a citizen inspector and follow highlighting. |
| Tooling | Headless `scenario` and `inspect` commands; determinism, save/load and Chrome equivalence on the district; benchmark suite `g1s` (100/1k/10k). |

### 3.2 Deliberately excluded (and where each lands)

| Excluded | Why it is safe to defer | Interface Phase 1 already uses |
| --- | --- | --- |
| Procedural generation W1–W13 | Generation is large (roadmap size L) and produces no behaviour; an authored template proves the world model the generator must target | `WorldDefinition`, `world` validators, `worldHash` in snapshots |
| Cars, parking, taxis, road congestion | Needs the micro/meso road model (roadmap Phase 3, XL) | `Leg` union, `LegExecutor`, `JourneyPlanner.options()` |
| Micro simulation of any kind | No continuous motion is needed to prove behaviour; meso positions interpolate | `MicroParticipant` hook stays registered-empty |
| Rail, RAPTOR, multi-route transit | One route needs no network-wide search | `RouteService.transit()` signature |
| Children under 11 and escort duties | Require shared commitments and party journeys (ADR-028) | Household membership, `Commitment` is not created |
| Explicit social ties, invitations, group activities | ADR-028 needs a protocol of invitations and party journeys; tie evolution without it has little behavioural effect | Citizen `uid`, household table |
| Weather, city events, impositions, emergency | No hazard or event model yet | Same-time order classes already reserve `cityevents` and `emergency` |
| Stock, production, freight, rent, dynamic prices | Needs freight journeys (Phase 7) | `purchase()` already returns `Refusal` (out of stock never happens yet) |
| Attention regions, fidelity governor | Meso-only run has nothing to switch | `fidelity` in `SimConfig`, governor command hook |
| Three.js scene, V2 visual parity, UI framework | Visual work must not drive simulation design | Frame schema, static world hand-off, `presentation` package boundary |
| Population dynamics, migration, job market | Post-3.0 (roadmap 9+) | `uid` monotonic, `PositionVacated` message kind reserved |

---

## 4. System overview

```mermaid
flowchart LR
  subgraph Main["Browser main thread"]
    WEB["apps/web\n(clock, controls,\ninspector panel)"]
    PRES["presentation\nFrameBuffer · Interpolator ·\nDebugMap (Canvas 2D)"]
    CLIENT["WorkerClient"]
    WEB --> PRES
    WEB --> CLIENT
  end
  subgraph Worker["Simulation worker (one thread)"]
    HOST["sim-host\nadvance loop · ports & request scopes ·\nworld lifecycle · queries · frames · save/load"]
    subgraph Domains["L2 domains (Phase 1)"]
      ENV["environment"]
      FAC["facilities"]
      ECO["economy"]
      CIT["citizens"]
      MOB["mobility (meso)"]
    end
    WG["worldgen\n(district builder)"]
    W["world\n(WorldView, indexes)"]
    K["kernel · contracts · data"]
    HOST --> Domains
    HOST --> WG --> W
    Domains --> W
    Domains --> K
  end
  CLIENT <-- "commands, queries ⇄\nframes (sections), query results,\nstatic world (once)" --> HOST
  subgraph Node["apps/headless"]
    CLI["run · verify · scenario ·\ninspect · probe · bench"] --> HOST2["sim-host (same code)"]
  end
```

- One simulation thread mutates all state (ADR-027). Phase 1 uses no route workers.
- `sim-host` is the composition root: it builds the world, constructs the domain modules in
  dependency order, wires ports, and is the only code that calls the advance loop.
- `presentation` imports only `world` (static geometry types) and `protocol` (ARCHITECTURE §5
  rule 3). It never imports a domain.

---

## 5. Domain boundaries and data ownership

### 5.1 Ownership matrix for Phase 1

| State | Owner | Store(s) | Readers | Other writers |
| --- | --- | --- | --- | --- |
| District geometry, networks, facility definitions, transit supply | `world` (immutable) | typed arrays private to the `world` package behind a read-only `WorldView` API (§5.2), not kernel stores | everyone, incl. presentation (its own copy, §12.1) | none |
| Calendar facts (holidays), daylight values | `environment` | `calendarDay` (small) | everyone | none |
| Facility runtime: open state, occupancy by role, staff present | `facilities` | `facilityState`, `occupant` | everyone via ports/views | requests `requestEntry`, `leave` |
| Accounts, postings, ledger days, positions, prices, attendance | `economy` | `account`, `posting`, `ledgerDay`, `position`, `attendance` | everyone via ports | requests `purchase`, `recordAttendance` |
| Citizens, households, needs, agendas, HFSM state, location while not travelling | `citizens` | `citizen`, `household`, `agendaItem` | everyone via views | none |
| Journeys, legs, travellers' positions, bus vehicles, stop queues, manifests | `mobility` | `journey`, `leg`, `vehicle`, `trip`, `stopQueue`, `manifest` | everyone via ports | requests `startJourney`, `cancelJourney` |
| Clock, scheduler, RNG keys, command log, world hash | `sim-host`/`kernel` | kernel objects | everyone | none |

A citizen's location is `AtFacility(f)` (owned by citizens, mirrored by facilities occupancy) or
`InJourney(j)` (position owned by mobility). The two-phase hand-over of ARCHITECTURE §7.3 is
implemented exactly (§6.1). Conservation invariant CS-4 holds at every minute:
`Σ citizens = Σ facility occupants + Σ travellers in journeys`.

### 5.2 Domain responsibilities, ports and messages

Ports are typed interfaces in each domain's `src/ports.ts` (the only file another domain may
import, enforced by `domain-ports-only`). Requests are synchronous and run in the owner's request
scope (ADR-032).

**`world` (L1, no state, no kinds).** `WorldDefinition` subset (§9 of `WORLD_GENERATION.md`
types, trimmed): `peds` (CSR graph: nodes, edges with length and width class), `roads` (links with
polyline, length, speed limit; only those the bus uses), `facilities` (`FacilityDef` with
`typeId`, capability instances, capacities, entrances → ped nodes), `transit` (stop points → ped
nodes, one route, patterns as stop sequences mapped to road links, trips as stop-time arrays,
blocks, depot facility), `zones` (one zone per district replica, used only for statistics).
Indexes: facility-by-capability uniform grid (CSR buckets), packed R-tree over facility and edge
bounds for picking, ped-node nearest lookup. `validateWorld()` and `hashWorld()` are pure.

*Immutability boundary.* `Object.freeze` cannot make typed arrays immutable (freezing a non-empty
typed array throws `TypeError: Cannot freeze array buffer views with elements`, checked on Node
24), so the world is **not** a set of frozen arrays. Instead the backing typed arrays are private
to the `world` package, and every other package sees only a read-only `WorldView`:
scalar accessors (`facility(i).capacity(role)`, `pedEdge(e).length`), CSR neighbour iteration by
callback or index range, and copy-out helpers that write into a caller-provided buffer. No public
API returns a backing typed array or a view of its buffer. Plain metadata objects (ids, names,
type ids) are deep-frozen as usual. As a second line of defence, tests re-hash the world at the end
of every scenario and determinism run and assert that the hash still equals `worldHash` (a write
through package-internal code would show up there), and the debug invariant sampler does the same
daily.

*Construction input versus public type.* Two distinct types, so the boundary is unambiguous:

| Type | What it is | Who sees it |
| --- | --- | --- |
| `WorldParts` | Construction input only: a plain record of typed arrays and metadata (CSR offsets and targets, facility columns, stop times, …), exported by `world` for builders | `worldgen` (and test fixtures) while building |
| `WorldView` | The **only** public world type: an opaque class instance with private fields (`#…`), read-only accessors, iteration and copy-out helpers, `hash` | everyone, incl. domains, sim-host and presentation |

`world.createWorld(parts: WorldParts): Result<WorldView, WorldIssue[]>` is the single constructor.
It **copies** every typed array from `parts` into storage it allocates itself, then validates and
hashes the copy, so a builder that keeps (or later mutates) its `parts` arrays cannot alias the
world. `deserializeWorld(bytes)` also returns a `WorldView` built from its own buffers. In this
document and in ADR-031, "`WorldDefinition`" names the logical content of the world
(`WORLD_GENERATION.md` §3); its implemented public form is `WorldView`. The copy costs one pass
over a few MB once per run.

**`worldgen` (L1).** `buildDistrict(template, replicas, rng) → Result<WorldView, WorldIssue[]>`:
it assembles a `WorldParts` record internally, passes it to `world.createWorld`, and returns only
the resulting `WorldView` (the parts never leave `worldgen`). The template is a
data-pack section (`district`), authored as JSON; the replicator places `n` copies on a lattice
with inter-replica pedestrian links and gives each replica its own bus route. It is the seed of
the real generator, not a parallel system: its output type and validators are the ones W13 will
use (ADR-031).

**`environment` (order 0).** Ports: `calendar.dayKind(day)`, `daylight(day) → {sunrise, sunset}`.
Messages: `DayStarted{day, dayKind}` at 00:00 (recurring). Commands: `declareHoliday{day, on}`
(SIMULATION §6 already lists it). It does not wrap the clock; `ClockView` stays the time source.

**`facilities` (order 30).** Capability modules (ARCHITECTURE §6.5.1) registered in a capability
registry. Ports: `findCandidates(activity, near, t, k, filter)` (capability grid + exact walk
time from the travel-time cache, §8), `requestEntry(citizen, facility, activity, role, t) →
Admitted | Refused{Closed|Full|NotEligible}`, `leave(citizen, facility, t)`, `occupancy(facility,
role)`, `isOpen(facility, t)`, `openingHours(facility, day)`. Messages: `FacilityOpened`,
`FacilityClosed{facility, reason}`, `StaffShortage{facility}`. Events: scheduled opening and
closing times per facility. Staffed capabilities open only when `staffPresent ≥ minStaff` (data;
0 disables the rule), so a late bus can delay a shop opening.

**`economy` (order 40, imports no domain).** Ports as ARCHITECTURE §6.7.2, trimmed:
`balance`, `discretionaryBudget(household, t)`, `price(business, item, t)`, `positionOf(citizen)`,
`shift(position, day)`, `purchase(payer, business, basket, t) → Receipt | Refusal`,
`recordAttendance(position, day, arrived)`. Job positions and businesses are created at init from
`WorldDefinition` facilities (economy reads the world, never the facilities domain). Payroll is a
weekly recurring event; office businesses earn a daily external revenue posting so the money
supply is closed by the explicit external account. Messages: `WagesPaid{household, amount}`.

**`citizens` (order 50).** Owns population, needs, agendas, decisions and execution (§7).
Consumes `facilities`, `economy` and `mobility` ports. Subscribes to `JourneyArrived`,
`JourneyDisrupted`, `FacilityClosed`, `DayStarted`, `WagesPaid`. Owns no other domain's state and
caches nothing from other domains except pure functions of the immutable world.

**`mobility` (order 60).** `JourneyPlanner.options(request) → JourneyOption[]` (walk; walk + bus
+ walk), `JourneyManager.start(option, travellers) → JourneyId`, `cancel`, `get`; leg executors
`walk`, `wait`, `ride`, `transfer`; `TransitOps` for the bus (blocks, pull-out, stop arrivals,
dwell, boarding, manifests); `positionOf(citizen, t)` and `vehicleState(v, t)` for frames.
Messages: `JourneyStarted`, `JourneyArrived{journey, citizen, facility}`,
`JourneyDisrupted{journey, cause}` (Phase 1 causes: `deniedBoarding`, `noService`). Calls
`facilities.leave` during `start` (hand-over step 2).

### 5.3 Dependencies

```mermaid
flowchart TB
  CIT["citizens"] --> MOB["mobility"]
  CIT --> FAC["facilities"]
  CIT --> ECO["economy"]
  MOB --> FAC
  MOB --> ECO
  FAC --> ENV["environment"]
  MOB --> ENV
  CIT -.-> ENV
  ENV & FAC & ECO & CIT & MOB --> W["world"]
  WG["worldgen"] --> W
  WG --> D["data"]
  W --> K["kernel"]
  HOST["sim-host"] --> CIT & MOB & FAC & ECO & ENV & WG
  PRES["presentation"] --> W
  PRES --> P["protocol"]
```

Every solid arrow already exists in `.dependency-cruiser.cjs` except `worldgen → data` (G7,
ADR-031). `citizens → environment` is drawn dashed because the current rules do not allow it
(ARCHITECTURE §5.1 has no such edge); citizens read the calendar through `ClockView.dayKind` and
the `DayStarted` message, so no new edge is needed. `mobility → economy` is allowed but unused in
Phase 1 (fares are deferred).

---

## 6. Event and message flows

### 6.1 A commute on foot (hand-over and admission)

```mermaid
sequenceDiagram
  participant S as scheduler
  participant C as citizens
  participant M as mobility
  participant F as facilities
  participant E as economy
  S->>C: wake(citizen) at 07:41:05 (agenda item "work" due)
  C->>M: options(from=home, to=office, departAfter=now, arriveBy=shiftStart)
  M-->>C: [walk 22 min, walk+bus+walk 14 min]
  C->>C: utility choice (keyed RNG draw), trace if followed
  C->>M: start(option) [request scope: mobility]
  M->>F: leave(citizen, home) [request scope: facilities]
  M-->>C: JourneyId
  C->>C: location = InJourney(j), state = Travelling
  Note over M: walk leg = one DES event at its end, position interpolated on demand
  M--)C: JourneyArrived{j, office} (message, same instant)
  C->>F: requestEntry(citizen, office, work, staff)
  F-->>C: Admitted
  C->>E: recordAttendance(position, day, arrived=now)
  C->>C: location = AtFacility(office), activity work, wake at plannedEnd
```

Ownership never lapses: during `start` the citizen moves from facility occupancy to the journey's
traveller list inside one request; on arrival it stays in the journey (state `awaitingEntry`)
until `requestEntry` returns. If admission is refused, the citizen decides immediately (another
facility, wait, or go home) and mobility extends the journey (ARCHITECTURE §7.3).

### 6.2 A bus ride (shared resource, capacity, timetable)

```mermaid
sequenceDiagram
  participant S as scheduler
  participant T as mobility.TransitOps
  participant J as mobility.JourneyManager
  participant C as citizens
  J->>J: walk leg done → wait leg: enqueue citizen at stop point P (FIFO)
  S->>T: busArrives(vehicle, trip, stop P) at scheduled time + delay
  T->>T: alight riders whose alight stop = P (manifest pop)
  T->>J: legDone for alighting travellers (→ next walk leg)
  T->>T: board queue in FIFO order up to capacity, manifest insert sorted by alight stop
  T->>T: dwell = t0 + a·alighting + b·boarding → schedule departure
  T->>J: legDone(wait) for boarded travellers (→ ride leg)
  T--)C: JourneyDisrupted{cause: deniedBoarding} for those left (2nd denial)
  C->>C: decide: keep waiting, walk instead, or give up
  S->>T: busDeparts → schedule next stop arrival (run time from link lengths)
```

Dwell depends on how many people board, so a crowded morning bus runs late, and the delay
propagates along the block. That is an emergent timetable effect from a few lines of state, which
is why the bus is in Phase 1 (ADR-035).

### 6.3 Purchases and money

`shop.grocery` completes → citizens call `economy.purchase(householdAccount, business, basket, t)`
→ a posting household → business → household `supplies` restored (citizens-owned). `eat.out`
works the same way. Weekly payroll posts business → household and emits `WagesPaid`; citizens
refresh the household's discretionary budget, which the utility reads through `affordability`.
The daily ledger compaction turns postings older than 7 days into `ledgerDay` rows (bounded
memory, ARCHITECTURE §6.7.1).

### 6.4 Refusal and re-decision

A citizen arrives at a shop that closed because no staff member has arrived (the cashier's bus is
late) → `Refused{Closed}` → the citizen is still owned by mobility at the entrance → a decision
point: next candidate shop (journey extended), wait (short `wait.atEntrance` activity with
patience), or drop the item and go home. All three are utilities over the same candidate model.

---

## 7. Citizen decision architecture

### 7.1 Evaluation of approaches (for a large deterministic simulation)

ADR-012 already chose agenda + utility + HFSM and rejected behaviour trees and GOAP. Phase 1
re-examines that choice against the actual kernel and confirms it (ADR-034):

| Approach | Cost model in a DES kernel | Determinism | Explainability | Verdict for Phase 1 |
| --- | --- | --- | --- | --- |
| Finite-state machine | O(1) per transition; transitions are events | trivial | high | Inside executors only (bus boarding, queueing). |
| Hierarchical FSM | O(1); parent-state interrupts map to cancel + new wake-up | trivial | high | **Execution layer.** |
| Behaviour tree | Needs ticking or an event-driven variant; ticking 10k agents defeats DES | possible but order-sensitive | medium | Rejected. Long activities make ticking waste; event-driven BTs reinvent the HFSM. |
| Utility AI | O(candidates × considerations) only at decision points | yes, with keyed sampling and total tie-breaks | high (score traces) | **Choice layer.** |
| GOAP | A* over actions per decision; cost grows with action count; plans invalidated by others' actions | possible, expensive | medium | Rejected. The day is a scheduling problem with time windows, not a STRIPS problem. |
| Rule-based system | Rule matching per decision | yes | medium; rule interactions grow opaque | Rules appear only as vetoes (closed, unaffordable, not eligible). |
| HTN | Decomposition of a day into tasks; good for templates | yes | high | The agenda planner *is* a one-level HTN (day template → windows → items); a general HTN engine is premature. |
| Reinforcement learning | Inference per decision; training outside the sim | only if inference is bit-exact and policies are frozen data | low | Not in Phase 1. A policy seam (§7.6) keeps it possible. |

### 7.2 The seven layers and where each lives

| # | Layer | Phase 1 representation | Cost |
| --- | --- | --- | --- |
| 1 | Needs and internal state | Analytic needs in **fixed point**: per citizen `needBase[i]` (i32, scale 10⁶) and one `needT0` (SimTime). The current activity determines rates (data). `n(t) = clamp(n0 + rate·(t − t0))` in integer arithmetic. Household `supplies` the same way. Money is economy-owned and read through `discretionaryBudget`. | O(1) to read; rebased only at activity changes |
| 2 | Goals and intentions | Today's **agenda**: ordered `agendaItem` rows (activity, place or flexible, earliest/latest start as time of day, duration, priority, state). Long-term goals (career, savings target) are traits/parameters in Phase 1. | planned once per day (~20–50 µs) |
| 3 | Decision making | **Utility selector**: candidates → considerations via data-defined response curves → weighted geometric mean (zero vetoes) → softmax with per-decision temperature → keyed RNG sample | ≤ 40 µs per decision [E] |
| 4 | Activity selection | Decision types: `nextActivity`, `placeFor(activity)`, `modeFor(trip)`, `onRefusal`, `onDisruption` | ~15 decisions per citizen-day [E] |
| 5 | Action execution | **HFSM** (u8 state): `AtPlace{Performing, Deciding}`, `Travelling{OnJourney, AwaitingEntry}`, `Waiting{AtEntrance}`; transitions are table-driven; entry actions issue requests and schedule the wake-up | O(1) |
| 6 | Scheduled events | **Exactly one pending wake-up per citizen** (`pendingWake` event handle + `wakeReason` u8). On any state change the handle is rescheduled to `min(activity end, earliest need-threshold crossing, next agenda latest-start, slack check)`. | one heap entry per citizen; event count ∝ population, not time |
| 7 | State transitions | Transition table rows apply effects: rebase needs with the new activity's rates, change location (via requests), post purchases, mark agenda items done/missed | O(1) |

### 7.3 Decision points (no per-step decisions)

A citizen decides only when its wake-up fires or a message concerns it:

| Trigger | Mechanism |
| --- | --- |
| Agenda item end or due start | wake-up (activity `plannedEnd`, item `earliestStart`) |
| A need crosses its urgent threshold | wake-up at the analytically computed crossing time |
| Long idle at home | wake-up at `idleSince + 45 min` (slack check) |
| Journey arrived | `JourneyArrived` message |
| Entry refused | return value of `requestEntry` |
| Denied boarding twice, no service | `JourneyDisrupted` message |
| Facility closed while inside (end of day) | `FacilityClosed` message → leave |
| New day | `DayStarted` → agenda planned at the citizen's planning time (a wake-up, not a burst at 00:00) |

To avoid a synchronized burst, agenda planning is spread: each citizen plans at
`03:00 + (rand(seed, PLAN, citizen, day) × 30 min)`, rounded to whole seconds.

### 7.4 Agenda planning

1. Skeleton from obligations: work shift from `economy.shift(position, day)`, school timetable from
   the facility's `Education` capability, sleep window from traits.
2. Day template by life stage and day kind (data): e.g. `adult.weekday` = sleep, morning routine,
   obligation, lunch window, after-work window, evening window.
3. Flexible windows filled by projected need urgency and traits (cheap utility at plan time);
   places left `Flexible` and chosen when the item starts.
4. Feasibility: travel time between fixed places from the travel-time cache (§8.3), pushing or
   dropping low-priority items that do not fit.

The agenda is a plan; execution and reactions revise it. Items record `planned → active → done |
missed | dropped` so plausibility checks and KPIs read real state.

### 7.5 Utility details that matter for determinism

- Candidate lists are produced in a total order (score prior, then facility `uid`), so equal
  scores never depend on index layout.
- `exp` comes from `kernel/dmath`; weights and curve parameters come from the data pack (hashed
  into the run identity through `SimConfig.dataPacks`).
- Sampling uses `rand(seed, stream, citizenUid, day·64 + slot)` with a per-citizen slot counter
  stored in the citizen row, so a decision is a pure function of state (SIMULATION §7.1).
- Traces (candidates, considerations, scores, draw) are written only for followed citizens into a
  side channel the simulation never reads; tests assert hash equality with tracing on and off.

### 7.6 The policy seam and future reinforcement learning

The architecture must leave room for learned policies without compromising the kernel. Phase 1
builds the seam, not the learner:

```ts
// citizens/src/decide/policy.ts (Phase 1: one implementation, UtilityPolicy)
interface ChoicePolicy {
  readonly id: string;              // data-pack id, part of the run identity
  readonly featureSchema: number;   // version of the observation layout
  /** Pure: scores candidates from a fixed-layout observation. No state, no RNG, no I/O. */
  score(obs: Float64Array, candidates: Float64Array, n: number, out: Float64Array): void;
}
```

- **Observations** are fixed-layout feature vectors built from read-only views (needs, time of
  day, budget, candidate features such as walk time, price, crowding). The hand-tuned utility is
  one policy over these features; a learned policy is another over the same features.
- **Sampling stays in the citizens domain** with keyed RNG, so a policy never touches randomness.
- **Determinism rules for any future learned policy:** inference in plain TypeScript with a fixed
  operation order and `dmath` for non-linearities (or integer-quantized weights); weights are
  frozen data in a pack (hashed); no GPU, no WASM relaxed SIMD, no online learning in canonical
  runs. Under these rules a learned policy is as deterministic as the utility.
- **Training happens outside the simulation:** a future `tools/rl` harness drives `sim-host`
  headless, records `(observation, action, reward)` traces from the same side channel as decision
  traces, and trains offline. Training may be nondeterministic; the frozen result is data.
- **External agents** (for research) can act only through logged commands, so their runs replay
  exactly; this is slow and is a research mode, not a product mode.

This keeps ADR-012 intact: RL would replace the *scoring* inside one layer, never the agenda
structure, the HFSM or the ownership rules.

---

## 8. Simulation time and behavioural fidelity

### 8.1 Time

- One honest game time (ADR-005): integer ms `SimTime`. Speed changes only pacing.
- **Behavioural times are whole seconds.** Durations computed from floating values (walk time =
  length / speed) are converted with one shared rule, `ceilSeconds(x) = ceil(x)` in seconds then
  × 1000, so float rounding cannot move an event across a millisecond boundary on different
  engines, and distinct instants stay few. The bus timetable uses whole seconds too.
- Agenda times are `Duration` of day (i32 ms); absolute times are `SimTime` stored in `f64`
  columns (safe integers; G6 hardening applies).
- Daily structure: environment `DayStarted` at 00:00; staggered planning 03:00–03:30; facilities
  open/close by template; payroll weekly; ledger compaction daily at 00:05.

### 8.2 How behaviour stays believable without per-frame updates

| Concern | Mechanism |
| --- | --- |
| Needs drift continuously | Analytic linear model, threshold crossings scheduled exactly |
| Citizens appear to move | Meso legs store `(start time, duration, path)`; positions are interpolated at frame publication (`pos = along(path, (now − start)/duration)`) |
| Buses appear to move | Position from the current inter-stop segment and its scheduled run time |
| Activities last plausibly | Durations from data distributions sampled with keyed RNG |
| Variety | Softmax temperature per decision type; traits; staggered planning |
| Reaction speed | Decisions happen at the instant of the triggering message (same instant) |

### 8.3 Travel-time estimation

No zones or skims in Phase 1 (they need a city large enough to be worth it). Instead a
**facility-to-facility walk-time cache**: exact A* on the pedestrian graph, memoized by
`(entranceNode, entranceNode)`. Because the world is immutable and A* is deterministic, the cache
is a pure function of the world and is not simulation state: it is excluded from hashes and
snapshots, and a test asserts identical results with the cache disabled. Transit options add
`walk to stop + expected wait (half headway at that time) + scheduled run time + walk from stop`.

### 8.4 Fidelity

Phase 1 is canonical and all-meso. Citizens are T0/T1 only (CITIZEN_SYSTEM §13). Because the
decision model is identical in all tiers, adding micro walking later (Phase 3) changes how a walk
leg is executed, not how citizens decide.

---

## 9. Simulation lifecycle

```mermaid
flowchart TB
  A["SimConfig + data packs\n(validated, hashed)"] --> B["worldgen.buildDistrict(template, replicas)\n(sequential streams w/district/*)"]
  B --> C["world.validate + world.hash → worldHash"]
  C --> D["sim-host: construct modules in order\nenvironment → facilities → economy → citizens → mobility"]
  D --> E["register(): stores, kinds, ports, queries,\nframe contributors; seal registries"]
  E --> F{"fresh or restore?"}
  F -->|fresh| G["init(): positions & businesses (economy),\nfacility state (facilities),\npopulation synthesis (citizens),\nbus blocks (mobility)"]
  F -->|restore| H["rebuild world from config,\nverify worldHash = snapshot header,\nrestore stores all-or-nothing"]
  G --> R["run: advanceTo / pacing"]
  H --> R
  R --> S["save: stores + kernel chunks,\nheader.worldHash ≠ 0"]
```

- Initialization order matters: economy creates job positions from world Workplace capacities
  before citizens synthesize the population, then citizens hire into positions through
  `economy.hire` (a request during init, in the economy's request scope).
- Population synthesis uses sequential streams `popsynth/<stage>` (SIMULATION §7.1 kind 1), not
  keyed runtime streams.
- Restore never re-runs synthesis; the world is regenerated and its hash must equal the header's,
  otherwise restore fails with `incompatible` (ADR-031).

---

## 10. Scalability analysis

### 10.1 Event volume [E]

| Source | Events per citizen per day | Notes |
| --- | --- | --- |
| Wake-ups (activity ends, need thresholds, slack, planning) | 12–20 | one pending at a time |
| Walk legs | 3–6 | one event per leg end |
| Bus: waits/rides | 0–4 | stop arrival events are per bus, not per rider |
| Messages handled | 4–8 | arrivals, payroll, day start |
| **Total** | **~25–40** | 10k citizens ≈ 0.25–0.4 M events per game day |

Per bus: ~2 events per stop per trip (arrive, depart). One route with 6 stops and ~90 trips a day is
~1,000 events, negligible.

For comparison, the Phase 0 toy day measured 1.59 M events and 0.31 M messages in 3.56 s on the
M1 Pro (≈ 2.2 µs per event including the toy's own work; PHASE_0_REPORT §3.2). Citizen events
are heavier because of decisions: at ~15 decisions × ≤ 40 µs, decisions cost ≤ 0.6 ms per
citizen-day, so **≤ 6 s per game day at 10k for decisions** in the worst case [E]. Walk A* on a
district graph with a warm cache is mostly cache hits. These are estimates to be replaced by [M]
values from the `g1s` suite (PR 17).

### 10.2 Memory [E]

| Store | Bytes per row | Rows at 10k citizens |
| --- | --- | --- |
| `citizen` (~30 columns: ids, demographics, needs fixed point, HFSM, location, wake handle, RNG slots) | ~140 | 10,000 |
| `household` | ~48 | ~4,000 |
| `agendaItem` (~10 per citizen, table rows, no arena) | ~36 | ~100,000 |
| `journey` + `leg` (only active ones live; freed on arrival) | ~64 + ~40 | ~1–2k live at peak |
| `account`, `posting` (7 days of detail), `ledgerDay` | ~24 / ~32 / ~40 | 4k / ~70k / ~28k |
| `facilityState`, `occupant` | ~32 / ~16 | 1k / 10k |

About 0.6 KB per citizen including agenda rows, ≈ 6 MB at 10k for store data, well under the
0.8 KB/citizen G2 target and the 250 MB sim-worker ceiling (PERFORMANCE §10.2). The world
definition for the 10k synthetic world is a few MB of typed arrays. These are [E] values measured
in PR 17.

### 10.3 Snapshot size

Store data ≈ 6 MB at 10k plus kernel chunks; Phase 0 measured 50k synthetic rows saving in 0.79 s
with deflate on the M1 Pro. Real data compresses better than keyed-random data. Phase 1 keeps
variable-length data (agenda items, legs, manifests) in **tables with handle links** rather than
arenas, which avoids the arena per-element length overhead (G10) without a kernel format change.
Paths are not stored at all: a walk leg stores origin/destination nodes and its route is
recomputed from the cache on demand for positions.

### 10.4 Indexing and update frequency

- Candidate search: facility-by-capability uniform grid (200 m cells, CSR), then exact walk times
  for the top k from the cache. Cost O(k), not O(facilities).
- Occupancy: per-facility counters (O(1)); the `occupant` table exists for inspection and the
  conservation invariant, not for search.
- No per-step updates anywhere; the only periodic work is housekeeping (minute hash, invariant
  sampling) and daily compaction.
- Hot-path rule: no allocation per event (reuse scratch buffers in candidate scoring and A*).

### 10.5 What 10k proves and what it does not

The 10k run uses a synthetic world of replicated districts. It proves event volume, decision
cost, memory, snapshot size and determinism at scale. It does not prove routing cost on a real
city graph, congestion, or transit network search; those are Phase 3/4 gates (G3, G4).

---

## 11. Integration with Phase 0 (what changes in existing packages)

| Package | Change | Why |
| --- | --- | --- |
| `kernel` | NaN canonicalization in f64 hashing and snapshot encoding (PR 0, owner decision O2); optional `-0` rejection in `checkCommand` (O3); `OwnershipAudit` request scopes (PR 1) | G6, G2 |
| `contracts` | No new mechanism. Each domain declares its kinds; handle brands for `Citizen`, `Facility`, … are `Handle<'name'>` strings, no shared types needed | — |
| `sim-host` | `RegisterContext.world`, `exposePorts`/`portsOf`, `queries`, `frames`; world lifecycle in create/restore; composition helper `createCityModules(config, packs)` shared by web and headless | G1, G3, G4, G5 |
| `protocol` | Frame schema 2 with typed sections; static world message; query kinds from the registry | G5 |
| `data` | None (section schemas live in consuming packages) | — |
| `.dependency-cruiser.cjs` | Allow `worldgen → data` | G7 |
| `apps/headless` | `scenario`, `inspect`; `run`/`verify`/`probe` accept `--world district` in addition to the toy | G9 |
| `apps/web` | Shell domain replaced by the city modules; debug map and inspector | §12 |
| `tools/bench`, `tools/chrome-determinism` | District workloads | §13 |

The toy domain stays as the kernel's test fixture; Phase 0 tests are not changed.

---

## 12. Rendering integration (minimum for Phase 1)

### 12.1 What the renderer receives

1. **Static world, once, as a dedicated copy.** Transferring an `ArrayBuffer` detaches it in the
   sender, and the worker keeps using its world for routing, candidate search and frames. So the
   worker never transfers its own world buffers: `world.serializeWorld(view)` writes a **fresh**
   buffer (one `ArrayBuffer` holding a header and all sections), and only that copy is transferred
   to the main thread, which rebuilds its own `WorldView` with `world.deserializeWorld` (presentation
   may import `world`) and checks its hash against the `worldHash` sent alongside. The worker's
   buffers are never in a transfer list; a test posts the copy and then asserts that the worker's
   world still answers queries, routes a walk and hashes to `worldHash` (PR 14). Shared memory
   (`SharedArrayBuffer`) is not used: it needs cross-origin isolation (ADR-004) and would let the
   main thread write simulation input. The copy costs one serialization per session (a few MB at
   10k citizens).
2. **Frames.** Frame schema 2 keeps the 24-byte header and adds a section table
   (`u16 kind, u16 version, u32 count, u32 byteOffset`) followed by fixed-stride sections:
   - `travellers` (16 B): citizen uid u32, x f32, z f32, mode u8, state u8, flags u16 (followed).
   - `vehicles` (20 B): vehicle id u32, x f32, z f32, heading u16, load u8, doors u8, route u16, pad.
   - `facilities` (8 B, only changed rows): facility index u32, occupancy u16, open u8, pad.
   Positions are computed at publish time from meso legs; publishing never creates instants.
   Without attention regions, all travellers are sent (≈ 10–20% of citizens at peak; ≤ 40 KB at
   10k). Frame contributors are registered by domains at `register()` and run read-only.
3. **Queries.** Domain query kinds registered with the host: `citizens.get{uid}`,
   `citizens.find{…}`, `facilities.get{index}`, `mobility.journey{citizenUid}`,
   `economy.account{holder}`. Answered between instants, read-only (audited in tests).

### 12.2 What the renderer shows in Phase 1

`packages/presentation` (new) contains `FrameBuffer` (2–3 frames, buffer recycling),
`Interpolator` (render time = latest − 100 ms of game time, RENDERING §3.2) and a Canvas 2D
**debug map**: pedestrian edges, road links, facility footprints coloured by capability and
occupancy, stops, buses with load, travellers as dots, followed citizen highlighted with its
remaining path. `apps/web` adds the clock and speed controls (existing), a citizen inspector panel
(DOM text from `citizens.get`), and follow (client-side highlight plus a host setting that turns on
decision traces; not a domain command, not part of the state hash).

### 12.3 Why not Three.js now

ADR-021 (Three.js WebGL2) stays the renderer decision. Phase 1 needs proof of the *contract*
(frames, interpolation, static world, queries, renderer isolation), not visuals. A Canvas 2D map
proves the contract with no new dependency and no visual scope pressure, and the frame buffer and
interpolator are the same code the Three.js renderer will use in Phase 5a. The debug map stays
useful later as a debug overlay. ADR-036 records this.

### 12.4 Commands from the client in Phase 1

Host-level (not logged, hash-neutral): `setSpeed`, `pause`, `resume`, `save`, `load`, `follow`
(trace on/off). Domain commands (logged, stamped `now + 1 ms`): `declareHoliday` (environment),
`setFacilityOpen{facility, open}` (facilities, a director action for tests and demos). Both are
validated by the protocol boundary that already refuses `-0`.

---

## 13. Determinism analysis

| Part | Deterministic? | How |
| --- | --- | --- |
| District building and population synthesis | Fully | Sequential forked streams per stage; inputs iterated in id order; world hash golden tests |
| Citizen decisions | Fully | Keyed RNG per citizen/day/slot; dmath; total-order candidate lists; data-pack weights hashed into identity |
| Needs, money | Fully, exactly | Fixed-point needs, integer cents |
| Routing and the travel-time cache | Fully | Deterministic A* with handle tie-breaks; cache is a pure function of the immutable world, excluded from state |
| Bus operations | Fully | Integer-second timetable; FIFO queues; dwell formula in integer ms |
| Snapshots | Fully | Kernel CSSNAP; world regenerated and hash-verified |
| Commands | Fully | D1 stamping; protocol refuses `-0`; O3 would close the kernel gap |
| Frames and rendering | **Not deterministic, by design** | Frames are sampled at wall-clock-dependent instants; positions are derived read-only. Tests assert that rendering on/off and frame rate do not change the state hash (RA-4). |
| Decision traces | Side channel | Never read by the simulation; hash equal with tracing on/off |
| Cross-engine (Safari, Firefox) | Best effort | ADR-009 unchanged |
| Future learned policies | Conditional | Only with frozen weights and deterministic inference (§7.6) |
| NaN in f64 columns | After PR 0 | Phase 1 design keeps persistent f64 state to absolute times only; PR 0 removes the residual risk |

---

## 14. Domain implementation order

| Domain | Status in Phase 1 | Reason for order |
| --- | --- | --- |
| Host: ports and request scopes | **Foundational, first** | Every domain interaction depends on it; it is the main unproven host mechanism (G2) |
| `world` | **Foundational** | Everything reads it; must be the type the future generator targets |
| `worldgen` (district builder) | Simplified | Authored template + replicator; real pipeline later |
| `environment` | Simplified | Calendar only; facilities and citizens need day kinds and holidays |
| `facilities` | **Foundational** | Places, capacities and hours are what citizens choose among |
| `economy` | Simplified core | No outgoing dependencies, easy to build early; money must exist before decisions use budgets |
| `citizens` (stores, synthesis) | **Foundational** | Needs world, facilities (Residence/Education seats) and economy (positions) |
| `mobility` (walk) | **Foundational** | Needed before any decision can leave home; testable with a fake citizens client |
| `citizens` (behaviour) | **Foundational** | Needs all of the above; first living day |
| `mobility` (bus) | Foundational for multimodality | After walking works, so the slice is valid before transit |
| Frames, presentation | Required, late | Visibility must not drive design; can start in parallel once world and walk positions exist |
| `cityevents`, `emergency`, weather, cars, rail, social commitments | Deferred | §3.2 |

---

## 15. Conflicts with and gaps in the existing specification

| # | Spec says | Phase 1 needs | Resolution |
| --- | --- | --- | --- |
| C1 | `DEVELOPMENT_ROADMAP.md`: Phase 1 = world model + generation v1; Phase 2 = citizens with stub travel | A behavioural vertical slice first | ADR-030 (re-sequence; roadmap edited only after approval) |
| C2 | `WORLD_GENERATION.md` header: worldgen depends on `kernel, data`; `ARCHITECTURE.md` §5.1 and `.dependency-cruiser.cjs`: `worldgen → world, kernel` only | The district template is a data-pack section | ADR-031 proposes adding `worldgen → data` and recording it in §5.1 |
| C3 | `ARCHITECTURE.md` §6 `DomainModule` has `ports`, `serialize/deserialize`, `init(ctx)` with world | The implemented contract (PHASE_0_PLAN §4.7, approved) snapshots stores automatically and has no ports or world | ADR-032 and ADR-031 extend the implemented contract; ARCHITECTURE §6 is updated to match in the first implementation PR |
| C4 | `ARCHITECTURE.md` §7.2: requests are synchronous calls; plan D7: the audit flags writes to stores the dispatcher does not own | Both | ADR-032 (request scopes in the audit) |
| C5 | `DEVELOPMENT_ROADMAP.md` Phase 2: stub mobility that teleports at ETA | Real meso journeys from the start | ADR-035 (a meso walk leg costs one event, the same as a stub, and keeps the Journey/Leg contract honest) |
| C6 | `CITIZEN_SYSTEM.md` §5: feasibility with zone skims | No zones in a district | §8.3 exact walk-time cache; skims arrive with worldgen zones |
| C7 | `CITIZEN_SYSTEM.md` §14: children under 10 never travel alone | No escort commitments | Phase 1 synthesizes no children under 11 (ADR-030); restored with ADR-028 work |
| C8 | `ARCHITECTURE.md` §8: variable-length data in arenas | Arena length overhead (G10) | Tables with handle links in Phase 1; arenas stay available |
| C9 | `RENDERING_ARCHITECTURE.md` §3.1: frames carry entities in the attention region | No attention regions in Phase 1 | All travellers are sent (canonical mode); attention filtering slots in later |
| C10 | `ARCHITECTURE.md` §6.4: environment publishes `WeatherChanged` | No weather | Environment is calendar-only; the message kind is not registered until weather exists |
| C11 | `SIMULATION_DESIGN.md` §7.1: keyed RNG keyed by entity handle | Handles can be reused after free | Keys use the persistent `uid` (ADR-033); identical for citizens that are never freed |
| C12 | `ARCHITECTURE.md` §8: the world definition is "built once, frozen, and shared" | Non-empty typed arrays cannot be frozen | Immutability by encapsulation: private buffers behind a read-only `WorldView`, plus world re-hash checks (§5.2, ADR-031); §8 wording updated in PR 2 |
| C13 | `WORLD_GENERATION.md` §7 and `ARCHITECTURE.md` §9: the world is "transferred" to the main thread (and route workers) | Transfer detaches the sender's buffers, and the worker still needs its world | Transfer a dedicated serialized copy, never the worker's own buffers (§12.1, ADR-036); the same rule will apply to route workers |

No Phase 1 decision depends on the open product questions U1–U7. ADR-001…029 are still Proposed
(owner decision O4); Phase 1 builds on ADR-001, 003, 005–012, 014, 017, 023, 025–027 and 029, so
the owner may want to accept at least those before PR 1 (see PHASE_1_COMPLETION.md §8).
