# Phase 1 completion definition (Deliverable G)

**Status:** Accepted scope (owner decisions D1–D12 of the scope review, 2026-12-24).

Phase 1 is complete only when:

- every item in §§1–4 is true on a merged commit of `v3-development`;
- the evidence is recorded in `docs/implementation/PHASE_1_REPORT.md` (PR 14);
- a post-merge audit like Phase 0's confirms it.

---

## 1. Required functionality

| # | Requirement | Evidence |
| --- | --- | --- |
| F1 | One district (~100 citizens) is built from the authored template, validated and hashed | Golden world hash (Node, Chromium); world tests |
| F2 | Households from templates live in residences. Students aged 11+ have school seats, workers have positions, and households have starting savings | Synthesis tests |
| F3 | Citizens plan a daily agenda of sleep and obligations, and decide meals, shopping and free time at decision points | Agenda and utility tests; E2E E1–E8 |
| F4 | Citizens choose activities, places and modes (walk, or walk+bus+walk) with the utility and keyed randomness | E2E E5 |
| F5 | Every trip is a mobility journey with legs. The hand-over with facilities is two-phase, and nobody teleports | Conservation property test; E2E E11 |
| F6 | Facilities enforce capacity and opening hours, and refuse with reasons. Citizens react to refusals | Facilities tests; closed-shop test |
| F7 | One bus route runs a headway timetable with a fixed fleet and dwell, FIFO boarding, alighting, capacity and denied boarding. Citizens react to denials | Bus tests; small-capacity test |
| F8 | Money moves only through double-entry postings: wages, purchases and starting balances. Budgets change choices | Ledger property test; budget test |
| F9 | Weekdays and weekends produce different days | 7-day test |
| F10 | The browser shows the district on a debug map with moving travellers and buses, a clock, speed controls, an inspector and follow | Playwright smoke |
| F11 | Headless `run` and `verify` work on the district | CI |

## 2. Required architecture

| # | Requirement | Evidence |
| --- | --- | --- |
| AR1 | Packages `world`, `worldgen`, `facilities`, `economy`, `citizens`, `mobility` and `presentation` exist with the dependency edges of PHASE_1_ARCHITECTURE §5.3. Depcruise is clean, and `worldgen → data` is the only new edge | `pnpm deps`; fixtures |
| AR2 | Cross-domain changes happen only through request ports in request scopes, messages or commands. Read ports and queries are read-only. The audit (`'always'`) reports zero violations across the E2E test | Integration tests |
| AR3 | Every domain store is serialized, hashed and invariant-checked. Restore rebuilds and verifies the world hash | Snapshot tests |
| AR4 | No per-step citizen updates: zero micro steps, and every non-travelling citizen has exactly one pending wake-up | Telemetry; wake-up test |
| AR5 | No domain imports a rendering or browser API. The renderer reads only frames, the map geometry and query results | Depcruise; lint |
| AR6 | Activities, needs, facility types, day templates, prices, wages and decision weights are data. Adding a shop type is data-only, checked by a test that adds a "bakery" type in a test pack without changing code | Fixture test |
| AR7 | Handles are the identifiers. `citizen`, `household`, `account`, `position`, `vehicle` and `facilityState` never free a row | Invariant test |
| AR8 | The world is immutable by encapsulation, and its hash is unchanged at the end of every run. The browser receives a map-geometry copy | World tests; D12, D13 |
| AR9 | ARCHITECTURE.md, ARCHITECTURAL_DECISIONS.md, DEVELOPMENT_ROADMAP.md and the CITIZEN and MOBILITY docs are updated to the implemented design | Docs diff |

## 3. Required test coverage

| # | Requirement |
| --- | --- |
| T1 | Unit tests and the property tests of PHASE_1_VALIDATION §3; ≥ 90% line coverage per new package (Phase 0 rule) |
| T2 | Determinism tests of PHASE_1_VALIDATION §4 green: the PR tier on every PR, the nightly tier on the final commit |
| T3 | The E2E "district day" test (PHASE_1_VALIDATION §5.1) green on 3 seeds; the 7-day test nightly |
| T4 | Snapshot tests of PHASE_1_VALIDATION §7 green, including saves with riders aboard |
| T5 | Browser smoke and the renderer-restart test green |
| T6 | All Phase 0 tests, checks and benchmarks still green (the toy domain remains the kernel fixture) |

## 4. Required performance (M1 Pro reference, gate G1s)

| # | Requirement | Class |
| --- | --- | --- |
| PF1 | `g1s-day-100` ≤ 0.5 s; `g1s-week-100` ≤ 3 s | Mandatory |
| PF2 | Browser, district at 600×: achieved speed ≥ 95% of requested | Mandatory |
| PF3 | Decision p95 ≤ 40 µs; snapshot save and load at district size; main-thread long tasks | Reported |

The numbers are targets [T] from estimates and Phase 0 measurements, and become [M] in the report.
A mandatory miss is reported with a proposed fallback for the owner's decision.

The 1k and 10k gates move to the world-generation phase (D2). The owner's targets (10k citizens at
3.0, 50k long term) are unchanged. They are measured once real larger worlds exist.

---

## 5. Deliberately excluded

The full list, with target phases, is in PHASE_1_ARCHITECTURE §3.2. In short:

- no procedural generation or 1k/10k scale;
- no environment domain or holidays;
- no persistent uids;
- no learned-policy seam, habits or flexible-window planning;
- no capability modules or staffed opening;
- no cars, micro simulation or A*;
- no bus delays, blocks, transfers or walk-time cache;
- no ledger compaction or attendance;
- no world serialization or Three.js;
- no commitments or young children;
- no events or weather;
- no stock or freight;
- no JSON scenario runner.

## 6. Decisions

**Settled before implementation:**

| # | Decision | State |
| --- | --- | --- |
| O2, O3 | NaN canonicalization; reject `-0` in commands | Done (PR 0, merged) |
| ADR-032 | Ports and request scopes | Accepted (#18); contract refined by D12 |
| D1–D12 | Phase 1 scope reduction (ADR-030, 031, 033–037; ADR-017 Phase 1 amendment; scenarios; holidays and staffed opening; PR 1 answers) | Accepted by the owner, 2026-12-24 (#20) |

**Still open:**

| # | Decision | Needed before |
| --- | --- | --- |
| O4 | ADR-001…029: Proposed or Accepted. Phase 1 builds on parts of them as listed in PHASE_1_SCOPE_REVIEW §3 | Not blocking; the owner's choice |
| Q2 | Review cadence: one PR at a time, or parallel reviews (PR 2 with 1; PR 4, 5, 7; PR 12–13 with 8–11) | Not blocking |
| Q5 | Smallest useful synthetic scaling checkpoint beyond the 100-citizen district (D2; VALIDATION §7) | Not a Phase 1 gate; decided once the first complete simulation exists |

Product questions U1–U7 are not needed for Phase 1.

## 7. Summary

1. **What Phase 1 builds.** One living district: about 100 citizens with homes, jobs, school,
   needs, agendas and money. They walk and ride one bus route between capacity-limited facilities
   with opening hours. The simulation is deterministic, saveable, headless and in-browser, shown
   on a 2D debug map with an inspector.
2. **Implementation PRs.** 14 (PR 1–14). PR 0 is merged.
3. **First PR.** PR 1 (ports and request scopes), after its plan is approved.
4. **Biggest technical risk.** Implausible emergent behaviour (R1): synchronized departures,
   everyone at one shop, refusal loops. It is mitigated by:
   - departures that vary with the walk and by chance;
   - softmax variety;
   - the inspector's last-decision view;
   - E2E plausibility assertions;
   - tuning only in data.
5. **What would make the architecture hard to extend:**
   - writes to another domain outside request scopes, or read paths that mutate;
   - a teleport path that bypasses journeys and legs;
   - world types that assume the district's shape;
   - facility or activity types hard-coded in code instead of data;
   - per-tick citizen updates, or several pending events per citizen;
   - visual-only state in the simulation;
   - the economy calling other domains;
   - freeing long-lived rows without first adding persistent identifiers (ADR-033 revisit).
