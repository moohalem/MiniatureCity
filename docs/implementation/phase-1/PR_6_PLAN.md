# PR 6 implementation plan: the first citizens (M4)

**Status:** approved. The plan was merged in #34, and the owner gave the go for the code on 2026-12-24.

**Spec:** PHASE_1_PLAN M4 and PR table row 6; PHASE_1_ARCHITECTURE §5.1 and §5.2; ADR-033 (Phase 1 rule).

## 1. Goal

One hundred people live in the district. Each has a household and a home, every adult has a job, and every
student has a school place. At the start of a run they are all at home. They do not move or decide anything
yet: needs and daily plans come in PR 8.

## 2. The data

A new section `households` in `packs/core` (version `0.4.0`): kinds of household, and how many of each.

| `id` | `count` | `members` | `savings` each |
| --- | --- | --- | --- |
| `family-of-4` | 10 | 2 adults, 2 students | 600.00 |
| `family-of-3` | 10 | 2 adults, 1 student | 500.00 |
| `couple` | 7 | 2 adults | 400.00 |
| `retired-couple` | 3 | 2 retirees | 8,000.00 |
| `single` | 6 | 1 adult | 250.00 |
| `retiree` | 4 | 1 retiree | 4,000.00 |

```jsonc
{ "id": "family-of-3", "count": 10, "members": ["adult", "adult", "student"], "savings": 50000 }
```

- **In total:** 40 households and 100 people, of whom 60 are adults, 30 students and 10 retirees. The district
  has 126 places in homes, 62 jobs and 40 school seats.
- **A life stage** (`adult`, `student` or `retiree`) is all that is stored about a person. Students are 11 or
  older, so nobody needs to be taken to school. An age or a name would have no use yet.
- **Every adult works.** Retirees have no income, so they live on their savings, which last about a year at
  80.00 per person and week (PR 5).
- **Refused by the schema:** a repeated `id`, a count below 1, a household without members, an unknown life
  stage, and savings that are not a safe integer of at least 0.

## 3. The domain: `packages/citizens`

**State.** Two tables whose rows are never freed:

| Table | One row per | Columns |
| --- | --- | --- |
| `household` | household | `home`, the facility they live in |
| `citizen` | person | `household`, `stage`, and `school`, the facility where they have a seat, or none |

A person's job stays in `economy` (`positionOf`), and the household's money too, so nothing is stored twice.

**Creating the people** happens once, in `init`, in the order of the data:

1. **Home.** The homes take turns: each household moves into the next home, in world order, that has room for
   all of it. Filling one home after the other would leave the houses almost empty.
2. **Account.** `economy.openHousehold` with the savings.
3. **School.** Each student gets a seat in the nearest school that has one left.
4. **Job.** Each adult is hired by the nearest business that still has a vacancy: citizens ask
   `economy.hire`, and try the next one after `noVacancy`.
5. **At home.** Everybody enters their home through `facilities.requestEntry`, for the activity `sleep`.

- **Nearest** is the straight line between the first entrances, and a tie goes to the lower facility index.
  Walking distances need the routes of PR 7, and choosing by them would shorten all ways to work together by
  only 3%.
- **No randomness.** The same pack gives the same people for every seed. The seed starts to matter with the
  decisions of PR 9.
- **If somebody does not fit** (no home with room, no seat or no job), the run does not start, and the error
  names the household. The numbers in the pack are wrong then, and a run with homeless people would hide it.

With the data above, a trial calculation outside the repository gives every home 5 to 13 people. On foot, the
longest way to work is 1.65 km and the median 0.66 km. The two jobs left over are in the east office.

**Requires** `facilities` and `economy`. It has no events, commands, messages or ports yet.

**Invariants.** No home has more people than places, no school has more students than seats, and no row was
ever freed.

## 4. The host and the tests of PR 4 and PR 5

- `createCityModules()` returns `[facilities, economy, citizens]`, and `corePackSchema` gains `households`.
- The scripted tests of PR 4 and PR 5 keep running with `facilities` and `economy` only, because there the
  script plays the people. `city-support.ts` names those two domains itself.

## 5. Tests

1. **Schema** (`packages/citizens/test`): each refusal of §2.
2. **The real district** (`packages/sim-host/test`, real host, full audit):
   - 40 households and 100 people, as in the table of §2;
   - everybody is inside their own home, and no home is over its capacity;
   - every student, and nobody else, has a seat; every adult, and nobody else, has a job;
   - every balance equals the savings in the data.
3. **Choosing** on small edited packs: homes take turns and skip a home without room; the nearest school and
   job win, then the next one when it is full; a tie goes to the lower index.
4. **Refusals:** too few homes, seats or jobs each stop the run at the start, with the household in the error.
5. **Determinism:** two runs give the same state hash, and so do Node and Chromium. The existing browser test
   that compares the world hash now runs the city's domains and compares the state hash as well.
6. **A week with payday:** every adult's household is paid, and invariants hold every minute.
7. **Save, load and continue** gives the same minute hashes as an uninterrupted run.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 6. Corrections to the approved docs

Made in the same PR as this plan:

| Was | Now | Why |
| --- | --- | --- |
| Homes in index order, with random tie-breaks for homes and jobs | Homes take turns, no randomness | The rules above leave no ties to break, and the same people in every run make failures easier to compare |

## 7. Known limits

- **Early households choose first,** so later ones have longer ways to work. This is useful here: those are the
  trips for which the bus will be worth taking.
- **Retirees run out of savings after about a year.** Phase 1 runs are a week long. A pension is a question for
  the full economy phase.

## 8. Not included

Needs, supplies and daily plans (PR 8); working hours, which the PR 8 plan must define; decisions and leaving
home (PR 9); names, ages, traits and friendships; children under 11; losing or changing a job; showing anybody
on screen (PR 12 and PR 13).
