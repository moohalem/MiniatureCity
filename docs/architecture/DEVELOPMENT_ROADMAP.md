# Cityscape 3.0: Development Roadmap

**Status:** Proposed · **Branch model:** `v3-development` is the integration branch; each phase
is delivered as reviewed PRs from feature branches. `main`-equivalent release tags are cut at phase
milestones (`v3.0.0-alpha.N`).

Every phase ends with something that **runs headless and is tested**, and from Phase 1 on,
something **visible**. No phase may leave a domain without serialization, invariants and tests
(SD-8).

---

## 1. Phase overview

```mermaid
flowchart LR
  P0["Phase 0\nFoundations"] --> P1["Phase 1\nWorld model &\ngeneration v1"]
  P1 --> P2["Phase 2\nCitizens &\nfacilities"]
  P1 --> P5a["Phase 5a\nStatic city\nrendering"]
  P2 --> P3["Phase 3\nMobility core\n(walk, car, meso/micro)"]
  P3 --> P4["Phase 4\nPublic transport\n(bus, rail, RAPTOR)"]
  P3 --> P5["Phase 5\nPresentation\nparity"]
  P5a --> P5
  P4 --> P6["Phase 6\nEvents &\nemergency"]
  P4 --> P7["Phase 7\nEconomy"]
  P2 --> P7
  P6 --> P8["Phase 8\nScale, stability\n& 3.0 release"]
  P7 --> P8
  P5 --> P8
  P8 --> P9["Phase 9+\nGrowth & development\n(post-3.0)"]
```

| Phase | Theme | Depends on | Indicative size |
| --- | --- | --- | --- |
| 0 | Foundations: repo, tooling, kernel, host, protocol, headless | — | M |
| 1 | World model + generation v1 + validation | 0 | L |
| 2 | Citizens, households, commitments, facilities, economy core, agendas, decisions (travel estimated) | 1 | L |
| 3 | Mobility core: networks, routing, journeys, walking and cars, micro + meso, parking | 2 | XL |
| 4 | Public transport: bus + rail operations, RAPTOR, multimodal journeys, passengers | 3 | L |
| 5 | Presentation parity: V2-level visuals on V3 contracts (5a static city can start after Phase 1) | 1, 3 | L |
| 6 | City events, hazards, impositions, emergency services, gatherings | 4 | L |
| 7 | Economy: wages, spending, businesses, stock, freight | 2, 4 | M |
| 8 | Scale to targets, governor, save/load hardening, 90-day soak, UX polish → **3.0** | 5, 6, 7 | L |
| 9+ | Population dynamics, urban development, player intervention | 8 | — |

Phases 5a and 2 can run in parallel; Phases 6 and 7 can run in parallel.

---

## 2. Phases in detail

### Phase 0 — Foundations

**Scope.** pnpm workspace, TS project refs, lint rules (bans from `ARCHITECTURE.md` §5),
dependency-cruiser, Vitest, Playwright skeleton, CI. `kernel`: handles, SoA store + arena,
`SimTime`, scheduler (heap + far queue), pipeline, keyed RNG + forked streams, dmath, message bus,
command queue, snapshot writer/reader, state hashing, invariants, logging. `data`: pack loader +
schemas. `protocol`: commands, frame header, query envelope. `sim-host`: pipeline runner, worker
and node hosts, pacing loop, telemetry. `testkit`: test-only toy domain (Phase 0 plan deviation
D5). `apps/headless` CLI (`run`, `verify`, `bench`). `apps/web` boots a worker and shows the clock as
DOM text only: no `presentation`, `ui`, Three.js or canvas in Phase 0 (deviation D6). The task
breakdown is in `../implementation/PHASE_0_PLAN.md`.

**Acceptance.**
- A0-1 `cityscape verify --determinism` passes for a toy domain (10k "dummy agents" scheduling
  random DES events) across 2 processes and save/load mid-run.
- A0-2 Scheduler: 10⁶ events drain ≤ 1.5 s (M1 Pro); property tests for ordering.
- A0-3 Keyed RNG passes a statistical battery (chi-square, serial correlation) in CI.
- A0-4 Dependency rules and lint bans enforced (a deliberate violation fails CI).
- A0-5 Worker host runs at 1×/5×/600× with correct achieved-speed telemetry; pause/resume works.

### Phase 1 — World model and generation v1

**Scope.** `world` types, CSR graphs, indexes, serialization; `worldgen` stages W1–W11 (W12 stub
population), W13 validation and repair; city report. Presets small and medium.

**Acceptance.**
- A1-1 WG-1 (100 seeds × 2 presets pass validation), WG-2 golden hashes, WG-3 timing (medium).
- A1-2 WG-4 (facility semantics) and WG-6 (junction geometry).
- A1-3 `cityscape inspect --world` prints counts, coverage and capacity balance within bands.

### Phase 2 — Citizens and facilities

**Scope.** Population synthesis (W12), citizens and households stores, needs (analytic),
activities, agenda planner, utility selector, execution HFSM, social ties and commitments (escort,
household outing, meetup; `CITIZEN_SYSTEM.md` §12),
facilities runtime (capabilities, hours, admission, queues, occupancy), and the **economy core**
(`ARCHITECTURE.md` §6.7.5: accounts, postings, leases, job positions and shifts, payroll, fixed prices,
purchases). Travel uses a **stub
mobility** (skim-based travel time, teleport at ETA) behind the real mobility ports, so citizens are
testable before Phase 3.

**Acceptance.**
- A2-1 7 simulated days (10k, canonical): CS-2, CS-4, CS-6; occupancy conservation zero errors.
- A2-2 Plausibility checklist passes for 100 sampled citizens (with stub travel).
- A2-3 CS-8 ("add sauna" fixture is data-only).
- A2-4 Headless 1 day ≤ 10 s (10k) with stub mobility.

### Phase 3 — Mobility core

**Scope.** Network state overlays, travel-time model + skims, route service (walk A*, drive ALT),
journey planner and manager with reverse indexes, leg executors: walk (micro + meso), drive (micro
IDM, junctions, signals, lane changes; meso link queues), parking, taxis; micro↔meso transitions;
attention region command; canonical mode. Replace stub mobility.

**Acceptance.**
- A3-1 MO-1, MO-3 (10⁵ boundary transitions fuzz), MO-4 calibration, MO-7 (walk/drive parts).
- A3-2 CS-1 with real travel (cars + walking only): ≥ 97% on time.
- A3-3 Rush hour emerges: morning peak traffic volume ≥ 2.5× 03:00 volume without any demand curve.
- A3-4 Headless 1 day ≤ 25 s (10k).

### Phase 4 — Public transport

**Scope.** Transit supply from W11 (routes, patterns, trips, blocks, depots), TransitOps (buses on
road micro/meso, dwell, holding, real-time delays), RailOps (blocks, platforms, trains), stop and
platform queues, manifests, fares hook, RAPTOR with real-time adjustment, multimodal journeys
(walk–bus–train–walk), P+R, crowd cohorts, transit disruptions (vehicle disabled, stop closure, trip
cancellation, block failure handlers).

**Acceptance.**
- A4-1 MO-2 (scenario 1 executable test passes), MO-6, MO-7 (RAPTOR), MO-8.
- A4-2 Scenario 6 (bus breakdown) executable test passes (`ARCHITECTURE_VALIDATION.md` §6).
- A4-3 Mode shares in the default city within data-pack target bands (e.g. walk 25–40%, transit
  20–35%, car 30–50%) without per-city tuning.

### Phase 5 — Presentation parity (5a: static city may start after Phase 1)

**Scope.** 5a: static scene builder (terrain, networks, recipes ported from V2, props, chunking),
camera controller, day/night lighting, sky. 5: frames + interpolation, visual dynamics (ported V2
vehicle dynamics), pedestrians, transit and trains, synthesizer for meso, weather, wet surfaces,
reflections, optics, quality presets, UI (HUD, inspector, follow, overlays), WebGPU evaluation gate.

**Acceptance.**
- A5-1 RA-1 visual parity sign-off by the owner; RA-2 frame budget; RA-3/RA-4 isolation tests.
- A5-2 Follow mode shows a citizen's agenda, journey legs and live position at all speeds.
- A5-3 RA-6 synthesized traffic at 600×.

### Phase 6 — City events and emergency services

**Scope.** `cityevents` (templates, lifecycle, impositions registry, hazard models, gatherings with
programmes, ticketing hook, awareness channels) and `emergency` (stations, units with crews,
dispatch, on-scene procedures, patient transport, fire behaviour). Director commands for triggering.

**Acceptance.**
- A6-1 EV-1..EV-7.
- A6-2 Scenarios 3, 4, 5 executable tests pass.
- A6-3 30 canonical days: hazard counts in bands, response-time KPI met.

### Phase 7 — Economy

**Scope.** Accounts, ledger (with daily compaction), jobs/positions and payroll, rent, prices and
purchases at activity completion, household budgets feeding utilities, businesses (revenue, costs,
staffing, stock), production cycles, freight orders → freight journeys, transit fares, city account.
`ECONOMY_SYSTEM.md` written at phase start, conforming to the contract in `ARCHITECTURE.md` §6.7.

**Acceptance.**
- A7-1 Ledger conservation invariant (sum over all accounts + external sinks/sources constant).
- A7-2 30 canonical days: ≥ 95% of businesses solvent in the default city; no household's balance
  diverges unboundedly (distress rate within band).
- A7-3 Freight: ≥ 98% of restock orders delivered within their window in undisrupted days.
- A7-4 Behavioural coupling test: halving household incomes reduces restaurant visits by ≥ 30% and
  raises grocery share.

### Phase 8 — Scale, stability and 3.0 release

**Scope.** Performance work to targets (`PERFORMANCE_STRATEGY.md` §10 initial targets), governor
tuning, route workers if needed, large preset, save/load hardening and migrations, 90-day soak,
determinism across Node/Chrome, UX polish (speed presets, notifications, city report), docs.

**Acceptance (= 3.0 release criteria).**
- A8-1 All initial targets in `PERFORMANCE_STRATEGY.md` §10.2 met on M1 Pro.
- A8-2 Scenario 7 (90 days) passes with zero invariant violations and stable KPIs.
- A8-3 All seven validation scenarios pass as executable tests in CI.
- A8-4 SD-1..SD-7.

### Phase 9+ (post-3.0)

Population dynamics (births, ageing, deaths, migration), urban development (vacancy-driven
redevelopment via local regeneration W7–W10), player intervention (zoning, transit editing,
closures, policies), bicycles/trams, long-term targets (50k).

---

## 3. Milestones

| Milestone | Content | Demo |
| --- | --- | --- |
| M0 | Phase 0 done | Headless deterministic toy sim; worker clock in browser |
| M1 | Phase 1 + 5a | Generated city rendered statically with V2-quality buildings and lighting |
| M2 | Phase 2 | Headless week of citizens' lives (stub travel), inspector dumps |
| M3 | Phase 3 | Cars and pedestrians commuting; rush hour emerges; follow a citizen |
| M4 | Phase 4 | Multimodal commutes with buses and trains; crowding |
| M5 | Phase 5 | Visual parity with V2 on V3 architecture |
| M6/M7 | Phases 6 & 7 | Incidents with consequences; money flows |
| **3.0** | Phase 8 | Release |

---

## 4. Testing strategy

| Level | What | Tooling | When |
| --- | --- | --- | --- |
| Unit | Pure functions, stores, algorithms (graphs, routing, scheduler, IDM, utilities) | Vitest | every PR |
| Property | Ordering, conservation, graph invariants, routing optimality vs. Dijkstra, micro/meso conservation fuzz | fast-check | every PR (short), nightly (long) |
| Domain harness | One domain with fake ports (e.g. citizens + stub mobility) | Vitest | every PR |
| Scenario | The 7 validation scenarios + regression scenarios as JSON scenario files run by `cityscape scenario` with assertions | headless | PR (short ones), nightly (all) |
| Determinism | Same-process, cross-process, save/load, Node vs Chrome | `cityscape verify` | PR (short), nightly (long) |
| Golden | World hashes, snapshot schema manifest, frame schema | Vitest | every PR |
| Performance | `PERFORMANCE_STRATEGY.md` §9 suites | `tools/bench` | nightly; PR for touched packages |
| Browser | Smoke (loads, no console errors, context loss), visual regression vs. approved screenshots | Playwright | PR (smoke), nightly (visual) |
| Soak | 90-day canonical runs | headless | weekly |

**Definition of done for any PR touching a domain:** tests for new behaviour; serialization and
invariants updated; no new lint/dependency violations; determinism tests green; benchmark deltas
within gates or justified in the PR.

---

## 5. Process notes for AI-assisted implementation

- Each phase starts with a short design delta (what this phase adds to these documents) reviewed
  before code.
- Work in vertical slices: a scenario test is written first (red), then the domain work makes it
  green.
- Agents implement against the interfaces in these documents; any needed interface change is made
  in the document in the same PR.
- Version 2 code is consulted only through `../v2-audit/ASSET_AUDIT.md` and the tag
  `v2.0-final`; ports are recorded in the audit table.
