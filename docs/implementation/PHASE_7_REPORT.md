# Phase 7 report: order in the streets, and city events

**Status:** steps 1 to 8 are built, step 9 (the car bump) is left out, and this report is step 10. It is the document for the audit of Phase 7. **The phase is not accepted yet.** After the reviews the work stops, and nothing of Phase 7.5 or 8 begins before the owner gives a separate signal.

**In short**

- People and vehicles make room for each other, cars use real car parks, and each city has its own stations with stairs.
- Buses break down, buildings have fire alarms with a fire engine, and parks have concerts with an audience. A switch turns random events off.
- **Not everything is met.** §5 lists each miss. The owner has accepted most of them. On 2026-12-30 they accepted three small ones more, for Phase 7 only (§5, A, C and D). They did not accept 21 ms in one scene in Safari. The page was made faster, and that scene has 19 ms now. In that run, one single picture of another scene came after 155 ms (limit 100). It did not come again in three more runs (§6).
- All event scenes keep the speed limits in Safari, but one of them only when it was repeated. The benchmark of the simulation on the owner's M1 Pro keeps all 45 limits (§6).

The details of steps 1 to 5 are in the [report on the first half](PHASE_7_FIRST_HALF_REPORT.md), and those of steps 6 to 9 in §5.4 of the [plan](phase-7/PHASE_7_PLAN.md). This report gives the results and does not repeat all of it.

"Seed" is the number from which a city is made. Cities have 10,000 people. "Container" is a shared cloud machine, whose times only inform. 1× and 5× are measured in steps of 17 and 83 ms.

## 1. The objectives

| Objective | Result |
| --- | --- |
| People and vehicles do not go through each other | **Nearly.** 6 to 7 in 100 of the contacts of Phase 6 are left near the camera. The goal was 1 in 100 |
| Cars park in real car parks | Done, in all three cities |
| Three train stations that people use | Done |
| City events: a broken bus, a fire alarm, a concert | Done. About 1.4 a day in the city |
| A car bump | Left out. The owner said "Build it if it's easy", and a trial showed that it is not (§3) |
| The simulation gives the same result whether somebody watches or not | Done |

## 2. The architecture: approved and built

Approved are §2 of the plan, ADR-043 (events) and ADR-045 (what the picture may move).

| Approved | Built |
| --- | --- |
| The picture alone keeps people and vehicles apart | As approved: `apart` and `motion` in `presentation` |
| Car parks, the rescue station and the minute on the stairs in the simulation | As approved: `worldgen` and `mobility` |
| One new package, `cityevents`: one table, types as data, and one port that says which effects are active | As approved |
| `facilities`, `citizens` and `mobility` read these effects. Nothing is switched on and off again | As approved |
| No new engine, no new dependency | As approved |

## 3. The scope: planned and delivered

| Step | Pull request | Delivered |
| --- | --- | --- |
| 1 Keeping apart | #101 | As planned, with more contacts left than the goal |
| 2 Car parks in the simulation | #102 | As planned. The owner raised the number of cars |
| 3 Car parks in the 3D city | #103 | As planned |
| 4 The stations | #104 | As planned |
| 5 The first half is checked | #105 | As planned. The owner accepted the first half on 2026-12-29 |
| 6 Events and the bus breakdown | #108 | As planned, with room for the next bus behind the broken one |
| 7 The fire alarm | #109 | As planned |
| 8 The concert | #111 | As planned |
| 9 The car bump | none | **Left out.** In the trial, up to 197 cars waited on one street instead of 17, and one bus was 24 minutes late instead of 7. ADR-043 names it as the first thing to leave out |
| 10 The whole | this report | Also a small bench that measures the events on the M1 Pro (EV-7) |

## 4. The acceptance criteria

"Accepted" means that the owner accepted a miss. It does not mean that the criterion is met.

| # | Criterion, shortened | Result | State |
| --- | --- | --- | --- |
| 1 | At most 1% of the people outside are inside another person | First half, 24 windows: 0.23 to 0.78%. Finished code, seed 1, 12 windows: at most 0.71% at 1× and 0.61% at 5× | Met |
| 2 | Nobody moves to the side faster than 1 m a second, or changes direction more than twice a second | At most 1.00 m a second. Too many changes in at most 0.021% of the moments, and 0.025% at the end of a concert (Reviewer, garden suburb 4) | First part met. Second part **not met, rarely.** Accepted |
| 3 | At most 1 in 100 of the contacts with vehicles is left, none on zebra crossings, and nobody in a house, a stairway or on the road | Near the camera, 6 to 7 in 100 are left. Finished code, seed 1: 214 contacts at 1× (7.1 in 100) and 201 at 5× (6.7). Zebra crossings: §5 | **Not met.** Accepted for Phase 7 only |
| 3a | Cars and buses: at most 5% further than one car length from their place, and at most 5% more because of people, never more than 120 m | Average of a day: 0.7 to 2.4%, and 0.2 to 0.5% because of people. In the densest ten minutes (17:00 and 21:00, with and without events, three cities): 1.1 to 4.0%, and 0.5 to 1.4%. **A few of them are further than 120 m** | The shares are met. **The 120 m are not, rarely.** Accepted for Phase 7 only (§5, A) |
| 3a | People: at most 1.5 m to the side and 3 m behind | At most 2.5 m to the side, and some up to 8 m behind for seconds | **Not met, rarely.** Accepted |
| 4 | The simulation does not notice the picture | `life.test.ts`: the same state after a day in each large city | Met |
| 5 | Car parks: reachable, one car in a space, a space for 95% of the cars | Seeds 1 to 6: at least 95% at the worst hour of a week. In the picture, 3 to 7% of the ways in have no room for the turn | Met in the simulation. The flaw of the picture is accepted |
| 6 | Everybody finds their car, and late workers and small children stay within the limits | `pnpm test:week`: 6 of 6 with seed 1. With seeds 1 to 6, 4 of 18 weeks stop at the meals of one small child, as in Phase 6 | Met, with the known exceptions |
| 7 | Stations: stairs, platforms, no part in a building | 1,800 platforms: 97 in 100 have their own stairs, the others the bridge | Met, with accepted flaws |
| 8 | All criteria and limits of earlier phases | Rainy weeks: 12 of 18 keep the criterion. Cars that touch each other (limit 0.5%): 0.20% in grid city 3 and 0.30% in garden suburb 4, at 17:00 at 5× (Reviewer, step 6). Speed: §6 | **Not met in 6 rainy weeks:** two accepted, four as in Phase 6. The rest is met, except for one single picture that came later than 100 ms and did not come again (§6) |
| 9 | The owner likes it | The stations: "wow yeah i like it!" | Yes for the first half. **The events are for this review** |
| 10 | After a fire alarm, 90% of the workers are back 15 minutes after its end, and no small child is alone | 91 to 100% for alarms in the morning and at 14:00. **53 to 87% at 12:30 and 13:00,** because people are at lunch. No child was alone | Met outside lunch time. **At lunch time the owner decided** that whoever eats counts as present |
| 11 | People come to a concert, and all get home | 212 to 372 planned to come, and all but one came. All were home at 22:30 | Met |
| 11a | How often events happen, in 30 days | See below | Reported |
| 12 | Criteria 1 to 3a and the speed in the four densest scenes | People inside each other: below 0.01% at an emptied office, at most 0.6% with a broken bus, and 0.53 to 0.73% at the end of a concert, all in the whole picture. Close to these places it is more: up to 1.3% and 2.4%. Contacts with fire engines: §5, C. Speed: §6 | Criterion 1 met. Speed met in every scene, one of them only when it was repeated (§6). **Not met:** contacts (§5, B to D), and the 120 m (§5, A) |

**The events (EV-1 to EV-8):**

| # | Criterion, shortened | Evidence | State |
| --- | --- | --- | --- |
| EV-1 | Each type passes a scenario from beginning to end | `cityevents.test.ts`: scenarios 3, 5 and 6. Scenario 4 belongs to the car bump | Met |
| EV-2 | Nothing is left of an event | The same tests: the building opens, the bus line runs, the fire engine is back | Met |
| EV-3 | Two events at one place work together | Two alarms in one building, and two broken buses at one stop | Met |
| EV-4 | The same events in Node, in Chromium and after loading | The Chromium check runs a day with events. In the 30 days, a run that was saved on day 16 at 14:00 and loaded ends in the same state, in each city | Met |
| EV-5 | 30 days: the number fits the chances, and all end in time | See below. Every event ended within its limit. The rules for the state of the city were checked every hour | Met |
| EV-6 | A new type needs only data | `cityevents.test.ts`, with a type that exists only there | Met |
| EV-7 | At most 0.2 ms of CPU for each second of the city with 20 events | **M1 Pro,** with 20 events active all the time: 0.027 ms in the grid city, 0.027 in the old town and 0.031 in the garden suburb. A day with a concert takes as long as without one, measured in the container | Met |
| EV-8 | With events off, everything is as before | Compared each hour, for two days in three cities (step 6) and one day in two cities (step 7). `cityevents.test.ts` keeps checking it | Met |

**30 days with events** (large cities, seed 1, from Monday):

| Type | Expected | Happened | On days |
| --- | --- | --- | --- |
| Bus breakdown | 18 | 17 | 1, 3, 4, 5, 10, 11, 12, 13, 18, 19, 20, 21, 22, 24, 25, 26, 30 |
| Fire alarm | 18 | 15 | 2, 5, 6, 8, 9, 13, 16, 20, 21, 23, 25, 26, 28, 29, 30 |
| Concert | 9 | 9 | 1, 3, 9, 10, 16, 18, 21, 23, 29 |

- The days are the same in all three cities, because the dice depend on the seed and not on the city. The places differ.
- 5 days had no event, 10 had one, 14 had two and one had three.
- At 03:00, everybody was at home on all 30 days, in each city.

## 5. What is not met

### A. A few cars are stuck in the picture: accepted for Phase 7 only

- **Asked (criterion 3a):** no car or bus is more than 120 m from its place in the simulation because of people.
- **Measured** in ten minutes each, seed 1: in the grid city at 21:00 with a concert, 3 cars stood at a crossing for one to four minutes, until the end of the count. The simulation had them up to 1,000 m further on. In the old town at 17:00 it was one vehicle (232 m, for 10 seconds), and in the garden suburb 8, for at most 20 seconds each. Not all of them had waited for people.
- **The Reviewer measured other cities (seeds 3 and 4).** In three of four runs, one vehicle was more than 120 m behind for more than a minute, twice without any event: at 17:00 in grid city 3 (145 seconds, 311 m) and garden suburb 4 (80 seconds, 188 m), and at 21:00 with a concert in garden suburb 4 (110 seconds, 535 m). In garden suburb 4 at 17:00, more than 20 vehicles were too far behind, nearly all for 5 to 20 seconds.
- **The cause:** the three cars stand at their line although their time to drive on has come. It looks like the car of §5, B: cars in a full junction that wait for each other. We have not followed it for these three.
- **In practice:** a car that you follow can stand at a crossing for minutes. Nobody comes later in the simulation because of it.
- **Accepted by the owner on 2026-12-30, for Phase 7 only.** Step 6 tried two repairs for such cars, and both made something else worse.

**A correction:** the plan and the first version of this report said that 14 to 21% of the cars and buses are too far behind in the evening. That was a mistake of our count. It compared each car with the end of its line, but the simulation itself puts waiting cars behind each other. Counted like in `life.test.ts`, the share is 1.1 to 4.0%, and 1.9 to 4.3% in the Reviewer's runs.
Cars for which a street has no room are not drawn, and they are not in this share: up to 4.0% at 17:00. That is the approved rule of Phase 6.

### B. Contacts on zebra crossings: accepted for Phase 7 only

The goal is none. In two hours of the three cities (seeds 1 and 2), 5 buses and 32 cars touch somebody at 1×, and 8 buses and 7 cars at 5×. Before step 6 there were 23 and 28 at 1×, and 31 and 4 at 5×. 25 of the 32 cars are one car that is stuck in a full junction.

### C. Contacts of fire engines: accepted for Phase 7 only

- **Asked (criterion 12):** the same limits where a fire engine passes cars.
- **Measured,** four engines in each city: 6 people and 6 cars at 5×, and 4 cars and 2 buses at 1×. Most last less than two seconds, and one bus stood 10 cm too close for 11 seconds. In 1 of 114 buildings, the engine stands 0.75 m inside the stairs of a station.
- **Accepted by the owner on 2026-12-30, for Phase 7 only.** The goal of no contact stays.

### D. Contacts at the end of a concert: accepted for Phase 7 only

- **Asked (criterion 12):** the same limits in the ten minutes after a concert.
- **Measured** at 1×, three runs: 9 to 14 people in the whole city touch a vehicle. On zebra crossings, two cars do in one of the three runs, for 153 and 17 ms.
- They are of the same kind as the contacts that the owner accepted at 08:00 and 17:00. **Accepted by the owner on 2026-12-30, for Phase 7 only.** The goal on zebra crossings stays none.

### E. Accepted earlier

| What | Accepted on |
| --- | --- |
| 6 to 7 in 100 of the contacts near the camera, **for Phase 7 only** | 2026-12-29 |
| Garden suburb 5 with few late buses, dry and in the rain, and garden suburb 2 in the rain | 2026-12-28 and 29 |
| The rare misses in where people walk | 2026-12-29 |
| The edge of station stairs, stairs in front of drives, crossing on red to the stairs, and the other flaws in §5 of the first report | 2026-12-29 |
| At lunch time, whoever eats counts as present after an alarm | 2026-12-29 |

## 6. The speed

**In Safari on the M1 Pro,** 95% of the pictures come at most so many ms after the one before (limit 20). The page's work was at most 8 ms (limit 8), and the sharpness at least 1.25.

| Scene (2026-12-29, step 8) | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| An office with 76 people is emptied | 19 | 17 | 18, alone 18 |
| A full bus breaks down | 20 | 20 | **21,** alone 20 |
| A concert | 18 | 18 | 19, alone 18 |
| A concert in the rain | 17 | 19 | 18, alone 17 |
| The end of a concert in the rain | 19 | 19 | 18, alone 19 |

- **In the full run (22:43 UTC), 14 of 15 scenes keep the limit.** The late one was in the last city. **Alone (23:40 UTC), all five scenes of that city keep it.** The broken bus is then exactly at both limits: 20 ms, and 8 ms for the page. So there is no time left in this scene. The first half had the same difference between a long run and one city alone.
- **The owner did not accept the 21 ms** (2026-12-30). So the page does less work for each picture now. In this scene, its own work was the highest of all scenes (7 to 8 ms), and moving people and cars is the largest part of it.
  Lists that nearly always stay the same are no longer made again for every picture, and whoever is outside is looked up once and not twice. In the container, that is about 10% less work: the Reviewer measured a mean of 7.8 ms before and 7.0 after, in six runs of each version in turns. The Builder had about 20% in only two runs.
  **The picture stays exactly the same:** in the garden suburb and the grid city, all places and everything that is drawn were compared for 8 seconds. 
  **The full run was repeated on 2026-12-30** (328152d): in all 15 scenes, 95% of the pictures come after at most 19 ms, also with the broken bus (18, 18 and 19 ms; page 7 ms). But 14 of 15 scenes keep all limits: in the old town with the broken bus, **one single picture came after 155 ms** (limit 100 after the first 5 seconds).
- **That one picture did not come again.** In the container, the same scene ran three times in a browser that computes everything but does not draw, and no picture came later than 17 ms. That makes the page's own computing an unlikely cause, but the container is another machine and another browser. It can be the graphics or something else on the Mac. Then the same scene ran three times more in Safari (10:59 UTC): each time, 95% of the pictures came after at most 18 ms, and the slowest after 28 to 36 ms. **We do not know what caused the 155 ms.** Taken strictly, no full run has kept all limits in all 15 scenes at once, but every scene has kept them on the final code.
- The 27 scenes without events were measured in the first half (§3 and §6, C there). The owner counts that speed as met. Steps 6 to 8 did not repeat these scenes.

**The simulation on the M1 Pro:** the owner's run of 2026-12-30 at `306bcaa`, [`2026-12-30-306bcaa.json`](../../bench-results/reference-m1pro/2026-12-30-306bcaa.json). **All 45 limits hold.** Three of them are new, for EV-7, and their bench has been corrected and run again since (below).

| For grid city / old town / garden suburb | Limit | Phase 6 | Now |
| --- | --- | --- | --- |
| Creating the run | 10 s | 0.5 / 0.6 / 0.6 s | 0.6 / 0.6 / 0.6 s |
| One day | 10 s | 1.6 / 1.8 / 1.8 s | 1.7 / 1.9 / 1.9 s |
| Memory after the week | 250 MB | 81 / 118 / 89 MB | 85 / 123 / 91 MB |
| One wake-up with its decision, 95% of all | 0.04 ms | 0.026 / 0.030 / 0.027 ms | 0.026 / 0.030 / 0.027 ms |
| New: events, first version of the bench, for each second of the city | 0.2 ms | | 0.045 / 0.050 / 0.046 ms |

Apart from the last row, the benchmark runs without random events.

**The bench for EV-7 was corrected after ChatGPT's audit.** The first version ran for 20 minutes, but the fire alarms end after about 18, and in the old town only 17 events were active. Now it measures 15 minutes, and it fails if not exactly 20 events are active at the beginning and at the end. The owner's M1 Pro ran it at `81b23df` on the same day: **0.027 / 0.027 / 0.031 ms** ([file](phase-7/ev7-m1pro-2026-12-30.json)). The file calls the machine "local" and its result "not decisive", because only the long run may use the name of the reference machine. Processor, clean code and mains power are written in it.

**50,000 people, for information:** one day takes 617 s. That it is far too slow is not new, but Phase 7 made it about 14% slower:

| | Phase 4 | Phase 5 | Phase 6 | Phase 7, step 2 | Now |
| --- | --- | --- | --- | --- | --- |
| One day | 365 s | 488 s | 543 s | 626 s | 617 s |

The increase came with step 2, most likely with the car parks. Steps 3 to 8 added nothing. No city of the data packs has this size, and its limit belongs to Phase 9 (gate G8).

## 7. The tests

| Check | Result |
| --- | --- |
| `pnpm build`, `pnpm lint`, `pnpm deps` | Pass |
| `tools/checks` (deliberate violations) | 55 of 55 |
| `pnpm test:coverage` | 1,250 tests pass ([step 8](https://github.com/moohalem/MiniatureCity/pull/111/checks)). This pull request adds one |
| `pnpm test:week` | 6 of 6 |
| `pnpm test:e2e` in Chromium | 28 of 28 |

No test is skipped, and no limit of a test was lowered. Safari is not part of the automatic tests.

## 8. Deviations from the plan

| What | Why |
| --- | --- |
| No car bump | Not easy, as the owner had asked (§3) |
| People and vehicles make room within 150 m of the camera only | The speed. The owner accepted this place for the count |
| More households with a car: 65 of 100 in the grid city and 80 in the garden suburb | The owner chose it, to keep the evening jam |
| Rainy nights without the faint shadows of the moon | The speed. The owner saw no difference |
| Breakdowns happen only where the street behind the stop has 60 m or more | So there is always room for the next bus |
| 12 of 100 people with a plan to go out choose the concert, and 6 on a day off | With an equal choice, up to 1,370 would have come to a park for 400 |
| Two fire engines at one building: the picture shows the first one | They would stand inside each other |

## 9. Known limits and technical debt

- The flaws in §5 of the [first report](PHASE_7_FIRST_HALF_REPORT.md) are still there, such as cars that jump or vanish at car parks.
- People who get off a broken bus come out 20 to 27 m behind it in the picture.
- In 0 to 8 of the 40 parks of a city there is room in front of the stage for fewer than 400 people, in the smallest for 134. The others are there, but are not drawn.
- A command for a concert is for the next evening that people have not planned yet.
- Old saves no longer load.
- The counts of contacts are made with scripts by hand. No automatic test would notice if they got worse by a little.
- The dense scenes in Safari are run by hand.
- 50,000 people are far too slow, as before (617 s for a day on the M1 Pro, 543 in Phase 6).

## 10. Deferred work

| What | Where |
| --- | --- |
| Parked cars turn off their lights | Phase 9, the owner's decision of 2026-12-29 |
| People use the door and do not go through the wall | Phase 9, the same decision |
| Bus stops with shelters | Phase 7.5 (ADR-046) |
| A car bump | A later phase, as a further type of event |
| Real lines and lanes in the simulation, if the owner wants them | A phase of its own |

## 11. What this means for later phases

- **The accepted misses count only for Phase 7.** The 1% for contacts, none on zebra crossings, the 5% of criterion 3a and the 20 ms stay the goals of later phases.
- **The picture has no time left.** A full bus that breaks down is at 18 to 19 ms, and the limit is 20. Whatever adds to the picture must be measured in Safari early.
- **Phase 7.5** can use the rule for the room behind a broken bus (`motion.ts`). §12 of its plan is filled in before the owner is asked for the go.
- **Phase 8** meets a fire alarm in a shop as fewer sales, and concerts are free, as its plan says.

## 12. The owner's rules for all phases

| Rule | Evidence |
| --- | --- |
| Works offline | No new request to another computer, and no new dependency |
| Safari on an M1 Pro with 16 GB | §6 |
| No unnecessary complexity | One small package. The car bump was left out, and so were repairs that brought new problems |
| What worked still works | All tests of the phases before run. With events off, the city does the same as before step 6 |

## 13. What the owner and ChatGPT should judge

1. **The speed** (§6): whether one single late picture, which did not come again, stands in the way of the acceptance.
2. **The look of the events** (criterion 9).
