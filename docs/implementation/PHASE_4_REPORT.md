# Phase 4 report: cars and rush hour

**Status:** all four steps are built. All criteria of the plan are met, and all 36 limits of the benchmark hold on the owner's M1 Pro. In Safari, the page stays at 600×: a recording shows it from 03:50 to 10:10, and the owner saw it at all other times (§6). **The owner accepted the phase on 2026-12-25, before that run,** after ChatGPT's
[review](https://github.com/moohalem/MiniatureCity/pull/75#issuecomment-8078486009). Its numbers came the same day, and are in §6. No work on Phase 5 code has started.

Steps are called "Phase 4 step 1" to "step 4" here. Steps 1 to 3 were the pull requests #71, #72 and #74, and this report comes with step 4.
"Container" is a shared cloud machine (Intel Xeon at 2.10 GHz, 4 cores, Node 24.24.0). Its numbers only inform.
"The week" is seven days from Monday, with the holiday on Thursday, 10,000 people and seed 1, in each of the three cities.

## 1. The objectives

| Objective | Result |
| --- | --- |
| People drive cars to work, to school and home | Done. 1,656 to 2,779 of 10,000 people have a car. On Tuesday, 849 to 1,755 cars leave between 08:00 and 09:00 |
| Rush hour comes from the times of work, and nobody sets it | Done. Nothing in the traffic knows the time of day. Between 12:00 and 13:00, 16 to 28 cars leave |
| Jams at crossings | Done. In the grid city, a drive that starts between 17:00 and 18:00 waits almost 7 minutes on average, and none at noon |
| A garden suburb has more cars than an old town | Done. At most 962 are on the road at once in the garden suburb, 683 in the grid city and 561 in the old town |
| Cars on the map, and on a person's page | Done. They are red where they wait. A click on a car selects its driver |
| Speed for 10,000 people | Done. All limits of the benchmark hold on the M1 Pro (§6) |

To see it: `pnpm install`, then `pnpm --filter @cityscape/web exec vite`. Choose the grid city or the garden suburb and 600×, and look at the streets at 08:15 and shortly after 17:00.

## 2. The architecture: approved and built

The approved one is ADR-040, with [PHASE_4_PLAN.md](phase-4/PHASE_4_PLAN.md).

| Approved | Built |
| --- | --- |
| No new domain and no new package | As approved. There is no new dependency either |
| Traffic only by events: a crossing lets one car through every three seconds (S1, S2) | `carComes` in `mobility` is the whole traffic model |
| People walk along the middle of the street, and the bus has its own lane (S3, S4) | As approved. Neither changed |
| Room for every car, one car with one driver, no costs (S5, S6) | As approved. `cars` in the characters says how many households have one |
| Drivers do not know about jams (S7) | The fastest way on empty streets. The times between crossings are remembered, not saved |
| The rule for small children looks at who is at home, not at a plan (§5.3 of the plan) | `waitForParent` in `citizens` |
| Saves of Phase 3 end | They are refused with a message that says why |

**Smaller than the plan:** nothing. **Different in detail:** see §7.

## 3. The scope: planned and delivered

| Step | Planned | Delivered |
| --- | --- | --- |
| 1 Streets for cars (#71) | Streets in the world, and drive times | As planned |
| 2 Traffic (#72) | Driving, waiting, jams, saving in a jam | As planned, with one more column (§7) |
| 3 People drive (#74) | `citizens.ts` divided, who has a car, when somebody drives, cars on the map | As planned |
| 4 The week | The test of the week with cars, the benches, this report | As planned |

Nothing from another phase was built: no lanes, traffic lights, pavements, late buses, taxis, closed streets, costs or full car parks.

## 4. The acceptance criteria

All tests named here run on every pull request. `week.test.ts` (in `packages/sim-host/test`) looks at all 10,000 people and all cars of each city, every minute for a week.

| # | Criterion, shortened | Evidence | State |
| --- | --- | --- | --- |
| 1 | The week without a broken invariant, and all criteria of Phase 3 still hold | `week.test.ts`, "10,000 people live a week", which still checks all that it did in Phase 3. When school starts, at least 99.8% of the small children are there on each day. The other tests of Phase 3 run too | Met |
| 2 | Every car in exactly one place, every drive ends where it should, and all cars are at home at 03:00 | The same test. Also `traffic.test.ts` with random drives, and an invariant | Met |
| 3 | At least three seconds between two cars at a crossing, and nobody is overtaken | The same test compares each of the 269,749 to 472,944 passages of a week with a plain model: a car leaves at once, or exactly three seconds after the one that came before it | Met |
| 4 | On Tuesday, 2.5 times as many cars leave between 08:00 and 09:00 as at noon and after 03:00 | The same test: at least 35 times as many as at noon, and none after 03:00 | Met |
| 5 | A drive waits at least 60 s in the morning, at most 10 s at noon. With a car in every household, the evening jam is at least 1.5 times as long | The same test: 133 s in the grid city, 124 s in the garden suburb, and 0 s at noon. "with a car in every household": 888 s instead of 402 s, 2.2 times as long | Met |
| 6 | At least 97% of all workers come at most 15 minutes late | The same test, for each day: at least 99.2% | Met |
| 7 | The garden suburb has the most cars on the road at once, the old town the fewest | The same test: 962, 683 and 561 | Met |
| 8 | The limits of §7 of the plan | §6: the owner's run on the M1 Pro, all 36 limits of the benchmark pass. For Safari, a recording of Monday from 03:50 to 10:10 shows 600×. The owner says that it was 600× throughout, also after 03:00 and at 17:00 | Met. For Safari outside the morning, by what the owner saw |
| 9 | The same state in Node and Chromium for a day in a town with cars, and after saving in a jam and on a walk to the car | `pnpm test:e2e`: a day in a garden suburb with 1,000 people, equal after every minute. `week.test.ts`, "saved in the morning jam": the grid city at 08:17, with more than 30 cars waiting and people on foot to their cars. Also `traffic.test.ts` | Met |
| 10 | The district has no cars, and life there is as before | Every table of Phase 3 had the same hash for a week, before and after steps 2 and 3. The golden hashes of `living-day.test.ts` keep it so | Met |
| 11 | No small child is alone because of a jam | `drivers.test.ts`: a real line of cars holds up a parent until after the other one should leave for work, and a second one until the shift is over. Without the rule, both fail. In the week, no small child is at home without a parent, looked at every five minutes | Met |

**The week in numbers:**

| | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| People with a car | 2,032 | 1,656 | 2,779 |
| Most cars on the road at once | 683 | 561 | 962 |
| Tuesday, cars that leave 08:00 to 09:00 | 994 | 849 | 1,755 |
| Tuesday, 12:00 to 13:00 | 16 | 24 | 28 |
| Tuesday, 17:00 to 18:00 | 845 | 719 | 1,173 |
| Average wait of the drives that start 08:00 to 09:00 | 133 s | 8 s | 124 s |
| The same, 12:00 to 13:00 | 0 s | 0 s | 0 s |
| The same, 17:00 to 18:00 | 402 s | 158 s | 386 s |
| Cars that passed a crossing in the week | 269,749 | 280,323 | 472,944 |
| of them after waiting | 45,609 | 30,541 | 65,479 |
| Workers more than 15 minutes late on the worst day | 32 of 5,260 | 36 of 5,260 | 42 of 5,260 |
| Drivers who had lunch in a café on foot from work | 1,052 | 826 | 1,538 |
| People in a plan with others, and of them there together | 26,292 and 26,180 | 26,011 and 25,928 | 26,751 and 26,668 |
| Waited in a queue at a door and got in | 3,899 (84%) | 4,433 (88%) | 3,244 (91%) |
| State after Monday | `88132c04` | `f3c9862c` | `697cce57` |
| State after the week | `70a5bbea` | `fcdf2257` | `c41019ca` |

**The list for a person** of Phase 3 holds for all 300 people that the test follows: 7.1 to 9.9 hours of sleep, at least two meals a day, nobody misses work or school, and the longest way takes 35 minutes.

## 5. The tests

| Check, on Linux in the container | Result |
| --- | --- |
| `pnpm build`, `pnpm lint`, `pnpm deps` | Pass, with no dependency violation |
| `tools/checks` (deliberate violations) | 55 of 55 behave as declared |
| `pnpm test:coverage` | 996 of 996 tests pass. Lines covered: 99.1% |
| `pnpm test:week` | 5 of 5: the three weeks, the grid city with a car in every household, and saving in a jam |
| `pnpm test:e2e` in Chromium | 14 of 14 |
| `verify --determinism --city --hours 168 --seed 1` | Pass: twice in one process, in two others, and saved and loaded. The week of the district ends in `9973f5e2` |
| Deliberate mistakes | `week.test.ts`, without its golden hashes, finds 4 of 4: cars pass 1 ms too early, cars never wait, a car is not brought home, and drivers work near home. Steps 1 to 3 did the same for their rules (#71, #72, #74) |

No test is skipped. Safari is not part of the automatic tests. The Monday with 10,000 people of step 3 is now part of the week, which checks the same on every day.

**One older limit is wider since step 3:** `town-life.test.ts` allows 2.5% instead of 2% of the people to be missing five minutes after a shift starts. It is 2.0% in the town of a grid city now, because the jobs are others. Most of them eat before a shift in the
afternoon, and other seeds had 1.3 to 2.0% without any cars too. It is not a limit of the plan: criterion 6 counts 15 minutes and holds with much room.

**Beyond the tests, once:** nine cities (three seeds each) lived for four weeks with all checks of the week (#74). No small child was alone, every car was at home at 03:00, 0.39 to 0.57% of the workers came more
than 15 minutes late, and at least 99.7% of the small children were at school in time. 900 towns could all be created. These four weeks found a mistake that the week did not show (§7).

## 6. The numbers

### 6.1 Results

Each city runs once, in a fresh process, as on the page. The container numbers are the slower ones of two runs.

| For grid city / old town / garden suburb, 10,000 people | Limit | Phase 3, M1 Pro | Container | M1 Pro |
| --- | --- | --- | --- | --- |
| Creating the run | 10 s | 0.8 / 0.8 / 0.8 s | 1.1 / 1.2 / 1.2 s | 0.7 / 0.8 / 0.7 s |
| One day, on average over the week | 10 s | 1.2 / 1.2 / 1.2 s | 2.6 / 2.8 / 3.0 s | 1.3 / 1.4 / 1.4 s |
| Saving after it | 1 s | 0.04 / 0.04 / 0.04 s | 0.06 / 0.06 / 0.07 s | 0.04 / 0.04 / 0.04 s |
| Loading it | 2 s | 0.09 / 0.11 / 0.10 s | 0.16 / 0.19 / 0.18 s | 0.09 / 0.12 / 0.11 s |
| Memory after it | 250 MB | 64 / 93 / 70 MB | 67 / 99 / 74 MB | 67 / 99 / 74 MB |
| One person, in all tables | 0.8 KB | 0.18 KB | 0.19 KB | 0.19 KB |
| **One wake-up with its decision, 95% of all** | 0.04 ms | 0.021 / 0.021 / 0.021 ms | **0.046 / 0.050 / 0.048 ms, above the limit here** | **0.022 / 0.022 / 0.022 ms** |
| **Planning the day, 95% of all** | 0.05 ms | 0.015 / 0.017 / 0.019 ms | 0.044 / **0.055 / 0.056 ms, above the limit here** | **0.019 / 0.021 / 0.024 ms** |
| **New: asking for a drive, 95% of all** | 2 ms | | 0.06 / 0.11 / 0.08 ms | 0.05 / 0.08 / 0.05 ms |
| Page at 600× | 570× | 600× all the time (Safari) | 600× from midnight until after 09:00 (Chromium) | 600× (Safari, garden suburb, Monday from 03:50 to 10:10, see below) |

- **The M1 Pro decides, and all limits of the benchmark hold there.** The file is [2026-12-25-414f88f.json](../../bench-results/reference-m1pro/2026-12-25-414f88f.json). Its cities end in the same state as on Linux.
- **Safari:** the owner's recording of the garden suburb is 39 seconds long. "Achieved" is 600× in every picture that shows it, among them all from 06:30 to 08:50 with the morning jam, and the clock goes on evenly in the others.
  It does not show the hour after 03:00, when all people plan their day, and not the evening jam. Asked about these two, the owner said: "Yes it is 600x throughout" (2026-12-25). There is no recording of them. In Chromium in a container, the page also kept 600× there (seen by the Reviewer until 18:30).
- **What cars cost,** measured in the garden suburb before and after step 3, on the same machine: a wake-up takes 4% longer, planning the day 20%, and a day 22%. The trial of the plan had up to 6%, up to 11%, and 8 to 14%.
  So planning and the day cost more than the plan expected. On the M1 Pro, planning takes less than half of its limit, and a day a seventh.
- **A wake-up and planning** are above their limits in the container, as they were in Phase 3 without cars. The other run had 0.042 / 0.045 / 0.044 ms for a wake-up, and 0.037 / 0.043 / 0.049 ms for planning, so the
  shared machine alone makes a difference of up to 28%. The M1 Pro is about twice as fast.
- **Asking for a drive** is measured in a city that was just loaded and remembers no way yet, which is the slow case.
- **50,000 people, for information:** No city of the data packs has that size. In the container, creating it takes 28 s, and a day **724 s**, while other tests ran beside it. In Phase 3 it was 523 s there, and 237 s on the M1 Pro, where it is **365 s** now. The memory for walking distances is still the reason. The limit for 50,000 people belongs to Phase 9 (gate G8).

### 6.2 What the owner ran

The steps as they were asked for. On the M1 Pro, on mains power, in a fresh clone of the commit that the pull request names, with other programs closed:

1. `pnpm install --frozen-lockfile`, then `pnpm bench:reference`. It writes one file to `bench-results/reference-m1pro/` and prints PASS or FAIL for each of the 36 limits. Please attach the file to the
   pull request. It takes some minutes, and most of them are the day with 50,000 people.
2. `pnpm --filter @cityscape/web exec vite`, and open in Safari the address that it prints, followed by `/?character=garden-suburb&size=city&seed=1`. Choose 600× and watch "achieved" for one day, above all from
   03:00 to 04:00, from 07:00 to 09:00 and from 17:00 to 18:00. It should not go below 570×. A screen recording is enough.

## 7. Deviations from the plan

All are corrections or details of a rule, which the Builder may make. None changes §3, §7 or §10 of the plan.

| What | Why |
| --- | --- |
| If a friend asks two people of one household to go out, both leave at the earlier time of the two | Only one of them can drive, so they left at different times and came one after the other. Four weeks in nine cities showed it |
| `journey` has one more column, the point from which a car came to its crossing | Without it, nobody knows on which street a waiting car stands |
| On the map, a car stops behind the line instead of driving through it | Only the picture. The simulation does not change |
| `citizens.ts` became four files | The plan asked for a division, not for how. Every table had the same hash before and after |

## 8. Known limits

- **Everybody leaves work in the same second,** so the evening jam is about twice as long as it would be if they left within ten minutes. The plan says so (§1 there), and the owner agreed (§10, point 2).
- **For one driver, a jam can last much longer than the average.** On Tuesday evening, single drivers wait up to 17 minutes in the grid city, and 20 to 23 minutes in the garden suburb (seeds 1 to 3, measured by the Reviewer).
- **A line of cars can be longer than its street,** and the last ones then lie on top of each other on the map (S2).
- **People walk through cars,** and the bus never stands in a jam (S3, S4). Phases 5 and 6 change that.
- **Drivers do not avoid jams** (S7), and they do not leave earlier the next day because of one.
- **A town with 1,000 people** has little traffic, as the plan says (§8 there).
- **Very rarely, a small child has only one meal on a day:** 3 of 378,000 days of one child in the nine cities for four weeks. It was the same number in Phase 3, which the owner accepted.
- The other known limits of [Phase 3](PHASE_3_REPORT.md) §8 are still there, above all retired people without money after 20 to 22 weeks. Driving costs nothing, so cars do not change that.

## 9. Technical debt

- The rule that a parent does not set off if the shift would be over on arrival has no test that fails without it, because it hardly ever makes a difference. The case itself, a parent who stays at home, has one.
- Phase 6 has to give streets a limited room and crossings traffic lights before cars can be shown close up. The jams will change with that (§8 of the plan).
- The memory for walking distances is still too small for 50,000 people, as in Phase 3.
- The nightly benchmark still compares with no baseline.

## 10. Deferred work

| What | Where |
| --- | --- |
| Late buses, several routes, taxis | Phase 5 |
| The close-up model, lanes, traffic lights, pavements | Phase 6 |
| Closed streets, broken cars, detours | Phase 7 |
| Money for cars and fuel, lorries | Phase 8 |

## 11. The owner's rules for all phases

| Rule | Evidence |
| --- | --- |
| Works offline | No new request and no new dependency. The data packs are part of the built page |
| Safari on an M1 Pro with 16 GB | 600× in the recording and as the owner saw it, and all limits hold (§6.1). The memory of the city is 99 MB at most |
| Safe for a child of 8 | Nobody is ever hurt in traffic, and there are no accidents. In no test and no run was a small child alone, also not in a jam |
| No unnecessary complexity | One number for each crossing is the whole traffic model. The simple forms S1 to S7 are built, and nothing more |
| What worked still works | All tests of the phases before run. Where life in the city changed, they were adapted, and each pull request says which |

## 12. What it means for later phases

| Phase | Takes from Phase 4 |
| --- | --- |
| 5 Public transport | Drive times, and jams in which a bus can stand. `options` compares the ways, with room for more of them |
| 6 3D city | Streets with crossings and a main street. It becomes one size larger, because it adds the close-up model |
| 7 Events | Many people who leave at the same time make a jam on their own. The remembered times must be dropped once a street can be closed |
| 8 Economy | Who has a car is one number for each character. Income can replace it |

## 13. What the owner and ChatGPT should judge

This report is also the audit of Phase 4. The owner accepted Phase 4 on 2026-12-25 with these points. The run on the M1 Pro came after that.

1. **The speed on the M1 Pro** (§6.1). All 36 limits hold. In Safari, the morning is recorded, and the rest is what the owner saw.
2. **Planning the day costs more than the plan expected** (§6.1): 20% instead of 11%. No limit was changed.
3. **The deviations** (§7). The Builder holds that none changes the architecture, the scope or a limit.
4. **Does rush hour feel right?** Only a person can judge that. Look at the grid city at 08:15 and at 17:05, and follow one driver through a day.
