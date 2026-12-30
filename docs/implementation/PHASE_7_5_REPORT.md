# Phase 7.5 report: bus stops

**Status:** all three steps are built. **The owner accepted Phase 7.5 with documented deviations on 2026-12-30** (§10). ChatGPT audits the phase after this report is merged. Until the owner gives a new signal, the work stops.

**In short**

- Every bus stop has a sign, and about 95% (garden suburb) to 99.8% (grid city) of them have a shelter with a bench. People wait below it, and in the rain too.
- Buses stand completely behind the zebra crossing, and two buses fit where several lines stop.
- A click on a stop shows its lines, the next buses and who waits.
- **Not everything is met.** Two of 18 scenes in Safari miss a limit, ten of 36 test weeks fail as in Phase 7, and with more cities than the criterion names, 94.7% of the stops in the garden suburb have a shelter and not 95%. The owner accepted these four deviations for Phase 7.5 only. All goals and limits stay as they are.

The details of each step are in §5.5 to §5.7 of the [plan](phase-7-5/PHASE_7_5_PLAN.md). "300 cities" are those with seeds 1 to 100 of each character, with 10,000 people each. "Container" is a shared cloud machine, whose times only inform.

## 1. The architecture: approved and built

Approved are §2 of the plan and ADR-046.

| Approved | Built |
| --- | --- |
| One list of stops, calculated and not saved | As approved: `junctions.ts` in `mobility`, read through one port |
| The simulation decides where buses and people stop, the picture where sign and shelter fit | As approved: one new file, `bus-stop.ts` in `presentation` |
| Far-side stops only, one design of shelter, no limit on who waits | As approved |
| The two distances are data in the `cities` pack | As approved: pack 0.10.0 |
| No new package, dependency or transport system | None |

## 2. The scope: planned and delivered

| Step | Pull request | Delivered |
| --- | --- | --- |
| 1 Buses stand in the right place | #113 | As planned |
| 2 Stops in 3D | #114 | As planned. The Safari run was moved to the end of the phase (the owner, 2026-12-30) |
| 3 Information and report | this one | As planned |

## 3. The acceptance criteria

| # | Criterion, shortened | Result | State |
| --- | --- | --- | --- |
| 1, 2 | Every stop is behind its crossing and on its pavement, and no bus at a stop covers a zebra crossing | 300 cities, 12,742 stops: none wrong | Met |
| 3 | Two buses fit where several lines stop, also at a slight bend | 807 of 807 shared stops. Bends of 1 to 5 degrees with two and three buses in `motion.test.ts` | Met |
| 4 | The week with six seeds of each character, dry and with rain | 26 of 36 weeks pass. The other ten are the same as in Phase 7, for the same reasons: one child with one meal (8 weeks), and too few late buses with rain in garden suburb 2 and 5 (0.98% and 0.3%, 1% asked). In the dry week, garden suburb 5 has 0.6%, as before | **Not met in ten weeks, inherited from Phase 7.** Accepted for Phase 7.5 only (§10) |
| 5 | Nothing stands in a waiting bus | 300 cities: no lamp, tree, hedge, pillar or stairs | Met |
| 6 | A sign at every stop, a shelter at 95%, and neither in the way | 300 cities: signs everywhere. Shelters: grid city 3,802 of 3,808 (99.8%), old town 4,086 of 4,155 (98.3%), garden suburb 4,544 of 4,779 (**95.1%**). None touches a building, door, drive, way into a car park, stairs or crossing | Met in the 300 cities that the criterion names. **With 60 other garden suburbs it is 94.1%, and 94.7% with all 160.** Accepted for Phase 7.5 only (§10) |
| 7 | With 130 people at one stop, 1.25 m beside the road stay free | `bus-stop.test.ts` | Met |
| 8 | The speed in Safari on the M1 Pro | First run: 19 of 27 scenes good. Second run, on the final code: 16 of 18. Never more than 1 ms slower than Phase 7 (§4) | **Not met in two scenes.** Accepted for Phase 7.5 only (§10) |
| 9 | The same state in Node and Chromium, with and without the picture, and after saving and loading | The tests of the earlier phases, with the new fixed hashes of step 1 | Met |
| 10 | The owner likes the look by day and at night | "Yes I like it! But people waiting outside of designated shelter area" (2026-12-30). They fill the shelter first now (§5.7 of the plan) | Met, with the repair that the owner asked for |
| 11 | An older save is refused with both versions and the reason | `bus-stops.test.ts` | Met |
| 12 | A click shows lines, next buses and who waits, and they agree with the simulation | `bus-stops.test.ts` waits for the next bus at each stop of a town at noon: each one stands there in the second after the time that is shown. The Reviewer compared 230 more in large cities, at five times of day. A late bus is not shown any more once its time has passed (§5). Clicks in 3D and on the flat map in `bus-stop.test.ts`, `map.test.ts` and `app.spec.ts` | Met |
| 13 | Steps 2 and 3 change nothing in the simulation | The state hash after each of seven days is the same after step 1 and after step 3, in all three cities (seed 1) | Met |

## 4. The speed

**How it is measured:** one page opens the finished Phase 7 and Phase 7.5 side by side and shows the nine scenes of the speed check, the two versions one right after the other (§7 of the plan). Only the version that is shown computes and draws.

**The first run (2026-12-30, 21:22 UTC, `25b12fd`): 19 of 27 scenes are good.** 95% of the pictures come at most so many ms after the one before, Phase 7 / Phase 7.5 (limit 20, for the quiet street of the garden suburb on a rainy night 25):

| Scene | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Quiet street, day | 19 / 19 | 18 / 19 | **22 / 22** |
| Middle of the city, day | 19 / 18 | 19 / 19 | **22 / 21** |
| Whole city, day | 19 / 19 | 18 / 19 | 20 / **21** |
| 1,000 people, day | 18 / 19 | 20 / 20 | **21 / 22** |
| Quiet street, rainy night | 19 / 19, **one picture after 129** | 19 / 20 | 21 / 22 |
| Middle of the city, rainy night | 18 / 19 | 19 / 19 | 20 / 19 |
| Whole city, rainy night | 19 / 18 | 18 / 19 | **21 / 21** |
| 1,000 people, rainy night | 20 / **21** | 19 / 19 | 19 / 20 |
| Middle at 600×, day | 19 / 20 | 18 / 18 | **22 / 21** |

- **Never more than 1 ms slower than Phase 7,** and 0.26 ms on average. The page's work is at most 8 ms and the sharpness at least 1.25 everywhere.
- **Three misses by the rule of §7:** two scenes with 21 ms where Phase 7 has 20, and one with a single picture after 129 ms (limit 100).
- **In five scenes, both versions are over the limit,** all in the garden suburb, which was the last city of a long run.

**After this run,** a needless search in every picture was removed. In the container, it was nearly all of the extra work since Phase 7.

**The second run (2026-12-30, 22:30 UTC, `d911984`, the final code): 16 of 18 scenes are good.** Only the garden suburb, this time first, and the grid city. It does not replace the first run, and there is no third one.

| Scene | Garden suburb | Grid city |
| --- | --- | --- |
| Quiet street, day | 20 / **21** | 18 / 19 |
| Middle of the city, day | 19 / 19 | 17 / 18 |
| Whole city, day | 19 / 19 | 18 / 19 |
| 1,000 people, day | 20 / 20 | 19 / 18 |
| Quiet street, rainy night | 20 / 20 | 19 / 18 |
| Middle of the city, rainy night | 20 / 19, **one picture after 112** | 18 / 19 |
| Whole city, rainy night | 19 / 19 | 19 / 19 |
| 1,000 people, rainy night | 20 / 20 | 19 / 20 |
| Middle at 600×, day | 20 / 20 | 18 / 18 |

- **Two misses by the rule of §7,** both in the garden suburb: the quiet street by day has 21 ms and Phase 7 has 20, and the middle on a rainy night has a single picture after 112 ms (limit 100).
- **Again never more than 1 ms slower,** and 0.17 ms on average.
- **The garden suburb keeps the limits much better when it is measured first.** Phase 7 keeps them in all nine scenes, and Phase 7.5 in seven. In the first run, it came last, after 21 minutes, and both versions were over the limit in five scenes.

**The single long pictures (45 ms and more) come from the order of the test, most likely, and not from the version.** In all five runs of a city, nearly all of them are in the version that was shown second in the first scene: three times Phase 7.5 and twice Phase 7, with up to 87 ms. The order in which the cities were opened does not explain it: it was turned round for the second run, and the garden suburb still has them in Phase 7.5.
What causes them is not known. The two pictures over 100 ms (129 and 112) were both in Phase 7.5, in two different scenes, and neither came again in the other run.

**The owner accepted the two scenes that are left,** for Phase 7.5 only (§10). The limits do not move.

**In the container,** the page's work for one picture is about 2% more: 6.2 instead of 6.1 ms in the old town, and 5.7 instead of 5.6 in the grid city. That was before the last change. No drawing call is added.

## 5. What to know

- **Ten of 36 weeks fail exactly as in Phase 7 (criterion 4).** The owner accepted that for Phase 7.5 too (§10). What the owner accepted in Phase 7 counts for Phase 7 only: garden suburb 5 with few late buses, dry and with rain, and garden suburb 2 with rain. For the one child with one meal on a Wednesday (grid city 3 and old town 2, 3 and 4, dry and with rain, known since Phase 3), there was no acceptance by name before. This phase changes none of it.
- **The next bus is the one of the timetable.** If a bus is late and its time has passed, the panel shows the one after it, as planned.
- **Some people still turn round on the spot on their way,** as before this phase: 1,328 walks of a Monday in the old town and 3,433 in the garden suburb (seed 1), and none in the grid city.
- **People inside each other: more, but within the limit of 1%.** 0.23 to 0.76% in six cities at 17:00, and 0.18 to 0.58% after step 1. The bench and the posts take some of the room of the people who wait.
- **People and vehicles in contact: fewer.** In the same six windows of ten minutes, 170 contacts and 169 seconds, and 184 and 188 after step 1. In single cities, it is up to 4 more or 11 fewer. The goals of Phase 7 (1 in 100, none on zebra crossings) are still not met, as the owner accepted for Phase 7 only. This phase was not to repair them.
- **In the garden suburb, about 1 stop in 20 has only a sign, and the share depends on the seeds.** With seeds 1 to 100 it is 95.1% with a shelter, with seeds 101 to 160 it is 94.1% (Reviewer, 2,718 of 2,889 stops), and with all 160 it is 94.7%. The search was not tuned further for this number.
- **Old saves no longer load,** as planned.
- **The counts of contacts are made with scripts by hand,** as in Phase 7. The 300 cities run with `CITIES=100`, and every test run looks at two cities of each character.

## 6. Deviations from the plan

| What | Why |
| --- | --- |
| The Safari run and the look come at the end of the phase, not before the merge of step 2 | The owner's decision of 2026-12-30 |
| Pillars of the train keep clear of a waiting bus too | In 90 cities, 4 stood in it |
| Nobody at a stop is pushed over the edge of the free strip | In a crowd, the first row was up to 0.33 m in it, already in Phase 7 |

## 7. The tests

| Check | Result |
| --- | --- |
| Build, lint, dependencies | Pass |
| Unit tests | 1,258 pass |
| `stops.test.ts` with 300 cities | Pass |
| Week and browser tests in Chromium | Run by GitHub for each pull request. They passed for steps 1 and 2 |

No test is skipped, and no limit of a test was lowered.

## 8. What this means for later phases

- **Phase 8** needs nothing of this phase. Its lorries take the place of a stop from the same function.
- **A station for buses** (Level 3) stays out of 3.0.
- **The picture has little time left,** as after Phase 7.

## 9. The owner's rules for all phases

| Rule | Evidence |
| --- | --- |
| Works offline | No new request to another computer, and no new dependency |
| Safari on an M1 Pro with 16 GB | §4 |
| No unnecessary complexity | One new file and one new question to the simulation |
| What worked still works | All tests of the phases before run |

## 10. The decision

On 2026-12-30, the owner accepted Phase 7.5 with these documented deviations, after two runs in Safari and one round of improvements:

| | Deviation | Target, which stays | How the owner accepted it |
| --- | --- | --- | --- |
| 1 | Quiet street of the garden suburb by day: 95% of the pictures after at most 21 ms (Phase 7: 20) | 20 ms | A specific exception for Phase 7.5 |
| 2 | Middle of the garden suburb on a rainy night: one picture after 112 ms | 100 ms | A documented anomaly of the measurement. Interference by the test is suspected, but **not proven** |
| 3 | Ten of 36 test weeks fail | All, with accepted exceptions only | A limitation inherited from Phase 7 |
| 4 | 94.7% of the stops in 160 garden suburbs have a shelter | 95% | A minor deviation |

- **The exceptions do not change the original targets, and they do not automatically carry forward to Phase 8.**
- There is no third round of optimization.
- ChatGPT audits the phase independently after the merge.
