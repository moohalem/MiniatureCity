# Phase 7.5 plan: bus stops

**State:** the scope and the decisions below are approved in principle by the owner (2026-12-29), after ChatGPT's review of the proposal. **Nothing is built yet.** Building needs two things: Phase 7 is completed, reviewed and accepted, and the owner explicitly authorises Phase 7.5,
on this plan in its final form (checked against the finished Phase 7). The reviews follow [REVIEW_PROCESS.md](../REVIEW_PROCESS.md). The decision record is ADR-046.

## 1. Summary

**The city already has designated bus stops, but nothing shows them in 3D.** Since Phases 5 and 6, every bus has fixed stops behind a crossing. People choose a stop, walk there, wait in rows, board while there is room, and get off at their stop. In the 3D view there is no sign, shelter or bench, so a bus seems to stop anywhere.

So Phase 7.5 can be small: **three steps that make the existing stops visible and repair where buses stand.** It needs no new pathfinding, no new boarding rules, no new package and no new saved table.

- **Build in 3.0:** a sign, a waiting area, a shelter with a bench, and route information on click (Levels 1 and 2).
- **Defer:** the bus station (Level 3). Only its useful part comes in: room for two buses at stops that several lines share.
- **Repair:** three position faults that a visible stop would make obvious (§2).

## 2. Architecture assessment

### What exists today

| Requirement | State | Where in the code |
| --- | --- | --- |
| Stops belong to valid places on the road | Exists. The generator puts a stop at a crossing about every 400 m, and the world refuses a line that leaves the streets | `worldgen/lines.ts`, `world/world.ts` |
| Buses know their stops and stop at the right position | Exists. The bus passes the crossing, then stands 10 m behind the zebra crossing | `mobility/vehicles.ts`, `mobility/junctions.ts` |
| Position fits the direction of travel | Exists. The stop is on the right side of the street on which the bus drives on | `stopBeside` in `mobility/pavement.ts` |
| Boarding and alighting at stops only | Exists. People get off first, then others board in the order in which they came, up to 60 seats. Doors stay open for 20 seconds | `stopAt` in `mobility/mobility.ts` |
| People choose a suitable stop | Exists. The best way with at most one change, by the timetable | `mobility/ways.ts` |
| Stops connect to the pavements | Exists. Walks use pavements and zebra crossings and end at the stop | `mobility/pavement.ts` |
| People wait in a waiting area | Exists. Three rows along the pavement, clear of car park entrances and station stairs | `#placeQueues` in `presentation/motion.ts` |
| Several buses at one stop | Partly. The simulation allows it, but the picture has room for one bus | `presentation/motion.ts` |
| Route information | Partly. The flat map shows stops and how many wait. A stop cannot be clicked | `apps/web/map.ts`, `inspector.ts` |
| Sign, shelter, bench | **Missing** in 3D | |

**The simulation already believes in shelters.** When it rains, people without an umbrella run to the next door *or bus stop* and wait there under its roof (`mobility/rain.ts`). The 3D view shows them standing in the open.

### What is wrong today

Measured: all 1,029 bus stops of 24 large cities (seeds 1 to 8 of each city type).

| Fault | How often | Cause |
| --- | --- | --- |
| A lamp post stands inside the waiting bus | 716 stops (70%) | A waiting bus reaches 0.85 m over the kerb, and lamps stand 0.6 m behind it. Lamps avoid car parks and stairs, but not stops |
| The rear of the waiting bus stands on the zebra crossing, by up to 5 m | 13 stops (1%), all in the old town | The stop is never placed beyond the next point of the street, and in the old town that point can be very near |
| A second bus has no room and must wait before the crossing | Possible at every stop. 50 stops (5%) have more than one line | Only 10 m lie between the zebra crossing and the middle of the first bus |

The third fault was read in the code and not watched. In the simulation, two buses stood at one stop for 31 and 94 minutes of a working day in two grid cities, and for 32 minutes in one of two old towns. In both garden suburbs it never happened.

### What can be reused

- **Placing things safely:** the train stairs of Phase 7 already search for a place clear of doors, drives, car parks and houses (`presentation/station.ts`).
- **Drawing:** benches, hedges and lamp posts are simple boxes, drawn together in a few calls (`Thing` in `presentation/scene.ts`). Shelters can be such boxes.
- **Not needed:** the building placement of the generator. A stop needs no lot.

## 3. Scope recommendation for 3.0

| Level | Recommendation | Why |
| --- | --- | --- |
| 1 Basic stop | **Build.** Only the sign and the marked waiting area are new | The behaviour exists |
| 2 Standard stop | **Build, as the normal stop** | The simulation already counts every stop as a roof in the rain |
| 3 Bus station | **Defer until after 3.0** | At most three bus lines meet in a city. A station would need a lot, its own lanes and rules for platforms |

**The level is not stored.** A stop gets a shelter where one fits, and only a sign where it does not. A shelter of 4.4 m fits within 4 m of the present waiting place at 1,005 of 1,029 stops (98%), clear of doors, drives, car park entrances and stairs. A choice of level per stop would be one more thing to save and manage, and nobody could use it yet.

**One size of shelter is enough.** It covers about 18 people with a bench. In six simulated working days, 79 to 90% of all waiting time was spent in groups of 18 or fewer.

**No limit on how many may wait.** The busiest stop had 134 people at 17:07, but the median stop never had more than 13 to 17. Those who do not fit under the roof stand beside it in rows, as today. Turning people away would need new decisions for them and would solve no visible problem.

**Left out:** any further system for managing public transport, people who sit on the bench, bus bays cut into the pavement, names for stops, and closed stops. The small district of Phase 1 has no streets with pavements, so it keeps its bus as it is. Towns of 1,000 people get the same stops as the large cities.

## 4. Stop positions

**Keep far-side for every stop.** All 1,029 measured stops are already behind a crossing with traffic lights, and each has at least 19 m of free street ahead of the bus.

| Position | Verdict | Reason |
| --- | --- | --- |
| Far-side | **Keep as the only kind** | The bus has passed the lights, so it blocks neither the crossing nor the line of cars waiting there |
| Near-side | Do not build | The bus would stand where cars wait for green. Phase 6 moved stops away from there on purpose |
| Mid-block | Do not build | Lines, timetables and walks to stops all end at crossings. It would touch four modules and solve no measured problem |

Two changes to the distance behind the crossing repair the faults:

1. **Short street pieces:** the stop may lie beyond the next point of the street, so that the whole bus is clear of the zebra crossing. This was not tried yet. The other way was tried, choosing another crossing in the generator: it left 7 of the 13 faults and made the distances between stops less even.
2. **Stops with several lines:** the first bus stands 13 m further on, so a second one fits behind it. All 50 shared stops have at least 20 m of free street for this.

## 5. Data model and integration

Today each line has its own list of stops, and one physical place can appear in several lists. Phase 7.5 adds **one list of physical stops**. It is calculated once, when a city is created or loaded, from the lines and streets that exist. It is not saved.

```ts
/** In the answer to `city.map`: every place where buses stop. Empty in a world without streets. */
readonly busStops: readonly {
  /** The middle of the waiting area, on the pavement. */
  readonly x: number;
  readonly y: number;
  /** The direction in which buses drive on. */
  readonly angle: number;
  /** Which lines stop here, and which stop of that line it is. */
  readonly calls: readonly { readonly line: number; readonly stop: number }[];
}[];
```

The picture adds its own part, also once for each city: where the sign stands, and where the shelter stands if there is room.

**Who decides what** stays as in Phase 7: the simulation decides where buses and people stop. The picture decides where posts and roofs fit around that place.

| Module | Change | Size |
| --- | --- | --- |
| `mobility` | Builds the list, and calculates the place of each stop with the two repairs. `vehicles.ts` and `pavement.ts` read the same place | Small |
| `sim-host` | Passes the list on in `city.map` | Very small |
| `presentation`, new file `bus-stop.ts` | Finds the place of sign and shelter, and gives their boxes | Medium |
| `presentation`, `layout.ts` | Lamps, trees and hedges keep clear of stops, as they already do for stations | Small |
| `presentation`, `motion.ts` | The rows leave out the bench. The rule for the second bus stays and now has room | Small |
| `apps/web` | A click on a stop shows its lines, the next bus of each by the timetable, and how many wait | Small |
| `worldgen`, `world`, `citizens`, `facilities`, `economy` | **None** | |

### Save compatibility

**Saves from before 7.5.1 can no longer be loaded.** Buses and walks in such a save are already under way to the old stopping places, so the run could not go on correctly.

- **Only 7.5.1 ends old saves.** 7.5.2 and 7.5.3 change nothing that is saved.
- **The city itself stays the same.** The same seed gives the same streets, buildings, lines and people. Only stops move by some metres, and the days run a little differently.
- **The program says why.** The distances of the stops move from the code into the `cities` data pack, and 7.5.1 raises the version of that pack. The load is then refused with the message that exists today: the save was made with version X of the pack, this build has version Y, and older runs cannot go on. Without a new version, only a vague message about different data packs would appear.
- **A refused load changes nothing.** The city that is running goes on.
- **No conversion of old saves.** It would have to rebuild every walk and bus on its way. The web page has no save button yet, so no city of the owner is lost.

## 6. Milestones

Three steps, one pull request each. **7.5.1 comes first. 7.5.2 and 7.5.3 each need only 7.5.1, and not each other.** Each one has its own tests and leaves a city that works, so work could stop after any of them. No step adds a transport system, a dependency or an abstraction for later.

| Step | What changes for the viewer | Contains | Done when |
| --- | --- | --- | --- |
| **7.5.1 Stops with one place** | Buses stand clear of zebra crossings, and two buses fit at shared stops. The flat map shows each stop on its own side of the street | The list of stops, the two position repairs, the new version of the data pack, new reference values for the tests | Criteria 1 to 4, 8 and 10 |
| **7.5.2 Stops in 3D** | Signs, shelters and benches at the stops. No lamp stands in a bus | Placing, drawing, clear surroundings, rows beside the bench | Criteria 5 to 7. The owner likes the look. One Safari run |
| **7.5.3 Information and report** | A click on a stop shows its lines, the next buses and who waits | The page, the measurements, the report of the phase | All criteria. Then work stops for the review of the phase |

The eight steps that the owner suggested map onto these three:

| Suggested step | Here |
| --- | --- |
| 1 Data model and road association | 7.5.1. The association exists, the list is new |
| 2 Designated stopping positions | 7.5.1. They exist, and two repairs are new |
| 3 Route navigation | Exists |
| 4 Waiting areas and pedestrian connection | Exists. 7.5.2 makes the area visible |
| 5 Boarding and alighting | Exists |
| 6 Basic visual assets, 7 shelters and benches | 7.5.2 |
| 8 Bus station | Deferred |

## 7. Complexity and performance

**Complexity: small.** It is much less than Phase 7: no new algorithm, table, package or dependency. The one uncertain part is the repair for short street pieces in 7.5.1.

**Expected cost: almost nothing in the simulation, and little in the picture.** This is an estimate until 7.5.2 is measured in Safari.

| Part | Cost |
| --- | --- |
| Simulation, while it runs | No new event, search or route. A stop is found by its number, as today |
| Creating a city | The list has 36 to 50 stops in a large city |
| Triangles | A trial shelter with sign and bench has 12 boxes, so 144 triangles. All stops of a city have 5,000 to 7,000. A picture has 1.1 to 2.4 million |
| Drawing calls | None added: 44 with and without shelters in the trial |
| Materials and quality levels | No new material. All four levels draw the same boxes. Small parts disappear beyond 700 m on High, like lamps |
| Glass | None. Walls are open or solid, because see-through surfaces cost more |

### Baselines to compare with

Simulation on the M1 Pro, with 10,000 people. Phase 7 is the run after its step 2, and the simulation has hardly changed since.

| | Limit | Phase 6: grid / old town / suburb | Phase 7: grid / old town / suburb |
| --- | --- | --- | --- |
| Wake-up of a person, 95% | 0.04 ms | 0.026 / 0.030 / 0.027 | 0.026 / 0.030 / 0.027 |
| One day | 10 s | 1.63 / 1.82 / 1.82 s | 1.69 / 1.81 / 1.87 s |
| Memory after a week | 250 MB | 81 / 118 / 89 | 85 / 122 / 91 |

Picture in Safari on the M1 Pro, garden suburb, time between pictures at 95%. Both versions ran in turns in one run on 2026-12-29.

| Scene | Limit | Phase 6 | Phase 7, step 4 |
| --- | --- | --- | --- |
| Quiet street, day | 20 ms | 19 | 20 |
| Middle of the city, day | 20 ms | 18 | 18 |
| Quiet street, rainy night | 25 ms | 26 | 19 |
| Middle of the city, rainy night | 20 ms | 21 | 19 |
| 1,000 people, rainy night | 20 ms | 19 | 18 |

**The rule for speed:** all existing limits stay, no scene may get more than 1 ms slower than the completed Phase 7, and there is no new exception. Both parts count. A scene that is already at its limit may not get slower at all.

**There is no time to spare.** In the full run of all cities, four scenes of the garden suburb took 21 to 22 ms, and the old town is at exactly 20 ms in every scene. The report of the first half of Phase 7 (pull request 105, still under review) covers this. 7.5.2 is compared with the completed Phase 7 in turns within one run. If it is too slow, the shelters get simpler.

## 8. Risks and dependencies

| Risk | Answer |
| --- | --- |
| Moving stops by some metres changes walks and buses a little, and so the numbers for late buses. In the evening of the garden suburb with seed 5, only 0.6% are late, an exception the owner accepted | 7.5.1 runs the week with six seeds of each city before it merges. A missed limit goes to the owner |
| The pavement is 3 m wide, and a waiting bus takes 0.85 m of it | The roof hangs from posts at the back, so the middle stays free for people who walk past |
| People walk through posts or the bench | Everything stands in the back row of the waiting area, and the rows leave out the bench. The contact counts of Phase 7 are measured again |
| A shelter hides a door or blocks a drive | It moves up to 4 m along the pavement, or the stop gets only a sign |
| The picture has no time to spare | See §7. If it is late, the shelters get simpler, and the limit stays |
| Scope grows towards a transport manager | Levels, names, closed stops and stations stay out (§3) |

### What Phase 7 provides

The first point is a condition for starting Phase 7.5. The other three are helpful and do not widen Phase 7.

1. **The bus breakdown (Phase 7, step 6) solves its own missing room for a second bus.** Its plan says that a broken bus stands at the stop for 20 minutes and the next one stops behind it. By the code, the next one has no room there: it would wait before the crossing in the picture and block that lane. This is part of Phase 7 and is not moved to 7.5. Step 7.5.1 uses the solution of Phase 7 and does not build a second one.
2. **The place of a stop should stay in one function** (`stopBeside` and the bay in `junctions.ts`), also for the broken bus.
3. **The search for a free place** for the station stairs should stay usable for other things.
4. **The final speed numbers of Phase 7** are the baseline for 7.5.2.

Phase 8 (Economy) needs nothing from Phase 7.5, and Phase 7.5 needs nothing from Phase 8. Tickets belong to the moment of boarding, which exists.

## 9. Acceptance and tests

| # | Criterion |
| --- | --- |
| 1 | For 100 seeds of each city type, every bus stop is behind its crossing, on the right side for its direction, and connected to the pavement |
| 2 | A waiting bus never stands on a zebra crossing, for the same 300 cities. *Today: 13 of 1,029 stops* |
| 3 | At every stop with several lines, two buses stand one behind the other without touching the crossing |
| 4 | All criteria of earlier phases hold in the week with six seeds of each city, with the exceptions that the owner has accepted |
| 5 | No lamp, tree or hedge stands in a waiting bus. *Today: a lamp at 70% of the stops* |
| 6 | At least 95% of the stops have a shelter, and all others have a sign. No shelter touches a building, a door, a drive, a way into a car park or stairs |
| 7 | All existing limits for the picture hold in Safari on the M1 Pro, no scene is more than 1 ms slower than the completed Phase 7, and there is no new exception |
| 8 | The same seed gives the same state in Node and Chromium, also after saving and loading with people at a stop and in a bus. Wake-up at most 0.04 ms |
| 9 | The owner likes the look |
| 10 | A save from before 7.5.1 is refused with a message that names both versions and says why. The city that is running does not change |

### The owner's test list

| Test | State |
| --- | --- |
| Bus finds its stops and stops at the right position | Exists (`transport.test.ts`, `motion.test.ts`). New: the exact place for short pieces and shared stops |
| Boarding and alighting, a full bus, a crowded stop | Exists (`bus.test.ts`). New: 130 people at one stop stand in rows, clear of road, doors and bench |
| Choosing a suitable stop | Exists (`ways.property.test.ts`, on random networks) |
| Pedestrian connection | Exists (`streets.test.ts`, `pavement.test.ts`). New: criterion 1 for all stops |
| Several buses at one stop | **New:** two lines at the same moment, in a small world with fixed choices |
| Stops near crossings | **New:** criterion 2 as a property test |
| Invalid or unreachable positions | Exists for lines that leave the streets (`world.test.ts`). New: a stop without room gets only a sign |
| Transport stays unaffected | Exists: the week with 10,000 people, and the state hashes |
| Older saves | New: a save with the earlier version of the data pack, for criterion 10 |

## 10. Decisions

1. **Three steps,** as in the milestones.
2. **Levels 1 and 2 in 3.0.** Level 3, the bus station, comes after 3.0.
3. **One design of shelter wherever it fits,** and a simple bus stop sign everywhere else.
4. **Far-side stops only.**
5. **No limit on how many people wait at a stop.**
6. **The corrections of the stopping positions,** if the regression tests pass (criteria 1 to 4, 8 and 10).

Approved on 2026-12-29, together with four conditions: the breakdown's stopping space is solved in Phase 7, the rule for speed, clear messages for older saves, and three independent steps without extra systems. A change to any of these goes back to the owner.

## 11. How this was measured

- **Code:** `v3-development` at `331645b` (Phase 7, step 4), in a throwaway copy. Nothing from it is kept.
- **Stops:** all bus stops in large cities with seeds 1 to 8 of each of the three types, counted once for each place and direction. In 18 towns of 1,000 people, all 72 stops are far-side, none has a bus on the zebra crossing, and all have room for a shelter within 4 m.
- **Waiting people:** the first Monday from 05:30 to 22:00, every 20 seconds, with seeds 1 and 2 of each large city.
- **Shelter:** boxes added to the real 3D view, to see the look and count triangles and drawing calls.
- **Not measured:** the speed on the M1 Pro, the repair for short street pieces, and two buses at one stop in the picture.
