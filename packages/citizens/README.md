# @cityscape/citizens

L2 domain for people (PHASE_1_ARCHITECTURE.md §5.2, §6). When a run starts, every household gets a home and its
savings, every student a school seat and every adult a job. Then they live: they plan the day at 03:00, go to work
and school, eat when they are hungry, buy groceries, relax at home and sleep.

| File | Contents |
| --- | --- |
| `households.ts` | The schema of the `households` section of `packs/core`: kinds of household, and how many of each |
| `day.ts` | The schemas of `needs`, `activities` and `dayTemplates`, and the plan of a day |
| `hunger.ts` | The level of a need at some time, and when it reaches a limit |
| `choice.ts` | The schemas of `portions` and `choice`, and the choice of a place for a meal or groceries |
| `ports.ts` | What others may ask: how many citizens there are, and how one of them is doing |
| `citizens.ts` | The domain: the tables, the creation of the people, and their life: `decide`, `arrive` and `setWake` |

Things to know:

- **Order matters.** Households choose in the order of the data, so earlier ones get nearer schools and jobs.
- **`config.domains.citizens.householdLists`** says how many times the household list is used, one after the other. Without it,
  once. 0 means that nobody lives in the city.
- **Every shift gets somebody first.** As long as a business has a shift without anybody, only such businesses count, because
  a place without staff does not open.
- **People work on the days of their shift.** Weekend shifts are also for holidays. A late shift does not change when they get up.
- **Homes take turns:** each household moves into the next home, in world order, that has room for all of it.
- **Nearest** is a straight line between the first entrances. Ties go to the lower facility index.
- **The people are not random:** the same pack gives the same people for every seed. Their daily plans depend on it.
- **One wake-up each.** After every change, a citizen's only event is set to the first thing that happens next.
- **Hunger is calculated, not updated.** The table holds its level at `since`, when the current activity began.
- **`decide` is the only place** that says what comes next. It either starts an activity that lasts, or a journey.
- **They take the bus** if it is faster than walking the whole way. If it is full, they compare again from the stop.
  The activity is `walk` during the whole journey, also while they wait and ride.
- **The base** is work or school during its hours, the walk there included, and home otherwise. People eat their own
  food there. Everywhere else they are visitors and pay on entry.
- **If somebody does not fit,** the run does not start, and the error names the household.
- **Stored elsewhere:** jobs and money in `economy`, and who is inside a building in `facilities`.

The tests with the real host are in `packages/sim-host/test`, in `citizens.test.ts`, `daily-life.test.ts` and
`living-day.test.ts`, because a domain may not import `sim-host`.
