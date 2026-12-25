# Phase 2 report: cities with a character

**Status:** in review. The code of all six steps is written. Open: the run on the owner's M1 Pro (§6), which decides about the
speed limits of A2-5 and A2-6. After that comes the audit by the owner. No work on the code of Phase 3 has started.

Steps are called "Phase 2 step 1" to "step 6" here. Each was one pull request: #54, #56, #57, #58, #59, and the one with this report.
"Container" is a shared cloud machine (Intel Xeon at 2.80 GHz, 4 cores, Node 24.24.0). Its numbers only inform.

## 1. The objectives

| Objective | Result |
| --- | --- |
| Choose a character and a seed, and get a coherent city with its own identity | Done. There are three characters: grid city, old town and garden suburb, in two sizes: 700 m with 1,000 people, and 2 km with 10,000 |
| Not every city is a grid | Done. Straight, irregular and curved streets, with different blocks, homes and main streets (§4, A2-3) |
| The generator stays small and deterministic | Done. One idea: every city is a bent chessboard. All of it is inside `worldgen`, and golden hashes protect it |
| People live in it as in the district of Phase 1 | Done, without a change to how they decide |
| 10,000 people within the speed limits | Met in the container. **Open** on the M1 Pro |

To see it: `pnpm install`, then `pnpm --filter @cityscape/web exec vite`, and choose a city in the form at the top of the page.

## 2. The architecture: approved and built

The approved one is ADR-038, with [PHASE_2_PLAN.md](phase-2/PHASE_2_PLAN.md).

| Approved | Built |
| --- | --- |
| A city is a bent chessboard of whole blocks | `worldgen`: `board.ts` and `city.ts`. A pattern is one function that moves the points of the board |
| Its identity is character, size, seed and generator version, in the config | `config.city`. A save from another generator version is refused, and the message names both versions. The version is 3 now |
| One network for people on foot, which is no road model (S1) | The nodes and edges of `world`, along the middle of the streets |
| Lots with a block number, no separate blocks or land use (S2) | `lots` in `world` |
| Exact walking distances in a memory with a limit (S3) | `route.ts` in `mobility`: at most 64 MiB for each simulation, never saved |
| The domains cannot tell a generated city from the district | They read the same `WorldView`, and no domain reads `config.city` |
| The characters are data | `packs/cities`. `packs/core` did not change, so the district and Phase 1 saves stay valid |

There is no new package, no new domain and no new dependency. Nothing in ADR-038 had to change.

## 3. The scope: planned and delivered

| Step | Planned | Delivered |
| --- | --- | --- |
| 1 Streets (#54) | Two patterns, the checks, the measurements, a form on the page | As planned |
| 2 Curved streets (#56) | A third character | As planned |
| 3 Lots (#57) | Lots with their block | As planned |
| 4 Remembered distances (#58) | The same routes, much faster | As planned |
| 5 Buildings and people (#59) | Homes, businesses, schools, one bus, 1,000 people | As planned. 10,000 people could already be placed, but slowly |
| 6 Ten thousand people | Speed, the limits, this report | Three searches made faster, the fixed parts of the map drawn once, the benches with their limits, a Monday with 10,000 people on every pull request |

## 4. The acceptance criteria

All tests named here run on every pull request.

| # | Criterion | Evidence | State |
| --- | --- | --- | --- |
| A2-1 | The same choice gives the same world, in Node and Chromium | `packages/worldgen/test/city.test.ts`: "keeps its golden hash, and another seed gives another city", for all six cities. `pnpm test:e2e` compares the world hashes of the six cities between Chromium and Node | Proven |
| A2-2 | 100 seeds for each character pass every check | `city.test.ts`: "passes the checks for 100 seeds, with the size and the junctions of its character". `buildings.test.ts`: "are those of the plan for 100 seeds, each alone on its lot". Broken examples show that the checks find crossings without a junction, overlapping streets, sharp corners, dead ends and folded lots | Proven |
| A2-3 | The characters are easy to tell apart, on the map and in numbers | The table below, which the page shows too. `apps/web/e2e/app.spec.ts`: "the form opens a generated city, and the address keeps the choice". Whether they *look* different is for the owner to judge | Numbers proven, look for the owner |
| A2-4 | A full weekday in each character, and the district still passes | `packages/sim-host/test/town-life.test.ts`: Monday in the town of each character, also after a save on the way to work. The district keeps world `59587ac4`, day `00ebf7ca` and week `9021e4f2`. A save made by the Phase 1 code loads and ends its day in `00ebf7ca` (`generated-city.test.ts`) | Proven |
| A2-5 | A day within 3 s with 1,000 people and 30 s with 10,000; saving 1 s, loading 2 s, memory 250 MB; no broken invariant | Invariants: `apps/headless/test/cli.test.ts`, "runs a Monday of a city of 10,000 people of each character", checks them every game hour. Speed and memory: §6 | Invariants proven. **Speed and memory open** until the run on the M1 Pro; met in the container |
| A2-6 | Creating a run with 10,000 people within 10 s, everybody placed; WG-4 | WG-4: `buildings.test.ts`, "have their entrance at the nearest point of the street", and the counts for 100 seeds; `createWorld` refuses a wrong type, entrance or capacity. Everybody has a home, and work or a school if they need it: a run does not start otherwise, and `town-life.test.ts` looks at each person. Speed: §6 | Facilities and placing proven. **Speed open** until the run on the M1 Pro; met in the container |

**The six cities with seed 1:**

| | Blocks | Average block | Streets | Junctions with four ways | Buildings | Beds in apartments | Businesses on the main street |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Grid city, 1,000 people | 47 | 1.0 ha | 11.0 km | 89% | 146 | 80% | 58% |
| Old town, 1,000 | 62 | 0.8 ha | 13.3 km | 41% | 184 | 60% | 37% |
| Garden suburb, 1,000 | 42 | 1.2 ha | 11.6 km | 40% | 261 | 21% | 58% |
| Grid city, 10,000 | 382 | 1.0 ha | 82.2 km | 90% | 1,460 | 80% | 60% |
| Old town, 10,000 | 452 | 0.9 ha | 91.9 km | 40% | 1,845 | 60% | 30% |
| Garden suburb, 10,000 | 310 | 1.3 ha | 82.0 km | 40% | 2,615 | 20% | 60% |

**Golden hashes with seed 1:**

| | World, 1,000 people | After Monday | World, 10,000 people | After Monday |
| --- | --- | --- | --- | --- |
| Grid city | `c093a40b` | `da850fe0` | `f4cc2444` | `8aa477ce` |
| Old town | `e73420e0` | `c0fd5d75` | `0c82fe75` | `fcc8eed4` |
| Garden suburb | `36eb6c14` | `f41911dc` | `8ff04a1b` | `59e92a07` |

## 5. The tests

| Check, on Linux in the container | Result |
| --- | --- |
| `pnpm build`, `pnpm lint`, `pnpm deps` | Pass, with no dependency violation |
| `tools/checks` (deliberate violations) | 55 of 55 behave as declared |
| `pnpm test:coverage` | 901 of 901 tests pass. Lines covered: 98.9% in all; `worldgen` 100%, `world` 100%, `mobility` 100%, `economy` 100%, `citizens` 100%, `facilities` 99.2% |
| `pnpm test:e2e` in Chromium | 13 of 13 |
| `verify --determinism --city --hours 168` | Pass: twice in one process, in two others, and saved and loaded. The week ends in `9021e4f2` |
| Deliberate mistakes in the code of step 6 | 10 of 10 are found by a test |

No test is skipped. Safari is not part of the automatic tests.

## 6. The numbers

One warm-up run and 3 samples, with a garbage collection before each. The limits are for the M1 Pro (16 GB, on mains power).

| Median | Limit | Container: grid city | Old town | Garden suburb | M1 Pro |
| --- | --- | --- | --- | --- | --- |
| One day, 1,000 people | 3 s | 0.54 s | 0.57 s | 0.65 s | open |
| Creating the run, 10,000 people | 10 s | 4.8 s | 3.8 s | 3.3 s | open |
| of which streets and buildings | none | 0.08 s | 0.11 s | 0.10 s | open |
| One day, 10,000 people | 30 s | 25.1 s | 22.4 s | 25.9 s | open |
| Saving after it (4.6 to 4.7 MB) | 1 s | 0.04 s | 0.04 s | 0.05 s | open |
| Loading it | 2 s | 0.15 s | 0.16 s | 0.22 s | open |
| Memory after it | 250 MB | 51 MB | 79 MB | 56 MB | open |

**A fresh start is much faster than these numbers.** The first runs in a program take 0.9 s to create a city of 10,000 people and 9 s for its
day. After several runs in the same program it takes three times as long, with the same results. The report of Phase 1
found this too (its §4), and the cause is still not known. The page starts a new worker for each city, so it has the
fast case. The limits are compared with the slow case. One of the nine days in the container took 34 s, so the margin there is small.

**What step 6 made faster.** Before it, creating a run took 7.6 to 8.9 s and Monday 25 to 28 s in a fresh start (measured for its plan):

- `economy`: `hire` looks only at the jobs of the place. A list, made from the table and not saved, says which job somebody has.
- `mobility`: the way itself is worked out only if it is needed, and not for each question about its length.
- `citizens`: a household looks only at its own members.

**On the page**, the garden suburb with 10,000 people in headless Chromium in the container, without a graphics card, from midnight to 10:00:

| | Measured |
| --- | --- |
| Until the city runs | 1.1 s |
| Speed at 600× | 600×, but **between 07:00 and 08:00 it fell to about 300× for six seconds**, and then caught up |
| Drawings per second | 46 to 51, and 29 between 07:00 and 08:00 |
| Longest pause of the page | 0.2 s at the start, less than 0.06 s later |

In that hour nearly everybody leaves home. It takes 2.1 s to calculate, and at 600× it lasts 6 s. The worker may use at most
6 ms at a time, with pauses of 8 ms in between, and it also answers the questions of the map. With 16 ms at a time the speed still
fell to about 400×, so that setting stays as it was. Whether Safari on the M1 Pro holds at least 570× is **open**.

**Phase 0 and Phase 1 limits in the container:** the day (0.07 s) and the week (0.27 s) of the district are within theirs. Two Phase 0
benches missed theirs there by 2% and 16% (the scheduler with 1.53 s of 1.5 s, saving 50,000 rows with 1.75 s of 1.5 s).
Step 6 changed no code that they use. The M1 Pro decides, where they took 0.57 s and 0.79 s in Phase 0.

## 7. Deviations from the plan

| What | Why |
| --- | --- |
| The front of a lot may be 1 m from its street, and not half a metre | A garden suburb has five lots along a block and four straight pieces of street, so good cities were refused. The plan was corrected in step 3 |
| Of ADR-019's limits for angles only the lower one (60°) is checked | A T-junction has an angle of 180°. It is part of ADR-038, which the owner accepted |
| No test for hungry people in a city of 10,000 | See the first known limit |
| The speed of the page dips once in the container | The trial for the plan of step 6 reported 600× throughout. §6 has the measured course |

## 8. Known limits

- **Hungry mornings.** At 08:00 on Monday 25 to 76 of 10,000 people are very hungry (below 10%), 22 to 53 on Saturday and on Sunday, and at
  most 7 on the other days. All of them are eating or on the way to eat, and nobody stays so for more than 95 minutes. They chose a café far
  away. A cure would change how people decide, so it is for Phase 3.
- **Every city has a square outline and one street pattern**, on flat land. Terrain, rivers and bridges have no phase yet.
- **There is one bus route**, along the main street, and it is always on time.
- **Businesses and schools have a multiple of the capacity of their type.** A city has bigger schools, not a hundred small ones.
- **The map of 10,000 people is dense.** The numbers in the buildings can be read, but some overlap. There is no zoom.
- **A later generator or cities pack makes saves of generated cities unreadable.** They are refused with a message.

## 9. Technical debt

- The slowdown after several runs in one program is not explained.
- One decision of a citizen takes 0.16 ms (95% of them within) in a garden suburb of 10,000, measured by the Reviewer. The target of Phase 3 is 0.04 ms.
- The nightly benchmark compares with no baseline, because none of a CI machine is recorded (open since Phase 1).
- Every question of the page about "now" goes through all 10,000 people. That is enough for the map, but not for a 3D view.

## 10. Deferred work

- Radial, cul-de-sac and mixed patterns, several districts in one city, terrain, rivers and rail, editing and growth: not in Phase 2, as agreed.
- Car lanes, pavements, junctions, signals and parking: Phase 4. Several bus routes and depots: Phase 5. 3D buildings: Phase 6.

## 11. The owner's rules for all phases

| Rule | Evidence |
| --- | --- |
| Works offline | Both data packs are part of the built page, and the code of the page has no request to another address |
| Safari on an M1 Pro with 16 GB | **Open:** the run of §6. Phase 1 reached 600× there with 100 people. The tests use Chromium only |
| Safe for a child of 8 | No text from outside, no accounts, no links, no advertising, and nothing is sent anywhere. The only thing one can type is a number: a seed or a person |
| No unnecessary complexity | No new package, domain or dependency. The speed changes are one list and two shorter searches |
| What worked still works | The golden hashes of Phase 1, its tests and its save |

## 12. What it means for later phases

| Phase | Takes from Phase 2 |
| --- | --- |
| 3 Citizens and facilities complete | 10,000 people as the test city for a week (A3-1); places with a multiple of the capacity of their type; the household list, which is the same for every city; the hungry mornings of §8; the time of one decision (§9) |
| 4 Mobility core | The planned streets, from which roads and pavements are both made; the remembered distances, which must be dropped once a street can change; a day of 10,000 people in 25 s, with cars |
| 6a Static 3D city | Lots, outlines, types and the main street. Floors, heights and building styles are not there yet |
