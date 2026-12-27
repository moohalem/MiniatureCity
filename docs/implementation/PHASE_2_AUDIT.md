# Phase 2 audit: cities with a character

**Status:** Phase 2 is **accepted** by the owner on 2026-12-25, with its known limits. The owner chose "Accept Phase 2" as the answer to "Accept Phase 2 with its known
limits, as ChatGPT now recommends?" ([ChatGPT's review](https://github.com/moohalem/MiniatureCity/pull/63#issuecomment-8061902309)). The tests on macOS were still open then, and passed on 2026-12-26 (§2).
No code of Phase 3 is written before the owner's explicit yes to that phase.

**What is audited:** commit `34e418c3d61521166a072cc5026e36f0e6039343` of `v3-development`, the merge of Phase 2 step 6 (#61). Date: 2026-12-25.

**Who prepared it:** the Builder, who wrote the code. So the Reviewer, who wrote none of it, checked this
document against the code, repeated the main checks, and tried twelve mistakes of their own, which the tests all find
([the review](https://github.com/moohalem/MiniatureCity/pull/63#issuecomment-8061116229)).

**The result in short:** every acceptance criterion of Phase 2 has evidence, and nothing that was agreed is missing. All checks pass again in a fresh
clone. §5 lists what only the owner could judge.

## 1. Where to read

| Question | Document |
| --- | --- |
| What was agreed? | [PHASE_2_PLAN.md](phase-2/PHASE_2_PLAN.md) and ADR-038 in [ARCHITECTURAL_DECISIONS.md](../architecture/ARCHITECTURAL_DECISIONS.md) |
| What was built, with all numbers? | [PHASE_2_REPORT.md](PHASE_2_REPORT.md) |
| Where is the code? | Step 1 #54, step 2 #56, step 3 #57, step 4 #58, step 5 #59, step 6 #61. Each pull request has its review |
| The speed on the M1 Pro | [`2026-12-25-334bd98.json`](../../bench-results/reference-m1pro/2026-12-25-334bd98.json) |

## 2. The checks, repeated

In a fresh clone of `34e418c`, in a cloud container (Intel Xeon, 4 cores, Linux x64) with Node 24.24.0:

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm lint`, `pnpm deps` | Pass; 0 dependency violations |
| `tools/checks` (deliberate violations) | 55 of 55 behave as declared |
| `pnpm test:coverage` | 901 of 901 tests pass, none is skipped. Lines covered: 98.9% |
| `pnpm test:e2e` | 13 of 13, with the six generated worlds equal in Chromium and Node |
| `verify --determinism --city --hours 168 --seed 1`, the district of Phase 1 | Pass. The week ends in `9021e4f2`, as in Phase 1 |
| The same with `--character grid-city --size city --hours 24 --seed 1`, 10,000 people | Pass: twice in one process, in two others, and saved at noon and loaded. It ends in `8aa477ce` |
| The same with `garden-suburb` | Pass. It ends in `59e92a07` |
| `verify --determinism --hours 2`, the toy of Phase 0 | Pass. It ends in `cb2d7b38`, as in the audits before |
| The page with all six cities, until 08:00 | They run, and the page sends no request to any other address |

**On GitHub's machines, for the same commit:**

- The CI run of the merge, [51752902374](https://github.com/moohalem/MiniatureCity/actions/runs/51752902374), is green.
- The nightly run [51752963726](https://github.com/moohalem/MiniatureCity/actions/runs/51752963726), started by hand: five of six jobs are green. The sixth, the long property tests on macOS (ARM), did not run. GitHub had no free machine, and cancelled the job after 15 minutes, twice. The scheduled run [51863589745](https://github.com/moohalem/MiniatureCity/actions/runs/51863589745) of 2026-12-25 had no free machine either. The run [52019488319](https://github.com/moohalem/MiniatureCity/actions/runs/52019488319) of 2026-12-26 got one, and **macOS (ARM) passes**: all 1,053 tests and all 23 long property tests. That run had the newer code `cd58a73`, which holds Phases 3 to 5 and half of Phase 6 too. So it shows that the code works on macOS now, and not that the audited commit alone did.
- Its benchmark runs the final code, unlike the file of the M1 Pro (§3). A day with 10,000 people takes 6.4 to 6.8 s there, creating the run 3.0 to 3.2 s, and all limits are met.

## 3. The criteria

| # | Criterion, shortened | Checked again here | State |
| --- | --- | --- | --- |
| A2-1 | The same choice gives the same world, in Node and Chromium | The golden hashes of the six worlds, and the browser test that compares them | Met |
| A2-2 | 100 seeds for each character pass every check | The tests for streets, lots and buildings, each with seeds 0 to 99. §4 shows that the checks find mistakes | Met |
| A2-3 | The characters are easy to tell apart | The page shows the numbers of the report's table for all six cities. The picture in §5 shows how they look | Met in numbers. **The look is for the owner** |
| A2-4 | A full weekday in each character, and the district is unchanged | Monday in the three towns, also after a save. The district keeps `59587ac4`, `00ebf7ca` and `9021e4f2`, and the Phase 1 save loads. No domain reads `config.city` | Met |
| A2-5 | Speed, saving, loading and memory; no broken invariant | All numbers of the M1 Pro in the report are those of its file. Three Mondays with 10,000 people, with the invariants checked every game hour | Met |
| A2-6 | Creating a run within 10 s with everybody placed; every place has a type, a capacity and an entrance | The same file: 2.4 s at most. The tests for the entrances, the capacities, and a home for everybody | Met |

**Two things to know about the M1 Pro run:**

- Its file is from `334bd98`. After that commit two code files changed: `facilities.ts` keeps a list that was made anew for every decision, and `worker.ts` sets
  how long the page calculates at a time. Both make the city faster, and all state hashes are the same.
- The speed of the page is what two screen recordings by the owner show. The first one missed the target: 304× of 600× for about five seconds. After the change, the second one
  shows 600× throughout, from 04:09 to about 09:57. The recordings are not in the repository.

**Architecture and scope:** ADR-038 is built as accepted. Phase 2 added no package, no domain and no dependency (`pnpm-lock.yaml` is the one of Phase 1), and
`packs/core` did not change. Nothing from the list "Not in Phase 2" was built.

## 4. Would the tests notice a mistake?

I broke the code in thirteen ways, one at a time, and ran the tests of that part. Each time, tests failed that do not only compare a stored hash:

| Step | Broken on purpose | Failing tests besides the stored world hashes |
| --- | --- | --- |
| 1 | Streets of an old town may meet at any angle | 12 |
| 1 | No street is taken away, so everything is a full grid | 6 |
| 1 | The check for crossing streets finds nothing | 1 |
| 2 | The curved streets are straight | 1 |
| 3 | Two squares without a street between them count as two blocks | 6 |
| 3 | The check for lots accepts one that is turned over | 1 |
| 4 | Remembered distances are never forgotten | 1 |
| 4 | Of two equally long ways, the other one is taken | 1 |
| 5 | Two buildings can stand on one lot | 6 |
| 5 | Shops stand anywhere, not on the main street | 13 |
| 5 | Half of the people are missing | 8 |
| 6 | Everybody loses their job when a save is loaded | 1 |
| 6 | Every place takes everybody as a visitor | 25 |

## 5. What the owner and ChatGPT should judge

![Three towns with 1,000 people above, three cities with 10,000 below: grid city, old town, garden suburb](phase-2/six-cities.png)

*Seed 1, Monday shortly after 08:00. Above the towns (700 m, 1,000 people), below the cities (2 km, 10,000), each scaled to the same width. From left to right: grid city,
old town, garden suburb. Blue dots are people on their way, and the red line is the main street with its bus.*

1. **Do the three characters look different enough?** All three have a square outline and one pattern, as agreed.
2. **Families without money for food.** From the third or fourth week on, some families cannot buy food on the day before the wages (report §8). In a town of 1,000 people, it
   happened to 23 to 31 households within 56 days. In the later weeks it is 6 to 10% of the people on that day, and most of them have no meal at all. Nobody dies or gets stuck, but it is wrong for a
   city that should feel alive. The proposal is to accept Phase 2 with it, because the cure changes how people behave, and to cure it in Phase 3.
3. **Hungry mornings.** At 08:00 up to 76 of 10,000 people are very hungry, all of them eating or on the way (report §8). The proposal is the same.
4. **The map of 10,000 people is dense,** and it has no zoom. It is a tool to check the city, and the 3D view comes with Phase 6.
5. **Two changes beyond the plan of step 6,** made to reach 600× on the page (report §7). They change no result, port or data.

## 6. What stays open, and does not block Phase 2

- **Speed of one decision:** 0.16 ms (for 95% of them) in a city of 10,000, measured before the last change. The target of Phase 3 is 0.04 ms.
- **The benchmark with `--expose-gc`** shows a city up to three times slower than it is. The mechanism is not known.
- **The nightly benchmark** compares with nothing, because no baseline is committed (open since Phase 1).
- **The automatic tests run generated cities for one day only.** The Reviewer ran a week with 10,000 people in all three cities for this audit, without a broken invariant. The
  district runs a week on every pull request.
- **Safari** is not part of the automatic tests. Only the owner's own runs cover it.
- **Terrain, rivers and bridges** belong to 3.0 but have no phase yet.

## 7. How to check it yourself

```bash
git clone https://github.com/moohalem/MiniatureCity.git && cd MiniatureCity
git checkout 34e418c
pnpm install --frozen-lockfile && pnpm build
pnpm test:coverage && pnpm test:e2e
node apps/headless/dist/src/main.js run --city --seed 1 --character old-town --size city --hours 24 --invariants 60   # ends in fcc8eed4
pnpm --filter @cityscape/web exec vite                                                                      # the page
```

## 8. After the owner's yes

The owner accepted the points of §5 as they are proposed there, so the families without money for food and the hungry mornings are work for Phase 3. The owner decided on
2026-12-25 to merge this pull request before the macOS job has run ("yes, then merge it now"). The job ran on 2026-12-26 and passed (§2). The roadmap cuts a tag at each milestone, which only the
owner can create.
