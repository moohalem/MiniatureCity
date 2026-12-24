# PR 13 implementation plan: the map in the browser (M8)

**Status:** approved. The plan was merged in #47. Its code is covered by the owner's go of 2026-12-24.

**Spec:** PHASE_1_PLAN M8 and PR table row 13; PHASE_1_ARCHITECTURE §12.2; ADR-036; F10 and PF2 of
PHASE_1_COMPLETION.

**Written against** `v3-development` at `812fa64`, with PR 12 merged.

## 1. Goal

Somebody opens the page and watches the district live: people and buses move on a map, and a click shows how one person,
one building or one bus is doing. This completes M8.

## 2. What the page shows

**The map** is one canvas as wide as the page. The whole district always fits, so there is no zooming or panning. It
shows:

- footways, the bus route and its stops;
- buildings, coloured by type and paler when closed, each with the number of people inside;
- people on foot or at a stop as dots;
- buses with their number of riders. Riders have no dot of their own.

**The inspector** is a panel of plain text about what is selected:

| Selected | How | Text |
| --- | --- | --- |
| A person | a click on their dot, or their number in a field, for people who are inside | life stage; what they do, or where they are heading for (`goal`), and whether they sit in a bus; how full they are (100% means not hungry); home; work or school; the household's meals and money |
| A building | a click on it | number, type, open or closed, people inside |
| A bus | a click on it | trip, and its riders by number |

A click on an empty place clears it.

**Following** needs no function of its own. A selected person stays selected: the map marks their dot, their bus, or
the building they are in, until something else is selected.

**The clock and the speed buttons** stay. There are buttons for 30× and 120× too, because at 600× a walk is over in
about a second. The page starts at 600×, because the run starts at midnight and nobody gets up for hours.

## 3. The code

All of it is in `apps/web`:

- **`worker.ts`** runs the city: the `core` pack, bundled as text, `createCityModules` and `cityQueries`. The shell
  domain is deleted. `sim-host` exports `loadPack` for this, because an app may import only `sim-host`.
- **`map.ts`:** three functions of the answers and the canvas size. One finds the scale, one draws, and one says what is
  at a point. They keep nothing.
- **`inspector.ts`:** the text for the selection.
- **`main.ts`:** asks `city.map` once. Then, for each animation frame, it asks `city.now`, and `city.citizen` if a
  person is selected, and draws when the answers are there. It asks again only after that, so questions never pile up.

The page title and the README of `apps/web` no longer say "Phase 0". There are no new dependencies, and nothing changes
in the simulation.

## 4. Tests

1. **`map.ts`,** in Node: every point of the district lies on the canvas. A point finds the nearest person or bus close
   to it, otherwise the building around it, otherwise nothing.
2. **`inspector.ts`,** in Node: a person on foot, in a bus and inside, somebody without work or school, a building and
   a bus.
3. **The speed test that exists (A0-5)** now runs with the city, and expects the page to start at 600×.
4. **One Playwright smoke test:** the map has drawn something; the field selects a person, and the text says that they
   sleep at home; while paused, selecting them changes the picture; a click on a building shows its type; there are no
   errors on the console.

**Measured once and reported in the PR:** the achieved speed at 600× over one minute, which must be at least 95% (PF2), and
the longest task on the page. The M1 Pro follows in PR 14.

Plus the usual full checks. The golden district hash must stay `59587ac4`.

## 5. Corrections to the approved docs

Made in the same PR as this plan. The first two rows change ADR-034 and ADR-036. The owner accepted both on
2026-12-24.

| Was | Now | Why |
| --- | --- | --- |
| The inspector shows the followed citizen's last decision, with candidates and scores | Left out | It needs a special record in the simulation and a `follow` command. What a person does, has and lacks is visible without it, and the district tests check that they behave sensibly |
| The map is in `packages/presentation` | In `apps/web` | It is one file, used by one page. The package comes with the 3D view |
| A test that restarts the renderer | Dropped | The map keeps nothing and only asks questions. PR 12 tests that asking leaves the hash unchanged |

## 6. Known limits

- **People inside a building** can only be selected by their number. So can most people who wait at the same stop, because
  they share one point.
- **The route is drawn as a loop,** but a bus disappears at the last stop, where its trip ends.
- **At 600×,** people jump about ten game seconds from one picture to the next.

## 7. Not included

Zooming, names of people and places, saving and loading from the page, closing a building from the page, and the 3D view.
