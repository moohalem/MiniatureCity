# Early validation in Phase 8

The four objectives of [PHASE_8_PLAN.md](PHASE_8_PLAN.md) §9.1. They test and measure, and prove nothing for the release: Phase 9 proves A9-1 to A9-4 again on its final code. They came in two pull requests: first T3 and T4 (PR 121), then T1 and T2, on the final repairs of step 4.

| # | Objective | State |
| --- | --- | --- |
| T1 | An early run of 90 days | Built. The first run on GitHub meets every number |
| T2 | Counting contacts every night | Built. The first count misses six goals. The owner accepted these misses for Phase 8 only, and the goals stay |
| T3 | A nightly run that can be trusted | Built. The repetition for a missing machine has not been needed yet |
| T4 | 15,000 people on the M1 Pro | Built and measured. The one target for 15,000 people holds. The old town misses three limits that count for 10,000 people |

## T1. 90 days

`CITIES=grid-city SEED=1 pnpm test:ninety-days` (`packages/sim-host/test/ninety-days.test.ts`). GitHub runs it once a week, in the night before Saturday, with each city on a machine of its own.

- **The city:** each of the three large cities with 10,000 people and seed 1, for 90 days with random events. All invariants are checked every hour, and the first broken one ends the run.
- **Three runs:** one without a break, one that is saved on day 45 at 08:00, loaded and goes on to day 90, and a second one from the start. All must have the same state **in each hour**, and the same numbers on each day.
- **If something fails,** the message names the city, the seed, the day and minute, the broken rule and the command to run it again. If two runs differ, it searches for the first minute in which they do, and for the part of the simulation. Both were tried with a fault put in on purpose.
- **The numbers of scenario 7** are printed beside their limits. A missed one is a warning and not a failure, because this is an early look.

**The first run** (GitHub, 2026-12-31, commit c4f4260, 16 to 25 minutes for each city): **no invariant broken in 90 days, and all three runs of each city are the same in all 2,160 hours.** Every number is inside its limit:

| | Limit | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- | --- |
| People who still have their job | all 6,000 | 6,000 | 6,000 | 6,000 |
| Pupils at school at 11:00, the worst school day | 97% | 100% | 100% | 100% |
| Median balance of a household, on days 12 and 89 | grows or stays | 561 and 574 | 561 and 572 | 570 and 593 |
| Bills that stayed unpaid, the worst week | 1% | 0.0% | 0.0% | 0.0% |
| Companies that needed money, the worst week | none of 4 | 0 | 0 | 0 |
| Buses and trains on time, the worst weekday | 85% | 99.0% | 100.0% | 98.8% |
| Memory, growth in 30 days (days 7 to 37, 37 to 67) | 5% | 1.3%, 0.0% | 1.5%, 0.2% | 1.4%, 0.3% |
| Time for a week, the last four beside weeks 2 to 5 | 1.10 times | 0.98 | 1.03 | 1.02 |

**How they are measured:** the first payday is not judged, because the tills begin empty. "On time" is a look every ten minutes at how late each vehicle was at its last stop (at most 3 minutes), and not a count of arrivals. It counts the 27 weekdays without a broken bus. The bills include tickets that could not be paid, so that share is a little too high. The code had no picture repairs of PR 119. They do not change the simulation.

## T2. Contacts

`pnpm contacts` ([tools/contacts](../../../tools/contacts/README.md)), every night in a job of its own. The cities, times and rules are those of the final count of Phase 8, in 51 scenes. The old scripts were rewritten so that others can read them.

- **The goals are those of Phase 7** (criteria 3, 3a and 12). A contact over the goal fails, also if it is old and known.
- **More than in the last count, or a new kind of contact, fails too.** The last count is stored with its commit and is never a goal.
- **Exceptions need the owner's decision,** with a number and a phase. The list is empty, and each run says so.

**The job stays red, and that is intended.** On 2026-12-31 the owner accepted the six misses for Phase 8 only ([PHASE_8_REPORT.md](../PHASE_8_REPORT.md) §13): the goals are unchanged, nothing is carried forward, and Phase 9 planning decides about each one. So the list of exceptions stays empty. An entry would hide them in the nights after Phase 8.

**The first count** (2026-12-31, the final code of step 4, 3a7242f). It is `last.json`. The numbers of the report ([PHASE_8_REPORT.md](../PHASE_8_REPORT.md) §6, PR 119) are beside it:

| Goal of Phase 7 | Goal | Counted | In the report |
| --- | --- | --- | --- |
| Pairs on zebra crossings | 0 | **5** | 5 |
| Pairs in the six windows | 30 | **120** | 118 |
| Pairs with fire engines | 0 | **34** | 36 |
| Pairs at the end of a concert | 0 | **47** | 47 |
| Vehicles more than 120 m away because of people | 0 | **9** (5 buses, 4 cars) | 9 |
| People more than 1.5 m to the side or 3 m behind | 0 | **9** | 9 |
| Vehicles off their place, the worst scene | 5% | 3.8% | 3.9% |
| Vehicles off because of people, the worst scene | 5% | 1.2% | |

Six of the eight goals are missed, as the report says. The two small differences probably come from small differences of the scripts: for the fire engines, the new script lets the city run for three minutes first and gives the picture the bus stops and the parked cars, as the page does. For the six windows, it shows the parked cars at slightly other moments. No trial has proven this.

A count takes about an hour on a machine with four processors.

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
- **Both sides must measure in the same way.** On 2026-12-31 the start of the rain in the garden suburb was 11 to 17% slower three times, with the same simulation. The bench had changed: it goes hour by hour now. Ten runs of each on another machine leaned the same way (54 instead of 47 ms), but they vary from 43 to 68 ms, so this cause is likely and not certain. The baseline is now the commit with the changed bench (0a20826), and its simulation is the same as before. With it, the same comparison on GitHub shows no difference (0.8% faster), and the whole test passes.
- **The city with 50,000 people is measured each night, but not compared:** it takes longer than all others together.

Nothing was made smaller or left out: the same tests, sizes and numbers of runs as before, and all limits.

## T4. 15,000 people

`pnpm bench:reference` has three more benches, `m15-city-<character>`, measured like those with 10,000 people: seed 1, one week, each city in a fresh process. The size is only in the benchmark. No city of the data packs changes.

**On the owner's M1 Pro** (2026-12-31, commit cd113ba, on mains power, `bench-results/reference-m1pro/2026-12-31-cd113ba.json`):

| | Beside | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- | --- |
| Creating the city | 10 s | 1.2 s | 1.2 s | 1.2 s |
| One day | 30 s | 3.0 s | 9.9 s | 3.2 s |
| Slowest hour | 6 s | 0.6 s | 2.7 s | 0.6 s |
| Memory after a week | 250 MB | 146 MB | 165 MB | 150 MB |
| Saving | 1 s | 0.06 s | 0.06 s | 0.06 s |
| Loading | 2 s | 0.26 s | 0.31 s | 0.27 s |
| A wake-up (95%) | 0.04 ms | 0.031 ms | **0.35 ms** | 0.032 ms |
| Planning a day (95%) | 0.05 ms | 0.017 ms | **0.37 ms** | 0.018 ms |
| The rain starts | 50 ms | 28 ms | **122 ms** | 26 ms |

All limits for 10,000 people hold in the same run, in all three cities.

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

**The old town is the slow one.** It has more places than the memory for walking distances can hold (64 MiB), so it calculates many of them again and again. All larger limits hold. The wake-ups, the planning and the start of the rain are far above the limits for 10,000 people. On the M1 Pro it is the same. **What it means:** the old town with 15,000 people still runs at 600×, because its slowest hour takes less than half of what 600× allows. The start of the rain would hold the simulation up for about an eighth of a second. No city that can be chosen has this size. Nothing was optimised, and whether this is repaired is the owner's decision.
