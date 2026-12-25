# Phase 1 post-merge audit

**Status:** Phase 1 is complete. Every row of the report is confirmed on the merged commit
`bce05d20f9d5169d9e432876d09512993ce16f25` of `v3-development` (the merge of PR 14, #51), and none is open. Date: 2026-12-25.

The audit repeats the checks, goes through every row of [PHASE_1_REPORT.md](PHASE_1_REPORT.md), and tests whether the tests
would notice a broken city. It was done by the planner of Phase 1, who wrote the plans but none of the code.

## 1. The checks, repeated

In a fresh clone at `bce05d2`, in a cloud container (Intel Xeon, 4 cores, Linux x64) with Node 24.24.0:

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm lint`, `pnpm deps` | Pass; 0 dependency violations |
| `tools/checks` (deliberate violations) | 55 of 55 behave as declared |
| `pnpm test:coverage` | 810 of 810 tests pass. Lines covered: 99.26%; each city package at least 99.2% |
| `verify --determinism --city --hours 168` | Pass: the same process, two other processes, and a save and load on Thursday at noon |
| `verify --determinism --hours 2` (the toy of Phase 0) | Pass. The final state `cb2d7b38` is the one of the Phase 0 audit |
| `pnpm test:e2e` | 10 of 10, with the city's Monday in Chromium equal to Node, minute by minute |
| The four city benches | A day 0.106 s, a week 0.511 s: within the limits here too |

The CI run of the merge commit is green (run 51702836543). No test is skipped.

## 2. The rows of the report

**Every row is confirmed.** How:

- **The tests exist** under the names that the report gives, and pass (§1).
- **AR7:** no domain calls `free`.
- **T1:** the coverage per package is the one in the report.
- **PF1 and PF3:** the numbers of the M1 Pro in the report are those of its file. The file is from commit `b44f11b` with a
  clean working tree and mains power. After that commit, only docs and this file changed.
- **D11, the M1 Pro half:** the world `59587ac4`, the state after the day `00ebf7ca`, after the week `9021e4f2`, and the
  state at Monday 08:10:23.456 `ca9dd4bb` are the same in that file and in my run.
- **PF2:** the 600× on the M1 Pro is what the owner read from the page. The audit cannot repeat it. The test A0-5 passes
  here with the city at 600×.
- **T2 and the other half of D11:** the nightly run on macOS (§3).
- **AR9:** the new sections of the architecture docs say what the code does.

**Would the tests notice?** I broke the city in eight ways, one at a time, and ran the tests of `sim-host` and the four
domains. Each time tests failed, also without counting the test of the committed state hash. That one alone misses
four of the eight (the first four rows), because no bus or place is full on that Monday, and none closes on people at work:

| Broken on purpose | Row | Failing tests besides the state hash |
| --- | --- | --- |
| A place takes one person too many | F6 | 5 |
| People inside do not react when their work or school closes | F6 | 2 |
| The last in the queue boards first | F7 | 1 |
| A bus takes one rider too many | F7 | 6 |
| Nobody takes the bus | F4 | 8 |
| A payment adds a cent | F8 | 50 |
| A citizen keeps an old wake-up | AR4 | 19 |
| A counter that is not saved influences choices | AR3 | 4 |

## 3. The nightly run

- **Before the merge:** the run of 2026-12-24 on `f0f0330` (51685656342) is green in all jobs, macOS included. The code of the
  city and the kernel is the same as now, but the test with the committed state hash came with PR 14.
- **On the merged commit:** run 51706250078 of 2026-12-25 is green in all six jobs. It was started by hand, because the next
  scheduled one was 17 hours away; it runs the same jobs. On macOS (ARM), all 790 unit tests and all 20 long property tests pass.
  The unit tests include the one of the committed state after day 1, `00ebf7ca`.

## 4. What stays open, and does not block Phase 1

- **The speed of the benchmark:** the city runs 2 to 3 times slower in it than alone, and the cause is not known (report §4).
  It is worth a look before the larger cities of Phase 2, because their limits are measured the same way.
- **One wake-up of a citizen** misses its target of 40 µs (276 µs for 95% of them on the M1 Pro). It is no limit.
- **`advance-sparse`** is 14% slower on the M1 Pro than in Phase 0, and far below its limit. The cause was not examined
  (report §4).
- **Larger cities:** nothing says yet how fast 1,000 or 10,000 people are (Q5).
- **The nightly benchmark** compares with nothing, because no baseline is committed (open question Q4).
- **The random number battery** failed once on 2026-12-19. The cause was never examined (D9, Q3 of the status page). It is
  green in the latest run.
- **ADR-001 to ADR-029** are still Proposed (Q1).

## 5. The tag

The roadmap cuts a tag at each milestone. The proposal is `v3.0.0-alpha.1` on the merge commit of this audit. The owner
creates it, as for Phase 0, because cloud sessions may only push their own branches.
