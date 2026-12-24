# Phase 1 implementation status

**As of:** 2026-12-24, `v3-development` at `5be6f3f`. This file replaces the issue-based report
(#16). It is updated by pull request whenever the status changes. It records facts checked in the
repository, on GitHub and in CI. Decisions belong to the owner, and technical acceptance belongs to
the Technical Director.

**Summary:**

- M0 (PR 0) is complete and merged.
- ADR-032 was accepted by the owner on 2026-12-24. All other ADRs remain Proposed.
- A scope reduction is under review: PR 1 to PR 14 replace PR 1 to PR 17
  ([PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md)).
- No Phase 1 domain code exists. PR 1 waits for the owner's scope decisions and a resubmitted
  plan.

## 1. Version and commit

| Ref | Commit | Holds |
| --- | --- | --- |
| `v3-development` (default branch) | `5be6f3f` (2026-12-24) | Phase 0, the Phase 1 planning docs (#14), PR 0 (#15), this status file (#17) and the ADR-032 acceptance (#18) |
| Tag `v3.0.0-alpha.0` | `e5be25c` | Phase 0 and its post-merge audit (#13) |
| Tag `v2.0-final`, branch `archive/v2` | `dec6385` | Version 2, archived |

There is no version field in `package.json`; tags carry the version. There are no other open pull
requests.

## 2. Implementation status

| Area | Where | Status |
| --- | --- | --- |
| Kernel: time, ids, collections, keyed RNG, dmath, SoA stores, state hash, ownership audit, scheduler, messages, commands, snapshots | `packages/kernel` | Implemented and tested |
| PR 0: canonical NaN in f64 hashing and snapshots; `-0` rejected in `checkCommand` | `packages/kernel`, `packages/protocol` | Implemented, tested and merged (#15) |
| Contracts, data packs, client/worker protocol | `packages/contracts`, `packages/data`, `packages/protocol` | Implemented and tested |
| Simulation host, worker host and client, save/load | `packages/sim-host` | Implemented and tested |
| Toy domain, synthetic stores, integration tests | `packages/testkit` | Implemented and tested (test-only) |
| Headless CLI and browser shell | `apps/headless`, `apps/web` | Implemented and tested |
| Benchmarks, determinism tools, guard-rail fixtures, lint and dependency rules | `tools/*` | Implemented and tested |
| Phase 1 domains: `world`, `worldgen`, `environment`, `facilities`, `economy`, `citizens`, `mobility`, `presentation` | not yet created | Planned, not implemented |
| ADR-001 to ADR-037 | `docs/architecture`, `docs/implementation/phase-1` | ADR-032 Accepted; all others Proposed |

**Evidence:**

- `pnpm test` at `938f0ff`: 519/519 passed, run in the cloud environment on 2026-12-24.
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
| 1 | M1 Host contract | Ports and request scopes under the ownership audit (ADR-032) | 0 | On hold: PR 1 plan (#19) closed pending the scope review; resubmitted after the owner's decisions |
| 2 | M2 World | `world` types, pedestrian CSR graph, validation, hash | none | Planned, not implemented |
| 3 | M2 World | `worldgen` district builder, `packs/core` v0, host world lifecycle | 1, 2 | Planned, not implemented |
| 4 | M3 Places and money | `facilities` (data-defined types) | 3 | Planned, not implemented |
| 5 | M3 Places and money | `economy` core | 3 | Planned, not implemented |
| 6 | M4 People | `citizens`: stores, household synthesis, hiring | 4, 5 | Planned, not implemented |
| 7 | M5 Walking | `mobility`: walking journeys and legs | 4 | Planned, not implemented |
| 8 | M6 First living day | `citizens`: needs, one wake-up, agenda | 6, 7 | Planned, not implemented |
| 9 | M6 First living day | `citizens`: utility, HFSM, purchases; day on foot | 8 | Planned, not implemented |
| 10 | M7 Bus | `mobility`: one bus route | 9 | Planned, not implemented |
| 11 | M7 Bus | `citizens`: mode choice; E2E district day | 10 | Planned, not implemented |
| 12 | M8 Visibility | Frame schema 2, map geometry, inspector queries | 7 | Planned, not implemented |
| 13 | M8 Visibility | `presentation` debug map, inspector, follow | 12 | Planned, not implemented |
| 14 | M9 Validation | District determinism CI, `g1s`, Phase 1 report | 11, 13 | Planned, not implemented |

## 4. Next step

The PR breakdown above is the **proposed revision** in
[PHASE_1_SCOPE_REVIEW.md](PHASE_1_SCOPE_REVIEW.md) and [PHASE_1_PLAN.md](PHASE_1_PLAN.md) (14
implementation PRs instead of 17). It is under review and not yet decided.

1. **Technical Director:** review the scope revision.
2. **Owner:** decide D1–D12 (review §7). ADR-032 stays Accepted. Every other ADR stays Proposed
   until the owner decides.
3. **Claude:**
   - update the remaining Phase 1 documents to the decisions;
   - resubmit the PR 1 implementation plan for review;
   - write no code before that plan is approved.

## 5. Discrepancies between docs, code and CI

| # | Discrepancy | Evidence | Resolution |
| --- | --- | --- | --- |
| D1 | Only ADR-032 is recorded as Accepted; the remaining ADRs are still Proposed, although the owner has approved the Phase 1 architecture direction | `ARCHITECTURAL_DECISIONS.md`; `PHASE_1_DECISIONS.md`; `README.md` in this folder | Other ADRs require their own explicit owner decisions |
| D2 | The roadmap's Phase 1 is world generation; ADR-030 re-sequences it | `DEVELOPMENT_ROADMAP.md`; ADR-030 | Roadmap update once ADR-030 is accepted |
| D3 | `WORLD_GENERATION.md` says worldgen depends on `data`; the dependency rules forbid it | `.dependency-cruiser.cjs` (`worldgen: ['world', 'kernel']`) | ADR-031, PR 3 |
| D4 | ARCHITECTURE §6 gives domains ports; the implemented `DomainModule` has none, and the audit treats a synchronous cross-domain request as a violation | `packages/sim-host/src/domain.ts`; `packages/kernel/src/store/audit.ts` | ADR-032, PR 1 |
| D5 | No world lifecycle: snapshots save `worldHash: 0` and restore refuses any other value | `packages/sim-host/src/simulation.ts` | ADR-031, PR 3 |
| D6 | Client queries are a fixed host list | `WORKER_QUERY_KINDS` in `packages/sim-host/src/worker-host.ts` | ADR-036, PR 4 |
| D7 | A frame comment says entity sections arrive in Phase 3+; the plan brings them in PR 14 | `packages/protocol/src/frame.ts` | Updated in PR 14 |
| D8 | The nightly job titled "+10% relative gate" does not gate: no CI baseline is committed, so the comparison passes with a notice | `bench-results/ci-ubuntu-latest/` holds only `.gitkeep`; `.github/workflows/nightly.yml` | Owner follow-ups O6 and O5 |
| D9 | The nightly RNG battery failed once on `65b97cf`: sfc32 chi-square p = 0.99979 against an upper limit of 0.999 | Nightly run of 2026-12-19, seed 3300110405 | Not investigated; may be the test's expected false-alarm rate. The seed reproduces it |
| D10 | The nightly macOS property-test job was cancelled on 2026-12-22 and 2026-12-23 without running any step | Nightly runs of those dates | Appears runner-side; not investigated |

PR 0 resolved Phase 0 clarification F11 (`-0` in commands) for the kernel; the historical text in
`PHASE_0_PLAN.md` §9.3 is left as written. The post-merge audit's "tag does not exist" was true when
written; the owner created `v3.0.0-alpha.0` afterwards.

## 6. Open questions

| # | Question | Decides | Blocks |
| --- | --- | --- | --- |
| Q1 | ADR-032 accepted? Broader ADR acceptance? | Owner | Settled: ADR-032 accepted; broader acceptance remains open and does not block PR 1 |
| Q2 | Review cadence: one PR at a time, or parallel reviews for PR 2, PR 5 to 7 and PR 14 to 15? | Owner | Sequencing only |
| Q3 | Investigate the RNG battery failure (D9) as a separate small PR, or accept it as a known nightly risk? | Technical Director | Nothing in Phase 1 directly |
| Q4 | Commit the first CI-runner benchmark baseline (D8, O6), and mark ungated nights (O5)? | Owner | Nightly regression detection |

Settled since the issue report: PR 0's M1 Pro gate (met) and its interface changes (reviewed, no
blocker). Technical communication goes through pull requests, not issue comments.

Product questions U1 to U7 stay open; Phase 1 does not need them.
