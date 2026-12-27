# Phase 6 report: the city in 3D

**Status:** all seven steps are built. One of 27 scenes in Safari misses the limit for late pictures, and the owner accepted this one exception on 2026-12-27. **The owner accepted Phase 6 on 2026-12-27,** with the three rare flaws in long runs as they are. The work stops here, and nothing of Phase 7 begins before the owner gives a separate signal.

Steps are called "Phase 6 step 1" to "step 7" here.
"Container" is a shared cloud machine (4 cores, no graphics chip, Node 24.24.0). Its times only inform.
Cities have 10,000 people and seed 1 if nothing else is said.

## 1. The objectives

| Objective | Result |
| --- | --- |
| The whole city in 3D, with the look of Version 1 | Done, for three cities, three towns and the district. By day, at sunset, at night and in the rain |
| What you see is what happens | Done. Everybody and everything is in the picture once, in the same state as in the simulation. A few cars stand further back in their line than there (§4, criterion 6) |
| Streets with rules | Done. Traffic lights at every crossing, two lanes on main streets, people on pavements and zebra crossings |
| Following somebody | Done. A click on a person, car, bus or train, and the camera goes along, also into a bus |
| People react to the rain | Done. Umbrellas, hurrying, and a roof for at most five minutes |
| Four levels of quality | Done. Low, Medium, High and Ultra in a menu |
| 60 pictures a second on the M1 Pro in Safari | **26 of 27 scenes keep the limits.** One has too many late pictures, which the owner accepted as an exception (§6.1) |

To see it: `pnpm install`, then `pnpm --filter @cityscape/web exec vite`. Or open the owner's page of the city in Safari.

## 2. The architecture: approved and built

The approved one is ADR-042, with [PHASE_6_PLAN.md](phase-6/PHASE_6_PLAN.md).

| Approved | Built |
| --- | --- |
| One new package, `presentation`, which knows no code of the simulation | As approved. The rule `layer-presentation` checks it |
| One new dependency: Three.js, bundled | As approved, and no other |
| No second, finer simulation near the camera (S1, S2) | As approved. `motion.ts` only puts people beside each other and cars into lanes |
| The view asks for what changed: `city.moves` | As approved. What it answers is not part of the state, and is kept only while somebody asks |
| Traffic lights, lanes and pavements in `mobility` | As approved |
| Rain as a command, with one small table | As approved, without one column that the plan had: it follows from two others |
| Streets have no limited room (S4), so some cars are held back | As approved |

## 3. The scope: planned and delivered

| Step | Pull requests | Delivered |
| --- | --- | --- |
| 1 The city stands | #82 | As planned |
| 2 The look | #84 | As planned |
| 3 The speed check | #85 | As planned. Squares are 40 m and not 200 m |
| 4 Streets with rules | #86 | As planned |
| 5 Life in the city | #89 | As planned, with the exceptions that the owner accepted on 2026-12-26 |
| Between the steps: turning | #92 | Asked for by the owner: cars and buses turn without sliding, and the rear wheels of buses steer |
| 6 Rain and lens | #95, #96, #97 | As planned. #97 repairs two flaws that the owner's recording showed |
| 7 The whole | this one | The week, the measuring run and this report |

Nothing from another phase was built: no accidents, broken buses, concerts, fog or models from Blender.

## 4. The acceptance criteria

Tests named here run on every pull request, if nothing else is said.

| # | Criterion, shortened | Evidence | State |
| --- | --- | --- | --- |
| 1 | The owner likes it | The owner, on 2026-12-27, after #97: "yeah i like it better. no more grey triangle and torn reflection. The blur at the edge isn't too strong" | Met |
| 2 | The limits of §7.1 on the M1 Pro in Safari | §6.1 | **Not met in one of 27 scenes.** Accepted by the owner as an exception |
| 3 | The view changes nothing | `life.test.ts`: a day in each city ends in the same state hash with the view and without it. `moves.test.ts`: the same with pauses, and after opening it again. The camera and the level of quality never send anything to the simulation, so they have no test of their own for the hash | Met |
| 4 | `presentation` imports no code of the simulation | `pnpm deps` | Met |
| 5 | A house for every building, nothing on a road, no two houses overlap | `layout.test.ts`: 100 towns and 3 cities of each character. 100 large cities of each: once, by hand, in step 1 | Met |
| 6 | Everybody is where the simulation says | `life.test.ts`, at random moments of a day, with rain. Large cities by hand at `c52a649`: whoever walks is at most 1 m away, without the way to a roof. 0.5% (grid city), 0.6% (old town) and 1.5% (garden suburb) of the cars and buses are more than one car length away (limit 5%). A view that was just opened in the rush hour is above 5% for about a minute | Met, with the accepted exceptions |
| 7 | Nobody on a road, no car through a red light, nobody inside each other | Simulation: `pavement.test.ts`, `streets.test.ts` and the week. Picture: 1 to 3 pairs that touch in a day of a city, at most 0.2% (limit 0.5%) | Met, with the accepted exceptions |
| 8 | At most 6% of the cars find a line longer than their street | The table below: at most 4.4% | Met |
| 9 | All criteria of Phases 3 to 5, with the changes of §9.1 | `pnpm test:week`, 6 of 6 at `c260700`, and the table below | Met, see the text under the table |
| 10 | Shining windows follow from who is awake | The share of shining windows is the number of people awake in the building, divided by how many it holds. `presentation` tests it | Met |
| 11 | The camera follows a person from home to work | `app.spec.ts` in Chromium: on foot, by car and by bus, at 1×, 30× and 600× | Met |
| 12 | The same state in Node and Chromium, and after saving at a light | `pnpm test:e2e`: a day in a town, and a city until 09:00 with rain, equal after every minute. `pavement.test.ts`, and `generated-city.test.ts` for old saves | Met |
| 13 | Rain | `rain.test.ts` in `mobility` and in `sim-host`. 18 rainy weeks (three cities, six seeds, `RAIN=1`, once, in step 6) | Met, see the text under the table |
| 14 | Four levels | A test in Chromium: the level changes at once, the camera stays, and the page remembers it. Speed and memory of each level: §6.1 | Met. The owner on 2026-12-27, asked whether all four look like the same city: "its the same" |

**Four weeks in each city with the seeds 1 to 6** (step 4, `7ac367c`; the rain changed nothing on dry days):

| Seeds 1, 2, 3, 4, 5, 6 | Grid city | Garden suburb | Old town | Limit |
| --- | --- | --- | --- | --- |
| Bus stops more than 3 min late, Tuesday 17:00 to 18:00, in % | 14.4, 9.6, 6.7, 7.8, 3.7, 6.7 (mean 8.2) | 13.8, 4.6, 18.4, 19.5, 2.5, 9.1 (mean 11.3) | 0 in all | mean at least 5, none below 1, seed 1 at least 5 |
| The same, all of Monday and Tuesday | 0.8, 0.5, 0.4, 0.5, 0.2, 0.4 | 0.9, 0.3, 1.6, 1.3, 0.3, 0.7 | 0 in all | at most 15 |
| Cars that find a line longer than their street, 08:00 to 09:00, in % | 0 in all | 0.6, 0.6, 1.2, 0.7, 0.6, 1.5 | 0 in all | at most 6 |
| The same, 17:00 to 18:00 | 4.0, 3.1, 3.0, 2.1, 1.6, 2.1 | 4.1, 3.5, 3.1, 4.4, 2.2, 3.0 | 0.1, 0.3, 0.4, 0.3, 0, 0 | at most 6 |
| Wait in the line, 17:00 to 18:00, in s | 129, 102, 94, 102, 80, 97 | 168, 153, 135, 188, 121, 145 | 25, 22, 30, 34, 17, 21 | at least 60, not in the old town |
| The same at noon | 0 or 1 | 0 or 1 | 0 or 1 | at most 10 |
| Workers more than 15 min late, in % | 0.19 to 0.28 | 0.17 to 0.26 | 0.26 to 0.37 | at most 3 on each day |

**What these long runs do not meet, and the accepted week with seed 1 does:**

- **A small child with only one meal on a day:** 20 of 756,000 child-days. It is rare and known since Phase 3. For the same reason, 4 of the 18 rainy weeks (grid city 3, old town 2, 3 and 4) have one such child on the Wednesday, which is dry. It is the same child without rain.
- **Garden suburb 2:** 98.8% of the people with a shared outing are there. The week test asks for 99%, and the criterion itself has no number.
- **Three missed shifts** of about 2.9 million. In each, a parent fetches the child shortly before an afternoon shift.

**What the rain does** (seed 1, people without an umbrella who are on foot when it starts at 07:50 or 17:03): most come earlier, because they hurry. The middle one comes 1.4 to 1.9 minutes earlier, and 19 to 27% come a minute or more later. Of those on the way to a stop, 10 to 27% take another trip or none. In the rainy weeks, 0.17 to 0.45% of the workers come more than 15 minutes late, and every small child is at school.

## 5. The tests

| Check | Result |
| --- | --- |
| `pnpm build`, `pnpm lint`, `pnpm deps` | Pass |
| `tools/checks` (deliberate violations) | 55 of 55 behave as declared |
| `pnpm test:coverage` | 1,161 tests in 105 files pass at `068c6e6`, the final code. That job was stopped later, at its limit of 20 minutes. The complete run is the one of [this pull request](https://github.com/moohalem/MiniatureCity/pull/100/checks) |
| `pnpm test:week` | 6 of 6 |
| `pnpm test:e2e` in Chromium | 27 of 27 |
| Long tests at night, on Linux and macOS (ARM) | Pass at `cd58a73`: 1,053 tests and 23 long property tests. It closes the open point of the audit of Phase 2. [Run 52019488319](https://github.com/moohalem/MiniatureCity/actions/runs/52019488319) as a whole is red, because its benchmark failed on the city of 50,000 people (below). It has step 4, but not steps 5 and 6, so [run 52181616624](https://github.com/moohalem/MiniatureCity/actions/runs/52181616624) repeats them on the final code. Its result is in the text of the pull request |

No test is skipped. Safari is not part of the automatic tests.

**One check was broken without being noticed, from step 4 to step 6:** the benchmark could not create its city of 50,000 people, because its last bus came after midnight. No city of the data packs was touched. It runs again, and a test creates that city on every pull request now.

## 6. The numbers

### 6.1 The picture, on the M1 Pro in Safari

1600 × 1000 points, the level High, and the owner's run of 2026-12-27 at `c260700`. The code of the page has not changed since then.

| | Limit | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- | --- |
| **95% of the pictures come after** (nine scenes each) | 20 ms | 17 to 20 | 18 to 20 | 17 to 19, and **25 in one scene** |
| 95% of the page's own work | 8 ms | 4 to 5 ms | 5 to 6 ms | 5 to 7 ms |
| Lowest sharpness | 1.25 | 1.25 | 1.25 | 1.25 |
| Slowest picture after the first 5 s of a scene | 100 ms | below 100 | below 100 | below 100 |
| Memory on the graphics chip, at a sharpness of 1.75 | 500 MB | 459 MB | 458 MB | 459 MB |
| First picture | 5 s | 2.4 s | 1.2 s | 1.4 s |

**The scene that is late: garden suburb, quiet street, rainy night.** The camera flies 55 m from the ground through a street with many trees. Half of the pictures come after 16 ms, and 95% after 25 ms. Three more runs gave 25 ms each time, so it is not chance. Two things were tried, and neither is built in:

| Tried in the same scene | 95% of the pictures | Why it is not used |
| --- | --- | --- |
| Smaller reflections (0.3 of the picture instead of 0.5) | 20 and 25 ms | No reliable gain |
| Choosing what is in sight about three times less often (#99, `145edab`) | 21, 24 and 24 ms | Still late, and it draws 12 to 19% more things in the counted scenes |

In the level Medium, the same scene keeps 19 ms.

**The other levels** in the three hardest scenes, without limits. 95% of the pictures come after:

| | Low | Medium | Ultra |
| --- | --- | --- | --- |
| Grid city, whole city, rainy night | 18 ms | 18 ms | 28 ms |
| Grid city, 1,000 people, rainy night | 18 ms | 19 ms | 32 ms |
| Garden suburb, quiet street, rainy night | 17 ms | 19 ms | 35 ms |
| Memory on the graphics chip, at the sharpness of the run | 200 MB | 317 to 318 MB | 636 to 638 MB |

- One picture of 135 ms came in the first five seconds of "grid city, quiet street, day", while the page was still starting. The limit for single pictures counts after that.

- **Before the rain and the lens** (step 5, `c2c4513`), all 27 scenes kept the limits: 95% of the pictures came after 17 to 20 ms. "Garden suburb, whole city, night" once had one picture of **127 ms** (limit 100). Its other runs had 24 and 34 ms, and the cause is not known.
- **Memory of the page,** in Chromium, because Safari does not tell it: 32.9 MB at the start, 29.8 MB after ten minutes, never above 33.7 (grid city, 1×, step 5). The limit is 1 MB more a minute.

### 6.2 The simulation, on the M1 Pro

The owner's run of 2026-12-27 at `8f5ab96`: [`2026-12-27-8f5ab96.json`](../../bench-results/reference-m1pro/2026-12-27-8f5ab96.json). **All 42 limits pass.** #97, which came later, changes only a shader.

| For grid city / old town / garden suburb | Limit | Phase 5 | Now |
| --- | --- | --- | --- |
| Creating the run | 10 s | 0.5 / 0.6 / 0.6 s | 0.5 / 0.6 / 0.6 s |
| One day | 10 s | 1.6 / 1.8 / 1.8 s | 1.6 / 1.8 / 1.8 s |
| Saving, loading | 1 s, 2 s | 0.04, 0.10 to 0.13 s | 0.04, 0.11 to 0.14 s |
| Memory after the week | 250 MB | 68 / 100 / 75 MB | 81 / 118 / 89 MB |
| One person, in all tables | 0.8 KB | 0.19 KB | 0.21 KB |
| **One wake-up with its decision, 95% of all** | 0.04 ms | 0.028 / 0.030 / 0.030 ms | 0.026 / 0.030 / 0.027 ms |
| Planning the day, 95% | 0.05 ms | 0.020 / 0.023 / 0.025 ms | 0.014 / 0.016 / 0.016 ms |
| Asking for a drive, 95% | 2 ms | 0.05 / 0.08 / 0.05 ms | 0.05 / 0.08 / 0.05 ms |
| Asking for the best way by line, 95% | 5 ms | 0.18 / 0.28 / 0.18 ms | 0.17 / 0.26 / 0.17 ms |
| **New: the moment when the rain starts** | 50 ms | | 16 / 21 / 22 ms |

**50,000 people, for information:** creating the city takes 10.7 s, and one day **543 s**, after 488 s in Phase 5 and 365 s in Phase 4. So a day costs 11% more. That fits what Phase 6 added to each walk and drive: lights, lanes and pavements. The time is not measured part by part. It is far too slow, as before: the many questions for a way do not fit into the memory for distances, which was made for 10,000 people. The limit for this size belongs to Phase 9 (gate G8), and no city of the data packs has it.

## 7. Deviations from the plan

All are corrections or details, which the Builder may make, or were decided by the owner. Apart from the one accepted exception, none changes §3, §7 or §10 of the plan.

| What | Why |
| --- | --- |
| Exceptions for the exact place of cars (criteria 6 and 7) | Accepted by the owner on 2026-12-26 and written into §9 of the plan |
| Two smaller exceptions with the same cause: a car also waits at a door for a gap, and a few cars start late while people have green | The owner was told before the merge of step 5 |
| Vehicles roll on their axles, and buses steer with their rear wheels | The owner's wish |
| High ends at a sharpness of 1.75 and not 2 | The 500 MB of §7.1. §5.5 expected it |
| The criterion "a child of 8 can use it" is gone, so rain is number 13 now and the four levels are number 14 | The owner removed it on 2026-12-27, together with the rule "safe for a child of 8" for all phases. The finished Phases 2 to 5 were still judged by that rule, so their plans and reports keep it. The tests behind it stay: 2,000 wild movements never lose the city or go below the ground, and one button leads back |
| One scene is later than the limit of §7.1 | An exception that the owner accepted on 2026-12-27 (§6.1) |
| Squares of 40 m, trees with five levels of detail, solid leaves from 170 m on | The speed on the M1 Pro (step 3) |

## 8. Known limits

- **Cars drive through people on the pavement** when they come out of a building or go into one. The simulation has no rule for it. On a zebra crossing, it happens to 1 to 10 cars or buses of a city in 21 minutes of the rush hour.
- **Cars that find no room are not drawn** for some minutes after 17:00: up to about 220 in the garden suburb.
- **A bus that turns round at the end of its line slides** by 7 to 9 m, because the crossing is too small for it. At one stop of the garden suburb, it touches people who wait, 5 times in an hour.
- **A view that was just opened in the rush hour** needs about a minute until it knows every line of cars.
- **A stop has no roof in the picture,** so whoever waits there for the rain to stop stands beside it.
- **The stairs of the train stations** do not reach the pavement everywhere. The owner has chosen new stations, in another style for each city, and they are built in Phase 7.
- **All water lies at one height,** so a reflection on a pavement is up to 14 cm beside its place.
- The camera can go into a house.
- After Ultra, about 75 MB of pictures stay on the graphics chip until the page is closed.
- The other known limits of [Phase 5](PHASE_5_REPORT.md) §8 are still there, except the bus that jumped back.

## 9. Technical debt

- Large cities in the picture (`LIFE_SIZE=city`) and the rainy weeks (`RAIN=1`) run only by hand. A mistake in the first one was found late for that reason.
- The tests of the picture in the browser are drawn by the processor, so they are slow (15 to 20 minutes on GitHub), and they run in Low. On a slow machine, both jobs were stopped at 20 minutes, so they may take 30 now.
- The benchmark at night compares with no baseline.
- The memory for walking distances is still too small for 50,000 people.

## 10. Deferred work

| What | Where |
| --- | --- |
| People and vehicles that do not pass through each other, public car parks, the new stations; then a broken bus, a concert in the park, a fire alarm and, as an option, a small car bump (ADR-043) | Phase 7 |
| Real room on streets and real lanes, if the owner wants them | A plan of its own |
| Models from Blender | Waiting for the owner |
| A city of 50,000 people | Phase 9 |

**What this means for later phases:** the picture has no time left on the M1 Pro, because the sharpness is already at 1.25 in most scenes. So whatever Phase 7 adds to it (more people in one place, new stations) must be measured in Safari early, or it makes the picture late. In the simulation, a wake-up of a person has about 0.01 ms left.

## 11. The owner's rules for all phases

| Rule | Evidence |
| --- | --- |
| Works offline | No request to another computer. Three.js and all textures are part of the built page |
| Safari on an M1 Pro with 16 GB | §6 |
| No unnecessary complexity | One package, one dependency, one table for the levels, no physics |
| What worked still works | All tests of the phases before run. The criteria that changed are in §9.1 of the plan, which the owner approved |

## 12. What the owner and ChatGPT should judge

This report is also the audit of Phase 6.

1. **The look, and how strong the blur is** (criterion 1), and the four levels (criterion 14). The owner has said yes to both.
2. **The speed in Safari** (§6.1), above all the one late scene.
3. **The known limits** (§8). Which of them would disturb you most?
4. **The deviations** (§7). The Builder holds that none changes the architecture or the scope, and that no limit is changed: one scene has an exception.
