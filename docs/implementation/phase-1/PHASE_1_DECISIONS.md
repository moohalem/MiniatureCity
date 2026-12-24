# Phase 1 architecture decision records (Deliverable B)

**Status of each record:**

- **ADR-032** was accepted by the owner on 2026-12-24 (#18). Its port contract was refined by
  scope-review decision D12, which the owner accepted on 2026-12-24 (#20).
- **ADR-030, 031 and 034–037** are accepted by the owner, **in the revised form** below, through the
  Phase 1 scope review decisions D1–D12 (2026-12-24, #20,
  [PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md)).
- **ADR-033** is withdrawn for Phase 1 (D4).
- **ADR-017** is amended for Phase 1 only (D7, §"Phase 1 amendment of ADR-017" below). Its base
  text, and the status of ADR-001…029 (Proposed), are unchanged.

These records continue the numbering of `docs/architecture/ARCHITECTURAL_DECISIONS.md`. Accepted
records are appended to that file in the implementation PR that first depends on them, starting
with ADR-032 in PR 1.

Only decisions that must be settled before implementation are recorded here. Implementation details
are in [PHASE_1_PLAN.md](PHASE_1_PLAN.md).

| # | Title | Status | Amends | First PR |
| --- | --- | --- | --- | --- |
| 030 | Phase 1 is a living-district vertical slice | Accepted (revised, D1, D2) | `DEVELOPMENT_ROADMAP.md` §1–§3 | all |
| 031 | World source: one authored district, deterministic builder, regenerate-and-verify | Accepted (revised, D3) | `ARCHITECTURE.md` §5.1 (`worldgen → data`) | PR 2, PR 3 |
| 032 | Cross-domain ports and request scopes under the ownership audit | Accepted (#18; contract refined by D12) | `ARCHITECTURE.md` §6, §7.2; plan D7 | PR 1 |
| 033 | Persistent external identifiers separate from handles | Withdrawn for Phase 1 (D4) | — | — |
| 034 | Citizen behaviour: agenda + utility + HFSM, one wake-up, fixed-point needs | Accepted (revised, D5) | refines ADR-012 | PR 8, PR 9 |
| 035 | Phase 1 mobility: meso walking and one functional bus route | Accepted (revised, D6) | refines ADR-014/015 phasing | PR 7, PR 10 |
| 036 | Simulation-to-client contract for Phase 1 | Accepted (revised, D8) | refines ADR-004, ADR-021 timing | PR 12, PR 13 |
| 037 | Economy core is part of Phase 1 | Accepted (revised, D9) | refines ADR-029 phasing | PR 5 |
| 017-P1 | Phase 1 amendment of ADR-017: data-defined facility types | Accepted for Phase 1 (D7) | ADR-017, Phase 1 only | PR 4 |

---

## ADR-030 Phase 1 is a living-district vertical slice

**Status.** Accepted by the owner on 2026-12-24 in the revised form (scope review D1, D2).

**Problem.** The roadmap makes Phase 1 "World model + generation v1" and puts citizens in Phase 2,
real mobility in Phase 3 and transit in Phase 4. That leaves the riskiest integration unproven the
longest: citizens ↔ facilities ↔ mobility ↔ economy under single-owner state (risk R9).

**Options.**

- (A) Follow the roadmap.
- (B) **A vertical slice on one authored district.**
- (C) A vertical slice with a minimal procedural generator.

**Decision.** Option B, reduced to the minimum:

- **One district**, about 100 citizens.
- **Domains:** `world`, `worldgen` (district builder only), `facilities`, `economy`, `citizens` and
  `mobility`, plus the debug map in `apps/web`.
- **Day kinds** come from `ClockView.dayKind` (weekday or weekend).
- **No `environment` domain** in Phase 1: no holidays, `DayStarted` or daylight.
- **No 1k/10k presets, gates or nightly scale runs.** They move to the world-generation phase
  (D2).

**Roadmap re-sequencing.** The roadmap update PR records it:

| New phase | Content |
| --- | --- |
| 1 | Living district (this plan) |
| 2 | World generation v1 + population synthesis at city scale + skims; 1k/10k scale gates; static city rendering can start |
| 3 | Citizens and facilities complete: commitments (ADR-028), children and escort, all capabilities, holidays and calendar |
| 4 | Mobility core: cars, parking, taxis, road traffic, micro pedestrians, bus delays |
| 5 | Public transport complete: RAPTOR, rail, multi-route, transfers, disruptions |
| 6–9 | Presentation parity, events and emergency, economy, scale and release |

**Consequences.**

- The old acceptance criteria move with their content.
- Gate G1s measures the district only.

**Reversibility.** Medium: it changes documents and order, not code contracts.

**Risks.** An authored district could hide world-model gaps that generation would expose. As
mitigation, the template includes a non-orthogonal street, a degree-3 junction and a footpath that
does not follow a road.

---

## ADR-031 World source: one authored district, deterministic builder, regenerate-and-verify

**Status.** Accepted by the owner on 2026-12-24 in the revised form (scope review D3).

**Problem.** Phase 1 needs a world, identified in snapshots, with its input schema somewhere. The
host gives domains no world and refuses any snapshot whose `worldHash` is not 0 (G1). Worldgen may
not import `data` (C2).

**Decision.**

- **Source.** An authored JSON template, the `district` section of `packs/core`.
  `worldgen.buildDistrict(template)` translates it into `WorldParts` and calls
  `world.createWorld(parts)`. There are no replicas and no RNG.
- **Identity.** The world is rebuilt from config and packs on restore, and its hash is verified
  against the snapshot header (ADR-023 as written).
- **Schema location.** `worldgen` owns the `district` section schema. Add the edge
  `worldgen → data` to `ARCHITECTURE.md` §5.1 and `.dependency-cruiser.cjs`, with a passing
  fixture and a still-failing `world → data` fixture.
- **Immutability by encapsulation.**
  - `createWorld` copies every array into private storage.
  - Other packages see only `WorldView`, an opaque class with read-only scalar accessors and
    neighbour iteration. No public member returns a backing array.
  - Metadata objects are deep-frozen.
  - Tests re-hash the world at the end of runs.
- **Content.**
  - The pedestrian graph (CSR, node positions, edge lengths).
  - Facilities (type, footprint, entrances, capacity per role).
  - One bus route (a polyline, and stops at pedestrian nodes).

**Deferred.**

- The replicator, `sizePreset`/`replicas`, and generation RNG streams.
- The facility R-tree and the capability grid; linear scans are used instead.
- `serializeWorld`/`deserializeWorld` (ADR-036).
- Road links not used by the bus.

**Consequences.**

- `RegisterContext` gains `world`.
- `create` builds and hashes the world before modules register. `restore` rebuilds it and refuses
  a different hash.
- One golden district hash, checked in Node and Chromium.

**Reversibility.** High for the template (data). Low for the world content shape, which follows
`WORLD_GENERATION.md` §3 in shape, trimmed in content.

**Risks.** The world hash depends on float geometry. It is computed over canonical typed arrays in
a fixed order, and covered by the Node vs Chromium hash test.

---

## ADR-032 Cross-domain ports and request scopes under the ownership audit

**Status.**

- Accepted by the owner on 2026-12-24 (#18): Option C, host-mediated request scopes.
- The port contract was refined by scope review decision D12, which the owner accepted on
  2026-12-24 (#20). The refinement came after Technical Director review.

**Problem.**

- ARCHITECTURE §7.2 makes requests synchronous calls into the owner.
- The host has no port mechanism (G3).
- The Phase 0 audit hashes every store the dispatching domain does not own, so a legitimate request
  is reported as a violation (G2). An example is citizens → `facilities.requestEntry`, which writes
  occupancy.

**Options.**

| Option | Description | Against |
| --- | --- | --- |
| A | Turn the audit off for cross-domain calls | Loses the only runtime check of single-owner state |
| B | All cross-domain changes as messages | Multi-instant hand-overs, intermediate states, contradicts §7.2/§7.3 |
| **C** | **Host-mediated request scopes** | Small kernel and host change; per-call overhead only with the audit on |
| D | Proxy objects wrapping ports | Hot-path cost; harder to type |

**Decision.** Option C, with this contract (D12):

- **Registration.**
  - `RegisterContext.exposePorts({ read, request })` makes the read/request distinction once, at
    registration. Wrappers are built once.
  - `RegisterContext.portsOf(domain)` returns the same two groups. It only reaches domains in this
    module's `requires`.
- **Request ports.**
  - Only request ports run in `audit.request(owner, …)`.
  - Scopes nest. On exit, an inner scope audits the stores its owner does not own (minus deeper
    scopes). The inner owner is then recorded as entered for every outer frame, and outer frames
    skip stores of entered owners.
  - Sampling is decided once per outermost call.
  - Calling a domain already on the scope stack throws `ReentrantRequest`.
  - `OwnershipViolation` carries the scope path. Its one-frame message is unchanged.
- **Read ports and the read-only context.**
  - Read ports run in a read-only context, a depth counter in the kernel `StoreRegistry`.
  - In that context, a request port throws `ReadOnlyViolation`.
  - The owner write entry points also throw `ReadOnlyViolation`, in every audit mode, `'off'`
    included. They are `Table.alloc`, `free` and `col`, and `Arena.push`, `release`, `set` and
    `data`. Reads go through `view()`.
  - With the audit on, a read-only frame also hashes every store, the owner's included, and
    reports any change.
- **Queries.** Client queries (PR 12) use the same read-only context. They are audited under a
  dispatcher that owns no store.
- **Initialization.**
  - Each `init` builds its own domain's state inside `audit.run(domain)`, so it may write only its
    own stores.
  - It may call read and request ports like a handler, and gains no extra authority.
- **Not added.** No transaction, rollback, messaging change or plug-in framework.
- **Accepted limitation.** With the audit `'off'`, a write through a raw column or arena array that
  was obtained before entering the read-only context, and kept, is not detected. The rule is:
  never keep `col()` or `data` across calls. The audit-`'always'` test detects a breach. No proxies
  or copy-on-read are added.
- **Microbenchmark.** The PR 1 microbenchmark is a one-off measurement in the PR description.

**Consequences.**

- `DomainModule` gains no members, so Phase 0 domains are unaffected.
- ARCHITECTURE §6 and §7.2 are updated to the implemented contract (C3, C4) in PR 1.
- Tests: a three-domain fixture with legal nested requests and the violation, re-entrancy and
  read-only cases.

**Reversibility.** Low once domains use the ports. The audit change is local to the kernel.

**Risks.** Re-entrancy. The re-entrancy guard forbids cycles at run time, as depcruise does at
compile time.

---

## ADR-033 Persistent external identifiers separate from handles

**Status.** Withdrawn for Phase 1 by the owner on 2026-12-24 (scope review D4). It is to be
re-proposed when entity rows can be freed and reused.

**Problem as proposed.** Handles are slot index + generation, and freed slots are reused. The
proposal added a `uid` column and a never-reused counter for long-lived kinds.

**Why withdrawn.** No concrete Phase 1 need:

- Citizens, households, accounts, positions, buses and facility state rows are created at `init`
  and never freed.
- Their handles are therefore stable for the whole run, and snapshots restore them exactly.
- Facilities use their world index.

**Phase 1 rule.**

- **Identifiers.** Handles are the identifiers: for keyed RNG, the protocol, the inspector and
  tests.
- **Invariant.** A debug invariant asserts that those tables never free a row.
- **Journeys and legs** are short-lived and addressed only through their citizen.

**When to revisit.** When births, deaths, migration or household changes free and reuse citizen
slots, a uid is added with a snapshot migration. The migration mechanism exists (ADR-023).

---

## ADR-034 Citizen behaviour: agenda + utility + HFSM, one wake-up, fixed-point needs

**Status.** Accepted by the owner on 2026-12-24 in the revised form (scope review D5).

**Problem.** ADR-012 chose agenda + utility + HFSM. Before writing citizens, three things must be
fixed: scheduling, the needs representation, and how much agenda machinery to build.

**Decision.**

- **Keep ADR-012.**
  - Behaviour trees need ticking, and GOAP needs a search per decision.
  - The agenda of day templates is a one-level HTN.
- **Scheduling.** Exactly one pending wake-up per citizen, holding a reason code. The heap size
  equals the population, a cancellation is a `reschedule`, and the next wake-up is a function of
  state.
- **Needs.**
  - Hunger only: a fixed-point i32 (0 to 10⁹) with integer rates per millisecond. (Energy and leisure
    left out in [PR_9_PLAN.md](PR_9_PLAN.md) §5, accepted by the owner on 2026-12-24.)
  - Household supplies are whole portions: a meal at home uses one. (Both clarified in
    [PR_8_PLAN.md](PR_8_PLAN.md) §5 and accepted by the owner on 2026-12-24; before: scale 10⁶, rates per second, and supplies as a fourth
    need.)
  - Threshold crossings are computed by integer ceil division.
  - Floats appear only in transient utility scoring.
- **Agenda.** Fixed items only: the sleep window and the work or school obligation, from day
  templates by life stage and day kind. Departure = obligation start − travel estimate. Meals and
  free time are decided at decision points.
- **Utility.**
  - One function. Candidates lose points in a straight line for the walk and the price, with weights
    from data. Closed, full and unaffordable places are left out.
  - Softmax with `dmath.exp`.
  - A keyed sample by (citizen handle, day, slot), with a total-order tie-break.
- **HFSM.** The states are the activities, with `walk` for the journey. Deciding and entering take no
  time, so they are not stored, and there is no transition table. (This and the straight lines:
  [PR_9_PLAN.md](PR_9_PLAN.md) §5, accepted by the owner on 2026-12-24; before: response curves, and a
  table of `AtPlace{Performing, Deciding}` and `Travelling{OnJourney, AwaitingEntry}`.)

**Deferred.**

- The `ChoicePolicy` seam, observation layouts and the rules for learned policies.
- Habits.
- Flexible-window planning with projected needs, and feasibility rescheduling.
- A full trace side channel, and a reusable plausibility checker. Its checks are assertions in the
  E2E test.

**Reversibility.** Medium. The wake-up discipline and needs are internal to citizens, but they shape
snapshots and tests.

**Risks.** Behavioural tuning (R1). As mitigation: the inspector, the scenario metrics, and
tuning through data.

---

## ADR-035 Phase 1 mobility: meso walking and one functional bus route

**Status.** Accepted by the owner on 2026-12-24 in the revised form (scope review D6).

**Problem.** Citizens must travel. The roadmap planned a teleporting stub (C5).

**Options.**

- (A) A teleport stub.
- (B) **Real meso journeys: walking plus one bus route.**
- (C) B plus cars.

**Decision.** Option B, minimal:

- **Walking.**
  - Dijkstra on the pedestrian CSR graph, with deterministic tie-breaks.
  - One DES event per walk leg.
  - Positions interpolated along the path.
- **Journeys and legs.** `walk`, `wait` and `ride`, with one `switch` on leg kind inside
  `mobility`. A traveller has at most one journey, stored with its current leg.
- **Hand-over.** `start` calls `facilities.leave` inside the request. On arrival, mobility sends
  `journeyArrived{traveller, facility}`. The citizen answers with `mobility.enter`, which calls
  `facilities.requestEntry` and ends the journey if admitted. (Clarified in
  [PR_7_PLAN.md](PR_7_PLAN.md) §3: before, the citizen called `requestEntry`, and nothing told
  mobility that the journey was over.)
- **The bus.**
  - One route, timetabled by first departure, headway and last departure per day kind.
  - Buses are always on time, so none is stored: the timetable gives the place of each trip.
  - One event per stop, on arrival. The fixed dwell is part of the timetable. (This and the line above:
    [PR_10_PLAN.md](PR_10_PLAN.md) §5, accepted by the owner on 2026-12-24; before: a fixed fleet, and
    arrival and departure events.)
  - A FIFO queue per stop; alighting, then boarding, up to capacity.
  - Those left behind get `boardingDenied`, and the citizen chooses to wait or to walk.
- **Bus option.** All pairs of stops with the next departure: a plain function. (Clarified in
  [PR_10_PLAN.md](PR_10_PLAN.md) §3.3, like the name of the message above; before: nearest stops.)
- **No micro participant** is registered.

**Deferred.**

- Blocks and the depot.
- Delay propagation and the dwell formula.
- `transfer` legs and `noService`.
- The walk-time cache.
- A* and ALT, and any RAPTOR-shaped interface.
- Crews and fares.
- The leg-executor registry.

**Consequences.** Citizens are written against the Journey/Leg contract that later modes extend.
Phase 1 travel times are deterministic functions of the world and the timetable.

**Reversibility.** High: leg handling and the bus option are internal to mobility.

**Risks.** Bus scope creep. The deferred list above is the boundary.

---

## ADR-036 Simulation-to-client contract for Phase 1

**Status.** Accepted by the owner on 2026-12-24 in the revised form (scope review D8). On the
same day the owner accepted that the page asks for what it draws, and that the binary format waits
for the 3D view (#46). The other differences follow from that and are listed in
[PR_12_PLAN.md](PR_12_PLAN.md) §6. The map in `apps/web`, and an inspector without the last decision
(which ADR-034 had too), were proposed with the PR 13 plan and wait for the owner's answer.

**Problem.** Phase 1 must be visible and inspectable without rendering shaping the simulation.
Frames carry only a header (G5), and queries are host-only (G4).

**Decision.**

- **Questions.** The page asks through the existing query channel. The host answers between
  instants from the domains' read ports, so read-only through ADR-032:
  - `city.map`, once: footways, facility footprints and types, stops and the route;
  - `city.now`, for each drawing: facilities with open and occupancy, travellers, and buses with
    their riders;
  - `city.citizen`: one citizen, for the inspector.

  The main thread builds no `WorldView`.
- **Frames** keep the header only (time and speed).
- **Renderer.** A Canvas 2D debug map in `apps/web`, with an inspector and follow. The `presentation`
  package comes with the 3D view.
- **Browser tests.** One Playwright smoke test:
  - the map draws;
  - the inspector answers;
  - there are no console errors;
  - questions asked or not leave the hash unchanged (tested in Node, PR 12).

**Deferred.**

- World serialization and main-thread hash verification.
- Binary entity sections in frames, to the 3D view.
- Facility change tracking.
- Three.js (ADR-021 unchanged).
- `inspect` CLI commands.
- A gated long-task trace.

**Reversibility.** High: the questions are few, and only the page asks them.

**Risks.** Pressure to add visual-only state to the simulation. The rule: anything that does not
influence simulation outcomes is derived in presentation (ADR-022).

---

## ADR-037 Economy core is part of Phase 1

**Status.** Accepted by the owner on 2026-12-24 in the revised form (scope review D9).

**Problem.** Without money, shopping and work are labels without consequences.

**Decision.**

- **Accounts:** households, businesses (non-residential facilities) and one external account.
- **Postings:** double entry in integer cents, kept in a postings table.
- **Starting balances** come from the external account.
- **Positions** are created at `init` from staff capacities, with wages from data.
- **Payroll:** weekly. Offices and the school are funded from the external account.
- **Prices:** a fixed list by activity.
- **`purchase`:** refuses only for insufficient funds.
- **`discretionaryBudget`:** the balance minus a reserve.
- **Invariant:** the sum of balances is constant.

**Deferred.**

- Daily ledger summaries and compaction: about 500 postings a day is small.
- Attendance records.
- Inventory, stock, production, freight, rent, fares and dynamic prices.

**Consequences.** The ledger conservation invariant runs from Phase 1. Budgets change choices.

**Reversibility.** High.

**Risks.** Money drift. A 7-day test asserts bounded balances.

---

## Phase 1 amendment of ADR-017 (facility capability model)

**Status.** Accepted for Phase 1 by the owner on 2026-12-24 (scope review D7). The base ADR-017
text and its status (Proposed) are unchanged.

**Amendment.** In Phase 1, facilities are **data-defined types**. Each type lists:

- the activities it offers;
- capacity per role;
- opening hours by day kind.

One admission function applies to all types. There are no capability modules and no capability
registry.

**Why.** All Phase 1 facility kinds behave alike: open by hours, admit by role and capacity, and
offer activities. Adding a type stays data-only (completion AR6).

**When to revisit.** When a capability needs its own behaviour (for example triage or freight
docks), capability modules are introduced as ADR-017 describes.
