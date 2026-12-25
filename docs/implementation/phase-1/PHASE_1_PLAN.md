# Phase 1 implementation plan and PR breakdown (Deliverables C and D)

**Status:** Accepted scope. This is the reduced plan, decided by the owner on 2026-12-24 (scope
review D1–D12, #20). The reasons for each change are in
[PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md), and ADR statuses are in
[PHASE_1_DECISIONS.md](PHASE_1_DECISIONS.md).

Each implementation PR starts only after two things:

- its own plan is reviewed by the Technical Director;
- the owner gives the go.

Working rules are the same as Phase 0:

- one PR at a time, from a `claude/*` branch into `v3-development`;
- each PR stops for independent review;
- the next PR starts only on the owner's go;
- Claude never merges.

Sizes: S ≤ 1 day, M 2–3 days, L 4–5 days of focused work (as in PHASE_0_PLAN §5).

**What Phase 1 delivers.** One authored district of about 100 citizens in about 40 households,
with:

- homes, one school, two offices, three shops and a café;
- a pedestrian network and one timetabled bus route.

Citizens live weekdays and weekends: they work or study, eat, shop and sleep. They travel on foot
or by bus through real journeys, are admitted by facilities with capacities and hours, and earn and
spend money through double-entry postings.

The run is deterministic, can be saved and loaded at any instant, runs headless and in the browser
worker, and is visible on a 2D debug map with an inspector and follow.

---

## 1. Milestones at a glance

```mermaid
flowchart LR
  M0["M0 Kernel hardening\nPR 0 (merged)"] --> M1["M1 Host contract\nPR 1"]
  M1 --> M2["M2 World\nPR 2, PR 3"]
  M2 --> M3["M3 Places & money\nPR 4, PR 5"]
  M3 --> M4["M4 People\nPR 6"]
  M3 --> M5["M5 Walking\nPR 7"]
  M4 & M5 --> M6["M6 First living day\nPR 8, PR 9"]
  M6 --> M7["M7 Bus\nPR 10, PR 11"]
  M5 --> M8["M8 Visibility\nPR 12, PR 13"]
  M7 & M8 --> M9["M9 Validation\nPR 14"]
```

| Milestone | Demo at the end | PRs |
| --- | --- | --- |
| M0 | NaN-safe f64 hashing and snapshots; `-0` rejected in commands (**merged**) | 0 |
| M1 | Three test domains make nested synchronous requests under the audit | 1 |
| M2 | The authored district is built, validated and hashed; save/load verifies the world hash | 2, 3 |
| M3 | Facilities open and close by their hours and admit up to capacity; payroll moves money and the ledger balances | 4, 5 |
| M4 | About 100 citizens in households, with homes, jobs and school seats | 6 |
| M5 | A scripted test domain walks travellers between facilities, with conservation checked | 7 |
| M6 | **First living day on foot:** citizens wake, work, study, eat, shop and sleep | 8, 9 |
| M7 | **Day with a bus:** citizens choose walking or the bus; buses fill and deny boarding | 10, 11 |
| M8 | The district on a 2D map in the browser, with inspector and follow | 12, 13 |
| M9 | District determinism in CI, `g1s` reference on the M1 Pro, Phase 1 report | 14 |

---

## 2. Milestones in detail

### M0 Kernel hardening: merged

**Delivered by PR 0 (#15), merged on 2026-12-24 (merge `938f0ff`).**

- Canonical NaN in f64 hashing and snapshots (O2).
- `-0` rejected in `checkCommand` (O3).
- The M1 Pro gate is met.

Details: §6.1.

### M1 Host contract: ports and request scopes (PR 1)

- **Objective.** Make ARCHITECTURE §7.2 requests work under the D7 ownership audit (ADR-032
  Option C, Accepted).
- **Scope.**
  - **Kernel:** an `OwnershipAudit` scope stack with `request(owner, fn)`. It provides:
    - nesting;
    - each entered owner skipped by every outer frame;
    - sampling decided once per outermost call;
    - `ReentrantRequest`;
    - a `scope` path on `OwnershipViolation`, with the one-frame message unchanged.
  - **Host:**
    - `RegisterContext.exposePorts(impl)` and `portsOf(domain)`. `portsOf` only reaches
      domains listed in `requires`.
    - `exposePorts({ read, request })`: the read/request distinction is made at registration.
      Wrappers are built once.
    - **Request ports** run in `audit.request(owner, …)`:
      - they nest;
      - re-entry throws `ReentrantRequest`;
      - a call from a read-only context throws `ReadOnlyViolation`.
    - **Read ports** run in a read-only context: a depth counter in the kernel `StoreRegistry`,
      checked in every audit mode. They open no request scope.
    - **Read-only rejects all writes,** including writes to the domain's own stores:
      - **Every mode:** in a read-only context, the owner write entry points throw
        `ReadOnlyViolation`. They are `Table.alloc`, `free` and `col`, and `Arena.push`,
        `release`, `set` and `data`. Reads go through `view()`.
      - **Audit on:** a read-only frame hashes every store and reports any change.
      - **Audit `'off'`:** writes through a raw array kept from before the context are not
        detected. This is documented (ADR-032 review notes).
    - **Initialization.** Each `init` builds its own domain's state inside `audit.run(domain)`.
      It may write only its own stores. From `init` on, it may call read ports and request ports
      like a handler, with no extra authority.
    - **Queries** do not exist until PR 12. The read-only context they will use is built and
      tested here.
  - **Testkit:** a three-domain fixture that nests requests two deep, with violation and
    re-entrancy variants.
- **Out of scope.**
  - Transactions, rollback, messaging changes and plug-in mechanisms.
  - Committed benchmark code. A one-off measurement goes in the PR description.
- **Files.**
  - `packages/kernel/src/store/{audit,ownership,index,registry,table,arena}.ts` (the read-only
    guards);
  - `packages/sim-host/src/{domain,simulation}.ts`;
  - `packages/testkit/src/request-fixture.ts`;
  - tests;
  - ARCHITECTURE §6 and §7.2;
  - ADR-032 appended to `ARCHITECTURAL_DECISIONS.md`;
  - the kernel and sim-host READMEs.
- **Tests.**
  - Legal nested requests pass under `'always'`.
  - An illegal write inside a request names the inner owner and the scope path.
  - A write outside any request is still caught.
  - Re-entry throws, unsampled calls included.
  - A request port called from inside a read port throws `ReadOnlyViolation`, in every audit
    mode.
  - A read port that writes its own domain's store is rejected with `ReadOnlyViolation`, both
    with the audit `'always'` and with it `'off'`. This is tested for `alloc`, `free`, `col`,
    and the arena mutators.
  - A write through an array kept from before the context is reported as `ReadOnlyViolation`
    under `'always'`.
  - Legitimate read-port calls are unaffected: reads through `view()` succeed in every mode, and
    the fixture's day runs unchanged.
  - A read port opens no request scope: the scope path is unchanged.
  - A foreign write in `init` is caught.
  - `init` may call request and read ports.
  - `'off'` adds no behaviour beyond the read-only counter.
  - Phase 0 tests are unchanged.
  - The fixture's minute hashes are identical across:
    - audit `'always'` and `'off'`;
    - a run in-process and a run in a worker;
    - a straight run and a save and load.
- **Acceptance.**
  - The fixture runs one game day with zero violations under `'always'`.
  - The deliberate violation is caught.
  - A request port invoked from a read-only context is refused.
- **Risks.** R2 (request-scope semantics). The fixture runs before any real domain depends on it.

### M2 World (PR 2, PR 3)

- **Objective.** One immutable, validated, hashed district world, carried through save/load
  (ADR-031 as revised).
- **PR 2, `packages/world`.**
  - `WorldParts`, the construction input, and `createWorld(parts)`. It copies the arrays into
    private storage, validates them and hashes them.
  - `WorldView`, with read-only accessors.
  - The pedestrian graph in CSR form, with node positions and edge lengths.
  - Facilities: type id, footprint, entrances to pedestrian nodes, capacity per role.
  - The bus route: a polyline and stops at pedestrian nodes.
  - Validation inside `createWorld` (all rules: [PR_2_PLAN.md](PR_2_PLAN.md) §4). Among them:
    - all pedestrian nodes are connected;
    - capacities are ≥ 0, with at least one above 0;
    - stops lie on the route, at their pedestrian node.
  - The hash over the canonical arrays: `WorldView.hash` and `computeHash()`.
- **PR 3, `packages/worldgen` and host.**
  - `buildDistrict(district, types)` translates the `district` section of `packs/core` into
    `WorldParts` and calls `createWorld`. Worldgen owns the `district` schema.
  - `packages/facilities` starts with only the `facilityTypes` schema, which it owns (ADR-025).
  - The `worldgen → data` dependency edge, with a passing fixture and a still-failing
    `world → data` fixture.
  - `packs/core` v0 with the `district` and `facilityTypes` sections.
  - **Host:**
    - builds the world before `register`;
    - exposes `RegisterContext.world`;
    - writes `worldHash` to the snapshot header;
    - on restore, rebuilds the world and refuses a different hash with `incompatible`.
- **Out of scope.**
  - The replicator and scale presets.
  - Generation RNG.
  - The R-tree and the capability grid.
  - `serializeWorld` and `deserializeWorld`.
  - `inspect --world`.
- **Tests.**
  - PR 2:
    - validation rules, each with a failing world;
    - the hash is stable and changes with any array;
    - `createWorld` copies: mutating `parts` afterwards leaves the hash unchanged;
    - no public member returns a backing array;
    - a golden hash for a hand-built test world.
  - PR 3:
    - template errors are reported with JSON paths;
    - a golden district hash in Node and Chromium;
    - save and load with the world;
    - a tampered template refuses restore;
    - the depcruise fixtures.
- **Acceptance.**
  - The district builds and validates.
  - Save at any instant, then restore, reproduces the minute hashes.
  - `world → data` is still forbidden.
- **Risks.** World types drifting toward the district. The template includes a non-orthogonal
  street, a degree-3 junction and a footpath that does not follow a road.

### M3 Places and money (PR 4, PR 5)

- **PR 4, `packages/facilities`.**
  - `createCityModules()` in the host, with `facilities` as its first module. The domain contract types
    move from `sim-host` to `contracts`, so that domains can import them without a cycle.
  - **Facility types come from data** (`facilityTypes`). Each has activities offered, capacity per
    role, and opening hours by weekday or weekend.
  - **Opening and closing** are scheduled events per facility.
  - **Occupancy** is tracked by role.
  - **Ports:**
    - `requestEntry(traveller, facility, activity)`, which returns `admitted`, `closed`, `full` or
      `notEligible`; the facility type gives the role for each activity;
    - `leave`;
    - `placesFor(activity)`, the facilities that offer it to visitors, in index order;
    - `isOpen`;
    - `occupancy`.
  - **Messages:** `FacilityClosed{facility}`, so occupants leave.
  - **Command:** `setFacilityOpen{facility, open}`.
  - **Invariant:** occupancy ≤ capacity, and never negative.
- **PR 5, `packages/economy`.**
  - **Accounts:** households, businesses (non-residential facilities) and one external account.
  - **Postings:** double entry in integer cents, kept in a postings table.
  - **Starting balances** come from the external account.
  - **Positions** are created at `init` from staff capacities, each with a wage from data.
  - **Payroll:** weekly. Businesses pay wages. The external account covers what a business cannot pay,
    which for offices and the school is everything.
  - **Prices:** a fixed list by activity.
  - **Ports:** `openHousehold`, `hire`, `purchase` (refused only for insufficient funds), `price`,
    `balance`, `discretionaryBudget`, `positionOf`.
  - **Invariant:** the balances equal the postings, so their sum is always 0.
- **Dependencies.** Both need PR 3. They are independent of each other.
- **Out of scope.**
  - Capability modules and staffed opening.
  - Holidays and the `environment` domain.
  - Ledger summaries and compaction.
  - Attendance.
  - Stock, freight, rent and fares.
- **Tests.**
  - Facilities:
    - opening hours, including weekends and overnight;
    - admission results per role;
    - a capacity property test over random admit and leave sequences;
    - `FacilityClosed` empties the facility.
  - Economy:
    - posting arithmetic;
    - payroll amounts;
    - a ledger conservation property test over random postings and refusals;
    - refusal for insufficient funds.
  - Both: snapshot round trip and determinism. Facilities hours are tested with a scripted test
    domain as the visitor.
- **Acceptance.** These are TypeScript scenario tests in `packages/sim-host/test`:
  - every facility opens and closes per its hours over 7 days;
  - payroll is paid weekly;
  - the ledger balances every day.

### M4 People (PR 6)

- **Objective.** A population with homes, jobs and school seats.
- **Scope.** `packages/citizens`:
  - The `citizen` and `household` tables. Their rows are never freed (no-free invariant, ADR-033
    as revised).
  - **Synthesis at `init`:**
    - households from data move into homes, which take turns in index order;
    - students are aged 11 and over; a person's life stage is stored, not an age;
    - students get the nearest school seat with capacity;
    - workers are hired into the nearest open position through `economy.hire`, inside a request
      scope during `init`;
    - starting savings come from the template, through `economy.openHousehold`; each template has a worker
      or enough savings to live on.
  - The `citizen` query is not added yet; it comes in PR 12.
- **Dependencies.** PR 4 and PR 5.
- **Out of scope.**
  - Trait distributions and names.
  - Distance-weighted assignment passes.
  - `inspect --citizen`.
- **Tests.**
  - Every citizen has a home.
  - Every student has a seat within capacity.
  - Every worker has a position.
  - Synthesis is deterministic: the same hash twice, in Node and Chromium.
  - Snapshot round trip.
  - The no-free invariant.
- **Acceptance.** The district has 100 ± 5 citizens, and every validation passes.

### M5 Walking (PR 7)

- **Objective.** Real journeys on foot, with the two-phase hand-over (ADR-035 as revised).
- **Scope.** `packages/mobility`:
  - Walk routing: Dijkstra on the pedestrian graph, with deterministic ties.
  - Journeys with a current leg (`walk` first), one row per traveller.
  - `start(traveller, to)`:
    - calls `facilities.leave` inside a request scope;
    - schedules one event per walk leg.
  - `journeyArrived{traveller, facility}`.
  - `enter(traveller, activity)`, which calls `facilities.requestEntry` and ends the journey if admitted.
  - `walkTime(from, to)`.
  - `positionOf` (interpolated along the path).
  - The invariant: nobody on a journey is inside a facility.
  - The `journey` query is not added yet.
  - The scripted test domain in `packages/sim-host/test` plays the travellers.
- **Dependencies.** PR 4. Travellers are handles owned by the calling domain.
- **Out of scope.**
  - A*.
  - The walk-time cache.
  - The leg executor registry.
- **Tests.**
  - Shortest paths on small hand-made graphs.
  - Arrival at `start + ceilSeconds(length / speed)`.
  - A conservation property test over random start, arrive and refuse sequences.
  - Save and load mid-journey reproduces the arrival times.
  - Positions are monotone along the path.
- **Acceptance.** The scripted domain moves 100 travellers among random facilities for one game
  day, with zero conservation errors.

### M6 First living day (PR 8, PR 9)

- **Objective.** Autonomous citizens on foot (ADR-034 as revised).
- **PR 8, needs and agenda.**
  - **Needs:** hunger. Household supplies come in PR 9.
    - It is a fixed-point i32 (0 to 10⁹) with an integer rate per millisecond, set by the current
      activity (data).
    - The crossing time of a threshold is computed exactly by integer ceil division.
  - **Wake-up:** exactly one pending wake-up per citizen, with a reason code.
  - **Daily agenda, from day templates by life stage and weekday or weekend:**
    - the sleep window;
    - the work or school obligation, from the working hours per facility type and the school hours
      (data, `dayTemplates`);
    - the departure time = start − a few minutes − walk time.
  - Until PR 9, citizens follow the plan at home: they get up, eat when hungry, relax and go to bed.
  - Everybody plans at 03:00.
- **PR 9, decisions and execution** ([PR_9_PLAN.md](PR_9_PLAN.md)).
  - **One function decides** what to do next: eat, work or study, sleep, shop, or relax at home.
  - **Choosing a place** for a meal or groceries:
    - Candidates come from `facilities.placesFor`. Closed, full and unaffordable places are left out.
    - The score falls with the walk and with the price, with weights from data.
    - Softmax uses `dmath.exp`, and the sample is keyed by (citizen, day, slot). Candidates have a
      fixed order.
  - **Hand-over:** `mobility.start` → `journeyArrived` → `mobility.enter`.
  - **Refusal and `facilityClosed`:** re-decide.
  - **Supplies:** whole portions per household. A meal at home or from home uses one, and shopping
    adds some.
  - **Purchases:** meals at the café, and groceries when supplies are low.
- **Dependencies.** PR 6 and PR 7.
- **Out of scope.**
  - The `ChoicePolicy` seam.
  - Flexible-window planning and feasibility rescheduling.
  - Habits.
  - Energy, leisure and outings for fun.
  - Full traces and the plausibility checker component.
- **Tests.**
  - Needs math: the crossing time is exact; a property test over random rates.
  - Agenda: items are ordered and do not overlap, and obligations are present.
  - Utility: vetoes; consideration monotonicity; the sample distribution follows the weights over
    many keyed draws.
  - Every citizen has exactly one pending wake-up, and one more event while walking.
  - Save and load at random instants.
- **Acceptance.** A TypeScript test, "district walk day" (bus disabled), runs on 3 seeds. It
  asserts E1–E4 and E7–E11 of PHASE_1_VALIDATION §5.1, with E3 checked through citizen
  locations. It also asserts these plausibility checks:
  - sleep 6–10 h;
  - at least 2 meals;
  - no presence at a closed facility;
  - no teleport.

### M7 Bus (PR 10, PR 11)

- **PR 10, the bus in `mobility`** ([PR_10_PLAN.md](PR_10_PLAN.md)).
  - **Timetable:** one route; first departure, headway and last departure by weekday or weekend
    (data). Buses are always on time, so none is stored.
  - **At each stop:** one event. Riders get off, then those who wait get on, first come, first
    served, up to capacity.
  - **Legs:** `wait` and `ride`.
  - **Denied boarding:** sends `boardingDenied`.
  - **Bus option:** `options(traveller, to)` compares all pairs of stops with the next departure.
- **PR 11, mode choice in `citizens`** ([PR_11_PLAN.md](PR_11_PLAN.md)).
  - Citizens take the bus if it gets them there sooner than walking.
  - On denied boarding, they compare the two again from the stop.
  - The E2E test "district day".
- **Dependencies.** PR 9.
- **Out of scope.**
  - Blocks and the depot.
  - Delay propagation and the dwell formula.
  - `transfer` legs and `noService`.
  - Crews and fares.
  - Habits.
- **Tests.**
  - Timetable expansion.
  - Boarding never exceeds capacity.
  - A rider conservation property test across stops.
  - FIFO order.
  - Save and load with riders aboard.
  - A small-capacity test proving denied boarding and the re-decision.
- **Acceptance.** The E2E "district day" test (PHASE_1_VALIDATION §5.1) passes on 3 seeds, with
  two readings:
  - E6 is read as "every trip completes its route, nobody is aboard after the last stop, and
    boarded ≤ capacity";
  - E3 is checked through citizen locations instead of attendance records.

### M8 Visibility (PR 12, PR 13)

- **PR 12, what the browser can ask** ([PR_12_PLAN.md](PR_12_PLAN.md)). Three questions through the existing query
  channel, answered by the worker between instants from the domains' read ports:
  - `city.map`: footways, footprints and types, stops and the route;
  - `city.now`: every facility with open and occupancy, travellers, and buses with their riders;
  - `city.citizen`: how one citizen is doing.
- **PR 13, the map in the browser** ([PR_13_PLAN.md](PR_13_PLAN.md)), all in `apps/web`:
  - it runs the city modules;
  - a Canvas 2D map, which asks `city.now` for each drawing;
  - an inspector panel. A selected person stays marked on the map, which is how to follow them;
  - one Playwright smoke test.
- **Dependencies.**
  - PR 12 after PR 10: people and buses have positions.
  - PR 13 after PR 12.
- **Out of scope.**
  - Three.js.
  - World serialization and a main-thread `WorldView`.
  - Facility change tracking.
  - A gated long-task trace.
- **Tests.**
  - The answers agree with the world and with each other over a day.
  - Asking or not asking leaves the hash unchanged.
  - Playwright:
    - the map draws;
    - the inspector shows a citizen;
    - follow highlights;
    - there are no console errors.
- **Acceptance.** The browser runs the district at 600× with achieved speed ≥ 95% of requested.
  Long tasks are reported.

### M9 Validation and report (PR 14)

- **Scope.**
  - `run`, `verify` and `probe` accept the district.
  - The Chrome determinism harness gets a district workload.
  - **CI, on every PR:** the district for 7 game days in 2 processes, with save and load, and Chrome
    for 1 game day. No nightly job is added.
  - The `g1s` benches (§5), in the reference run on the M1 Pro.
  - `docs/implementation/PHASE_1_REPORT.md`.
- **Dependencies.** PR 11 and PR 13.
- **Acceptance.** PHASE_1_COMPLETION as amended by the review (§6 there).

---

## 3. PR breakdown (Deliverable D)

**Every PR:**

- tests for new behaviour;
- serialization and invariants for every new store (SD-8);
- no lint or dependency violations;
- determinism tests green;
- the benchmark smoke unaffected, or the change explained;
- docs updated in the same PR when an interface changes;
- a "Deviations and clarifications" section for anything the plan did not say.

Tests are proportional:

- property tests only for real invariants: conservation, capacity, ledger, riders and snapshots;
- scenarios are TypeScript tests in `packages/sim-host/test`;
- fake ports only where a domain is tested before its real dependency exists.

| PR | Title | Size | Packages | Depends on | Completion criteria |
| --- | --- | --- | --- | --- | --- |
| 0 | Kernel: canonical NaN in f64 hashing/snapshots (O2), `-0` rejection (O3) — **merged in PR #15, 2026-12-24 (§6.1)** | S | kernel | — | NaN bit patterns hash and snapshot identically; golden unchanged; Phase 0 suite green |
| 1 | Host: ports and request scopes under the ownership audit | M | kernel (audit), sim-host, testkit | 0 | ADR-032 tests; ARCHITECTURE §6/§7.2 describe the implemented contract |
| 2 | `world`: types, pedestrian CSR graph, validation, hash | M | world | — | Validation and hash tests; no dependency but kernel |
| 3 | `worldgen` district builder, `packs/core` v0, host world lifecycle | M | worldgen, facilities (schema only), sim-host, depcruise | 1, 2 | Golden district hash Node + Chromium; save/load verifies the world; `worldgen → data` allowed, `world → data` forbidden |
| 4 | `facilities`: data-defined types, hours, occupancy, admission | M | facilities | 3 | Capacity property test; 7-day hours test |
| 5 | `economy` core: accounts, postings, positions, payroll, prices, purchases | M | economy | 3 | Ledger conservation property test; weekly payroll test |
| 6 | `citizens`: stores and household synthesis, hiring | S | citizens | 4, 5 | Every citizen housed; seats and positions within capacity; deterministic |
| 7 | `mobility`: walking journeys and legs, hand-over, positions | M | mobility, facilities, sim-host | 4 | Scripted 100-traveller day with zero conservation errors |
| 8 | `citizens`: needs, one wake-up, daily agenda | M | citizens | 6, 7 | Needs and agenda tests; one pending wake-up per citizen |
| 9 | `citizens`: choices, hand-over, purchases; first living day on foot | L | citizens | 8 | District walk day green on 3 seeds |
| 10 | `mobility`: one bus route with capacity, boarding and alighting | M | mobility | 9 | Rider conservation and capacity property tests; save/load with riders aboard |
| 11 | `citizens`: mode choice and denied-boarding reaction; E2E district day | S | citizens | 10 | E2E district day green on 3 seeds |
| 12 | Questions for the map and the inspector | S | sim-host, mobility, citizens | 10 | Answers agree with the world; asking leaves the hash unchanged |
| 13 | The city in the browser: map, inspector and follow | M | apps/web | 12 | Playwright smoke; 600× with ≥ 95% speed |
| 14 | District determinism CI, `g1s` benchmarks, Phase 1 report | M | headless, tools, workflows, docs | 11, 13 | CI green with the district; report with M1 Pro numbers |

**14 implementation PRs (PR 1–14)**, down from 17. PR 0 is already merged. How the old PRs map:

- Old PR 4 (query registry and scenario runner) is dropped. Its queries move into PR 12, and its
  scenarios become TypeScript tests.
- Old PR 5 (`environment`) is dropped.
- Old PRs 16 and 17 merge into PR 14.
- Old PRs 2, 3, 6, 9 and 12 shrink from L to M.

### 3.1 Sequential and parallel work

```mermaid
flowchart LR
  P0["0 ✓"] --> P1["1"]
  P1 & P2["2"] --> P3["3"]
  P3 --> P4["4"] & P5["5"]
  P4 & P5 --> P6["6"]
  P4 --> P7["7"]
  P6 & P7 --> P8["8"] --> P9["9"] --> P10["10"] --> P11["11"]
  P7 --> P12["12"] --> P13["13"]
  P11 & P13 --> P14["14"]
```

- **Must be sequential:**
  - 1 → 3;
  - 8 → 9 → 10 → 11;
  - 12 → 13.
- **Could be developed in parallel, if the owner reviews more than one PR at a time:**
  - PR 2 with PR 1;
  - PR 4, 5 and 7;
  - PR 12–13 with PR 8–11.
- **Under the current rule** (stop after each PR), the merge order is 1, 2, 3, 4, 5, 6, 7, 8, 9,
  10, 11, 12, 13, 14.

### 3.2 Keeping `v3-development` working

- Each domain joins `createCityModules` when its PR merges. Until PR 13, the web app keeps the
  Phase 0 shell domain.
- Phase 0 toy tests, CI determinism and benchmarks stay unchanged. PR 14 adds the district
  alongside them; the toy remains the kernel fixture.
- No test is committed in a failing state.

### 3.3 Which PR first

**PR 1** (ports and request scopes, ADR-032 Accepted), after this revision is reviewed. Its plan
will be resubmitted with the simplified answers from the review (§3, ADR-032).

---

## 4. Data packs

**One pack, `packs/core`.** Each section's Zod schema lives in its owning package:

| Section | Owner |
| --- | --- |
| `district` | worldgen |
| `facilityTypes` | facilities |
| `economy` (prices, wages, reserve) | economy |
| `households`, `activities`, `needs`, `dayTemplates`, `decisions` | citizens |
| `transit` | mobility |

- **Assembly.** `sim-host` assembles the pack schema from the modules it composes.
- **Loading.** Node reads the pack files. The web worker bundles the pack text at build time.
- **Identity.** The pack hash pins the run identity (`SimConfig.dataPacks`).
- **Changes.** A content change bumps the pack version and updates golden hashes in the same PR.

---

## 5. Gate G1s (Phase 1 slice), measured in PR 14

| Bench | Workload | Gate [T] on the M1 Pro | Class |
| --- | --- | --- | --- |
| `g1s-day-100` | district, 1 game day, canonical | ≤ 0.5 s | Mandatory |
| `g1s-week-100` | district, 7 game days | ≤ 3 s | Mandatory |
| `g1s-snapshot-100` | district save / load | reported | Informational |
| `g1s-decision` | utility decision cost, p95 | ≤ 40 µs | Aspirational (reported) |

1k and 10k gates (old `g1s-day-1k`, `g1s-day-10k`, `g1s-snapshot-10k`, `g1s-memory-10k`) move
to the world-generation phase (review decision D2).

**If an estimate is badly wrong.** Suppose a mandatory estimate proves wrong by more than 2×. The
PR reports it, and the owner decides between optimizing in Phase 1 and moving the gate. Gates are
not changed silently.

---

## 6. Implementation record

One subsection per PR, written when its implementation is complete. A PR listed here is complete
only when its status says merged.

### 6.1 PR 0: kernel determinism hardening (O2, O3)

**Status:** merged. PR #15 was merged into `v3-development` by the owner on 2026-12-24 (merge
commit `938f0ff`, head `7eb5374`), after the Technical Director's review and the owner's M1 Pro
benchmark. No later PR has started.

**Scope delivered.**

- *O2, canonical NaN.* Every NaN in f64 state is turned into bytes as `0x7ff8000000000000`
  (positive, quiet, zero payload) wherever the kernel hashes or snapshots it: f64 table columns and
  f64 arena data (in `forEachSegment`, the one source for `hashState`, the ownership audit and store
  chunks), `f64leBytes` (scheduler, command queue and clock hashes) and `ByteWriter.f64` (kernel
  snapshot chunks). The bits are written as explicit u32 words, never by storing a NaN number, so
  the result does not depend on the engine or CPU. Non-NaN values keep their exact bits (`-0`,
  subnormals, ±Infinity). New module `packages/kernel/src/hash/nan.ts`.
- *O3, `-0` rejected.* `checkCommand` refuses `-0` anywhere in a command with `bad-value`,
  message ``negative zero (-0) at cmd.<path>: commands must use 0``. All stamping paths run it
  (`CommandQueue.submit`/`enqueue`, `commandLogFromNdjson`, queue restore), so `-0` never reaches
  the scheduler, the command log or a snapshot. `+0` and every other finite number are accepted.
- *Hashing speed.* State hashing does not build canonical bytes: `hashStoreSegments` asks stores
  for f64 data segments raw (`forEachSegment`'s optional `f64` callback) and hashes them with
  `xxhash32F64`, which equals `xxhash32` over the canonical bytes (tested exhaustively for lengths
  0–40 and by property). Snapshots keep the copy-if-needed path.
- Tests: `packages/kernel/test/nan-canonical.test.ts` (new), additions to `commands.test.ts`,
  `snapshot-state.test.ts` and `protocol.test.ts`.

**Clarifications and deviations.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P0-1 | Where NaN is canonicalized | "column hash and snapshot writer" | In `forEachSegment` of tables and arenas (f64 only), plus `f64leBytes` and `ByteWriter.f64` | One choke point covers hashing, the audit and snapshots alike; a copy is made only when a non-canonical NaN is present, live state is never changed |
| P0-2 | Reading | "reader keeps accepting any NaN bits and canonicalizes on read" | Store restore accepts any NaN bits and installs canonical NaNs in f64 columns and arena data; `ByteReader` is unchanged | Store data is the only place a NaN can be restored: kernel-chunk f64 fields are validated as safe integers. A snapshot written before this PR on x86-64 still loads (tested) |
| P0-3 | `CommandError` | — | New optional field `at` (keys and indices of the bad value) | The kernel now catches `-0` before the protocol's own check, so `protocol.validateCommand` uses `at` to keep reporting `$.agent`-style paths. Side effect: protocol also reports the exact path for other bad domain-command values (non-finite, functions, `undefined`), previously `$` |
| P0-4 | Defence in depth | — | Capture's exact-JSON refusal and the protocol's `-0` check stay | `CommandLog.append` does not validate, so a hand-built log can still hold `-0`; capture refuses it |
| P0-5 | Performance | `hash-50k` and `snapshot-50k` within 5% | First version (e80be12): a separate NaN scan before hashing each f64 segment cost +11.7% on `hash-50k` on the M1 Pro (owner's measurement, 15.27 → 17.05 ms). Fixed by `xxhash32F64`, which canonicalizes NaN inside the hash loop (one load per word, swap only for NaN). Container, interleaved, 3 runs each: base 27.0–27.6 ms, e80be12 29.2–31.2 ms, fixed 22.8–22.9 ms (about −17% against base, because the fused loop reads whole u32 words instead of single bytes). `snapshot-50k` and `toy-day` within noise. **M1 Pro (owner, 2026-12-24, 5 invocations each, Node 24.24.0, on mains power): `hash-50k` 15.05 → 12.80 ms (−14.95%); `snapshot-50k` save, load, saveRaw and loadRaw within ±0.2%. M0 gate met** | The CPU profile showed all the extra time in the NaN scan (`firstNonCanonical`, about 10% of samples) and none in `xxhash32` itself. The state hash value is unchanged (same `stateHash` fact `8bc909f0` on all three commits) |
| P0-6 | Golden and hashes | Golden unchanged | Golden snapshot unchanged; 120-minute toy run records at column detail are byte-identical to `v3-development` | The toy domain holds no NaN, so no hash changes |

**Remaining limitations.**

- NaN payloads are not preserved across save/load: every NaN restores as the canonical NaN. Code
  that reads NaN bits (a `Uint32Array` view over an f64 column) can see a difference before and
  after a load; such code is not deterministic and should not exist.
- The ownership audit compares canonical hashes, so overwriting one NaN with another NaN of a
  different pattern is not reported as a write (the logical value is unchanged).
- Domain or host bytes written outside the kernel (domain `extra` snapshot chunks, protocol
  frames) are not covered; they must use the kernel encoders or canonicalize themselves.
- `PHASE_0_PLAN` §9.3 F11 is left as written (historical); this record closes it for the kernel.

### 6.2 PR 1: ports and request scopes (M1, ADR-032)

**Status:** merged. PR #23 was merged into `v3-development` by the owner on 2026-12-24 (`7d9ee38`).

**Scope delivered.** As in [PR_1_PLAN.md](PR_1_PLAN.md) (#22):

- *Kernel.* `OwnershipAudit.request` and `readOnly`; `ReentrantRequest`, `ReadOnlyViolation`,
  `OwnershipViolation.scope`; the read-only depth in `StoreRegistry`; guards on the write entry points
  of tables and arenas; optional `cause` on `KernelError`.
- *Host.* `exposePorts`, `portsOf`; read-only guards on the domain sender and scheduler; every `init`
  audited.
- *Testkit.* `createRequestFixture`.
- *Tests.* `request-scopes.test.ts` (kernel), `ports.test.ts` (host), `requests.test.ts` (testkit): 50
  new tests. The 519 existing tests pass unchanged.

**Clarifications and deviations.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P1-1 | `portsOf` type | Two type parameters, `<R, Q>` | One, the owner's ports type: `portsOf<VenuePorts>('venue')` | A domain exports one ports type; callers do not split it |
| P1-2 | Request outside a dispatch | Not specified | `KernelError('state')` | A request has a requester; outside a handler or `init` it would be an unaudited change |
| P1-3 | Read port outside a dispatch | Not specified | Allowed; audited only in `'always'` mode | Invariant checks and tests may read; there is no outer call whose sampling to follow |
| P1-4 | Violations crossing frames | Exit checks on throw, "a detected breach always wins" | A violation raised by an inner frame's check passes through outer frames unchanged | Otherwise the outer frame sees the same change and blames its own owner. This holds only while the violation unwinds: once caught, rethrowing it later skips no check (review on #23) |
| P1-5 | Fixture variant `outer` | "a `visitor` handler writes `venue` directly" | It does so in a dispatch that does not enter `venue` | The accepted limitation below; a kernel test pins the undetected case |
| P1-6 | New kernel tests | In `ownership-audit.test.ts` and `store.test.ts` | In a new file, `request-scopes.test.ts` | The Phase 0 test files stay untouched, which shows they pass unchanged |
| P1-7 | Violation caught by domain code | Not specified | `run` throws the first violation a nested frame raised, even if the handler caught it and returned | A detected ownership breach is a programming error; swallowing it could hide a second one (review on #23) |

**Remaining limitations.**

- A foreign write to a domain that the same call also enters is not detected by the outer frame
  (accepted with ADR-032).
- With the audit `'off'`, a write through a raw array kept from before a read-only context is not
  detected (accepted with D12).
- State outside stores (closures, extra chunks) is not covered by the audit or the write guards, as in
  Phase 0.

### 6.3 PR 2: the world package (M2, ADR-031)

**Status:** merged. PR #26 was merged into `v3-development` by the owner on 2026-12-24 (`205cd65`).

**Scope delivered.** As in [PR_2_PLAN.md](PR_2_PLAN.md) (#25): `createWorld`, `WorldParts`, `WorldView` and
`WorldIssue` in `packages/world`, with 37 tests and a golden hash for a hand-built world. No other
package changed.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P2-1 | Upper bound of capacities and type ids | Whole numbers ≥ 0 | At most 2³² − 1 | They are stored as u32; a larger value is refused instead of wrapping |
| P2-2 | Copy and validate | ADR-031: copy, then validate the copy | Validate the parts, then copy | The call is synchronous and the parts are plain data, so nothing can change in between |
| P2-3 | Order of checks | Not specified | Connectivity is checked only when nothing else is wrong | It needs valid nodes and edges |
| P2-4 | Overflow | Consecutive route points differ; a footprint's area is not zero | The distance along the route must also stay finite and grow at every point, and the area must be finite | Finite coordinates can still overflow when multiplied (review on #26) |

**Remaining limitation.** A footprint whose points are almost, but not exactly, on one line is accepted:
the area test is exact, with no tolerance.

### 6.4 PR 3: the district and the host's world (M2, ADR-031)

**Status:** merged. PR #28 was merged into `v3-development` by the owner on 2026-12-24 (`6984751`).

**Scope delivered.** As in [PR_3_PLAN.md](PR_3_PLAN.md) (#27): `packs/core`, `buildDistrict` in
`packages/worldgen`, `facilityTypesSchema` in `packages/facilities`, and the world lifecycle in
`packages/sim-host` (built before `register`, `ctx.world`, `worldHash` saved and checked). The district
has 19 buildings with room for 126 residents, 62 staff and 40 students. Its golden hash is `59587ac4`,
the same in Node and in Chromium.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P3-1 | A `core` pack loaded with another schema | Not specified | The host checks the pack against `corePackSchema` again and throws | `packs` does not carry the schema a pack was loaded with |
| P3-2 | Copies of the register context (`{ ...ctx }`, as `--inject` makes) | Not specified | A copy keeps the world. Without a world, copying works and only reading `ctx.world` throws | Copying read the getter and threw in every run without a world |
| P3-3 | Problems at the point that closes the route | Issues carry their path in the pack | They name `$.sections.district.route` | That point is not in the pack |

### 6.5 PR 4: facilities (M3)

**Status:** merged. PR #30 was merged into `v3-development` by the owner on 2026-12-24 (`4b60f14`).

**Scope delivered.** As in [PR_4_PLAN.md](PR_4_PLAN.md) (#29): the `facilities` domain, hours and activities in
`packs/core` 0.2.0, `createCityModules()`, and the domain contract types in `contracts`. The golden district
hash is still `59587ac4`.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P4-1 | Name of the message | `FacilityClosed` | `facilityClosed` | Kind names start with a lower-case letter (`NAME_PATTERN`) |
| P4-2 | Event ids | Not specified | City domains number their events and streams from 100 × their order class + 1 (`facilities`: 3001) | All domains of a run share one id space |
| P4-3 | Start of a run in the middle of a night | Not specified | The night before day 0 counts: a place open on Sunday until 02:00 is open on Monday at 00:00 | The hours hold for every day, also the one before the run |

### 6.6 PR 5: economy (M3)

**Status:** merged. PR #33 was merged into `v3-development` on the owner's instruction on 2026-12-24 (`d39b6af`).

**Scope delivered.** As in [PR_5_PLAN.md](PR_5_PLAN.md) (#31): the `economy` domain, and prices, wages and the
reserve in `packs/core` 0.3.0. The golden district hash is still `59587ac4`.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P5-1 | Test of a posting that pushes either balance past the limit | Both sides | Only the paying side is tested; both are checked | All balances add up to 0, so the external account always reaches the limit first |
| P5-2 | Failing property test | Not specified | It reports the failing sequence without shrinking it | Shrinking replays whole weeks and ran for more than 8 minutes |

### 6.7 PR 6: citizens (M4)

**Status:** merged. PR #36 was merged into `v3-development` on 2026-12-24 (`bc2a85f`).

**Scope delivered.** As in [PR_6_PLAN.md](PR_6_PLAN.md) (#34): the `citizens` domain with 100 people in 40
households, and `households` in `packs/core` 0.4.0. The golden district hash is still `59587ac4`.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P6-1 | How a domain imports another domain's ports | Not specified | `facilities` and `economy` also export `/ports`, and `citizens` imports only that | `citizens` is the first domain that uses others, and the dependency rules allow it only their `ports.ts` |

### 6.8 PR 7: walking (M5)

**Status:** merged. PR #38 was merged into `v3-development` on 2026-12-24 (`b664c2b`).

**Scope delivered.** As in [PR_7_PLAN.md](PR_7_PLAN.md) (#35): the `mobility` domain with journeys on foot, and
the read port `placeOf` in `facilities`. The ports are exactly those of the plan. The golden district hash is
still `59587ac4`.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P7-1 | Where the tests of times, positions in the domain, and all pairs in the district live | Partly in `packages/mobility/test` | In `packages/sim-host/test`. `packages/mobility/test` checks routes, and points along them, on hand-made graphs | They need a running simulation or the district, and a domain may import neither |

### 6.9 PR 8: a daily plan and hunger (M6)

**Status:** merged. PR #40 was merged into `v3-development` on 2026-12-24 (`7c9da16`).

**Scope delivered.** As in [PR_8_PLAN.md](PR_8_PLAN.md) (#37): the citizens plan their day at 03:00, get up, eat,
relax and go to bed at home. `needs`, `activities` and `dayTemplates` are in `packs/core` 0.5.0. The golden district
hash is still `59587ac4`.

**Clarifications.** None.

### 6.10 PR 9: the first living day on foot (M6)

**Status:** merged. PR #42 was merged into `v3-development` on 2026-12-24 (`7bbc747`).

**Scope delivered.** As in [PR_9_PLAN.md](PR_9_PLAN.md) (#39): the citizens walk to work and school, choose where to
eat and shop, pay, and come home. `portions` and `choice` are new in `packs/core` 0.6.0. The golden district hash is
still `59587ac4`.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P9-1 | Candidates for a meal, for people who work at the café | Every open place where the person is not inside already | During their working hours, also not the café itself | Otherwise, on the way to work, the café would be a candidate twice: with their own food, and as a guest. On arrival, the two could not be told apart |
| P9-2 | E8, groceries by 20:00 | In the district walk day | In the district week, on every day | On the first Monday, no household is short of food at 16:00 |
| P9-3 | Ownership audit in the test of saving and loading at breakfast (PR 8) | On for the whole run | On for the restored run, from 07:15 | Too slow for 100 people in CI since they go out. The small district keeps it on from 00:00 until after lunch |

### 6.11 PR 10: one bus route (M7)

**Status:** merged. PR #44 was merged into `v3-development` on 2026-12-24 (`55cf9e6`).

**Scope delivered.** As in [PR_10_PLAN.md](PR_10_PLAN.md) (#41): a bus drives the route by a timetable, and a
traveller can walk to a stop, wait, ride and walk on. A full bus leaves people behind. `bus` is new in `packs/core`
0.7.0. The citizens still walk everywhere. The golden district hash is still `59587ac4`.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P10-1 | `options` for somebody who cannot set off | Not said | Throws like `start`: on the way, nowhere, or already there | One rule for both ports, so whatever `options` answers can be started |
| P10-2 | A walk to a stop that ends after midnight | "No trip comes any more today" | The first bus of the next day does not count, although the walk ends on that day | A ride never waits for the next day |
| P10-3 | The economy's property test (PR 5) | Not said | Ownership audit off, invariants every hour and after each step | With buses in every city it reached its time limit of 60 s. The shorter economy tests keep the audit on |

### 6.12 PR 11: citizens take the bus (M7)

**Status:** merged. PR #45 was merged into `v3-development` on 2026-12-24 (`a2914dc`).

**Scope delivered.** As in [PR_11_PLAN.md](PR_11_PLAN.md) (#43): citizens take the bus when it is faster than walking,
and decide again when a full bus leaves them behind. The living day now runs with the bus, with E5, E6 and E13. The
golden district hash is still `59587ac4`.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P11-1 | Time of saving in the determinism test | 08:17:23.456, when people are on their way by bus | 08:10:23.456 | At 08:17:23 people wait for a bus, but nobody is aboard. At 08:10:23 there are both |

### 6.13 PR 12: what the browser can ask (M8)

**Status:** merged. PR #48 was merged into `v3-development` on 2026-12-24 (`812fa64`).

**Scope delivered.** As in [PR_12_PLAN.md](PR_12_PLAN.md) (#46): the questions `city.map`, `city.now` and
`city.citizen`, answered from the read ports of the domains. The channel, the frame and their versions are unchanged.
The golden district hash is still `59587ac4`.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P12-1 | `route` in `city.map` | The points of the bus route | The last point is the first one again | The world stores the way back, which the pack leaves out. Buses end their trip at the last stop |
| P12-2 | `hunger` in `city.citizen` | In percent | 100 is full and 0 is starving. It is not rounded | It is the level that the domain stores. The page rounds it for display |
| P12-3 | Audit test | A second, short run | 13 people, who are asked about from 21:10 to 21:25 | It is when one of them rides a bus. The audit is too slow for 100 people |

### 6.14 PR 13: the map in the browser (M8)

**Status:** merged. PR #50 was merged into `v3-development` on 2026-12-24 (`5e23949`).

**Scope delivered.** As in [PR_13_PLAN.md](PR_13_PLAN.md) (#47): the page runs the city, draws it on a canvas, and shows
how a selected person, building or bus is doing. The golden district hash is still `59587ac4`.

**Measured** in headless Chromium on the cloud container, over one minute at 600× (from about 00:15 to 10:15, with a
person selected): 100.0% of the requested speed (PF2 asks for 95%), 60 drawings a second, and no task of 50 ms or more
on the page. The M1 Pro follows in PR 14.

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P13-1 | What `sim-host` exports for the worker | `loadPack` | `loadCity(packText, seed)`, with the config, modules, packs and questions of a city run | One call for the page. PR 14 needs the same run in three more places |
| P13-2 | The size of the map | The whole district always fits | It is as wide as the page, and its height follows from the district | Nothing is distorted. On a low window the page scrolls |

### 6.15 PR 14: checks, speed and the report (M9)

**Status:** merged. PR #51 was merged into `v3-development` on 2026-12-25 (`bce05d2`).

**Scope delivered.** As in [PR_14_PLAN.md](PR_14_PLAN.md) (#49). The city itself did not change: the golden district hash is
still `59587ac4`, and the state after day 1 with seed 1 is `00ebf7ca`. The evidence for each requirement is in
[PHASE_1_REPORT.md](../PHASE_1_REPORT.md).

**Clarifications.**

| # | Topic | Plan said | Done | Why |
| --- | --- | --- | --- | --- |
| P14-1 | The p95 of a wake-up | Within about 0.1 ms in the container | 0.13 ms when measured alone, and about 0.5 ms in the benchmark | The benchmark often runs the city slower than it can, for a reason that is not known (the report, §4). It is no gate |
| P14-2 | How a bench reports percentiles of many short calls | Not said | The benches can record a time that they measured themselves (`record`) | The harness only timed whole functions |
| P14-3 | The worker of the Chromium harness | Not said | `toy-worker.ts` is now `worker.ts`, because it runs the toy or the city | One worker for both |
| P14-4 | The first check of `--inject` with the city | It makes `run` differ | The test changes the food of a household. A small change of somebody's hunger is gone after the next meal | The state at the end of the day must differ |
