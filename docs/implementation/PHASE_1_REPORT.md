# Phase 1 report: the living district

**Status:** merged with PR 14 (#51, `bce05d2`). Every requirement has its evidence, except one that is marked **open**: T2
waits for the first nightly run on macOS after the merge. The audit is in
[PHASE_1_POST_MERGE_AUDIT.md](PHASE_1_POST_MERGE_AUDIT.md).

Phase 1 is complete when no row is open and the audit after the merge confirms it
([PR_14_PLAN.md](phase-1/PR_14_PLAN.md) §6). The requirements are those of
[PHASE_1_COMPLETION.md](phase-1/PHASE_1_COMPLETION.md) §§1–4, shortened here.

## 1. What exists

One district with 100 people in 40 households, who live their week. They sleep, work or study, get hungry, eat, buy
groceries, and walk or take the bus. Places have opening hours and a capacity, and every payment is in a ledger. It runs
in the browser on a map with an inspector, and on the command line. The same seed gives the same city everywhere.

To see it: `pnpm install`, then `pnpm --filter @cityscape/web exec vite`.

## 2. The requirements and their evidence

"Tests" are in `packages/sim-host/test/` unless another path is given. All of them run on every PR.

### 2.1 Functionality

| # | Requirement | Evidence | State |
| --- | --- | --- | --- |
| F1 | One district from the template, validated and hashed | `world.test.ts`: "keeps its golden hash" (`59587ac4`). `tools/chrome-determinism`: "Chromium and Node build the same city from the core pack" | Proven |
| F2 | Households in homes, students with a school seat, workers with a job, savings | `citizens.test.ts`: "the people of the district" (5 tests) | Proven |
| F3 | A daily plan of sleep and obligations; meals, shopping and free time decided on the way | `packages/citizens/test/day.test.ts` and `choice.test.ts`. `living-day.test.ts`: E1 to E7, on 3 seeds. `daily-life.test.ts`: E8, in the week | Proven |
| F4 | Places chosen by score and keyed chance; the faster of walking and the bus | `choice.test.ts`: "picks each place as often as its chance says". `living-day.test.ts`: E5 | Proven |
| F5 | Every trip is a journey with legs, handed over in two phases; nobody teleports | `mobility.property.test.ts`: "everybody is where the rules say". `living-day.test.ts`: E11 and the check of every movement, minute by minute | Proven |
| F6 | Places enforce capacity and hours, refuse with reasons, and people react | `facilities.test.ts`: "entering a facility", "closing with people inside". `living-day.test.ts`: "a place closed by command" (café, grocery, office) | Proven |
| F7 | One bus route: timetable, dwell, order of boarding, capacity, people left behind who react | `bus.test.ts`: "a ride", "a full bus", "many travellers". `living-day.test.ts`: "full buses" (8 places and 1 place) | Proven |
| F8 | Money moves only through double entries; budgets change choices | `economy.property.test.ts`: "the ledger". `living-day.test.ts`: "with half the money, people eat out less, but buy as much food" | Proven |
| F9 | Weekdays and weekends differ | `daily-life.test.ts`: "has work and school only from Monday to Friday" | Proven |
| F10 | The map with moving people and buses, a clock, speeds, an inspector and follow | `apps/web/e2e/app.spec.ts`: "the map shows the district, and the inspector a person and a building", and A0-5 for the clock and speeds. `apps/web/test`: the map and the texts | Proven |
| F11 | `run` and `verify` work on the district | `apps/headless/test`: "runs the city (--city)" and "passes for the city". CI step "Determinism of the city" | Proven |

### 2.2 Architecture

| # | Requirement | Evidence | State |
| --- | --- | --- | --- |
| AR1 | The six packages with the planned dependencies | `pnpm deps`: no violation. `tools/checks`: 55 of 55 deliberate violations and clean cases behave as declared | Proven |
| AR2 | Changes across domains only through requests, messages and commands; reading changes nothing | `living-day.test.ts`: "keeps to the ownership rules for a whole Monday" (audit after every call). `city-queries.test.ts`: "all questions pass the ownership audit". `ports.test.ts` proves that the audit finds violations | Proven |
| AR3 | Every store is saved, hashed and checked; loading rebuilds and verifies the world | The save and load tests of `world`, `facilities`, `economy`, `mobility`, `bus`, `citizens`, `daily-life` and `living-day`. `world.test.ts`: "refuses another world built from the same pack" | Proven |
| AR4 | No step-by-step updates; one pending wake-up for each citizen | The audited Monday: 0 micro steps. `daily-life.test.ts`: "always with exactly one wake-up", each minute of a week | Proven |
| AR5 | No domain imports a browser API; the page reads only frames and answers | `pnpm deps` and `pnpm lint`, with their deliberate violations in `tools/checks` | Proven |
| AR6 | Activities, needs, types, plans, prices, wages and weights are data | `facilities.test.ts`: "come from the data alone: a new type needs no code (AR6)", with a bakery | Proven |
| AR7 | Handles are the identifiers; long-lived rows are never freed | The invariant of `citizen` and `household` ("freed a row"), checked every minute in the tests. A search finds no call of `free` in any domain | Proven |
| AR8 | The world cannot change, and has the same hash at the end of a run | `packages/world/test`: "exposes no array and no writable field". The audited Monday calculates the hash again at midnight. The page gets a copy of the map through `city.map` | Proven |
| AR9 | The architecture docs describe what was built | "What Phase 1 built" in `CITIZEN_SYSTEM.md` and `MOBILITY_SYSTEM.md`, and the changes of PR 14 in `ARCHITECTURE.md`, `ARCHITECTURAL_DECISIONS.md`, `DEVELOPMENT_ROADMAP.md` and `PERFORMANCE_STRATEGY.md` | Proven |

### 2.3 Tests

| # | Requirement | Evidence | State |
| --- | --- | --- | --- |
| T1 | Unit and property tests; at least 90% of the lines of each new package | 810 of 810 tests pass. The properties of PHASE_1_VALIDATION §3: P1 `mobility.property.test.ts`, P2 `facilities.property.test.ts`, P3 `economy.property.test.ts`, P4 `bus.test.ts` ("many travellers"), P5 `packages/citizens/test/hunger.test.ts`, P6 the wake-up check of the week in `daily-life.test.ts`, P7 `packages/kernel/test/snapshot.property.test.ts`. Lines covered: `citizens`, `economy`, `mobility`, `world` and `worldgen` 100%, `facilities` 99.2% | Proven |
| T2 | Determinism tests on every PR; the state after day 1 also on macOS each night | On every PR: see §3. macOS: the audited Monday runs there from the first nightly run after the merge | **Open** (macOS) |
| T3 | The district day on 3 seeds; the week on every PR | `living-day.test.ts` with seeds 1, 2 and 3; `daily-life.test.ts` | Proven |
| T4 | Saves and loads, also with riders aboard | `living-day.test.ts`: "also when it is saved and loaded with people on the bus (E13)"; the refusals in `world.test.ts` and in the snapshot tests of the kernel | Proven |
| T5 | The browser tests pass | `pnpm test:e2e`: 10 of 10 | Proven |
| T6 | All tests, checks and benchmarks of Phase 0 still pass | They are part of the runs above. The four limits of G0 are met in the container too | Proven |

### 2.4 Speed

| # | Requirement | Evidence | State |
| --- | --- | --- | --- |
| PF1 | A day within 0.5 s and a week within 3 s, on the M1 Pro | M1 Pro: 0.10 s and 0.49 s (§4) | Proven |
| PF2 | At 600×, the browser reaches at least 95% of the speed | M1 Pro, Safari: 600× of 600×. Container, headless Chromium: 100.0% (§4) | Proven |
| PF3 | Reported: decisions, saving and loading, long tasks on the page | M1 Pro and container: §4. The long tasks are reported from the container only, because the page does not show them | Proven |

## 3. The same city everywhere

| Comparison (PHASE_1_VALIDATION §4) | Where |
| --- | --- |
| Twice in one process, a week (D1) | CI step "Determinism of the city", every minute |
| In two other processes, a week (D2, D10) | The same step |
| Saved and loaded (D3) | The same step, on Thursday at noon; `living-day.test.ts` on Monday at 08:10:23.456, with people on the bus |
| Replayed from its commands (D4) | `living-day.test.ts`, with the café closed at lunch |
| With and without questions (D6) | `city-queries.test.ts` |
| Chromium and Node, a day (D9) | `tools/chrome-determinism`: "have the same Monday in the city, minute by minute" |
| Intel and ARM (D11) | The committed numbers: world `59587ac4`, state after day 1 with seed 1 `00ebf7ca`. The M1 Pro has reached both, and the same state after the week. **Open:** the nightly run on macOS |

## 4. The numbers

3 warm-up runs and 10 samples, with a full garbage collection before each. The container is a shared cloud machine
(Intel Xeon at 2.60 GHz, 4 cores, Node 24.24.0), so its numbers only inform. The limits are for the M1 Pro
(16 GB, on mains power, Node 24.24.0). Its file is
`bench-results/reference-m1pro/2026-12-25-b44f11b.json`, from commit `b44f11b` with a clean working tree. The four limits of G0 are met
in it too.

| Measured with 100 people | Limit | Container, median (p95) | M1 Pro |
| --- | --- | --- | --- |
| One game day (`g1s-day-100`) | 0.5 s | 0.176 s (0.198 s) | **0.099 s** (0.108 s) |
| Seven game days (`g1s-week-100`) | 3 s | 0.854 s (0.894 s) | **0.489 s** (0.502 s) |
| Saving, Monday 08:10:23.456 (`g1s-snapshot-100`) | none | 1.2 ms (1.7 ms), 24 KB | 0.63 ms (0.73 ms), 24 KB |
| Loading the same | none | 2.9 ms (3.4 ms) | 1.6 ms (1.7 ms) |
| One wake-up of a citizen, with all it causes at once (`g1s-decision`): half of them within | none | 0.019 ms | 0.010 ms |
| The same: 95% of them within | target 0.04 ms | 0.53 ms | 0.28 ms |
| Browser at 600×: achieved speed, after at least one minute | 95% | 100.0% (Chromium) | **600×**, so 100% (Safari, read from the page by the owner at 22:24 of day 1) |
| The page meanwhile | none | 60 drawings a second, no task of 50 ms or more | not measured |

What the runs did, the same on every sample and on both machines: 3,578 events on Monday, 23,589 in the week with 6,567 wake-ups, 0 to 2 garbage
collections. The state after the week is `9021e4f2`.

**The benchmark often runs the city 2 to 3 times slower than it can.** In the container a week takes 0.3 s in the first six
runs of a process and 0.85 s after them, also when no other bench runs. In the container of the reviewer it takes 0.19 s
as long as only the city runs, and 0.53 s after the other benches. A plain loop over 16 weeks, without the benchmark, does
not slow down. The M1 Pro shows the same: the first three samples of the day take 0.03 to 0.04 s, and the others 0.10 s. The
results are always the same. The cause is not known; the optimiser of the JavaScript engine is a
guess. The table has the numbers of the whole suite, which are the slow ones.

**The decision target is missed on both machines**, in the container also in the fast runs, where the 95% are at 0.07 to 0.15 ms. The benchmark counts more than the choice alone: finding the ways to
all candidates, and setting off. It is no limit, and the whole week stays far below its own.

**Against the M1 Pro run of Phase 0** (2026-12-18), the state hash is 16% faster (PR 0) and `advance-sparse` is 14% slower:
0.61 µs per instant instead of 0.53, with a limit of 2 µs. Its samples have two speeds in both runs, like
those of the city, and both speeds are slower: 0.37 s and 0.55 s then, 0.45 s and 0.62 s now. The cause was not examined.
All other times are within 4%.

## 5. What Phase 1 left out

- The list with reasons and target phases is in [PHASE_1_ARCHITECTURE.md](phase-1/PHASE_1_ARCHITECTURE.md) §3.2.
- The needs for energy and leisure: hunger is the only need ([PR_8_PLAN.md](phase-1/PR_8_PLAN.md),
  [PR_9_PLAN.md](phase-1/PR_9_PLAN.md)).
- The binary format for positions: the page asks questions ([PR_12_PLAN.md](phase-1/PR_12_PLAN.md)).
- The last decision in the inspector, and a `presentation` package ([PR_13_PLAN.md](phase-1/PR_13_PLAN.md)).

What each PR did differently from its plan is in [PHASE_1_PLAN.md](phase-1/PHASE_1_PLAN.md) §6.

## 6. Known limits

- 100 people in one district. Nothing here says how fast 1,000 or 10,000 people are (open question Q5).
- The bus is always on time, and there is one route.
- A saved city only loads with the same data pack, and saves are not stable between versions yet.
- The nightly benchmark does not gate, because no baseline of a CI machine is committed (Q4).
