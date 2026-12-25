# Phase 5 plan: public transport

**Status:** for review by the owner and ChatGPT. The internal Reviewer has cleared it, and it is checked against the finished code of Phase 4 with all four steps. Nothing is built from it. The code
starts only after the owner's yes to this plan, and the owner's acceptance of Phase 4.

**Written against** the code of Phase 4, and its report (`docs/implementation/PHASE_4_REPORT.md`, which comes with Phase 4 step 4).

**Goal.** Today, a city has one bus, which has its own lane and is never late. After Phase 5, a city of 10,000 people has three bus lines and a train. People change between them, buses
stand in the same traffic jams as the cars and come late, and a full bus leaves people behind.

**How sure is this?** I built a throwaway version of the whole phase twice: first on the code of Phase 3 with a trial of cars, and then again on the real code of Phase 4 step 3. On the real code, 10,000 people lived for
a week with seed 1 and for four weeks with seed 2 in each of the three cities, and on the first version for two weeks and four more weeks in each. Nothing broke, and both versions show the same picture. Numbers marked *trial* come from there,
measured in the cloud container. None of that code is used. Not tried: saving and loading, memory, and Safari.

| What a phase plan must have | Where |
| --- | --- |
| 1 Objectives and outcomes | §1 |
| 2 Architecture and components | §2 |
| 3 Scope and exclusions | §3 |
| 4 Data and interfaces | §4, and the rules in §5 |
| 5 Dependencies | §6 |
| 6 Speed and other limits | §7 |
| 7 Risks | §8 |
| 8 Acceptance | §9 |
| 9 The steps | §11 |
| What the owner decides | §10 |

## 1. What you get

| Step | You see |
| --- | --- |
| 1 Lines in the city | The map shows three bus lines and the train, each in its colour, with their stops. Only the first bus drives |
| 2 Buses and trains drive | All lines drive. Buses wait in the jams, and the map shows how late they are. People change from one line to another |
| 3 The whole city uses them | Everybody can work anywhere in the city, not only drivers, so many people need a line. A person's page says which line they wait for or ride, and a stop shows how many wait |
| 4 The week | 10,000 people for a whole week, the checks of the phase, and the report |

*Trial on the code of Phase 4, a week with 10,000 people and seed 1:*

| | `grid-city` | `old-town` | `garden-suburb` |
| --- | --- | --- | --- |
| Ways to work: on foot / by line / by car | 58 / 19 / 23% | 65 / 17 / 18% | 50 / 18 / 32% |
| Journeys with a line on an average day | 1,715 | 1,436 | 1,844 |
| as a part of all ways | 5% | 4% | 6% |
| Journeys with a line that have a change | 14% | 19% | 23% |
| **On time** (at most 3 minutes late), all stops on Monday and Tuesday | 97.7% | 99.1% | 97.4% |
| the same between 17:00 and 18:00, with the train | 77% | 85% | 78% |
| The latest bus | 15 min | 6 min | 16 min |
| People left behind by a full bus or train, in the week | 779 | 79 | 370 |

**What to look for on the map.** At 08:15 buses are full, and at 17:15 they stand in the jam with the cars and are late, while the train passes above the roofs. By 18:15 they are on time again.

**An honest word about size.** A city is 2 km wide. The whole way across takes less than half an hour on foot, so for most ways walking is as fast as waiting for a bus. A line saves
five minutes or more on only 13 to 24% of all ways between a home and a workplace. Here, a train is a faster bus that is never late, and nobody *needs* it. It is also mostly empty: 290 to 580 people a day ride it, so there are 3 to 7 on it on average in the rush hours, and 34 to 71 at the most. A train that people depend on
needs a bigger city or a second town, and that is work for Phase 9 or later (§10, point 1).

## 2. Architecture

**No new domain, no new package and no new dependency.**

| Part | New job |
| --- | --- |
| `world`, `worldgen` | Several lines instead of one bus route |
| `mobility` | Where every bus and train is, how late it is, who waits and who is aboard, and the best way with at most one change |
| `citizens` | Everybody looks for a job in the whole city |
| `sim-host`, `apps/web` | Lines, vehicles and stops on the map, and the line of a person |

Rules that stay: one owner for each piece of state (everything that moves belongs to `mobility`), requests through ports, one pending event for each person, and the same result for
the same choice, everywhere.

### 2.1 Simpler than the documents say

| # | The documents say | This plan | Why it is enough |
| --- | --- | --- | --- |
| S1 | Trains have their own network with signals, blocks, platforms and a depot (`MOBILITY_SYSTEM.md` §7, WG W3) | **A train is one more line**, on a straight track above the city, from station to station. It is fast, never waits for cars, has more seats and few stations | It uses the code of the buses. With one train line and a train every ten minutes, two trains never need the same track: the way there and back takes less than ten |
| S2 | RAPTOR finds the way, with any number of changes and with the real delays (ADR-015) | **A plain function tries every line, and every pair of lines with one change.** It uses the timetable | Four lines have about 60 stops. *Trial: 0.011 to 0.015 ms for 95% of all questions, where RAPTOR may take 5 ms. Fewer than 1% of the journeys used a third line* |
| S3 | A journey is a stored plan with all its legs | **Whoever gets off decides again:** walk, or take the next line | A missed connection needs no rule of its own. *Trial: 13 to 23% of the journeys have a change* |
| S4 | Depots, drivers with shifts, spare vehicles; a bus that comes back late starts its next trip late (W11, MO-10) | **Every trip starts on time.** A trip is the way there and back, and then the bus is gone | Nothing in this phase shows who drives the bus. Delays still grow along the way |
| S5 | Taxis (§6.5) | **None**, until a phase needs them | *Trial: nobody has to walk far. At most 14 of about 26,000 ways on foot a day take more than 30 minutes, hardly ever one more than 35, and at night there are none above 15* |
| S6 | Passengers see how late each bus is, and how full | **They know the timetable, and see a full bus when it stands in front of them** | They decide again at the stop. Late buses then have a visible effect |
| S7 | Time at a stop depends on how many get on and off | **Always 20 seconds, 30 for the train** | On the map, nobody sees the difference |

What S1 to S7 leave out is not lost: §3 says where it comes. The roadmap gets these lines in step 1, together with the criteria that move (§9).

## 3. Scope

**In:** several bus lines and a train in cities of 10,000 people; changing between them; late and full vehicles; jobs in the whole city for everybody in a generated city; all of it on the map.

**Where:** towns of 1,000 people keep their one bus line, because 700 m need no more. Their bus stands in the traffic too. The district of Phase 1 has no cars, so its bus is always on time, and its people keep their jobs near home.

**Not in Phase 5:**

| | Where |
| --- | --- |
| Broken buses, closed stops, cancelled trips, detours, crowds after a concert, extra buses | Phase 7, together with all other events (roadmap A5-2) |
| Taxis | Phase 7, if the end of a concert or a broken bus needs them |
| Tickets, passes and what a bus costs | Phase 8. Until then, rides are free, as now |
| Tracks, stations and vehicles in 3D | Phase 6 |
| Drivers of buses, depots, spare buses, signals, parking next to a station, live information, several route workers | No phase needs them yet |

## 4. Data and interfaces

### 4.1 The world

```ts
/** The lines of public transport. They take the place of `route`. */
readonly lines?: readonly {
  readonly kind: 'bus' | 'train';
  /**
   * The way there and back, as in `route` today, bends included. `node`: the point of the network at the same place.
   * In a world with streets, every point of a bus line has one.
   */
  readonly path: readonly { readonly x: number; readonly y: number; readonly node?: number }[];
  /** `at`: the place of the stop in `path`, and `node` as today. */
  readonly stops: readonly { readonly at: number; readonly node: number }[];
}[];
```

- `createWorld` refuses what it refuses for a route today, and a bus line whose nodes are not joined by the edges of streets, one after the other. Which nodes are crossings, `crossingAt` in `mobility` knows since Phase 4.
- **How the generator makes a line:** the pack lists the points that a line passes, as parts of the width and height of the city. Each one becomes the nearest crossing. A bus takes the fastest way by car between them, and stops
  at crossings, about 400 m apart. A train goes straight from one point of its list to the next, and stops only there.
- The generator version goes up by one. World hashes change once.

### 4.2 Data packs

In `packs/cities`, the size `city` gets its `lines`, and its own numbers for the bus and the train. The size `town` gets nothing: it keeps the line along the main street and the bus of `packs/core`.

| Line | Passes (0 to 1, from one side of the city to the other) |
| --- | --- |
| Bus 1 | the main street, from one end to the other |
| Bus 2 | (0.2, 0), (0.2, 0.25), the centre, (0.8, 0.75), (0.8, 1) |
| Bus 3 | (0.8, 0), (0.8, 0.25), the centre, (0.2, 0.75), (0.2, 1) |
| Train | stations at (0.5, 0.1), the centre, (0.5, 0.9) |

| | Bus | Train |
| --- | --- | --- |
| Seats | 60 | 200 |
| Every | 10 min | 10 min |
| First and last start | 05:30, at weekends and on holidays 06:00; 22:30 | the same |
| Speed in the timetable | 25 km/h | 60 km/h |
| At a stop | 20 s | 30 s |
| **A line must save** (§5.3) | 5 min for the whole city; 0 in towns and in the district, as now | |

*Trial with 25 seeds of each character: in every city, at least 98% of the beds are within 600 m of a stop (the documents ask for 90%), the farthest one 747 m. With the bus of today it is 37 to 49%. A bus is back
after 13 to 29 minutes by the timetable. Without the train, 10 to 13% of the journeys have a change. Without buses 2 and 3, clearly fewer people ride.*

### 4.3 Saved tables

| Table | New |
| --- | --- |
| `vehicle` (new, `mobility`) | One row for each bus or train on the road: its line, when its trip started, the last point it passed, and when it leaves that point and reaches the next one. A row is used again when the trip is over. The table has as many rows as there were vehicles on the road at once, and grows when it needs one more: there is no fixed maximum. *Trial: about 20* |
| `journey` | The line. `trip` becomes the row of the vehicle |

Who waits at a stop and who is aboard follows from `journey`, as today: a vehicle at a stop looks at all travellers. With 10,000 people this takes 0.12 ms in the container (measured by the Reviewer), so about 0.6 s for all
5,000 stops of a day, and about half of that on the M1 Pro. So nothing more is kept in memory. What the map needs for all vehicles and all stops comes from one look at the table.

### 4.4 Ports

| Domain | Change |
| --- | --- |
| `mobility`, questions | In `options`, `bus` becomes `ride`, the best way with one or more lines. It is missing if it does not save enough (§5.3). `buses()` becomes `vehicles()`: line, place, how late, who is aboard. New: `lineOf(traveller)`, and `waiting()`: how many wait at each stop of each line |
| `mobility`, requests | `start(…, 'ride', companions)` instead of `'bus'`. `boardingDenied` stays |
| `city.map`, `city.now`, `city.citizen` | `lines` instead of `route` and `stops`; `vehicles` instead of `buses`; how many wait at each stop; the line of a person |

`journeyArrived` does not change, so `facilities` and `economy` do not change at all.

### 4.5 Old saves end here

Packs, generator version and tables change, so **saves from Phase 4 no longer load**, and the message says why. State hashes change in steps 1 to 3. Each step writes the new ones down once.

## 5. The rules

### 5.1 Buses and trains

1. Every ten minutes, a trip of each line starts, always on time.
2. **A bus drives like a car**: with the speed of the street, from crossing to crossing, one event for each. At a crossing it waits in the same line as the cars, and takes its three seconds
   (Phase 4 plan §5.1). A train drives at its own speed and waits for nobody.
3. **At a crossing with a stop, the stop comes first**: the bus goes to it at once, past the cars that wait, and joins their line when it leaves the stop. The line on the map counts buses too.
4. **A vehicle that comes early waits, and opens its doors at the time in the timetable.** So nobody who is there in time misses it. A late one opens them at once. People get off first. Then those who wait get on in the order in which they came, and those who came in the same moment in the order of their number. People who travel together get on together or not at all.
5. It leaves 20 seconds after it has opened its doors, the train after 30. The timetable is slower than an empty street, so a late bus catches up on the way.
6. How late it is: the time when it opens its doors, compared with the timetable. On the map, a bus that is more than three minutes late shows its minutes.

### 5.2 The best way

- For each line: walk to a stop, wait for the next trip, ride, and walk to the goal. For each pair of lines: the same with a change, where the walk from stop to stop takes at most four minutes. The earliest arrival wins; if two are equal, the one with less walking,
  and then the one with fewer lines and the lower number.
- It uses the timetable, also if a bus is late. Whoever comes to a stop gets on the next vehicle of their line that comes, also if it is a late one from before.
- Whoever gets off asks again: the next line, if it is sooner than walking, or on foot. Whoever is left behind by a full bus asks again too, as now, and `citizens` decides (`boardingDenied`).
- If walking takes no longer than what a line must save, nobody asks. This saves most of the questions.

### 5.3 When somebody takes a line

- **If it is sooner than walking, and by at least five minutes.** The five minutes are the rule for cars too. *Trial with "sooner than walking at all", the rule of today: many more people ride for a minute or two, buses are full, and in the garden suburb 2.9% of the small children come late to school,
  because their family waits for the next bus. With five minutes, it is at most 0.2%.*
- In a town, no ride saves five minutes (*measured: 0 rides a week instead of about 600*). So the number belongs to the lines in the pack: 0 for towns and the district, where the bus stays as it is.
- Cars come first, as in Phase 4: whoever may drive and saves five minutes compared with walking drives. The others look at the lines.
- **Plans at 03:00 do not change.** People without a car leave at the time that they need on foot. A line is planned to bring them at least five minutes early. So whoever takes a bus that is more than five minutes late, or is left behind by a full one, can come late (*trial: 0.8 to 1.2% of all workers
  come more than 15 minutes late, and with the same jobs but without lines it is 1.2 to 1.3%*).
- **No small child is alone because of a late bus.** The rule of Phase 4 §5.3 looks at who is at home, not at a planned time, so it covers buses too.

### 5.4 Jobs in the whole city

In Phase 4, drivers look for a job in the whole city, and everybody else near home. Now, in a generated city, **everybody** looks in the whole city, in the way of Phase 4 §5.2. *Trial: without this rule, half of the workers walk about four minutes, and only 0.3 to 1.3% of the ways to work are by line,
instead of 14 to 20%.* The price: for half of the people without a car, their work is now 15 to 17 minutes away on foot, and up to 30 for almost all others. Lines and cars make a part of these ways shorter.
Longer ways also make a few more people late: 1.1 to 1.2% of all workers come more than 15 minutes late in the grid city and the old town, instead of 0.7% (limit: 3%).

## 6. Dependencies

| What this plan needs from Phase 4 | In its code |
| --- | --- |
| Streets, crossings and drive times | Yes, `createDrives`. `crossingAt` says which node is a crossing |
| From when on the next car can pass a crossing | Yes, the table `crossing`. A bus uses the same row, as `carComes` does |
| The line of waiting cars on the map | Yes, `cars()`, with the column `cameFrom`. Buses join these lines |
| Drivers choose a job in the whole city | Yes, `inOrder` in `settle.ts`. §5.4 uses it for everybody |
| One place decides how somebody travels | Yes, `setOff` in `citizens.ts` |
| A parent stays while a small child is at home | Yes, `waitForParent`. *Trial on this code: no small child was alone in any run* |
| A test that watches 10,000 people and all cars every minute for a week | Yes, `week.test.ts`. Step 4 of this phase adds the lines to it. Phase 4 step 4 changes only tests, benches and the report, so the trial still fits |

| Phase | What this phase leaves for it |
| --- | --- |
| 6 3D view | Which vehicle is where, who is in it, and where the track is. When Phase 6 gives streets limited room, buses stand in the same lines as the cars |
| 7 City events | A vehicle is a row: a broken one stops, its riders get off and decide again |
| 8 Economy | The moment when somebody gets on, for the ticket |

Nothing is built in advance for these phases.

## 7. Limits

All on the owner's M1 Pro, in a fresh process for each city, for all three characters with seed 1. **None gets weaker.**

| 10,000 people | Limit | *Trial in the container* |
| --- | --- | --- |
| Creating the run | 10 s | not measured |
| One day, on average over the week | 10 s | 2.3 to 2.6 s, and 2.0 s without the lines and the new jobs |
| Saving / loading | 1 s / 2 s | not tried |
| Memory after a week | 250 MB | not measured. The new table is tiny |
| One wake-up of a person with its decision, 95% of all | 0.04 ms | **0.038 to 0.040 ms**, and 0.028 to 0.030 ms without the lines |
| Planning the day at 03:00, 95% of all | 0.05 ms | 0.027 to 0.039 ms, the same without the lines |
| Safari at 600× | at least 570× | not tried |
| **New (MO-7):** asking for the best way, 95% of all | 5 ms | 0.011 to 0.015 ms |

**A wake-up is the time to watch.** The lines make it about a third longer. On the M1 Pro, it took 0.021 ms in Phase 3, so with cars and lines it should take about 0.03 ms there, under the limit of 0.04 ms. That is an estimate. The run of Phase 4 on
the M1 Pro, which is still open, will make it better, and the real code can ask less often than the trial does.

A day has about 25,000 questions for the best way, and 27,000 to 33,000 events of buses and trains. Phase 4 has 40,000 to 70,000 events of cars.

**Rules for all phases:** works offline, with no new dependency; runs in Safari on an M1 Pro with 16 GB; safe for a child of 8; nothing that nobody uses.

## 8. Risks

| Risk | Answer |
| --- | --- |
| Lines make a wake-up of a person too slow | About three quarters of the limit, by the estimate of §7. Step 3 measures it in the container, before and after everybody uses the lines. A limit that is missed goes to the owner |
| The owner expects a train that people depend on | Said in §1. §10 has the alternatives |
| Full buses make small children late | The five minutes of §5.3. *Trial: at most 12 of 6,000 were late in a week, and 32 of 28,500 in four weeks.* Criterion 1 |
| Longer ways to work break meals, shopping or the plans of parents | *Trial, four weeks in each city: 0.9% of the workers came more than 15 minutes late, no small child was alone, and hardly anybody was very hungry.* Step 3 repeats this on the real code with three seeds |
| Looking at all travellers at each stop is too slow after all | Step 4 measures the day. Lists of who waits can still come then, inside `mobility` |
| Golden hashes change, and hide a mistake | As before: the checks of §9 look at what people and vehicles do, and all checks of the earlier phases keep running |

## 9. Acceptance

"The week" is the one of Phases 3 and 4: seven days from Monday, with the holiday on Thursday, 10,000 people and seed 1, in each of the three cities.

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | The week runs without a broken invariant, and all criteria of Phases 3 and 4 still hold. Above all: at least 99% of the small children are at school in time, no small child is at home without a parent, and at least 97% of the workers come at most 15 minutes late | |
| 2 | **One journey with everything:** a test with fixed choices follows one person who walks, takes a bus, changes to the train, and walks to work. All times are right to the millisecond | A5-1 (MO-2) |
| 3 | Everybody on a journey is in exactly one place: on foot, in a car, at a stop or in a vehicle. No vehicle has more people than seats. Everybody who waits at a stop is picked up, or decides again, also after the last trip of the day | MO-3 |
| 4 | **Punctual on the whole, late in the jam.** On Monday and Tuesday, at least 85% of all stops are reached at most 3 minutes late. In the grid city and the garden suburb, on Tuesday between 17:00 and 18:00, at least 5% of the stops of the buses are reached more than 3 minutes late, and none between 12:00 and 13:00. The train is always on time. *Trial: 97 to 99.5% in all, 9 to 27% late between 17:00 and 18:00 on both days (train included), and 18% or more in these two cities, none at noon* | A5-1 (MO-6) |
| 5 | The report has these numbers for each line and day: riders, how full, on time, and how many were left behind. The waiting time is there twice: at one stop, and **for a whole journey with all its changes**, each with the average, the median, 95% and the longest. *Trial with seeds 1 and 2: at a stop 2.7 to 2.9 minutes on average, 95% at most 8 to 9, the longest 12 to 22. For a whole journey 3.2 to 3.3 minutes on average, 95% at most 9 to 10, the longest 14 to 26* | MO-6 |
| 6 | **People use them.** On working days, at least 10% of the ways to work are by line in each city, and at least 5% of the journeys by line have a change. **On every working day of the week, in each city, at least 20 people use the train and a bus on one journey.** They are people of the city who decide for themselves; no test chooses them. *Trial: 14 to 20%, 13 to 23%, and 124 to 362 people on each working day with two seeds* | replaces A5-3 |
| 7 | At least 95% of the beds are within 600 m of a stop, for 100 seeds of each character | W11 (90%) |
| 8 | The best way equals that of a plain search through all lines and trips, on random networks | |
| 9 | The limits of §7 | MO-7 |
| 10 | The same choice gives the same state in Node and Chromium, and after saving and loading while people wait, ride and change, and buses are late | |
| 11 | People in the district do the same as at the end of Phase 4 | |

**What moves or ends:** A5-2 (broken bus, scenario 6) goes to Phase 7, with the test. A5-3 wants 20 to 35% of all ways by public transport; in a city of 2 km, most ways are
too short for that, so criterion 6 takes its place. MO-8 (route workers) and MO-10 (drivers and depots) have nothing to check, until a phase needs them.

## 10. What the owner decides

1. **A city of 2 km with a small train** (§1). Lines carry 14 to 20% of the ways to work, but only **4 to 6% of all ways**, because school, shops and friends are near.
   The roadmap wanted 20 to 35% of all ways (A5-3). That goal ends here, and criterion 6 takes its place.
   *Alternatives:* no train, only three buses: one kind of vehicle less to build and to draw, but the train is what you see best in 3D later. Or a second town some kilometres away, with a train that people really need: a new kind of map, so a phase of its own.
   Or a wider city with more people, which is Phase 9.
2. **The train is a line like a bus**, on a straight track between its three stations, without signals and depots (S1, S4). The track passes **above buildings**. On the map it is a straight line; in 3D it will stand on tall pillars.
   *Alternative:* a track above the streets. In a garden suburb it would turn sharply about 16 times on the way, so it would look wrong for a train.
3. **No taxis** (S5). The Phase 4 plan said that they come in Phase 5. The trial shows that nobody would need one.
   *Alternative:* a few taxis for people without a car. They need waiting places, calls, empty drives and a price, for about 15 rides a day.
4. **Everybody can work anywhere in the city** (§5.4). Ways to work get longer, and without that nobody needs a bus.
5. **People know the timetable, and not how late a bus is; at most one change is planned at a time** (S2, S3, S6). This changes ADR-015 for public transport.
6. **Broken buses come with the other events in Phase 7**, tickets in Phase 8 (§3, §9). The checks for several route workers (MO-8), and for drivers and depots (MO-10) end, until a phase needs them.
7. **Saves from Phase 4 end** (§4.5).

These points become ADR-041. Changes to them, to §3, or to the limits of §7 come back to the owner.

## 11. The steps

Each step is one pull request. All of them go from this plan straight to code. If a step turns out to be unclear, it gets a short plan of its own.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 Lines in the city** | §4.1 and §4.2, `lines` in `city.map`, and the lines on the map. `mobility` drives only the first line, as today. ADR-041, the roadmap (§3 and §9), and notes in `MOBILITY_SYSTEM.md` §7 and `WORLD_GENERATION.md` | Criterion 7, and each refusal of §4.1 has a broken example. New golden world hashes, equal in Node and Chromium |
| **2 Buses and trains drive** | §5.1 to §5.3, the table and the ports of §4.3 and §4.4; vehicles with their delay on the map. The best way is a module of its own | Criteria 2, 3, 8, 10 and 11 with small worlds and in towns. A bus behind 100 cars, a full bus, a family that does not fit, the last trip of the day, a late bus that somebody still catches, somebody who comes while an early bus stands at the stop (also the last one of the day), saving and loading in each of these |
| **3 The whole city uses them** | §5.4, the line on a person's page, and how many wait at a stop | Criteria 1, 3, 4 and 6 for a weekday in a city of each character. **Once, outside the test suite: four weeks in a city of each character with three seeds, and creating a few hundred towns, because the jobs change.** The speed of a wake-up before and after. A look at the page at 08:15 and 17:15 |
| **4 The week** | The test of the week with the lines, the benches for §7, and the report of the phase | All of §9. **Saving and loading, memory, the wake-up and Safari at 600× are measured on the M1 Pro**, because the trial could not show them. Then work stops for the owner's and ChatGPT's review |

**Could a second builder help?** Only a little. The module for the best way (step 2) needs nothing from step 1 except the shape of §4.1, so both could be built at the same time. Step 1 is small, so this saves little. Steps 3 and 4
need the ones before. A better place for a second builder is the static 3D city, the first part of Phase 6. It needs the finished map and little from Phase 5, but it needs a plan of its own and the owner's yes.
