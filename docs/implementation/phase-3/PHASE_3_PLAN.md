# Phase 3 plan: families, friends and free time

**Status:** accepted by the owner on 2026-12-25, with the five points of §10. ChatGPT reviewed it before and supports it.

**Written against** `v3-development` with all six steps of Phase 2, and the numbers of the owner's M1 Pro in `PHASE_2_REPORT.md`.

**Goal.** Today, everybody in the city lives alone: they work or learn, eat, shop and sleep. After Phase 3, small children live
in the city and are taken to school by a parent. Friends meet, families go out together, shops open when their staff arrives, and
some days are holidays.

**How sure is this?** I built a throwaway version of the whole phase before writing, on the code of Phase 2 step 5. In it, 10,000
people lived for a week in each of the three cities, and 1,000 people for 112 days in a town of each character. Numbers marked *trial* come from there, measured
in the cloud container. None of that code is used.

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
| 1 Days off and shifts | A holiday on day 4: schools and offices stay closed. Shops open when the first of their staff comes in, and other people work there in the evening and at the weekend |
| 2 Free time | Parks and swimming pools, and people who go there or to a café in their free time |
| 3 Queues | People who wait in front of a full café |
| 4 Children | Parents who take their small children to school, and fetch them. Nobody small is ever on the way alone |
| 5 Shared plans | Friends who meet, and families who go out together. The page says who is with whom, and what somebody has planned for today |
| 6 The week | 10,000 people for a whole week, the checks of the phase, and the report |

## 2. Architecture

**No new domain and no new package.** The four domains of Phase 1 keep their jobs:

| Domain | New job |
| --- | --- |
| `citizens` | Children, the way to school, free time and shared plans. All shared plans are here (ADR-028) |
| `facilities` | A place with staff opens when the first of them comes in. A full place has a queue |
| `mobility` | Several people can make one journey together |
| `economy` | A job has a shift |
| kernel and `sim-host` | The clock knows the holidays. They are data and never change during a run |

Rules that stay: one owner for each piece of state, requests through ports, one pending event for each person, and the same result
for the same choice, everywhere.

### 2.1 Simpler than the documents say

S1 and S2 change decisions that are written down, and S3 leaves out a part of the model of friendships. So the owner decides on them (§10).

| # | The documents say | This plan | Why it is enough |
| --- | --- | --- | --- |
| S1 | Shared plans have invitations and answers as messages, a smallest number of people, meeting points, bookings, and rules for each kind in a registry (ADR-028, `CITIZEN_SYSTEM.md` §12) | Three fixed kinds: the way to school, a family outing, and friends who meet. Who comes is settled at once, when the plan is made at 03:00 | Everybody involved belongs to the same domain, so there is nobody to send a message to. *Trial: about 10,200 outings a week in each city, 86% of them with company* |
| S2 | Every ability of a building is a module of code (ADR-017). An `environment` domain has the calendar | Buildings stay data, as in Phase 1. Opening with staff and queues are the same for all types. The calendar is a list of days in the data pack | No building of this phase behaves in its own way. The calendar has no state |
| S3 | Friendships grow and fade | Who is friends with whom follows from the city and never changes, so it is not saved | Nothing uses a change yet. This is for Phase 3 only: `CITIZEN_SYSTEM.md` §2.3, where friendships grow and fade, stays the goal |
| S4 | A curve of time and place for each need, seven needs, preferences | Hunger stays the only need. Free time is a chance for each day | The owner left the other needs out in Phase 1 (ADR-034) |
| S5 | A person looks at all places in the city | At the 12 nearest ones | `CITIZEN_SYSTEM.md` §6.4 says 12 too. Nobody walks to a café at the other end of the city, and a decision takes about a third less time |

## 3. Scope

**In:** what the roadmap says for Phase 3, in the form of §5: children under 11, the way to school, family outings, meeting friends,
staff, shifts, queues, holidays.

**All abilities of buildings** means those that people need in their daily life. The others come with the phase that uses them:

| Ability (`ARCHITECTURE.md` §6.5) | Where |
| --- | --- |
| Homes, workplaces, schools, shops, cafés | Built. They get shifts and queues here |
| Parks and leisure | **Here:** `park` and `swimming-pool` |
| Restaurants, more kinds of shops, factories as workplaces | More data without new behaviour. They come when something needs them, for example the 3D view |
| Parking | Phase 4 |
| Stations | Phase 5 |
| Hospitals, police and fire stations, arenas | Phase 7, with illness, accidents and concerts |
| Stock, deliveries | Phase 8 |

**Not in Phase 3:** births, ageing and moving house; illness; friendships that change; car pools and meeting points on the way;
booking a table; babysitters and grandparents; university; school classes. Needs other than hunger and personal preferences are in
the scope of 3.0, but have no phase. That is for the roadmap, not for this plan.

## 4. Data and interfaces

### 4.1 In the data packs

| Section of `packs/core` | Change |
| --- | --- |
| `calendar` (new) | `holidays`: numbers of days, counted from 0 in a year of 364 days. So a holiday is on the same day of the week every year. The list is `[3, 94, 185, 276]`: the Thursday of the first week, and then every 13 weeks |
| `households` | `child` is a new stage of life. Families: 10 with a child and a student, 5 with a child, 5 with a student. The number of people stays 100 |
| `facilityTypes` | `park` (60 visitors, always open, no staff) and `swimming-pool` (60 visitors, 4 staff, open from 09:00 to 21:00 every day). They are added at the end, so the numbers of the others stay |
| `dayTemplates.work` | A list of shifts for each type instead of one: `[{"days": "weekday", "hours": ["07:15", "14:15"]}, …]` |
| `activities` | Any name is allowed. The ones with their own rules must be there (sleep, relax, eat, work, study, shop, walk, and `queue`). |
| `economy` | A price for `swim` (600), a wage for `swimming-pool` (14,000 a week, as in a grocery), and a `reserve` of 25,000 instead of 10,000 (§5.5). A park costs nothing. A wage belongs to the job, so somebody who works only on days off gets the same for a week |
| `leisure` (new) | What people do in their free time, the chance for each kind of day, the times and the length (§5.4) |
| `needs`, `activities` | Sleeping makes people hungry half as fast (−8 instead of −15) |

`packs/cities`, for each 1,000 people:

- One pool with twice the capacity, at the end of `businesses`. So it counts as a business: some pools are on the main street, and the
  measurements include them.
- Four parks, in a new list `parks`. They are placed after the schools and before the homes, and like schools never on the main street. They have
  no staff, so they are no businesses.

The generator version becomes 4.

Shifts of the trial. The job number `n` of a place has shift `n` modulo the number of shifts, in the order from left to right. Only the third shift
of the café on weekdays is the last one in its list:

| Type | From Monday to Friday | On days off |
| --- | --- | --- |
| school | 07:45–15:45 | |
| office | 08:30–17:00 | |
| grocery | 07:15–14:15, 14:00–21:00 | 07:15–14:15, 14:00–21:00 |
| general store | 09:15–14:45, 14:30–20:00 | 10:15–18:00 |
| café | 07:15–14:15, 14:00–21:00, 10:00–17:00 | 08:15–15:15, 15:00–22:00 |
| swimming pool | 09:15–15:15, 15:00–21:00 | 09:15–15:15, 15:00–21:00 |

### 4.2 In the saved tables

| Table | New |
| --- | --- |
| `citizen` | When to take the children to school, when to fetch them, when to leave for today's outing, and whose outing it is |
| `outing` (new) | One row for each citizen, for the outing they lead today: place, activity, start, end, and whether all go together. The row is used again the next day, so nothing grows |
| `journey` | With whom somebody travels |
| `facilityState`, `occupant` | Who waits in front of a place, and since when |

### 4.3 Ports and messages

| Domain | Change |
| --- | --- |
| Clock | `dayKindOf(day)`, where a holiday counts as `weekend`, and `isHoliday(day)`, which only the page asks, through `city.now`. Opening hours and the bus timetable ask `dayKindOf` too, instead of working it out themselves |
| `mobility` | `start(traveller, to, by, companions)` and `enter(traveller, activity, companions)`. Companions leave the building with the traveller, are always at the same point, and take seats in the bus together or not at all. `journeyArrived` comes for each of them, for the traveller last |
| `facilities` | `requestEntry(traveller, facility, activity, companions)` lets in everybody or nobody. If one place is missing, it answers `full` and changes nothing. Requests to wait in the queue of a full place and to give up. The message `placeFree` for the first one in the queue |
| `economy` | `positionOf` also says which shift. `hire` is told which shifts are possible |
| `city.now`, `city.citizen` | Whether it is a holiday; who waits; family, friends, company, and today's plan |

### 4.4 Old saves end here

`packs/core` and four tables change, and people behave differently. So **saves from Phases 1 and 2 no longer load**. The message
says why. PHASE_2_PLAN §3 asks for the owner's yes for this. A migration would need rules for people who had no children, shifts or
friends, for saves that only we have.

**All state hashes change in steps 1 to 5**, because life in the city changes. Each step writes down the new golden hashes once, and its PR says
which rule caused it. World hashes: the district keeps `59587ac4`, and generated cities change only in step 2, with the parks.

## 5. The rules

The Builder can build from these rules. Where one turns out to be wrong, the smallest correction is free, as long as §9 and §10 hold.

### 5.1 Days off, shifts and staff

- On a holiday, everything is as on a Sunday: no school, weekend shifts, weekend hours, weekend buses.
- A person works on the days of their shift. Nobody gets up later than the usual time for days off, so a late shift does not
  mean sleeping until noon.
- A place with staff places opens as soon as its hours have begun and somebody of the staff is inside. It then stays open until its hours
  end, also while somebody has lunch. Staff can go in from 30 minutes before the hours begin, because some come early by bus. Whoever finds their
  workplace closed otherwise is done for the day, as today. *Trial: that happens only to people who come back from a meal as it closes.*
- **Jobs:** as now, people take a job one after the other, each the nearest one. But as long as some business has a shift without
  anybody, only such businesses count. *Trial: without this, 2 to 5 of the 210 businesses had no staff and
  never opened. With it, all open every day. The longest walk to work is 27 minutes.*
- **Parents:** the second parent of a small child takes no shift on days off if the first one has such a shift, and none that starts before school
  (08:15) if the first one's does. *Without this, both parents worked at the same time on days off in 5 to 14 families of a city, and
  in 11 to 14% of the families nobody could take the child to school and be at work in time. Trial: with it, both numbers are 0,
  everybody has a job, and none of the 660 shifts is empty.*

### 5.2 Choosing a place

- People choose among the 12 places that are nearest to where they belong now (home, work or school), by walking time. The list for
  each building is remembered, not saved.
- People go out to eat or shop only if there is time for the way there, 45 minutes (15 in a queue and 30 inside), and the way home before the next thing they have
  to do. *Trial: without this rule, 8% of the children came late to school, because a parent went shopping first.*
- If a place is full on arrival, people wait in front of it, first come, first served, for 15 minutes at most. Then they choose
  again, without this place. *Trial: today, for every ten people who get a meal, five or six
  arrivals at a full café are turned away. With the queue, 88 to 95% of those who wait get in. Half of them wait less than 8 minutes.*

### 5.3 Children

- Children are 4 to 10 years old. They go to the same schools as students. Brothers and sisters go to the same school.
- **To school:** the parent whose work starts latest that day takes them. The parent has breakfast at home. All set off together, so
  that they arrive up to 15 minutes before school starts. Then the parent goes to work, or home if there is time.
- **From school:** the parent whose work ends earliest leaves work in time to be there when school ends. Their work is over
  for that day. Until a parent comes, children stay in the school, even if it closes.
- If the school is closed in the morning, they all go home again, and the parent stays there that day.
- Children never leave a building without a grown-up of their family. They eat at home, at school, and in a café if the family goes there together.
- **A small child is never alone at home.** Only a parent counts as company. So:
  - A parent does not go out if the child would be alone at home, not even if the food is used up. A parent who is out then goes straight home.
  - They go out only if they are back before the other parent has to leave for work. This counts the time as in §5.2, with the queue.
  - They plan nothing with friends for a time when the other parent works.

  *Trial: looked at every five minutes, no child was ever alone at home, in the three cities, in nine towns (seeds 2 to 4), and in
  three towns for 112 days. Nobody went hungry because of it.*

### 5.4 Free time and shared plans

At 03:00, after planning work and school, everybody except children may plan one outing for the day:

| | From Monday to Friday | On days off |
| --- | --- | --- |
| Chance | 15% | 40% |
| Starts, on a half hour | 17:30 to 19:30 | 10:00 to 17:00 |
| Lasts | 90 minutes | 90 minutes |

People plan one after the other, in the order of their events at 03:00. The first plan counts: whoever is in a plan already makes none.

1. **Who is free:** somebody who is in no outing of today yet, and whose shift or school of today does not touch the time from an hour before the outing
   until an hour after it. Shift, school and kind of day are fixed, so this can be answered for people who have not planned their day yet.
2. **What:** one of the activities of `leisure`: the park, swimming, or eating in a café. **Where:** one of the 12 places nearest to home, by chance
   and distance as now. If there is no such place, there is no outing.
3. **Who comes:** on days off, in 6 of 10 cases the family, everybody who is free. Otherwise, or if nobody of the family is free, friends: each one
   who is free says yes in 7 of 10 cases. If nobody comes, the person goes alone. A small child comes only if a parent does, not with an older
   brother or sister alone.
4. **A family** goes there and back together. When all have arrived, `facilities` lets in everybody or nobody (§4.3). If the place is closed or has no room for
   all of them, nobody goes in, they do not wait in the queue, and they go home together.
5. **Friends** go on their own and meet there.
6. A plan is dropped if the person cannot set off within 30 minutes after the start. The others still go. An outing counts only until it ends: whoever arrives later
   goes home.
7. **Nobody sets off hungry:** 45 minutes before they leave for the park or for swimming, people with a hunger level of 50% or less eat at home, if
   there is food. *Trial: without this, up to 87 people were below 10% at 21:00. Nearly all of them came from the pool or the park, and had left
   just before they would have eaten.*

**Friends** are always mutual. The people of one workplace or one school stand in a circle, in the order of their numbers, and so do the retired people
of one neighbourhood (a square of 400 m). Children are left out. Everybody's friends are the two before and the two after them, except people of
their own family. So everybody has up to four.

*Trial, a week with 10,000 people: about 10,200 outings. A third are with the family, half with friends, and 14% alone. Up to 2% end at a place that is
full. Because of the rule for parents, some people go alone whose friends stay with their children.*

### 5.5 Money

- A park is free. Swimming costs 600 and eating in a café 1,400 for each person, children included. Each household pays for its own people when they go in.
- An outing is planned only if the household can pay for its people from what it has above its reserve. If that is enough for one person but not for the
  family, the person asks friends. A friend who cannot pay does not come. If the money is gone on arrival, it is as if the place is full. A family
  checks the money for all of its people before it goes in, so money cannot split it either.
- **The reserve grows from 10,000 to 25,000.** A family of four buys food up to four times a week, for 24,000. So what is left when they stop
  going to cafés lasts until the next wages. *Trial, a town of each character for 112 days: everybody ate at least twice on every day, and the
  poorest household still had 14,400 at the end. With 20,000, the Reviewer still found days without a meal before payday.* Phase 2 has them too: from
  the third week on, 309 to 438 such days of one person in a town of 1,000 in 56 days.

### 5.6 The page

- The clock says "holiday". Children are smaller dots.
- A person's panel shows the family and the friends as links, who is with them on the way, today's plan, and
  whether they wait in a queue.

## 6. Dependencies

**Needs from Phase 2:** cities with 10,000 people within the limits (step 6), remembered walking distances (step 4), and buildings with a
multiple of their type's capacity (step 5).

| Later phase | Takes from here |
| --- | --- |
| 4 Cars | Journeys of several people: the same call with a car takes children to school. Shifts spread the rush hour |
| 5 Public transport | Families who only board together |
| 6a Static 3D city | Parks and pools as building types |
| 7 Events | Queues, and outings as the way to go to a concert with friends. Then ADR-028 can get what S1 leaves out, if it is needed |
| 8 Economy | Shifts, and businesses that need staff to open |

**Nothing is built in advance** for these phases.

## 7. Limits

All on the owner's M1 Pro, for all three characters with seed 1. They are those of Phase 2, and those of gate G2 (`PERFORMANCE_STRATEGY.md` §12), which
belongs to this phase. None gets weaker.

| 10,000 people | Limit | Phase 2, M1 Pro | *Trial of Phase 3, container* |
| --- | --- | --- | --- |
| Creating the run | 10 s | 2.4 s | 0.7 s |
| **Tighter (G2):** one day, on average over the week | 10 s instead of 30 s | 10.6 to 15.4 s, in the slow case (see below) | 2.1 to 2.2 s. The city of Phase 2, measured in the same way: 3.3 to 3.6 s |
| Saving / loading | 1 s / 2 s | 0.02 s / 0.09 s | not tried |
| Memory after a week | 250 MB | 79 MB, after a day | 67 MB |
| Safari at 600× | at least 570× | 600× | not tried |
| **New (G2):** one person, in all tables with a row for each person | 0.8 KB | | about 0.2 KB, calculated |
| **New (G2, CS-6):** one wake-up of a person with its decision, 95% of all | 0.04 ms | | 0.051 ms. The city of Phase 2: 0.075 to 0.08 ms |
| **New (G2, CS-6):** planning the day at 03:00, 95% of all | 0.05 ms | | 0.029 to 0.041 ms |

**How the times are measured.** Each city runs in a fresh process, as on the page, where each city gets a new worker. This differs from Phase 2: its benchmark
runs the cities one after the other in one process, with `--expose-gc`, and compares the limits with that. There, everything takes two to three
times as long, and nobody knows why. A long run in one process does not get slower. The times for a wake-up and for planning come from all wake-ups
of the week. A wake-up is more than the decision that CS-6 means, so this is the stricter reading.

**What is not safe yet:**

- **The time of a wake-up.** In the benchmark of Phase 2, the M1 Pro needed about half the time of the container or a little more (a day: 1.7 to 2.4 times
  as fast). So about 0.03 ms is likely, but nobody has measured it. If the limit is missed, the owner decides.
- **Safari between 07:00 and 08:00**, when nearly everybody leaves home. Phase 2 first missed 600× there, and holds it since the last change of its
  step 6. Shifts spread this hour, and children add to it. Every step looks at this hour on the page in the container, and the owner's run at the end decides.

**50,000 people.** G2 also asks for a day with them, without a limit. No city has this size, and this phase adds none. The bench of step 6 makes one for itself, runs
a day and reports the time. *Trial: 177 s. The walking distances need more than the 64 MiB that they may use. With 1 GiB, it is 40 s.* What to do
about it belongs to Phase 9, which has the limit for 50,000 people (gate G8).

**Rules for all phases:** works offline, with no new dependency; runs in Safari on an M1 Pro with 16 GB; safe for a child of 8 (nothing frightening
happens to anybody, and small children are always looked after); nothing that nobody uses.

## 8. Risks

| Risk | Answer |
| --- | --- |
| Many rules that act on each other, and golden hashes that change in five steps, can hide a mistake | One set of rules for each step. The checks of §9 look at what people do, not at hashes. They exist from the step that makes them possible, and run in every later step |
| A child is left behind somewhere | An invariant from step 4 on: outside home and school, a child is with a grown-up of the family. At home, the test of the week looks every five minutes |
| Somebody of a family is left behind at the café. *This happened once in 210,000 days of the trial: they sat there until it closed* | They go home on their own at the end of the outing if the others are gone. For children, the invariant holds |
| Families need several seats, and the bus is often full | They wait or walk, as everybody does now. *Trial: the latest child came 3 minutes late* |
| Families slowly run out of money, which a week does not show | A town lives for 56 days (criterion 12) |
| The numbers of the trial are for one week and few seeds | Step 6 runs the week in all three cities. Towns run with several seeds in each step |

## 9. Acceptance

"The week" is seven days from Monday, with the holiday on Thursday, 10,000 people and seed 1, in each of the three cities.

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | The week runs without a broken invariant. Everybody is always in exactly one place, and no place holds more people than it can | A3-1, CS-4 |
| 2 | On each of the four school days, every child is at school at 11:00, at least 99% of them are there when it starts, and every student comes. No school has more pupils than seats | A3-1, CS-2 |
| 3 | No child is ever on the way or out without a grown-up of the family at the same point, or at home without a parent | CS-9 |
| 4 | 100 people, every hundredth, pass the list below for the week | A3-2, CS-3 |
| 5 | Every business opens on each of its days, and never before staff is inside | |
| 6 | Nobody waits longer than 15 minutes in a queue, and nobody is overtaken | |
| 7 | Everybody who set off for a shared plan is there, was sent home because it was full or closed, or came too late. A family is always together on the way, and goes in as a whole or not at all | CS-9 |
| 8 | A test adds a sauna only with data, and people go there | A3-3, CS-8 |
| 9 | At every full hour, at most 1% of all people are awake with a hunger level below 10%. *Trial: 0.12% at most, in the morning* | |
| 10 | The limits of §7 | A3-1, CS-6 |
| 11 | The same choice gives the same state in Node and Chromium, and after saving and loading in the middle of a way to school, a queue and an outing | |
| 12 | A town lives for 56 days, and everybody eats at least twice on every day | |

**The list for a person** (`CITIZEN_SYSTEM.md` §14): sleeps 6 to 10 hours a night; eats at least twice a day; misses work or school at most
once; no way takes more than 90 minutes; is never in a closed place, except as staff or as a child who waits for a parent; is never in two places
or suddenly somewhere else; the family's money equals its postings. *Trial: for sleep and meals, one of 210,000 days failed, for the reason in §8.*
The last item of §14, reacting to a disruption within a minute, belongs to Phase 7. Full buses and closed places are answered at once since Phase 1.

## 10. What the owner decides

1. **S1, shared plans in a simple form.** It changes ADR-028. It becomes ADR-039.
   *Alternative:* the full form with invitations, answers and bookings. It is several times the work, and nothing in this phase shows the difference.
2. **S2, buildings stay data, and the calendar is a list.** It extends the Phase 1 amendment of ADR-017 to Phase 3, and removes the calendar from the
   `environment` domain. Weather still belongs there.
3. **S3, friendships do not change in this phase.** They follow from the workplace, the school or the neighbourhood. `CITIZEN_SYSTEM.md` §2.3, where they grow with
   time spent together and fade without it, stays the goal for a later phase.
   *Alternative:* save them and let them change now. Nobody would see a difference, because nothing in this phase depends on how strong a friendship is.
4. **Which buildings come now** (§3): parks and swimming pools. The others come with the phase that uses them.
5. **Saves from Phases 1 and 2 end** (§4.4).

**Decided:** the owner said yes to the plan and to all five points on 2026-12-25.

**Two things must both be there before step 1 starts.** Both are since 2026-12-25:

- The owner's yes to this plan. With it, the plan is merged.
- The end of Phase 2: its report is complete, with the run on the M1 Pro, and the owner has accepted the phase after the final review with ChatGPT.

Changes to these five points, to §3, or to the limits of §7 come back to the owner.

## 11. The steps

Each step is one pull request. All of them go from this plan straight to code. If a step turns out to be unclear, it gets a short plan of its own.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 Days off and shifts** | §5.1 without the rule for parents. Kernel, `sim-host`, `facilities`, `economy`, `citizens`, `mobility` (timetable). The page says "holiday" | Criterion 5 in a town of each character. The bus, schools and shops on the holiday. An old save is refused with a clear message |
| **2 Free time** | §5.2 without the queue; §5.4 for people who go alone; §5.5; activities as data; parks and pools. ADR-039 is written with S1 to S3. The roadmap gets the wording of §3: the scope of Phase 3, and milestone M3, "every facility type at work" | Criteria 8, 9 and 12 in a town. The time of a decision is measured |
| **3 Queues** | §5.2, the queue. The page shows it | Criterion 6. A closed place sends its queue away. Saving and loading in the middle of a queue |
| **4 Children** | §5.3, and the rule for parents in §5.1. `mobility` with companions, first with its own tests: on foot, by bus, a bus with too few seats | Criteria 2 and 3 in a town of each character, with several seeds. A school that is closed in the morning, and one that closes at noon |
| **5 Shared plans** | §5.4 to §5.6 complete | Criterion 7. A family that arrives where exactly enough places are free: all go in. One place too few, money for one person too few, or closed: nobody goes in, the number of people inside does not change, and the family goes home together. Saving and loading in the middle of an outing |
| **6 The week** | The test of the week, which replaces the Monday of Phase 2 step 6. The benches for §7, with the day of 50,000 people. The report of the phase with everything that the owner's rules ask for | All of §9, with the run on the M1 Pro. Then work stops for the owner's and ChatGPT's review |

**Could a second builder help?** Hardly. Steps 1, 2, 4 and 5 change the same file of `citizens`, and each needs the one before. Only step 3 and
the first half of step 4 (journeys with companions) could be built side by side, and the second one merged would have to write
down all golden hashes again. So I recommend one builder for Phase 3. If a second one should start, the static 3D city (Phase 6a) is the better place:
the roadmap allows it beside Phase 3, and it shares almost no code with it. It would need its own phase plan and the owner's yes.
