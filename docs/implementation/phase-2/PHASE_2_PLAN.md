# Phase 2 plan: cities with a character

**Status:** accepted by the owner on 2026-12-25 (revision 2), with ADR-038 (§9). The owner gave the go for the code
on the same day. PRs 1 (#54), 2 (#56), 3 (#57), 4 (#58) and 5 (#59) are merged. Step 6 is in review, with [the report](../PHASE_2_REPORT.md).
**Written against:** `v3-development` with Phase 1 complete (#52).

**What revision 2 changes**

| Point of the review | Answer | Where |
| --- | --- | --- |
| 1. The street network is for people on foot, not the final roads | Said in the definition of S1, with what Phase 4 adds beside it and what Phase 2 must not do | §2.1 |
| 2. A bounded memory for distances | 64 MiB at most, one per simulation, never saved; the same routes as today, ties included | §6.1 |
| 3. Generator version, world hash, old saves | Three separate identities. Phase 1 configs and saves stay valid as they are in PRs 1 to 4; after that, a change needs a migration or the owner's yes | §3 |
| 4. Stronger geometry checks | Crossings without a junction, and streets that overlap, touch or nearly touch, are errors | §5.1 |
| 5. Blocks that do not divide the city evenly | The city's width gives way, never the blocks. All six results are listed | §4.1 |
| Also: what the 10 seconds cover, which cities must pass, and what PR 1 must protect | Defined | §6, §7 |

**Goal.** You pick a character and a seed, and get a city that fits it, with people living in it. The scope is the one
agreed on 2026-12-24 (`WORLD_GENERATION.md` §1.1, `DEVELOPMENT_ROADMAP.md` Phase 2). This plan chooses the algorithms, the
city sizes and the changes to `world`, and leaves out what Phase 2 can do without.

**How sure is this?** I built a throwaway version of the whole phase before writing: three characters, two sizes, 100
seeds each. Then the citizens of Phase 1 lived in some of them for a day. The numbers marked *trial* come from it. For
revision 2, I tried the new rules of §4.1, §5.1 and §6.1 in the same way. None of that code is used.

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
| S1 | `world` gets streets beside the footpaths | One network, for people on foot: they walk along the middle of the streets, as in the district (§2.1) | Nothing in Phase 2 drives on a road network. Roads come with the cars (Phase 4) |
| S2 | `world` gets blocks and land use | `world` gets lots, each with the number of its block. The use of a lot is the building on it; a lot without one is open land | Only the map and the measurements need blocks. A block can still be recovered: its area is the sum of its lots, and its outline is the outer edge of its lots |
| S3 | Travel-time estimates between zones (skims) | The exact walking distances, remembered once looked up | Exact, less code, and fast enough (§6) |
| S4 | Blocks are found by walking around the faces of the street graph; lots by splitting polygons | The generator knows its blocks and lots, because it makes them (§4) | No geometry library, no special cases |
| S5 | Failed checks are repaired, or the city is generated again with another seed | A failed check is an error | The construction keeps the rules by itself (§5). *Trial: 600 of 600 cities pass* |
| S6 | Three sizes, progress reports while generating | Two sizes, no progress reports | *Trial: a large city takes 10 to 20 ms* |

### 2.1 The network is for walking, not for driving

**What it is in Phase 2.** The nodes and edges of `world` say where people can walk, and which buildings they reach from
there. That is their meaning in Phase 1, and it does not change. The generator lays them along the middle of the streets,
so the map shows streets. They say nothing about roads: no width, lanes, direction, speed or right of way.

**What Phase 4 does.** It adds a road network beside this one, as in `WORLD_GENERATION.md` §3 (`roads` and `peds`):

| | Phase 2 | Phase 4 |
| --- | --- | --- |
| Streets as the generator plans them: a middle line between two junctions (§4, step 3) | Exist while a city is generated | The same. Both networks are made from them |
| Network for people | The middle lines | Pavements on both sides, and crossings. Still nodes and edges, only more of them and in other places |
| Network for vehicles | None. The bus follows its own line, as in Phase 1 | New: junctions, lanes, directions. The bus and the cars use it |
| What people ask | "How long is the walk, and where am I?" | The same questions, answered in the same way |

So nothing that the domains ask about walking changes when roads arrive. **To keep this path clear, Phase 2** calls nothing
in `world` a road, gives edges no property that only vehicles need, and lets nothing but walking use the edges. It builds
no road type, interface or placeholder in advance.

## 3. What identifies a city

A generated city is chosen in `SimConfig`. **Its `format` stays 1, and there is one new, optional field:**

```ts
/** City size: a size of the `cities` pack. Without `city` it is only a label, as in Phase 1. */
readonly sizePreset: string;
/** The generated city. Missing in a run of the authored district, and in a run without a world. */
readonly city?: { readonly character: string; readonly generator: number };
```

`generator` is a whole number, `GENERATOR_VERSION` in `worldgen`. Three things have an identity, and each has its own job:

| | What it identifies | What is in it | Where it is saved |
| --- | --- | --- | --- |
| **Config** | The run: what somebody chose | Seed, character, size, generator version, and version and hash of each data pack | In the save's header, as now |
| **World hash** | The content of the world | Every position, edge, building and stop; from PR 3 the lots. **Not** the seed, the names or the generator version | In the save's header, as now |
| **State hash** | The state of the simulation at a moment | The tables, the clock and what is scheduled, as now. Not the world or the config | In the save's header, as now |

- **The same config gives the same world**, and so the same world hash, in Node and in every browser.
- **The contradiction in the documents** is solved this way: the generator version belongs to the config and not to the
  world hash. `WORLD_GENERATION.md` §5 used to say the opposite. Two versions that make the same city then have the same
  world hash, which shows that a change did not alter it.
- **The version goes up** when a change alters the world of a choice that existed before. It is 1 in PR 1, stays 1 in PR 2
  (a new character alters no old one), and becomes 2 with the lots in PR 3 and 3 with the buildings in PR 5. A changed
  number in a data pack needs no new version, because the pack's hash is in the config. The golden hashes catch a
  forgotten one.

**Loading a save:**

| The save | Result |
| --- | --- |
| Same config, same world hash | It loads |
| A city from another generator version | Refused. The message names both versions. The old generator is not kept |
| A city made with other numbers in `packs/cities` | Refused, as now for every pack |
| Same config, but another world hash | Refused, as now. This would be an error in the generator |
| **A Phase 1 save, of the district or a run without a world** | **It loads, and continues exactly as before** |

**Phase 1 configs and saves stay valid without a migration**, for three reasons:

1. A Phase 1 config has no `city`, and that is still a valid config with the same text and the same identity. It means the
   authored district.
2. `packs/core` does not change in PRs 1 to 4, because a save is tied to the pack's hash. What generated cities need goes
   into a second pack, `packs/cities`, which a run of the district does not load.
3. The saved tables of the domains do not change in PRs 1 to 4 either.

This is a promise for PRs 1 to 4. If PR 5 or 6 needs a change of `packs/core` or of a saved table, its own plan either adds a
migration (the kernel has them for tables since Phase 0) or asks the owner before giving up the old saves.

PR 1 adds a save made by the Phase 1 code to the tests. PRs 1 to 4 must load it, and end the day in the state `00ebf7ca`.

Characters and sizes are the first two sections of `packs/cities`:

| Character | Pattern | Block (m) | Four-way junctions | From |
| --- | --- | --- | --- | --- |
| `grid-city` | grid | 100 × 100 | 90% | PR 1 |
| `old-town` | organic | 80 × 80 | 40% | PR 1 |
| `garden-suburb` | curved | 120 × 80 | 40% | PR 2 |

| Size | Nominal width | People (PR 5, PR 6) |
| --- | --- | --- |
| `town` | 700 m | 1,000 |
| `city` | 2,000 m | 10,000 |

Building density and land-use mix are added in PR 5, when something uses them.

## 4. How a city is made

**One idea: every city is a chessboard that is bent.** Streets run along the lines of the board, and each square is a
block. A pattern is one function `place(s, t)` that says where a point of the board is in the city. The rest is the same
for every character. A later pattern, such as a radial one, is one more function.

| Pattern | `place` |
| --- | --- |
| Grid | Straight lines. Their distances vary at random by up to about 15%, and add up to the width of the board |
| Organic | The same, and every crossing is moved at random by up to 30% of a block in each direction. Between crossings, streets are straight |
| Curved | Each family of lines follows one long sine wave (700 to 1,100 m). One bends up to 22°, the other up to 7° |

The steps, all in `worldgen` and with random numbers from `createRng(seed, 'streets')`:

1. **Choose the board**, as in §4.1.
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

No step can leave a dead end, a part that cannot be reached, or a lot without a street. §5.1 checks it all the same.

### 4.1 Blocks that do not divide the width evenly

**The blocks count, and the width gives way.** In each direction, the number of blocks is the nominal width divided by the
block's size, rounded to the nearest whole number (a half goes up). The board is that many blocks wide. So there are no
cut blocks at the edge, no remainder to distribute, and no random choice. The width is at most half a block away from the
nominal one.

| | Block (m) | `town`, 700 m | `city`, 2,000 m |
| --- | --- | --- | --- |
| `grid-city` | 100 × 100 | 7 × 7 blocks, 700 × 700 m | 20 × 20 blocks, 2,000 × 2,000 m |
| `old-town` | 80 × 80 | 8.75 → 9 × 9 blocks, 720 × 720 m | 25 × 25 blocks, 2,000 × 2,000 m |
| `garden-suburb` | 120 × 80 | 5.83 → 6 × 9 blocks, 720 × 720 m | 16.67 → 17 × 25 blocks, 2,040 × 2,000 m |

- **The edge.** A street runs around the whole city. Its corners are bends, and streets from inside end on it in
  T-junctions. These junctions are never changed by step 3, and do not count for connectivity (§5).
- **Bending moves the outline a little.** *Trial: an old town is up to 765 m wide, and a garden suburb up to 858 m long
  from north to south.* The page shows the real size.
- **Tests:** all six results of the table.

## 5. How the characters are measured

The numbers come from the finished world, through a function in `worldgen` that sees only a `WorldView`. It does not know
how the city was made, so it also checks the generator:

- **Street connectivity** is the share of four-way junctions among all junctions with three or more streets. At a four-way
  junction both streets carry on; at a T-junction one of them ends. Junctions on the outer edge do not count, because
  nothing can carry on there. The edge is found by walking around the network.
- **The tests expect** at most two junctions more or fewer than the character's share, because one removal changes two
  junctions. *Trial: true for all 600 cities.* **A miss does not refuse the city.** The reviewer tried 20,000 towns, and
  about one in 5,000 stays a little more connected than asked. That is no broken city.
- **Also measured:** the length of the streets, and the number of blocks (edges − nodes + 1). From PR 3, the size of the
  blocks. Every later parameter is measured in the same way before it is used.

The page shows these numbers under the map of a generated city.

### 5.1 The checks for every generated world

They use only positions, nodes and edges, not the board, so they also find a mistake in the generator. A failure is an
error, and the city is not used. `createWorld` already refuses a network that is not connected, an edge that exists twice,
and an edge without a length.

| Check | Finds |
| --- | --- |
| Two edges **without a common node** are at least 1 m apart | A crossing without a junction; a street that ends on another without a junction; two streets on top of each other, wholly or partly; two that nearly touch |
| Two edges **with a common node** meet at 60° or more | A street that folds back over another from the same point; corners that are too sharp |
| Every node has two to four edges | Dead ends, and junctions with too many streets |
| From PR 3: every lot has a positive area, with its corners in the same turning direction, and its front within one metre of a street (a curve consists of short straight pieces, so a front can be a little over half a metre off) | Lots turned inside out by the bending, and lots without a street |

The first check compares each edge only with those near it, after sorting the edges from west to east, so it needs no
spatial index. *Trial: 600 of 600 cities pass. The smallest distance was 6.7 m and the smallest angle 60.0°. The check
takes 19 ms on average, and 78 ms at most.*

**The tests** run the checks for 100 seeds of each character and size, and measure connectivity there. They also break a
network on purpose, once for each thing in the right column, and expect the error. *Trial: a crossing, a street that ends
on another, a shifted copy, an overlap from one point, and a pair 0.4 m apart were all found, and a correct
T-junction caused no error.*

## 6. The larger cities

**What must pass.** The limits of the roadmap (A2-5, A2-6) hold for **all three characters** with seed 1, on the owner's
M1 Pro, in PR 6:

| | People | Limit |
| --- | --- | --- |
| One weekday, headless | 1,000 (`town`) | 3 s |
| One weekday, headless | 10,000 (`city`) | 30 s |
| **Creating the run**: generating and checking the city, **and** placing everybody with a home, a job and a school | 10,000 | 10 s |
| Saving, loading | 10,000 | 1 s, 2 s |
| Memory of the whole simulation, with the remembered distances of §6.1: the heap in use plus all array buffers, after a garbage collection | 10,000 | 250 MB |

The streets alone have no limit of their own, but PR 6 reports their part of the 10 seconds.

*Trial, in the cloud container, where the day of the district takes about as long as on the M1 Pro (0.106 s and 0.099 s):*

| One weekday | People | With today's code | With remembered distances | Limit |
| --- | --- | --- | --- | --- |
| Ten districts joined | 1,000 | 11.9 s | 0.3 s | 3 s |
| Towns of the three characters | 1,000 | not run | 0.33 to 0.36 s | 3 s |
| Cities, grid and old town | 10,000 | not run | 18 to 20 s | 30 s |

- **PR 4 is therefore needed before PR 5.** Today, every question about a walk searches the whole network again (§6.1).
- **Placing 10,000 people takes 22 to 23 s**, more than the 10 s for creating the run. The streets take about 0.1 s of
  it at most. More than half of the total time goes into searching all jobs for the one of a citizen. PR 6 fixes that, and
  measures again before it changes anything else.
- **The rest has room:** saving 0.03 s (limit 1 s), loading 0.06 s (limit 2 s), 80 MB of memory, with the 42 MB of
  remembered distances in it (limit 250 MB).
- **Not tried:** a garden suburb with 10,000 people.

### 6.1 Remembered distances

When `mobility` first needs walks from a node, it calculates the distances from there to every node, and keeps this row of
numbers. Routes are read from the rows. This stays inside `mobility`: the walks and the bus both ask `route.ts`, and no other domain sees the rows.

- **Limit:** the distances take 64 MiB at most. The number of rows is that divided by 8 bytes per node. Beside them there is
  only a list of the rows, with one entry per node and per row, which is far below 1 MB. Both count towards the 250 MB of §6,
  so this memory is no extra budget. When the limit is reached, the oldest row is dropped, and calculated again if it is needed. In the largest city (4,057 nodes) that is 2,067 rows.
  *Trial: a day used 1,303 of them, 42 MB; without a limit, all rows would take 132 MB.* So nothing is dropped in the
  cities of Phase 2.
- **Life:** the rows belong to one simulation. They start empty when it is created or loaded, are never saved and are in
  no hash, and end with it. A simulation has one world, which never changes, so a row is never wrong. Another world means
  another simulation. A phase that lets streets change during a run must drop the rows then.
- **The same routes, always.** A route depends only on the world, the start and the end, and never on which rows are
  there:
  - A row is always calculated from the start towards the end, never the other way, because rounding could differ.
  - With several starts, the distance of a node is the one to its nearest start. The route ends at the nearest end; if two are
    equally near, at the one with the lower number.
  - The route is found backwards from that end. Each step goes to the neighbour from which the distance fits exactly; if
    several fit, to the one with the lowest number. This decides across all starts, so no start is chosen first.

  These are the rules of today's search, so every state stays the same.
- **Tests:** a property test compares it with today's search, which moves into the test. It uses several starts and ends,
  a board of exact squares, where many ways are equally long, and a limit so small that rows are dropped all the time. All
  state hashes stay unchanged. *Trial: 2,400 of 2,400 routes were the same, with a limit of 20 rows too, and the
  district's day still ended in `00ebf7ca`.*

## 7. The PRs

| PR | Changes | Done when |
| --- | --- | --- |
| **1 Streets** | `contracts` and `sim-host`: `city` in the config, `loadCity` takes a choice, `city.map` also answers the measurements of a generated city. `packs/cities`: characters and sizes. `worldgen`: the generator with two patterns, the checks, the measurements. `world`: the route may be missing. `mobility`: no bus without a route. `citizens`: a setting in `config.domains.citizens` says how many times the pack's household list is used. `loadCity` writes it for a generated city: 0 for now, and from PR 5 from the people of the size. Without it, the list is used once, as in the district. `apps/web`: a form with character, size and seed, which opens the page with them in its address | See below |
| **2 Curved streets** | One more pattern and character | The checks, sizes and golden hashes for it. The hashes of PR 1 are unchanged |
| **3 Lots** | `world`: `lots`, each with its block and outline. The map draws them. Generator version 2 | The checks for lots. The areas of the blocks can be read from the lots. A list that a world does not have stays out of its hash, so the district keeps `59587ac4` |
| **4 Remembered distances** | `mobility`: `route.ts`, and its rows in `createMobility` | §6.1. All state hashes are unchanged |
| **5 People** | Own plan: `PR_5_PLAN.md`. Generator version 3 | A full weekday in a town of each character (A2-4), and the facility checks (WG-4) |
| **6 Ten thousand** | Own plan: `PR_6_PLAN.md` | The limits of §6 on the M1 Pro for all three characters, no broken invariant, and the Phase 2 report. The audit after the merge follows, as in Phase 1 |

**PR 1 touches many packages, so it is done when its tests protect these three things:**

- **The authored district is unchanged:** world `59587ac4`, state after day 1 `00ebf7ca`, the config's identity, and the
  Phase 1 save loads (§3). All tests of Phase 1 pass without a change to what they expect.
- **The bus is optional:** a world without a route runs a day, saves and loads. No bus is on the road, and nobody is
  offered one. In the district, the bus runs as before.
- **Generated worlds are right:** the checks of §5.1 for 100 seeds and each broken example, the sizes of §4.1, golden
  world hashes for both characters and both sizes, equal in Node and Chromium, and refusals for an unknown character, an
  unknown size and another generator version.

The tests of the district and of the Phase 1 save stay, and run in every later PR.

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
| A2-2 100 seeds per character | §5.1, in each PR that adds something to a city |
| A2-3 Characters easy to tell apart | The map, and the measurements on the page |
| A2-4 A weekday in each character | PR 5 |
| A2-5, A2-6 Speed, memory, facilities | PR 5 (WG-4), and PR 6 with the table in §6 |

**Not in Phase 2** (agreed): radial, cul-de-sac and mixed patterns; terrain, rivers and rail; cars; 3D buildings; editing
and growth. Terrain, rivers and bridges are in the 3.0 scope but still have no phase. That is for the roadmap, not for
this plan.

**Risks.**

| Risk | Answer |
| --- | --- |
| Every city has a square outline and one pattern | Accepted for Phase 2. Both can change later inside `place` and §4.1 |
| The numbers in §6 come from a trial, and only for its first day | PR 4 and PR 6 measure the real code. PR 6 can still replace more searches |
| A later change to the generator or to `packs/cities` makes saves of generated cities unreadable | Known and agreed (`WORLD_GENERATION.md` §5): the save is refused, and for the generator the message names both versions. Phase 1 saves are not affected |

## 9. The owner's decision

**ADR-038: Generated cities** (accepted by the owner on 2026-12-25).

- A city is a bent chessboard (§4) of whole blocks (§4.1).
- It is identified by its character, size, seed and generator version in the config, and not by the world hash (§3).
- The world has one network, for people on foot (S1, §2.1). Roads are added beside it in Phase 4.
- It has lots with a block number instead of blocks and land use (S2). Walking distances are looked up exactly, in a
  memory with a limit (S3, §6.1).
- Of ADR-019's limits for the angles at a junction (60° to 120°), Phase 2 keeps only the lower one: every T-junction has
  an angle of about 180°, and nothing needs the upper one before the junctions of Phase 4.
- It adds a second source of worlds to ADR-031. PR 1 records it in `ARCHITECTURAL_DECISIONS.md`.

The owner approved the simplified direction and S1 to S3, asked for this revision, approved merging it, and then gave the
go for the code. A change of the design goes to the owner first.
