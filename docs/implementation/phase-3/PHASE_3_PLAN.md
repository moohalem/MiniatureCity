# Phase 3 plan: families, friends and free time

**Status:** proposed. It needs the owner's yes (§10). Nothing is built before that.

**Written against** `v3-development` with Phase 2 steps 1 to 5, and the plan of step 6. It is checked against the finished step 6
before the owner's review.

**Goal.** Today, everybody in the city lives alone: they work or learn, eat, shop and sleep. After Phase 3, small children live
in the city and are taken to school by a parent. Friends meet, families go out together, shops open when their staff arrives, and
some days are holidays.

**How sure is this?** I built a throwaway version of the whole phase before writing, on the code of Phase 2 step 5. In it, 10,000
people lived for a week in each of the three cities. Numbers marked *trial* come from there, measured in the cloud container. None of
that code is used.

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

S1 and S2 change decisions that are written down, so the owner decides on them (§10).

| # | The documents say | This plan | Why it is enough |
| --- | --- | --- | --- |
| S1 | Shared plans have invitations and answers as messages, a smallest number of people, meeting points, bookings, and rules for each kind in a registry (ADR-028, `CITIZEN_SYSTEM.md` §12) | Three fixed kinds: the way to school, a family outing, and friends who meet. Who comes is settled at once, when the plan is made at 03:00 | Everybody involved belongs to the same domain, so there is nobody to send a message to. *Trial: 9,000 to 10,600 outings a week, more than 90% of them with company* |
| S2 | Every ability of a building is a module of code (ADR-017). An `environment` domain has the calendar | Buildings stay data, as in Phase 1. Opening with staff and queues are the same for all types. The calendar is a list of days in the data pack | No building of this phase behaves in its own way. The calendar has no state |
| S3 | Friendships grow and fade | Who is friends with whom follows from the city and never changes, so it is not saved | Nothing uses a change yet |
| S4 | A curve of time and place for each need, seven needs, preferences | Hunger stays the only need. Free time is a chance for each day | The owner left the other needs out in Phase 1 (ADR-034) |
| S5 | A person looks at all places in the city | At the 12 nearest ones | `CITIZEN_SYSTEM.md` §6.4 says 12 too. Nobody walks to a café at the other end of the city, and a decision takes half the time |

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
| `calendar` (new) | `holidays`: numbers of days, counted from 0 in a year of 364 days. So a holiday is on the same day of the week every year. The first is 3, the Thursday of the first week |
| `households` | `child` is a new stage of life. Families: 10 with a child and a student, 5 with a child, 5 with a student. The number of people stays 100 |
| `facilityTypes` | `park` (60 visitors, always open, no staff) and `swimming-pool` (60 visitors, 4 staff). They are added at the end, so the numbers of the others stay |
| `dayTemplates.work` | A list of shifts for each type instead of one: `[{"days": "weekday", "hours": ["07:15", "14:15"]}, …]` |
| `activities` | Any name is allowed. The ones with their own rules must be there (sleep, relax, eat, work, study, shop, walk, and `queue`). |
| `leisure` (new) | What people do in their free time, the chance for each kind of day, the times and the length (§5.4) |
| `needs`, `activities` | Sleeping makes people hungry half as fast (−8 instead of −15) |

`packs/cities` gets one pool (twice the capacity) and four parks for each 1,000 people.

Shifts of the trial. The job number `n` of a place has shift `n` modulo the number of shifts:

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
| Clock | `dayKindOf(day)`. A holiday counts as `weekend`. Opening hours and the bus timetable ask it too, instead of working it out themselves |
| `mobility` | `start(traveller, to, by, companions)`. Companions leave the building with the traveller, are always at the same point, and take seats in the bus together or not at all. `journeyArrived` comes for each of them, for the traveller last |
| `facilities` | `offers(facility, activity)`. Requests to wait in the queue of a full place and to give up. The message `placeFree` for the first one in the queue |
| `economy` | `positionOf` also says which shift |
| `city.now`, `city.citizen` | Who waits; family, friends, company, and today's plan |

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
- A place with staff places opens when the first of them comes in, within its hours. Until then only staff can enter. It then stays
  open until its hours end, also while somebody has lunch.
- **Jobs:** as now, people take a job one after the other, each the nearest one. But as long as some business has a shift without
  anybody, only such businesses count. *Trial: without this, 2 to 5 of the 210 businesses had no staff and
  never opened. With it, all open every day. The longest walk to work is 27 minutes.*

### 5.2 Choosing a place

- People choose among the 12 places that are nearest to where they belong now (home, work or school), by walking time. The list for
  each building is remembered, not saved.
- People go out to eat or shop only if there is time for the way there, 30 minutes, and the way home before the next thing they have
  to do. *Trial: without this rule, 8% of the children came late to school, because a parent went shopping first.*
- If a place is full on arrival, people wait in front of it, first come, first served, for 15 minutes at most. Then they choose
  again, without this place. *Trial: today, for every ten people who get a meal, five or six
  arrivals at a full café are turned away. With the queue, 83 to 90% of those who wait get in. Half of them wait less than 10 minutes.*

### 5.3 Children

- Children are 4 to 10 years old. They go to the same schools as students. Brothers and sisters go to the same school.
- **To school:** the parent whose work starts latest that day takes them. The parent has breakfast at home. All set off together, so
  that they arrive up to 15 minutes before school starts. Then the parent goes to work, or home if there is time.
- **From school:** the parent whose work ends earliest leaves work in time to be there when school ends. Their work is over
  for that day. Until a parent comes, children stay in the school, even if it closes.
- If the school is closed in the morning, they all go home again, and the parent stays there that day.
- Children never leave a building without a grown-up of their family. They eat only at home and at school.
- A parent who is alone at home with a child does not go out, unless there is no food left. *Trial: children are then alone at home
  for less than a minute a day on average, when shifts overlap.*

### 5.4 Free time and shared plans

At 03:00, after planning work and school, everybody except children may plan one outing for the day:

| | From Monday to Friday | On days off |
| --- | --- | --- |
| Chance | 15% | 40% |
| Starts, on a half hour | 17:30 to 19:30 | 10:00 to 17:00 |
| Lasts | 90 minutes | 90 minutes |

1. **Who is free:** somebody without a plan for today, and without work or school from an hour before until an hour after.
2. **What:** one of the activities of `leisure`: the park, swimming, or eating in a café. **Where:** one of the 12 places nearest to home, by chance
   and distance as now.
3. **Who comes:** on days off, in 6 of 10 cases the family, everybody who is free. Otherwise friends: each one who is free says yes
   in 7 of 10 cases. If nobody comes, the person goes alone.
4. **A family** goes there and back together. If the place has no room for all of them, they go home again.
5. **Friends** go on their own and meet there.
6. A plan is dropped if the person cannot set off within 30 minutes after the start. The others still go.

**Friends:** everybody has up to four: people from the same workplace or school, or for retired people from the same
neighbourhood (a square of 400 m).

*Trial, a week with 10,000 people: 9,000 to 10,600 outings. 24 to 32% are with the family, and 7 to 8% alone. Up to 5% end at a
place that is full.*

### 5.5 The page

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

All on the owner's M1 Pro, for all three characters with seed 1. The first five are those of Phase 2. None gets weaker.

| 10,000 people | Limit | *Trial, container* |
| --- | --- | --- |
| Creating the run | 10 s | 0.8 s |
| One day, on average over the week | 30 s | 3 to 3.5 s. Today's city, with the changes of Phase 2 step 6: 8 to 9 s |
| Saving / loading | 1 s / 2 s | not tried |
| Memory after a week | 250 MB | not tried |
| Safari at 600× | at least 570× | not tried |
| **New:** one wake-up of a person with its decision, 95% of all (CS-6) | 0.04 ms | 0.05 to 0.06 ms. Phase 2 without S5: 0.12 to 0.14 ms |

The last one is not safe yet. The container is slower than the M1 Pro, and the trial still looks at all buildings on every arrival, which `offers`
(§4.3) replaces. If it is missed after that, the owner decides.

**Rules for all phases:** works offline, with no new dependency; runs in Safari on an M1 Pro with 16 GB; safe for a child of 8 (nothing frightening
happens to anybody, and small children are always looked after on the way); nothing that nobody uses.

## 8. Risks

| Risk | Answer |
| --- | --- |
| Many rules that act on each other, and golden hashes that change in five steps, can hide a mistake | One set of rules for each step. The checks of §9 look at what people do, not at hashes. They exist from the step that makes them possible, and run in every later step |
| A child is left behind somewhere | An invariant from step 4 on: outside home and school, a child is with a grown-up of the family |
| Somebody of a family is left behind at the café. *This happened once in 210,000 days of the trial: they sat there until it closed* | They go home on their own at the end of the outing if the others are gone. For children, the invariant holds |
| Families need several seats, and the bus is often full | They wait or walk, as everybody does now. *Trial: the latest child came 3 minutes late* |
| The numbers of the trial are for one week and few seeds | Step 6 runs the week in all three cities. Towns run with several seeds in each step |

## 9. Acceptance

"The week" is seven days from Monday, with the holiday on Thursday, 10,000 people and seed 1, in each of the three cities.

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | The week runs without a broken invariant. Everybody is always in exactly one place, and no place holds more people than it can | A3-1, CS-4 |
| 2 | On each of the four school days, every child is at school at 11:00, at least 99% of them are there when it starts, and every student comes. No school has more pupils than seats | A3-1, CS-2 |
| 3 | No child is ever on the way or out without a grown-up of the family, at the same point | CS-9 |
| 4 | 100 people, every hundredth, pass the list below for the week | A3-2, CS-3 |
| 5 | Every business opens on each of its days, and never before staff is inside | |
| 6 | Nobody waits longer than 15 minutes in a queue, and nobody is overtaken | |
| 7 | Everybody who set off for a shared plan is there, was sent home because it was full or closed, or came too late. A family is always together on the way | CS-9 |
| 8 | A test adds a sauna only with data, and people go there | A3-3, CS-8 |
| 9 | At every full hour, at most 1% of all people are awake with a hunger level below 10%. *Trial: 0.5% at most; the hungry mornings of Phase 2 are gone* | |
| 10 | The limits of §7 | A3-1, CS-6 |
| 11 | The same choice gives the same state in Node and Chromium, and after saving and loading in the middle of a way to school, a queue and an outing | |

**The list for a person** (`CITIZEN_SYSTEM.md` §14): sleeps 6 to 10 hours a night; eats at least twice a day; misses work or school at most
once; no way takes more than 90 minutes; is never in a closed place, except as staff or as a child who waits for a parent; is never in two places
or suddenly somewhere else; the family's money equals its postings. *Trial: for sleep and meals, one of 210,000 days failed, for the reason in §8.*
The last item of §14, reacting to a disruption within a minute, belongs to Phase 7. Full buses and closed places are answered at once since Phase 1.

## 10. What the owner decides

1. **S1, shared plans in a simple form.** It changes ADR-028. It becomes ADR-039.
   *Alternative:* the full form with invitations, answers and bookings. It is several times the work, and nothing in this phase shows the difference.
2. **S2, buildings stay data, and the calendar is a list.** It extends the Phase 1 amendment of ADR-017 to Phase 3, and removes the calendar from the
   `environment` domain. Weather still belongs there.
3. **Which buildings come now** (§3): parks and swimming pools. The others come with the phase that uses them.
4. **Saves from Phases 1 and 2 end** (§4.4).

With the yes, the plan is merged and step 1 starts. Changes to these four points, to §3, or to the limits of §7 come back to the owner.

## 11. The steps

Each step is one pull request. All of them go from this plan straight to code. If a step turns out to be unclear, it gets a short plan of its own.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 Days off and shifts** | §5.1. Kernel, `sim-host`, `facilities`, `economy`, `citizens`, `mobility` (timetable). The page says "holiday" | Criterion 5 in a town of each character. The bus, schools and shops on the holiday. An old save is refused with a clear message |
| **2 Free time** | §5.2 without the queue; §5.4 for people who go alone; activities as data; parks and pools; `offers`. ADR-039 is written with S1 to S3 | Criteria 8 and 9 in a town. The time of a decision is measured |
| **3 Queues** | §5.2, the queue. The page shows it | Criterion 6. A closed place sends its queue away. Saving and loading in the middle of a queue |
| **4 Children** | §5.3. `mobility` with companions, first with its own tests: on foot, by bus, a bus with too few seats | Criteria 2 and 3 in a town of each character, with several seeds. A school that is closed in the morning, and one that closes at noon |
| **5 Shared plans** | §5.4 and §5.5 complete | Criterion 7. Saving and loading in the middle of an outing |
| **6 The week** | The test of the week, which replaces the Monday of Phase 2 step 6. The benches for §7. The report of the phase with everything that the owner's rules ask for | All of §9, with the run on the M1 Pro. Then work stops for the owner's and ChatGPT's review |

**Could a second builder help?** Hardly. Steps 1, 2, 4 and 5 change the same file of `citizens`, and each needs the one before. Only step 3 and
the first half of step 4 (journeys with companions) could be built side by side, and the second one merged would have to write
down all golden hashes again. So I recommend one builder for Phase 3. If a second one should start, the static 3D city (Phase 6a) is the better place:
the roadmap allows it beside Phase 3, and it shares almost no code with it. It would need its own phase plan and the owner's yes.
