# PR 14 implementation plan: checks, speed and the report (M9)

**Status:** in review. The code starts when this plan is reviewed and merged.

**Spec:** PHASE_1_PLAN M9, §5 and PR table row 14; PHASE_1_VALIDATION §4 and §7; PHASE_1_COMPLETION.

**Written against** `v3-development` at `7961bf1`, before PR 13 is merged. It is checked against PR 13 before it merges.

## 1. Goal

Show that Phase 1 is complete: the city gives the same result everywhere, it is fast enough on the M1 Pro, and every
requirement of PHASE_1_COMPLETION has its evidence in one report. The city itself does not change.

## 2. Where the time goes

Measured in the cloud container for this plan, with 100 people:

| What | Time |
| --- | --- |
| One game day | about 0.1 s |
| One game week | about 0.6 s |
| One wake-up of a citizen, with everything it causes at once | half of them within 10 µs, 95% within about 0.1 ms |
| Saving / loading (37 KB) | about 1 ms / 4 ms |
| 27 hours with the ownership audit after every call | 0.3 s, or 1.7 s with coverage |

So the checks that were planned for the night can run on every PR, and no nightly job is added.

## 3. The code

**One way to load the city.** `sim-host` exports `loadCity(packText, seed)`, which loads the `core` pack and returns
the config, the modules and the pack for a run. The page, the command line, the Chromium check and the benchmark use
it. If PR 13 already has it, nothing is left to do here.

**The command line.** `run`, `verify` and `probe` get the option `--city`. It reads
`packs/core/pack.json` and runs the city instead of the toy, with the same `--seed`, duration, `--invariants` and
`--inject`. The options that only make sense for the toy (`--agents`, `--no-micro`, `--synthetic-rows`) and `--log` are
refused together with it. `determinism-diff` needs no change, because it calls `probe` with the options in the record.

**CI, on every PR.** One new step: `verify --determinism --city --hours 168`. It compares a week in the same process, in
two other processes, and after a save and load on Thursday at noon.

**Chromium, on every PR.** The harness can run the city too. One new test compares every minute of a game day in the
worker with Node, with the `compare()` that exists.

**The benchmark.** Four benches join the suite that exists, `g0`, and its smoke run:

| Bench | Measures | Limit on the M1 Pro |
| --- | --- | --- |
| `g1s-day-100` | one game day | 0.5 s |
| `g1s-week-100` | seven game days | 3 s |
| `g1s-snapshot-100` | saving and loading on Monday at 08:10:23.456 | none, reported |
| `g1s-decision` | every wake-up of a citizen in a week, p50 and p95 | none; the target of 40 µs is reported |

`g1s-decision` wraps the event handler of `citizens` in the benchmark, as `--inject` does it, so the city has no
measuring code. It counts more than the choice alone, because deciding and setting off happen in one call. So it may
miss the 40 µs, which is no gate.

The city benches use seed 1, so the file from the M1 Pro has the same state hash after a day as test 1 of §4. The world
hash is one of the facts of `g1s-day-100`.

The two limits join the list of gates. So `pnpm bench:reference` stays one command that writes one file, and the
nightly benchmark includes the city. The text of `bench:reference` says to hand the file to the PR that asks for it, no
longer to "PR J".

## 4. Tests

1. **One audited Monday,** in `living-day.test.ts`: the whole district with the ownership audit after every call. It has
   no violation and no micro step, the world still has its hash, and the state hash at midnight equals a number written in
   the test (today `00ebf7ca` for seed 1). It replaces the audit test with 13 people. The nightly job that runs the unit
   tests on macOS then checks an ARM processor too.
2. **`--city`,** in the tests of the command line: a short `verify` passes, `--inject` makes `run` differ and
   `determinism-diff` names the column, and a toy option is refused.
3. **The Chromium day** of §3.
4. **The benches** appear in the smoke run, and their gates are evaluated.
5. **Two more checks in tests that exist,** because two promises have no evidence yet:
   - the café closed at lunch, in `living-day.test.ts`: a replay of the command log gives the same minute hashes (D4 with
     real citizens);
   - the week in `daily-life.test.ts`: every household with a job ends between half and twice its savings.

A change of the city's behaviour changes the number of test 1 on purpose. The PR that does it says so.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 5. The report

`docs/implementation/PHASE_1_REPORT.md` has:

- one table with every row of PHASE_1_COMPLETION §§1–4, and next to each the test, the CI run or the number that proves
  it. A row without evidence is called open, not passed;
- the numbers of the M1 Pro and of the container;
- what Phase 1 left out against its first plan, by linking to the plans, and the known limits.

**The architecture docs (AR9)** describe the whole 3.0 design, so they are not rewritten:

- `CITIZEN_SYSTEM.md` and `MOBILITY_SYSTEM.md` each get a short section "What Phase 1 built": what works, what is simpler
  than in the rest of the document, and links to the Phase 1 docs;
- `ARCHITECTURE.md` says which packages exist after Phase 1;
- `ARCHITECTURAL_DECISIONS.md` lists ADR-030, 031 and 033–037 with their status and a link, instead of copies;
- `DEVELOPMENT_ROADMAP.md` marks Phase 1 as built, and links to the report;
- `PERFORMANCE_STRATEGY.md` §12.1 gets the measured numbers.

## 6. The order at the end

1. The code and the report are ready, with the container's numbers, and reviewed.
2. The owner runs `pnpm bench:reference` on the M1 Pro at that commit, and opens the page at 600× for one minute and
   reads the achieved speed. The PR gives the exact commands.
3. The builder adds the file and the numbers to the report. The state hashes in the file must equal those of the
   container, which proves the same day and week on both processors.
4. The reviewer checks every row of the report, and the PR is merged.
5. **The audit after the merge,** like Phase 0's, is a separate docs PR by the planner, who wrote none of the code:
   `docs/implementation/PHASE_1_POST_MERGE_AUDIT.md`. It repeats the checks on the merged commit, reads the first nightly
   run on it, and checks every row of the report again. Phase 1 is complete when it finds nothing open.
   A nightly job that never got a machine is run again, and a failure of the random number battery is judged on its own
   (D9 and D10 of the status page), so chance does not block the audit.

If a limit is missed on the M1 Pro, the owner decides what to do.

## 7. Corrections to the approved docs

Made in the same PR as this plan. On 2026-12-24 the owner decided to keep the audit after the merge and the timing of
single decisions, so both stay as approved.

| Was | Now | Why |
| --- | --- | --- |
| The district nightly for 7 days in two processes, and in Chromium for a day | On every PR | They take seconds |
| A suite `g1s` | Four benches in the suite that exists | One command and one file for the owner |
| D5, paced against headless | Covered by the Chromium day | The worker cuts the day into slices by wall time, and Node runs it in one go |
| P7 and §6: saves of the city at random instants, inside a boarding pass and inside a cascade | Saves at chosen busy moments; random ones for the toy | A save is only possible between two instants, so never inside one. The random test of Phase 0 covers the mechanism |
| P6, wake-ups under random event sequences | Checked every minute in the week, with closed places and with full buses | No such property test exists, and these runs cover it |
| AR7: an invariant test for every table that never frees a row | An invariant for `citizen` and `household`, and a search that no domain calls `free` | Nothing in Phase 1 frees a row |
| §6: a golden list of the columns of every store | The state hash of test 1 | It changes when a column is added or removed |

## 8. Not included

A test in CI on the M1 Pro, a baseline for the CI runners (open question Q4), larger cities (Q5), and any change of the
city or the map.
