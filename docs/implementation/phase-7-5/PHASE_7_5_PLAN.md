# Phase 7.5 plan: bus stops

**State:** the owner accepted Phase 7 and gave the go to build Phase 7.5 on 2026-12-30. All three steps are built (§5.5 to §5.7), and the owner accepted the phase that day with four documented deviations ([report](../PHASE_7_5_REPORT.md), §10). The scope and the decisions in §10 were approved on 2026-12-29, and ChatGPT's review of that day and the owner's guidance on it are worked in.
After step 3 and the audit of the phase, the work stops. The decision record is ADR-046.

**In short**

- **The city already has bus stops, but nothing shows them in 3D.** People choose a stop, walk there, wait in rows, get on and get off. There is no sign, shelter or bench, so a bus seems to stop anywhere.
- **The phase is small.** Three steps, one pull request each: buses stand in the right place; signs, shelters and benches in 3D; information on click, and the report.
- **The two repairs of the bus positions were tried** in a throwaway copy, and both work (§5.2).
- **It adds no** pathfinding, boarding rule, package, dependency or saved table.

| Asked by the governance | Where |
| --- | --- |
| 1 Objectives and outcomes | §1 |
| 2 Architecture and components | §2 |
| 3 Scope and exclusions | §3 |
| 4 Data and interfaces | §4 |
| 5 Dependencies | §6 |
| 6 Speed and other limits | §7 |
| 7 Risks | §8 |
| 8 Acceptance and tests | §9 |
| 9 The steps | §11 |

## 1. What you get

| Step | What you see |
| --- | --- |
| 1 Buses stand in the right place | No bus waits on a zebra crossing. Where several lines stop, two buses stand one behind the other. The flat map shows each stop on its own side of the street |
| 2 Stops in 3D | A sign at every stop, and a shelter with a bench wherever it fits. No lamp post stands inside a bus |
| 3 Information and report | A click on a stop shows its lines, the next bus of each line and how many people wait. **Then work stops for the audit of the phase** |

### 1.1 What exists already

| What a stop needs | Today | Where |
| --- | --- | --- |
| A valid place on the road | A stop at a crossing about every 400 m. The world refuses a line that leaves the streets | `worldgen/lines.ts`, `world/world.ts` |
| Buses that know and find it | The bus passes the crossing and stands 10 m behind the zebra crossing, on the right side for its direction | `mobility/vehicles.ts`, `mobility/junctions.ts` |
| People who choose it and walk there | The best way with at most one change. Walks use pavements and zebra crossings | `mobility/ways.ts`, `mobility/pavement.ts` |
| Waiting, getting on and off | Three rows on the pavement. First people get off, then others get on in the order in which they came, up to 60 seats | `presentation/motion.ts`, `mobility/mobility.ts` |
| Shelter from the rain | **The simulation already counts every stop as a roof:** people without an umbrella run to a door or a bus stop. The 3D view shows them in the open | `mobility/rain.ts` |
| Information | The flat map shows stops and how many wait. A stop cannot be clicked | `apps/web/map.ts` |
| Sign, shelter, bench | **Missing** | |

### 1.2 What is wrong today

Counted at all 1,029 bus stops of 24 large cities (seeds 1 to 8 of each character):

| Fault | How often | Cause |
| --- | --- | --- |
| A lamp post stands inside the waiting bus | 716 stops (70%) | The bus reaches 0.85 m over the kerb, and lamps stand 0.6 m behind it. Lamps avoid car parks and stairs, but not stops |
| The rear of the bus stands on the zebra crossing, by up to 5 m | 13 stops, all in the old town. In 52 more cities of each character (seeds 9 to 60): 108 of 6,686, 4 of them in the garden suburb | The place is never beyond the next point of the street. Such a point can be a door only 11 m away |
| A second bus has no room | Every stop. 50 stops have more than one line | Between the zebra crossing and the middle of the first bus are only 10 m |

**The third fault was watched** from 16:00 to 19:00 in four large cities. In the grid city with seed 1, the second bus waited before the crossing for 7.3 of the 7.6 minutes in which two buses were at one stop.
With seed 2, the two buses stood partly inside each other for 10.5 of 17.7 minutes, and the second one covered the zebra crossing.

## 2. Architecture

**The simulation decides where buses and people stop, and the picture decides where posts and roofs fit around that place.** This is the rule of Phase 7, and it stays.

| Module | Change | Size | Step |
| --- | --- | --- | --- |
| `mobility`, `junctions.ts` | The place of a stop follows the two rules of §5.2. **It stays the only place in the code that calculates it.** | Small | 1 |
| `mobility`, `vehicles.ts` | A bus that leaves a stop beyond a door does not drive back to that door | Very small | 1 |
| `mobility`, `pavement.ts` | A walk to or from a stop beyond a door does not go to that door and back | Very small | 1 |
| `mobility`, `sim-host` | One list of physical stops in `city.map` (§4) | Small | 1 |
| `presentation`, `station.ts` | Station stairs keep clear of buses with numbers of their own today (5 to 32 m behind the crossing). They use the list instead | Small | 1 |
| `apps/web`, `map.ts` | The flat map draws the list | Very small | 1 |
| `presentation`, new file `bus-stop.ts` | Finds the place of the sign and the shelter, and gives their boxes. Pure functions | Medium | 2 |
| `presentation`, `layout.ts` | Lamps, trees and hedges keep clear of stops, as they do for stations. A lamp moves along the pavement instead of vanishing | Small | 2 |
| `presentation`, `motion.ts` | The waiting rows leave out the bench | Small | 2 |
| `mobility`, `sim-host` | The question `city.stop` (§5.4) | Small | 3 |
| `apps/web`, `inspector.ts`, `choice.ts` | A stop can be clicked, in 3D and on the map | Small | 3 |
| `worldgen`, `world`, `citizens`, `facilities`, `economy` | None | | |

**Reused:** the search for a free place from the station stairs, the simple boxes that already draw benches and hedges in a few calls, and the waiting rows.
**Not used:** the placement of buildings. A stop needs no lot.

## 3. Scope

**In:** the three steps of §1.

- **Levels 1 and 2,** the basic stop and the standard stop. No level is stored: a stop gets a shelter where one fits, and a sign everywhere else.
- **One design of shelter,** 4.4 m long, with a bench. About 18 people fit under it. In six simulated days, 79 to 90% of the waiting time was spent in groups of 18 or fewer.
- **Large cities and towns** alike. A town of 1,000 people has only four stops.

**Out:**

- **Level 3, the bus station,** until after 3.0. At most three bus lines meet in a city, and a station would need a lot, its own lanes and rules for platforms.
- Near-side and mid-block stops (§5.1).
- A limit on how many people wait. The busiest stop had 134 people at 17:07, and they stand in rows beside the shelter, as today.
- People who sit on the bench, names for stops, closed stops, and bus bays cut into the pavement.
- Any further system for managing public transport, such as control of the distances between buses.
- Costs of stops. Phase 8 does not need them.
- The small district of Phase 1. It has no streets with pavements and keeps its bus as it is.

## 4. Data and interfaces

| What | Change | Step |
| --- | --- | --- |
| `packs/cities`, `streets` | Two distances, in metres: how far behind the zebra crossing a bus stands (10, a number in the code today), and how much further where several lines stop (11). **The version of the pack goes up** | 1 |
| `city.map` | The new list `busStops`. Calculated once when a city is created or loaded, from the lines and the streets. Not saved | 1 |
| `city.stop` | A new question about one entry of `busStops`. The answer has the next departure of each line, read from the timetable that `mobility` has | 3 |
| `city.now` | Nothing new. It already says how many people wait at each stop of each line | |
| Saved tables, events, random numbers | None | |

```ts
/** In `city.map`: every place where buses stop. Empty in a world without streets. */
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

Two stops are one physical stop if they are at the same crossing and the buses drive on into the same street. The list has 36 to 50 entries in a large city.

**Saves.** Step 1 ends all earlier saves, and steps 2 and 3 end none.

- *Why:* buses and walks in an old save are under way to the old places.
- *What the program says:* because the version of the pack goes up, the load is refused with the message that exists today. It names both versions and says that older runs cannot go on. If only the content of the pack changed, the message would be vague.
- *What stays:* the running city goes on after a refused load. The same seed still gives the same streets, buildings, lines and people.
- *No conversion.* It would have to rebuild every walk and every bus on its way. The page has no button for saving, so no city of the owner is lost.

## 5. The rules

### 5.1 Behind the crossing only

| Position | Verdict | Why |
| --- | --- | --- |
| Behind the crossing (far-side) | **The only kind** | The bus has passed the lights, so it blocks neither the crossing nor the cars that wait there. All 1,029 stops are there today |
| Before the crossing (near-side) | Not built | The bus would stand where cars wait for green |
| Between two crossings (mid-block) | Not built | Lines, timetables and walks to stops all end at crossings. Four modules would change for no measured problem |

### 5.2 Where a bus stands (step 1)

1. **The whole bus is clear of the zebra crossing.** It stands 10 m behind it, also beyond the next door, as long as the street goes straight on. Short pieces of street no longer pull it back.
   A slight bend of up to 10 degrees counts as straight, and the bus stands on the street behind it.
2. **Where several lines stop, the first bus stands 11 m further on,** and a second one fits behind it. People wait beside the first bus.
   As today, nobody walks through a door in the picture: whoever gets on disappears from the waiting place. With the second bus, this happens about 13 m from it.
3. **A third bus waits before the crossing,** as the second one does today.
4. **At a stop with one line, nothing changes.** Two buses of the same line rarely meet there, and then the second one still waits before the crossing. In the trial this took 18 seconds at each stop.

**The trial.** About 25 changed lines in `junctions.ts` and `vehicles.ts`, on the code of Phase 7 step 4:

| | Today | In the trial |
| --- | --- | --- |
| Stops where the bus stands on the zebra crossing, of 1,029 | 13 | **0** |
| Minutes in which standing buses cover a zebra crossing, all buses added up, 16:00 to 19:00, old town, seeds 1 and 5 | 52 and 29 | 0.3 and 0.5 |
| Second bus right behind the first, grid city, seed 1 | 0.3 of 7.6 min | 6.5 of 7.4 min |
| Two buses inside each other at a stop, grid city, seed 2 | 10.5 min | 1.1 min |
| Platforms with stairs in 24 cities, with the longer free space for buses | 139 of 144 | 139 of 144 |
| Tests of `mobility`, `sim-host` and `presentation` | | 482 of 483 pass. The last one holds a fixed hash, which has to change |

The minutes on the zebra crossing that are left are the last metres of buses that roll into their place. The 1.1 minutes come mostly from three buses at one stop, where the third one stands inside the second. **Step 1 repairs this** with rule 3.

**The week with 10,000 people,** six seeds of each character, on the code with and without the change:

- **Late buses: no difference** in the 14 weeks that the test finishes, on all days (0 to 1.0%) and from 17:00 to 18:00 (grid city 3.3 to 12.2%, garden suburb 0.6 to 11.6%). All other numbers that the test reports differ by at most 0.1 percentage points, and the waiting time at 17:00 in one city by 4 seconds.
- **Garden suburb 5** has 0.6% late buses from 17:00 to 18:00, with and without the change. The test skips this check for it, so step 1 reports the number.
- **With rain on Monday and Tuesday,** only garden suburb 2 was tried: 0.98% late buses, with and without the change, where at least 1% is asked. The owner decides about the rainy weeks with Phase 7.
- **Four weeks fail, with and without the change:** in grid city 3 and old town 2, 3 and 4, the same small child has only one meal on the Wednesday. This is known since Phase 3 and in the reports. The test stops there, so its later checks say nothing about these four weeks. Step 1 runs these checks for them too.

*Tried and not chosen:* another crossing for the 13 stops, picked by the generator. It left 7 of them and made the distances between stops less even.

**Slight bends, found by the internal review and tried afterwards.** The first trial stopped at every bend, and at 11 of 109 stops with several lines in the garden suburb (seeds 1 to 60) the second bus had no room. These bends have 1 to 5 degrees.
With rule 1 as it stands above, the first bus has its full distance at all 109. From 16:00 to 19:00, two buses at one stop stood inside each other for 1.2 minutes instead of 5.4 (seed 26), and for 0.3 instead of 8.4 (seed 51). The tests gave the same result as before: only the fixed hash changes.

**What no trial solves yet.** Step 1 does:

- *Walks that turn round.* If a stop lies beyond a door, whoever comes from the far side walks to the door and back to the stop. In the old town with seed 1, 1,890 of 42,655 walks of a day turn round on the spot (1,328 today, for another reason that is not part of this phase). In the grid city 204, and none today. The points on the wrong side of the stop are left out, as in `vehicles.ts`.

**One stop is tight.** In one old town, a stop of two lines has only 5 m of street left ahead of the first bus. That is enough for step 1, but no shelter fits there.

### 5.3 The sign and the shelter (step 2)

1. **The sign** stands at every stop, near the front door of the bus.
2. **The shelter** stands at the back of the pavement, beside the waiting place. Its roof hangs from posts at the back, and nothing stands on the half of the pavement beside the road.
3. **If something is in the way,** it moves up to 4 m along the pavement. It keeps clear of the zebra crossing, doors, drives, ways into car parks, stairs and buildings. If no place is free, the stop has only its sign.
4. **People:** the rows leave out the bench, and nobody stands or walks through posts. Waiting in the rain follows today's rules.
5. **Lamps, trees and hedges** keep clear of the bus and the shelter. A lamp moves along the pavement, so that the stop does not become darker.
6. **The free strip:** the pavement is 3 m wide **in all,** and people wait on its back half. So 1.25 m beside the road stay free of people who wait, posts, sign and bench, along the whole stop, as today. While a bus stands there, it reaches 0.85 m over the kerb and 0.4 m are left. Then people who walk past make room for each other as in Phase 7. *Calculated from the rules of the picture. Criterion 7 tests it with 130 people.*
7. **The look:** boxes like the benches of today, with no glass and no light of its own. The three characters share one design.

With the places of §5.2, a shelter fits within 4 m at 1,006 of 1,029 stops (98%): 301 of 303 in the grid city, 329 of 339 in the old town, 376 of 387 in the garden suburb.

### 5.4 Information (step 3)

A click on the sign or the shelter, or on the stop on the flat map, shows in the panel that exists for people and buildings: the lines and their directions, the next bus of each line **by the timetable,** and how many people wait for each line.
How late a bus is, is shown at the bus, as today.

The lines and the waiting people are already there. **The next buses are not:** the page does not know the timetable. So step 3 adds one small question, `city.stop`, in the way of `city.citizen`: the page asks it only while a stop is selected.

### 5.5 How step 1 was built

- **The place of a stop** is still calculated in one function (`junctions.ts`). The two distances are in the `cities` pack, now version 0.10.0: `"stops": {"behind": 10, "further": 11}`.
- **Room behind a broken bus** (§12): Phase 7 moves the *broken* bus further on in the picture, by up to 26 m, and the next one stops behind it at the stop. Nothing of this changes. The broken bus now goes on from the new place of the stop.
- **A slight bend at a door between the crossing and the stop** needed one more thing: the way of the bus that the picture hears has this door as a point. Without it, a test with a bend of 4 degrees had a bus jump to the end of the street.
- **Walks:** whoever comes from the far side no longer goes to the door and back. 1,328 walks of a Monday turn round on the spot in the old town with seed 1, 3,433 in the garden suburb and none in the grid city, exactly as before the change.

| Checked | Before | Now |
| --- | --- | --- |
| Stops in 300 cities (seeds 1 to 100) where a bus stands on a zebra crossing, of 12,742 | not counted | **0** (criteria 1 and 2) |
| Stops with several lines where the second bus has no room, of 807 | all | **0** (criterion 3) |
| Two buses at one stop, 16:00 to 17:00, six cities: the second one right behind the first | 0 of 16.6 min | 15.8 of 16.2 min |
| Two buses inside each other there | 1.5 min | **0** |
| Platforms with stairs in 24 cities, of 144 | 139 | 139 |
| 36 weeks (six seeds of each character, dry and with rain): weeks that pass | 14 dry, 12 with rain | The same weeks |
| The other ten, with every later check of the test run too | The child with one meal in grid city 3 and old town 2, 3 and 4, dry and with rain. In garden suburb 2 and 5, too few late buses with rain | The same children, 0.98% and 0.3% late buses, and nothing else |
| Late buses of garden suburb 5 in the dry week, 17:00 to 18:00 (1% asked, accepted by the owner) | 0.6% | 0.6% |
| People and vehicles in contact, 17:00 to 17:10 in one city of each character | 67 contacts, 63 s in all | 63 contacts, 61 s |
| People inside each other there, limit 1% | 0.22 to 0.59% | 0.23 to 0.58% |

### 5.6 How step 2 was built

- **One new file,** `bus-stop.ts` in `presentation`: where the sign and the shelter fit, their boxes, and the line that nobody crosses there. No new drawing call, no new type of model.
- **Everything on the ground is in the back half of the pavement.** Only the roof reaches over the middle, 2.35 m high.
- **What a shelter keeps clear of** is taken from where the paths and drives really cross the pavement, also when a house stands at a small angle or 45 m behind it.
- **Pillars of the train** also keep clear of the place where a bus waits. In 90 cities, 4 stood in it.
- **Below the roof, nobody stands in the last row,** so the bench stays free. The people who wait stand before it.
- **People push each other.** In a crowd of 130, those in the first row were up to 0.33 m in the free strip, already in Phase 7. Now nobody at a bus stop is pushed over its edge, and the last ones are not pushed more than 10 cm off the pavement (0.35 m before).

| Checked in 300 cities (seeds 1 to 100, `CITIES=100` in `stops.test.ts`) | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Stops with a sign | all | all | all |
| Stops with a shelter (95% asked) | 3,802 of 3,808 (99.8%) | 4,086 of 4,155 (98.3%) | 4,544 of 4,779 (95.1%) |
| Lamps, trees, hedges, pillars or stairs in a waiting bus | 0 | 0 | 0 |
| Shelters at a building, door, drive, way into a car park, stairs or zebra crossing | 0 | 0 | 0 |

**In the garden suburb, the share of shelters depends on the seeds.** The Reviewer counted 2,718 of 2,889 stops (94.1%) with seeds 101 to 160. Together with seeds 1 to 100, it is 94.7%. Criterion 6 names seeds 1 to 100, and the search was not tuned further.

**The work for one picture,** measured in the container with the two versions in turns (17:06, everybody who is outside): 6.2 instead of 6.1 ms in the old town and 5.7 instead of 5.6 in the grid city. That is about 2% more, and less than the times differ from run to run. No drawing call is added. The Safari run at the end of the phase decides.

**People and vehicles in contact,** 17:00 to 17:10 in two cities of each character: 168 contacts and 164 s in all, 184 and 188 s after step 1. In single cities it is up to 4 more or 10 fewer. People inside each other: 0.23 to 0.73%, 0.18 to 0.58% after step 1. The limit of 1% is kept, but there are more, because the bench and the posts take some of the room of the people who wait.

### 5.7 How step 3 was built

- **People fill the shelter first.** The owner saw them beside a nearly empty shelter: they lined up around the middle of the stop, but 15 to 24% of the shelters stand more than 1 m further along. Now the columns that are nearest to the shelter fill up first. The columns themselves stay where they were, so nobody stands nearer to a crossing. About 14 people fit below the roof. In ten minutes from 17:00 in three cities, 95 to 100% of these places are used when enough people wait, and 81 to 92% before.
- **A needless search is gone.** For every group of people who wait, each picture looked through all bus stops again. Now the stop is found once.
- **One small question,** `city.stop {stop}`: for each line that stops there, when its next bus should come by the timetable. After the last bus of a day, it is the first one of the next day. The page asks it only while a stop is selected.
- **The panel** shows for each line the direction to its next stop, the time, and how many people wait: `Bus 2 to the north-east: 14:35, 4 people wait`. A line that ends there is left out, because nobody gets on.
- **In 3D,** a click on the sign or the roof selects the stop, and one on somebody below the roof selects them.
- **On the flat map,** a click on a stop selects the stop. Before, it selected one of the people who wait, because all of them share its point. In 3D, each of them can still be selected.
- `bus-stops.test.ts` waits for the next bus at each stop of a town at noon. Each one stands there in the second after the time that the panel shows.

## 6. Dependencies

| Phase | What matters |
| --- | --- |
| 5 Public transport | Its criteria for late and full buses stay (§8) |
| 6 The city in 3D | People, rows, rain and the levels of quality are used as they are |
| 7, step 6: the bus breakdown | **Condition for the start.** A broken bus stands at any stop for 20 minutes, and the next one has no room behind it today. Phase 7 owns the rule for this. Phase 7.5 uses it, tests it again, and builds no queue of its own. If it already moves the stops, step 1 gets smaller. **Phase 7 has to show in tests:** the broken bus keeps its place; the next bus stops behind it without touching it; one more bus behaves properly when that place is taken; and none of them blocks a zebra crossing, station stairs or other traffic that has to pass |
| 7, the other steps | Two things that help and cost nothing: the place of a stop stays in one function, and the search for a free place stays usable. The final speed numbers are the baseline of §7 |
| 8 Economy | Neither needs the other. Tickets belong to the moment of getting on, which exists. Lorries that keep clear of stops use the same function for the place of a stop, and no second one |
| 9 Scale | Before the release work, one test of everything together: buses, broken buses, lorries, crossings and the ways to the stops |

## 7. Limits

**All existing limits stay, no scene gets more than 1 ms slower than the completed Phase 7, and there is no new exception.** Both parts count: a scene that is already at its limit may not get slower at all.

| | Limit | What is known |
| --- | --- | --- |
| Time between two pictures in Safari on the M1 Pro, 95% | 20 ms, and 25 ms for the garden suburb's quiet street on a rainy night. At most 1 ms more than Phase 7 | After step 4 of Phase 7: 18 to 20 ms in the grid city, **exactly 20 ms in all scenes of the old town,** 18 to 22 ms in the garden suburb |
| Work of the page for one picture | 8 ms | 5 to 7 ms |
| Graphics memory | 500 MB | 471 MB. All shelters together are 5,000 to 7,000 triangles, of 1.1 to 2.4 million in a picture |
| Drawing calls | None added | 44 with and without shelters in a trial with 12 boxes (144 triangles) for each stop |
| Wake-up of a person | 0.04 ms | 0.026 to 0.030 ms. No new event, search or route |
| A day with 10,000 people; memory after a week | 10 s; 250 MB | 1.7 to 1.9 s; 85 to 122 MB |

**How the picture is measured:** the completed Phase 7 and step 2 take turns in one run in Safari at the level High. One run by the owner **at the end of the phase,** after step 3. The owner asked for this on 2026-12-30. Until then, step 2 has the measurements of §5.6.

- *Cities:* **all three large cities,** seed 1, as in the speed check of today.
- *Scenes:* the nine of the speed check. Quiet street, middle of the city, whole city and 1,000 people, each by day and on a rainy night, and the middle of the city at 600× by day. In all three cities, the middle and the 1,000 people are at a crossing with a bus stop, so shelters are in the picture.
- *Order:* the two versions follow each other directly in each scene, and the one that begins changes from scene to scene. The three cities are measured one after the other with a pause, so that a warm Mac does not count against the last one.

- *A miss:* a scene of step 2 is over its limit while Phase 7 keeps it in the same run, or it is more than 1 ms slower than Phase 7 in the same run.
- *Both are over the limit in the same run:* no pass and no silent excuse. The owner gets both numbers and decides.

**If it is too slow,** in this order: shelters disappear at a shorter distance, then the shelter gets fewer boxes, then the result goes to the owner. The limit does not move.

## 8. Risks

| Risk | What we do |
| --- | --- |
| **The old town has no time left** (20 of 20 ms) | Step 2 replaces nothing expensive, so this is the main risk. It is measured before the merge, and the shelter gets simpler if needed (§7) |
| **Stops that move change the numbers of late buses.** The garden suburb with seed 5 already has only 0.6% at 17:00, an exception that the owner accepted | Six seeds of each character run a week before step 1 is merged. In the trial, the numbers stayed the same (§5.2). A criterion that fails goes to the owner |
| Phase 7 step 6 changes the same lines of code | Step 1 starts from the finished Phase 7. §12 is checked first |
| People walk through posts or the bench | Everything stands in the back row, and the rows leave it out. The counts of contacts of Phase 7 are measured again: not more than before |
| A shelter hides a door or blocks a drive | It moves or is left out (§5.3), and criterion 6 tests 300 cities |
| Lamps that move leave a dark place | A lamp moves by a few metres. The owner looks at a stop at night |
| The scope grows towards a transport manager | §3 lists what stays out. A change goes to the owner |

## 9. Acceptance and tests

| # | Criterion | Step |
| --- | --- | --- |
| 1 | In 100 cities of each character, every bus stop is behind its crossing, on the right side for its direction, and connected to the pavement | 1 |
| 2 | In the same 300 cities, no bus that stands at a stop covers a zebra crossing. *Today: 13 of 1,029 stops. Trial: none* | 1 |
| 3 | At every stop with several lines in the same 300 cities, two buses stand one behind the other. They do not touch each other or the zebra crossing, also behind a slight bend. A third one waits before the crossing. **Bends of 1 to 5 degrees are tested on their own,** with two and with three buses | 1 |
| 4 | All criteria of earlier phases hold in the week with six seeds of each character, dry and with rain, with the exceptions that the owner has accepted by then and no others. For the four weeks of §5.2, an exception would count only for the same child, and the later checks run there too. The late buses of garden suburb 5 are reported | 1 |
| 5 | In the same 300 cities, no lamp, tree, hedge or station stairs stand in a waiting bus. *Today: a lamp at 70% of the stops* | 2 |
| 6 | **Every stop has a sign.** Counted apart: at least 95% of the stops of each character have a shelter too. *Counted before: grid city 99%, old town 97%, garden suburb 97%.* No sign or shelter touches a building, a door, a drive, a way into a car park, stairs or a zebra crossing | 2 |
| 7 | **The free strip.** With 130 people at one stop, the 1.25 m beside the road (§5.3) stay free of people who wait, posts, sign and bench | 2 |
| 8 | The limits of §7 hold in Safari on the M1 Pro, in the scenes and cities listed there | 3 |
| 9 | The same seed gives the same state in Node and Chromium, with and without the picture, and after saving and loading with people at a stop and in a bus | 1 |
| 10 | The owner likes the look, by day and at night | 3 |
| 11 | A save from before step 1 is refused with a message that names both versions and says why, and the running city does not change | 1 |
| 12 | A click on a stop shows its lines, the next buses and the waiting people, and they agree with the simulation | 3 |
| 13 | **Signs, shelters and clicks change nothing in the simulation:** the state hashes of the week are the same before and after steps 2 and 3. So stops, chosen ways and all movements stay as they are | 2, 3 |

**Tests**

| What | Exists | New |
| --- | --- | --- |
| Buses find their stops and stand in the right place | `transport.test.ts`, `motion.test.ts` | Criteria 1 and 2 as property tests |
| Several buses at one stop | | Two and three buses at the same moment, in a small world, on a straight street and on bends of 1 to 5 degrees |
| Getting on and off, a full bus, a crowded stop | `bus.test.ts` | 130 people at one stop stand in rows, clear of the road, doors, the bench and the free strip |
| Choosing a stop, and the walk there | `ways.property.test.ts`, `streets.test.ts` | No walk to or from a stop turns round because of a door |
| Places without room | `world.test.ts`, for lines that leave the streets | A stop without room for a shelter has only its sign |
| Older saves | The refusal for another version of a pack | A save with the version before step 1 |
| Transport as a whole | `week.test.ts` and the fixed hashes | New hashes for the same tests, once, in step 1 |

## 10. What the owner decided

On 2026-12-29:

1. **Three steps,** each in its own pull request.
2. **Levels 1 and 2 in 3.0,** and Level 3 after it.
3. **One design of shelter wherever it fits,** and a simple sign everywhere else.
4. **Stops behind the crossing only.**
5. **No limit on how many people wait.**
6. **The corrected positions of the buses,** if the regression tests pass (criteria 1 to 4, 9 and 11).

With these conditions: Phase 7 solves the space behind a broken bus itself; the rule for speed of §7; a clear reason when an older save is refused; and no further transport systems, dependencies or unnecessary abstractions.

After ChatGPT's review, on the same day: Phase 7 owns the spacing at a broken bus; bends get tests of their own; every stop has a sign, and shelters are counted apart for each city; the scenes and seeds of the speed run are fixed, with all three cities; signs, shelters and clicks stay in the picture.

**The free strip at a busy stop is 1.25 m wide, as today** (the owner, 2026-12-29). The guidance first asked for 3 m, but the whole pavement is 3 m wide, with the people who wait and the shelter on it. Wider pavements would change the streets and all buildings beside them, so they are not part of this phase.

Changes to these points, to §3 or to the limits of §7 go back to the owner.

## 11. The steps

**The order is 1, 2, 3.** Step 2 needs only step 1. Step 3 needs step 1 for the click on the flat map, and the sign of step 2 for the click in 3D. It also holds the report, so it comes last. Each step is a pull request of its own, with its own tests, and leaves a city that works, so work could stop after any of them. They go from this plan straight to code.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 Buses stand in the right place** | §5.2, the list `busStops`, the two distances and the new version of the pack, the stairs that use the list, the flat map, new hashes | Criteria 1 to 4, 9 and 11 |
| **2 Stops in 3D** | §5.3: `bus-stop.ts`, the clear surroundings, the lamps that move, the rows beside the bench | Criteria 5 to 7 and 13 |
| **3 Information and report** | §5.4, the measurements, the report of the phase | Criteria 8, 10, 12 and 13, and all others once more. One run in Safari and the look, both by the owner. **Then work stops for ChatGPT's audit and the owner's decision** |

**The size:** step 1 is small, step 2 is medium, step 3 is small. All of it is much less than one half of Phase 7.

## 12. What stays open until Phase 7 is finished

| Was open | Now |
| --- | --- |
| How Phase 7 makes room behind a broken bus | It moves the broken bus on in the picture (§5.5). Rules 2 to 4 of §5.2 fit to it, and no decision of §10 changes |
| The final speed of Phase 7 | In Safari on the M1 Pro, 95% of the pictures come after at most 19 ms in all event scenes, and the page works at most 7 ms ([report](../PHASE_7_REPORT.md), §6). The comparison of §7 measures the finished Phase 7 again in the same run |
| The counts of §1.2 and §5.2 | Taken again in §5.5 |
| The version of the pack, and the decision record | 0.10.0 and ADR-046 |

## 13. How this was measured

- **Code:** `v3-development` at `331645b` (Phase 7, step 4), in a throwaway copy. Nothing from it is kept.
- **Stops:** all bus stops of large cities with seeds 1 to 8 of each character, counted once for each place and direction. In 18 towns of 1,000 people, all 72 stops are behind the crossing, none has a bus on the zebra crossing, and each has room for a shelter.
- **Waiting people:** the first Monday from 05:30 to 22:00, every 20 seconds, with seeds 1 and 2 of each large city.
- **The internal review** repeated the trial with other cities: the stops of seeds 9 to 60, all walks of a Monday in six cities, two buses in the old town with seed 10, and three weeks. No standing bus covered a zebra crossing at any of the 6,686 stops, and at least 5.4 m stay free ahead of the first bus.
- **Two buses:** the first Monday from 16:00 to 19:00, five pictures a second, in the grid city with seeds 1 and 2, the old town with seeds 1 and 5, and for the bends the garden suburb with seeds 10, 20, 26 and 51.
- **The week:** `week.test.ts` with `SEEDS=1,2,3,4,5,6`, once with and once without the change.
- **Shelter:** boxes added to the real 3D view, to see the look and to count triangles and drawing calls.
- **Not measured:** the speed on the M1 Pro, and the moved lamps.
