# @cityscape/citizens

L2 domain for people (PHASE_1_ARCHITECTURE.md §5.2). For now it only creates them: when a run starts, every
household gets a home and its savings, every student a school seat and every adult a job, and everybody is at
home. Needs and daily plans follow in PR 8, and decisions in PR 9.

| File | Contents |
| --- | --- |
| `households.ts` | The schema of the `households` section of `packs/core`: kinds of household, and how many of each |
| `citizens.ts` | The domain: the `household` and `citizen` tables, and the creation of the people |

Things to know:

- **Order matters.** Households choose in the order of the data, so earlier ones get nearer schools and jobs.
- **Homes take turns:** each household moves into the next home, in world order, that has room for all of it.
- **Nearest** is a straight line between the first entrances. Ties go to the lower facility index.
- **Nothing is random.** The same pack gives the same people for every seed.
- **If somebody does not fit,** the run does not start, and the error names the household.
- **Stored elsewhere:** jobs and money in `economy`, and who is inside a building in `facilities`.

The tests with the real host are in `packages/sim-host/test/citizens.test.ts`, because a domain may not import
`sim-host`.
