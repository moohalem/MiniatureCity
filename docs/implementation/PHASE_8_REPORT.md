# Phase 8 report: the economy, and planned and actual arrival

**Status:** All four steps are built. ChatGPT's first review of the phase ([comment](https://github.com/moohalem/MiniatureCity/pull/119#issuecomment-8250581258)) had four findings. The repairs that came from it are built and counted (§6), and the final picture was measured in Safari (§4.1). **ChatGPT's formal audit** ([comment](https://github.com/moohalem/MiniatureCity/pull/119#issuecomment-8265815100), 2026-12-31) accepts the economy, the money, planned and actual arrival, and the tests. **Its verdict is "not ready for acceptance",** because criteria 11 and 12 are not met. Its corrections are in this report. **After it, the owner accepted these misses for Phase 8 only** (§13). No target was changed. No work on Phase 9 has begun.

**In short**

- Money goes round. Once a week, on Friday at 12:00, all wages, pensions, rents and other bills are paid. The sum of all accounts is always 0.
- Nobody goes hungry for lack of money in 26 weeks, and no bill stayed unpaid in the test cities. No single life is blocked by money.
- A journey by bus or train costs one ticket of 1.50. The page shows the last week of a person's household, of a business and of the city.
- Every journey has a planned and an actual arrival that all parts of the program can read. Nothing reacts to it yet.
- **All 36 test weeks pass,** also the ten that failed in Phases 7 and 7.5. The owner decided not to accept these misses again.
- **Not met:** people and vehicles still touch on zebra crossings, where the goal of Phase 7 is none. After the repairs, it is 4 pairs in 12 large cities and half an hour, and 148 before. Five other goals of Phase 7 are missed too, most of them by less than before (§6).
- **The speed in Safari, final code, 27 scenes in one run of 48 minutes:** 25 are good. The page does not get slower over time, payday takes at most 15 ms (limit 20), and the scene that was 2 ms slower than Phase 7 is as fast now. The simulation meets all its limits on the M1 Pro (§4.3). **Two scenes miss:** one has 21 ms, as Phase 7 has, and in both, single pictures came after 106 to 1,196 ms (limit 100). Their cause is unknown (§4.1).
- **Two runs before, with the picture before the repairs of §6:** in a new window, the garden suburb and payday (at most 13 ms, limit 20) keep all limits, one run each, and the grid city does in 8 of 9 scenes. **In the ninth, the picture is 2 ms slower than in Phase 7, and 1 is allowed.** In the second half of a long run, the grid city (the unchanged Phase 7 too) and payday (up to 31 ms) were over the limits. The cause is unknown (§4).

The rules are in §5 of the [plan](phase-8/PHASE_8_PLAN.md). "Large city" is one with 10,000 people. "Container" is a shared cloud machine, whose times only inform. "Seed" is the number that a city is made from.

## 1. The architecture: approved and built

Approved are §2 and §4 of the plan and ADR-047.

| Approved | Built |
| --- | --- |
| Everything regular in one event a week | As approved: `payday.ts` in `economy`, pure functions that decide who pays what |
| Shops of one type are one company, and the city has an account | As approved: five more accounts, and no new kind of thing |
| One row of sums for each account replaces the payments of the week | As approved, with one change: the summing up comes after the payments and not before (§7) |
| A ticket is paid at the boarding that exists | As approved: `mobility` sends `boarded`, `citizens` finds the household, `economy` books the money. `mobility` knows nothing about money |
| Planned and actual arrival belong to `mobility` | As approved: three columns, the message `journeyArrived` and the port `journeyTimes`. No package for consequences |
| Numbers are data | In the `core` pack, now 0.22.0. `cities` is now 0.12.0 |
| No new package or dependency | None |

## 2. The scope: planned and delivered

| Step | Pull request | Delivered |
| --- | --- | --- |
| The plan, and its change for the arrival | #107, #110 | Approved by the owner on 2026-12-29 |
| 1 The money goes round | #116 | As planned, and the repair of three older misses, which the owner asked for (§5) |
| 2 Tickets, and the money on the page | #117 | As planned |
| 3 Planned and actual arrival | #118 | As planned |
| 4 Measurements and report | this one | As planned |

Stock, lorries, prices that change and consequences of lateness are not in this phase, as approved (§3 of the plan).

## 3. The acceptance criteria

Criteria 7 and 8 went out of the plan together with stock and lorries.

| # | Criterion, shortened | Result | State |
| --- | --- | --- | --- |
| 1 | The sum of all accounts is 0 at every full hour, and each balance equals that of the last payday plus the payments since | With the final code: the sum is 0 at every hour in the runs of criteria 2 and 3. The balances are checked by the invariants in all tests and weeks, by the Reviewer at every hour of eight long runs (with the code of step 1), and with random households and businesses in `payday.property.test.ts` | Met |
| 2 | 18 large cities (six seeds of each character), 30 days, in each week after the first payday: all four companies are solvent, and at most 30% of the 150 single shops need help | With the final code: no company needs money, and at most 38 of 150 shops (25%) need help. By type: groceries at most 17, general stores 22, cafés 1, pools 1 | Met |
| 3 | 18 towns, 26 weeks: nobody hungry for lack of money, at most 1% of the bills unpaid | With the final code: nobody, and 0.000%. The balances are between 182 and 3,420. The rule that takes away what is above six weeks of income takes at most 0.2% of the income | Met |
| 4 | With half of all wages and pensions, visits to cafés fall by at least 30%, and the share of groceries rises | `living-day.test.ts` | Met |
| 5 | Exactly one ticket for a journey, also with changes, full buses and broken buses, and nobody left behind for lack of money | `tickets.test.ts`: a Monday in a large garden suburb with small buses and broken buses. The rides that are seen equal the tickets that were paid | Met |
| 6 | With a ticket of 0, the rides are the same as before step 2 | Compared in all three large cities: same people, lines and times. A week before the repairs of §5, and three days after them | Met |
| 9 | The page shows the same sums as the payments of the week | `city-queries.test.ts` adds them up for every person, business and the city | Met |
| 10 | The same result in Node and Chromium, and after saving and loading, also around a payday and on a journey with a ticket | `citizens.test.ts`, `tickets.test.ts`, `arrival.test.ts`, and the browser tests on GitHub | Met |
| 11 | All criteria and limits of earlier phases, with six seeds of each large city | All 1,308 tests pass, and **all 36 weeks** (each of the 18 large cities, dry and with rain). Lowest: 2.0% late buses at 17:00 (1% asked), 95.3% of the cars in a space (95% asked) | **Not met.** Six goals of Phase 7 are missed (§6): contacts on zebra crossings, near the camera, with fire engines and at the end of a concert, vehicles more than 120 m from their place, and people too far from theirs. The 36 weeks alone are met, after the repairs of §5 |
| 12 | The limits of §7 of the plan | §4 | **Not met.** Two of 27 scenes miss in the last run in Safari: 21 ms in one (20 allowed, and Phase 7 has 21 too), and three single pictures after more than 100 ms in both. All other limits of the picture and of payday are met. A person's wake-up on the M1 Pro takes 0.027 to 0.031 ms (0.04 allowed, §4.3) |
| 13 | An older save is refused with a message that names the pack and both versions | `generated-city.test.ts`, with a real save of the version before in each of the steps 1 to 3 | Met |
| 14 | One scene with everything at the same stop and crossing | `motion.test.ts`: buses, a broken bus, people who cross and people who get on. Nobody touches a vehicle, and no vehicle stands in another one or on the zebra crossing. **This is one controlled scene. It does not show that a whole city has no contacts:** that is a goal of its own, which counts under criterion 11 and is not met (§6) | Met, for this scene only |
| 15 | With step 3, everybody does the same as without it | Compared in all three large cities: the same. A week before the repairs of §5, and three days after them | Met |
| 16 | Every journey has a planned arrival, and an actual one when the person stands at the door | `arrival.test.ts`: every journey of a day in a large garden suburb, with full buses, broken buses, rain, a fire alarm, cars and companions | Met |
| 17 | At least 90% of the journeys that an event makes over 10 minutes longer are seen as late, and on normal days at most 1% of all | Nine large cities, two days each, with and without broken buses: 97 to 100%, and 0.01 to 0.35%. The Reviewer with seed 4: 97 to 100%, and at most 0.18% | Met |
| 18 | Somebody whose planned time has passed is late before they arrive | `arrival.test.ts` and `map.test.ts` | Met |

## 4. The speed

### 4.1 The picture in Safari on the M1 Pro

**The last run has the final code** (`3a7242f`, the simulation and the picture of this report). Two older runs, further below, have the picture before the repairs of §6. The limits in all of them: 95% of the pictures after at most 20 ms (the quiet street of the garden suburb on a rainy night 25), the page's work at most 8 ms, no picture after 100 ms (after the first 5 seconds), sharpness at least 1.25, and at most 1 ms slower than Phase 7.

**The last run (2026-12-31, 14:16 UTC, 48 minutes): 25 of 27 scenes are good.** Its rules were written into the page before: a scene that misses is flown four more times in turns with Phase 7, and the middle of the five counts. A picture after more than 100 ms in any flight stays a miss. 95% of the pictures, Phase 7 / Phase 8:

| Scene | Garden suburb | Old town | Grid city |
| --- | --- | --- | --- |
| Quiet street, day | 20 / 20 | 19 / 19 | 18 / 18 |
| Middle of the city, day | 20 / 20 | 18 / 19 | 19 / 19 (five pairs) |
| Whole city, day | 19 / 19 | 18 / 18 | 20 / 18 |
| 1,000 people, day | 20 / 20 | 18 / 19 | 21 / 19 |
| Quiet street, rainy night | 19 / 19 | 19 / 19 | 21 / 19 |
| Middle of the city, rainy night | 18 / 18 | 18 / 19 | 20 / 19 |
| Whole city, rainy night | 18 / 19 | 20 / 20 | 18 / 18 (five pairs), **one picture after 1,196 ms and one after 106** |
| 1,000 people, rainy night | 18 / 19 | **21 / 21** (five pairs), **one picture after 144 ms** | 18 / 18 |
| Middle at 600×, day | 18 / 19 | 21 / 20 | 18 / 18 |

- **The scene that was 2 ms slower than Phase 7 is not slower any more:** the middle of the grid city by day, 20 pairs of flights at four times. The middle of the differences is 0 ms each time. In no scene is Phase 8 more than 1 ms slower.
- **The page does not get slower over time.** That same scene had 19 / 19 ms after 3 minutes, 18 / 18 after 15, 21 / 20 after 30 and 18 / 18 after 43. So the time goes up and down in both versions, and the small fixed sum does too (3 ms, and up to 6 between minutes 30 and 40). That points to the Mac, and not to Phase 8. In the container, the memory of the page stays the same over eight flights.
- **Miss 1, the old town with 1,000 people on a rainy night:** 21 ms in the middle of five pairs, in both versions. The single flights have 20 or 21. One picture of Phase 8 came after 144 ms.
- **Miss 2, the whole grid city on a rainy night:** 18 ms in both versions, but one picture of Phase 8 came after 1,196 ms, and one after 106.
- **The cause of these three late pictures is unknown.** All three were with Phase 8, and none with Phase 7. **The run cannot rule out the code:** the page does not write down its longest work for one picture, and three out of three with Phase 8 happens by chance in 1 of 8 cases. What speaks against the code: in the container, the longest work for one picture in these two scenes is 34 ms with Phase 8 and 31 with Phase 7 (four flights each). From the flight with 1,196 ms to the next one, the page's work and the fixed sum both got faster in both versions (sum 6 and then 3 ms), so something on the Mac changed at about that moment. The owner had `caffeinate`, which keeps the Mac awake, set for 40 minutes, and the run took 48. It may have ended then. That is a guess, and it does not explain the 144 ms.
- **Payday** took 10 to 13 ms at the start and 11 to 15 at the end.

**No limit was changed. The owner accepted both misses for Phase 8 only** (§13).

**The two older runs.** One page shows the garden suburb and the grid city as they were in the finished Phase 7 (`4a01d74`) and with the final code (`0a4c41f`, the same simulation as this report, and the picture before the repairs of §6), in turns, nine scenes each.

**The first run (2026-12-31, 05:53 UTC, 24 minutes): 9 of 18 scenes are good, all nine of the garden suburb and none of the grid city.** 95% of the pictures come at most so many ms after the one before, Phase 7 / Phase 8:

| Scene | Garden suburb (first) | Grid city (second, after 11 minutes) |
| --- | --- | --- |
| Quiet street, day | 20 / 20 | **21 / 21** |
| Middle of the city, day | 20 / 19 | **21 / 21** |
| Whole city, day | 19 / 19 | 20 / **21** |
| 1,000 people, day | 19 / 19 | **22 / 21** |
| Quiet street, rainy night | 20 / 19 | **21 / 21** |
| Middle of the city, rainy night | 19 / 18 | **21 / 22** |
| Whole city, rainy night | 20 / 19 | **23 / 22** |
| 1,000 people, rainy night | 19 / 19 | **22 / 23** |
| Middle at 600×, day | 20 / 20 | **22 / 23** |

- **Never more than 1 ms slower than Phase 7.** No picture came after 100 ms (the slowest after 86 ms in the garden suburb and 98 in the grid city, both in Phase 7), and the sharpness is 1.25 everywhere.
- **The garden suburb with 83 of 100 households with a car keeps every limit,** also those that Phase 7.5 missed.
- **The grid city misses the 20 ms in all nine scenes with Phase 8, and in eight with Phase 7.** The page's work is over 8 ms in two scenes with Phase 8 (9 ms with 1,000 people by day and at 600×) and in one with Phase 7 (9 ms, whole city on a rainy night).
- **The same Phase 7 code had 17 to 20 ms in the grid city in both runs of Phase 7.5.** So something probably slowed the page down in the second half of this run. What it was is not known: the Mac was plugged in, not hot, and did nothing else.

**The second run (2026-12-31, 08:55 UTC, 14 minutes, the same code): 8 of 9 scenes of the grid city are good.** It was made to find out whether the code or the page's state was the reason. The paydays came first and then only the grid city, in a new window. It does not replace the first run.

| Scene in the grid city | Phase 7 / Phase 8 |
| --- | --- |
| Quiet street, day | 19 / 19 |
| Middle of the city, day | 18 / **20** |
| Whole city, day | 18 / 19 |
| 1,000 people, day | 19 / 20 |
| Quiet street, rainy night | 19 / 19 |
| Middle of the city, rainy night | 19 / 19 |
| Whole city, rainy night | 18 / 18 |
| 1,000 people, rainy night | 20 / 20 |
| Middle at 600×, day | 20 / 19 |

- **Every scene keeps the 20 ms, the 8 ms of the page's work (at most 7), the 100 ms and the sharpness.** One picture came after 125 ms, in the first 5 seconds of the first scene, which the limit leaves out.
- **One miss in that run, gone in the last one:** the middle of the city by day is 2 ms slower than Phase 7, and 1 is allowed. In the first run, both versions had 21 ms in this scene. The page's work was 6 ms in both. Over all 27 pairs of both runs, Phase 8 is 0.04 ms slower on average. Chance is likely. A part may come from Phase 7.5, which added shelters and signs to the picture and had 1 ms more than Phase 7 in this same scene (17 / 18). Up to these two runs, Phase 8 had changed nothing in the package that draws (`presentation`). Neither reason is proven.
  On 2026-12-31, the owner decided that it goes to the audit as a miss, without an exception. The last run closed it.
- **The small fixed sum took 2 to 3 ms from the start to the end** (whole milliseconds: mostly 2 during the paydays and nearly always 3 during the scenes). That rules out a large slowdown as in the first run, but not a small one. The first run did not have this sum.
- **The slow second half is not new.** In the first run of Phase 7.5, the city that came last was over the limit in both versions in five scenes, and it kept the limits much better when it was measured first. The last run of 48 minutes did not get slower, so the page itself is probably not the reason. What it was is unknown.

### 4.2 Payday

The limit is new: the whole event in at most 20 ms on the M1 Pro, in weeks 2 to 5.

| Safari on the M1 Pro, five paydays each | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Step 1 (`9cb480f`) | 9 to 10 ms | 5 ms | 9 to 12 ms |
| Final code (`0a4c41f`, the same simulation as this report), at the end of the first run of §4.1 | **16 to 31 ms** | **12 to 29 ms** | **27 to 30 ms** |
| Final code, at the start and at the end of the last run | **10 to 13 and 11 to 15 ms** | not measured | not measured |
| Final code, at the start of the second run | 10 to 11 ms | 9 to 10 ms | 9 to 13 ms |

**The final code keeps the limit in a new window, and missed it after 20 minutes of the first run.** The simulation was the same: the check numbers of the three cities agree. So the code of steps 2 and 3 alone is not the reason: the same code took 9 to 13 ms in the second run. In the container, no difference between step 1 and the final code can be seen, but the times there are rough (11 to 31 ms, with four runs at once). **Open:** the old town took 5 ms with step 1 and 9 to 10 ms with the final code. In the first run, saving took about twice as long too (88 to 94 ms, and 38 to 56 in the second).

### 4.3 The simulation

**On the M1 Pro, every limit for 10,000 people is met.** The owner ran `pnpm bench:reference` with the final code (`cd113ba`, which differs from the end of this branch only in documents and this result). "Before" is the run at the end of Phase 7 (`306bcaa`, one day earlier). Each has one run, for grid city, old town and garden suburb:

| 10,000 people, M1 Pro | Limit | Phase 7 | Final code |
| --- | --- | --- | --- |
| One wake-up with its decision, 95% of all | 0.04 ms | 0.026, 0.030, 0.027 ms | **0.027, 0.031, 0.028 ms** |
| Planning a day for one person, 95% | 0.05 ms | 0.015, 0.016, 0.016 ms | 0.015, 0.016, 0.018 ms |
| One day | 10 s | 1.7, 1.9, 1.9 s | 1.7, 1.9, 1.9 s |
| Memory after a week | 250 MB | 85, 123, 91 MB | 87, 126, 93 MB |
| Saving | 1 s | 40, 40, 39 ms | 43, 43, 43 ms |
| Loading | 2 s | 140, 170, 161 ms | 171, 202, 192 ms |

The file is `bench-results/reference-m1pro/2026-12-31-cd113ba.json`. All 45 limits that count for the phases are met. The 27 for 15,000 people only inform, and three of them are missed (§10, T4). One day of a town with 50,000 people, which has no limit, took 12 minutes, and 10 at the end of Phase 7 (715 and 617 seconds: 16% longer, one run each, cause not known).

The version before Phase 8 (`6c8a54a`) and the final code ran side by side in the container, before / after, for grid city, old town and garden suburb:

| 10,000 people | Limit on the M1 Pro | Container, before / after |
| --- | --- | --- |
| One wake-up with its decision, 95% of all | 0.04 ms | 0.062 / 0.063, 0.077 / 0.079, 0.071 / 0.072 ms |
| Planning a day for one person, 95% | 0.05 ms | 0.034 / 0.034, 0.037 / 0.042, 0.043 / 0.041 ms |
| One day | 10 s | 3.8 / 3.8, 4.2 / 4.3, 4.6 / 4.5 s |
| Memory after a week | 250 MB | 87 / 87, 125 / 126, 93 / 93 MB |
| Saving | 1 s | 96 / 102, 80 / 83, 74 / 91 ms |
| Loading | 2 s | 295 / 415, 344 / 413, 321 / 381 ms |

- **A wake-up takes 1 to 3% longer than before,** in the container and on the M1 Pro. In the container it is above the limit in both versions, as in every phase, because its processor is about half as fast. The limit counts on the M1 Pro, where it is met.
- **Loading takes 19 to 41% longer** (19 to 22% on the M1 Pro) and stays far below its limit.

**A save stops growing.** With steps 1 to 3 and before the change of the timetable, over 90 days in each large city:

| | After 14 days | After 90 days | Limit |
| --- | --- | --- | --- |
| The three cities | 8.73, 8.58, 8.69 MB | 8.77, 8.63, 8.74 MB (+0.5%) | +10% |

## 5. The older misses that are repaired

Phases 7 and 7.5 ended with ten of 36 weeks that failed, which the owner had accepted for these phases only. On 2026-12-31, the owner chose "Repair them first". Three misses are gone, and no target was changed:

| Miss | Before | Repair | Now |
| --- | --- | --- | --- |
| One child with a single meal on a Wednesday (8 weeks, in four cities) | 1 meal | Families with a small child go shopping when fewer than 4 meals for each person are left, and not 3 | At least 2 meals |
| Too few late buses from 17:00 to 18:00, 1% asked (garden suburbs 2 and 5) | 0.3 to 0.98% | 83 instead of 80 of 100 households in a garden suburb have a car, and the buses have a timetable for 26 instead of 25 km/h. The owner chose both | 2.0% and more in garden suburbs 1 to 6. The Reviewer with garden suburbs 7 to 10 and grid cities 7 and 8: 1.8% and more |
| Groceries after 20:00 in the small district, at most 2 households allowed | 3 with seed 1 after the new prices, 27 of 160 with seeds 1 to 12 | The same as in the first row | 1 of 124 with seeds 1 to 12. The Reviewer with seeds 13 to 24: 0 of 140, and 11 of 167 before |

The exception for garden suburb 5 is no longer in the test of the week.

**The timetable was a second repair.** With tickets, a few people go other ways, and garden suburb 2 in the rain fell to 0.98% (3 of 306 stops). One car more for 100 households would only have moved the miss to garden suburb 8, which is not in the test.
One hour has only about 300 stops, so this number jumps by a third of a percent with each bus. The tighter timetable lifts all cities and not single ones.

## 6. What is still not met from earlier phases

The owner accepted these misses for Phases 7 and 7.5 only. After ChatGPT's first review, their causes were looked for, and the picture was repaired (`motion.ts` in `presentation`). The simulation did not change, so its check numbers and the 36 weeks stay valid. **What is left is not met. No target was changed. The owner accepted it for Phase 8 only** (§13).

**What was wrong, and is repaired:**

| Cause | Repair |
| --- | --- |
| The picture lined up the cars of a street in the order of the simulation, and not as they really stand. So some waited for each other, with one of them on a zebra crossing until people got green | Cars in a lane keep the order in which they stand |
| A car drove onto a crossing although others stood right behind it | It stays at its line |
| A bus that had left its stop in the simulation, but was still before the crossing in the picture, drove over it without looking for people | It looks for them as at every crossing |
| A bus that turns round at the end of its line swung over those who wait at the stop | It goes further into the crossing. In the test, it touches somebody for less than half a second, and for 1.45 seconds before |
| A car that left its car park so late that a whole drive was over drove straight through the houses | It leaves the picture and comes back at its place |
| Cars that stand made no room for a fire engine | They go up to 0.6 m to the side |

**Contacts on zebra crossings. The goal is none.** Counted at 5×, from 17:00 to 17:30, in 12 large cities (grid city and garden suburb, seeds 1 to 6):

| | Different buses | Different cars | Pairs of a person and a vehicle | Seconds |
| --- | --- | --- | --- | --- |
| End of Phase 7.5 | 19 | 7 | 74 | 72 |
| Phase 8 with the old timetable (25 km/h) | 16 | 6 | 62 | 78 |
| Phase 8 with 26 km/h, before the repairs | 23 | 14 | 148 | 159 |
| **Phase 8, final code** | **2** | **2** | **4** | **3** |

- The four that are left last 0.7 to 1.0 seconds each. In all of them, somebody had waited their longest time for a vehicle (1.9 seconds) and then walked on. Each vehicle stood, or had just begun to drive slowly after its own longest time.
- In the old town with seed 1, there is one more from 17:00 to 17:10 (1.3 seconds). From 08:00 to 08:10, there is none in the three cities with seed 1 (2 before).
- **The Reviewer counted five other cities,** where nobody had looked for the causes: garden suburbs 7 and 8, grid cities 7 and 8 and old town 7, from 17:00 to 17:08. There are 4 pairs, all in garden suburb 7, and 27 before. So the rate can be higher in other cities than in the table: 4 pairs in 40 minutes, and 4 in 6 hours there.
- At normal speed, garden suburb 6 and grid city 5 have none from 17:00 to 17:10.
- The cars do not stand inside each other more than before: 0.04 to 0.29% of them touch another one (limit 0.5%).
- **The owner decided on 2026-12-31 to keep the 26 km/h timetable.** That did not accept the contacts, and the goal stays none.

| Other goals of Phases 7 and 7.5 | Before the repairs | Final code | State |
| --- | --- | --- | --- |
| At most 1 in 100 of the contacts near the camera is left. That is about 30 of 3,014 pairs, in the three cities with seed 1, ten minutes at 08:00 and at 17:00, at 5× | 195 pairs (6.5 in 100) | 118 pairs (3.9 in 100) | **Not met** |
| No vehicle is more than 120 m from its place because of people. Seeds 1, 3 and 4 of each character, 17:00 to 17:10 | Garden suburb 3: five vehicles; grid city 3: two. The others were not counted before | Garden suburbs 1, 3 and 4: four buses and three cars for 5 to 30 seconds, at most 137 m (two of them in garden suburb 3). Grid cities and old towns: none. In three concerts at 21:00: one bus (126 m) and one car (219 m for 35 seconds). **The Reviewer in other cities:** garden suburb 7 four vehicles (up to 193 m), garden suburb 8 two (up to 156 m), grid city 7 one (215 m for 5 seconds). Before the repairs, it was four, three and one | **Not met** |
| No contact with fire engines. Four engines in each city with seed 1 | Garden suburb 17 cars; grid city 19 cars, 4 buses and 3 people; old town 4 cars and 1 bus | Garden suburb 9 cars; grid city 19 cars, 2 buses and 4 people; old town 1 car and 1 bus | **Not met** |
| No contact at the end of a concert. The whole city from 21:00 to 21:10, seed 1, at 1× | Garden suburb 40, grid city 12, old town 8. None on a zebra crossing | 37, 9 and 1. None on a zebra crossing | **Not met** |
| People are at most 1.5 m to the side and 3 m behind their place | Up to 2.5 m and 8 m in Phase 7 | Three cities, 17:00 to 17:10: nine people are over it for a moment, at most 1.9 m to the side and 9.2 m behind. After a concert: up to 1.9 and 3.2 m | **Not met, rarely** |
| 95% of the stops have a shelter | | Met with the 300 cities that criterion 6 of the Phase 7.5 plan names. A wider sample of 160 garden suburbs has 94.7% | Met |

- **Vehicles far from their place for other reasons** are not in that goal. In four of the nine runs at 17:00, one or two of them stood in a full junction for up to four minutes, as in Phase 7, and up to 681 m from their place. The Reviewer found one in garden suburb 8 that was up to 598 m away and over 120 m for 255 seconds. It is the same before and after the repairs. In all runs, 1.6 to 3.9% of the cars and buses are more than one car length away (limit 5%).
- **Known:** a bus that catches up over a crossing can move up to 1.17 m in 50 ms for a moment (23 m/s, and 14 is meant), because the picture counts longer metres on a crossing than there are.
- **Two more repairs were tried and left out.** Letting people walk around a standing car and wait longer brought about a quarter fewer contacts with vehicles, but none fewer on zebra crossings, and it broke the limits of 1.5 and 3 m. Letting people come out of a building beside the road belongs to a correction that the owner keeps in Phase 9.

## 7. Deviations from the plan

| What | Why |
| --- | --- |
| At payday, the payments of the week are summed up after the bills and not before | With the first order, one row had the sales of one week and the costs of the week before. The Reviewer found it. No balance changes. The plan says so now |
| The repairs of §5 came with steps 1 and 2 | The owner's decisions of 2026-12-31 |
| Numbers that the plan did not have: a line costs the city 2,000 a week, a company keeps up to 20,000, and a shop keeps 500 | The plan left them to the Builder |
| `drivers.test.ts` looks at another parent | The one that it used was at lunch when the other one came back, because of the new way to shop. The test asks the same as before |
| At GitHub, the week of 10,000 people is a job of its own | Together with the unit tests, it reached the limit of 30 minutes. Every check still runs |
| The picture of moving cars and buses was repaired after ChatGPT's first review (§6) | The goals of Phase 7 count for Phase 8 too. The simulation did not change |
| The buses of the generated cities have a timetable for 26 km/h and not 25 (step 2) | The owner's decisions of 2026-12-31 (§5, §6) |
| Two tests have a longer time limit, and tests that live until Friday count as slow | The first payday is on day 5, so these tests simulate more days. No limit of the simulation was changed |
| One browser test may wait 150 instead of 60 seconds for its first 3D picture, as the tests beside it | It ran out of time twice on GitHub machines about half as fast as the others. It checks that a picture comes, not how fast. The Reviewer agreed |
| One browser test looks for "paused" after the first 3D picture and not before | It failed once on a slow GitHub machine, because the page cannot react while it draws that picture. The check and its time limit are the same |
| Three runs in Safari instead of one | The first had results that the code could not explain, and the third one measures the repaired picture (§4.1). All are in this report |

## 8. What to know

- **On the first payday, three of the four companies need money from outside** (not the general stores), and 103 to 113 of 150 shops need help. The tills are still empty then, because a city begins without customers of an earlier week. Criterion 2 begins after this payday, as the plan says.
- **Some margins are small.** 95.3% of the cars have a space in the tightest city (95% asked). With 85 instead of 83 cars for 100 households, one garden suburb would have a parking space for only 94.997% of its cars.
- **The companies are never in danger.** They earn far more than their weak shops lose. The limit for single shops is the one that says something.
- **Late is counted from 10 minutes on,** on the page and in the criteria only. The simulation keeps the exact times.
- **Old saves no longer load,** as planned.
- **Nobody reacts to prices, to money that is missing or to a delay,** except that people do not buy what they cannot pay.
- **50,000 people** are still far too slow. No city of the data packs has that size, and its limit belongs to a later phase.

## 9. The tests

| Check | Result |
| --- | --- |
| Build, lint, dependencies | Pass |
| Unit and property tests | 1,308 pass (1,258 after Phase 7.5) |
| The 36 weeks with the final code | All 36 pass |
| Browser tests in Chromium, and the week of each character | Run by GitHub for each pull request. They passed for all steps, after two runs that failed on the waiting time of §7 |

No test is skipped, and no criterion of a test was lowered.

## 10. Early validation: four objectives beside the criteria

The owner approved them on 2026-12-31 (§9.1 of the [plan](phase-8/PHASE_8_PLAN.md)). They are not criteria of this phase, replace none, and prove nothing for the release. Another thread builds them. The details are in `phase-8/EARLY_VALIDATION.md`, which is complete with #122.

| # | Objective | State on 2026-12-31 |
| --- | --- | --- |
| T1 | 90 days in the three large cities | No invariant is broken, saving on day 45 changes nothing, and every number is inside its limit (#122) |
| T2 | Counting contacts every night | Built (#122). Its first count agrees with §6 within two pairs for each goal, and misses the same six goals. So this job is red. The owner accepted these misses for Phase 8 only (§13), and the goals stay |
| T3 | A nightly run that can be trusted | Built (#121). None of the 8 red runs of the last 15 was a fault of the simulation |
| T4 | 15,000 people on the M1 Pro | Built (#121) and run. Grid city and garden suburb meet all nine limits. **The old town misses three of nine:** a wake-up takes 0.353 ms (0.04), planning a day 0.365 ms (0.05), and the start of rain 122 ms (50). A day takes 9.9 s there and about 3 s in the other two. The cause is not looked into in this phase |

## 11. What this means for later phases

- **Consequences of lateness** can listen to `journeyArrived` or ask `journeyTimes`. `mobility` does not have to change for it.
- **Stock and lorries** are described in §12 of the plan, for the time after 3.0.
- **The picture still has little time left,** as after Phase 7.5.

## 12. The owner's rules for all phases

| Rule | Evidence |
| --- | --- |
| Works offline | No new request to another computer, and no new dependency |
| Safari on an M1 Pro with 16 GB | §4 |
| No unnecessary complexity | One new file in `economy`, one new question to the simulation, and no new package |
| What worked still works | All tests of the phases before run, and all 36 weeks pass |

## 13. The owner's decision

On 2026-12-31, after the formal audit, the owner decided:

> Accept the open misses for Phase 8 only. Keep all original numerical targets unchanged. Document the six contact goals and two Safari performance scenes as explicit Phase 8 exceptions. […] Phase 9 planning must independently evaluate every exception and decide whether to repair it. Do not carry any exception forward automatically, and do not treat this decision as evidence that the underlying targets have been met.

| # | Exception for Phase 8 only | Target, unchanged | Result |
| --- | --- | --- | --- |
| 1 | Contacts on zebra crossings | None | 4 pairs in 12 large cities, 17:00 to 17:30. Outside this count, one more in old town 1 and four in garden suburb 7 (§6) |
| 2 | Contacts near the camera | At most 1 in 100 is left | 3.9 in 100 |
| 3 | Vehicles far from their place because of people | None over 120 m | 7 in nine cities at 17:00 (up to 137 m) and 2 after three concerts (up to 219 m). In the Reviewer's cities, up to 215 m |
| 4 | Contacts with fire engines | None | 9, 25 and 2 (garden suburb, grid city, old town) |
| 5 | Contacts at the end of a concert | None | 37, 9 and 1 (the same cities) |
| 6 | People far from their place | At most 1.5 m to the side and 3 m behind | Nine for a moment, up to 1.9 m and 9.2 m |
| 7 | Safari: the old town with 1,000 people on a rainy night | 20 ms, and no picture after 100 ms | 21 ms, and one picture after 144 ms |
| 8 | Safari: the whole grid city on a rainy night | No picture after 100 ms | One after 1,196 ms and one after 106 ms |

Numbers 1 to 6 belong to criterion 11 (§6), and 7 and 8 to criterion 12 (§4.1). Both criteria stay "not met".
