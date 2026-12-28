# Phase 6 plan: the city in 3D

**Status: approved by the owner on 2026-12-26**, first steps 1 to 3, and then steps 4 to 7, with all points of §10. The second approval came with conditions, and they are part of this plan: a limit or a criterion that fails stops the work and goes to the owner, and people react to the rain as in §5.4. Step 1 is finished.

**The base is the finished Phase 5**, which the owner accepted on 2026-12-26: its code with all four steps, its [plan](../phase-5/PHASE_5_PLAN.md), and its report with the times of the M1 Pro ([PHASE_5_REPORT.md](../PHASE_5_REPORT.md)).

**Goal.** Today, a city is a flat map with dots. After Phase 6, you fly over a living miniature city in 3D: with the look of Version 1, by day, at night and in the rain, with every person, car, bus and train of the
simulation in it, moving smoothly. Cars stop at red lights, and people walk on pavements and cross on zebra crossings. The simulation still decides everything; the 3D view only shows it.

**How sure is this?** I tried the risky parts in throwaway code, which is not used further. Numbers marked *trial* come from there.

| Question | Answer |
| --- | --- |
| Can the look of Version 1 be drawn with Three.js on a Version 3 city? | **Yes.** All three cities with 10,000 people, with their real streets, buildings and traffic, were drawn with Version 1's textures, windows, sun, lamps, trees and cars |
| Do traffic lights, lanes, pavements and zebra crossings work with events only? | **Yes, on the code of Phase 5, with 10,000 people**: a Monday and a Tuesday in 6 cities of each character, and a whole week in one of each (§5.1). Lines of cars get shorter than today, and fewer people are late |
| 60 pictures a second in Safari on the M1 Pro? | **Close to it, before any tuning.** The test page showed about 60 a second in all three cities, with glow and blur, at almost full sharpness. But in 7 of 18 scenes too many pictures came late, above all when the whole city is in view (§7.2) |
| Not tried | Reflections, more than a minute in one scene, memory of the graphics chip, the train on its track, saving and loading |

This plan uses four words for how sure something is: **decided** (by the owner, earlier), **proposed** (this plan), **not proven** (an assumption, with the step that tests it), and **later** (not in this phase).

| What a phase plan must have | Where |
| --- | --- |
| 1 Objectives and outcomes | §1 |
| 2 Architecture and components | §2 |
| 3 Scope and exclusions | §3 |
| 4 Data and interfaces | §4, and the rules in §5 |
| 5 Dependencies | §6 |
| 6 Speed and other limits | §7 |
| 7 Risks | §8 |
| 8 Acceptance and tests | §9 |
| 9 The steps | §11 |
| What the owner decides | §10 |

## 1. What you get

| Step | You see |
| --- | --- |
| 1 The city stands | Every city in 3D, with streets, houses and gardens in simple colours. You turn, move and zoom, and click a building |
| 2 The look | The textures, windows, trees, sky and moving shadows of Version 1, and street lamps at night |
| 3 The speed check | The same city, smooth on the M1 Pro, also with recorded traffic in it. The numbers of a run are on the page |
| 4 Streets with rules | On the flat map: lanes, traffic lights, and people on pavements and zebra crossings |
| 5 Life in the city | Everybody and everything that moves, in 3D. Windows shine where people are awake. You click somebody and the camera follows |
| 6 Rain and lens | Rain, people with umbrellas, and others who run or stand under a roof. Wet streets with reflections, glow, and the blur that makes a city look like a model. A menu with four levels of quality |
| 7 The whole | A week in each city, all checks of the phase, and the report |

### 1.1 The look: which version leads?

**Proposed: Version 1 leads, and Version 2 lends its methods where they are faster.** The design documents name Version 2 as the look to match (RA-1). The owner said about Version 1: "I love the rendering so much". Both were compared, element by element:

| Element | Take it from | Why |
| --- | --- | --- |
| Walls, roads, pavements, roofs, grass | **Version 1**: 14 textures that are painted when the page starts | They make the biggest difference. Version 2 has plain colours and looks like a toy. No files to load |
| Windows | **Version 1**: calculated on the wall, with frames, blinds and lamps of different colours | Thousands of windows without a single extra object. New: how many shine comes from the simulation |
| Trees | **Version 1**: leaves cut out of a texture, in three levels of detail | Version 2 has balls and cones |
| Cars and people close up | **Version 1** | Better models. Far away, much simpler ones |
| Sun, sky, time of day | **Version 1** for the colours. New: at noon, light pavements no longer burn out to white | |
| Shadows | The softness of Version 1, the **method of Version 2**: they follow the camera | One shadow picture for 2 km would be 50 cm coarse. Following the camera, it is about 10 cm close up |
| Street lamps | **Version 1**: a picture of all lamp light, seen from above. New: it follows the camera too | It costs the same for 10 lamps or 3,000. Version 2 showed that every real light in Three.js is expensive |
| Wet streets, puddles, rain | **Version 1** | |
| Reflections | **Proposed: the mirror of Version 2**, which draws the scene once more, small and upside down | Measured on the M1 Pro, in Version 2: about 1 to 2.5 ms. The "ray tracing" of Version 1 is estimated at 7 ms, for all its parts, and it loses whatever is outside the picture. Only the mirror is built. The other one gets a look only if the owner does not like the mirror |
| Blur at the edges, glow, colours | The look of **Version 1**, the **method of Version 2**: at half the size | Measured there: about 1 to 1.7 ms |
| Light shafts and corner shading of Version 1 | **Nobody**, for now. Since step 3: the corners, only in the level Ultra (§5.5) | Expensive, and hard to notice. *In the trial, a dry picture at noon changes by about 1% on average when all ray effects are on. On the M1 Pro, they cost 5 to 11 ms for each picture, and in the rain only 42 to 48 pictures a second are left (§7.2)* |

The three characters use the same code, with a table of numbers for each one:

| | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Houses | Brick and glass, 3 to 8 floors, offices in the middle up to about 30 | Light walls, steep roofs, 2 to 4 floors | Small houses with roofs, 1 to 2 floors |
| Free ground | Courtyards, car parks, some green | Yards, squares, trees | Gardens with hedges |

**An honest word about empty ground.** The trial showed something that the flat map hides: in the grid city, half of the building lots are empty, and in 3D that is a lot of green nothing. So the view fills free lots with gardens, courtyards, trees,
playgrounds and car parks. They are decoration, like the height of a house: nobody goes there, and the page says so when you click one.

## 2. Architecture

```
 simulation worker                              page
┌───────────────────────────┐   questions   ┌──────────────────────────────────────────┐
│ mobility: where, when     │ ◄──────────── │ apps/web: clock, buttons, person's page  │
│ facilities: who is inside │   answers     │ packages/presentation:                   │
│ sim-host: city.map, .now, │ ────────────► │   layout → scene → camera, light, effects│
│   .moves (new)            │               │   moves → where everything is right now  │
└───────────────────────────┘               └──────────────────────────────────────────┘
```

**One new package, `packages/presentation`, and one new dependency, Three.js.** ADR-021 chose Three.js. It is bundled, so everything still works offline.

| Part of `presentation` | Job |
| --- | --- |
| `layout` | Pure functions, without Three.js: from `city.map` to blocks, pavements, places of houses, gardens, lamps, signals. The same city always gives the same layout |
| `models`, `materials` | The models, textures and shaders of Version 1, cut out of its one big file |
| `scene` | Puts them together, in squares of about 200 m, and decides what is drawn: for the picture, for the shadows and for the lamp light, each on its own |
| `motion` | Pure functions: from the movements of §4.2 to the place of everything at a moment |
| `camera`, `light`, `effects` | What the names say |

These are files in one package, not layers with interfaces of their own. There is no engine, no plug-in system, no graph of passes and no list of materials to choose from.

**The rules between the two sides:**

1. The page only asks questions. It never changes what happens in the city, wherever the camera is. The one exception is the button for rain: it sends a command, like a visitor who opens or closes a building (§5.4). So a run has the same result with the 3D view, without it, and after it is closed and opened again.
2. `presentation` uses only the *types* of the answers, and no code of the simulation. A lint rule checks this (RA-3).
3. What the view makes up by itself is decoration, and here is the whole list: the shape, height and colour of houses, what is on empty ground, clothes, colours of cars, how legs and wheels move, small gaps between people, and how rain and wet streets look.
4. **What can be seen is decided three times:** for the camera, for the shadows and for the lamps. A tower outside the picture still throws its shadow into it.

### 2.1 Simpler than the documents say

| # | The documents say | This plan | Why it is enough |
| --- | --- | --- | --- |
| S1 | Near the camera, a second, finer simulation of cars and people runs in steps of 0.1 seconds, and hands them over to the coarse one (ADR-006, ADR-013) | **None.** Every person and car is already a real one with exact times. The view calculates the smooth way in between | No border between two models, no handing over, and nothing depends on the camera. MO-4 and CS-7 have nothing left to compare |
| S2 | At 600×, invented traffic fills the streets (RA-6) | **None.** The real cars are there at every speed | |
| S3 | Ten times a second, a list with the place of everybody near the camera, in shared memory, with matching from one list to the next (ADR-004) | **Each change is sent once: a movement as a line of points with times, and also who waits, rides or has gone in (§4.2).** The view knows where somebody is at any moment until the end | Less to send, smooth at every speed, and no invented places between two lists |
| S4 | Streets have limited room, and a full street blocks the crossing behind it | **Not built.** With lights, two lanes on main streets and people who do not all leave work in the same second, most lines fit into their streets (*trial*, §5.1). The view holds back the cars that find no room (§5.1.1) | A city cannot block itself, so no rules are needed that solve this |
| S5 | A second network for people on foot, with pavements and crossings (ADR-038) | **The way is found as now, along the middle of the streets, and then laid on the pavements** (§5.2) | About half as many points to remember, and the search does not change |
| S6 | Four levels of quality with six kinds of settings each, and other limits for each level | **Four levels as one small table** (§5.5). The limits of §7 count for one of them, High | One machine is the target today, and a stronger one gets a better picture later |
| S7 | A package for the user interface, photo mode, camera flights, WebGPU, model files, hills | **None of them** (§3) | Nothing in this phase needs them |

## 3. Scope

**In:** §1. For all three characters, in both sizes, and for the district of Phase 1 (without cars, lights and pavements, as today).

**The flat map stays**, behind a button. It exists, it shows lines and delays well, and it is the way out where 3D does not work.

**Not in Phase 6:**

| | Where |
| --- | --- |
| Concerts, fires, ambulances, broken buses, and how they look | Phase 7. The view gets room for crowds: the speed check draws 1,000 people in one place (§7.2) |
| Weather that comes by itself, or that changes what people plan: they take the bus, or stay at home | No phase has it yet |
| Cities with more than 10,000 people | Phase 9 |
| Rooms inside houses, seasons, snow, fog, birds, sound | Later, if the owner wants them |
| Hills and rivers | They need another world, not another view |
| WebGPU | Later. Only worth a look if step 3 shows that WebGL is the problem |
| Drivers who avoid jams, streets that block each other, turning lanes, parking as an event | No phase needs them yet |

## 4. Data and interfaces

### 4.1 What the view gets once: `city.map`

New in the answer, all from the world as it is today:

- `streets`: for each one, its points and whether it is a main street;
- for each building, how many people it holds;
- how wide a road and a pavement are: 13 m and 3 m for a main street, and 7 m and 3 m for others. Until step 4, these numbers are in `presentation`. Then the simulation needs them too, and they move to `packs/cities`. So steps 1 to 3 change no pack, and old saves still load.

**The world does not change.** Today, the outline of a building is "drawn on the map only", and corner houses reach into the street. The view places its own house: the largest rectangle that fits into the lot and stays clear of streets and pavements.
*Trial: cutting away from the old outline is not enough. In the old town, a quarter of the houses lost their room. In the whole lot, there is room for everybody: all 24,270 buildings of 9 cities and 30 towns can be at least 6 × 6 m, and all but 9 of them 8 × 8 m.*
*Found in step 1, with 100 seeds of each character: in about one of 4,000 lots of an old town, there is not enough room beside the pavement. The house there takes a part of the pavement, but never a part of the road. Step 4 needs this: on those few metres, the pavement is narrower than 3 m.*

### 4.2 What the view gets all the time: `city.moves` (new) and `city.now`

**Everybody and everything outside of a building has exactly one state at every moment**, and keeps it until its next one. `mobility` already works like this: its table `journey` has one row for each person, with what they do right now. `city.moves` passes these states on.

```ts
/** The question `city.moves {since}`, with the `now` of the last answer, or 0. */
type CityMoves = {
  readonly now: number;
  /**
   * True: these are the states of everybody and everything that is not inside a building or parked. The view forgets all it knew.
   * False: these are the states that became known after `since`. For all others, nothing has changed.
   */
  readonly complete: boolean;
  /** Does it rain? From step 6 on. */
  readonly raining: boolean;
  readonly states: readonly State[];
};

type Thing = {
  readonly kind: 'person' | 'car' | 'bus' | 'train';
  /** The citizen, or the driver of the car. For a bus or train, a number made of its line and the start of its trip, so every trip has a new one. */
  readonly id: number;
  /** Of a person who walks or waits, from step 6 on: they have an umbrella. */
  readonly umbrella?: true;
};

/** From `from` until the next state of the same thing. A state with the same `from` replaces the earlier one. */
type State = Thing & { readonly from: number } & (
    /** x, y, time, and again: a straight line at an even speed between two points. Two times at one place: it stands there. At the end of the line, it waits for its next state. */
    | { readonly does: 'moves'; readonly line: readonly number[] }
    /** At a stop of a line, or in front of a door, alone or in a queue. */
    | { readonly does: 'waits'; readonly x: number; readonly y: number; readonly at: { readonly line: number; readonly stop: number } | { readonly facility: number } }
    /** Sits in a car, bus or train, or walks and waits beside somebody. */
    | { readonly does: 'comes along'; readonly with: Thing }
    /** A person has gone in, a car is parked, or the trip of a bus or train has ended. */
    | { readonly does: 'ends'; readonly facility?: number }
  );
```

**A whole life, state by state.** The simulation says each of these changes, and the view never guesses one because something is missing:

| What happens | New states |
| --- | --- |
| Somebody sets off, alone or with a child | The person `moves`, the child `comes along` with them |
| They come to a stop | `waits` at the stop. The child still comes along |
| The bus opens its doors | At the same moment: whoever gets off `moves` or `waits`, and whoever gets on `comes along` with the bus. So nobody is at the stop and in the bus at once, and nobody is in neither |
| The bus is full | Nothing changes, or the person `moves`, if they decide to walk |
| They walk to their car and get in | The car `moves`, and everybody in it `comes along` with it |
| The car comes to a crossing | It waits at the end of its line. Its next state is known right away: it `moves` on from the moment when it may pass |
| The car is parked | The car `ends`, and its people `wait` at the door |
| They go in, at once or after a queue | The person `ends`, with the building |
| A bus or train comes to its last stop | Everybody gets off, and the vehicle `ends`. The next trip is a new vehicle, with a new number |

**How the page asks, and what happens if it misses something:**

- It asks about ten times a second, always with the `now` of the last answer. So an answer cannot get lost: whoever asks again with the same number gets the same states again.
- **`mobility` keeps the states of the last ten minutes of the city in a list**, because its table holds only the present one. At 600×, a tenth of a second is a minute in the city, and more than half of all pieces of drives begin and end within one minute. The list is not saved and is not part of the state, like the
  walking distances that are remembered today.
- If the page asks for something older than the list, the answer is complete. That happens after a pause of the page in the background (at 600×, ten minutes of the city are one second). After loading, the list is empty, and `mobility` remembers from when on it is complete.
- **A complete answer says how things are, and not always since when.** The tables do not hold when somebody boarded, or when a waiting car came to its crossing, and that is not saved only for the view. So a state that began earlier may have `now` as its `from`. A car that waits in a line stands at the crossing, together with its next state. The order in the line follows from the moments when the cars pass.
- **After opening the view, a new city or a loaded run, the page asks with 0** and gets a complete answer. So there is only one way to begin, and it is also the way out of every problem.
- The view shows the city **0.2 seconds late** (on the clock on your wall), so that it always knows what comes next. After a complete answer, it begins at the `now` of that answer.
- *Trial: a day has about 40,000 walks. In the busiest hour, cars pass crossings 16,000 to 27,000 times. That is up to about 50 new lines a second at 5×, and about 5,000 at 600×, so 500 in one answer. How long the page needs for that is not proven; step 5 measures it.*

`city.now` stays for the numbers of each building: how many are inside, and, new, **how many of them are awake** (for the windows) and how many cars stand there. Its number of people at each stop stays too, for the flat map. The view does not need it, because it knows each person who waits.

Clicking somebody gives the number of the citizen, and the person's page of today opens.

### 4.3 The simulation

| Domain | Change |
| --- | --- |
| `mobility` | §5.1 and §5.2. The table `crossing` gets one time for each street that ends there, instead of one for the whole crossing. A vehicle gets one more event: it passes the crossing, and then opens its doors. The table `journey` also keeps the building where a walk began, because the way on the pavements depends on both doors, and must be the same after loading |
| `mobility`, in step 6 | §5.4. The command `setRain`, one saved value for whether it rains (the table `weather`), and in `journey` for each walk: how much of the way is done, and how it goes on. Until when somebody stands under a roof follows from these, so it is not saved |
| `citizens` | People leave work spread over some minutes (§5.1) |
| Packs | The program of the lights, the lanes, the widths of §4.1, and the minutes of §5.1 |

**The district stays as it is.** It has no streets for cars, so it gets no lights and no pavements, and the 5 and the 10 minutes of §5.1 do not count there. Rain is only a look there. People there do the same as at the end of Phase 5 (its criterion 11).

**Old saves.** Every save that was made before step 4 stops loading with step 4: people live by other rules then, so an older run cannot go on. That is how it was with every phase, and the message exists already: "the snapshot was made with version … of the 'core' data pack, and this build has version …". Nothing is converted.
**Nobody loses a city by this:** the page has no button for saving yet; so far, only tests and scripts save. Steps 1 to 3 change nothing here. The rain of step 6 changes the table `journey`, so the same happens once more there. The hashes change in these two steps and in no other.

## 5. The rules

### 5.1 Lanes and lights (simulation, step 4)

1. **Every crossing with three or four streets has lights** with a fixed program of 50 seconds: green for one direction, green for the other, and then 15 seconds in which all cars stop and people cross. The program starts at another moment at every crossing. So whether a light is green at a moment is a
   simple calculation, and nothing is saved for it.
2. A main street has two lanes in each direction, and any other street has one.
3. When a car comes to a crossing, it learns when it may pass: at the first moment at which its light is green and its lane is free. After each car, its lane is taken for two seconds. **Who turns left also waits for a gap in the traffic that comes the other way.** It is still one event for each crossing.
4. **A bus waits in the line like a car, passes the crossing, and stops behind it,** in a bay beside the lane. That includes the last stop of a trip. In Phase 5, it first stops at the crossing and then joins the end of the line. On the map, it then jumps back by up to 123 m, and in 3D that would look broken. *The trial below includes this.*
   Where two streets meet at a corner, there are no lights.
5. **People leave work and school spread over 5 minutes**, and not all in the same second. Without this, everybody from an office is at its door in the same second.
6. **Families set off for school 10 minutes earlier than today.** A full bus or a line of cars then no longer makes the children late.
7. Everybody plans with the lights: walks, drives and timetables count on an average wait at each crossing.

*Trial on the code of Phase 5, with 10,000 people, on a Monday and a Tuesday in 6 cities of each character (seeds 1 to 6). Today → with these rules, on average, and the worst city in brackets:*

| | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Average wait at a crossing between 17:00 and 18:00 | 24 → 20 s | 10 → 13 s | 24 → 25 s |
| The longest wait | 206 → 196 s | 205 → 77 s | 461 → 337 s |
| Cars that find a line longer than their street, 17:00 to 18:00 | 16.1 → 2.3% (3.4) | 6.6 → 0.2% (0.5) | 9.9 → 3.4% (4.8) |
| The same, 08:00 to 09:00 | 3.8 → 0% | 0.2 → 0% | 3.1 → 1.1% (2.0) |
| Workers more than 15 minutes late (limit 3%) | 1.0 → 0.2% (0.3) | 1.1 → 0.3% (0.4) | 0.9 → 0.2% (0.3) |
| Small children not at school at 08:15 (limit 1%) | 0 → 0% | 0 → 0% | 0.1 → 0% |
| Buses more than 3 minutes late, 17:00 to 18:00 | 20 → 6% (10) | 14 → 0% | 25 → 11% (22) |

One city of each character also lived a whole week, with the same picture: no small child alone or late, and every car at home at 03:00. **Point 6 is needed:** without it, up to 2.3% of the small children in the garden suburb are late, because of a full bus or a line of cars.

**How much jam stays is a choice** (§10, point 4). With 5 minutes, evenings still have jams and late buses, and up to 5% of the cars find a line that is longer than their street. With 10 minutes or more, hardly any bus is late, and nearly all lines fit. There is no number in between that gives both in every city.
*With 8 minutes, the buses of the grid city are on time (0 to 0.7% late), and the garden suburb still has long lines.* So this plan takes 5 minutes, and allows 6% too long lines (criterion 8).

**What gets lost:** in the grid city, the jam of the morning almost disappears. Cars wait 9 to 17 seconds in the line on average there, and 72 to 122 in the evening. In the garden suburb, both stay: 32 to 67 and 114 to 201 seconds (*the Reviewer's trial, 12 cities of each, without the time at the red light itself*).

#### 5.1.1 When a line is longer than its street

The simulation has no limit for the cars in a street (S4). So three things are kept apart:

1. **In the simulation,** every car is there exactly once, with its place in the line and the moment when it passes.
2. **In the view,** the cars of a line stand one behind the other, from the crossing back to the start of the street, in the order in which they came. On a main street, they fill two lanes in turn.
3. **Held back** are the cars at the end of the line for which the street has no room. They are in the city, but not drawn. As soon as there is room, the first of them appears at the start of the street. A car that comes from a building in this street stays there until then.

**One rare case:** a car whose building is in this street drives past the line in the simulation and parks on time (7 to 103 times a day in a city). The view cannot draw that without one car inside another. So such a car is not drawn from the end of the line until it stands at its building.

Whether a car is drawn or held back follows only from the states of §4.2 and the moment, and it is always one or the other. So no car can be there twice or get lost. If you follow somebody in a car that is held back, the camera waits at the start of the street, and the page says that they wait behind a full street.

*How many are they? Trial, Monday and Tuesday, 6 cities of each character:*

| | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Most cars held back at one moment, in the whole city | 36 to 63 | 3 to 17 | **46 to 218** |
| How long, for half of them | at most 40 s | at most 19 s | at most 74 s |
| The longest | 2.7 min | 1.1 min | **5.8 min** |
| Minutes a day with 20 or more | 3 to 7 | 0 | 16 to 24 |

The Reviewer counted again in 18 cities, from the moment when a car enters the street, and gets nearly the same: up to 67, 18 and 219 cars, and at most 6 minutes. The worst moment is a few minutes after 17:00. **Most of them come over a crossing, so close up you would see a car leave the crossing and fade away, and appear again later.** From above, you see a full street. That is the price of S4, and point 5 of §10 asks about it.

### 5.2 Pavements and zebra crossings (simulation, step 4)

- Everybody walks on the pavement of the side where they come from or want to go, and changes the side only at crossings with lights, with as few zebra crossings as possible. Between two doors in the same street without a crossing between them, they go straight across, and so they do between a door and a stop on the other side.
- **One function in `mobility` makes the way**, when somebody leaves: from the way along the middle of the streets, the two doors and the moment, to the points on the pavements and zebra crossings, with their times. `positionOf` reads from these points, and `city.moves` sends the same ones. So there is only one truth about where somebody walks, and the view does not move anybody from the street to the pavement.
- With lights, people start to cross only if they can reach the other side before the cars start. Cars and people never use a crossing at the same time.
- The whole way with all its waits is known when somebody leaves, because the lights have a fixed program. So a walk is still **one event**.

*Trial: a walk has 3 to 4 zebra crossings and 50 to 75 seconds of waiting. It takes about 7 minutes on average, instead of 5.5 to 6 on the same way today: 1.1 minutes longer in the garden suburb, 1.3 in the old town and 1.5 in the grid city. People plan for a little more than they need, so they are rarely late. More people take a line or the car: 7 to 9% of all ways are by line, instead of 5 to 6%. Long walks become more common: people plan
about 340 to 780 of the 40,000 walks a day with more than 30 minutes, instead of 5 to 14.*

### 5.3 How everything moves (view, step 5)

- People follow their line, at most half a metre beside it, so that two do not walk inside each other. The way they walk, their clothes and their size come from the number of the citizen and their age.
- **Everybody who waits is a real person, and not a number.** At a stop and in front of a door, they stand in rows, in the order in which they came. When somebody leaves, the others move up. So the same states always give the same places, also after the page was closed. The view keeps a list for each stop, which changes only when a new state comes, and not for every picture.
- A car drives along its lane, slows down for the line in front of it, stands behind the last car, and drives on when the first one passes. Who passes when, the simulation has decided.
- A bus stops in its bay behind the crossing, and drives back into its lane. At its first stop, it appears in the bay, and at the last one it disappears there when all are out, because Phase 5 has no depots.
- The train runs on pillars, above the houses under it, which stay lower. Stations have stairs. Who waits, stands at the foot of them.
- Cars at a building stand on up to six places next to it. The others are in a garage that you do not see.
- **At 120× and 600×, everything races.** Nothing is invented and nothing is hidden.
- **Windows:** as many shine in the evening as there are people awake, compared with how many the building holds. An office after work is dark, and a home at 23:00 too, when its people sleep.

### 5.4 Rain (simulation and view, step 6)

A button starts the rain and stops it. That is a command to the simulation, like closing a building: it is in the list of commands and in a save, so the same run with the same rain has the same result.

1. **Half of the people have an umbrella.** Who has one follows from the number of the citizen, and in a family, from the one who leads. They open it when the rain starts, walk on as before, and close it when it stops.
2. **Who has none and is on foot when the rain starts, looks for a roof:** the next door or bus stop on their own way, on their side of the street, at most 60 m ahead. They hurry there and wait until the rain stops, but **at most 5 minutes**. If it still rains then, they hurry on.
3. **Who finds no roof, or is at their goal before it, hurries on.** So does everybody without an umbrella who sets off in the rain: they come from under a roof. Nobody looks for a second roof in the same rain.
4. Hurrying is 1.6 times as fast as walking. Red lights count as always. **Whoever is on a zebra crossing without an umbrella when the rain starts or stops hurries to the other side first,** and the new times begin there. So nobody becomes slow on the road while the cars get green.
5. When the rain stops, those under a roof walk on, and those who hurry walk normally again.
6. Who waits at a stop or in front of a door stays there, under its roof.

**What stays the same:** the goal, the way, the side of the street, the lights, the timetables, all cars, buses and trains, and what people plan. They plan as if it were dry. So they can be a few minutes early or late, and miss a bus.

**No new search is needed.** The way is known since the person left. Rain only cuts it into pieces with new times, as a drive is made of pieces: hurry to the roof, wait, hurry on. When the rain starts or stops, all people on foot get their new times in one event.

**Who misses a bus** waits for the next one, as today. **Only one case is new:** somebody comes to the stop, and nothing goes there any more today. Until now, that could not happen, because every walk took exactly as long as planned. They then get the same message as somebody whom a full bus left behind, and decide again. So there is no new rule for lines.

A roof has room for everybody who stands there, and nobody gets wet, tired or ill.

*Trial on the code of Phase 5, with the times only and not the places, and the longest wait for everybody without an umbrella: rain from 07:50 to 08:50, from 17:03 to 18:05 and from 22:00 to 23:00, on a Monday and a Tuesday, in 6 cities of each character.* 640 to 1,640 people are on foot when the rain starts in the morning, and 280 to 750 of them look for a roof. In the evening, it is 1,130 to 1,570 and about 200 to 280.
*No small child was late or alone. 0.2 to 0.4% of the workers were more than 15 minutes late, as many as without rain. The buses were as punctual as before, up to one or two of 100. At 22:00, nobody was on foot. So the Reviewer forced the case of the last bus, with lines that end at 17:30: 42 people came too late, all of them decided again, and all checks held. It gets a test with fixed choices.*

### 5.5 Four levels of quality (view, step 6)

A menu on the page has Low, Medium, High and Ultra. They are one table in `presentation`, and nothing else in the program asks which level is on.

| | Low | Medium | **High** | Ultra |
| --- | --- | --- | --- | --- |
| Sharpness: drawn pixels for each point | 1 | 1.5 to 1.25 | **1.75 to 1.25** | as the screen, 2 on the Mac |
| Shadow picture | 1024 | 2048 | **4096** | 4096 |
| Trees and small things keep their details up to | half as far | three quarters as far | **as far as in step 3** | twice as far |
| Reflections in wet streets | none, only shine | none, only shine | **the mirror, at half the size** | the mirror, at full size |
| Glow | no | yes | **yes** | yes |
| Blur at the edges | no | no | **yes** | yes |
| Darker corners, and darker ground under trees | no | no | **no** | yes |

The numbers of Low, Medium and Ultra are a start. Step 6 sets them with the measurements. The upper end of High also follows from the 500 MB of §7.1: step 3 adds up 454 MB at a sharpness of 2 already, without mirror, glow and blur. So it is 1.75.

1. **High is the look of this plan, with everything on except the darker corners.** A new visitor starts with it. **All limits of §7.1 count for High on the M1 Pro, as before.** If High misses them, a lower level is no way around that: the numbers go to the owner.
2. **The level never changes by itself,** and the page remembers it on this computer. In Medium and High, only the sharpness goes down and up again within the range of the table, as point 7 of §10 says. The page shows the sharpness of the moment. In Low and Ultra it is fixed.
3. **Ultra may be slower than 60 pictures a second** on the M1 Pro, and may need more than 500 MB. The page then shows how many pictures come, and does not change anything. Both numbers are reported. It is meant for stronger computers.
4. All levels have the same textures, colours, light, people and traffic. So Low is simpler, and still the same city.
5. **The levels cannot change the city.** They are only in `presentation`, which cannot do that (§2).
6. The page can change the level at any time, and the camera stays where it is.

**Not in this phase:** the other ray effects of Version 1, a program that finds out which computer it is, and own settings for each effect. A later effect is one more row in the table.
**The darker corners of Version 1** are only in Ultra. The owner decided this on 2026-12-26, after step 3 had measured them on the M1 Pro: 0 to 2 ms for a picture at a sharpness of 1.25, and 2 to 4 ms at 2. High keeps this time for glow, blur and rain.

## 6. Dependencies

| From | What this plan needs | There? |
| --- | --- | --- |
| Phase 2 | Streets, lots and buildings | Yes, `city.map` and `world` |
| Phase 4 | Every drive as a chain of pieces with times | Yes, the tables `journey` and `crossing` |
| Phase 5 | Lines, stops, vehicles with their times, a train on a straight track | Yes. The owner accepted Phase 5 on 2026-12-26. The table `vehicle`, `lines` in the world, and `city.now`. Steps 4 to 7 need it |
| Version 1 | Its shaders, textures and models | Yes. The owner's file is not in the repository. Steps 2, 5 and 6 bring over the parts that are used, as normal code |
| Three.js | WebGL 2, instancing, shadow pictures | *Trial with 0.188: nothing was missing* |

| Phase | What this phase leaves for it |
| --- | --- |
| 7 City events | Any movement can be drawn, and crowds. A fire engine is a new model and a new `kind`. Phase 7 must add two rules: a fire engine passes red lights and lines of cars, and people who already walk need a new way when a street is closed, because their whole walk is fixed when they leave |
| 9 Scale | Measured numbers for one size, and the page that measures them |

## 7. Limits

### 7.1 The numbers

On the owner's M1 Pro, in Safari, in a window of 1600 × 1000 points, with everything on that the step has. From step 6 on, that is the level High (§5.5).

| | Limit | What is known |
| --- | --- | --- |
| **Time from one picture to the next**, 95% of all | 60 a second. Measured as at most 20 ms, because Safari rounds to whole milliseconds, and a perfect run has 16 and 17 | **Close, not reached yet** (§7.2): 17 to 30 ms |
| Half of all pictures, the slowest 1%, the slowest one | They are reported. After the first 5 seconds, none over 100 ms | not known |
| **Sharpness** at which this holds | At least 1.25 drawn pixels for each point in each direction. The screen can show 2 | *The test page ran at 2* |
| Work of the page for one picture, 95% | 8 ms | *1 to 2 ms on average in the test page* |
| From choosing a city to the first picture, without creating the run | 5 s (documents: 8 s) | *Test page on the M1 Pro: under 0.1 s for the city itself, without painting the textures* |
| Memory on the graphics chip, added up by the page | 500 MB, as in the documents for 10,000 people | *Calculated from the trial without the ray effects, for pictures, shadows and textures: about 350 MB at a sharpness of 1.25, and 520 MB at 2. So step 3 saves a little, or the sharpness stops at about 1.9* |
| Memory of the page after ten minutes | Grows by at most 1 MB a minute | not known |
| All limits of Phases 3 to 5 for the simulation | **None gets weaker** | On the M1 Pro, Phase 5 keeps all 39. In Safari, 600× is recorded from 13:41 to 19:21 (594× at the lowest); that the morning keeps it too is what the owner saw, and not a measurement |

**One exception to the 20 ms, accepted by the owner on 2026-12-27:** the scene "garden suburb, quiet street, rainy night". There, 95% of the pictures come after 25 ms. The limit stays for all other scenes. Details in the [report](../PHASE_6_REPORT.md) §6.1.

**Two limits of the documents change, and the owner decides about them (§10, point 7):**

- *400 draw calls for one picture.* The trial needs 290 to 1,200 for picture, shadows and lamp light together, with 2 to 4.4 million triangles, before any tuning. Step 3 brings them down, but the limit is the time, and the draw calls are only reported.
- *A test scene with 3,000 people and 1,500 cars near the camera (RA-2).* No Version 3 city has that: at 08:30, up to about 240 people and 190 cars were in view in the trial. This plan measures the real city, and 1,000 people in one place for the events of Phase 7.

**The time to watch in the simulation is again a wake-up of a person** (limit 0.04 ms). **Measured on the M1 Pro in Phase 5:** 0.028 to 0.030 ms. **Estimated for step 4:** laying a way on the pavements takes about 0.007 ms on average in the container, and makes 95% of all wake-ups 15 to 26% longer. So 0.032 to 0.038 ms is expected: under the
limit, but only just. Step 4 measures it first, on the M1 Pro, before anything else is built on it. **If it does not fit, step 4 stops, and the owner gets the numbers.** There is a way out, but nobody takes it silently: the pavements move into the answer for the view, and walks count on an average wait. Then the simulation has almost no extra work, but people sometimes cross while cars do. That breaks criterion 7, so **the owner decides about it**.

### 7.2 Can the Mac do it?

**The test page on the owner's M1 Pro, in Safari, with 3046 × 1792 real pixels.** That is the full sharpness of the screen, and 85% of the pixels of the window in §7.1. Every scene was measured for a little over one second.

| 18 scenes with glow and blur, before any tuning | Pictures a second | 5% of the pictures came later than | One picture alone, from start to end |
| --- | --- | --- | --- |
| Whole city from above, day | 61 to 63 | 20 to 26 ms | 17 to 19 ms |
| Whole city from above, rainy night | 61 to 62 | **27 to 30 ms** | 20 to 22 ms |
| A quarter and a street, day | 61 to 62 | 17 to 20 ms | 14 to 16 ms |
| A quarter and a street, rainy night | 61 to 62 | 17 to 27 ms | 13 to 18 ms |

**Why can a picture take 20 ms, and still 60 of them come in a second?** For the last column, the page draws one picture and waits until it is completely done, before it starts the next. Normally, nobody waits: while the graphics chip finishes one picture, the page already prepares the next one, and the chip probably starts on it too.
So the last column shows how much work there is, and not how fast the pictures come. **But work of more than 16.7 ms means that there is no room left.** Then any small disturbance makes a picture come late, and that is what the middle column shows.

What this means:

- **The look of Version 1 is possible on this Mac at about 60 a second.** That was the largest open question of this plan. (61 to 63 is a rounding error of the short measurement. Safari shows 60.)
- **The limit is not reached yet.** 11 of the 18 scenes keep it (5% later than 20 ms), and 7 do not: five of the six views of the whole city, and the garden suburb on a rainy night from nearer.
- **The view of the whole city is the hardest**, although nobody is seen in it. It has the most draw calls, 885 to 1,200, and all shadows and lamps of the city. So step 3 begins there.
- **Glow and blur are cheap:** 2 to 3 ms. **The ray effects of Version 1 are not:** 5 ms more by day, and 7 to 11 ms on a rainy night. So they stay out.
- Work that nobody has saved yet: shadows are drawn again for every picture, the last step of the blur has full size, and everything is drawn at full sharpness.
- Work that is still missing in the test: the mirror (1 to 2.5 ms), fuller gardens, the train, crowds, and the simulation that runs at the same time. A warm Mac after ten minutes was not tested either.

*On an Android phone (768 × 1416 pixels), the same page showed 21 to 39 pictures a second. That is no target, but it shows the same order of costs.*

*Version 2 on the same Mac, in Chrome and with a quarter of the pixels, needed 13.1 ms by day and 17.8 ms on a rainy night for 95% of its pictures. Version 1 reached 31 to 39 pictures a second in Safari, while the screen was recorded.*

**How it is measured.** The page has a measuring run, first in the test page and from step 3 on in the real one, where it measures each part on its own: shadows, lamp light, city, effects, and two different sharpnesses. It flies through fixed scenes: a quiet street in the garden suburb, the middle of the grid city at 08:30, the whole city from above, and 1,000 people in one place, each by day and on a rainy night.
Each scene runs for 20 seconds, and one of them for ten minutes. The page writes down:

- the time from picture to picture: half, 95%, 99%, and the slowest;
- **the work of the page** (processor) alone, and the time until the graphics chip is done, which is measured by reading back one pixel. Only the second one shows how much room is left, because Safari usually shows at most 60 a second;
- draw calls, triangles, memory, sharpness, and how long the city took to build.

**From step 6 on, High is measured in all scenes.** The other three levels run in the three hardest scenes only, and their numbers are reported: the whole grid city, a street in the garden suburb, and 1,000 people in one place in the grid city, all three on a rainy night. So the owner's run gets about three minutes longer, and not four times as long.

**If a scene is too slow**, the most expensive part that step 3 finds is made cheaper first. The means are: a smaller shadow picture, or one that is not drawn again for every picture; simpler models and trees nearer to the camera; smaller reflections; a sharpness down to 1.25; until step 6 is finished, no blur.
With these means, sizes and distances in the level High (§5.5) may shrink, and the report names each one. **To leave an effect out of High is the owner's decision.**
If it is still too slow, work stops and the owner decides between fewer effects and 30 pictures a second.

## 8. Risks

| Risk | Answer |
| --- | --- |
| Too many late pictures in Safari | §7.2. The test page is close to the limit. Step 3 measures again **before** people, rain and lens effects are built |
| The look is not what the owner loves | The owner looks at the page after steps 2, 5 and 6, next to pictures of Version 1. Step 2 comes early for that reason |
| Shadows flicker or jump when the camera moves | They move in whole steps of the shadow picture, as in Version 2. A test compares two neighbouring positions |
| At 600×, too many movements arrive at once | §4.2. Step 5 measures it. If it is too much, the page asks only for what is near the camera. That changes nothing in the city |
| A shader works in Chrome and not in Safari | Version 1's shaders already run in Safari. Every step with new shaders gets a look in Safari on the M1 Pro |
| Lights and pavements make people late | §5.1. All checks of Phases 3 to 5 stay, and step 4 is done only when they hold |
| Many people get new times in the moment when the rain starts | Up to about 1,600 in the trial. Step 6 measures it: at most 50 ms on the M1 Pro, so that nobody sees a jerk. If it is more, the work is spread over the next seconds of the city |
| Safari throws away the graphics memory when the page was in the background | The view builds itself again from `city.map` and `city.moves`. That is the same way as when it starts |
| Version 1's code is one big file where everything hangs together | The trial took 700 of its 2,144 lines and ran with a few changes. Traffic, people's decisions and events of Version 1 stay behind |
| Phase 6 gets too big | Every step stands alone. After step 5 the goal is reached. Of step 6, the effects are beauty and can be cut without loss. The people in the rain are something the owner asked for, so only the owner can cut them |

## 9. Acceptance and tests

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | **The owner likes it.** Pictures of each city by day, at sunset, at night and in the rain, from above, from the middle and from the street, next to Version 1 | RA-1, with Version 1 in place of Version 2, and without heavy rain, fog and events |
| 2 | The limits of §7.1, in all scenes of §7.2 and in all three cities, on the M1 Pro in Safari | RA-2, RA-5 and RA-7, with the scenes of §7.2 |
| 3 | **The view changes nothing.** The state hash after a day is the same without the view, with it, with a camera that flies around, and after closing and opening the view. From step 6 on, also in each of the four levels of quality, and when the level changes during the day | RA-4, WG-7 |
| 4 | `presentation` imports no code of the simulation | RA-3 |
| 5 | For 100 seeds of each character: every building has a house of at least 6 × 6 m; no house, tree or lamp stands on a road; no two houses overlap | WG-6 |
| 6 | **Everybody is where the simulation says.** For a whole day, at random moments: (a) every person, car, bus and train of the simulation has exactly one state in the view, and it is the same one; (b) whoever walks is at most 1 m from `positionOf`, and whoever waits stands at most 10 m from it; (c) a car, bus or train is at the same point along its street, up to one car length, and in its lane; (d) every car is either drawn or held back, and held back only if its street is full, in the order in which they came, or on its way past a line to its building. *For (c) and (d), a few exceptions are accepted, see below* | MO-3, without the border between two models |
| 7 | Nobody walks on a road, except on a zebra crossing or straight across to a door. No car passes a red light. **No car and no person are on the same zebra crossing at the same moment.** In the view, no two cars stand or drive inside each other. *A few exceptions are accepted, see below* | replaces A4-1, MO-4, CS-7 |
| 8 | Between 08:00 and 09:00, and between 17:00 and 18:00, at most 6% of the cars find a line longer than their street, in each city | |
| 9 | All criteria of Phases 3 to 5 still hold, with the changes of §9.1 and no others. The week runs with six seeds of each character | |
| 10 | The number of shining windows of a building follows from the people who are awake in it | |
| 11 | The camera follows a person from home to work, through a bus or a car, at 1×, 30× and 600×, and their page shows what they do | A6-2 |
| 12 | The same choice gives the same state in Node and Chromium, and after saving and loading while people wait at a light. A save from before step 4 is refused with the message of §4.3 | |
| 13 | **Rain (§5.4).** Umbrellas open and close with the rain. Everybody without one either stands under a roof for at most 5 minutes, or hurries. Everybody comes to the goal they had. With the three hours of rain of the trial, on a Monday and a Tuesday in each city, all criteria about people of Phases 3 to 5 still hold. The state is the same in Node and Chromium, and after saving while people stand under a roof | |
| 14 | **Four levels (§5.5).** The menu changes the level at once, the camera stays, the page remembers it, and no level changes by itself. The report has the speed and the memory of each level on the M1 Pro. The owner finds that all four look like the same city | R-6 |

**Since Phase 7 (ADR-045),** criterion 6 has new distances, because people and vehicles make room for each other in the picture. (b) Whoever walks is at most 1.5 m to the side of `positionOf`, and up to 3 m behind it only in the rows at a zebra crossing or while they let a car pass. Whoever leaves the rows at a stop walks back from there, up to 10 m. (c) At most 5% more of the cars and buses may be further than one car length from their place because they wait for people or catch up after it, never more than 120 m, and never the train.

**The exceptions in criteria 6 and 7.** The owner accepted them on 2026-12-26, after step 5 had measured them. The simulation has one line for all lanes of a street, with 7.5 m for each car. In the picture, each lane empties at its own speed, and a bus needs 15 m. So, over a whole day in each city:

- **6 (c):** at most 5% of the cars and buses are further than one car length from their place. *Measured in the large cities: 0.5 to 4.2%, and none in towns.* This is for a view that has watched for some minutes. One that has just begun in the rush hour can be above 5% for about a minute (6% after 15 seconds, 3% a minute later, in the grid city).
- **7, cars inside each other:** the pairs of cars and buses that touch are at most 0.5% of all cars and buses looked at. *Measured: at most 0.3%.*
- **7, cars and people:** a car that comes out of a building or goes into one may drive through people on the pavement. On a zebra crossing, it stays a rare exception. *Measured in the evening rush hour: 1 to 10 cars or buses in a city in 21 minutes.*

Step 5 found two smaller exceptions with the same cause. They were not part of that answer, and the owner was told about them afterwards, before the merge:

- **6 (d):** a car may also be held back at the door of a building, until there is a gap in its lane.
- **7, red lights:** a car that starts late in the picture may still pass when people already have green. *Measured: at most 12 of 15,500 cars.*

Everybody is still in the picture exactly once, in the right state and in the right order. `life.test.ts` checks both percentages, in towns in every run, and in large cities with `LIFE_SIZE=city`. Real lanes in the simulation would make it exact, but they need a new plan.

### 9.1 Accepted criteria that change

These come from Phases 4 and 5, and the owner has accepted them. So they are part of point 4 of §10, and nothing else changes silently.

| Accepted | With lights | Why |
| --- | --- | --- |
| **Phase 4, criterion 3:** at least three seconds between two cars at a crossing, and nobody is overtaken by somebody who came later | At least **two seconds in each lane**. Nobody is overtaken in their own lane by somebody who goes the same way | A crossing with lights lets several lanes drive at once, and who turns left waits for a gap |
| **Phase 4, criterion 5:** in the grid city and the garden suburb, a drive waits at least 60 s on average between 08:00 and 09:00, and at most 10 s at noon | Only **the wait in the line** counts, without the red light that the car would have had alone: at least 60 s between **17:00 and 18:00**, and at most 10 s at noon. *Trial: 72 to 201 s, and 0 to 1 s.* The part with a car in every household stays | Red lights alone cost 71 to 109 s for each drive at noon, so the old number would prove nothing. The jam of the morning is almost gone in the grid city (§5.1) |
| **Phase 5, criterion 4:** in the grid city and the garden suburb, on Tuesday between 17:00 and 18:00, at least 5% of the stops of the buses are reached more than 3 minutes late | **It stays for the week in which it was accepted (seed 1).** *Trial: 10% and 14%.* **New, and in addition:** seeds 1 to 6, for each of these two characters on its own. The mean of the six numbers is at least 5%, and no single city is below 1%. *Trial: grid city 3 to 10%, mean 5.9%; garden suburb 2 to 22%, mean 10%* | Phase 5 never promised it for other seeds. This is a lower limit: it makes sure that jams are felt. So a "bad" city is one where the buses are too punctual |

**So that no bad city hides behind the others,** everything else in criterion 4 of Phase 5 counts in every single city, without a mean: at least 85% of all stops at most 3 minutes late (*trial: 98.7 to 100%*), none late at noon, and the train always on time. The report lists all single numbers. The mean of the grid city has little room, so a small change in step 4 can break it. Then the owner hears about it, and the number does not just change.

**What ends:** RA-6 (invented traffic at 600×), MO-4 and CS-7 (two models that agree), because S1 and S2 leave nothing to check. The trial of close-up cars on the M1 Pro, which the roadmap wants before this plan, falls away with them.

**How it is tested:**

- **The states of §4.2:** for a day at 1× and at 600×, with random pauses of the page, the sum of all answers says the same as a complete answer at that moment: who does what, where and with whom, from then on. The same after loading a run.
- **The bus, in small worlds with fixed choices**, first on the flat map (step 4) and then in the view (step 5): it comes while cars wait in line; it takes its place in the line and passes the crossing; it drives into its bay and out again; people get on and off, and it is full; **its last stop, while cars still wait in the line**; and the last trip of the day, with people at the stops. In each one: it never jumps back, it is never there twice, and everybody is at the stop, in the bus or on foot.
- **Rain, in small worlds with fixed choices:** with and without an umbrella; a roof, no roof, and a goal that is nearer; a family; somebody on a zebra crossing; the rain stops while they wait, and it does not stop; somebody misses a bus; **the last bus of the day has gone.** The report says how much earlier or later people arrive with rain, and how many miss a bus.
- `layout` and `motion` are pure functions and get normal unit tests, for all three characters.
- **Recorded movements are the test data** for the view before step 5. A small script runs the simulation of today, writes down two minutes at 08:30 in the form of §4.2 for a part of each city, and stores it as a file below 1 MB, clearly named as a recording. The view never invents traffic to test itself.
- In Chromium, a test opens each city, by day, at night and in the rain, and checks that there is no error, that something is drawn, and that draw calls and triangles stay near the last known number. Pictures are kept for people to look at. They do not fail a test, because every graphics chip draws a little differently.
- The speed is measured only on the M1 Pro. The container cannot do it.

## 10. What the owner decides

**The owner decided all points on 2026-12-26, as this plan proposes them.** Point 6 was different at first, and has its new form here. Point 12 came last.

1. **Version 1 is the look to match**, and Version 2 lends faster methods (§1.1). The documents say Version 2. **For this, parts of Version 1's code become public:** its shaders, textures and models would be in this repository, as normal code. Until now, the file of Version 1 was kept out of it on purpose.
   *Alternative:* Version 2 as it was. It is already proven in Three.js, and plainer.
2. **No second, finer simulation near the camera** (S1, S2). What you see close up is exactly what happens, everywhere and at every speed. This replaces ADR-006 and ADR-013 for traffic and people. *(Phase 7, ADR-045: the place in the picture may now differ by the distances below criterion 6.)*
   *Alternative:* the model of the documents, with cars that overtake and people who step aside. It is several times the work, and the result would depend on where the camera is.
3. **Traffic lights at every crossing, two lanes on main streets, people on pavements and zebra crossings** (§5.1, §5.2). This changes how people live, and not only how it looks: a walk takes 1 to 1.5 minutes longer (about 7 minutes instead of 5.5 to 6), and 340 to 780 of the 40,000 walks a day are planned to take more than 30 minutes, instead of 5 to 14.
   More people take a line or the car. In return, fewer people are late than today.
   *Alternative:* everybody gives way, as today, and people walk through the cars. From above, that looks fine; from the street, it looks broken.
4. **Jams and late buses stay, but milder** (§5.1): people leave work spread over 5 minutes, and up to 6% of the cars may find a line that is longer than their street. In the grid city, the morning jam almost disappears, and the one in the evening stays. A bus stops behind the crossing instead of before it, which changes a rule of the Phase 5 plan that you approved (§5.1, rule 4).
   **For this, two criteria of Phase 4 change that you accepted, and one of Phase 5 gets an addition** (§9.1).
   *Alternative:* 15 minutes. The traffic flows, and hardly any bus is late.
5. **Streets have no limited room** (S4). ADR-040, which you accepted with Phase 4, says that streets need their real room before cars are shown close up. This plan takes that back. What you would see (§5.1.1): for some minutes after 17:00, cars at the end of very long lines are not drawn until there is room. In the garden suburb, that is up to about 220 cars at the worst moment, and one of them for 6 minutes; in the grid city up to almost 70, and in the old town hardly any. They are not lost: the simulation counts every one, and they drive on in the right order.
   *Alternative:* a full street blocks the crossing behind it. Then every car is always visible, but a city can block itself, and needs more rules against that. It is the largest piece of work that this plan leaves out. You can still ask for it after step 5, when you have seen it.
6. **People react to the rain, within limits** (§5.4): umbrellas, hurrying, and a roof for at most 5 minutes. They can come a few minutes early or late, or miss a bus. Timetables, traffic, ways and plans do not change.
   *Alternative:* rain is only a look, as this plan proposed first.
7. **Smooth before sharp.** If the Mac cannot do both, the picture gets a little softer before it gets slower than 60 a second. The time counts, not the number of draw calls, and it is measured in the real city (§7.1).
   Your Mac nearly does both already (§7.2).
   *Alternative:* always as sharp as the screen, and sometimes a picture comes late.
8. **Empty lots become gardens, courtyards and car parks** that nobody visits (§1.1).
   *Alternative:* more people in the same area. That would be another city, with new numbers for all earlier phases.
9. **Saves from before step 4 no longer load** (§4.3). The page has no button for saving yet, so no city of yours gets lost. The program refuses them with a message, and nothing is converted.
   *Alternative:* convert them. That is work for files that only tests have.
10. **A second builder for steps 1 to 3, beside Phase 5?** (§11) Decided: yes. So far, your rule was that only one thread writes code. The numbers from your Mac are good enough for this (§7.2). It needs a yes that names steps 1 to 3. **Phase 6 would then begin before Phase 5 is accepted**, and your rules ask for your clear yes to that too. The early yes covers steps 1 to 3 and the points 1, 7 and 8, which these steps need. All other points, and steps 4 to 7, wait for the end of Phase 5 and for a second yes.
    *Alternative:* one builder, and everything after Phase 5. It is calmer and costs less, and you see the city in 3D later.
11. **Two builders for a little longer** (§11): the first builder starts step 4 now, while Builder 3D finishes steps 2 and 3. Step 4 needs nothing from the 3D view, and it is not lost if the speed check fails. From step 5 on, one builder is enough.
    *Alternative:* one after the other: step 4 begins only when step 3 has passed on your Mac. It is calmer, and takes longer.
12. **Four levels of quality** (§5.5), decided later on the same day. Point 7 stays: in Medium and High, the picture gets softer before it gets slower.
    *Alternatives:* two levels, or one look with a switch for the effects, as this plan had it first.

These points become ADR-042. It holds all of them. Changes to them, to §3, or to the limits of §7 come back to the owner.

## 11. The steps

Each step is one pull request, except step 6, which has two. All of them go from this plan straight to code. If a step turns out to be unclear, it gets a short plan of its own.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 The city stands** | The package `presentation` with `layout`, `scene` and `camera`; Three.js; the new parts of `city.map` (§4.1); the page shows 3D, with the flat map behind a button; click on a building. ADR-042, the roadmap, `RENDERING_ARCHITECTURE.md` | Criteria 4 and 5. All cities, towns and the district open in Chromium and in Safari |
| **2 The look** | §1.1 without rain, reflections and lens: textures, windows (at first, from the time of day), trees, sky, sun, shadows, lamps; gardens and yards | The owner looks at it next to Version 1. Shadows are calm when the camera moves |
| **3 The speed check** | The measuring run of §7.2, with recorded movements as test data; squares, levels of detail, and the sharpness that adapts | **Criterion 2 for everything that exists so far, on the M1 Pro.** If it fails after the list of §7.2, work stops for the owner |
| **4 Streets with rules** | §4.3, §5.1, §5.2, and lights and pavements on the flat map | First the time of a wake-up on the M1 Pro, before and after (§7.1). Then criteria 7, 8, 9 and 12. A criterion that fails goes to the owner, and its number is not changed. **Once, outside the test suite: four weeks in each city with six seeds**, which is also the check of criterion 9 |
| **5 Life in the city** | `city.moves`; `motion`; people, cars, buses, the train; windows from people; click and follow | Criteria 3, 6, 10 and 11, the tests of the states and of the bus (§9), and criterion 2 again. The owner looks at it at 08:15 and 17:15 |
| **6 Rain and lens** | First §5.4 in the simulation and on the flat map, as a pull request of its own. Then umbrellas, rain, wet streets, reflections, glow, blur, colours at noon, and the levels of §5.5 with the darker corners in Ultra | Criteria 13 and 14, and the time when the rain starts (§8). Then criterion 2 again, in High. The owner chooses how strong the blur is |
| **7 The whole** | The week, the measuring run in all cities, and the report of the phase | All of §9. Then work stops for the owner's and ChatGPT's review |

**The order.** Steps 1 to 3 come first because they can still change the plan: if a city without people is too slow, nothing after it makes sense. Step 4 changes only the simulation and the flat map. Step 5 needs both.

**Two builders.** Step 1 is finished, and Builder 3D works on step 2. Step 4 changes only the simulation and the flat map, and does not need the 3D view. So (§10, point 11) **the first builder starts step 4 while the second one finishes steps 2 and 3.** Each one stays in their own files: step 4 in the simulation, the packs and the flat map, and steps 2 and 3 in `presentation` and its place in the page. Step 5 needs both: it begins when steps 3 and 4 are merged and all checks run together. From there on, one builder is enough.

If the speed check in step 3 fails, step 4 is not lost: the lights, lanes and pavements are on the flat map too.

## 12. The check against Phase 5, and two reviews

Steps 4 to 7 were first tried on throwaway buses. Then the same rules ran on the real code of Phase 5, and the Reviewer and ChatGPT looked at the plan again.

| What | Result |
| --- | --- |
| Lines, stops, vehicles, `city.map` and `city.now` | They are as this plan expected |
| The traffic rules of §5.1 | They hold without any change. The numbers in §5.1 are new |
| **A mistake in the first trial** | People who got off a bus began their walk at the door of somebody else. So walks looked longer, and more people were late than in truth. A walk takes 1 to 1.5 minutes longer, and not 2.5 |
| The time of a wake-up | Measured on the M1 Pro now, 0.028 to 0.030 ms. The estimate with pavements stays at up to 0.038 ms (limit 0.04). The Reviewer measured it too, and gets 0.032 to 0.037 |
| A bus that jumps back on the map | A known limit in the report of Phase 5. Step 4 solves it (§5.1, rule 4) |
| **What the view gets** (ChatGPT) | Corrected: only movements were described. Now everybody and everything has a state, from the first moment to the last, with one way to begin and to recover (§4.2) |
| **Cars that find no room** (ChatGPT) | Counted for the first time. In the garden suburb, there are more than expected: up to about 220 at the worst moment (§5.1.1, §10 point 5) |
| **Accepted criteria** (Reviewer and ChatGPT) | Two of Phase 4 cannot hold with lights, which the plan did not say. All changes are in §9.1 and in point 4 of §10 |
| **Rain** (the owner, with ChatGPT) | People react to it now, within the limits of §5.4. Tried in 18 cities: no child is late, and work and buses are as punctual as before |
