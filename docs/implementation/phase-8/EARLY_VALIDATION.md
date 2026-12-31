# Early validation in Phase 8

The four objectives of [PHASE_8_PLAN.md](PHASE_8_PLAN.md) §9.1. They test and measure, and prove nothing for the release: Phase 9 proves A9-1 to A9-4 again on its final code. They come in two pull requests, because T1 and T2 wait for the final repairs: first T3 and T4, then T1 and T2.

| # | Objective | State |
| --- | --- | --- |
| T1 | An early run of 90 days | Waits until the repairs of step 4 are final |
| T2 | Counting contacts every night | Waits for the same |
| T3 | A nightly run that can be trusted | Built. The repetition for a missing machine has not been needed yet |
| T4 | 15,000 people on the M1 Pro | Built. The run on the M1 Pro is open |

## T3. The nightly run

**8 of the 15 runs from 2026-12-19 to 2026-12-31 were red. None shows a regression of the simulation.**

| Cause | Runs | What it was | What we do |
| --- | --- | --- | --- |
| Infrastructure | 5: Dec 22, 23, 25 (twice), 29 | GitHub had no macOS machine, and cancelled the job after 15 minutes. It never started | `nightly-again.yml` reports such a job as "not run" and starts it again, at most three times. If it never starts, the run stays red |
| Time limit of a test | Dec 25, 23:22, beside the missing machine | 100,000 runs of the test of the drives took longer than 30 s | Repaired on the same day (`8d8fda3`) |
| Statistical test | 2: Dec 19 and 31 | The chi-square test of the generator `sfc32`: p = 0.99979 (seed 3300110405) and 0.00068 (seed 1330204231) | See below |
| Fault of a benchmark | 1: Dec 26 | The city with 50,000 people could not be created | Repaired in Phase 6. A test on each pull request creates it |

### The statistical test: chance

- **Both seeds fail again with the same numbers, and pass with the next ones.** Each following part of 100 million numbers is inside of the limits.
- **20 other seeds, with 60 parts of 100 million numbers, look as they should:** p is spread evenly from 0 to 1, and no part is outside of the limits.
- **The limits make this happen.** Three generators are tested, and each is outside of 0.001 to 0.999 in 1 of 500 nights. That is one red night in about 170. Two in 15 nights was bad luck (1 in 280).

**The limits stay as they are.** When a value is outside, the test now looks at the next ten parts of the same numbers, a billion more. If one of them is outside too, it fails. A fault of the generator is in all numbers, and chance does not come back. A test shows that a slightly uneven generator still fails. The test is a little weaker only for faults so small that it missed them on most nights before, too.

### The stored baseline: a commit

- **A stored time does not work here.** Seven nights had three kinds of processors, and one of them ran a day of the city a quarter faster than another.
- **So the baseline is a commit,** in `bench-results/ci-ubuntu-latest/baseline.json`, with a reason. Each night both versions run in turns on the same machine, and a metric that is more than 10% slower fails.
- **One comparison alone gives false alarms.** With the same code on both sides, 3 of about 80 values were 10 to 15% slower. So the slower benches run twice more, and only what is too slow each time fails.
- **It finds a slowdown.** A trial made every step of the simulation 20% slower: all three trials failed as they should. On a busy machine a single bench can be missed for a night, so a slowdown just above 10% may take a few nights to show.
- **The city with 50,000 people is measured each night, but not compared:** it takes longer than all others together.

Nothing was made smaller or left out: the same tests, sizes and numbers of runs as before, and all limits.

## T4. 15,000 people

`pnpm bench:reference` has three more benches, `m15-city-<character>`, measured like those with 10,000 people: seed 1, one week, each city in a fresh process. The size is only in the benchmark. No city of the data packs changes.

**On a machine of GitHub** (AMD EPYC 7763, 2026-12-31), for information:

| | Beside | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- | --- |
| Creating the city | 10 s | 1.8 s | 2.0 s | 2.0 s |
| One day | 30 s | 5.4 s | 16.0 s | 5.7 s |
| Slowest hour | 6 s | 1.1 s | 4.2 s | 1.1 s |
| Memory after a week | 250 MB | 146 MB | 165 MB | 150 MB |
| Saving | 1 s | 0.11 s | 0.11 s | 0.12 s |
| Loading | 2 s | 0.44 s | 0.52 s | 0.45 s |
| A wake-up (95%) | 0.04 ms | 0.056 ms | **0.55 ms** | 0.056 ms |
| Planning a day (95%) | 0.05 ms | 0.030 ms | **0.57 ms** | 0.034 ms |
| The rain starts | 50 ms | 52 ms | **201 ms** | 46 ms |

Only creating the city has a target for 15,000 people. The others are the targets for 10,000 people, and for the slowest hour what 600× allows.

**The old town is the slow one.** It has more places than the memory for walking distances can hold (64 MiB), so it calculates many of them again and again. All larger limits hold. The wake-ups, the planning and the start of the rain are far above the limits for 10,000 people. Nothing was optimised. The run on the M1 Pro decides whether this needs the owner's decision.
