# Phase 2 plan: cities with a character

**Status:** accepted by the owner on 2026-12-25, together with ADR-038 (§9). **The code waits for the owner's go.**
**Written against:** `v3-development` with Phase 1 complete (#52).

**Goal.** You pick a character and a seed, and get a city that fits it, with people living in it. The scope is the one agreed
on 2026-12-24 (`WORLD_GENERATION.md` §1.1, `DEVELOPMENT_ROADMAP.md` Phase 2). This plan chooses the algorithms, the city
sizes and the changes to `world`, and leaves out what Phase 2 can do without.

**How sure is this?** I built a throwaway version of the whole phase before writing: three characters, two sizes, 100
seeds each. Then the citizens of Phase 1 lived in some of them for a day. The numbers marked *trial* come from it. None of
its code is used.

## 1. What you get

| PR | Step | You see on the map |
| --- | --- | --- |
| 1 | 2.1 | A choice of character, size and seed. Streets of a grid city or an old town |
| 2 | 2.2 | A garden suburb with long curved streets |
| 3 | 2.3 | Building lots along every street |
| 4 | 2.4 | Nothing new: walking routes are remembered, so that larger cities are fast enough |
| 5 | 2.4 | Buildings, a bus, and 1,000 people living in the city |
| 6 | 2.5 | 10,000 people, the speed limits, and the report of Phase 2 |

The authored district stays, and is what you get without a choice.

## 2. Simpler than the documents say

Each of these is enough for Phase 2. The first three change something that was agreed, so the owner decided on them (§9).

| # | The documents say | This plan | Why it is enough |
| --- | --- | --- | --- |
| S1 | `world` gets streets beside the footpaths | One network: people walk along the streets, as in the district. The world's nodes and edges are the streets | Nothing in Phase 2 needs both. Lanes and pavements come with the cars (Phase 4) |
| S2 | `world` gets blocks and land use | `world` gets lots, each with the number of its block. The use of a lot is the building on it; a lot without one is open land | Only the map and the measurements need blocks |
| S3 | Travel-time estimates between zones (skims) | The exact walking distances, remembered once looked up | Exact, less code, and fast enough (§6) |
| S4 | Blocks are found by walking around the faces of the street graph; lots by splitting polygons | The generator knows its blocks and lots, because it makes them (§4) | No geometry library, no special cases |
| S5 | Failed checks are repaired, or the city is generated again with another seed | A failed check is an error | The construction keeps the rules by itself (§5). *Trial: 600 of 600 cities pass* |
| S6 | Three sizes, progress reports while generating | Two sizes, no progress reports | *Trial: a large city takes 10 to 20 ms* |

## 3. What identifies a city

`SimConfig` gets one new field. It replaces `sizePreset`, a label that nothing reads, so the config's `format` becomes 2:

```ts
/** The generated city; `null` for the authored district, and for a run without a world. */
readonly city: { readonly character: string; readonly size: string; readonly generator: number } | null;
```

- **Config, seed and generator version give the same world.** All three are in the config, and a save already contains the
  config. No other field is needed. The seed is the one of the run.
- **`generator`** is a whole number, `GENERATOR_VERSION` in `worldgen`, starting at 1. It goes up when a change alters the
  world of any existing choice. A run with another number is refused with a message that names both.
- **The world's hash** is over its content, as now, and is checked when a save is loaded. It does not include the version.

Characters and sizes are data, in two new sections of `packs/core`:

| Character | Pattern | Block (m) | Four-way junctions | From |
| --- | --- | --- | --- | --- |
| `grid-city` | grid | 100 × 100 | 90% | PR 1 |
| `old-town` | organic | 80 × 80 | 40% | PR 1 |
| `garden-suburb` | curved | 120 × 80 | 40% | PR 2 |

| Size | Width of the city | People (PR 5, PR 6) |
| --- | --- | --- |
| `town` | about 700 m | 1,000 |
| `city` | about 2,000 m | 10,000 |

Building density and land-use mix are added in PR 5, when something uses them.

## 4. How a city is made

**One idea: every city is a chessboard that is bent.** Streets run along the lines of the board, and each square is a block.
A pattern is one function `place(s, t)` that says where a point of the board is in the city. The rest is the same for every
character. A later pattern, such as a radial one, is one more function.

| Pattern | `place` |
| --- | --- |
| Grid | Straight lines. Their distances vary by up to 15% |
| Organic | The same, and every crossing is moved at random by up to 30% of a block in each direction. Between crossings, streets are straight |
| Curved | Each family of lines follows one long sine wave (700 to 1,100 m). One bends up to 22°, the other up to 7° |

The steps, all in `worldgen` and with random numbers from `createRng(seed, 'streets')`:

1. **Choose the board.** The number of blocks in each direction is the width divided by the block, rounded. Blocks keep their
   size, so the city is as wide as that many whole blocks: an old town has 9 × 9 blocks and is 720 m wide.
2. **Keep the corners wide.** Where two streets of an organic city meet at less than 60°, that crossing and its neighbours
   move back by a fifth, and again until no corner is too sharp (ADR-019). This always ends, because the board itself has
   only right angles. Curved streets keep to 60° by their limits.
3. **Take streets away** until the share of four-way junctions is the character's. In random order, a piece of street
   between two four-way junctions is removed if neither of its two blocks has lost a street before. Both junctions become
   T-junctions, and the two blocks become one. In a curved city, the short cross streets go first, so that the long curves
   carry on.
4. **Make the network.** Each piece of street gets three points in between, so that curves look round and buildings have
   an entrance nearby.
5. **Cut the lots** (PR 3). Each block is halved along its length, and each half is cut into lots about 25 m wide. On the
   board these are rectangles, so `place` gives lots that follow curved streets. A block of two squares is halved so that
   every lot faces a street that is still there.

No step can leave a dead end, a part that cannot be reached, or a lot without a street.

## 5. How the characters are measured

The numbers come from the finished world, through a function in `worldgen` that sees only a `WorldView`. It does not know how
the city was made, so it also checks the generator:

- **Street connectivity** is the share of four-way junctions among all junctions with three or more streets. At a four-way
  junction both streets carry on; at a T-junction one of them ends. Junctions on the outer edge do not count, because
  nothing can carry on there. The edge is found by walking around the network.
- **The tests expect** at most two junctions more or fewer than the character's share, because one removal changes two
  junctions. *Trial: true for all 600 cities.* **A miss does not refuse the city.** The reviewer tried 20,000 towns, and
  about one in 5,000 stays a little more connected than asked. That is no broken city.
- **Also measured:** the length of the streets, and the number of blocks (edges − nodes + 1). From PR 3, the size of the
  blocks. Every later parameter is measured in the same way before it is used.

The page shows these numbers under the map of a generated city.

**Checks for every generated world**, besides those of `createWorld`; a failure is an error: no angle below 60° at a
junction, no dead end, and at most four streets at a junction. From PR 3: every lot has a positive area and its front on a
street (within half a metre, because a curve consists of short straight pieces). The tests run them, and measure
connectivity, for 100 seeds of each character and size.

## 6. The larger cities

*Trial, in the cloud container, where the day of the district takes about as long as on the M1 Pro (0.106 s and 0.099 s):*

| One weekday | People | With today's code | With remembered distances | Limit |
| --- | --- | --- | --- | --- |
| Ten districts joined | 1,000 | 11.9 s | 0.3 s | 3 s |
| Towns of the three characters | 1,000 | not run | 0.33 to 0.36 s | 3 s |
| Cities, grid and old town | 10,000 | not run | 18 to 20 s | 30 s |

- **PR 4 is therefore needed before PR 5.** Today, every question about a walk searches the whole network again. Instead,
  `mobility` keeps the distances from a node to all others when it first needs them, and reads the route from them. They
  are no state: they are not saved, and give the same answers. *Trial: the state after day 1 is still `00ebf7ca`.*
- **Placing 10,000 people takes 22 to 23 s**, more than the 10 s allowed for a city. More than half of the total time goes
  into searching all jobs for the one of a citizen. PR 6 fixes that, and measures again before it changes anything else.
- **The rest has room:** saving 0.03 s (limit 1 s), loading 0.06 s (limit 2 s), 80 MB of memory (limit 250 MB).
- **The limits stay as they are** in the roadmap (A2-5, A2-6). They are measured on the owner's M1 Pro in PR 6.

## 7. The PRs

| PR | Changes | Done when |
| --- | --- | --- |
| **1 Streets** | `contracts` and `sim-host`: `city` in the config, `loadCity` takes a choice, `city.map` also answers the measurements. `worldgen`: the generator with two patterns, the measurements. `world`: the route may be missing. `mobility`: no bus without a route. `citizens`: a setting in `config.domains.citizens` says how many times the pack's household list is used. `loadCity` writes it, 0 for now, and from PR 5 from the people of the size. Without it, the list is used once, as in the district. `apps/web`: a form with character, size and seed, which opens the page with them in its address | Golden world hashes for both characters and sizes, equal in Node and Chromium. The checks of §5 for 100 seeds. A run without people saves and loads. The district is unchanged: `59587ac4`, `00ebf7ca` |
| **2 Curved streets** | One more pattern and character | The same tests for it |
| **3 Lots** | `world`: `lots`, each with its block and outline. The map draws them | The checks for lots. A list that a world does not have stays out of its hash, so the district keeps `59587ac4` |
| **4 Remembered distances** | `mobility`: `route.ts` only | All state hashes are unchanged. A property test compares it with a plain search |
| **5 People** | Own plan first | A full weekday in a town of each character (A2-4), and the facility checks (WG-4) |
| **6 Ten thousand** | Own plan first | The limits on the M1 Pro, no broken invariant, and the Phase 2 report. The audit after the merge follows, as in Phase 1 |

PRs 1 to 4 are built from this plan. PRs 5 and 6 get a short plan of their own, because they still have choices:

- **PR 5:** which buildings a city needs, where they go, what density and land-use mix mean in numbers, and where the bus
  goes (its streets must not be cut in step 3). It also adds the choice of a city to `apps/headless`. Two things from the
  trial need an answer. Using the district's buildings ten or a hundred times gives a city 100 schools with 40 seats. And
  hardly anybody took the bus (in the grid city with 10,000 people, 13 of the 1,220 on their way at 08:12), because
  everybody gets the nearest job.
- **PR 6:** which of the slow searches to replace, by measuring. It also measures the page at 600× with 10,000 people,
  because each drawing asks where everybody is.

**The domains cannot tell a generated city from the district** (A2-4): they read the same `WorldView`, and no domain reads
`config.city`.

## 8. Acceptance

| Roadmap | Shown by |
| --- | --- |
| A2-1 Same choice, same world | Golden hashes in PRs 1, 2, 3 and 5, in Node and Chromium |
| A2-2 100 seeds per character | §5, in each PR that adds something to a city |
| A2-3 Characters easy to tell apart | The map, and the measurements on the page |
| A2-4 A weekday in each character | PR 5 |
| A2-5, A2-6 Speed, memory, facilities | PR 5 (WG-4) and PR 6 |

**Not in Phase 2** (agreed): radial, cul-de-sac and mixed patterns; terrain, rivers and rail; cars; 3D buildings; editing
and growth. Terrain, rivers and bridges are in the 3.0 scope but still have no phase. That is for the roadmap, not for
this plan.

**Risks.**

| Risk | Answer |
| --- | --- |
| Every city has a square outline and one pattern | Accepted for Phase 2. Both can change later inside `place` and step 1 |
| The numbers in §6 come from a trial, and only for its first day | PR 4 and PR 6 measure the real code. PR 6 can still replace more searches |
| A later change to the generator makes old saves unreadable | Known and agreed (`WORLD_GENERATION.md` §5): the save is refused with both version numbers |

## 9. The owner's decision

**ADR-038: Generated cities** (accepted by the owner on 2026-12-25). A city is a bent chessboard (§4), identified by its
character, size, seed and generator version (§3). The world has one network for streets and walking (S1), lots with a
block number instead of blocks and land use (S2), and walking distances are looked up exactly instead of estimated (S3).
Of ADR-019's limits for the angles at a junction (60° to 120°), Phase 2 keeps only the lower one: every T-junction has an
angle of about 180°, and nothing needs the upper one before the junctions of Phase 4. It adds a second source of worlds to
ADR-031. PR 1 records it in `ARCHITECTURAL_DECISIONS.md`.

The owner approved this plan and ADR-038 on a decision card, and chose to wait with building. No Phase 2 code starts until
the owner says so.
