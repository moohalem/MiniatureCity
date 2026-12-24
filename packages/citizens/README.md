# @cityscape/citizens

L2 domain for people (PHASE_1_ARCHITECTURE.md §5.2, §6). When a run starts, every household gets a home and its
savings, every student a school seat and every adult a job. Then they live, for now at home: they plan the day at
03:00, get up, relax, eat when they are hungry, and go to bed. Going out and choosing follow in PR 9.

| File | Contents |
| --- | --- |
| `households.ts` | The schema of the `households` section of `packs/core`: kinds of household, and how many of each |
| `day.ts` | The schemas of `needs`, `activities` and `dayTemplates`, and the plan of a day |
| `hunger.ts` | The level of a need at some time, and when it reaches a limit |
| `citizens.ts` | The domain: the `household` and `citizen` tables, the creation of the people, and their wake-ups |

Things to know:

- **Order matters.** Households choose in the order of the data, so earlier ones get nearer schools and jobs.
- **Homes take turns:** each household moves into the next home, in world order, that has room for all of it.
- **Nearest** is a straight line between the first entrances. Ties go to the lower facility index.
- **The people are not random:** the same pack gives the same people for every seed. Their daily plans depend on it.
- **One wake-up each.** After every change, a citizen's only event is set to the first thing that happens next.
- **Hunger is calculated, not updated.** The table holds its level at `since`, when the current activity began.
- **If somebody does not fit,** the run does not start, and the error names the household.
- **Stored elsewhere:** jobs and money in `economy`, and who is inside a building in `facilities`.

The tests with the real host are in `packages/sim-host/test/citizens.test.ts` and `daily-life.test.ts`, because a
domain may not import `sim-host`.
