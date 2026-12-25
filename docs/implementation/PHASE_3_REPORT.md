# Phase 3 report: families, friends and free time

**Status:** all six steps are built, and every criterion of the plan is met, criterion 11 for the generated cities only partly (§4). All speed limits hold on the owner's M1 Pro,
and the page holds 600× in Safari (§6). **The owner accepted the phase on 2026-12-25, with the exceptions in §13,** after ChatGPT's
[review](https://github.com/moohalem/MiniatureCity/pull/70#issuecomment-8069162318). No work on Phase 4 code has started.

Steps are called "Phase 3 step 1" to "step 6" here. Each was one pull request: #64, #65, #66, #68, #69 and #70.
"Container" is a shared cloud machine (Intel Xeon at 2.80 GHz, 4 cores, Node 24.24.0). Its numbers only inform.
"The week" is seven days from Monday, with the holiday on Thursday, 10,000 people and seed 1, in each of the three cities.

## 1. The objectives

| Objective | Result |
| --- | --- |
| Small children live in the city and are taken to school by a parent | Done. 1,500 of 10,000 people are from 4 to 10 years old. In the week, at most one of 1,500 is late on any day |
| Friends meet, and families go out together | Done. About 26,000 times in a week, somebody plans to go out together with others, and 99.6% of them do |
| Shops open when their staff arrives, and a full place has a queue | Done. All 210 businesses open on each of their days. 82 to 92% of those who wait get in |
| Days off and holidays | Done. On a holiday, there is no school, and shops, buses and shifts are those of a weekend |
| The page shows who is with whom, and what somebody has planned | Done |
| Speed for 10,000 people | Done. All limits hold on the M1 Pro, and Safari holds 600× (§6) |

To see it: `pnpm install`, then `pnpm --filter @cityscape/web exec vite`. Choose a city, enter a person number, and click the buttons of the family.

## 2. The architecture: approved and built

The approved one is ADR-039, with [PHASE_3_PLAN.md](phase-3/PHASE_3_PLAN.md).

| Approved | Built |
| --- | --- |
| No new domain and no new package | As approved. There is no new dependency either |
| `citizens` has all shared plans, of three fixed kinds, settled at 03:00 (S1) | `planOuting` and `planSchool` in `citizens`. There are no invitations and no answers |
| Buildings stay data, and the calendar is a list of days (S2) | `facilityTypes` and `calendar` in `packs/core`. A sauna needs only data (criterion 8) |
| Friendships follow from the city, and are not saved (S3) | `friendsOf`: neighbours in a circle of one workplace, school or neighbourhood |
| Several people make one journey, and go in as a whole or not at all | `start` and `enter` in `mobility`, and `requestEntry` in `facilities`, take companions |
| Saves of Phases 1 and 2 end | They are refused with a message that says why |

**Smaller than the plan:** nothing. **Different in detail:** see §7.

## 3. The scope: planned and delivered

| Step | Planned | Delivered |
| --- | --- | --- |
| 1 Days off and shifts (#64) | Holidays, shifts, a place opens with its staff | As planned |
| 2 Free time (#65) | Outings alone, parks and pools, activities as data, the 12 nearest places | As planned |
| 3 Queues (#66) | At most 15 minutes, first come, first served | As planned |
| 4 Children (#68) | The way to school and home, never alone | As planned. Families with small children choose their home and jobs first, which the plan did not have (§7) |
| 5 Shared plans (#69) | Families and friends | As planned |
| 6 The week (#70) | The test of the week, the benches, this report | As planned |

Nothing from another phase was built: no invitations, preferences, weather, cars or events.

## 4. The acceptance criteria

All tests named here run on every pull request. `week.test.ts` (in `packages/sim-host/test`) looks at all 10,000 people of each city, every minute for a week, and checks the
invariants every game hour.

| # | Criterion, shortened | Evidence | State |
| --- | --- | --- | --- |
| 1 | No broken invariant, everybody in exactly one place, no place too full | `week.test.ts`, "10,000 people live a week". The invariants of `facilities` and `mobility` count the people | Met |
| 2 | On each school day, all children at school at 11:00, 99% when it starts, every student, no school too full | The same test: all 3,000 pupils at 11:00. When school starts, at least 1,499 of 1,500 children | Met |
| 3 | No child on the way or out without a grown-up of the family, or at home without a parent | The same test, at home every five minutes. Elsewhere, an invariant. Also `children.test.ts`, and `outings.test.ts` with 60 small districts | Met |
| 4 | 100 people pass the list below | The same test, for every hundredth person | Met |
| 5 | Every business opens on its days, never before staff is inside | The same test, and `town-life.test.ts` | Met |
| 6 | Nobody waits longer than 15 minutes, nobody is overtaken | The same test, every queue every minute, and `queues.test.ts` | Met |
| 7 | Shared plans: there, sent home, or too late. A family goes in as a whole or not at all | The same test, and `outings.test.ts`: exactly enough places, one too few, money for one too few, closed, closing while they are inside | Met |
| 8 | A sauna only with data | `free-time.test.ts`, "a sauna is only data, and people go there" | Met |
| 9 | At every full hour, at most 1% awake with a hunger level below 10% | The week: at most 8 of 10,000 (0.08%) | Met |
| 10 | The limits of §7 of the plan | §6.1: the owner's run on the M1 Pro, all 33 limits of the benchmark pass. For Safari, what the owner saw, without a recording | Met |
| 11 | The same state in Node and Chromium, and after saving in the middle | `pnpm test:e2e`: four days of the district with its holiday, equal after every minute. Saves on the way to school (`children.test.ts`), in a queue (`queues.test.ts`) and in an outing (`outings.test.ts`) | Met for the district. For the generated cities, only partly: between Node and Chromium they are compared as they are built, not as people live in them |
| 12 | A town lives for 56 days, and everybody eats twice on every day | `free-time.test.ts`, "everybody eats at least twice on each of 56 days", for an old town. By hand for the two other characters, and by the Reviewer for nine towns | Met |

**The list for a person.** All 100 people of each city pass it, 300 in all:

| Item | Allowed | Found |
| --- | --- | --- |
| Sleep in a night | 6 to 10 hours | 6.8 to 9.9 hours |
| Meals in a day | at least 2 | at least 2. The test looks at all 1,500 small children too |
| Work or school missed in the week | at most once | never |
| The longest way | 90 minutes | 37 minutes |
| In a closed place, except staff and children who wait | never | never |
| In two places, or suddenly somewhere else | never | never. Nobody moves faster than a bus |
| The money of the family equals its postings | always | always, by an invariant for every family |

**The week in numbers:**

| | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| People in a plan with others | 25,726 | 25,495 | 25,858 |
| of them there together | 25,633 | 25,391 | 25,757 |
| sent home with the family, because it was full or closed | 73 | 101 | 79 |
| too late, or a friend who could not come | 20 | 3 | 22 |
| Waited in a queue and got in | 3,790 (82%) | 4,369 (89%) | 3,403 (92%) |
| State after Monday | `3091fcf2` | `19491ca2` | `ada1ad55` |
| State after the week | `3d1ab2dd` | `9fe80854` | `7290ce16` |

## 5. The tests

| Check, on Linux in the container | Result |
| --- | --- |
| `pnpm build`, `pnpm lint`, `pnpm deps` | Pass, with no dependency violation |
| `tools/checks` (deliberate violations) | 55 of 55 behave as declared |
| `pnpm test:coverage` | 963 of 963 tests pass. Lines covered: 99.1% |
| `pnpm test:week`: 10,000 people for a week in each of the three cities | 3 of 3. It is a run of its own, because coverage makes it three times slower |
| `pnpm test:e2e` in Chromium | 13 of 13 |
| `verify --determinism --city --hours 168 --seed 1` | Pass: twice in one process, in two others, and saved and loaded. The week ends in `45046702` |
| Deliberate mistakes | `week.test.ts` alone, without its golden hashes, finds 4 of 6: a parent who leaves a child alone, a family that is split, a longer wait, and a place that opens without staff. The other two (another choice of place, and a family that cannot pay) break none of the criteria in the week, and `outings.test.ts` finds the second one. Steps 4 and 5 did the same for their rules (#68, #69) |

No test is skipped. Safari is not part of the automatic tests. The long tests on macOS are part of the nightly run, and its result goes into the [audit of Phase 2](PHASE_2_AUDIT.md) §2.

**Looked at by hand or by the Reviewer, beyond the tests:** 1,200 towns are created (seeds 1 to 400 of each character). 15 cities of 10,000 lived for 28 days, with one child alone at home for
a few minutes. That is fixed, and in nine cities for 28 days after the fix there is no such case.

## 6. The numbers

Each city runs once, in a fresh process, as on the page. The times for a wake-up and for planning come from all wake-ups of the week, about 600,000.

### 6.1 Results

| For grid city / old town / garden suburb, 10,000 people | Limit | Container | M1 Pro |
| --- | --- | --- | --- |
| Creating the run | 10 s | 1.3 / 1.4 / 1.4 s | 0.8 / 0.8 / 0.8 s |
| One day, on average over the week | 10 s | 2.5 / 2.6 / 2.5 s | 1.2 / 1.2 / 1.2 s |
| Saving after it (6.5 to 6.7 MB) | 1 s | 0.06 / 0.06 / 0.06 s | 0.04 / 0.04 / 0.04 s |
| Loading it | 2 s | 0.14 / 0.18 / 0.17 s | 0.09 / 0.11 / 0.10 s |
| Memory after it | 250 MB | 64 / 93 / 70 MB | 64 / 93 / 70 MB |
| One person, in all tables | 0.8 KB | 0.18 KB | 0.18 KB |
| **One wake-up with its decision, 95% of all** | 0.04 ms | **0.048 / 0.050 / 0.048 ms, above the limit here** | **0.021 / 0.021 / 0.021 ms** |
| **Planning the day, 95% of all** | 0.05 ms | 0.037 / 0.048 / **0.052 ms, above the limit here** | **0.015 / 0.017 / 0.019 ms** |
| Page at 600× | 570× | 600×, with one dip to 553× at 03:00 (Chromium) | 600× all the time (Safari, garden suburb) |

- **The M1 Pro decides, and all limits hold there.** The file is [2026-12-25-b844b76.json](../../bench-results/reference-m1pro/2026-12-25-b844b76.json). Its cities end in the same state as on Linux.
- **The two times above their limit** are from the slower machine. On the M1 Pro, one wake-up takes about half of its limit, and planning the day less than half.
- **Safari** is what the owner saw on the M1 Pro: "Achieved is 600x all the time". There is no recording.
- **The dip at 03:00** is when all 10,000 people plan their day at once. In Phase 2 the slowest hour was 07:00 to 08:00, and that one now holds 600×.
- **Compared with Phase 2,** a day is faster although people do more: people look at the 12 nearest places instead of all, and the week was measured in a fresh process.

**50,000 people, for information.** No city of the data packs has that size, so the bench makes an old town of 4.5 km. In the container, creating it takes 35 s, and a day takes **523 s**. On the M1 Pro, it is 21 s and **237 s**. The
reason is the memory for walking distances, which may use 64 MiB: with 1 GiB, the same day takes 71 s and ends in the same state. The trial of the plan had 177 s and 40 s, and nobody looked
for the reason of the difference. The limit for 50,000 people belongs to Phase 9 (gate G8).

### 6.2 What the owner ran

The steps as they were asked for. On the M1 Pro, on mains power, in a fresh clone of the commit that the pull request names, with other programs closed:

1. `pnpm install --frozen-lockfile`, then `pnpm bench:reference`. It writes one file to `bench-results/reference-m1pro/` and prints PASS or FAIL for each limit. Please attach the
   file to the pull request. It takes some minutes, and most of them are the day with 50,000 people.
2. `pnpm --filter @cityscape/web exec vite`, and open in Safari the address that it prints, followed by `/?character=garden-suburb&size=city&seed=1`. Choose 600× and watch
   "achieved" for one day, above all from 03:00 to 04:00 and from 07:00 to 09:00. It should not go below 570×. A screen recording is enough.

## 7. Deviations from the plan

All are corrections of a rule in §5 of the plan, which the Builder may make. None changes §3, §7 or §10 of the plan.

| What | Why |
| --- | --- |
| Families with small children choose their home, school and jobs first | Otherwise, about 2% of the towns could not be created. The last jobs all had the same shift, which two parents cannot both have (found in the review of step 4) |
| A parent goes out with friends or alone only if they are back before the other one can leave for work, with both ways counted | The hour of §5.4 is not enough if both ways are long (found in the review of step 5) |
| They go out to eat or shop only if they are back before the other parent leaves, also while a child is still on the way home | A child who came home a little later could be alone. The Planner saw it with cars in throwaway code. The rule has no test of its own |
| For groceries, people choose among the 12 nearest shops that are open, not among the open ones of the 12 nearest | In a garden suburb, a child had no food for a day and a half although the family had money. All 12 shops nearest to them were closed when a parent could go (found in the review of step 5) |
| Somebody who stands at their own door counts as being at home | A parent left while the other one was still at the door with the child |
| `outing` stores who planned it (`host`), instead of whether all go together | It says both, and the page can show who comes |
| A free place is announced with one message for all who wait, instead of one for each | The kernel allows a chain of 8 messages at most, and a café can lose more guests than that at once |
| The limits for a town and a city are measured in a process of their own for each | §7 of the plan says so for the cities. It is the same for the towns, so that no bench disturbs them |

## 8. Known limits

- **Money still runs out for some, much later than in Phase 2.** Retired people have no income, and have no money for food after 20 to 22 weeks. In one old town of 1,000, a family of four with a small child had
  no food for one day after 15 weeks: 5 days of one person of 112,000. In Phase 2, 309 to 438 such days came within 8 weeks, and now there are none in the first 8. A cure would fit
  Phase 8, the economy.
- **Some cities have more late children.** In the garden suburb of 10,000 with seed 4, 0.9% of the arrivals at school are late on average over four weeks, the last one by 45 minutes. The limit of 1% is for each day, and this city misses it on 5 of 19 school days, with at most 1.3%. The criterion asks for seed 1, which meets it. All other cities tried have at most 0.2% on average.
- **In a queue,** 82 to 92% get in, and 73 to 86% did in step 3, before there were outings with others. The plan's trial had 88 to 95%.
- **A family goes home if its café is full.** It does not look for another one, as agreed (§5.4). About 1% of the families are sent home.
- **While one parent works, the other one cannot go shopping,** because a small child is not left alone, and is not taken along. A family can get its groceries a day later than it wants to, and nearly always still has a meal for everybody.
- **Very rarely, a small child eats nothing until the evening.** In nine cities of 10,000 for 28 days, the Reviewer found three children, each on one Friday (grid city, seed 4 and seed 7). The food at home was used up while the parents were at work, and there was money. That is 3 of 378,000 days of one child.
- **Friends never change,** and nobody chooses an activity because they like it, as agreed (S3, S4).
- **Every calendar year is the same:** four holidays, each on a Thursday.
- The known limits of Phase 2 about the outline of cities, the single bus route and the map without a zoom are still there. Its hungry mornings and its families without food are solved for the first 8 weeks.

## 9. Technical debt

- Three rules have no test that fails without them, because their case hardly ever happens. Two say that a small child joins an outing only if a parent does, when it is planned and at the door; the invariant for
  children stops the run if that fails. The third is the one for shopping in §7.
- `citizens.ts` has grown to almost 800 lines. It holds the decisions of people in one place, but it should be divided before the next large addition.
- The nightly benchmark still compares with no baseline.
- The memory for walking distances is too small for 50,000 people (§6.1).

## 10. Deferred work

- Friendships that grow and fade, invitations, bookings and meeting points: a later phase, if something needs them (S1, S3).
- Parks and pools are the only new kinds of places. Cinemas, stadiums and others come with the phase that uses them.
- Reacting to a disruption within a minute (`CITIZEN_SYSTEM.md` §14): Phase 7.

## 11. The owner's rules for all phases

| Rule | Evidence |
| --- | --- |
| Works offline | No new request and no new dependency. The data packs are part of the built page |
| Safari on an M1 Pro with 16 GB | 600× in Safari, and all limits hold (§6.1). The memory of the city is 93 MB at most |
| Safe for a child of 8 | Small children are never alone, and nothing frightening happens to anybody. In two rare cases a child misses meals (§8): one day in a family without money after 15 weeks, and three Fridays until the evening. The page has no text from outside, no links and no accounts |
| No unnecessary complexity | No new package or domain. The plan's simple forms S1 to S5 are built, and nothing more |
| What worked still works | All tests of the phases before run. Where life in the city changed, they were adapted, and each pull request says which |

## 12. What it means for later phases

| Phase | Takes from Phase 3 |
| --- | --- |
| 4 Cars | Journeys of several people, shifts that spread the rush hour, and the way to school. The remembered distances must be dropped once a street can change |
| 5 Public transport | Families who board together or not at all |
| 6a Static 3D city | Parks and pools as building types |
| 7 Events | Queues, and outings as the way to go to an event with friends |
| 8 Economy | Shifts, businesses that need staff, and the income that retired people do not have |
| 9 Large cities | The 50,000-person bench, and the memory for walking distances |

## 13. What the owner and ChatGPT should judge

This report is also the audit of Phase 3, so there is no second document. The owner accepted Phase 3 on 2026-12-25 with these points as exceptions
("Accept Phase 3 with its documented exceptions?"). They are accepted, not fulfilled. The 600× in Safari is one more: the owner saw it, and there is no recording.

1. **Retired people have no money for food after 20 to 22 weeks,** and rarely a family has none (§8). Nobody dies or gets stuck. The proposal is to cure it in Phase 8, the economy, because it needs an income for
   retired people. The first 8 weeks, which the plan asks for, are fine.
2. **Very rarely, a small child eats nothing until the evening** (§8): 3 of 378,000 days of one child. The proposal is to add no further rule for it.
3. **Late children in some cities** (§8): the garden suburb with seed 4 misses the limit of 1% on 5 of 19 school days, with at most 1.3%. Seed 1, for which the criterion is written, meets it.
4. **Criterion 11 is only partly met for generated cities** (§4). People living in them are not compared between Node and Chromium. The same code is compared in the district, and the three cities end in the same state
   on Linux and on the M1 Pro, both with Node.
5. **The corrections of rules** (§7). The Builder and the Reviewer hold that none changes the architecture, the scope or a limit.
6. **Does the city feel alive?** Only a person can judge that. On the page, choose a city, enter a person number, and follow a family for a day (§1).

For Phase 4, ChatGPT asks that delays in traffic are considered in the rules that keep small children from being alone. No Phase 4 code starts before the owner's explicit yes.
