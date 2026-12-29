# Phase 7, first half: order in the streets

**Status:** steps 1 to 4 are built and merged, and this report is step 5. **The owner accepted the first half on 2026-12-29 and gave the go for steps 6 to 10** (the city events; step 9 is asked again after step 8). The words were "Go", after a list of the last open points. The two exceptions of §6, E and F in that list were not answered one by one, and the "Go" is read as covering them.

**In short**

- People and vehicles make room for each other. Of the contacts of Phase 6, 6 to 7 in 100 are left. The goal was 1 in 100. The owner accepted this as an exception.
- Cars use real car parks, and each city has its own train stations with stairs that people climb.
- In Safari, the grid city and the old town keep all limits. **In the garden suburb, four of nine scenes were late in the full run** (21 to 22 ms, limit 20). In the owner's last comparison, 39 minutes long, these four scenes kept the limit in every round, and Phase 7 was not slower than Phase 6. The owner counts the speed as met (§6, C).
- **§6 is the decision brief:** each point with its result, its criterion, and what the owner decided.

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
| 1 | At most 1% of the people outside are inside another person | In all 24 windows (two seeds, three cities, 08:00 and 17:00, ten minutes each, at 1× and at 5×), with the repair of 2026-12-29: at 1× 0.27 to 0.78%, at 5× 0.23 to 0.68%. Before the repair, the grid city had 1.06 and 1.08% at 17:00 at 1× | Met |
| 2 | Nobody moves to the side faster than 1 m a second, and nobody changes direction more than twice a second | In the same windows: at most 1.00 m a second. More than two changes in a second: in at most 0.002% of the moments at 1×, and 0.021% at 5× | First part met. **Second part not met, rarely.** Accepted on 2026-12-29 (§6, E) |
| 3 | At most 1 in 100 of the contacts of people and vehicles is left, and none on zebra crossings. Nobody in a house, a stairway or on the road | 6 to 7 in 100 are left near the camera. On zebra crossings, 14 and 37 at 1× (seeds 1 and 2). In houses as in Phase 6, 0.15 to 2.5% of the people, as far as we see at doors. The road: §6, F | **Not met.** The contacts near the camera and the edge of stairs are accepted exceptions. Zebra crossings go to step 6. Three kinds of crossing the road are accepted exceptions (§6, A, B and F) |
| 3a | How far everybody is from their place in the simulation | Cars and buses further than one car length: 0.7 to 2.4% (limit 5%), and because of people 0.2 to 0.5% (limit 5%), at most 75 m (limit 120). To the side: at most 2.1 m instead of 1.5, in less than 0.001% of the moments. Behind: at most 31 people in ten minutes are more than 3 m behind, and in the grid city at 17:00 some of them up to 8 m, for some seconds | Met for cars, buses and trains. **Not met for people, rarely.** Accepted on 2026-12-29 (§6, E) |
| 4 | The simulation does not notice the picture | `life.test.ts`: the same state after a day in each large city, with and without the picture | Met |
| 5 | Car parks | Step 2, seeds 1 to 6: at the worst full hour of a week, at least 95% of the cars have a space. Never two in one. Every car park can be reached in the simulation, for 100 seeds of each city | Met in the simulation. **In the picture,** 3 to 7% of the ways in have no room for the turn (§5), accepted on 2026-12-29 |
| 6 | Everybody finds their car, and the criteria for late workers and small children hold | `pnpm test:week`: 6 of 6, seed 1. With seeds 1 to 6, the test stops in 4 of 18 weeks at the meals of one small child (§6, D). All other checks of these four weeks pass | Met, with the exception for one garden suburb (§4) |
| 7 | Stations | 300 cities, 1,800 platforms: 97 in 100 have their own stairs, the others the bridge over the track. No part touches a building. The low houses take at most 1% of the beds of a city (seeds 1 to 10, limit 2%). People climb the stairs, wait and come back without a jump: `life.test.ts` for a day in each large city, and `station.test.ts` | Met, with the flaws of §5 |
| 8 | All criteria and limits of earlier phases | Simulation: all 42 limits hold on the M1 Pro. Picture: §3. Rainy weeks (`RAIN=1`), seeds 1 to 6 of each city: the test passes for 13 of 18 (14 in Phase 6), and 12 keep the criterion | Speed: counted as met by the owner after the last comparison (§6, C). **Rainy weeks: not met in 6 of 18.** Two are accepted, four are as in Phase 6 (§6, D) |
| 9 | The owner likes it | The stations, 2026-12-29: "wow yeah i like it!" The rainy nights: "they look the same to me lol" | The whole first half is for the review |

**Tests:** 1,215 unit and property tests, the week and 27 browser tests pass, and none is skipped. At night, the long tests passed on Linux after step 2. On macOS they did not start, because GitHub had no free machine.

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
- **What it does not show:** the cause. The last comparison (§6, C) found no slowdown over 39 minutes. In the full run, nobody measured the heat, and Phase 6 kept these four limits in its full run of 2026-12-27 (95%: grid city 17 to 20 ms, old town 18 to 20, garden suburb 17 to 19, and 25 on the rainy quiet street). 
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
| Late buses in the rain, where 1% is asked: 0.98% in garden suburb 2, and 0.3% in garden suburb 5 | 2026-12-29 |
| The rare misses in where people walk (§6, E) | 2026-12-29 |
| Small flaws of the picture (§6, G), with the stairs in front of drives | 2026-12-29 |
| 6 to 7 in 100 of the contacts of people and vehicles near the camera, where 1 is asked. **Only for Phase 7:** the 1% stays for later phases | 2026-12-29 |
| People who cut through the edge of the stairs of a station | 2026-12-29 |
| Crossing the road on red to the stairs of a station, between two doors with a contact in 3 of 100, and at two bends (§6, F) | 2026-12-29 |

## 5. Known flaws

- **Vehicles jump.** In the six windows with seed 2, 116 cars and buses jump by more than 4.5 m (64 in step 2). Most waited for people at the exit of a car park and could not catch up.
- **Cars vanish from their space.** At 17:00, about one in seven cars that leave a car park does so, because the lane was not free in time (184 cars, step 3).
- **Far away, nobody makes room.** People and vehicles do it within 150 m of the camera (200 m in step 1), for the speed. Between 150 and 200 m, there were 29 contacts in four minutes in the garden suburb, after 7 before.
- **People cross the road between two doors.** Phase 6 allows this on a street without a crossing. Now more people do it, between a car park and the building opposite: in the grid city at 17:00, 337 people in five minutes, after 63 before.
- **Some cars vanish at the entrance.** 3 to 7% of the ways into car parks have no room for the turn from one side. Those cars vanish at the pavement and stand in their space at once.
- **Stairs in front of drives.** In 25 cities each, 6, 15 and 54 of 150 platforms (grid city, old town, garden suburb) have stairs before the drive of a family house, and its car goes through them.
- **Buses and stairs.** The corner of a turning bus goes through a pillar at the top of some stairs for a second or two (6 stairs in 4 of 24 cities).
- **People and stairs.** Some people who do not take the train cut through the edge of the stairs. On the way to the stairs, nobody waits for green.
- **One platform of each station stays empty,** because the simulation has one place for both directions.
- **Cars without a space** stay on the grass at their building until their next drive, at most 71 in one city at the worst hour.

## 6. Decision brief

No criterion is changed here. On 2026-12-29 the owner decided several points, mostly in two comments on this pull request ([scope and limits](https://github.com/moohalem/MiniatureCity/pull/105#issuecomment-8183332242), [exceptions](https://github.com/moohalem/MiniatureCity/pull/105#issuecomment-8186129824)). An accepted exception does not mean that the criterion is met. 

| | Point | Criterion met? | State |
| --- | --- | --- | --- |
| A | Contacts of people and vehicles | No | Accepted as an exception for Phase 7 |
| B | Contacts on zebra crossings | No | Goes to step 6. The goal stays none |
| C | Speed | In the full run no, in the last comparison yes | Counted as met by the owner |
| D | Rainy weeks | No, in 6 of 18 weeks | Two accepted. Four are the known child of Phase 6 |
| E | Where people walk | No, rarely | Accepted, with the larger numbers of the full count |
| F | People on the road and in the edge of stairs | No | Accepted: the edge of stairs, and three kinds of crossing the road |
| G | Other flaws of the picture | No criterion names them | Accepted, with the stairs in front of drives |
| H | People inside each other at 1× | Yes, after a repair | Repaired in this pull request |

**How A, B, E, F and H were measured:** two seeds, all three large cities, ten minutes from 08:00 and from 17:00, in steps of 17 ms (1× at 60 pictures a second) and 83 ms (5×), with the repair of H. That is one hour of the city for each seed and speed.

### A. Contacts of people and vehicles

- **Asked (criterion 3):** at most 1 in 100 of the contacts before Phase 7. **The owner decided:** what counts is the circle of 150 m around the camera, where people and vehicles make room. The whole city is only reported beside it.
- **Measured near the camera:** the camera can be anywhere, so the count lets everybody make room, as they do near a camera.

| Contacts in an hour of three cities | Phase 6 | At 1× | At 5× |
| --- | --- | --- | --- |
| Seed 1 | 3,011 | 223 (7.4 in 100) | 213 (7.1) |
| Seed 2 | 3,169 | 208 (6.6 in 100) | 188 (5.9) |

- **For comparison, one camera that stands still** in each city: 5 contacts are left of 198 in its circle. That is too few for a share. The Reviewer put eight cameras in each of six cities: 26 contacts are left in their circles, and 27 in the same places when everybody makes room. So the count above is a fair one.
- **The whole city, with such a camera:** 4,001 and 3,771 contacts, which is more than in Phase 6. The likely reason is the car parks, but nobody checked it. Outside the circle, nobody makes room, and somebody is at most four pixels wide there.
- The numbers of Phase 6 were counted in steps of 100 ms. The Reviewer counted seed 1.
- **In practice:** half of the contacts last less than a second, and nine in ten at most 2.3 seconds. In about two thirds, the vehicle had waited longer than its patience, and then it no longer stops for people.
- **Accepted by the owner on 2026-12-29** as an exception for Phase 7, not as reaching the 1%. Longer patience was tried in step 1. It helped in the morning, but made the evening worse and brought more contacts on zebra crossings.

### B. Contacts on zebra crossings

- **Asked (criterion 3):** none.

| Contacts on zebra crossings in an hour of three cities | At 1× | At 5× |
| --- | --- | --- |
| Seed 1 | 11 buses, 3 cars | 12 buses, 2 cars |
| Seed 2 | 12 buses, 25 cars | 19 buses, 2 cars |

- **Compared with Phase 6:** 43 with both seeds, in steps of 100 ms. At 1×, there are 51 now, which is not fewer. At 5×, there are 35.
- **Two causes:** first, buses that have waited longer than their patience and go on slowly to their stop just behind the crossing. Second, a car that got stuck behind others in the middle of a full junction while people had green. In one case, counted before the repair, 24 people walked through one such car, which is most of the contacts of seed 2 at 1×.
- **In practice:** about 21,000 people walk over zebra crossings in this hour.
- **The owner decided: this goes to step 6, and the goal stays none.** Step 6 must make room for buses behind a stop anyway. It repeats this count with the same seeds, windows and speeds, and names buses and cars apart. **That room does not help the car in a full junction.** Step 6 looks at this case too, and if contacts are left after it, the owner decides again.

### C. The speed

- **Asked (§7 of the plan):** 95% of the pictures at most 20 ms after the one before, in 26 of 27 scenes, and 25 ms on the garden suburb's quiet street on a rainy night.
- **Measured before (§3):** in the full run, four scenes of the garden suburb had 21 to 22 ms.
- **The last comparison** (the owner's M1 Pro in Safari, 10:50 UTC, 39 minutes, the window never hidden): the complete code of Phase 6 (`24108e8`) and of Phase 7 (`331645b`) in turns, first four rounds to warm the Mac up, then eight that count, with the same places in the order for both.

| 95% of the pictures, in ms | Phase 6, together | Each round | Phase 7, together | Each round |
| --- | --- | --- | --- | --- |
| Middle of the city, rainy night | 25 | 25, 25, 24, 23 | **19** | 20, 19, 19, 19 |
| Whole city, rainy night | 20 | 19, 20, 18, 20 | **20** | 20, 20, 20, 20 |
| 1,000 people, rainy night | 20 | 19, 20, 19, 20 | **18** | 18, 19, 18, 19 |
| Middle, 600×, day | 19 | 19, 19, 19, 19 | **19** | 20, 19, 18, 19 |

- **What it shows:** Phase 7 keeps the limit in all four scenes and all rounds, and it is not slower than Phase 6. It did not get slower over the 39 minutes. So the misses of the full run did not come back, and nothing points to Phase 7 as their cause. Their real cause is unknown.
- **What it does not show:** all 27 scenes in one run. The other 23 kept their limits in the full run.
- **The repair of H** came after this run. It changes one number and adds no work: moving everybody takes 11.0 ms with and without it in the container. It needs no new run.
- **The owner counts the speed as met** (2026-12-29). The whole city has no time left (20 of 20 ms), so the concert of step 8 must be measured early.

### D. Rainy weeks and the small child

- **Asked (criterion 8, from Phases 3, 5 and 6):** in a week with rain on Monday and Tuesday, every small child eats at least two meals a day, and in each single grid city and garden suburb, at least 1% of the bus stops on Tuesday from 17:00 to 18:00 are reached more than 3 minutes late.
- **Measured, seeds 1 to 6 of each city:** 12 of 18 weeks keep the criterion. The test passes for 13, because it leaves out garden suburb 5.
  - *Garden suburb 2:* 0.98%, which is 3 of 306 stops. A fourth would have been enough. **New since Phase 7, accepted by the owner on 2026-12-29.**
  - *Garden suburb 5:* 0.3%. In a dry week it was 0.6%, accepted on 2026-12-28. **The number in the rain was accepted on 2026-12-29.**
  - *Grid city 3, old town 2, 3 and 4:* one small child with only one meal on a day. **It is not the rain:** the same child has the same day in the dry week. The report of Phase 6 names it, and Phase 7 did not change it. The test stops there, so its other checks were run apart: all pass, dry and in the rain (grid city 3 has 4.4% late buses).
- **In practice:** the evening jam is weaker than asked in two garden suburbs when it rains.

### E. Where people walk

- **Asked:** at most 1.5 m to the side and 3 m behind (criterion 3a), and at most two changes of direction in a second (criterion 2).
- **Measured:** see criteria 2 and 3a in §2. In practice, nobody jumps because of it. Whoever is behind catches up by walking faster.
- **Accepted by the owner on 2026-12-29.** At that time, the known numbers were 1.75 m to the side and four people up to 8 m behind, from seed 1. The full count at 1× shows slightly more: 2.1 m, and up to 31 people in ten minutes more than 3 m behind. The Reviewer found 2.5 m to the side in old town 3, with and without the repair of H. The "Go" of the same day covers these numbers.

### F. People on the road and in the edge of stairs

- **Asked (criterion 3):** nobody steps into a house, a stairway or onto the road. **The owner decided:** crossing the road is fine when it leads to a real destination, such as a car park or a station, and is safe.
- **Measured, the road:** in the hour, 1,461 and 1,208 people are on the road away from a zebra crossing, 0.03 to 0.22% of the people at one moment. With seed 1, 92 in 100 of them go to or come from a door, or accompany somebody. Most of the other 8 in 100 are at two bends at the edge of the garden suburb, where the pavement cuts about 1 m into the road.
- **Is it safe?** 39 and 31 of these people touch a vehicle, 3 in 100. They are part of A.
- **Measured, the stairs:** in one grid city at 08:00, people are in the edge of stairs for about 110 seconds in ten minutes, all of them together.
- **Accepted by the owner on 2026-12-29:** the edge of the stairs, as a flaw of the picture. This does not cover crossing on red.
- **Measured, on the way to the stairs of a station:** nobody waits for green, because the simulation has only a minute for the stairs (§5.3 of the plan). In the hour, 861 of 1,284 people on this way use a zebra crossing (both seeds), and 767 of them while people do not have green. **No vehicle touches any of them** (counted in steps of 100 ms).
- **Three cases do not fully fit the owner's rule** that a crossing is safe and has a reason. They are accepted as exceptions with the "Go" of 2026-12-29:
  1. *On red to the stairs:* nobody is touched. To repair it, the minute on the stairs would have to become longer in the simulation, and trains, late workers and saves would change.
  2. *The 3 in 100 between doors who touch a vehicle:* a part of the exception in A.
  3. *The two bends in the garden suburb:* people only cut the corner by about 1 m there.

### G. Other flaws of the picture

Listed in §5: vehicles that jump (116 in one hour of three cities with seed 2) or vanish at car parks, a turning bus that clips a pillar, the empty second platform, cars that vanish at the entrance of a car park without room for the turn, and cars without a space on the grass. **Accepted by the owner on 2026-12-29.**

**Stairs in front of drives:** 6, 15 and 54 of 150 platforms (grid city, old town, garden suburb) have stairs in front of the drive of a family house, and its car goes through them. To repair it, the stairs would need other places, and fewer stations would have their own. **Accepted by the owner on 2026-12-29.**

### H. People inside each other at 1×

- **Asked (criterion 1):** at most 1% on average, at 1× and 5×. The report had only the numbers in steps of 100 ms, 0.32 to 0.88%.
- **Found by measuring at 1×:** 1.06 and 1.08% in the grid city at 17:00. With small steps, people begin to step aside a little too gently.
- **Repaired:** they now push away twice as fast, still at most 1 m a second. **All 24 windows keep the limit:** at most 0.78% at 1× and 0.68% at 5×. Contacts with vehicles did not change.

### What comes next

Steps 6 to 10 of the [plan](phase-7/PHASE_7_PLAN.md). ChatGPT audits Phase 7 once more as a whole, at its end.
