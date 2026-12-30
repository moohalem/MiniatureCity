# Phase 7 plan: order in the streets, and city events

**State:** finished. The owner accepted Phase 7 on 2026-12-30 ([report](../PHASE_7_REPORT.md)). Step 9, the car bump, was left out. The owner accepted the first half on 2026-12-29 ([report](../PHASE_7_FIRST_HALF_REPORT.md)). Approved by the owner on 2026-12-27, with the seven points of §10 and the conditions of the review on #98, which are in this text. The owner accepted Phase 6 on the same day. The owner gave the signal to begin on 2026-12-28. The scope was decided on 2026-12-26 (ADR-043, and Phase 7 in
[DEVELOPMENT_ROADMAP.md](../../architecture/DEVELOPMENT_ROADMAP.md)). This plan says how, in which order, and how we know that it works. **§10 lists what the owner decided.**

**In short**

- **First half: the city behaves properly.** At 1× and 5×, people and vehicles make room for each other, and contacts become rare. From 30× on, they still go through each other. Cars use real car parks, and each city gets its own stations. Then work stops,
  and the owner looks at it.
- **Second half: the city surprises.** A bus breaks down, an office has a fire alarm, a park has a concert. The small car bump comes last and can be left out.
- **The simulation stays the simulation.** It decides who goes where and when. The picture decides where exactly they stand and walk, so that nobody is inside somebody else.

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
| 1 Keeping apart | People walk on the right and make room for each other. At a zebra crossing, they stand and walk side by side. A car waits until the pavement in front of it is free |
| 2 Car parks in the simulation | On the flat map: car parks with their free spaces, and people who park, walk to their goal and come back. People who wait for a train have climbed the stairs |
| 3 Car parks in the 3D city | Every car park is open to the street. Cars drive in, stand in the painted spaces and drive out. No car stands on grass while a space is free nearby |
| 4 The stations | Glass and steel, brick and iron, or wood and a garden roof. Stairs from the pavement to both platforms, and people on the platforms |
| 5 **You look at the first half** | A short report with the numbers. **Work stops until you say go** |
| 6 Events, and the bus that breaks down | A list of today's events. All get off a bus and find another way |
| 7 The fire alarm | Smoke, people in front of the building, and a fire engine that drives past the waiting cars |
| 8 The concert | A stage in a park in the evening, people who come with family and friends, and the way home |
| 9 The car bump (may be left out) | Two cars stop, the traffic is slower, and a police car comes |
| 10 The whole | A month with events in each city, and the report of the phase |

## 2. Architecture

No new engine and no new dependency. One new package, `cityevents`, which ADR-043 already decided.

| Component | What is new |
| --- | --- |
| `presentation`: `apart` (new file, pure) | Takes the places that `motion` has found, and moves people a little so that nobody is inside another person, a vehicle or a flight of stairs (§5.1) |
| `presentation`: `motion` | Cars and buses wait for people in front of them. Cars drive into and out of car parks. Cars make room for the fire engine |
| `presentation`: `track`, `decoration` | The three stations. Car parks come from the map, and no longer from the dice of the picture |
| `worldgen` | Chooses the lots for car parks, and one station for the fire engine and the police car in each city |
| `mobility` | Which space a car has, the walk from the car to the goal, the time for the stairs, and later the service vehicle, the bus out of service and the slower street |
| `cityevents` (new) | One table of events, a list of types as data, and a read port that says which effects are active (`EVENT_SYSTEM.md` §2 to §4) |
| `facilities`, `citizens` | Read these effects: a closed building, and an invitation to a concert |

### 2.1 Who decides what: the first question of the roadmap

**The picture alone keeps people and vehicles apart, and the simulation does not change for it.** Two reasons:

- **It is enough.** In a small trial, a rule of about 30 lines after `motion` did this, in five minutes from 17:00 with 1,100 to 1,300 people outside:

  | Large city, seed 1 | Pairs of people inside each other at one moment: today | With the rule | Time for each picture, in the container |
  | --- | --- | --- | --- |
  | Grid city | 872 | 2.2 | 1.9 ms |
  | Old town | 754 | 0.4 | 1.9 ms |
  | Garden suburb | 415 | 0.4 | 1.6 ms |

  "Inside each other" means that their middles are less than 0.4 m apart. With it, people were up to 1.3 m from their place in the simulation. It did not look at houses, vehicles and stairs yet.
- **The other way costs much more.** A walk is one event with all times known when somebody leaves. If people really waited for each other, each meeting would be an event, all times would change,
  and a wake-up is already at 0.026 to 0.030 ms (limit 0.04 ms).

What the owner asked for stays true: the simulation gives the same result in every run, whether somebody watches or not.

## 3. Scope

**In:** the ten steps of §1.

**Out,** as decided in ADR-043 and ADR-044, or because it is not needed:

- a physics engine, and people or cars that push each other;
- real lanes in the simulation (§10, point 2);
- parking fees, fines, a search for a space while driving, parking along the street, and garages with several floors;
- injuries, deaths, medical emergencies, burglaries, fire that spreads, closed streets and stops, detours, extra buses, taxis;
- hospitals and arenas, which are possible after 3.0 without preparation (`EVENT_SYSTEM.md` §8).

## 4. Data and interfaces

| What | Change | Step |
| --- | --- | --- |
| World | A car park is a facility with a number of **spaces**, an entrance on the street like every building, and no room for people. Today, a facility must have room for at least one person, so this rule gets an exception. The station is a normal type | 2 |
| `packs/cities` | For each character, the share of the empty lots that become car parks. One station for the fire engine and the police car for each city. The time for the stairs of a station | 2 |
| `mobility`, table `car` | Today it has the building where the car stands. It gets the car park and the number of the space. **`carOf` keeps its meaning:** the building for which the car is parked. So the rules in `citizens` that ask "is the car at work?" stay right, and nobody mistakes a drive for a walk | 2 |
| `mobility`, `options` and `driveTime` | The time of a drive counts the walks at both ends. When people plan their day, they do not know their space yet. So the plan counts **a fixed walk for each building,** the one to its nearest car park, and none at a family house. When somebody really leaves, the real space counts, also for a car that is parked for the building they are in | 2 |
| `city.map`, `city.now` | Car parks, with the owner of the car in each space. So everybody finds the same car, in the same colour, where it was left | 2, 3 |
| Configuration of a run | Are there random events? (`EVENT_SYSTEM.md` §2) | 6 |
| `city.now`, `city.moves` | The events of today and their effects. The service vehicle is one more `kind` | 6, 7 |

**Saves:** those from before step 2 no longer load, because the cities change, and again with step 6. The program refuses them with a message, as in Phase 6. The page still has no button for saving, so no city of yours gets lost.

## 5. The rules

### 5.1 Keeping apart (picture, step 1)

**All rules count at 1× and 5×.** From 30× on, things jump from picture to picture, so only rules 1 and 3 count there, and nobody promises that contacts stay away.

1. **People keep to the right** of their line, by about half a metre. So two who meet have room.
2. **Whoever comes too close to another person** (less than 0.6 m) steps aside, both of them half of the way, at most 1 m a second, and **to the side** at most 1.5 m from their place in the simulation, which is half of the pavement. Then they go back. Families stay together. Whoever goes under a roof in the rain is faster and goes further, as today.
3. **At a zebra crossing, people wait side by side** in rows, as at a stop, and cross on its whole width.
4. **Nobody steps into a house, a stairway or a vehicle,** and nobody steps from the pavement onto the road.
5. **A vehicle stops for people in front of it:** before the pavement at a building or a car park, and at a zebra crossing. If a car is still on the crossing when people get green, they wait for it. In the rows at a zebra crossing and while they let a car pass, and only then, they can be **up to 3 m behind** their place in the simulation. They catch up by walking a little faster, at most half as fast again, without a jump.
   Today, 290 to 420 different pairs of a vehicle and a person meet inside each other in five minutes after 17:00. In the trial, a car at a door would wait 1 to 2 seconds on average, and up to 10 in 95% of
   all cases.
6. **Nobody waits forever, and nobody falls far behind.** A vehicle that waits for people falls behind its place in the simulation. After some time, or as soon as it is 120 m behind, it goes slowly, and people make room. *Step 1 has these times, because longer ones blocked whole streets: 20 seconds at a building, 5 on a street, 2 where it stands on a pavement or a crossing, and up to 45 before a crossing, while people have green.* If it is still 120 m behind when the simulation has sent it on to the next street, it leaves the picture and comes back at its place. In the trial, a single door was busy for 4 minutes.
   Afterwards it catches up as cars do today, a little faster than the others and never through them. Today, cars that wait for a gap are up to 115 m behind, so 120 m is nearly what exists. The train never waits.
7. **Only neighbours count.** Everybody is sorted into squares of 1 m, as in the trial, and only people near enough to be seen as people are moved.

What stays: the picture never tells the simulation about it. Whoever is held up catches up on the way.

### 5.2 Car parks (simulation, step 2)

1. **Which lots:** about one in five empty lots becomes a car park, near offices, schools and apartments first. **All three cities get them.** In a count on the finished Phase 6, with lots chosen at random and at most 200 m in a straight line:

   | Share of the empty lots | Grid city | Old town | Garden suburb |
   | --- | --- | --- | --- |
   | 12% | 96% of the cars find a space at 11:00 | 99% | 82% |
   | 16% | 99.9% | 99.8% | 91% |
   | 22% | 100% | 100% | 96% |
   | Average walk with 22% | 93 m | 74 m | 130 m |

   At night and in the evening, at least 99.9% find one with 22%. Step 2 takes the smallest share that keeps criterion 5. The garden suburb needs the most, perhaps a little over 22%.
2. **Family houses keep their cars** on their own drive beside the house. The picture paves it, so these cars stand on no grass either. Everybody else parks in a car park, **also at home in apartments.**
3. **The nearest free space within about 250 m on foot, chosen when the driver leaves.** The space is theirs from then on, and the one they leave is free as soon as they drive off. So no car park is ever too full, and nobody has to search.
4. **Without a free space, everything is as today:** the car stands at the building.
5. **The way:** walk to the car, get in, drive, park, walk to the goal. The first half exists already. The list of the nearest car parks of each building is made once, when the city is created.

**Built in step 2 (2026-12-28).** Seeds 1 to 6 of each large city:

| | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Share of the empty lots that are car parks | 18% | 12% | 26% |
| Households with a car, of 100 (before) | 65 (50) | 40 (40) | 80 (70) |
| Cars with a space, at the worst full hour of a week | at least 95% | at least 95% | at least 95% |
| Buses more than 3 minutes late, Tuesday 17:00 to 18:00, mean of the six (Phase 6) | 6.2% (7.7%) | not asked | 6.3% (11.4%) |

- **More households have a car.** With real car parks, some people leave the car at home, because the walk makes a drive longer. With 50 and 70 of 100 households, only 2.2% and 2.6% of the buses were late, and at least 5% are asked. The owner decided on 2026-12-28 to raise
  the number of cars and to keep the limit. At 17:00, about as many cars are on the road as in Phase 6.
- **One accepted exception:** in the garden suburb with seed 5, only 0.6% of the buses are late at 17:00. Phase 6 (§9) asks for at least 1% in every single city. The owner accepted this one city on 2026-12-28. The limit stays for all others.
  With 84 of 100 households it would be 1.3%, but then only 95.3% of the cars have a space at the worst hour, with 95% as the limit.
- **The spaces keep clear of the street.** A lot reaches to the middle of the street, so the first count of spaces was too high. Two rows with a lane between them need 15.6 m.
- **A car that finds no space stays at its building** until its next drive, also when a space becomes free later, because the space is chosen when the driver leaves (point 3). At the worst full hour, that is 66 of 71 such cars (garden suburb, seed 5).
- **The number of homes is the same as before:** 14,000 beds in each large city. Apartments beside a platform changed places with a few family houses.
- **Wake-up on the owner's M1 Pro** (95%, limit 0.04 ms, `bench-results/reference-m1pro/2026-12-28-14fea5b.json`): 0.026 ms in the grid city, 0.030 in the old town, 0.027 in the garden suburb, as in Phase 6. All 42 limits of the run hold. A day with 50,000 people, which has no limit yet, took 626 s instead of 543 s.
- **In the picture of step 2,** a car park is a paved lot with its lines and its cars. The ways in and out and the right car in each space are step 3.

**Built in step 3 (2026-12-28).**

- **The way in** is asphalt across the pavement, and lamps, hedges and pillars of the track keep clear of it. Cars drive forwards into their space, and leave it backwards. The two rows moved closer to the street, so that the last cars have room to turn.
- **The same car, in the same colour,** stands where its owner left it. `city.now` also lists the cars that are on their way to a space (`comes`).
- **Family houses** have a paved drive from the street to the first three places. Where the only room is behind the house, just the places are paved.
- **Hedges** of lots without a house were on the street side, and now they are on the other sides.
- **Contacts, measured again** in the six windows of step 1 (ten minutes each): with seed 1, 171 pairs of people and vehicles, instead of 2,379 before this phase (step 1: 177, step 2: 112). With seed 2, 224 instead of 3,169 (step 2: 155), and 73 of them are at the entrances of car parks. There are more than in step 2, because cars now cross the pavement where they could not be seen before.
- **Jumps:** in the same windows with seed 2, 121 cars and buses jump by more than 4.5 m, after 64 in step 2. Most of these cars waited at the exit for people or other cars, and came to the street too late to catch up. About one in seven cars that leave at 17:00 vanishes from its space, because the lane was not free in time.
- **Speed:** the cars of streets far from the camera are placed in every second picture. On the quiet street of the garden suburb, moving everybody then takes as long as in Phase 6 (3.1 and 3.2 ms in the container). The first run on the M1 Pro, before that, had 21 ms there by day, with 20 as the limit. With it, the second run kept 20 ms there, but had 22 ms in the middle of the city on a rainy night (Phase 6 in the same run: 20, the limit). So people who walk alone far from the camera are now placed in every second picture, too, and "far" begins at 150 m instead of 200, where somebody is about four pixels wide. Moving everybody in the middle of the city takes 3.6 ms in the container, after 4.0 (Phase 6: 3.1). The third run (69129f7) was no slower than Phase 6 at 95% in any scene, but both were late on a rainy night: 21 ms in the middle of the city (limit 20), and 26 ms on the quiet street (limit 25; Phase 6: 27). The owner chose to make rainy nights faster before the merge, without a loss of quality and without a new exception. So the clouds now hide the moon: its faint shadows, a quarter as strong as in a dry night, are no longer drawn, and its light comes from everywhere instead. The mean brightness of the pictures before and after differs by less than 1 of 255. The owner saw both and accepted the look on 2026-12-29.
- **Safari on the M1 Pro, 7fa9cf3 (2026-12-29 05:31Z), all nine scenes keep their limits.** These are numbers of the comparison page, which draws the garden suburb with Phase 6 and step 3 in turns, not of the page of the city. 95% of the pictures, step 3 (Phase 6): by day, quiet street 20 ms (20), and middle, whole city, 1,000 people and 600× 19 each (19 each). On a rainy night, quiet street 19 (25), middle of the city 18 (20), whole city 19 (19), 1,000 people 20 (19). The page itself takes 5 to 7 ms at 95%.
- **People do not walk through the car park.** They get in and out at its entrance on the pavement, where the simulation has them.

### 5.3 Stations (steps 2 and 4)

- **The look:** the three designs that the owner chose, after the pictures of 2026-12-26.
- **The stairs** begin on a pavement and never cut into a building. The check counts walls, roofs with their eaves, awnings and doorsteps, and also the bridges, pillars and roofs of the station. In nine cities, 52 of 54 platforms
  had a place for stairs. **The other two get a bridge over the track** from the platform with stairs.
- **People walk past the stairs:** 1.3 m of the pavement stay free, and `apart` leads them there.
- **People wait on the platform.** In the simulation, climbing or going down takes about one minute (a number in the data pack, long enough for the longest way at walking speed). In this minute, the picture leads them over the stairs. Without this, nobody would ever use the new stairs (§10, point 4).
  This distance from their place in the simulation counts **only from the foot of the stairs to the platform and back.** Then they walk on from their place in the simulation as everybody else, without a jump. Who gets on which train, and when, is decided by the simulation alone.
- **Houses close to a station become lower,** at most two floors, because the platforms are wider: 21 houses at 27 stations. Only these lots change, and there is no general rule for the height of buildings. Step 2 reports how many homes each city has before and after.

**Built in step 4 (2026-12-28).**

- **The three designs** are those of the trial: glass and steel in the grid city, brick and iron in the old town, wood and a garden roof in the garden suburb. The stations of a large city have 36,000, 80,000 and 55,000 triangles.
- **300 large cities** (seeds 1 to 100 of each character) have 1,800 platforms. 97 in 100 have their own stairs, and the others the bridge over the track. All stairs stand on a pavement, and no part of a station touches a building or stands in the way into a car park.
- **People** walk over the pavement and the zebra crossings to the stairs, climb them, wait on the platform, and come back in the same way, without a jump. They do not wait for green on this short way, because the minute of the simulation has no time for it.
- **Everybody uses one of the two platforms,** the one with the shortest way. The simulation has one place below for both directions, and the train has one track. So the other platform stays empty.
- **Beside the stairs,** 1.2 to 1.5 m of the pavement stay free, instead of the 1.3 m of the plan.
- **Known flaw:** where there was no better place, stairs stand in front of the drive of a family house, and its car goes through them. In 25 cities each, these were 6, 15 and 54 of 150 platforms (grid city, old town, garden suburb).
- **Homes:** the simulation has as many as before. In the picture, the apartments that are low because of the track or a station have 0.1% of the beds in the grid city, 0.6% in the old town and 0.2% in the garden suburb, and at most 1% in one city (seeds 1 to 10, limit 2%).
- **Buses:** stairs also stay clear of the places where buses stand at their stops, because a bus reaches 0.85 m over the kerb there. In the 54 cities counted (seeds 2 to 19), no bus stands in any stairs.
- **Known flaw:** in some cities, the corner of a bus that turns goes through the pillar at the top of the stairs, for a second or two (6 stairs in 4 of 24 cities, seeds 12 to 19).
- **Known flaw:** some people who do not take the train cut through the edge of the stairs, mostly in the first and last metres (about 110 seconds in ten minutes at 08:00 in one grid city).
- **Contacts, measured again** in the six windows of step 1: 170 pairs of people and vehicles with seed 1 (step 3: 171; 160 before step 3 was made faster), and 176 with seed 2 (step 3: 224). Vehicles jump 116 times with seed 2 (step 3: 121).

### 5.4 Events (steps 6 to 9)

The framework and the effects are in `EVENT_SYSTEM.md`. This plan adds the numbers and the answers that were left open:

| Event | How often | Details |
| --- | --- | --- |
| Bus breakdown | On 6 of 10 days, 07:00 to 20:00 | At a stop. The bus stands in its bay for 20 minutes and is gone. The next one stops behind it, because the people who got off are waiting there |
| Fire alarm | On 6 of 10 days, while the building is open | In an office, a shop or a café. The fire engine stays 15 minutes. The time limit is one hour |
| Park concert | On 3 of 10 days, 19:00 to 21:00 | One park, with room for 400 instead of 60. Known at 03:00, when people plan their day |
| Car bump | On 4 of 10 days, 07:00 to 20:00 | On a main street, for at most 30 minutes |

Together about two a day.

- **Everybody comes out over a few minutes,** not in one instant: two after an alarm, five after a concert. The rule exists already for the end of work. The larger room of the concert stays until the last one has left.
- **After an alarm, workers wait in front of the building and go back in** (§10, point 6). Visitors go on with their day. Those who come to work before the opening already wait at the door and look again every five minutes. The workers of an alarm do the same.
  A quick trial showed that it needs a small rule of its own: if only the end of the shift is left out, they stay inside the closed building.
- **The service vehicle** (fire engine or police car) has its place at the one station of the city, drives on the streets of the cars, and does not stop at lights and lines. In the picture, cars go to the side, as they do today for a bus in its bay.
- **Built in step 6 (2026-12-29), the bus breakdown:**
  - *Where:* at a stop between the first and the last one of a line, where the street has 60 m or more to the next crossing. In all large cities with seeds 1 and 2, only the old town has shorter ones. So there is always room behind the broken bus.
  - *In the picture,* the broken bus stands 26 m further on than the others at its stop. The next one stops at the stop, behind it, and can drive out past it. One more waits before the crossing. If possible, the broken bus does not stand in front of stairs or of the way into a car park.
  - *Known flaw:* the people who get off a broken bus come out at the stop, as in the simulation, so in the picture they are 20 to 27 m behind the bus, and a third of them come out while it still drives its last metres. To bring them out beside it, they would have to be more than the 10 m from their place that criterion 3a allows.
  - *The rule of Phase 6 for stops right behind a crossing is stricter now:* all of a bus stands behind the zebra crossing.
  - *Contacts on zebra crossings,* counted like in the [report](../PHASE_7_FIRST_HALF_REPORT.md) (§6, B). **The goal is none, and it is not reached.** **The owner accepted the contacts that are left on 2026-12-29, for Phase 7 only.** Seeds 1 and 2 together, two hours of the three large cities, buses and cars apart:

    | | At 1×, before | At 1×, step 6 | At 5×, before | At 5×, step 6 |
    | --- | --- | --- | --- | --- |
    | Buses | 23 | 5 | 31 | 8 |
    | Cars | 28 | 32 | 4 | 7 |

    25 of the 32 cars are one car that is stuck on a crossing in the garden suburb (seed 2, 17:04) while 24 people walk through it. It waits for a car that stands at its line in another street, and that one waits for it. Two repairs were tried. One that keeps cars from driving onto a crossing with a full street behind it brought more contacts. One that frees the stuck car let more cars drive into each other than Phase 6 allows. The others are mostly vehicles that go on slowly after they have waited too long.
  - *A full bus that breaks down* (criterion 12: 51 to 60 people, 17:00 to 17:20, one city of each kind): in the whole picture, at most 0.6% of the people are inside each other at 1× and 5× (limit 1%), and the numbers for vehicles are those of the same time without the event. Around the broken buses alone, it is up to 1.3% in the grid city at 1×.
  - *Without random events,* everybody does exactly the same as before step 6. Compared for two days in three large cities, each hour.
  - *Of EV-3 and EV-6,* step 6 shows two breakdowns at one stop, and a further type as data only. The building that two events close comes with the fire alarm in step 7.
- **Built in step 7 (2026-12-29), the fire alarm:**
  - *The building* is empty within two minutes. Workers wait at the door, look again every five minutes, and go back in. Visitors go on with their day. Two alarms in one building keep it closed until both are over. Then the picture shows only the first of the two fire engines, until it has driven off.
  - *The fire engine* starts at the rescue station and is there after 3 to 5 minutes. It drives between the lanes, cars go 0.6 m to the side, and it does not turn round on a street. At the building it stands beside the kerb, and behind a bus that is in its bay.
  - *In the picture,* smoke rises above the door, and the workers stand in three rows along the wall, so that others can pass. The flat map shows the fire engine as a red square, and the list shows the alarm.
  - *Criterion 10:* 10 runs in large cities (seeds 1 to 3 of each character), each with alarms in 12 buildings at one moment between 09:30 and 14:00, which closed them for 16 to 60 minutes. Of the 200 to 310 workers of a run who still had an hour of work or more, 91% to 100% were back 15 minutes after the end (goal 90%). The others were eating. A check every five minutes found no small child alone.
    **Around lunch time the goal is not reached:** after alarms at 12:30 and 13:00, 53% to 87% were back. The Reviewer found this with further seeds and hours. Nearly all who are missing eat somewhere else or are on the way back, as on any other day.
    A rule that nobody goes to eat while they wait at the door was tried and is not enough (76% to 90%). **The owner accepted this on 2026-12-29:** whoever is at lunch or on the way back from it counts as present.
  - *An office with 76 people that is emptied* (criterion 12, one in each large city, seed 1, from 10:00 until all are back): at 1× and 5×, less than 0.01% of the people are inside each other (limit 1%), nobody stands on the road, and no vehicle touches anybody. At 1×, the moments of going out and of going back in were counted.
  - *The fire engine that passes cars* (criterion 12, four engines in each large city): at 5× in the evening (seed 1, 16:54 to 17:06), together 6 people and 6 cars touched, for at most 2 seconds each, and no bus. The people walk past the engine at the kerb, about 5 cm too close. At 1× in the morning (seed 2, 07:54 to 08:00) nobody on foot, 4 cars for less than half a second, and 2 buses. One of these stood 10 cm too close behind the engine for 11 seconds. No engine jumps. In 1 of 114 buildings, the engine stands 0.75 m inside the stairs of a station. **So contacts are few, but not none.**
  - *Not measured yet:* the speed in Safari. It is measured together with the crowd of step 8.
  - *Without random events,* everybody does exactly the same as in step 6. Compared for one day in two large cities.
- **The audience of a concert is drawn** in front of the stage, as many as are inside. Today, people in a park are not drawn.
- **Built in step 8 (2026-12-29), the concert:**
  - *Who comes:* of 100 people who plan an outing, 12 choose the concert on a working day and 6 on a day off, if it is at most 30 minutes away. With an equal choice among all places, up to 1,370 would have planned
    to come to a park with room for 400. In six runs in large cities (a Tuesday and a Saturday of each character), 278 to 372 people planned to come, and all but one of them came. With further seeds, the Reviewer had 212 to 344, and all came. Nobody had to wait, the park was empty at 21:06, and all
    were at home at 22:30 (criterion 11). A check every five minutes found no small child alone.
  - *A command* is for the next evening that people have not planned yet. After 03:00, that is tomorrow.
  - *In the picture,* the stage stands at the back of the park all day, where no tree grows, and it lights its audience. The audience looks at it, and four people play. In 0 to 8 of the 40 parks of a large city
    there is room in front of the stage for fewer than 400 people, in the smallest for 134. The others are inside the park as before, but are not drawn.
  - *The end of a concert* (criterion 12, 21:00 to 21:10, seed 1 in the grid city and the garden suburb, seed 2 in the grid city): at 1×, 0.57 to 0.73% of the people in the whole picture are inside each other (limit 1%), and at 5× 0.53 to 0.66% in the three cities.
    The first minutes are denser: 1.4% in the grid city from 21:00 to 21:03, also without a concert, because the workers of a shop come out of one door together. Within 60 m of the park it is up to 2.4%.
    At 1×, 9 to 14 people touch a vehicle in these ten minutes, in the whole city. On zebra crossings, two cars do in one of the three runs, for 153 and 17 ms.
  - *The limit for cars and buses of criterion 3a:* at 17:00 and 21:00, with and without events, 1.1 to 4.0% of them are further than one car length from their place (limit 5%), and 0.5 to 1.4% because of people (limit 5%). **A few are further than 120 m,** and three were stuck for minutes. The owner decides about them with the [report of the phase](../PHASE_7_REPORT.md) (§5, A).
    An earlier version of this text said 18 to 21%. That was a mistake of the count, which left out that the simulation itself puts waiting cars behind each other.
  - *The speed in Safari on the M1 Pro* (2026-12-29, 95% of the pictures, limit 20 ms): an emptied office 17 to 19 ms, a concert 18 to 19, a concert in the rain 17 to 19, its end in the rain 18 to 19, a full bus that breaks down 20, 20 and **21 in the garden suburb.**
    So 14 of 15 scenes keep the limits. The late one came in the last city of the run. Measured alone, all five scenes of the garden suburb keep them, and this one is at 20 ms.
  - *The speed of the simulation* does not change: the same day with and without a concert takes the same time.
- **Step 9, the car bump, is left out.** On 2026-12-29 the owner said "Build it if it's easy". A trial of the slower street alone (gaps of cars three times as long for 30 minutes, on one main street from 17:00 on, seed 1) had up to 197 cars waiting
  on that street in the grid city instead of 17, and 75 half an hour after its beginning. One bus was 24 minutes late instead of 7. In the picture, such a line does not fit on the street, so criterion 3a would get worse. The two cars and the police car would also need new
  rules for how others drive past them. A later phase can add it as a further type of event.
- **The page** shows today's events as a list. A click moves the camera there. Sounds are not part of this phase.

## 6. Dependencies

| Phase | What matters |
| --- | --- |
| 6 The city in 3D | Accepted by the owner on 2026-12-27. One of its 27 scenes is late, and the owner accepted this on 2026-12-27 (§7) |
| 4 and 5 Traffic and lines | Their criteria about jams and late buses stay. Car parks and the minute for the stairs can move these numbers (§8) |
| 8 Economy | Concerts and car parks are free. Nothing here has a price |
| 9 Scale | A new event type changes a data pack, and that ends older saves. Phase 9 needs an answer, as ADR-043 says |
| After 3.0 | More events as data, hospitals, arenas |

## 7. Limits

**All limits of Phases 3 to 6 stay.** No number gets weaker. On the owner's M1 Pro:

| | Limit | What is known |
| --- | --- | --- |
| Time from one picture to the next, in Safari, level High | 95% at most 20 ms in 26 of the 27 scenes. **The garden suburb's quiet street on a rainy night: at most 25 ms,** as the owner accepted it for Phase 6. Phase 7 need not repair it, and must not make it worse | 26 scenes keep the 20 ms. The late one had 25 ms in four runs |
| Work of the page for one picture | 95% at most 8 ms | 4 to 7 ms today, so 1 to 4 ms are left. `apart` took 1.6 to 1.9 ms on average in the slower container, with everybody in the city. Only those near the camera need it. **That is no proof for the Mac: step 1 measures it there, in Safari,** also in the late scene |
| Wake-up of a person | 95% at most 0.04 ms | 0.026 to 0.030 ms today. Step 2 measures it first: in the slower container, 2 to 3% more than before it |
| Triangles of the three stations | Reported | 35,000 to 80,000 in a city, of 1.1 to 2.4 million in a picture. Solid shapes are cheap. The glass is measured in Safari |
| Events | At most 0.2 ms for each second in the city, with 20 active events (EV-7) | not known |

**The speed of step 1, accepted by the owner on 2026-12-28.** Step 1 was merged on a comparison with Phase 6. **There is no new exception:** the quiet street on a rainy night keeps its 25 ms, and the 20 ms, the 8 ms and the sharpness of 1.25 stay for everything else in the later steps. Phase 6 stays the baseline with which later steps are compared. This acceptance is for step 1 only.

*The comparison:* a page that shows the garden suburb with the movements of Phase 6 and of step 1 (2fa28aa) in turns, in one run in Safari on the M1 Pro. The time from one picture to the next, 95%, in ms:

| Scene | Day: Phase 6 | Day: step 1 | Rainy night: Phase 6 | Rainy night: step 1 |
| --- | --- | --- | --- | --- |
| Quiet street | 19 | 20 | 26 | 27 |
| Middle of the city | 19 | 19 | 22 | 23 |
| Whole city | 19 | 19 | 19 | 19 |
| 1,000 people | 19 | 19 | 18 | 20 |
| Middle, 600× | 18 | 18 | | |

Step 1 adds 0 to 2 ms, and no scene becomes late because of it. The page's work is at most 7 ms.

*What these numbers are not:* measurements of the real page. The comparison page carries both versions, so it is a little slower, and its numbers only show the difference between the two. On the real page, the middle of the city on a rainy night had 19 ms in Phase 6, and also with step 1 before it was made faster (a71e5e6).
No full run of the 27 scenes counts for 2fa28aa: in the only one, 17 kept the limits, but another window lay over Safari. The last one that counts, on a71e5e6, had 23.

## 8. Risks

| Risk | What we do |
| --- | --- |
| **Little time is left for the picture,** most of all in the garden suburb at night in the rain | Steps 1, 3 and 4 each measure the slowest scenes in Safari on the M1 Pro before they merge, always with the late one of Phase 6. Steps 7 and 8 do it with their crowds. If one is too slow, the step gets cheaper, and the limit stays |
| **Car parks change the traffic.** Drives take a little longer, so fewer people drive, and the lines and late buses of Phases 4 and 5 can change. Buses of the grid city between 17:00 and 18:00, more than 3 minutes late, mean of six seeds: 8.2% today, and **5.5%** when each drive takes one minute longer at both ends (a trial of the Reviewer). At least 5% is asked, so there is little room. In the garden suburb, it stays at 10% | Step 2 first runs a week with six seeds of each character. A criterion that fails goes to the owner, and its number does not change silently. *It failed, and the owner decided (§5.2)* |
| **People tremble** when many push each other | People move at walking speed at most, and slowly back. The test of criterion 2 measures it, and the owner looks at 08:15 and 17:15 |
| A car that waits for people holds up the cars behind it | Only in the picture, and for at most 20 seconds. Criterion 3a limits how many and how far, and criteria 6 and 7 of Phase 6 are measured again |
| 76 people of an office stand in front of one door | The rows in front of a door become longer for them, along the building. Step 7 looks at it |
| At the end of a concert, hundreds of people leave | They leave over five minutes. EV-7 measures it |
| The phase becomes too large | The car bump is left out first (ADR-043) |

## 9. Acceptance and tests

**First half**

| # | Criterion |
| --- | --- |
| 1 | **People and people.** From 17:00 to 17:10 and from 08:00 to 08:10 in each large city, at 1× and 5×: on average, at most 1% of the people outside are inside another person (middles less than 0.4 m apart). *Trial: about 0.4% in the grid city, and less than 0.1% in the others* |
| 2 | **Nobody jumps or trembles.** Nobody moves to the side faster than 1 m a second, except to a roof in the rain, and nobody changes direction more than twice a second |
| 3 | **People and vehicles.** In the same times, at most 1 in 100 of the pairs of today is left. On zebra crossings: none. Nobody steps into a house, a stairway or onto the road. At 1× and 5×. *Not tried yet. If step 1 cannot reach it, the owner gets the number.* **Step 1 reached 7 in 100, and on zebra crossings there are more than before (23 pairs instead of 14 in an hour of three cities). The owner accepted 8 in 100 for step 1 on 2026-12-28.** **After step 2,** 112 pairs are left in the same six windows (seed 1), after 177 in step 1 and 2,379 before Phase 7. The owner decides about the rest in the review after step 5 |
| 3a | **Where they are in the picture,** at 1× and 5×. People: at most 1.5 m to the side, and at most 3 m behind in the rows at a zebra crossing or while they let a car pass, without a jump. Whoever leaves the rows at a stop begins where they stood, up to 10 m from their place, and walks back to it. Cars and buses: the limit of Phase 6 stays for all that did not wait for people (at most 5% are further than one car length from their place). **In addition, at most 5% are further because they wait for people or catch up after it,** and none of these more than 120 m. The test counts the two groups apart. The train is always at its place. *The second 5% is an estimate: in the trial, 2 to 4 cars in a city would wait at a door at one moment. If step 1 cannot keep it, the owner gets the number* |
| 4 | **The simulation does not notice.** Step 1 leaves the state hash of a day unchanged. For all steps, the hash is the same with and without the picture |
| 5 | **Car parks.** Every car park can be reached from the street, by car and on foot, for 100 seeds of each character. Never more cars than spaces, and never two in one space. In each large city, at least 95% of the cars that need a space have one, at every full hour of a week, with six seeds. No car stands on grass if a space within 250 m was free when its driver left |
| 6 | **Everybody finds their car again,** and brings it home. The criteria for late workers and late small children of Phases 3 to 6 hold, with six seeds of each character |
| 7 | **Stations.** Each city has its style. For 100 seeds of each character: all stairs end on a pavement, nothing of a station touches a building, and each platform can be reached. People climb the stairs, wait on the platform, get on, and after the ride they are back at their usual distance from the simulation as soon as they leave the stairs, without a jump. **Homes:** the lower houses take at most 2% of the homes of a city, and the number is reported. *Two or three houses in a city are lower, and the 2% is an estimate. If a city loses more, the owner gets the number* |
| 8 | All criteria and limits of earlier phases hold, with the changes of §10 and no others |
| 9 | The owner likes it |

**Second half:** EV-1 to EV-8 (`EVENT_SYSTEM.md` §7), and:

| # | Criterion |
| --- | --- |
| 10 | After a fire alarm of 15 to 60 minutes in the working day, at least 90% of the workers who still have an hour of work or more are back inside 15 minutes after its end. No small child is alone |
| 11 | On an evening with a concert, people come and all of them get home, in each city. How many come is a result and is reported |
| 11a | **How often.** The 30 days of EV-5 report how many events of each type there were, and how they are spread over the days, before the phase is accepted |
| 12 | **The densest moments.** Criteria 1 to 3a hold, at 1× and 5×, in four scenes: the end of a concert with a full park, an office with 76 people that is emptied, a full bus that breaks down, and the fire engine that passes a line of waiting cars. The limits of §7 hold there too, measured in Safari on the M1 Pro |

**Tests:** `apart` and the rules for spaces are pure functions, with property tests. The situations that the owner named each get a small scene: two people towards each other, a crowd, a door, an occupied zebra crossing, a bus stop, a car park, several cars at one crossing.
The four dense scenes of criterion 12 are built with a command that starts the event, so they are the same in every run, as tests and as scenes of the speed check.
Saving and loading while somebody walks from their car, while a space is reserved, and in the middle of each event.

## 10. What the owner decided

1. **The picture keeps people and vehicles apart, not the simulation** (§2.1). A car that waits for people waits only in the picture, and nobody comes later because of it. Three things change for this:
   - *Criterion 6 of Phase 6, people (b):* who walks is at most 1 m from their place in the simulation today. **New: at most 1.5 m to the side, and up to 3 m behind,** only in the rows at a zebra crossing or while they let a car pass.
   - *Criterion 6 of Phase 6, cars and buses (c):* at most 5% are further than one car length from their place, and this stays. **New: at most 5% more may be further, because they wait for people or catch up after it,** never more than 120 m, and never the train.
   - *"Prevent every contact"* (`EVENT_SYSTEM.md` §5, after your words of 2026-12-26) becomes **"nearly every contact, at 1× and 5×".** What remains: about 1 in 100 people for a moment, 1 in 100 of the contacts of today with vehicles, and none on zebra crossings.
     **From 30× on, people and vehicles still go through each other,** because everything jumps from picture to picture.

   *Alternative:* people and cars that really wait in the simulation. It is several times the work, and all numbers of earlier phases change.
2. **Cars that touch each other stay as rare as you accepted in Phase 6** (at most 0.5%; measured: 0.3%). So this contact remains too. *Alternative:* real lanes in the simulation, which is a phase of its own.
3. **Car parks become real, in all three cities** (§5.2): about one in five empty lots. This changes point 3 of ADR-042, which says that they are only decoration. Family houses keep their own drive. **Old saves no longer load.**
   *Alternative:* only the grid city gets car parks, and in the two others everything stays as today.
4. **People wait for the train on the platform,** and the stairs take about one minute. The train gets a little less attractive. Two parts of a criterion of Phase 6 do not count for them: on the stairs and on the platform, they can be up to about 40 m from their place in the simulation, which stays below at the crossing (today: 1 m for who walks, 10 m for who waits). *Alternative:* they wait below as today, and the stairs stay empty.
5. **Houses beside a station become lower,** at most two floors. *Alternative:* narrower platforms, which are not the designs that you chose.
6. **After a fire alarm, workers go back in on the same day** (§5.4). It is a small new rule. *Alternative:* the office stays empty until the next working day, as today when it closes.
7. **About two events a day** in the whole city (§5.4). These are numbers in a data file, so they are easy to change later.

These points become ADR-045 in step 1. It names each older rule that it changes, and the documents are corrected in the same pull request:

- point 5 of ADR-042, "what is visible close up is exactly what happens": who goes where and when stays exactly that, and only the place in the picture may differ, by the limits of Phase 6 and the distances of points 1 and 4, and by no others;
- point 3 of ADR-042, car parks as decoration;
- criterion 6 of Phase 6, with the new distances;
- "every contact" in `EVENT_SYSTEM.md` §5;
- the saves that no longer load.

Changes to them, to §3 or to the limits of §7 come back to the owner.

## 11. The steps

Each step is one pull request, built by one builder and checked by the Reviewer. They go from this plan straight to code.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 Keeping apart** | `apart`, the vehicles that wait (§5.1), and ADR-045. No change in the simulation | Criteria 1 to 4, and the slowest scenes in Safari on the M1 Pro, with the late one of Phase 6 |
| **2 Car parks in the simulation** | §5.2, the station of the fire engine and the police car as a building, the minute for the stairs, the flat map. All changes to the generated cities of this phase are here, so they change only once | First the time of a wake-up on the M1 Pro. Then criteria 5 and 6, with six seeds |
| **3 Car parks in the 3D city** | Ways in and out, painted spaces with the right cars, drives at family houses. The hedges on the wrong side of the lots | Criteria 3 and 5 in the picture |
| **4 The stations** | §5.3 | Criterion 7, and the slowest scenes on the M1 Pro. The owner compares them with the pictures |
| **5 The first half is checked** | A week in each city, the measuring runs on the M1 Pro, a short report | Criteria 1 to 9. **Then work stops for the owner's review** |
| **6 Events and the bus breakdown** | `cityevents`, the switch, the list on the page, the bus out of service, **and room for the next bus behind the broken one, also at a stop just behind a crossing** (the owner, 2026-12-29: solved within Phase 7). Tests show that the broken bus keeps its place at the stop, the next one stops behind it without touching it, one more waits where it is in nobody's way, and none of them stands on a zebra crossing or in front of stairs. Phase 7.5 uses this rule. **Then the contacts on zebra crossings are counted again,** buses and cars apart, the goal is still none, and a car that is stuck in a full junction is part of it. The count has the seeds, windows and speeds of §6, B of the [report](../PHASE_7_FIRST_HALF_REPORT.md) | Scenario 6, EV-3 to EV-6 and EV-8, criterion 12 for the bus. *Still open:* Safari on the M1 Pro with a broken bus. It is measured together with the crowds of steps 7 and 8 |
| **7 The fire alarm** | The closed building, workers who wait, the service vehicle, smoke | Scenario 5, criteria 10 and 12 for the office and the fire engine |
| **8 The concert** | The invitation, more room, stage and audience | Scenario 3, criteria 11 and 12 for the concert |
| **9 The car bump** | The slower street, the police car. **Only if the owner still wants it after step 8** | Scenario 4 |
| **10 The whole** | 30 days with events, the measuring runs, the report of the phase | All of §9. Then work stops for the review of the phase |

**The order.** Step 1 is what the owner saw first, and it changes no numbers of the city. Step 2 changes the cities, so it comes before the pictures of steps 3 and 4.
In the second half, each event adds one effect to the same framework, from the simplest to the largest.

**The trials for this plan** were small: five minutes at 17:00 for §5.1, and five moments of one day for §5.2, both with seed 1. The steps measure again on the finished code.
