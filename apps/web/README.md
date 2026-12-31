# @cityscape/web

The page (PHASE_1_ARCHITECTURE.md §12.2, ADR-036). It runs a city in a module Web Worker, and shows:

- a form with the city, its size and the seed. It opens the page again with the choice in the address, such as
  `?character=old-town&size=town&seed=7`. Without a choice, the page shows the authored district with seed 1;
- the game clock (`#clock[data-now]` holds game ms), with the word "holiday" on a holiday, and buttons for pause, 1×, 5×, 30×, 120× and 600×, and for rain. It starts at
  600×, because the run starts at midnight;
- the city in 3D (`#scene`, from `packages/presentation`), in the light of the city's time of day. One finger or the mouse moves it, two fingers on the trackpad or the wheel go nearer and further (up and
  down) and turn it (to the side), and the mouse with the right button or shift turns and tilts it. All of that is on buttons too, and "Whole city" leads back. A click selects a building, or says what an empty lot is used for, which is only decoration. So far, nothing moves in it;
- a menu with four levels of quality for the 3D view, which the page remembers on this computer, and beside it how many pictures come in a second and how sharp they are;
- a flat map behind a button. It also shows by itself where the browser has no WebGL. It has building lots, footways, the lines of the buses and the train with their stops, buildings with the number of people inside (paler when closed),
  people on foot or at a stop as dots, buses and trains with their number of riders (and how late they are, from three minutes on), how many people wait at a stop (in red beside it), and cars as small squares, which are red while they wait at a crossing. In the rain, it is darker, and people with an umbrella are larger dots in orange;
- the measurements of a generated city under the map (`#city`): size, length of the streets, blocks, lots, junctions and buildings;
- an inspector: a click selects a person, a building, a bus, a train or a car (its driver), and the text says how they are doing, when they should arrive (from ten minutes on, also how late they are), and how many wait in front of a building. For a driver, it also says where the car is. A person, a business and, if nothing is selected, the city also show what they got and paid last week. Below it, the family, the friends and the company of a person are buttons that select them. People inside a
  building are selected by their number. The map marks what is selected until something else is;
- requested and achieved speed (`#requested`, `#achieved[data-speed]`), the lowest achieved speed since a speed was chosen with its city time (`#lowest`), and the run state (`#status[data-state]`:
  starting, running, paused, notice, failed).

For each drawing, the page asks the worker `city.now`, `city.citizen` if a person is selected, `city.stop` if a bus stop is, and `city.money` if a business or nothing is. It asks again only
when the answers are drawn, so questions never pile up. Nothing on the page can change the simulation except the
speed buttons and the button for rain.

In 3D, it asks `city.moves` every 0.1 s, and the other two every 0.5 s. A click also finds people, cars, buses and trains, and the camera then goes along with them until somebody moves it away. "Follow" begins that again.

| File | Contents |
| --- | --- |
| `index.html` | The page |
| `src/main.ts` | Page entry: starts the worker and a `WorkerClient`, asks and draws, and connects the 3D view with the page |
| `src/choice.ts` | The choice in the page's address |
| `src/worker.ts` | Worker entry: the chosen city, from `packs/core` and `packs/cities`, which Vite bundles as text |
| `src/map.ts` | How the city fits on the canvas, how it is drawn, and what is at a point |
| `src/inspector.ts` | The texts about the city and the selection |
| `measure.html`, `src/measure.ts` | The speed check of the 3D view, a page of its own (PHASE_6_PLAN.md §7.2). It opens each city with its simulation, flies through fixed scenes, at night in the rain, and writes a report. Its numbers count only on the M1 Pro in Safari |
| `src/buildings.ts` | What the 3D view shows of the buildings: shining windows and parked cars |
| `src/clock-view.ts` | The clock, the speeds and the buttons, over small element interfaces |
| `e2e/` | Playwright: speeds, the map and the 3D view (`app.spec.ts`), dmath and snapshots in Chromium, the harness skeleton |

Imports only `@cityscape/sim-host` and `@cityscape/presentation` (dependency-cruiser `layer-app-web`). Build with `pnpm build` (type check by
`tsc -b` into `dist/tsc`, bundle by Vite into `dist/app`). To look at it: `pnpm --filter @cityscape/web exec vite`, or
a static server on `apps/web/dist/app`.
