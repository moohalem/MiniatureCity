# Phase 4 plan: cars and rush hour

**Status:** approved by the owner on 2026-12-25 with the six points of §10, after the reviews of ChatGPT and the internal Reviewer. It is checked against the merged Phase 3, which the owner
has accepted. The code starts with step 1.

**Written against** the code of Phase 3 with all six steps, and [its report](../PHASE_3_REPORT.md).

**Goal.** Today, everybody walks or takes the one bus, and the streets are empty lines. After Phase 4, people drive cars to work, to school
and home. When many of them leave at the same time, the crossings are too narrow, and there is a traffic jam. Nobody tells the city when
rush hour is: it comes from the times at which people start and end work.

**How sure is this?** I built a throwaway version of the whole phase, first on my trial of Phase 3 and then again on the real code of Phase 3, step 5. On the real code, 10,000 people lived for
a week in each of the three cities with twelve seeds, that is 36 weeks, and for four weeks in one city of each character. 1,000 people lived for eight weeks in six towns. Numbers marked *trial* come from there, measured in the
cloud container. None of that code is used. On the finished code of step 6, I ran nine of the weeks and the four weeks of each character once more: nothing broke, and the picture is the same.
The tables here and in §7 are from there.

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
| Cars | 1,964 | 1,546 | 2,792 |
| Drives on an average day | 3,291 | 2,468 | 5,324 |
| Most cars on the road at once, always shortly after 17:00 | 691 | 519 | 967 |
| **Morning:** average waiting on a drive that starts between 08:00 and 09:00 | 147 s | 8 s | 157 s |
| **Evening:** the same between 17:00 and 18:00 | 448 s | 172 s | 386 s |
| Longest waiting on one drive | 18 min | 9 min | 20 min |

**What to look for on the map.** In the morning, many cars are on the way. In a grid city and a garden suburb the way to the offices jams, in an old town hardly at all,
because it has fewer cars and more crossings. The big jam is in the evening, on the main street, where the offices are. A drive of four minutes then often takes ten. At noon, that street is empty.

**Why the evening is worse.** In the morning, the jam is on the way to the offices, which all start at 08:30: in the grid city, about 750 drivers want to be there within the same
15 minutes (*trial:* they wait about 190 s, and all other drives hardly at all). But each comes at another time. In the evening, everybody leaves at the end of the shift in the same
second. If they left within ten minutes, half of the evening jam would remain in the grid city and the garden suburb, and almost nothing in the old town (*trial:* 224 s, 193 s and 19 s of waiting on average). This plan keeps the sharp end of work, as it is since Phase 1.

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
| S2 | Each lane has a length, a flow and a queue. A full street also blocks the crossing behind it (ADR-016) | **Each crossing lets one car through every three seconds**, in the order of arrival. A jam can get longer than its street without blocking the next crossing | One number for each crossing. Nothing can block itself forever, which is the usual problem of the full model. About 1,200 cars an hour is what a small crossing without traffic lights can do. *Trial: jams appear, move and dissolve* |
| S3 | Phase 4 gives people pavements on both sides and crossings to walk over (ADR-038, `PHASE_2_PLAN.md` §2.1) | **People keep walking along the middle of the street**, as now. Cars and people do not wait for each other. Pavements come with the 3D view | On the map, a pavement would be two or three pixels away. It means more points in the network, and so more memory and slower walks |
| S4 | The bus stands in the same traffic and is late | **The bus has its own lane** and keeps its timetable, until Phase 5 rebuilds public transport | Phase 5 has several bus routes, and needs late buses anyway. Built now, it would be built twice |
| S5 | Car parks can be full, and drivers look for another one. There are taxis | **There is room for every car at every building.** Taxis come in Phase 5, with the other public transport | *Trial: at most 40 cars at one office and 32 at one school* |
| S6 | Households own cars by income, share them, and pay for fuel | **A household has one car or none, and always the same driver.** Others of the family can ride along. Driving costs nothing. Money for cars comes with Phase 8 | Nobody has to plan who gets the car. Nobody is left without a way home |
| S7 | Drivers know how long each street takes now, and avoid jams. Their routes come from a search with estimates (ADR-015) | **They take the fastest way for empty streets**, and do not know about jams. The times between all crossings are remembered (§4.3) | A jam then has a clear cause. *Trial: hardly anybody is late because of it (§9)* |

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
- `createWorld` refuses streets that use an edge twice, leave one out, do not start and end at crossings, or join the same two crossings as another street.
- The generator version goes up by one. A list that a world does not have stays out of its hash, so the district keeps `59587ac4`.
- When pavements come, streets get their own points. That changes the generator version again, and no domain: they only ask how long a way takes and where
  somebody is.

### 4.2 Data packs

| Section | Change |
| --- | --- |
| `traffic` (new, in `packs/core`, beside `bus`) | Speed on the main street and on others (50 and 30 km/h), seconds between two cars at a crossing (3), minutes for getting in and for parking (1 each), and how many minutes a drive must save (5) |
| `characters` in `packs/cities` | `cars`: of 100 households, how many have one. 50 in a `grid-city`, 40 in an `old-town`, 70 in a `garden-suburb` (since step 2 of Phase 7: 65, 40 and 80) |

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
| `mobility`, questions | `options` also gives `drive`: the walk to the car, getting in, the drive on empty streets, and parking. It is missing for somebody without a car, and if the car already stands at the building they want to go to. A car at the building where they are now is the normal case, and can be used. `driveTime(from, to)` for plans. `carOf(traveller)`. `cars()`: every car on the road, where it is, whether it waits, and who is in it |
| `mobility`, requests | `start(…, 'drive', companions)`, and `giveCar(traveller, facility)` when the city is created |
| `city.now`, `city.citizen`, `city.map` | The cars on the road. Where somebody's car is, and that they drive. The map stays as it is |

`journeyArrived` does not change. So `citizens` does not notice how somebody came, and `facilities` and `economy` do not change at all.

### 4.5 Old saves end here

`packs/core`, the generator version and three tables change. So **saves from Phase 3 no longer load**, and the message says why. State hashes
change in steps 2 and 3, world hashes of generated cities in step 1. Each step writes the new ones down once.

## 5. The rules

### 5.1 Driving

1. A drive can start wherever a walk can start: in a building, at an entrance (the place was closed or full), or at a bus stop (the bus was full). The driver
   walks to the building where their car stands, if they are not there. **Companions walk along.** Getting in takes a minute.
2. The car drives along its street to one of the two crossings at its ends, and from crossing to crossing on the fastest way. If two ways are equally fast, the
   crossing with the lower number is next. The way is not stored: each crossing gives the next one.
   If the building is on the same street, the car drives there directly.
3. **At a crossing** at the time `t`, the car passes at `p`, the later one of `t` and the time from which the crossing is free. The crossing is
   then free again at `p` + 3 s. The car reaches the next crossing at `p` + the time for that street. So a drive has one event for each crossing.
4. From the last crossing, it drives to the building, and parking takes a minute. Then everybody in the car has arrived.

The car is **on the road** from the moment when the driver starts to get in until it is parked. Before and after, it stands at a building.

All times are whole milliseconds, with the time for a street rounded up once. So the fastest way and its length are exact everywhere. The order of cars that come
to a crossing in the same millisecond is the order of their events, as everywhere in the simulation.

**On the map**, a car moves evenly between crossings, a little to the right of the middle, so it does not drive through the people. Waiting cars stand one behind the
other, 7.5 m apart, back from the crossing, at most to the start of the street. A line can be longer than its street (*trial:* up to 90 cars, where 10 to 15 have room), and then the last ones
lie on top of each other. This is only a picture, and changes nothing in the simulation. **Following somebody** (milestone M4) is the mark that the map has already. For somebody in a car, it is on the car.

### 5.2 Who has a car

- When the city is created, chance decides for each household, with the share of the character. The driver is the first grown-up in the household. Retired people drive too.
- The car stands at home, and **a driver looks for a job in the whole city** instead of near home. The **businesses** come in a random order, new for each driver, and the first one with
  a free job takes them. So a small shop is as likely as an office, until it is full. The rules of
  Phase 3 stay before it: first one person for each shift, and the shifts for parents. *Trial: without this rule, half of the workers walk about 4 minutes
  to work or less. The grid city then has at most 305 cars on the road at once instead of 691, no jam in the morning and 57 s of waiting in the evening. About 55% of the drivers work in an office. The others do not lose: 95% of the people
  without a car walk to work in 11 to 15 minutes at most, and it was 12 to 18 before.*

### 5.3 When somebody drives

- **If it saves at least five minutes** compared with walking. The walk to the car, getting in and parking count. The bus does not count, because nobody knows at 03:00
  which one will come. So the plan at 03:00 and the choice at the door are the same. Whoever does not drive takes the bus if it is faster than walking, as now.
- **On the way home, always, if their car is not at home.** So the car comes back, also if they walked from work to a café in between.
- Companions of Phase 3 ride along: the children on the way to school, and the family on an outing. A family has at most four people, so there is always a seat.
- **Plans at 03:00** use the time by car if somebody will drive: when to leave for work, for school with the children (`take`), to fetch them (`fetch`), and for an outing (`out`). A parent who fetches from
  work counts with the car only if they drove to work. The time is that for empty streets, so a jam can make people late.
- **A small child is never left alone, also if a parent stands in a jam.** Phase 3 only plans for this: a parent goes out if they will be back before the other one leaves (`isBackFor` and `goOut` in `citizens`).
  A jam can break such a plan. So a new rule looks at what is true at that moment: **when it is time for work, a parent does not leave home while a small child is there without another parent who stays.**
  Their time for leaving moves by five minutes, and then they look again. So they go as soon as the other one is back, and two parents never wait for each other: the first one who looks is the one who stays. If that is too late for the shift, they stay at home that day. A parent who is somewhere else goes home first. For outings and shopping, Phase 3 has this rule already (`isNeeded`).
  *Trial: every drive was made 45 minutes longer, every household had a car, and people drove whenever it saves any time at all. Without the rule, small children were alone 185 and 207 times in the weeks of two garden suburbs, up to 75 minutes.
  With it, never. In the normal week of the grid city, nobody ever had to wait, and the week was the same with and without the rule.*
- The planned times of Phase 3 stay as they are, with the time on foot. They make such a wait rare, and the new rule makes it safe.
- At school, a child stays inside until a parent comes, also after school has closed. That is so since Phase 3.
- Choosing a place does not change. For groceries, these are the 12 nearest shops **that are open**. For a café or an outing, people look at the 12 nearest places. Near always means on foot.

## 6. Dependencies

**Needs from Phase 3:** journeys with companions (step 4), the rules for parents (steps 1 and 4), outings (steps 2 and 5), and the test of the week (step 6). **Checked against the code of all six:**

| What this plan needs | In the code of Phase 3 |
| --- | --- |
| `start` takes companions from the same place, and from a stop those who wait there | Yes. A drive is one more value for `by` |
| Everybody hears `journeyArrived` for themselves | Yes, whoever took them along comes last. It stays so for a car |
| One place in `citizens` decides how somebody travels | Yes, `setOff`. The choice of §5.3 goes there |
| All times for leaving are set at 03:00 | Yes, in `plan`, `planSchool` and `planOuting` |
| Families with small children choose their jobs first | Yes. Drivers among them choose from all businesses that suit both parents |
| A test that watches 10,000 people for a week | Yes, `week.test.ts`, a run of its own in CI. Step 4 adds the cars to it |
| Room for more decisions in `citizens` | **No.** `citizens.ts` has almost 800 lines, and the report of Phase 3 asks to divide it first. Step 3 begins with that, and life in the city does not change by it |

**For later phases:**

| Phase | What this phase leaves for it |
| --- | --- |
| 5 Public transport | Streets, crossings and drive times. A bus can become one more vehicle in this traffic. Its route is the main street, where the jam is, and MO-6 wants 85% of the departures within 3 minutes. So Phase 5 is free to keep the bus lane |
| 6 3D view | Which car is where, who sits in it, and when it passes each crossing. §8 says what Phase 6 has to change first |
| 7 City events | A closed street means: calculate the remembered times again |

Nothing is built in advance for these phases.

## 7. Limits

All on the owner's M1 Pro, in a fresh process for each city, for all three characters with seed 1, as in Phase 3. **None gets weaker.** The roadmap allows 25 s for a day
in Phase 4; the 10 s of Phase 3 stay.

| 10,000 people with cars | Limit | Phase 3 on the M1 Pro, without cars | *Trial in the container: what cars change* |
| --- | --- | --- | --- |
| Creating the run | 10 s | 0.8 s | not measured |
| One day, on average over the week | 10 s | 1.2 s | 8 to 14% longer |
| Saving / loading | 1 s / 2 s | 0.04 s / 0.09 to 0.11 s | not tried |
| Memory after a week | 250 MB | 64 to 93 MB | not measured. New: 4 MB at most for drive times |
| One wake-up of a person with its decision, 95% of all | 0.04 ms | 0.021 ms | up to 6% longer |
| Planning the day at 03:00, 95% of all | 0.05 ms | 0.015 to 0.019 ms | up to 11% longer |
| Safari at 600× | at least 570× | 600× all the time, as the owner saw it | not tried. The hour after 07:00 takes up to 11% longer, and the one after 03:00 up to 31%, each measured once |
| **New (MO-7):** asking for a drive, 95% of all | 2 ms | | not measured alone |

**So there is room for cars:** a wake-up of a person is the closest to its limit, and it takes about half of it. The cloud container is about half as fast. There, a wake-up is above the limit already
without cars, so only a run on the M1 Pro can decide. In Safari, the hour after 03:00 is the one to watch, because then all people plan their day at once.

Traffic is 40,000 to 70,000 events a day. The trial asks for the way of a car again and again without remembering anything, so the real code probably needs less. Drawing up to about 1,000 more dots is the only new work for the page.

**Gate G3** (`PERFORMANCE_STRATEGY.md` §12) measures the close-up model. That part moves with S1 to Phase 6. Its other two parts, MO-7 and the length of a day, stay here.

**Rules for all phases:** works offline, with no new dependency; runs in Safari on an M1 Pro with 16 GB; safe for a child of 8; nothing that nobody uses.

## 8. Risks

| Risk | Answer |
| --- | --- |
| Cars make a wake-up of a person too slow | It takes half of its limit on the M1 Pro now, and cars added 6% at most in the trial (§7). Step 3 measures it once in the container, before and after. A limit that is missed goes to the owner |
| **Phase 6 cannot simply add the close-up model on top.** Lines of cars are longer than their streets, and traffic lights let cars through in another rhythm than one every three seconds | Phase 6 first changes the events: streets with limited room, and crossings with lights. The jams will change with that. It is work that this plan moves and does not save, so Phase 6 grows (§10). Phase 5 does not need it |
| Whether the M1 Pro can calculate 1,000 cars close up is known two phases later | Phase 6 starts with a short trial of exactly that, before its plan |
| Jams grow until many come too late | The share of cars is a number in the data pack, and §9 has a limit. *Trial: with a car in every household of the grid city, a drive between 08:00 and 09:00 waits 10 minutes on average, and almost 10% of all workers come more than 15 minutes late. With every second household it is 1.0%, and 0.9% without cars* |
| The evening jam is as strong as it is because of the sharp end of work (§1) | Known, and said to the owner. A later phase that lets people leave at different times gets about half of it. The morning does not depend on it, but on all offices starting at 08:30 |
| Towns with 1,000 people show little traffic | True, and right for a town of 700 m: *trial, 9 to 30 cars at once.* The city is the place to look at rush hour. So step 3 also tests whole cities, with three seeds |
| A child waits at school, because the parent stands in a jam | School staff is there until 15:45. *Trial: at 15:25, at most 3 of 6,000 children were still there, the last one until 15:40.* Schools end long before the evening jam |
| **A parent is late because of a jam, and the other one leaves a small child alone** | The new rule of §5.3 looks at who is at home, not at a planned time. Criterion 11 tests it with a jam that is made on purpose |
| Golden hashes change, and hide a mistake | As in Phase 3: the checks of §9 look at what people and cars do, and all checks of Phase 3 keep running |

## 9. Acceptance

"The week" is the one of Phase 3: seven days from Monday, with the holiday on Thursday, 10,000 people and seed 1, in each of the three cities.

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | The week runs without a broken invariant, and all criteria of Phase 3 still hold. *Trial: at least 99.5% of the small children were at school in time in each of 36 weeks, and 99.4% in each of three runs of four weeks. All were there at 11:00* | A4-1 |
| 2 | Every car is always in exactly one place: at a building, or on the road with its driver in it. Every drive ends where it should. At 03:00, every car is at home | A4-1 (MO-1, MO-3) |
| 3 | At a crossing, there are always at least three seconds between two cars, and nobody is overtaken by somebody who came later | |
| 4 | **Rush hour comes by itself.** On Tuesday, at least 2.5 times as many cars leave between 08:00 and 09:00 as between 12:00 and 13:00, and as between 03:00 and 04:00. Nothing in `mobility` depends on the time of day, except the bus. *Trial: at least 24 times as many as at noon in all 36 weeks, and none between 03:00 and 04:00* | A4-3 |
| 5 | **Jams are real.** On Tuesday, in the grid city and in the garden suburb, a drive that starts between 08:00 and 09:00 waits at least 60 s on average, and at most 10 s between 12:00 and 13:00. *Trial, Monday and Tuesday: 147 s and 157 s in the morning, at least 75 s with each of twelve seeds, and 0 s at noon.* In the grid city with a car in every household instead of every second one, a car that leaves between 17:00 and 18:00 waits at least 1.5 times as long on average. *Trial: 863 s instead of 448 s* | A4-3 |
| 6 | At least 97% of all workers come to work at most 15 minutes after their shift starts. *Trial: at least 98.9% in each of 36 weeks* | A4-2 (CS-1) |
| 7 | The three characters differ: the garden suburb has the most cars on the road at once, and the old town the fewest | |
| 8 | The limits of §7 | A4-4, MO-7 |
| 9 | The same choice gives the same state in Node and Chromium, for a day in a town with cars, because the district has none. The same holds after saving and loading in the middle of a jam and of a walk to the car | |
| 10 | The district has no cars. People and the bus there do the same as at the end of Phase 3 | |
| 11 | **No small child is alone because of a jam.** A test with fixed choices holds up the car of a parent who is out with a real line of cars at a crossing, so that they come later than even on foot, and after the time at which the other parent leaves for work. The child is never at home without a parent, the other parent leaves only when the first one is back, and the test fails without the rule of §5.3. A second one holds them up until the shift is over: the other parent stays at home. In the week, no small child is at home without a parent either | A4-1 |

**What moves with S1 to Phase 6:** the part of MO-3 about the border between the two models, MO-4 and CS-7 (both models agree), A4-5 (the shapes of crossings, WG-6), and the close-up part
of gate G3 (§7).

## 10. What the owner decides

1. **Traffic by events only** (S1). The close-up model, lanes and traffic lights come with the 3D view in Phase 6. It moves part of the roadmap's Phase 4 there, and
   changes ADR-006, 013 and 016 for this phase. The price: Phase 6 becomes one size larger (XL instead of L). It has to give streets and crossings their real room before it can show
   cars close up, and only then we know how many the M1 Pro can show (§8).
   *Alternative:* build both models now. It is several times the work, and the map does not show the difference.
2. **Simple crossings and drivers who do not know about jams** (S2, S7; the second one changes ADR-015). You will see jams in the morning and a bigger one at 17:00.
   About half of the bigger one is there because everybody leaves work in the same second (§1).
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
| **2 Traffic** | §5.1, `traffic` in the pack, the tables and ports of `mobility`. Nobody has a car yet, so life in the city does not change | Tests with a few cars: alone, two at one crossing, 100 at one crossing, with companions, a car that stands somewhere else, a goal on the same street. Criteria 2 and 3 on random drives. Saving and loading in a jam |
| **3 People drive** | First, `citizens.ts` is divided, with the same hashes as before. Then §5.2 and §5.3, `cars` in the characters, cars on the map and on a person's page | Criteria 2, 4, 6, 10 and 11, and the morning of criterion 5, for a weekday in a city of each character, and all criteria of Phase 3 in towns with several seeds. **Once, outside the test suite: four weeks in a city of each character with three seeds, and creating a few hundred towns, because the jobs change.** The four weeks check criteria 1 to 4 and 6, and all of Phase 3, above all that no small child is alone. A driver who walks to lunch and comes home with the car. A look at the page at 08:15 and 17:05 |
| **4 The week** | The test of the week with cars, the benches for §7, and the report of the phase with everything that the owner's rules ask for | All of §9, with the run on the M1 Pro. Then work stops for the owner's and ChatGPT's review |

**Could a second builder help?** No. Each step needs the one before.
