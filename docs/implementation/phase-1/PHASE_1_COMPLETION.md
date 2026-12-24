# Phase 1 completion definition and final recommendation (Deliverable G)

> **Scope review pending (2026-12-24).** [PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md) proposes
> reducing the Phase 1 scope, and [PHASE_1_PLAN.md](PHASE_1_PLAN.md) has been revised to match. Where
> this document differs, the review's proposals apply once the owner decides (review §7). This
> document will be updated after those decisions; until then it describes the original proposal.

**Status:** Proposed. Phase 1 is complete only when every item in §§1–5 is true on a merged commit
of `v3-development`, with evidence recorded in `docs/implementation/PHASE_1_REPORT.md` (PR 17),
and a post-merge audit like Phase 0's confirms it.

---

## 1. Required functionality

| # | Requirement | Evidence |
| --- | --- | --- |
| F1 | A district world (~100 citizens) is built from the authored template, validated and hashed; larger presets `district10` (~1k) and `district100` (~10k) build from the same template | `inspect --world`; golden hashes |
| F2 | Citizens are synthesized into households with homes; students aged 11+ have school seats; workers have job positions; traits and starting savings exist | `inspect --citizen`; synthesis validation over 100 seeds |
| F3 | Citizens plan a daily agenda from obligations, day templates and projected needs, and revise it during the day | traces; planner tests; E2E E2–E8 |
| F4 | Citizens choose activities, places and modes (walk or walk+bus+walk) with the utility policy and keyed randomness | traces; E5 |
| F5 | Every trip is a mobility journey with legs; the hand-over with facilities is two-phase; nobody teleports | P1; plausibility checker |
| F6 | Facilities enforce capacity, opening hours and staffed opening, and refuse with reasons; citizens react to refusals | `shop-closed.json`, `late-staff.json` |
| F7 | One bus route runs a timetable with capacity, FIFO boarding, dwell-dependent delays and denied boarding; citizens react to denials | `bus-capacity.json`, E6 |
| F8 | Money moves only through double-entry postings: weekly wages, purchases, external revenue; budgets change choices | E9; `budget-coupling.json` |
| F9 | Weekdays, weekends and holidays produce different days | `district-week.json`, `holiday.json` |
| F10 | The browser shows the district on a debug map with moving travellers and buses, a clock, speed controls, a citizen inspector and follow | Playwright smoke |
| F11 | Headless CLI runs, verifies, inspects and runs scenarios on the district presets | CI |

## 2. Required architecture

| # | Requirement | Evidence |
| --- | --- | --- |
| AR1 | Packages `world`, `worldgen`, `environment`, `facilities`, `economy`, `citizens`, `mobility`, `presentation` exist with the dependency edges of PHASE_1_ARCHITECTURE §5.3; depcruise clean; `worldgen → data` the only new edge | `pnpm deps`; fixtures |
| AR2 | Cross-domain changes happen only through requests in request scopes, messages, or commands; the ownership audit (`'always'`) reports zero violations across the E2E scenario | integration tests |
| AR3 | Every domain store is serialized, hashed and invariant-checked (SD-8); restore rebuilds and verifies the world hash | snapshot tests |
| AR4 | No per-step citizen updates: zero micro steps in every Phase 1 run; every non-travelling citizen has exactly one pending wake-up | telemetry; P6 |
| AR5 | No domain imports a rendering or browser API; the renderer only reads frames, the static world and query results | depcruise; lint |
| AR6 | Activity kinds, needs, facility types, capabilities, day templates, prices, wages and decision weights are data; adding a new shop type is data-only (test fixture: a "bakery" type added in a test pack changes no code) | fixture test (CS-8 analogue) |
| AR7 | External identifiers are uids; no handle crosses the worker boundary | protocol tests |
| AR8 | The world is immutable by encapsulation (no public API exposes its backing typed arrays) and its hash is unchanged at the end of every run; the browser receives a dedicated serialized copy, and the worker's world stays usable after the hand-off | D12, D13; PR 2 and PR 14 tests |
| AR9 | The `ChoicePolicy` seam exists with one implementation; decision inputs are fixed-layout observations | code review; unit tests |
| AR10 | ARCHITECTURE.md, ARCHITECTURAL_DECISIONS.md (ADR-030…037), DEVELOPMENT_ROADMAP.md and CITIZEN/MOBILITY docs updated to the implemented design | docs diff |

## 3. Required test coverage

| # | Requirement |
| --- | --- |
| T1 | Unit and property tests per PHASE_1_VALIDATION §§2–3; ≥ 90% line coverage per new package |
| T2 | Determinism tests D1–D13 green (PR tier on every PR; nightly tier on the final commit) |
| T3 | Scenarios of PHASE_1_VALIDATION §5 green: the E2E `district-day.json` on 3 seeds in the PR tier; `district-week.json` nightly |
| T4 | Snapshot tests of §7 green, including saves with riders aboard and mid-cascade |
| T5 | Browser smoke and RA-4 renderer-restart test green |
| T6 | All Phase 0 tests, checks and benchmarks still green (the toy domain remains the kernel fixture) |

## 4. Required performance (M1 Pro reference, gate G1s)

| # | Requirement | Class |
| --- | --- | --- |
| PF1 | `g1s-day-100` ≤ 0.5 s; `g1s-week-100` ≤ 3 s | Mandatory |
| PF2 | `g1s-day-1k` ≤ 3 s | Mandatory |
| PF3 | `g1s-day-10k` completes with zero invariant violations in ≤ 30 s | Mandatory |
| PF4 | Snapshot at 10k: save ≤ 1 s, load ≤ 2 s (deflate) | Mandatory |
| PF5 | Sim heap ≤ 250 MB at 10k after 1 game day | Mandatory |
| PF6 | Browser, district10 at 600×: achieved speed ≥ 95% of requested; no main-thread long task > 50 ms | Mandatory |
| PF7 | `g1s-day-10k` ≤ 10 s; decision p95 ≤ 40 µs; ≤ 0.8 KB store bytes per citizen; frame handling + map draw p95 ≤ 8 ms | Aspirational (reported, not blocking) |

All numbers are targets [T] from estimates (PHASE_1_ARCHITECTURE §10) and Phase 0 measurements;
they become [M] in the report. A mandatory miss is reported with a proposed fallback for the
owner's decision.

## 5. Deferred functionality (explicitly not required)

Procedural generation W1–W13 and skims; cars, parking, taxis, congestion; micro simulation of any
kind; rail, RAPTOR, multiple bus routes in the 100-citizen district, transit crews, fares,
disruptions other than denied boarding; children under 11, escort, social ties, commitments and
group activities; weather, city events, impositions, emergency services; stock, production,
freight, rent, dynamic prices, labour market; attention regions and the fidelity governor; Three.js
rendering and V2 visual parity; population dynamics. Each has a target phase in ADR-030.

---

## 6. What Phase 1 should build

A living district: ~100 autonomous citizens with homes, jobs, school, needs, agendas and money,
walking and riding one timetabled bus route between capacity-limited facilities with opening
hours, in a deterministic, saveable, headless-and-browser simulation shown on a 2D debug map with
an inspector. The same code runs 1,000 and 10,000 citizens on synthetic replicated districts for
scale measurement.

## 7. What Phase 1 should deliberately exclude

Everything in §5. In one line: no procedural generation, no cars or micro simulation, no rail or
network-wide transit routing, no social commitments or young children, no events or weather, no
stock or freight, no Three.js.

## 8. Decisions to approve before implementation

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | ADR-030: re-sequence the roadmap so Phase 1 is the living-district slice | Approve |
| 2 | ADR-031: authored template + builder; regenerate-and-verify; allow `worldgen → data` | Approve |
| 3 | ADR-032: ports and request scopes in the ownership audit | Approve |
| 4 | ADR-033: persistent uids separate from handles | Approve |
| 5 | ADR-034: confirm ADR-012; one wake-up per citizen; fixed-point needs; policy seam | Approve |
| 6 | ADR-035: meso walking + one bus route; no teleport stub; no cars | Approve |
| 7 | ADR-036: frame schema 2, static world, query registry, Canvas 2D debug map | Approve |
| 8 | ADR-037: economy core in Phase 1 | Approve |
| 9 | O2 (NaN canonicalization, already chosen in principle) as PR 0; O3 (`-0` in `checkCommand`) in the same PR? | Yes to both; reject `-0` |
| 10 | O4: ADR-001…029 Proposed or Accepted. Phase 1 builds on ADR-001, 003, 005–012, 014, 017, 023, 025–027, 029 | Accept at least those before PR 1, or state that they stay Proposed and Phase 1 proceeds on them anyway |
| 11 | Review cadence: keep one PR at a time, or allow parallel reviews for PR 2, PR 5–7 and PR 14–15 | Owner's preference; the plan works either way |

Product questions U1–U7 are not needed for Phase 1. The owner's targets (10k citizens at 3.0
launch, 50k long term, on the M1 Pro 16 GB) are consistent with this plan: 10k is the Phase 1
stress test, 50k stays a later gate (G8). Nothing here changes either target.

## 9. Final recommendation

1. **What should Phase 1 build?** The living district of §6.
2. **What should it deliberately exclude?** §5 and §7.
3. **Which decisions must be approved first?** ADR-030 to ADR-037, plus O2/O3 for PR 0 and a
   position on O4 (§8).
4. **How many implementation PRs?** 17 (PR 1–17), plus the small prerequisite kernel PR 0.
5. **Which PR first?** PR 0 (NaN canonicalization, owner-chosen, small), then PR 1 (ports and
   request scopes), the host mechanism every domain interaction depends on and the main
   architectural unknown.
6. **Biggest technical risk?** Emergent behaviour that is implausible or degenerate (synchronized
   departures, everyone at one shop, refusal cascades, re-decision loops) under the constraints of
   determinism and data-driven tuning (R1). It is mitigated by building traces, the plausibility
   checker and scenarios together with the behaviour, and by keeping all tuning in data.
7. **What would make the architecture hard to extend toward a fully autonomous city?**
   - Letting any domain write another's state outside request scopes, or caching another domain's
     state without invalidation messages (breaks ADR-011, and with it debugging and determinism).
   - A teleport or stub travel path that bypasses journeys and legs (every later mode, disruption
     and passenger feature assumes journeys).
   - World types or algorithms that assume the authored district's shape (grids, tiny graphs).
   - Activity, facility or need types hard-coded in switch statements instead of data and
     registries (every new building would touch citizens).
   - Per-tick citizen updates or several pending events per citizen (cost would scale with time
     and population instead of activity).
   - Handles used as external identities (breaks with births, deaths, migration and saved logs).
   - Decision code reading arbitrary state instead of fixed observations (closes the door on
     learned policies and on explainable traces).
   - Visual-only state in the simulation (couples renderer and truth, breaks RA-4).
   - The economy calling other domains (cycles, no conservation audit).
