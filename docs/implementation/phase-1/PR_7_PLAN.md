# PR 7 implementation plan: walking from place to place (M5)

**Status:** approved. The plan was merged in #35, and the owner gave the go for the code on 2026-12-24.

**Spec:** PHASE_1_PLAN M5 and PR table row 7; PHASE_1_ARCHITECTURE §5.2 and §7.1; ADR-035 (D6).

**Written against** `v3-development` at `bc2a85f`, with PR 6 merged.

## 1. Goal

People can walk from one building to another. A walk takes as long as the distance needs, and everybody is
always in exactly one place: inside a building, on the way, or standing at an entrance. The citizens of PR 6
stay at home until PR 9, so the scripted test domain plays the travellers.

## 2. Routes and walking times

- **Shortest path** by Dijkstra on the pedestrian graph.
- **Entrances.** From inside a building, every entrance is a possible start. Somebody standing at an entrance
  starts from that one. Every entrance of the destination is a possible end. The shortest route over all these
  pairs wins.
- **Ties.** The search visits nodes by distance, then by lower node index. The first destination entrance it
  visits is the one taken. Where two equally long paths meet, the one that comes from the lower node index wins.
- **One function** finds the route for both `walkTime` and `start`, so a walk from inside a building takes exactly
  as long as `walkTime` said.
- **One speed for everybody:** 1.35 m/s, the value in SIMULATION_DESIGN, as a constant in the code.
- **Whole seconds,** rounded up, and at least 1 second. Time therefore passes on every journey, so somebody
  who is refused everywhere can never go round in circles within one instant.
- **No heap and no cache.** The next node is found by looking at all of them. In a trial outside the
  repository, a route in the district took about 2 µs that way. A larger city can add a heap later without
  changing any result.

In the district, the longest walk between two buildings is 1.76 km and takes 21:48 minutes. The median is
9:53 minutes.

## 3. The domain: `packages/mobility`

**State.** One table, `journey`, with one row per traveller. Rows are never freed:

| Column | Meaning |
| --- | --- |
| `leg` | `none` (not on a journey), `walk`, or `arrived` (standing at the entrance) |
| `facility` | where the traveller is going |
| `fromNode`, `toNode` | where the walk starts and ends |
| `start`, `end` | when it starts and ends |

The path is not stored. The world never changes, so the two nodes always give the same path again. A person
has at most one journey, so a journey needs no number of its own. In PR 10, `wait` and `ride` become further
values of `leg`.

**Ports** (`src/ports.ts`, exported as `@cityscape/mobility/ports`, like those of the other domains since PR 6):

```ts
export type MobilityPorts = {
  read: {
    /** How long the walk between two facilities takes, in ms. 0 from a place to itself. */
    walkTime(from: number, to: number): Duration;
    /** Where a traveller on a journey is now, in metres; undefined if they are on none. */
    positionOf(traveller: number): { readonly x: number; readonly y: number } | undefined;
  };
  request: {
    /** Sets off from where the traveller is: the facility they are in, or the entrance they stand at. */
    start(traveller: number, to: number): void;
    /** Goes in where the traveller has arrived. Unless admitted, they stay at the entrance. */
    enter(traveller: number, activity: string): EntryResult;
  };
};
```

**A journey:**

1. `start` asks facilities where the traveller is, calls `facilities.leave`, and schedules one event at the end
   of the walk. Somebody standing at an entrance starts from that entrance.
2. That event sets `arrived` and sends `journeyArrived{traveller, facility}`.
3. The traveller's owner answers with `enter`, which calls `facilities.requestEntry`. If the result is
   `admitted`, the journey is over. If not, the owner tries again later or starts a journey to somewhere else.

- **Why `enter` belongs to mobility.** The approved flow has citizens call `requestEntry` themselves, but then
  nothing tells mobility that the journey is over. With `enter`, both ends of a journey work the same way: one
  call moves the person, and nobody is ever in two places or in none.
- **Why `start` has no `from`.** Mobility finds out itself, so a caller cannot make somebody jump.
- **At the same instant,** facilities open and close first (order 30 against 60). Somebody who arrives at
  closing time is refused, and at opening time is let in.
- **Caller mistakes throw** `KernelError`: an unknown facility; starting while walking, towards the place where
  the traveller already is, or without being anywhere; entering without having arrived.

`positionOf` moves along the path at an even pace, from the first node at `start` to the last at `end`. The
map uses it in PR 12.

**Invariants.** Nobody on a journey is inside a facility. No walk ends in the past.

**Requires** `facilities`. The domain has no data, commands or randomness.

## 4. Changes outside `mobility`

- **`facilities`** gains the read port `placeOf(traveller)`: the facility they are in, or `undefined`. The
  state for it exists since PR 4.
- **`createCityModules()`** returns `[facilities, economy, mobility, citizens]`. Citizens will require mobility
  from PR 8 on.

## 5. Tests

1. **Routes** (`packages/mobility/test`): small hand-made graphs with a detour, equally long paths, and buildings
   with two entrances: the best pair wins, a tie goes to the lower node index, and somebody refused at the worse
   entrance starts from there. For every pair of buildings in the district, the length equals that of a second,
   independent calculation.
2. **Time and position:** a walk of known length ends at the calculated second. The position is right at the
   start, at a corner, halfway and at the end, and never moves backwards.
3. **Changing places** (`packages/sim-host/test`, real host, full audit): each result of `enter`; a refused
   traveller who tries again, and one who goes elsewhere from the same entrance; arriving exactly at opening and
   at closing time; each caller mistake.
4. **A place closes with people inside:** the script sends them home with `start` in the same instant.
5. **Property test:** random starts, entries and closings against a simple model. After every step, each
   traveller is in exactly the place the model says.
6. **The real district for a day:** 100 travellers walk between random buildings. Every minute, the people
   inside and the people on journeys add up to 100.
7. **Save, load and continue,** with people walking and standing at entrances, gives the same minute hashes as
   an uninterrupted run.

Tests 3 to 7 use `createCity`, where the script plays the people, and which now runs `mobility` as well. With
the real citizens, they would break in PR 9, when those start to act.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 6. Corrections to the approved docs

Made in the same PR as this plan. ADR-035 gets a clarification with the new hand-over, which the owner accepts by
merging this PR. Its decision, walking and one bus route, stays the same.

| Was | Now | Why |
| --- | --- | --- |
| Citizens call `requestEntry` on arrival | They call `mobility.enter`, which calls it | §3 |
| `start(traveller, from, to)` | `start(traveller, to)` | §3 |
| A `cancel` port | Not added | Nothing in Phase 1 turns back halfway. Somebody whose destination closes finds out at the door |
| `options(from, to, t)` | `walkTime(from, to)` now; the bus option comes in PR 10 | There is only one way to travel yet |
| Tables `journey` and `leg` | One table with the current leg | A journey does one thing at a time |
| `JourneyArrived{journey, citizen, facility}` | `journeyArrived{traveller, facility}` | A traveller has at most one journey |
| The scripted travellers live in `testkit` | In `packages/sim-host/test` | `testkit` may not import domains (PR 4) |

## 7. Not included

Citizens who walk (PR 9); the bus, waiting and riding (PR 10); choosing between walking and the bus (PR 11);
showing travellers on the map (PR 12 and PR 13); different walking speeds, crowding, and meeting on the way.
