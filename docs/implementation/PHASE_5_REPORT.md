# Phase 5 report: buses and trains

**Status:** all four steps are built. All 11 criteria of the plan are met. On the owner's M1 Pro, all 39 limits pass, and Safari runs at 600× in a recording from 13:41 to 19:21, with short dips to 594× at the lowest (limit 570×). The morning is not in it (§6.2). **The owner accepted Phase 5 on 2026-12-26.** The owner approved steps 1 to 3 of the Phase 6 plan early (#78), and a second builder works on them beside this phase. Steps 4 to 7 wait for the owner's second yes.

Steps are called "Phase 5 step 1" to "step 4" here. Steps 1 to 3 were the pull requests #77, #79 and #80, and this report comes with step 4.
"Container" is a shared cloud machine (Intel Xeon at 2.10 GHz, 4 cores, Node 24.24.0). Its numbers only inform.
"The week" is seven days from Monday, with the holiday on Thursday, 10,000 people and seed 1, in each of the three cities.

## 1. The objectives

| Objective | Result |
| --- | --- |
| Three bus lines and a train in a city of 10,000 people | Done. Each line starts every ten minutes from the early morning until 22:30 |
| Buses stand in the traffic and are late | Done. In the grid city, 25% of the bus stops are reached more than three minutes late on Tuesday between 17:00 and 18:00, and none at noon. The latest bus of the week came 15.5 minutes late |
| People change between lines | Done. 13 to 20% of the journeys by line have a change |
| Everybody can work anywhere in the city, and people use the lines for it | Done. On working days, 11 to 15% of the ways to work are by line |
| Lines, delays and waiting people on the map, and the line on a person's page | Done. A click on a bus or train shows its trip, its delay and who is in it |
| Speed for 10,000 people | All limits hold on the M1 Pro. A wake-up takes 0.030 ms there, about a third more than before the lines (§6) |

To see it: `pnpm install`, then `pnpm --filter @cityscape/web exec vite`. Choose the garden suburb or the grid city, the size "city" and 600×, and look at the main street at 08:15 and from 17:00 to 17:30.

## 2. The architecture: approved and built

The approved one is ADR-041, with [PHASE_5_PLAN.md](phase-5/PHASE_5_PLAN.md).

| Approved | Built |
| --- | --- |
| No new domain, no new package and no new dependency | As approved |
| A line is a way there and back with stops, for a bus or a train (S1) | `lines` in `world`, made by `worldgen`. The train is a straight line above the city |
| A bus drives like a car, and waits in the same lines at crossings | `vehicles.ts` in `mobility`, with the same rule of three seconds for each crossing |
| The best way with one change at most, by a plain function (S2) | `ways.ts`, instead of RAPTOR |
| People know the timetable and not the delay. Whoever gets off looks again (S3, S6) | `stopAt` in `mobility.ts` |
| No depots, drivers, signals or taxis (S4, S5) | None built |
| Everybody works anywhere in a generated city (§5.4 of the plan) | One rule in `citizens`. The district keeps the nearest job |
| Saves of Phase 4 end | They are refused with a message that says why |

**Smaller than the plan:** nothing. **Different in detail:** see §7.

## 3. The scope: planned and delivered

| Step | Planned | Delivered |
| --- | --- | --- |
| 1 Lines in the city (#77) | Lines in the world and on the map | As planned. The seats, speeds and times moved to step 2, which is the first to read them |
| 2 Buses and trains drive (#79) | Vehicles in the traffic, the best way, saving in every state | As planned |
| 3 The whole city uses them (#80) | Jobs everywhere, the line of a person, who waits at a stop, four weeks in nine cities | As planned |
| 4 The week | The test of the week with the lines, the benches, this report | As planned |

Nothing from another phase was built: no taxis, tickets, broken buses, detours, stations or tracks in 3D.

## 4. The acceptance criteria

All tests named here run on every pull request. `week.test.ts` (in `packages/sim-host/test`) looks at all 10,000 people of each city every minute for a week, and at every opening of the doors.

| # | Criterion, shortened | Evidence | State |
| --- | --- | --- | --- |
| 1 | The week without a broken invariant, and all criteria of Phases 3 and 4 still hold | `week.test.ts`, "10,000 people live a week", which still checks all that it did before. When school starts, at least 99.8% of the small children are there. No small child is at home without a parent. On each day, at least 98.3% of the workers come at most 15 minutes late (limit 97%) | Met |
| 2 | One journey on foot, by bus, by train and on foot, right to the millisecond | `transport.test.ts`, "one journey with everything" | Met |
| 3 | Everybody in exactly one place, no more people than seats, and nobody waits for nothing | Invariants of `mobility`, every hour of the week and every minute in the smaller tests. The last trip: `transport.test.ts` and `bus.test.ts` | Met |
| 4 | Punctual on the whole, late in the jam, the train always on time | The week: 97.5 to 99.2% of all stops on Monday and Tuesday at most three minutes late (limit 85%). Between 17:00 and 18:00 on Tuesday, 25% of the bus stops are later than that in the grid city and 23% in the garden suburb (at least 5%), and none at noon. The train is never late | Met |
| 5 | The numbers of each line and day | The tables below | Met |
| 6 | At least 10% of the ways to work by line, 5% of the journeys with a change, and 20 people a working day with a bus and the train | The week: 11.3 to 14.7%, 13 to 20%, and 137 to 320 people | Met |
| 7 | At least 95% of the beds within 600 m of a stop | `lines.test.ts`, 100 seeds of each character. The Reviewer found at least 96.8% with 200 others | Met |
| 8 | The best way equals that of a plain search | `ways.property.test.ts`, on random networks. The Reviewer compared 1,199 questions in three real cities, too | Met |
| 9 | The limits of §7 of the plan | §6: all hold on the M1 Pro, and Safari shows 594× at the lowest in the recording, from 13:41 to 19:21 | **Met.** Not measured in Safari: the morning |
| 10 | The same state in Node and Chromium, and after saving while people wait, ride and change, and buses are late | `pnpm test:e2e`: a day in a town, and a city until 09:00, equal after every minute. `week.test.ts`, "saved in the morning jam" and "evening jam", and the tests in `transport.test.ts` | Met |
| 11 | People in the district do the same as before | Building, activity and position of everybody, compared once a minute for a week with the build before step 2: the same for seeds 1 and 2, and by the Reviewer for 5 and 6 | Met |

**A way to work** is every way to the workplace, also the one back from lunch. For each shift it is more: 14 to 20% in the four weeks of §5.

**The week in numbers:**

| | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Rides in the week | 14,089 | 12,228 | 15,628 |
| Journeys with them, and how many had a change | 12,319, 13% | 10,280, 19% | 12,970, 20% |
| Waiting at one stop: average, median, 95%, longest | 3.0, 1.7, 9.5 and 30.8 minutes | 2.7, 1.9, 7.9 and 20.4 | 2.7, 1.7, 8.2 and 28.8 |
| **Waiting on a whole journey,** the same | 3.5, 2.0, 10.7 and 30.8 | 3.2, 2.3, 8.5 and 20.4 | 3.3, 2.2, 9.2 and 28.8 |
| People with a bus and the train on one journey, on working days | 137 to 157 | 170 to 204 | 301 to 320 |
| Most cars on the road at once | 739 | 587 | 1,023 |
| Average wait of the drives that start on Tuesday 08:00 to 09:00 | 170 s | 13 s | 139 s |
| The same, 17:00 to 18:00 | 396 s | 183 s | 361 s |
| Buses that passed a crossing | 119,616 | 155,216 | 140,976 |
| Workers more than 15 minutes late on the worst working day | 62 of 5,260 | 59 of 5,260 | 51 of 5,260 |
| State after Monday | `97265ac2` | `f54358d0` | `f36fdfec` |
| State after the week | `99fdd3e1` | `6ffffd6a` | `c51c1ff5` |

The waits count from the moment when somebody comes to a stop, also if full buses leave without them. They are those of people who got on in the end; whoever gave up and walked is not in them. The trial of the plan had at most 26 minutes for the longest one of a journey, and 9 to 10 for 95%. The grid city is a little above both, and the plan sets no limit.
A ride is counted for whoever leads a group. The next table counts all people, so parents and the children with them.

**Each line.** The first number is for the four working days (lowest and highest), and the second for the three days off. "On time" is at most three minutes late. "Left behind" counts everybody who stood at a stop when a full bus left, once for each bus.

"On board on average" is the number after each stop. Counted by time it is higher, because full buses also stand in the jam: on working days 2.1 instead of 1.2 for bus 1 in the grid city, and 3.2 instead of 2.5 for the train in the garden suburb (measured by the Reviewer).

| | Riders a day | On board on average | Most on board | On time | Left behind a day |
| --- | --- | --- | --- | --- | --- |
| Grid city, bus 1 | 479 to 501, 122 to 169 | 1.2, 0.4 | 60 of 60, 10 | 97.5%, 100% | 33 to 37, 0 |
| Bus 2 | 894 to 950, 258 to 324 | 2.0, 0.7 | 60 of 60, 9 | 97.4 to 97.6%, 100% | 72 to 111, 0 |
| Bus 3 | 794 to 878, 296 to 314 | 1.9, 0.7 | 60 of 60, 11 | 97.4 to 97.5%, 100% | 73 to 79, 0 |
| Train | 585 to 604, 226 to 253 | 1.6, 0.7 | 46 of 200, 12 | 100%, 100% | 0, 0 |
| Old town, bus 1 | 357 to 387, 124 to 127 | 1.0, 0.3 | 44 of 60, 8 | 99.3%, 100% | 0, 0 |
| Bus 2 | 800 to 901, 235 to 250 | 2.0, 0.6 | 60 of 60, 10 | 99.0 to 99.1%, 100% | 10 to 32, 0 |
| Bus 3 | 681 to 756, 215 to 248 | 1.6, 0.6 | 44 of 60, 9 | 99.0%, 100% | 0, 0 |
| Train | 493 to 580, 187 to 241 | 1.6, 0.7 | 40 of 200, 13 | 100%, 100% | 0, 0 |
| Garden suburb, bus 1 | 354 to 402, 101 to 106 | 0.8, 0.3 | 59 of 60, 7 | 96.9 to 97.0%, 100% | 0, 0 |
| Bus 2 | 1,082 to 1,154, 323 to 363 | 2.4, 0.7 | 60 of 60, 12 | 97.1 to 97.5%, 100% | 23 to 32, 0 |
| Bus 3 | 912 to 930, 263 to 279 | 1.6, 0.5 | 60 of 60, 9 | 97.2 to 97.4%, 100% | 0 to 1, 0 |
| Train | 849 to 887, 186 to 263 | 2.5, 0.6 | 74 of 200, 10 | 100%, 100% | 0, 0 |

**The lines are full for a short time and almost empty otherwise.** People ride when work begins and ends, and most other ways are too short for a line.

## 5. The tests

| Check, on Linux in the container | Result |
| --- | --- |
| `pnpm build`, `pnpm lint`, `pnpm deps` | Pass, with no dependency violation |
| `tools/checks` (deliberate violations) | 55 of 55 behave as declared |
| `pnpm test:coverage` | 1,011 of 1,011 tests pass. Lines covered: 99.2% |
| `pnpm test:week` | 6 of 6: the three weeks, the grid city with a car in every household, and saving in the morning and in the evening jam |
| `pnpm test:e2e` in Chromium | 15 of 15 |
| `verify --determinism --city --hours 168 --seed 1` | Pass: twice in one process, in two others, and saved and loaded. The week of the district ends in `5063fbf6` |
| Deliberate mistakes | `week.test.ts`, without its golden hashes, finds 3 of 3: buses that do not wait at crossings, nobody who changes, and jobs near home. The Reviewer tried five others in step 2, and the tests found all of them. One of these, a ride that need not save five minutes, is only found by the golden hash |

No test is skipped. Safari is not part of the automatic tests.

**One test failed by chance** in step 3: the comparison of the best way also counts in how many of its random networks a change helps, and wanted more than 10. It is 6 to 22, so it asks for at least one now. The comparison itself never failed.

**The review of step 3 found two counting errors in the week test,** which did not change the city: the last stop of each trip was taken for one of bus 1, and people left behind began to wait anew. Both are corrected, and all numbers of §4 come from after that.

**Beyond the tests, once:** nine cities (seeds 2 to 4) lived for four weeks (#80). No small child was alone, every car was at home at 03:00, 0.79 to 1.04% of the workers came more than 15 minutes late,
and at least 99.88% of the small children were at school at 08:15. 300 towns could all be created, with staff in every business.

## 6. The numbers

### 6.1 Results

Each city runs once, in a fresh process, as on the page. The container numbers are the slower ones of two runs.

| For grid city / old town / garden suburb, 10,000 people | Limit | Phase 4, M1 Pro | Container | M1 Pro |
| --- | --- | --- | --- | --- |
| Creating the run | 10 s | 0.7 / 0.8 / 0.7 s | 0.8 / 0.9 / 0.8 s | 0.5 / 0.6 / 0.6 s |
| One day, on average over the week | 10 s | 1.3 / 1.4 / 1.4 s | 2.8 / 2.9 / 3.2 s | 1.6 / 1.8 / 1.8 s |
| Saving after it | 1 s | 0.04 / 0.04 / 0.04 s | 0.06 / 0.06 / 0.06 s | 0.04 / 0.04 / 0.04 s |
| Loading it | 2 s | 0.09 / 0.12 / 0.11 s | 0.16 / 0.20 / 0.18 s | 0.10 / 0.13 / 0.12 s |
| Memory after it | 250 MB | 67 / 99 / 74 MB | 68 / 100 / 75 MB | 68 / 100 / 75 MB |
| One person, in all tables | 0.8 KB | 0.19 KB | 0.19 KB | 0.19 KB |
| **One wake-up with its decision, 95% of all** | 0.04 ms | 0.022 / 0.022 / 0.022 ms | **0.049 / 0.051 / 0.053 ms, above the limit here** | **0.028 / 0.030 / 0.030 ms** |
| Planning the day, 95% of all | 0.05 ms | 0.019 / 0.021 / 0.024 ms | 0.036 / 0.042 / 0.049 ms | 0.020 / 0.023 / 0.025 ms |
| Asking for a drive, 95% of all | 2 ms | 0.05 / 0.08 / 0.05 ms | 0.06 / 0.11 / 0.07 ms | 0.05 / 0.08 / 0.05 ms |
| **New: asking for the best way by bus and train, 95% of all** | 5 ms | | 0.25 / 0.37 / 0.27 ms | 0.18 / 0.28 / 0.18 ms |
| Page at 600× | 570× | 600× (Safari) | not measured | 600×, at the lowest 594× (Safari, garden suburb, 13:41 to 19:21) |

- **What the lines cost,** measured in the garden suburb on the same machine: before step 2, a wake-up took 0.043 ms and a day 2.5 s. Now it is 0.050 to 0.053 ms and 2.9 to 3.2 s, so 16 to 25% and 16 to 27% more. The Reviewer
  measured 23 to 31% for a wake-up. The plan expected a third. On the M1 Pro it went from 0.022 to 0.030 ms, so about a third too, and a day from 1.4 to 1.8 s. A quarter of the limit for a wake-up is left, for all later phases.
- **Asking for the best way** is measured in a city that was just loaded and remembers no way yet, and with the comparison of all other ways. Both make it slower than in a running city.
- **50,000 people, for information:** No city of the data packs has that size. In the container, creating it takes 16 s, and a day **813 s** with four lines, while tests ran beside it. In Phase 4 it was 724 s there. On the M1 Pro, creating it takes 11 s and a day 488 s, after 365 s in Phase 4. The limit for 50,000 people belongs to Phase 9 (gate G8).

### 6.2 What the owner ran

**The run of 2026-12-26** at `e612897`, on mains power: [`2026-12-26-e612897.json`](../../bench-results/reference-m1pro/2026-12-26-e612897.json). All 39 limits pass. The district, the towns and the three cities end with the same state hashes as on Linux.

**Safari:** the owner's recording shows the garden suburb with seed 1 on Tuesday, for 34 seconds, from about 13:41 to 19:21. The Builder read every one of its 1,946 pictures:

- **"Achieved" can be read in 1,677 pictures.** It is 600× (602× in ten of them), with three short dips: **594× at 15:16 (the lowest)**, 598× at 15:45 and 598× at 17:01, when the evening jam begins. Each lasts one to three pictures, so at most 0.05 seconds. The limit is 570×.
- **In six places, 0.5 to 1.3 seconds each, the number is off the screen,** because the owner scrolled up. In 214 of these 269 pictures the clock can be read instead. It is never more than 8 seconds of city time away from an exact 600×, which is 0.013 seconds of real time. So no long dip hides there. In the other 55 pictures, while the page scrolls, neither can be read.
- **The hours before are not in the recording.** The owner said of them that the speed is kept in the morning, and dips for a moment in the evening, too fast to read. This is what the owner saw, not a measurement. The hour after 03:00, when everybody plans the day, was not named.

**The steps, to repeat it:**

On the M1 Pro, on mains power, in a fresh clone of the commit that the pull request names, with other programs closed:

1. `pnpm install --frozen-lockfile`, then `pnpm bench:reference`. It writes one file to `bench-results/reference-m1pro/` and prints PASS or FAIL for each of the 39 limits. Please attach the file to the
   pull request. It takes some minutes, and most of them are the day with 50,000 people.
2. `pnpm --filter @cityscape/web exec vite`, and open in Safari the address that it prints, followed by `/?character=garden-suburb&size=city&seed=1`. Choose 600× and watch "achieved" for one day, above all from
   03:00 to 04:00, from 07:00 to 09:00 and from 17:00 to 18:00. It should not go below 570×. A screen recording is enough.

If a limit is missed there, the owner decides what happens.

## 7. Deviations from the plan

All are corrections or details of a rule, which the Builder may make. None changes §3, §7 or §10 of the plan.

| What | Why |
| --- | --- |
| The seats, speeds and times of the lines came with step 2 instead of step 1 | Nothing read them before |
| The bus along the main street comes from the generator, for every size, and the data pack lists only the further lines | So it stays on the main street in cities with bent streets too |
| The numbers of the lines belong to a size of city. Towns and the district keep the one bus of the core pack | The plan wants that their bus does not change |

## 8. Known limits

- **The train is not needed.** It is mostly empty, as the plan says (§10, point 1). A city of 2 km is too small for it.
- **When a bus leaves its stop, it joins the end of the line of cars,** and jumps back on the map by up to 123 m. That follows from §5.1 of the plan, and the Reviewer saw it 5 to 11 times in ten minutes of the rush hour. In 3D it will look wrong.
- **A full bus leaves people behind,** up to 111 a day on one line. They wait for the next one or walk. The longest wait of the week was 30.8 minutes, in the grid city.
- **People do not know that a bus is late,** and wait for it (S3). They look again only when they get off or a full bus leaves without them.
- **Everybody still leaves work in the same second,** as the owner agreed in Phase 4. So all buses are full at once.
- **Longer ways to work make a few more people late:** about 0.9% of the workers come more than 15 minutes late, after about 0.5% in Phase 4. The plan expected 1.1 to 1.2%.
- The other known limits of [Phase 4](PHASE_4_REPORT.md) §8 are still there.

## 9. Technical debt

- Only a golden hash notices if a ride need not save five minutes any more.
- Each time the doors open, `mobility` looks at everybody once. That is fast enough for 10,000 people. A list of who waits at each stop can come when a city is larger.
- The memory for walking distances is still too small for 50,000 people, as in Phases 3 and 4.
- The nightly benchmark still compares with no baseline.

## 10. Deferred work

| What | Where |
| --- | --- |
| Tracks, stations and vehicles in 3D, and how a bus joins a line of cars there | Phase 6 |
| Broken buses, closed stops, detours, crowds after a concert, extra buses, and taxis if these need them | Phase 7 |
| Tickets and what a bus costs | Phase 8 |
| Many people who look for a way at once in a city of 50,000 | Phase 9 |

## 11. The owner's rules for all phases

| Rule | Evidence |
| --- | --- |
| Works offline | No new request and no new dependency. The data packs are part of the built page |
| Safari on an M1 Pro with 16 GB | Met: §6.1 and §6.2. The memory of the city is 100 MB at most |
| Safe for a child of 8 | Nobody is ever hurt. In no test and no run was a small child alone, also not because of a late or full bus |
| No unnecessary complexity | A line is a list of points and stops, a vehicle one row of six numbers, and the best way a plain function. Nothing that nobody uses |
| What worked still works | All tests of the phases before run. Where life in the city changed, they were adapted, and each pull request says which |

## 12. What it means for later phases

| Phase | Takes from Phase 5 |
| --- | --- |
| 6 3D city | Lines, stops and stations with their places, and every vehicle with its position and delay. Its plan says how a bus joins a line of cars: it waits in the line and stops behind the crossing (its step 4, not approved yet) |
| 7 Events | A late bus already changes what people do. A closed stop or a broken bus can use the same rule: people look again |
| 8 Economy | The rides of each person and line, for tickets |

## 13. What the owner and ChatGPT should judge

This report is also the audit of Phase 5.

1. **The speed on the M1 Pro and in Safari** (§6.2). All limits hold. A wake-up is the time to watch, and the morning in Safari is not measured.
2. **The deviations** (§7). The Builder holds that none changes the architecture, the scope or a limit.
3. **Lines that are full in the rush hour and nearly empty otherwise** (§4). The plan said so. Is that good enough for a city of this size?
4. **Does it feel right?** Only a person can judge that. Look at the garden suburb at 17:15, click on a full bus, and follow one of its riders home.
