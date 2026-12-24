# PR 12 implementation plan: what the browser can ask (M8)

**Status:** in review. The code starts when this plan is reviewed and merged.

**Spec:** PHASE_1_PLAN M8 and PR table row 12; PHASE_1_ARCHITECTURE §12; ADR-036.

**Written against** `v3-development` at `87ec2d5`, with PR 10 merged. To be checked against PR 11 before merging.

## 1. Goal

The browser can find out everything that the map and the inspector of PR 13 show: the streets and buildings, where
everybody and every bus is now, and how one citizen is doing.

## 2. The idea

The page can already ask the worker a question and get a plain JSON answer (`WorkerClient.query`). The map uses the
same way: each time it draws, it asks where everybody is. So PR 12 adds three questions, and no new message, frame
section or binary format.

The answers come from the **read ports** of the domains. Those already run read-only (ADR-032), so a question can
change nothing, and `RegisterContext` needs nothing new either.

**What it costs,** from two rough trials on the real map, once for each minute of a day: an answer with the facilities
and the travellers took 0.02 ms on average and about 1 ms at most. At most 36 people were on their way at
once, and an answer was about 2 KB at most.

## 3. The questions

Coordinates are in metres, as in the world. Facilities are world indexes, and citizens row indexes.

| Question | Answer |
| --- | --- |
| `city.map` | `footways`: the two end points of each edge. `facilities`: the type's id and the footprint of each. `route`: the points of the bus route. `stops`: a point each |
| `city.now` | `now`: the game time. `facilities`: for each, `open` and the number of people `inside`. `travellers`: `citizen`, `x`, `y` of everybody on a journey, riders included. `buses`: `trip`, `x`, `y` and `riders`, a list of citizens, of each bus on the road |
| `city.citizen` `{ citizen }` | `stage`, `activity`, `goal` (only while the activity is `walk`), `hunger` in percent, `home`, `duty` (the place of work or school, if any), `place` (the facility they are in, if any), and the household's `portions` and `money` in cents |

The page asks `city.map` once and `city.now` for each drawing. A bus or a building needs no question of its own:
`city.now` and `city.map` have all that the inspector shows about it. A citizen that does not exist, or an unknown
argument, is answered with `bad-args`, as in the questions that exist. A field without a value is left out, because
the channel refuses `undefined`.

`activity` is `walk` for a whole journey. Who is in `riders` sits in a bus, so the inspector can say so.

## 4. The code

- **`mobility`:** a read port `buses()`, for each trip of today that has started and has not reached the last stop:
  `trip`, its position, and its riders. A bus that still stands at the first stop counts, because people are aboard.
- **`citizens`:** its first ports, read only: `count()` and `describe(citizen)`, which gives the part of `city.citizen`
  that citizens know. `place` comes from `facilities` and `money` from `economy`.
- **`sim-host`:**
  - `Simulation.readPorts(domain)` gives the host the read ports of a domain, wrapped as for other domains. It throws
    if there are none.
  - `city-queries.ts`: `cityQueries(pack)` returns the three questions, each a function of the simulation and the
    arguments. The pack gives the ids of the facility types.
  - `WorkerHostOptions.queries`: further questions, by name. The worker names them in `ready` and answers them
    where it answers its own, so also while paused.

The channel, the frame and their versions stay as they are. The frame goes on telling the page the time and the speed.

## 5. Tests

All in `packages/sim-host/test`, on the real district.

1. **`city.now` over a Monday, once a minute:** the people inside and the travellers together are all the citizens. The
   riders of all buses are the travellers whose leg is a ride, and each is where their bus is. There is no
   bus on the road at night.
2. **The questions change nothing:** that day has the same minute hashes as one without questions. A second, short run
   asks all three with the audit `'always'`.
3. **`city.map`:** the number of footways, facilities, route points and stops, and some positions, match the pack.
4. **`city.citizen`:** one worker asleep at home, on the way and at work.
5. **In the worker host:** `ready` names the questions, `city.citizen` is answered for somebody without work or school,
   and an unknown citizen gives `bad-args`.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 6. Corrections to the approved docs

Made in the same PR as this plan. The first two rows change ADR-036, which is **the owner's decision and still open**.

| Was | Now | Why |
| --- | --- | --- |
| Frame schema 2: a section table with binary sections for travellers, vehicles and facilities, filled through `RegisterContext.frame` | The map asks `city.now` for each drawing | About 100 people fit in a small JSON answer. A binary format pays off with thousands of people in the 3D view, and is designed there |
| A message that sends the map geometry once | The question `city.map` | It is the same copy of the same data |
| `RegisterContext.query` with `citizen`, `facility` and `bus` | The host asks the domains' read ports; `citizen` is the only one that needs its own question | The ports already exist and are read-only |
| A frame buffer and interpolation in `presentation` (PR 13) | Not needed: every drawing shows the positions of that moment | There is no delay between frames to fill |
| Tests of the binary format, and of queries that write or call request ports | Dropped | There is no format, and the host can only reach read ports, which PR 1 tests |

## 7. Known limits

- **Every question counts everybody anew.** With about 100 people, that costs nothing that matters.
- **Two answers can be a few game seconds apart** when the simulation runs fast, for example the inspector and the map.

## 8. Not included

Everything on the screen, and the last decision of the followed citizen (PR 13). The browser does not run the city yet:
the worker of `apps/web` gets its domains and these questions in PR 13.
