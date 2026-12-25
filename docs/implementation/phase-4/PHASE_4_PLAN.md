# Phase 4 plan: cars and rush hour

**Status:** draft. It waits for a check against the finished Phase 3, and then for the owner's and ChatGPT's review. No code of Phase 4
starts before the owner has said yes to this plan and has accepted Phase 3.

**Written against** `v3-development` with steps 1 and 2 of Phase 3, and against the plan of Phase 3 for the rest.

**Goal.** Today, everybody walks or takes the one bus, and the streets are empty lines. After Phase 4, people drive cars to work, to school
and home. When many of them leave at the same time, the crossings are too narrow, and there is a traffic jam. Nobody tells the city that 08:00
is rush hour: it happens because people start work then.

**How sure is this?** I built a throwaway version of the whole phase before writing, on my throwaway version of Phase 3. In it, 10,000 people lived for
a week in each of the three cities. Numbers marked *trial* come from there, measured in the cloud container. None of that code is used.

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
| 1 Streets for cars | Nothing new on the map. The city knows which streets there are, and how long a drive takes on empty streets |
| 2 Traffic | Nothing new on the map. In tests, cars drive, wait at crossings and form jams |
| 3 People drive | **Cars on the map**, and red ones where they wait. A person's page says where their car is. Parents bring their children by car. A garden suburb has more cars than an old town |
| 4 The week | 10,000 people and their cars for a whole week, the checks of the phase, and the report |

*Trial, a week with 10,000 people and seed 1:*

| | `grid-city` | `old-town` | `garden-suburb` |
| --- | --- | --- | --- |
| Cars | 2,039 | 1,590 | 2,744 |
| Drives on an average day | 3,218 | 2,436 | 5,136 |
| Most cars on the road at once, always shortly after 17:00 | 501 | 399 | 731 |
| Average waiting on a drive that starts between 17:00 and 18:00 | 146 s | 57 s | 140 s |
| Longest waiting on one drive | 7 min | 4 min | 9 min |

The jam is on the main street, because the offices are there. At noon, it is empty.

## 2. Architecture

**No new domain and no new package.**

| Part | New job |
| --- | --- |
| `world`, `worldgen` | The streets: which points of the network belong to which street, and which streets are the main street |
| `mobility` | Where every car is, how long a drive takes, and the traffic |
| `citizens` | Who has a car, where drivers work, and when somebody drives instead of walking |
| `sim-host`, `apps/web` | Cars on the map and in the answers about a person |

Rules that stay: one owner for each piece of state (ADR-014: everything that moves belongs to `mobility`), requests through ports, one pending
event for each person, and the same result for the same choice, everywhere.

### 2.1 Simpler than the documents say

The documents describe traffic for a camera that stands at a crossing. Phase 4 has only the map, so most of that shows nothing yet. All seven
points change something that is written down, so the owner decides on them (§10).

| # | The documents say | This plan | Why it is enough |
| --- | --- | --- | --- |
| S1 | Near the camera, every car and every pedestrian moves in steps of 100 ms, keeps its distance, changes lanes and obeys traffic lights. Elsewhere, traffic is calculated by events (ADR-006, 013, 016) | **Only by events, everywhere.** The close-up model comes in Phase 6, with the 3D view that shows it. With it come lanes, traffic lights and the shapes of crossings | On a map of the whole city, a car is a dot. Two models that must agree are the largest risk of the roadmap's Phase 4 |
| S2 | Each lane has a length, a flow and a queue. A full street also blocks the crossing behind it (ADR-016) | **Each crossing lets one car through every two seconds**, in the order of arrival. A jam can get longer than its street without blocking the next crossing | One number for each crossing. Nothing can block itself forever, which is the usual problem of the full model. *Trial: jams appear, move and dissolve* |
| S3 | Phase 4 gives people pavements on both sides and crossings to walk over (ADR-038, `PHASE_2_PLAN.md` §2.1) | **People keep walking along the middle of the street**, as now. Cars and people do not wait for each other. Pavements come with the 3D view | On the map, a pavement would be two or three pixels away. It means more points in the network, and so more memory and slower walks |
| S4 | The bus stands in the same traffic and is late | **The bus has its own lane** and keeps its timetable, until Phase 5 rebuilds public transport | Phase 5 has several bus routes, and needs late buses anyway. Built now, it would be built twice |
| S5 | Car parks can be full, and drivers look for another one. There are taxis | **There is room for every car at every building.** Taxis come in Phase 5, with the other public transport | *Trial: at most 37 cars at one office and 30 at one school* |
| S6 | Households own cars by income, share them, and pay for fuel | **A household has one car or none, and always the same driver.** Others of the family can ride along. Driving costs nothing. Money for cars comes with Phase 8 | Nobody has to plan who gets the car. Nobody is left without a way home |
| S7 | Drivers know how long each street takes now, and avoid jams | **They take the fastest way for empty streets**, and do not know about jams | A jam then has a clear cause. *Trial: hardly anybody is late because of it (§9)* |

What S1 to S7 leave out is not lost: each point says where it comes. The roadmap gets these lines in step 1, together with the criteria that
move (§9).

## 3. Scope

**In:** cars that households own, driving to every kind of building and back, riding along, waiting at crossings, jobs in the whole city for drivers,
and cars on the map.

**Where:** in generated cities. The district of Phase 1 has no streets for cars, and stays without them.

**Not in Phase 4:**

| | Where |
| --- | --- |
| The close-up model, lanes, traffic lights, shapes of crossings, pavements, pedestrian crossings, the camera's region and runs that are the same for every camera position | Phase 6 |
| Late buses, several routes, trains, taxis, park and ride | Phase 5 |
| Closed streets, broken cars, detours | Phase 7. **Nobody is ever hurt in traffic**, in this phase and later (safe for a child of 8) |
| Lorries and deliveries; money for cars and fuel | Phase 8 |
| Full car parks, bicycles, motorways, car pools with colleagues | No phase needs them yet |

## 4. Data and interfaces

### 4.1 The world

```ts
/** The streets that cars use, from crossing to crossing. A world without streets has no cars. */
readonly streets?: readonly {
  /** Points of the network, in order. The first and the last one are crossings, the others are not. */
  readonly nodes: readonly number[];
  readonly main: boolean;
}[];
```

- The generator knows its streets already, and writes them down. Every street goes both ways.
- A *crossing* is a point where streets end. This includes the four corners of the city. Every entrance lies on a street, never on a crossing (this is so today).
- `createWorld` refuses streets that use an edge twice, leave one out, or do not start and end at crossings.
- The generator version goes up by one. A list that a world does not have stays out of its hash, so the district keeps `59587ac4`.
- When pavements come, streets get their own points. That changes the generator version again, and no domain: they only ask how long a way takes and where
  somebody is.

### 4.2 Data packs

| Section | Change |
| --- | --- |
| `traffic` (new, in `packs/core`, beside `bus`) | Speed on the main street and on others (50 and 30 km/h), seconds between two cars at a crossing (2), minutes for getting in and for parking (1 each), and how many minutes a drive must save (5) |
| `characters` in `packs/cities` | `cars`: of 100 households, how many have one. 50 in a `grid-city`, 40 in an `old-town`, 70 in a `garden-suburb` |

`loadCity` writes `cars` into the settings of `citizens`, as it does with `householdLists`. Without the setting, nobody has a car.

### 4.3 Saved tables

| Table | New |
| --- | --- |
| `car` (new, `mobility`) | One row for each person: the building where their car stands, or that they have none, or that it is on the road |
| `crossing` (new, `mobility`) | One number for each crossing: from when on the next car can pass |
| `journey` | Walking to the car, and driving: the last crossing, the next one, the time the car leaves the first and reaches the second |

The time from each crossing to every other one is calculated when first needed and never saved, like the walking distances. The largest city has about 700
crossings, so this takes 4 MB at most.

### 4.4 Ports

| Domain | Change |
| --- | --- |
| `mobility`, questions | `options` also gives `drive`: the walk to the car, getting in, the drive on empty streets, and parking. It is missing for somebody without a car, and if the car is there already. `driveTime(from, to)` for plans. `carOf(traveller)`. `cars()`: every car on the road, where it is, whether it waits, and who is in it |
| `mobility`, requests | `start(…, 'drive', companions)`, and `giveCar(traveller, facility)` when the city is created |
| `city.now`, `city.citizen`, `city.map` | The cars on the road. Where somebody's car is, and that they drive. The map stays as it is |

`journeyArrived` does not change. So `citizens` does not notice how somebody came, and `facilities` and `economy` do not change at all.

### 4.5 Old saves end here

`packs/core`, the generator version and three tables change. So **saves from Phase 3 no longer load**, and the message says why. State hashes
change in steps 2 and 3, world hashes of generated cities in step 1. Each step writes the new ones down once.

## 5. The rules

### 5.1 Driving

1. The driver walks to the building where their car stands, if they are not there. Getting in takes a minute.
2. The car drives along its street to one of the two crossings at its ends, and from crossing to crossing on the fastest way. If two ways are equally fast, the
   crossing with the lower number is next. The way is not stored: each crossing gives the next one.
3. **At a crossing** at the time `t`, the car passes at `p`, the later one of `t` and the time from which the crossing is free. The crossing is
   then free again at `p` + 2 s. The car reaches the next crossing at `p` + the time for that street. So a drive has one event for each crossing.
4. From the last crossing, it drives to the building, and parking takes a minute. Then everybody in the car has arrived.

All times are whole milliseconds, with the time for a street rounded up once. So the fastest way and its length are exact everywhere. The order of cars that come
to a crossing in the same millisecond is the order of their events, as everywhere in the simulation.

**On the map**, a car moves evenly between crossings. Waiting cars stand one behind the other, 7.5 m apart, back from the crossing, at most to the start of the
street. This is only a picture, and changes nothing in the simulation.

### 5.2 Who has a car

- When the city is created, chance decides for each household, with the share of the character. The driver is the first grown-up in the household. Retired people drive too.
- The car stands at home, and **a driver looks for a job in the whole city** instead of near home: the jobs come in a random order. The rules of
  Phase 3 stay before it: first one person for each shift, and the shifts for parents. *Trial: without this rule, half of the workers walk about 4 minutes
  to work or less. With the same number of cars, a grid city then has at most 197 on the road at once instead of 593, and hardly a jam.*

### 5.3 When somebody drives

- **If it saves at least five minutes** compared with walking and the bus. The walk to the car, getting in and parking count.
- **On the way home, always, if their car is not at home.** So the car comes back, also if they walked from work to a café in between.
- Companions of Phase 3 ride along: the children on the way to school, and the family on an outing. A family has at most four people, so there is always a seat.
- **Plans at 03:00** use the time by car if somebody will drive. This holds for work, the way to school, and outings. The time is that for empty streets, so a
  jam can make people late.
- Choosing a café or a shop does not change: people look at the 12 nearest ones on foot.

## 6. Dependencies

**Needs from Phase 3:** journeys with companions (step 4), the rules for parents (steps 1 and 4), outings with a planned way (steps 2 and 5), and the test of the
week (step 6). **When Phase 3 is finished, this plan is checked against it**, above all §4.4, §5.3 and the numbers of §7.

**For later phases:**

| Phase | What this phase leaves for it |
| --- | --- |
| 5 Public transport | Streets, crossings and drive times. A bus can become one more vehicle in this traffic |
| 6 3D view | Which car is where, who sits in it, and when it passes each crossing. The close-up model must bring a car to the next crossing at the time that the events give, within the limits of MO-4 |
| 7 City events | A closed street means: calculate the remembered times again |

Nothing is built in advance for these phases.

## 7. Limits

All on the owner's M1 Pro, in a fresh process for each city, for all three characters with seed 1, as in Phase 3. **None gets weaker.** The roadmap allows 25 s for a day
in Phase 4; the 10 s of Phase 3 stay.

| 10,000 people with cars | Limit | *Trial, container* |
| --- | --- | --- |
| Creating the run | 10 s | 0.7 to 0.8 s |
| One day, on average over the week | 10 s | 3.2 to 3.4 s, with the checks of the trial. A grid city took 3.02 s with cars and 2.97 s without |
| Saving / loading | 1 s / 2 s | not tried |
| Memory after a week | 250 MB | not measured. New: 4 MB at most for drive times |
| One wake-up of a person with its decision, 95% of all | 0.04 ms | 0.060 to 0.061 ms. Without cars: the same within the noise. The final number of Phase 3 on the M1 Pro is still missing |
| Safari at 600× | at least 570× | not tried. The busiest hour is still the one after 07:00, and took 0.48 s with and without cars. The one after 17:00 grew from 0.07 s to 0.09 s |
| **New (MO-7):** asking for a drive, 95% of all | 2 ms | not measured alone |

Traffic is 40,000 to 70,000 events a day. Drawing up to about 750 more dots is the only new work for the page.

**Gate G3** (`PERFORMANCE_STRATEGY.md` §12) measures the close-up model. That part moves with S1 to Phase 6. Its other two parts, MO-7 and the length of a day, stay here.

**Rules for all phases:** works offline, with no new dependency; runs in Safari on an M1 Pro with 16 GB; safe for a child of 8; nothing that nobody uses.

## 8. Risks

| Risk | Answer |
| --- | --- |
| Phase 3 ends differently from its plan | The check of §6 before the owner's review. The rules of §5 use only what its plan promises |
| The close-up model of Phase 6 does not fit to these events | It gets the time at the next crossing from here, and only fills in the movement in between. This is the same order as in ADR-016, where events are the base |
| Jams grow until nobody comes to work | *Trial: with a car in every household of the grid city, the average waiting between 08:00 and 09:00 grows from 8 s to 276 s, and at most 0.3% of the drivers come more than 15 minutes late.* The share is a number in the data pack |
| Everybody leaves the office in the same second, so the evening jam is sharp and short | Accepted: it looks like the end of work. If the owner wants a longer one, people can leave a few minutes apart. This is a small change of `citizens` |
| Towns with 1,000 people show little traffic | True, and right for a town of 700 m: *trial, 7 to 23 cars at once.* The city is the place to look at rush hour |
| A child waits longer at school, because the parent stands in a jam | School staff is there until 15:45. *Trial: half of the children are fetched on time, 95% within 4 minutes, the last one after 15* |
| Golden hashes change, and hide a mistake | As in Phase 3: the checks of §9 look at what people and cars do, and all checks of Phase 3 keep running |

## 9. Acceptance

"The week" is the one of Phase 3: seven days from Monday, with the holiday on Thursday, 10,000 people and seed 1, in each of the three cities.

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | The week runs without a broken invariant, and all criteria of Phase 3 still hold | A4-1 |
| 2 | Every car is always in exactly one place: at a building, or on the road with its driver in it. Every drive ends where it should. At 03:00, every car is at home | A4-1 (MO-1, MO-3) |
| 3 | At a crossing, there are always at least two seconds between two cars, and nobody is overtaken by somebody who came later | |
| 4 | **Rush hour comes by itself.** On Tuesday, at least 2.5 times as many cars leave between 08:00 and 09:00 as between 12:00 and 13:00, and as between 03:00 and 04:00. Nothing in `mobility` depends on the time of day, except the bus. *Trial: at least 27 times as many as at noon, and none between 03:00 and 04:00* | A4-3 |
| 5 | **Jams are real.** In the grid city with a car in every household instead of every second one, a car that leaves between 17:00 and 18:00 waits more than twice as long on average. *Trial, Monday and Tuesday: 391 s instead of 153 s* | |
| 6 | At least 97% of all workers come to work at most 15 minutes after their shift starts. *Trial: 99.6%, and as many of the drivers alone, within 0.2 points* | A4-2 (CS-1) |
| 7 | The three characters differ: the garden suburb has the most cars on the road at once, and the old town the fewest | |
| 8 | The limits of §7 | A4-4, MO-7 |
| 9 | The same choice gives the same state in Node and Chromium, and after saving and loading in the middle of a jam and of a walk to the car | |
| 10 | The district has no cars. People and the bus there do the same as at the end of Phase 3 | |

**What moves with S1 to Phase 6:** the part of MO-3 about the border between the two models, MO-4 (both models agree), and A4-5 (the shapes of crossings, WG-6).

## 10. What the owner decides

1. **Traffic by events only** (S1). The close-up model, lanes and traffic lights come with the 3D view in Phase 6. It moves part of the roadmap's Phase 4 there, and
   changes ADR-006, 013 and 016 for this phase.
   *Alternative:* build both models now. It is several times the work, and the map does not show the difference.
2. **Simple crossings and drivers who do not know about jams** (S2, S7).
   *Alternative:* streets that fill up and block each other, and drivers who avoid them. More real, but a city can then block itself completely, and that needs further rules.
3. **People still walk along the middle of the street** (S3). It changes ADR-038, which promised pavements for this phase.
4. **The bus has its own lane, car parks are never full, and taxis come later** (S4, S5).
5. **One car, one driver, no costs, and drivers work anywhere in the city** (S6, §5.2).
6. **Saves from Phase 3 end** (§4.5).

These points become ADR-040. Changes to them, to §3, or to the limits of §7 come back to the owner.

**Two things must both be there before step 1 starts:** the owner's yes to this plan, and the owner's acceptance of Phase 3.

## 11. The steps

Each step is one pull request. All of them go from this plan straight to code. If a step turns out to be unclear, it gets a short plan of its own.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 Streets for cars** | §4.1. The remembered drive times in `mobility`, as a module of their own beside `route.ts`. ADR-040, the roadmap (§3 and §9), and a note in `MOBILITY_SYSTEM.md` §6 and `WORLD_GENERATION.md` | Streets are right for 100 seeds of each character, and each refusal of §4.1 has a broken example. Drive times equal those of a plain search, on random networks and with equally fast ways. New golden world hashes, equal in Node and Chromium |
| **2 Traffic** | §5.1, `traffic` in the pack, the tables and ports of `mobility`. Nobody has a car yet, so life in the city does not change | Tests with a few cars: alone, two at one crossing, 100 at one crossing, with companions, a car that stands somewhere else. Criteria 2 and 3 on random drives. Saving and loading in a jam |
| **3 People drive** | §5.2 and §5.3, `cars` in the characters, cars on the map and on a person's page | Criteria 2, 4, 6 and 10 for a weekday in a city of each character, and all criteria of Phase 3 in towns with several seeds. A driver who walks to lunch and comes home with the car. A look at the page at 08:15 and 17:05 |
| **4 The week** | The test of the week with cars, the benches for §7, and the report of the phase with everything that the owner's rules ask for | All of §9, with the run on the M1 Pro. Then work stops for the owner's and ChatGPT's review |

**Could a second builder help?** No. Each step needs the one before.
