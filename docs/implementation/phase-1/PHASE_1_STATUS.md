# Phase 1 implementation status

**As of:** 2026-12-24, `v3-development` at `938f0ff`. This file replaces the issue-based report
(#16). It is updated by pull request whenever the status changes. It records facts checked in the
repository, on GitHub and in CI. Decisions belong to the owner, and technical acceptance belongs to
the Technical Director.

**Summary:** M0 (PR 0) is complete and merged. M1 to M10 (PR 1 to PR 17) are planned and not
implemented. PR 1 is blocked until the owner records a decision on ADR-032 in the repository.

## 1. Version and commit

| Ref | Commit | Holds |
| --- | --- | --- |
| `v3-development` (default branch) | `938f0ff` (2026-12-24) | Phase 0, the Phase 1 planning docs (#14) and PR 0 (#15) |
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
| ADR-001 to ADR-037 | `docs/architecture`, `docs/implementation/phase-1` | Proposed; none is recorded as Accepted |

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
| 1 | M1 Host contract | Ports and request scopes under the ownership audit (ADR-032) | 0 | Blocked: owner decision on ADR-032, then a plan for review |
| 2 | M2 World | `world` types, CSR graphs, indexes, validation, hash, serialization | none | Planned, not implemented |
| 3 | M2 World | `worldgen` district builder, `packs/core` v0, world lifecycle, `inspect --world` | 1, 2 | Planned, not implemented |
| 4 | M3 Inspection and scenarios | Domain query registry, headless `scenario` runner | 3 | Planned, not implemented |
| 5 | M4 Places and money | `environment` | 4 | Planned, not implemented |
| 6 | M4 Places and money | `facilities` | 4 | Planned, not implemented |
| 7 | M4 Places and money | `economy` core | 4 | Planned, not implemented |
| 8 | M5 People | `citizens`: stores, uids, synthesis, hiring | 6, 7 | Planned, not implemented |
| 9 | M6 Walking | `mobility`: walking journeys and legs | 8 | Planned, not implemented |
| 10 | M7 First living day | `citizens`: needs, activities, agenda planner | 9 | Planned, not implemented |
| 11 | M7 First living day | `citizens`: policy seam, utility, HFSM, traces | 10 | Planned, not implemented |
| 12 | M8 Bus | `mobility`: bus operations and legs | 11 | Planned, not implemented |
| 13 | M8 Bus | `citizens`: mode choice; end-to-end district day | 12 | Planned, not implemented |
| 14 | M9 Visibility | Frame schema 2, static world transfer | 9 | Planned, not implemented |
| 15 | M9 Visibility | `presentation` debug map, inspector, follow | 14 | Planned, not implemented |
| 16 | M10 Validation and performance | Determinism tooling and CI tiers on the district | 13, 15 | Planned, not implemented |
| 17 | M10 Validation and performance | `g1s` benchmarks, M1 Pro reference, Phase 1 report | 16 | Planned, not implemented |

## 4. Next step

1. **Owner:** record the decision on ADR-032 in the repository. The Technical Director's position
   (#15) is that PR 1 may not start before this, because the ADRs still say Proposed. Possible
   forms of the record:
    - a docs PR that marks ADR-032 Accepted;
    - a docs PR that marks ADR-030 to ADR-037 Accepted, together with the ADR-001 to ADR-029
      set Phase 1 builds on (owner decision O4 in `PHASE_1_COMPLETION.md` §8).

   I can prepare that docs PR once the owner states the decision. I will not mark any ADR as
   Accepted without it.
2. **Claude:** submit the PR 1 implementation plan as a pull request for review, then wait for
   approval before writing code.
3. **Technical Director:** review the plan.

## 5. Discrepancies between docs, code and CI

| # | Discrepancy | Evidence | Resolution |
| --- | --- | --- | --- |
| D1 | No ADR is recorded as Accepted; the owner has called the Phase 1 architecture approved | `ARCHITECTURAL_DECISIONS.md`; `PHASE_1_DECISIONS.md`; `README.md` in this folder | Owner decision recorded by PR (§4) |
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
| Q1 | ADR-032 (and, if the owner wishes, ADR-030 to ADR-037 and the base ADRs): Accepted? | Owner | PR 1 onward |
| Q2 | Review cadence: one PR at a time, or parallel reviews for PR 2, PR 5 to 7 and PR 14 to 15? | Owner | Sequencing only |
| Q3 | Investigate the RNG battery failure (D9) as a separate small PR, or accept it as a known nightly risk? | Technical Director | Nothing in Phase 1 directly |
| Q4 | Commit the first CI-runner benchmark baseline (D8, O6), and mark ungated nights (O5)? | Owner | Nightly regression detection |

Settled since the issue report: PR 0's M1 Pro gate (met) and its interface changes (reviewed, no
blocker). Technical communication goes through pull requests, not issue comments.

Product questions U1 to U7 stay open; Phase 1 does not need them.
