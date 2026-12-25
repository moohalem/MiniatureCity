# Phase 1 implementation status

**As of:** 2026-12-24, `v3-development` at `f0f0330`. This file replaces the issue-based report
(#16). It is updated by pull request whenever the status changes. It records facts checked in the
repository, on GitHub and in CI. Decisions belong to the owner, and technical acceptance belongs to
the Technical Director.

**Summary:**

- M0 (PR 0) is complete and merged.
- The owner accepted ADR-032 (#18) and the Phase 1 scope reduction D1–D12 (#20) on 2026-12-24.
  The plan is now PR 1–14.
- ADR statuses are in `PHASE_1_DECISIONS.md`. ADR-001…029 remain Proposed.
- PR 1 (ports and request scopes) is merged (#23). PR 2
  (`world`) is merged (#26). PR 3 (district and host world) is merged (#28). PR 4
  (`facilities`, the first city domain) is merged (#30). PR 5
  (`economy`) is merged (#33). PR 6 (`citizens`) is merged (#36).
  PR 7 (`mobility`, walking) is merged (#38). PR 8 (`citizens`: a daily plan and hunger) is merged (#40).
  PR 9 (the first living day on foot) is merged (#42). PR 10 (one bus route) is merged (#44).
  PR 11 (citizens take the bus) is merged (#45). PR 12 (what the browser can ask) is
  merged (#48). PR 13 (the map in the browser) is merged
  (#50). The PR 14 plan (checks, speed and the report) is merged (#49), and its code is implemented and in review.

## 1. Version and commit

| Ref | Commit | Holds |
| --- | --- | --- |
| `v3-development` (default branch) | `f0f0330` (2026-12-24) | Phase 0, the Phase 1 planning docs (#14), PR 0 (#15), this status file (#17), the ADR-032 acceptance (#18), the ADR review and scope reduction (#20), the docs sync (#21), the PR 1 plan (#22), PR 1 (#23), a snapshot test fix (#24), the PR 2 plan (#25), PR 2 (#26), the PR 3 plan (#27), PR 3 (#28), the PR 4 plan (#29), PR 4 (#30), the PR 5 plan (#31), the Phase 2 roadmap update (#32), PR 5 (#33), the PR 6 plan (#34), PR 6 (#36), the PR 7 plan (#35), PR 7 (#38), the PR 8 plan (#37), PR 8 (#40), the PR 9 plan (#39), PR 9 (#42), the PR 10 plan (#41), PR 10 (#44), the PR 11 plan (#43), PR 11 (#45), the PR 12 plan (#46), PR 12 (#48), the PR 13 plan (#47), PR 13 (#50) and the PR 14 plan (#49) |
| Tag `v3.0.0-alpha.0` | `e5be25c` | Phase 0 and its post-merge audit (#13) |
| Tag `v2.0-final`, branch `archive/v2` | `dec6385` | Version 2, archived |

There is no version field in `package.json`; tags carry the version. Open pull requests are not
listed here; GitHub is the source for them.

## 2. Implementation status

| Area | Where | Status |
| --- | --- | --- |
| Kernel: time, ids, collections, keyed RNG, dmath, SoA stores, state hash, ownership audit, scheduler, messages, commands, snapshots | `packages/kernel` | Implemented and tested |
| PR 0: canonical NaN in f64 hashing and snapshots; `-0` rejected in `checkCommand` | `packages/kernel`, `packages/protocol` | Implemented, tested and merged (#15) |
| PR 1: ports, request scopes, read-only context, audited `init` | `packages/kernel`, `packages/sim-host`, `packages/testkit` | Implemented, tested and merged (#23) |
| Contracts, data packs, client/worker protocol | `packages/contracts`, `packages/data`, `packages/protocol` | Implemented and tested |
| Simulation host, worker host and client, save/load | `packages/sim-host` | Implemented and tested |
| Toy domain, synthetic stores, integration tests | `packages/testkit` | Implemented and tested (test-only) |
| Headless CLI and browser page | `apps/headless`, `apps/web` | Implemented and tested |
| Benchmarks, determinism tools, guard-rail fixtures, lint and dependency rules | `tools/*` | Implemented and tested |
| PR 2: immutable world, validation, hash | `packages/world` | Implemented, tested and merged (#26) |
| PR 3: district builder, facility type schema, `core` pack, world lifecycle | `packages/worldgen`, `packages/facilities`, `packs/core`, `packages/sim-host` | Implemented, tested and merged (#28) |
| PR 4: opening hours, occupancy, admission; domain contract moved to `contracts` | `packages/facilities`, `packages/contracts`, `packages/sim-host`, `packs/core` | Implemented, tested and merged (#30) |
| PR 5: accounts, ledger, jobs, weekly wages, purchases | `packages/economy`, `packages/sim-host`, `packs/core` | Implemented, tested and merged (#33) |
| PR 6: households, homes, school seats, jobs | `packages/citizens`, `packages/sim-host`, `packs/core` | Implemented, tested and merged (#36) |
| PR 7: walking routes, journeys, arriving and entering | `packages/mobility`, `packages/facilities`, `packages/sim-host` | Implemented, tested and merged (#38) |
| PR 8: hunger, one wake-up, daily plan | `packages/citizens`, `packages/sim-host`, `packs/core` | Implemented, tested and merged (#40) |
| PR 9: going out, choices, purchases | `packages/citizens`, `packages/sim-host`, `packs/core` | Implemented, tested and merged (#42) |
| PR 10: timetable, bus rides, full buses | `packages/mobility`, `packages/sim-host`, `packs/core` | Implemented, tested and merged (#44) |
| PR 11: citizens take the bus | `packages/citizens`, `packages/sim-host` | Implemented, tested and merged (#45) |
| PR 12: questions for the map and the inspector | `packages/sim-host`, `packages/mobility`, `packages/citizens` | Implemented, tested and merged (#48) |
| PR 13: the city in the browser: map and inspector | `apps/web`, `packages/sim-host` | Implemented, tested and merged (#50) |
| PR 14: `--city`, a day in Chromium, the benches of the city, the report | `apps/headless`, `tools/bench`, `tools/chrome-determinism`, `docs` | Implemented and tested; in review |
| `environment` and `presentation` | not created | Not built in Phase 1 (D1, D11; ADR-036) |
| ADR-001 to ADR-037 | `docs/architecture`, `docs/implementation/phase-1` | ADR-032 Accepted; ADR-030, 031, 034–037 Accepted (revised, D1–D12); ADR-033 withdrawn for Phase 1; ADR-017 amended for Phase 1; ADR-001…029 Proposed |

**Evidence:**

- `pnpm test` at `938f0ff`: 519/519 passed, run in the cloud environment on 2026-12-24.
- PR 1 branch: `pnpm test:coverage` 569/569 passed (50 new; a randomised snapshot
  test that could fail for some seeds was fixed in #24), plus lint, dependency rules, 49 guard-rail
  fixtures, 7 browser tests and `verify --determinism --hours 2`, in the cloud environment on 2026-12-24.
- Post-merge CI on `938f0ff`: passed (run #49).
- PR 0 on the M1 Pro (owner, 2026-12-24, 5 invocations per commit, base `65b97cf` against `402329f`):
  - `hash-50k` went from 15.05 to 12.80 ms (−14.95%);
  - all `snapshot-50k` metrics were within ±0.2%;
  - `stateHash` was `8bc909f0` on both commits;
  - so the M0 gate is met.

  Details are in #15.

## 3. Milestones and PRs

| PR | Milestone | Scope | Depends on | Status |
| --- | --- | --- | --- | --- |
| 0 | M0 Kernel hardening | Canonical NaN; reject `-0` in commands | none | Merged (#15) |
| 1 | M1 Host contract | Ports and request scopes under the ownership audit (ADR-032, D12 contract) | 0 | Merged (#23) |
| 2 | M2 World | `world` types, pedestrian CSR graph, validation, hash | none | Merged (#26) |
| 3 | M2 World | `worldgen` district builder, `packs/core` v0, host world lifecycle | 1, 2 | Merged (#28) |
| 4 | M3 Places and money | `facilities` (data-defined types) | 3 | Merged (#30) |
| 5 | M3 Places and money | `economy` core | 3 | Merged (#33) |
| 6 | M4 People | `citizens`: stores, household synthesis, hiring | 4, 5 | Merged (#36) |
| 7 | M5 Walking | `mobility`: walking journeys and legs | 4 | Merged (#38) |
| 8 | M6 First living day | `citizens`: hunger, one wake-up, daily plan | 6, 7 | Merged (#40) |
| 9 | M6 First living day | `citizens`: choices, purchases; day on foot | 8 | Merged (#42) |
| 10 | M7 Bus | `mobility`: one bus route | 9 | Merged (#44) |
| 11 | M7 Bus | `citizens`: mode choice; E2E district day | 10 | Merged (#45) |
| 12 | M8 Visibility | Questions for the map and the inspector | 10 | Merged (#48) |
| 13 | M8 Visibility | The city in the browser: map, inspector, follow | 12 | Merged (#50) |
| 14 | M9 Validation | District determinism CI, `g1s`, Phase 1 report | 11, 13 | Implemented, in review ([PR_14_PLAN.md](PR_14_PLAN.md)) |

## 4. Next step

1. **Technical Director:** check the numbers of the M1 Pro in [the Phase 1 report](../PHASE_1_REPORT.md), then PR 14 is
   merged. After the merge comes the audit (PR_14_PLAN §6).
2. **Owner:** nothing is waiting. The run on the M1 Pro is done, and all limits are met. On 2026-12-24 the owner gave the go for the code of the remaining Phase 1 PRs, each
   after its plan is reviewed and merged. Changes of design or scope still go to the owner.

## 5. Discrepancies between docs, code and CI

| # | Discrepancy | Evidence | Resolution |
| --- | --- | --- | --- |
| D1 | ADR-001…029 are still Proposed, although Phase 1 builds on parts of them | `ARCHITECTURAL_DECISIONS.md` | Owner decision O4; not blocking |
| D2 | The roadmap's Phase 1 is world generation; ADR-030 re-sequences it | `DEVELOPMENT_ROADMAP.md`; ADR-030 | Resolved by #32 (ADR-030) |
| D3 | `WORLD_GENERATION.md` says worldgen depends on `data`; the dependency rules forbid it | `.dependency-cruiser.cjs` | Resolved by PR 3 (ADR-031) |
| D4 | ARCHITECTURE §6 gives domains ports; the implemented `DomainModule` has none, and the audit treats a synchronous cross-domain request as a violation | `packages/sim-host/src/domain.ts`; `packages/kernel/src/store/audit.ts` | Resolved by PR 1 (ADR-032, #23) |
| D5 | No world lifecycle: snapshots save `worldHash: 0` and restore refuses any other value | `packages/sim-host/src/simulation.ts` | Resolved by PR 3 (ADR-031) |
| D6 | Client queries are a fixed host list | `WORKER_QUERY_KINDS` in `packages/sim-host/src/worker-host.ts` | Resolved by PR 12 (ADR-036) |
| D7 | A frame comment says entity sections arrive in Phase 3+; the plan brought them in PR 12 | `packages/protocol/src/frame.ts` | The PR 12 plan leaves them out of Phase 1, so the comment is right |
| D8 | The nightly job titled "+10% relative gate" does not gate: no CI baseline is committed, so the comparison passes with a notice | `bench-results/ci-ubuntu-latest/` holds only `.gitkeep`; `.github/workflows/nightly.yml` | Owner follow-ups O6 and O5 |
| D9 | The nightly RNG battery failed once on `65b97cf`: sfc32 chi-square p = 0.99979 against an upper limit of 0.999 | Nightly run of 2026-12-19, seed 3300110405 | Not investigated; may be the test's expected false-alarm rate. The seed reproduces it |
| D10 | The nightly macOS property-test job was cancelled on 2026-12-22 and 2026-12-23 without running any step | Nightly runs of those dates | Appears runner-side; not investigated |

PR 0 resolved Phase 0 clarification F11 (`-0` in commands) for the kernel; the historical text in
`PHASE_0_PLAN.md` §9.3 is left as written. The post-merge audit's "tag does not exist" was true when
written; the owner created `v3.0.0-alpha.0` afterwards.

## 6. Open questions

| # | Question | Decides | Blocks |
| --- | --- | --- | --- |
| Q1 | Accept ADR-001…029 (O4)? | Owner | Nothing (ADR-032 and the Phase 1 scope are settled) |
| Q2 | Review cadence: one PR at a time, or parallel reviews (PR 2 with 1; PR 4, 5, 7; PR 12–13 with 8–11)? | Owner | Sequencing only |
| Q3 | Investigate the RNG battery failure (D9) as a separate small PR, or accept it as a known nightly risk? | Technical Director | Nothing in Phase 1 directly |
| Q4 | Commit the first CI-runner benchmark baseline (D8, O6), and mark ungated nights (O5)? | Owner | Nightly regression detection |
| Q5 | Which larger synthetic scaling checkpoint, if any, to run beyond the 100-citizen district (D2) | Technical Director, then owner | Nothing in Phase 1; decided once the first complete simulation exists |

Settled since the issue report: PR 0's M1 Pro gate (met) and its interface changes (reviewed, no
blocker). Technical communication goes through pull requests, not issue comments.

Product questions U1 to U7 stay open; Phase 1 does not need them.
