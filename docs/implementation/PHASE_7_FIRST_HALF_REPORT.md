# Phase 7, first half: order in the streets

**Status:** steps 1 to 4 are built and merged, and this report is step 5. **The work stops here.** Steps 6 to 10 (the city events) begin only when the owner says so.

**In short**

- People and vehicles make room for each other. Of the contacts of Phase 6, 6 to 7 in 100 are left. The goal was 1 in 100.
- Cars use real car parks, and each city has its own train stations with stairs that people climb.
- In Safari, the grid city and the old town keep all limits. **In the garden suburb, four of nine scenes were late in the full run** (21 to 22 ms, limit 20). In two shorter runs of this city alone, with the same code on the same day, all nine kept it (§3).
- §6 lists what the owner decides.

"Seed" is the number from which a city is made. Cities are the large ones, with 10,000 people. The six windows are 08:00 to 08:10 and 17:00 to 17:10 in each of the three cities.

## 1. What was planned and what was built

| Step | Pull request | Delivered |
| --- | --- | --- |
| 1 Keeping apart | #101 | As planned, with more contacts left than the goal |
| 2 Car parks in the simulation | #102 | As planned. The owner raised the number of cars, so that the evening jam stays |
| 3 Car parks in the 3D city | #103 | As planned. Rainy nights became faster: the clouds hide the moon, so its faint shadows are gone |
| 4 The stations | #104 | As planned |

Nothing of the second half was built. There is no new package and no new dependency. The architecture is that of §2 of the [plan](phase-7/PHASE_7_PLAN.md) and of ADR-045.

## 2. The acceptance criteria

Measured on the finished code (`331645b`) if nothing else is said. The simulation has not changed since step 2, except for one more answer to a question of the picture (which cars are on their way to a space).

| # | Criterion, shortened | Result | State |
| --- | --- | --- | --- |
| 1 | At most 1% of the people outside are inside another person | 0.32 to 0.81% on average in the six windows, seed 1 | Met. Measured in steps of 100 ms, about as at 5×. At 1× the steps are smaller, and that was not measured apart |
| 2 | Nobody moves to the side faster than 1 m a second, and nobody changes direction more than twice a second | At most 1.00 m a second. More than two changes: in 0.008 to 0.017% of the moments | First part met. The second is rare, but not zero |
| 3 | At most 1 in 100 of the contacts of people and vehicles is left, and none on zebra crossings | Seed 1: 170 pairs of 2,379 (7%). Seed 2: 176 of 3,169 (6%), 22 of them on zebra crossings, where it was 14 before | **Not met** (§6, point 1) |
| 3a | How far everybody is from their place in the simulation | Cars and buses further than one car length: 0.7 to 2.4% (limit 5%), and because of people 0.2 to 0.5% (limit 5%), at most 75 m (limit 120). To the side: at most 1.75 m instead of 1.5, in less than 0.001% of the moments. Behind: at most about 3.6 m instead of 3, but **four people in the grid city at 17:00 up to 8 m,** for some seconds | Met for cars, buses and trains. For people, with rare exceptions |
| 4 | The simulation does not notice the picture | `life.test.ts`: the same state after a day in each large city, with and without the picture | Met |
| 5 | Car parks | Step 2, seeds 1 to 6: at the worst full hour of a week, at least 95% of the cars have a space. Never two in one. Every car park can be reached, for 100 seeds of each city | Met |
| 6 | Everybody finds their car, and the criteria for late workers and small children hold | `pnpm test:week`: 6 of 6 now, seed 1. Seeds 1 to 6 in step 2 | Met, with the exception for one garden suburb (§4) |
| 7 | Stations | 300 cities, 1,800 platforms: 97 in 100 have their own stairs, the others the bridge over the track. No part touches a building. The low houses take at most 1% of the beds of a city (seeds 1 to 10, limit 2%) | Met, with the flaws of §5 |
| 8 | All limits of earlier phases | Simulation: all 42 limits hold on the M1 Pro. Picture: §3 | **Met when the garden suburb is measured alone. Not met for four scenes in the full run.** The owner decides (§6, point 2) |
| 9 | The owner likes it | The stations, 2026-12-29: "wow yeah i like it!" The rainy nights: "they look the same to me lol" | The whole first half is for the review |

**Tests:** 1,211 unit and property tests, the week and 27 browser tests pass, and none is skipped. At night, the long tests passed on Linux after step 2. On macOS they did not start, because GitHub had no free machine.

## 3. The speed in Safari on the M1 Pro

95% of the pictures come at most so many ms after the one before. The limit is 20, and 25 for the garden suburb's quiet street on a rainy night. All runs show the code of step 4 (`0918ce6`), on 2026-12-29.

| Scene | Grid city, full run | Old town, full run | Garden suburb, full run | Garden suburb, alone | Garden suburb, comparison | Phase 6 in the comparison |
| --- | --- | --- | --- | --- | --- | --- |
| Quiet street, day | 19 | 20 | 20 | 19 | 20 | 19 |
| Middle of the city, day | 18 | 20 | 19 | 19 | 18 | 18 |
| Whole city, day | 18 | 20 | 18 | 19 | 18 | 18 |
| 1,000 people, day | 18 | 20 | 18 | 18 | 18 | 18 |
| Quiet street, rainy night | 18 | 20 | 21 (limit 25) | 19 | 19 | 26 |
| Middle of the city, rainy night | 19 | 20 | **21** | 20 | 19 | 21 |
| Whole city, rainy night | 18 | 20 | **21** | 19 | 19 | 19 |
| 1,000 people, rainy night | 20 | 20 | **22** | 19 | 18 | 19 |
| Middle, 600×, day | 19 | 20 | **21** | 20 | 18 | 18 |

- **The full run** (07:45 UTC, about 20 minutes, the garden suburb last): 23 of 27 scenes keep their limits. The page itself counts 22, because it does not know the 25 ms.
- **The comparison** (07:31 UTC, only the garden suburb) shows Phase 6 and step 4 in turns. All nine scenes of step 4 keep their limits, and none is more than 1 ms slower than Phase 6.
- **The garden suburb alone** (08:10 UTC, 7 minutes, about five minutes after the end of the full run, on the same page): all nine scenes keep their limits, two of them at exactly 20 ms.
- **What this shows:** the code keeps the limits when the garden suburb is measured alone, and Phase 7 made rainy nights faster. In the full run, four of these scenes were 1 to 3 ms slower than alone, after about 13 minutes of load. So the length of the run seems to matter, as with a warm Mac.
- **What it does not show:** the cause. Nobody measured the heat, and Phase 6 kept these four limits in a full run. Phase 7 may need a little more of the Mac over a long time. **Whoever watches the garden suburb for long on a rainy night may see 1 to 2 ms more than the limit.**
- The page's own work takes 5 to 7 ms (limit 8), and the sharpness never goes below 1.25. Graphics memory: at most 471 MB at a sharpness of 1.75 (limit 500; Phase 6: 459).
- All nine scenes of the old town are at exactly 20 ms. **The picture has no time left for the second half,** where a concert brings many people to one place.

**The simulation** ([run of 2026-12-28](../../bench-results/reference-m1pro/2026-12-28-14fea5b.json)): one wake-up of a person takes 0.026 to 0.030 ms (limit 0.04), as in Phase 6. A day with 50,000 people, which has no limit yet, takes 626 s instead of 543.

## 4. Exceptions and changes that the owner accepted

| What | When |
| --- | --- |
| Step 1 with 8 in 100 of the contacts, and a decision about the rest now | 2026-12-28 |
| More households with a car: 65 of 100 in the grid city and 80 in the garden suburb | 2026-12-28 |
| Garden suburb with seed 5: only 0.6% late buses in the evening, where 1% is asked | 2026-12-28 |
| Rainy nights without the faint shadows of the moon | 2026-12-29 |

## 5. Known flaws

- **Vehicles jump.** In the six windows with seed 2, 116 cars and buses jump by more than 4.5 m (64 in step 2). Most waited for people at the exit of a car park and could not catch up.
- **Cars vanish from their space.** At 17:00, about one in seven cars that leave a car park does so, because the lane was not free in time (184 cars, step 3).
- **Far away, nobody makes room.** People and vehicles do it within 150 m of the camera (200 m in step 1), for the speed. Between 150 and 200 m, there were 29 contacts in four minutes in the garden suburb, after 7 before.
- **Stairs in front of drives.** In 25 cities each, 6, 15 and 54 of 150 platforms (grid city, old town, garden suburb) have stairs before the drive of a family house, and its car goes through them.
- **Buses and stairs.** The corner of a turning bus goes through a pillar at the top of some stairs for a second or two (6 stairs in 4 of 24 cities).
- **People and stairs.** Some people who do not take the train cut through the edge of the stairs. On the way to the stairs, nobody waits for green.
- **One platform of each station stays empty,** because the simulation has one place for both directions.
- **Cars without a space** stay on the grass at their building until their next drive, at most 71 in one city at the worst hour.

## 6. What the owner decides

1. **The contacts that are left** (criterion 3): 6 to 7 in 100 instead of 1. More than half are vehicles that waited long for people and then drive on slowly, among them buses at crowded stops. In most of the others, somebody walks into a car or bus that stands. Accept them, or ask for more work before the events?
2. **The speed of the garden suburb** (§3). The four scenes are late only at the end of the full run. Accept that as it is, or ask for a search for more speed before the events? The Builder suggests to accept it, because the comparison with Phase 6 shows no scene that is more than 1 ms slower.
3. **The flaws of §5.** Which of them would disturb you?
4. **The second half.** Steps 6 to 8 are a bus that breaks down, a fire alarm and a concert. They need a go. Because the picture has no time left, the concert is the risk for the speed.
