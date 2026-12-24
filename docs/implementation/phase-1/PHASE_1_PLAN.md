# Phase 1 implementation plan and PR breakdown (Deliverables C and D)

**Status:** Proposed. Implementation starts only after the owner approves this plan and
ADR-030…037. Same working rules as Phase 0: one PR at a time from a `claude/*` branch into
`v3-development`, each stopped for independent review, the next started only on the owner's go,
never merged by Claude.

Sizes: S ≤ 1 day, M 2–3 days, L 4–5 days of focused work (as in PHASE_0_PLAN §5).

---

## 1. Milestones at a glance

```mermaid
flowchart LR
  M0["M0 Kernel hardening\nPR 0"] --> M1["M1 Host contract\nPR 1"]
  M1 --> M2["M2 World\nPR 2, PR 3"]
  M2 --> M3["M3 Inspection & scenarios\nPR 4"]
  M3 --> M4["M4 Places & money\nPR 5, PR 6, PR 7"]
  M4 --> M5["M5 People\nPR 8"]
  M5 --> M6["M6 Walking\nPR 9"]
  M6 --> M7["M7 First living day\nPR 10, PR 11"]
  M7 --> M8["M8 Bus\nPR 12, PR 13"]
  M6 --> M9["M9 Visibility\nPR 14, PR 15"]
  M8 --> M10["M10 Validation & performance\nPR 16, PR 17"]
  M9 --> M10
```

| Milestone | Demo at the end | PRs |
| --- | --- | --- |
| M0 | NaN-safe f64 hashing and snapshots | 0 |
| M1 | Three test domains making nested synchronous requests under the audit | 1 |
| M2 | `cityscape inspect --world district` prints a validated, hashed district; save/load carries the world hash | 2, 3 |
| M3 | `cityscape scenario scenarios/world-smoke.json` passes; queries answer from the worker | 4 |
| M4 | Facilities open and close by the calendar; money moves by payroll | 5, 6, 7 |
| M5 | 100 citizens synthesized into homes, jobs and school seats; `inspect --citizen` | 8 |
| M6 | A scripted test client walks citizens between facilities with conservation checked | 9 |
| M7 | **First living day (walking only):** citizens wake, plan, work, study, eat, shop and sleep | 10, 11 |
| M8 | **Multimodal day:** citizens choose walk or bus; buses fill, run late, deny boarding | 12, 13 |
| M9 | The district on a 2D map in the browser; inspector and follow | 14, 15 |
| M10 | Determinism at 100/1k/10k, Chrome equivalence, `g1s` reference on the M1 Pro, Phase 1 report | 16, 17 |

---

## 2. Milestones in detail

### M0 Kernel hardening (prerequisite)

- **Objective.** Remove the last CPU-dependent bits before domains store `f64` state.
- **Scope.** Owner decision O2 (already chosen in principle 2026-12-18): canonicalize NaN to
  `0x7ff8000000000000` in f64 column hashing and snapshot encoding. Owner decision O3 (open):
  reject `-0` in kernel `checkCommand`, matching the protocol boundary.
- **Dependencies.** None.
- **Files.** `packages/kernel/src/hash/*`, `packages/kernel/src/snapshot/*`,
  `packages/kernel/src/commands/*`, kernel README, snapshot golden only if the encoding of a
  non-NaN value changes (it must not).
- **Tasks.** Canonicalize in the column hash and snapshot writer; reader keeps accepting any NaN
  bits and canonicalizes on read; O3 if approved.
- **Tests.** Hash and snapshot of columns holding `0x7ff8…`, `0xfff8…` and signalling NaNs are
  identical; golden snapshot unchanged; property test over random f64 bit patterns.
- **Acceptance.** All Phase 0 tests and determinism checks green; golden file unchanged.
- **Performance.** `hash-50k` and `snapshot-50k` within 5% of the M1 Pro reference (container
  comparison only; a branch on NaN per value is cheap).
- **Risks.** Hidden hot-path slowdown in hashing; measured in the PR.
- **Status.** **Complete.** PR #15 (O2 and O3, the owner chose O3 = reject `-0` on
  2026-12-19) was merged by the owner on 2026-12-24 (merge `938f0ff`). The M1 Pro gate is met.
  Scope, clarifications and measurements: §6.1.

### M1 Host contract: ports and request scopes

- **Objective.** Make ARCHITECTURE §7.2 implementable under the D7 audit (ADR-032).
- **Scope.** `exposePorts`, `portsOf`, audit scope stack with re-entrancy check; queries may call
  only read ports.
- **Dependencies.** M0.
- **Files.** `packages/kernel/src/store/audit.ts`, `packages/sim-host/src/domain.ts`,
  `packages/sim-host/src/simulation.ts`, `packages/testkit/src/` (a three-domain request fixture),
  kernel and sim-host READMEs, `ARCHITECTURE.md` §6/§7.2 (describe the implemented contract).
- **Tasks.** Audit scope stack; port wrapping at registration; `requires` ordering check for
  `portsOf`; error types `OwnershipViolation` (with scope path) and `ReentrantRequest`.
- **Tests.** Legal nested requests pass with audit `'always'`; illegal write inside a request names
  the inner owner; re-entrant request throws; audit `'off'` adds no behaviour; Phase 0 tests
  unchanged; determinism of the fixture across processes.
- **Acceptance.** Fixture runs 1 game day with zero violations under `'always'`; the deliberate
  violation is caught.
- **Performance.** With audit off, a port call costs one extra function call (micro-bench in the
  PR, informational).
- **Risks.** Audit cost with nesting in test builds (tests use `'always'` on small fixtures and
  `sampleEvery` on large ones).

### M2 World

- **Objective.** An immutable, validated, hashed `WorldDefinition` built from an authored template,
  carried through save/load (ADR-031).
- **Scope.** PR 2: `packages/world` (types, CSR graphs, indexes, validation, hash, serialize).
  PR 3: `packages/worldgen` district builder and replicator, first content pack `packs/core`
  (facility types, capability configs, district template), host world lifecycle, `inspect --world`,
  depcruise `worldgen → data`.
- **Dependencies.** M1 (PR 3 only; PR 2 depends on nothing new).
- **Files.** New `packages/world/`, `packages/worldgen/`, `packs/core/`; `packages/sim-host/src/`
  (`RegisterContext.world`, create/restore world handling, `createCityModules` skeleton);
  `.dependency-cruiser.cjs`, `tools/lint-fixtures/`; `apps/headless/src/` (`inspect`).
- **Tasks.** PR 2: `WorldParts` (construction input) and `WorldView` (opaque public type,
  private fields) with `createWorld(parts)` copying into private storage; ped graph and road-link
  CSR builders; facility, entrance, stop, pattern, trip,
  block types; capability grid and packed R-tree; `validateWorld` (connectivity, entrances,
  capacities, timetable sanity); `hashWorld` over canonical arrays; `serializeWorld` /
  `deserializeWorld`. PR 3: template schema (Zod, owned by worldgen); builder with sequential
  streams `w/district/*`; replicator; world uids (ADR-033: facility uid = world index); host builds
  the world before `register`, header `worldHash`, restore rebuild-and-verify.
- **Tests.** Golden world hashes (district, district10, district100) in Node and Chromium;
  API test that no public `WorldView` member returns a typed array or `ArrayBuffer` that aliases
  the world's storage (mutating any returned value leaves `hashWorld` unchanged);
  `createWorld(parts)` copies: mutating every array of `parts` after construction leaves the
  world's hash and accessors unchanged; `buildDistrict` returns a `WorldView`, never `WorldParts`
  (type-level test);
  `serializeWorld` returns a fresh buffer (writing into it leaves the source hash unchanged);
  property tests (graph CSR invariants, every entrance reachable, A* = Dijkstra on random pairs);
  restore with a tampered pack refuses with `incompatible`; depcruise fixtures.
- **Acceptance.** `inspect --world district` prints counts, capacities and validation report; save
  at any time then restore reproduces minute hashes; `world → data` still forbidden.
- **Performance.** Build district100 (10k-citizen world) ≤ 2 s on the container [T, informational].
- **Risks.** World types drifting toward the district (grid assumptions). The template includes a
  non-orthogonal street, a degree-3 junction and a pedestrian path not along a road.

### M3 Inspection and scenarios

- **Objective.** Read-only domain queries and an automated scenario runner, before any behaviour,
  so later PRs start with a failing scenario (ROADMAP §5 process note).
- **Scope.** `ctx.queries` registry (host, worker channel and headless); `cityscape scenario
  <file>`: config, run-until, scripted commands at times, assertions over query results and
  metrics, JSON report, exit codes.
- **Dependencies.** M2.
- **Files.** `packages/sim-host/src/` (query registry, worker query kinds), `packages/protocol/src/query.ts`,
  `apps/headless/src/cmd-scenario.ts`, `scenarios/` (new directory), `apps/headless/README`.
- **Tests.** Query from a handler-free context is audited read-only; worker query round trip;
  scenario runner unit tests (assertion operators, timing, failure output); `world-smoke.json`.
- **Acceptance.** `cityscape scenario scenarios/world-smoke.json` passes in CI.
- **Performance.** Not applicable.
- **Risks.** Scenario language growing into a programming language: assertions are a fixed set of
  operators over named metrics and query results; complex checks are TypeScript tests instead.

### M4 Places and money

- **Objective.** Facilities with real runtime state and an economy with conservation, each in its
  own domain package and PR.
- **Scope.** PR 5 `environment` (calendar, holidays from data, `DayStarted`, daylight values,
  `declareHoliday`). PR 6 `facilities` (capability registry; `Residence`, `Workplace`,
  `Education`, `Retail`, `FoodService`, `Depot`; occupancy by role; hours from templates;
  staffed opening; `requestEntry`/`leave`/`findCandidates`; `setFacilityOpen` command; invariants).
  PR 7 `economy` core (accounts, postings, ledger days, positions from the world, businesses,
  weekly payroll, external revenue, fixed prices, `purchase`, `recordAttendance`, conservation).
- **Dependencies.** M3. PR 5, 6, 7 are independent of each other except that facilities reads
  `environment` ports for holidays (PR 6 can use a fake calendar until PR 5 merges).
- **Files.** New `packages/environment/`, `packages/facilities/`, `packages/economy/`;
  `packs/core/` sections they own (calendar, opening templates, capability configs, price lists,
  wage tables); `createCityModules` adds each module.
- **Tests.** Facilities: open/close schedule property tests over random templates; admission never
  exceeds capacity; staffed opening (opens on first staff admission, closes when last staff leaves
  after closing time); occupancy invariant. Economy: conservation property test over random
  posting sequences; payroll amounts; compaction keeps per-account totals; refusal on insufficient
  funds. Each with snapshot round-trip and determinism tests (SD-8).
- **Acceptance.** Scenario `facilities-week.json`: every facility opens and closes per template on
  7 days with staff simulated by a scripted test domain; `economy-week.json`: payroll on Fridays,
  conservation every day.
- **Performance.** Payroll for 10k positions ≤ 20 ms per run [E].
- **Risks.** Facilities absorbing citizen logic (who goes where). Facilities answer admission and
  candidate queries only; choices stay in citizens.

### M5 People

- **Objective.** A synthesized population with homes, jobs and school seats.
- **Scope.** PR 8 `citizens` stores (`citizen`, `household`), uids, population synthesis stages
  (households → persons 11+ → schooling → jobs by distance-weighted assignment → traits →
  starting savings), hiring through `economy.hire` during init, invariants, `citizens.get`
  query, `inspect --citizen`.
- **Dependencies.** M4.
- **Files.** New `packages/citizens/` (stores, synthesis), `packs/core/` (demographic targets,
  trait distributions, name list), `apps/headless/src/` (inspect).
- **Tests.** Every citizen has a home; every student a seat at a school with capacity; employment
  rate and household-size distribution within data-pack bands (100 seeds); synthesis deterministic
  (same hash twice, Node vs Chromium); snapshot round-trip.
- **Acceptance.** district: 100 ± 5 citizens, district100: 10,000 ± 200, all validations pass.
- **Performance.** Synthesis for 10k ≤ 1 s on the container [T, informational].
- **Risks.** Job assignment quality (long commutes). Assignment prefers short walk times with a
  bounded number of passes; the distribution of commute times is reported.

### M6 Walking

- **Objective.** Real journeys on foot with the two-phase hand-over (ADR-035).
- **Scope.** PR 9 `mobility`: walk route service (A*, entrance-pair cache), `JourneyPlanner`
  (walk options), `JourneyManager` (journeys, legs, states), `walk` executor (one event per leg),
  `positionOf`, hand-over with `facilities.leave`, `JourneyArrived` / `awaitingEntry`,
  conservation invariant, `mobility.journey` query.
- **Dependencies.** M5 (handles and uids of citizens), M4 (facilities ports).
- **Files.** New `packages/mobility/` (`routing/`, `journeys/`, `executors/walk.ts`), testkit
  scripted-traveller domain for tests.
- **Tests.** A* equals Dijkstra on random pairs (property); cache on/off gives identical journeys and
  hashes; conservation property test with random start/arrive/cancel sequences; save/load
  mid-journey reproduces arrival times; positions monotone along the path.
- **Acceptance.** Scripted client moves 1,000 travellers among random facilities for 1 game day:
  zero conservation errors, every journey arrives at `start + ceilSeconds(length / speed)`.
- **Performance.** Walk query p95 on district100 ≤ 1 ms cold, cache hit ≤ 5 µs [E] (reported).
- **Risks.** Cache memory on large worlds; bounded LRU with deterministic eviction is not needed at
  Phase 1 sizes (entrance pairs actually used ≈ citizens × places), measured.

### M7 First living day

- **Objective.** Autonomous citizens on foot (ADR-034).
- **Scope.** PR 10: activities and needs from data (fixed point), the single wake-up discipline,
  the agenda planner (skeleton, templates, flexible windows, feasibility), daily staggered
  planning, agenda items table. PR 11: `ChoicePolicy` seam with `UtilityPolicy`, decision types,
  candidate generation via `facilities.findCandidates`, execution HFSM, hand-over with mobility,
  admission and refusal handling, purchases and household supplies, attendance, decision traces
  for followed citizens, plausibility checker, scenario `district-walk-day.json` turned green.
- **Dependencies.** M6.
- **Files.** `packages/citizens/src/` (`needs/`, `agenda/`, `decide/`, `execute/`, `react/`),
  `packs/core/` (activities, need rates, response curves, day templates, decision weights),
  `scenarios/district-walk-day.json`.
- **Tests.** Needs math (threshold crossing exactly at computed time, property over random rates);
  agenda planner (well-formed, obligations kept, feasibility; property over random templates);
  utility (veto, monotonic considerations, softmax sampling distribution matches weights over many
  keyed draws); HFSM (only table transitions; every state has exactly one pending wake-up or is
  travelling); integration with fake ports; scenario; save/load at random instants of the day;
  trace on/off hash-neutral.
- **Acceptance.** `district-walk-day.json` passes on 3 seeds; plausibility checker passes for all
  100 citizens (PHASE_1_VALIDATION §6).
- **Performance.** 1,000 citizens, 1 game day headless ≤ 5 s on the container [T, informational;
  decisive measurement on the M1 Pro in PR 17].
- **Risks.** Behavioural tuning (PHASE_1_RISKS R1); synchronized bursts (staggered planning,
  softmax variety); refusal cascades at capacity (patience and alternatives).

### M8 Bus

- **Objective.** Multimodal journeys and a shared, capacity-limited, timetabled resource.
- **Scope.** PR 12 `mobility`: transit supply from the world, blocks and pull-out, stop arrival and
  departure events with delay propagation, FIFO stop queues, capacity, manifests, dwell, `wait`,
  `ride`, `transfer` executors, transit options in the planner (single-route scan), denied boarding
  disruption, vehicle positions. PR 13 `citizens`: mode choice (walk vs walk+bus+walk), habit reuse
  with validation, reaction to `JourneyDisrupted`, scenario `district-day.json` (the E2E).
- **Dependencies.** M7.
- **Files.** `packages/mobility/src/transit/`, `executors/{wait,ride,transfer}.ts`;
  `packages/citizens/src/decide/mode.ts`; `packs/core/` (vehicle class, dwell parameters, mode
  choice weights); `scenarios/district-day.json`, `scenarios/bus-capacity.json`.
- **Tests.** Timetable expansion and block chaining; manifest ordering; boarding never exceeds
  capacity; riders conserved across stops (property); dwell formula; delay propagation; save/load
  while riders are aboard; scenario with minibus capacity proving denied boarding and re-decision.
- **Acceptance.** `district-day.json` and `bus-capacity.json` pass (PHASE_1_VALIDATION §5).
- **Performance.** Bus operations ≤ 1% of run time at 100 citizens [E].
- **Risks.** Scope creep into crews, fares and disruptions; explicitly out (ADR-035).

### M9 Visibility

- **Objective.** See and inspect the district without the renderer influencing the simulation
  (ADR-036).
- **Scope.** PR 14: protocol frame schema 2 (section table, `travellers`, `vehicles`,
  `facilities`), domain frame contributors, static world transfer envelope, worker client support.
  PR 15: `packages/presentation` (FrameBuffer, Interpolator, DebugMap on Canvas 2D), `apps/web`
  runs the city modules, inspector panel, follow (trace toggle), Playwright smoke.
- **Dependencies.** M6 for PR 14 (positions exist); PR 15 after PR 14. Can run in parallel with M7
  and M8.
- **Files.** `packages/protocol/src/frame.ts`, `channel.ts`; `packages/sim-host/src/worker-*.ts`;
  new `packages/presentation/`; `apps/web/src/`, `apps/web/e2e/`.
- **Tests.** Frame encode/decode round trip and fuzzed reader; contributors read-only under audit;
  **static-world hand-off**: after the worker posts the world copy, its own world still answers a
  facility query, routes a walk, has no detached buffer (`byteLength > 0`) and still hashes to
  `worldHash`, and the run's minute hashes equal a run without the hand-off; the main thread's
  deserialized copy hashes to the same `worldHash`;
  interpolation unit tests; Playwright: map draws, inspector shows a citizen's agenda, follow
  highlights, no console errors; renderer recreated mid-run leaves the hash unchanged (RA-4);
  frames on/off hash-neutral.
- **Acceptance.** Browser at 600× with 1,000 citizens keeps achieved speed ≥ 95% of requested and
  the main thread shows no long task > 50 ms in a 60 s trace (PHASE_1_COMPLETION §4).
- **Performance.** Frame build ≤ 1 ms in the worker at 1,000 citizens; frame handling + map draw
  ≤ 8 ms on the main thread [T].
- **Risks.** Visual polish pulling time from simulation; the map is a debug tool with a fixed
  feature list.

### M10 Validation and performance

- **Objective.** Prove determinism and measure performance at 100, 1,000 and 10,000 citizens on the
  reference machine.
- **Scope.** PR 16: `run`, `verify`, `probe` and determinism-diff accept the district presets;
  `tools/chrome-determinism` district workload; CI tiers (PR: 100 citizens, 1 game day, 2 processes,
  save/load; nightly: 1,000 citizens 7 days, 10,000 citizens 1 day, Chrome 1,000 citizens 1 day).
  PR 17: bench suite `g1s`, M1 Pro reference procedure (owner runs `pnpm bench:reference --suite
  g1s`), `docs/implementation/PHASE_1_REPORT.md`, [E] → [M] updates in PERFORMANCE_STRATEGY.
- **Dependencies.** M8 and M9.
- **Files.** `apps/headless/src/`, `tools/determinism-diff/`, `tools/chrome-determinism/`,
  `tools/bench/src/suites/`, `.github/workflows/{ci,nightly}.yml` (may need the server clone, as
  in Phase 0 R3), `docs/implementation/PHASE_1_REPORT.md`.
- **Tests.** As listed in PHASE_1_VALIDATION §4 and §7.
- **Acceptance.** PHASE_1_COMPLETION §§2–5.
- **Performance.** G1s gates (§5 below).
- **Risks.** CI time growth; tiers keep PR runs under the current budget plus ~2 minutes.

---

## 3. PR breakdown (Deliverable D)

Every PR: tests for new behaviour; serialization and invariants for every new store (SD-8); no
lint or dependency violations; determinism tests green; benchmark smoke unaffected or explained;
docs updated in the same PR when an interface changes (ROADMAP §5); a "Deviations and
clarifications" section like Phase 0's §9.x for anything the plan did not say.

| PR | Title | Size | Packages | Depends on | Completion criteria |
| --- | --- | --- | --- | --- | --- |
| 0 | Kernel: canonical NaN in f64 hashing/snapshots (O2), optional `-0` rejection (O3) — **merged in PR #15, 2026-12-24 (§6.1)** | S | kernel | — | NaN bit patterns hash and snapshot identically; golden unchanged; Phase 0 suite green |
| 1 | Host: ports and request scopes under the ownership audit | M | kernel (audit), sim-host, testkit | 0 | ADR-032 tests; ARCHITECTURE §6/§7.2 describe the implemented contract |
| 2 | `world`: definition types, CSR graphs, indexes, validation, hash, serialization | L | world | — | Property tests; golden hash of a hand-built test world; no dependency on anything but kernel |
| 3 | `worldgen` district builder, `packs/core` v0, host world lifecycle, `inspect --world` | L | worldgen, sim-host, headless, depcruise | 1, 2 | Golden district hashes Node + Chromium; save/load with world; `worldgen → data` allowed, `world → data` still forbidden |
| 4 | Domain query registry and headless `scenario` runner | M | sim-host, protocol, headless | 3 | `world-smoke.json` green in CI; worker answers a domain query |
| 5 | `environment`: calendar, holidays, `DayStarted`, daylight | S | environment | 4 | Calendar tests; snapshot and determinism tests |
| 6 | `facilities`: capabilities, occupancy, hours, staffed opening, admission | L | facilities | 4 (5 optional) | `facilities-week.json`; occupancy invariant; capacity property test |
| 7 | `economy` core: accounts, postings, positions, payroll, purchases, compaction | M | economy | 4 | `economy-week.json`; conservation property test |
| 8 | `citizens`: stores, uids, population synthesis, hiring | M | citizens | 6, 7 | 100-seed synthesis validation; `inspect --citizen` |
| 9 | `mobility`: walk routing, journeys and legs, hand-over, positions | L | mobility, testkit | 8 | Scripted 1,000-traveller day with zero conservation errors |
| 10 | `citizens`: needs, activities, wake-up discipline, agenda planner | M | citizens | 9 | Planner property tests; every citizen has one pending wake-up |
| 11 | `citizens`: policy seam, utility, HFSM, reactions, purchases, traces; first living day | L | citizens | 10 | `district-walk-day.json` green on 3 seeds; plausibility checker passes |
| 12 | `mobility`: bus operations, wait/ride/transfer legs, transit options | L | mobility | 11 | Bus property tests; save/load with riders aboard |
| 13 | `citizens`: mode choice, habits, disruption reactions; E2E district day | M | citizens | 12 | `district-day.json`, `bus-capacity.json` green |
| 14 | Protocol frame schema 2, frame contributors, static world transfer (dedicated copy) | M | protocol, sim-host, mobility/facilities (contributors) | 9 | Round-trip and fuzz tests; hash-neutral frames; worker world usable and unchanged after the hand-off |
| 15 | `presentation` debug map; web app with city modules, inspector, follow | M | presentation, apps/web | 14 | Playwright smoke; RA-4 renderer restart test |
| 16 | Determinism tooling and CI tiers on the district | M | headless, tools, workflows | 13, 15 | PR and nightly tiers green (PHASE_1_VALIDATION §4) |
| 17 | `g1s` benchmarks, M1 Pro reference, Phase 1 report | M | tools/bench, docs | 16 | Report filed with [M] numbers and gate verdicts |

**Recommended number of implementation PRs: 17 (PR 1–17), plus the small prerequisite kernel
PR 0** that the owner already chose in principle.

### 3.1 Sequential and parallel work

```mermaid
flowchart LR
  P0["0"] --> P1["1"]
  P2["2"] --> P3["3"]
  P1 --> P3 --> P4["4"]
  P4 --> P5["5"] & P6["6"] & P7["7"]
  P6 & P7 --> P8["8"] --> P9["9"] --> P10["10"] --> P11["11"] --> P12["12"] --> P13["13"]
  P9 --> P14["14"] --> P15["15"]
  P13 & P15 --> P16["16"] --> P17["17"]
```

- **Must be sequential:** 0 → 1 → 3 → 4; 8 → 9 → 10 → 11 → 12 → 13; 14 → 15; 16 → 17.
- **Can be developed in parallel** (if the owner chooses to review more than one PR at a time):
  PR 2 with PR 0/1; PR 5, 6 and 7 with each other; PR 14–15 with PR 10–13.
- Under the current rule (stop after each PR for review), the order above is the merge order; the
  parallel branches only shorten the critical path if the owner allows overlapping reviews.

### 3.2 Keeping `v3-development` working

- Each new domain package is added to `createCityModules` only when its PR merges; until PR 15, the
  web app keeps the Phase 0 shell domain, so the browser build never breaks.
- Phase 0 toy tests, CI determinism and benchmarks remain unchanged until PR 16 adds the district
  alongside them (the toy stays as the kernel fixture).
- Scenario files land with the PR that makes them pass; a scenario that cannot pass yet is not
  committed in a failing state on the main branch (it lives in the PR branch first, red, then
  green before review).

### 3.3 Which PR first

**PR 0** first (small, already chosen in principle by the owner, removes a determinism risk before
any domain stores f64 values), then **PR 1** (ports and request scopes): it is the one host
mechanism every domain relies on that Phase 0 does not provide, and it carries the most
architectural risk per line of code. PR 2 (world types) can be reviewed alongside if the owner
wishes.

---

## 4. Data packs

- New directory `packs/core/` (JSON, one manifest, sections owned by consuming packages:
  `district` and `facilityTypes` by worldgen, `capabilities` and `openingTemplates` by facilities,
  `calendar` by environment, `prices` and `wages` by economy, `demography`, `traits`, `activities`,
  `needs`, `dayTemplates`, `decisions` by citizens, `vehicleClasses` and `transit` by mobility).
- Each section's Zod schema lives in its owning package (data README rule); `sim-host` assembles
  the pack schema from the modules it composes.
- Node reads pack files; the web worker bundles the pack text at build time. The pack hash pins
  the run identity (`SimConfig.dataPacks`).
- Content changes bump the pack version and update golden hashes in the same PR.

---

## 5. Gate G1s (Phase 1 slice) — measured in PR 17

| Bench | Workload | Gate [T] on the M1 Pro | Class |
| --- | --- | --- | --- |
| `g1s-day-100` | district, 1 game day, canonical | ≤ 0.5 s | Mandatory |
| `g1s-week-100` | district, 7 game days | ≤ 3 s | Mandatory |
| `g1s-day-1k` | district10, 1 game day | ≤ 3 s | Mandatory |
| `g1s-day-10k` | district100, 1 game day | completes, zero invariant violations; ≤ 30 s | Mandatory (completion and ceiling) |
| `g1s-day-10k` | same | ≤ 10 s (the old A2-4 target) | Aspirational |
| `g1s-decision` | utility decision cost, p95 | ≤ 40 µs | Aspirational (CITIZEN §6.4 estimate) |
| `g1s-snapshot-10k` | save / load, deflate | ≤ 1 s / ≤ 2 s | Mandatory (PERF §10.2 10k target) |
| `g1s-memory-10k` | sim heap after 1 day | ≤ 250 MB; ≤ 0.8 KB store bytes per citizen | Mandatory / Aspirational |

Basis: PHASE_1_ARCHITECTURE §10 estimates and the Phase 0 toy-day measurement (2.2 µs per event on
the M1 Pro). If a mandatory estimate proves wrong by more than 2×, the PR reports it and the owner
decides between optimization in Phase 1 and moving the gate; gates are not changed silently.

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

