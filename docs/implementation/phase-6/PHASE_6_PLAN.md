# Phase 6 plan: the city in 3D

**Status: approved for steps 1 to 3 only**, by the owner on 2026-12-26, together with the points 1, 7, 8 and 10 of §10. A second builder builds them beside Phase 5. **Steps 4 to 7 and all other points are not approved.** They are now checked against the code of Phase 5 (all four steps), and the owner and ChatGPT decide about them next. What this check changed is in §12.

**Written against** the code of Phase 5 with all four steps, and its [plan](../phase-5/PHASE_5_PLAN.md).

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
| 6 Rain and lens | Rain, wet streets with reflections, glow, and the blur that makes a city look like a model |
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
| Light shafts and corner shading of Version 1 | **Nobody**, for now | Expensive, and hard to notice. *In the trial, a dry picture at noon changes by about 1% on average when all ray effects are on. On the M1 Pro, they cost 5 to 11 ms for each picture, and in the rain only 42 to 48 pictures a second are left (§7.2)* |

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

1. The page only asks questions. It never changes what happens in the city, wherever the camera is. So a run has the same result with the 3D view, without it, and after it is closed and opened again.
2. `presentation` uses only the *types* of the answers, and no code of the simulation. A lint rule checks this (RA-3).
3. What the view makes up by itself is decoration, and here is the whole list: the shape, height and colour of houses, what is on empty ground, clothes, colours of cars, how legs and wheels move, small gaps between people, and the weather (§5.4).
4. **What can be seen is decided three times:** for the camera, for the shadows and for the lamps. A tower outside the picture still throws its shadow into it.

### 2.1 Simpler than the documents say

| # | The documents say | This plan | Why it is enough |
| --- | --- | --- | --- |
| S1 | Near the camera, a second, finer simulation of cars and people runs in steps of 0.1 seconds, and hands them over to the coarse one (ADR-006, ADR-013) | **None.** Every person and car is already a real one with exact times. The view calculates the smooth way in between | No border between two models, no handing over, and nothing depends on the camera. MO-4 and CS-7 have nothing left to compare |
| S2 | At 600×, invented traffic fills the streets (RA-6) | **None.** The real cars are there at every speed | |
| S3 | Ten times a second, a list with the place of everybody near the camera, in shared memory, with matching from one list to the next (ADR-004) | **Each movement is sent once, as a line of points with times.** The view knows where somebody is at any moment until the end | Less to send, smooth at every speed, and no invented places between two lists |
| S4 | Streets have limited room, and a full street blocks the crossing behind it | **Not built.** With lights, two lanes on main streets and people who do not all leave work in the same second, the lines fit into their streets (*trial*, §5.1) | A city cannot block itself, so no rules are needed that solve this |
| S5 | A second network for people on foot, with pavements and crossings (ADR-038) | **The way is found as now, along the middle of the streets, and then laid on the pavements** (§5.2) | About half as many points to remember, and the search does not change |
| S6 | Four levels of quality, from Low to Ultra | **One look, and the sharpness adapts by itself.** A switch turns the effects of step 6 off | One machine is the target |
| S7 | A package for the user interface, photo mode, camera flights, WebGPU, model files, hills | **None of them** (§3) | Nothing in this phase needs them |

## 3. Scope

**In:** §1. For all three characters, in both sizes, and for the district of Phase 1 (without cars and lights, as today).

**The flat map stays**, behind a button. It exists, it shows lines and delays well, and it is the way out where 3D does not work.

**Not in Phase 6:**

| | Where |
| --- | --- |
| Concerts, fires, ambulances, broken buses, and how they look | Phase 7. The view gets room for crowds: the speed check draws 1,000 people in one place (§7.2) |
| Weather that people notice, so that they take the bus or stay at home | No phase has it yet. The owner decides when (§10, point 6) |
| Cities with more than 10,000 people | Phase 9 |
| Rooms inside houses, seasons, snow, fog, birds, umbrellas, sound | Later, if the owner wants them |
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

```ts
/** The question `city.moves {since}`: every movement that began or changed after `since`; with 0, all that are under way. */
type CityMoves = {
  readonly now: number;
  readonly moves: readonly {
    readonly kind: 'person' | 'car' | 'bus' | 'train';
    /** The citizen, the driver, or the vehicle. */
    readonly id: number;
    /** x, y, time, and again: a straight line at an even speed between two points. Two times at one place: they wait there. */
    readonly line: readonly number[];
    /** Of a car or bus that comes to a crossing: when it may pass. Missing until it is there. */
    readonly passes?: number;
    /** Who else is in it, or walks along. */
    readonly people?: readonly number[];
  }[];
};
```

- The page asks about ten times a second.
- **`mobility` keeps a short list of the movements that began lately**, because its tables hold only what is under way right now. At 600×, a tenth of a second is a minute in the city, and more than half of all pieces of drives begin and end within one minute. The list is not saved and is not part of the state, like the
  walking distances that are remembered today. It keeps the last ten minutes of the city, and older entries are dropped. If the page asks for something older, it gets everything that is under way. After loading, the list is empty, so it also remembers from when on it is complete.
- The view shows the city **0.2 seconds late** (on the clock on your wall), so that it always knows what comes next.
- *Trial: a day has about 40,000 walks. In the busiest hour, cars pass crossings 16,000 to 27,000 times. That is up to about 50 new lines a second at 5×, and about 5,000 at 600×, so 500 in one answer. How long the page needs for that is not proven; step 5 measures it.*
- `city.now` stays for the numbers of each building: how many are inside, and, new, **how many of them are awake** (for the windows) and how many cars stand there.

Clicking somebody gives the number of the citizen, and the person's page of today opens.

### 4.3 The simulation

| Domain | Change |
| --- | --- |
| `mobility` | §5.1 and §5.2. The table `crossing` gets one time for each street that ends there, instead of one for the whole crossing. A vehicle gets one more event: it passes the crossing, and then opens its doors |
| `citizens` | People leave work spread over some minutes (§5.1) |
| Packs | The program of the lights, the lanes, the widths of §4.1, and the minutes of §5.1 |

Saves from Phase 5 no longer load, and the message says why. The hashes change once, in step 4.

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
So this plan takes 5 minutes, and allows 6% too long lines (criterion 8). Some grid cities then have fewer late buses than the 5% that Phase 5 asks for in every city. So criterion 4 of Phase 5 counts the average of six seeds from now on.

A line that is still longer than its street is drawn up to the start of the street. The cars behind it appear when there is room. A car that leaves a building does not wait for a gap in the traffic, so the view moves it back a little until it has room.

### 5.2 Pavements and zebra crossings (simulation, step 4)

- Everybody walks on the pavement of the side where they come from or want to go, and changes the side only at crossings with lights, with as few zebra crossings as possible. Between two doors in the same street without a crossing between them, they go straight across.
- With lights, people start to cross only if they can reach the other side before the cars start. Cars and people never use a crossing at the same time.
- The whole way with all its waits is known when somebody leaves, because the lights have a fixed program. So a walk is still **one event**.

*Trial: a walk has 3 to 4 zebra crossings and 50 to 75 seconds of waiting. It takes about 7 minutes on average, instead of 5.5 to 6 on the same way today. People plan about 1.5 minutes more than they need, so they are rarely late. More people take a line or the car: 7 to 9% of all ways are by line, instead of 5 to 6%. Long walks become more common: people plan
about 340 to 780 of the 40,000 walks a day with more than 30 minutes, instead of 5 to 14.*

### 5.3 How everything moves (view, step 5)

- People follow their line. The way they walk, their clothes and their size come from the number of the citizen and their age.
- A car drives along its lane, slows down for the line in front of it, stands behind the last car, and drives on when the first one passes. Who passes when, the simulation has decided.
- The train runs on pillars, above the houses under it, which stay lower. Stations have stairs. Who waits, stands at the foot of them.
- Cars at a building stand on up to six places next to it. The others are in a garage that you do not see.
- **At 120× and 600×, everything races.** Nothing is invented and nothing is hidden.
- **Windows:** as many shine in the evening as there are people awake, compared with how many the building holds. An office after work is dark, and a home at 23:00 too, when its people sleep.

### 5.4 Rain (view, step 6)

A button makes it rain. That is only a look: nobody in the city notices, and the page says so.

## 6. Dependencies

| From | What this plan needs | There? |
| --- | --- | --- |
| Phase 2 | Streets, lots and buildings | Yes, `city.map` and `world` |
| Phase 4 | Every drive as a chain of pieces with times | Yes, the tables `journey` and `crossing` |
| Phase 5 | Lines, stops, vehicles with their times, a train on a straight track | Yes, the table `vehicle`, `lines` in the world, and `city.now`. Steps 4 to 7 need it |
| Version 1 | Its shaders, textures and models | Yes. The owner's file is not in the repository. Steps 2, 5 and 6 bring over the parts that are used, as normal code |
| Three.js | WebGL 2, instancing, shadow pictures | *Trial with 0.188: nothing was missing* |

| Phase | What this phase leaves for it |
| --- | --- |
| 7 City events | Any movement can be drawn, and crowds. A fire engine is a new model and a new `kind`. Phase 7 must add two rules: a fire engine passes red lights and lines of cars, and people who already walk need a new way when a street is closed, because their whole walk is fixed when they leave |
| 9 Scale | Measured numbers for one size, and the page that measures them |

## 7. Limits

### 7.1 The numbers

On the owner's M1 Pro, in Safari, in a window of 1600 × 1000 points, with everything on that the step has.

| | Limit | What is known |
| --- | --- | --- |
| **Time from one picture to the next**, 95% of all | 60 a second. Measured as at most 20 ms, because Safari rounds to whole milliseconds, and a perfect run has 16 and 17 | **Close, not reached yet** (§7.2): 17 to 30 ms |
| Half of all pictures, the slowest 1%, the slowest one | They are reported. After the first 5 seconds, none over 100 ms | not known |
| **Sharpness** at which this holds | At least 1.25 drawn pixels for each point in each direction. The screen can show 2 | *The test page ran at 2* |
| Work of the page for one picture, 95% | 8 ms | *1 to 2 ms on average in the test page* |
| From choosing a city to the first picture, without creating the run | 5 s (documents: 8 s) | *Test page on the M1 Pro: under 0.1 s for the city itself, without painting the textures* |
| Memory on the graphics chip, added up by the page | 500 MB, as in the documents for 10,000 people | *Calculated from the trial without the ray effects, for pictures, shadows and textures: about 350 MB at a sharpness of 1.25, and 520 MB at 2. So step 3 saves a little, or the sharpness stops at about 1.9* |
| Memory of the page after ten minutes | Grows by at most 1 MB a minute | not known |
| All limits of Phases 3 to 5 for the simulation | **None gets weaker** | See below |

**Two limits of the documents change, and the owner decides about them (§10, point 7):**

- *400 draw calls for one picture.* The trial needs 290 to 1,200 for picture, shadows and lamp light together, with 2 to 4.4 million triangles, before any tuning. Step 3 brings them down, but the limit is the time, and the draw calls are only reported.
- *A test scene with 3,000 people and 1,500 cars near the camera (RA-2).* No Version 3 city has that: at 08:30, up to about 240 people and 190 cars were in view in the trial. This plan measures the real city, and 1,000 people in one place for the events of Phase 7.

**The time to watch in the simulation is again a wake-up of a person** (limit 0.04 ms). Phase 5 took 0.028 to 0.030 ms on the M1 Pro. Laying a way on the pavements takes about 0.007 ms on average in the container, and makes 95% of all wake-ups 17 to 26% longer. So 0.034 to 0.038 ms is expected: under the
limit, but only just. Step 4 measures it first, before anything else is built on it. If it does not fit, there is a way out: the pavements move into the answer for the view, and walks count on an average wait. Then the simulation has almost no extra work, but people sometimes cross while cars do. That breaks criterion 7, so **the owner decides about it**.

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

**If a scene is too slow**, the most expensive part that step 3 finds is made cheaper first. The means are: a smaller shadow picture, or one that is not drawn again for every picture; simpler models and trees nearer to the camera; smaller reflections; a sharpness down to 1.25; no blur at first.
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
| Safari throws away the graphics memory when the page was in the background | The view builds itself again from `city.map` and `city.moves`. That is the same way as when it starts |
| Version 1's code is one big file where everything hangs together | The trial took 700 of its 2,144 lines and ran with a few changes. Traffic, people's decisions and events of Version 1 stay behind |
| Phase 6 gets too big | Every step stands alone. After step 5 the goal is reached; step 6 is beauty, and can be cut without loss |

## 9. Acceptance and tests

| # | Criterion | Roadmap |
| --- | --- | --- |
| 1 | **The owner likes it.** Pictures of each city by day, at sunset, at night and in the rain, from above, from the middle and from the street, next to Version 1 | RA-1, with Version 1 in place of Version 2, and without heavy rain, fog and events |
| 2 | The limits of §7.1, in all scenes of §7.2 and in all three cities, on the M1 Pro in Safari | RA-2, RA-5 and RA-7, with the scenes of §7.2 |
| 3 | **The view changes nothing.** The state hash after a day is the same without the view, with it, with a camera that flies around, and after closing and opening the view | RA-4, WG-7 |
| 4 | `presentation` imports no code of the simulation | RA-3 |
| 5 | For 100 seeds of each character: every building has a house of at least 6 × 6 m; no house, tree or lamp stands on a road; no two houses overlap | WG-6 |
| 6 | **Everybody is where the simulation says.** For a whole day and at random moments, everybody in the view is at the same place as in `positionOf`, up to one metre, and up to one car length for cars in a line. Nobody is missing or there twice | MO-3, without the border between two models |
| 7 | Nobody walks on a road, except on a zebra crossing or straight across to a door. No car passes a red light. **No car and no person are on the same zebra crossing at the same moment.** In the view, no two cars stand or drive inside each other | replaces A4-1, MO-4, CS-7 |
| 8 | Between 08:00 and 09:00, and between 17:00 and 18:00, at most 6% of the cars find a line longer than their street, in each city | |
| 9 | All criteria of Phases 3 to 5 still hold over the week, with six seeds of each character. Criterion 4 of Phase 5 (late buses) counts the average of the six | |
| 10 | The number of shining windows of a building follows from the people who are awake in it | |
| 11 | The camera follows a person from home to work, through a bus or a car, at 1×, 30× and 600×, and their page shows what they do | A6-2 |
| 12 | The same choice gives the same state in Node and Chromium, and after saving and loading while people wait at a light | |
| 13 | A child of 8 can use it: one hand on the trackpad, a button that brings the whole city back, and the camera never goes below the ground or gets lost | |

**What ends:** RA-6 (invented traffic at 600×), MO-4 and CS-7 (two models that agree), because S1 and S2 leave nothing to check. The trial of close-up cars on the M1 Pro, which the roadmap wants before this plan, falls away with them.

**How it is tested:**

- `layout` and `motion` are pure functions and get normal unit tests, for all three characters.
- **Recorded movements are the test data** for the view before step 5. A small script runs the simulation of today, writes down two minutes at 08:30 in the form of §4.2 for a part of each city, and stores it as a file below 1 MB, clearly named as a recording. The view never invents traffic to test itself.
- In Chromium, a test opens each city, by day, at night and in the rain, and checks that there is no error, that something is drawn, and that draw calls and triangles stay near the last known number. Pictures are kept for people to look at. They do not fail a test, because every graphics chip draws a little differently.
- The speed is measured only on the M1 Pro. The container cannot do it.

## 10. What the owner decides

**Already decided on 2026-12-26: points 1, 7, 8 and 10. Still open: points 2, 3, 4, 5, 6 and 9, and the start of steps 4 to 7.**

1. **Version 1 is the look to match**, and Version 2 lends faster methods (§1.1). The documents say Version 2. **For this, parts of Version 1's code become public:** its shaders, textures and models would be in this repository, as normal code. Until now, the file of Version 1 was kept out of it on purpose.
   *Alternative:* Version 2 as it was. It is already proven in Three.js, and plainer.
2. **No second, finer simulation near the camera** (S1, S2). What you see close up is exactly what happens, everywhere and at every speed. This replaces ADR-006 and ADR-013 for traffic and people.
   *Alternative:* the model of the documents, with cars that overtake and people who step aside. It is several times the work, and the result would depend on where the camera is.
3. **Traffic lights at every crossing, two lanes on main streets, people on pavements and zebra crossings** (§5.1, §5.2). A walk gets about one and a half minutes longer on average, and 1 to 2% of all walks are planned to take more than 30 minutes. Today it is almost none.
   *Alternative:* everybody gives way, as today, and people walk through the cars. From above, that looks fine; from the street, it looks broken.
4. **Jams and late buses stay, but milder** (§5.1): people leave work spread over 5 minutes, and up to 6% of the cars may find a line that is longer than their street. Late buses are then an average over several cities, and not a must in each one. A bus stops behind the crossing instead of before it, which changes a rule of the Phase 5 plan that you approved (§5.1, rule 4).
   *Alternative:* 15 minutes. The traffic flows, and hardly any bus is late.
5. **Streets have no limited room** (S4). ADR-040, which you accepted with Phase 4, says that streets need their real room before cars are shown close up. This plan takes that back. What you would see: at the end of a very long line, some cars are missing until there is room.
   *Alternative:* a full street blocks the crossing behind it. Then a city can block itself, and needs more rules against that.
6. **Rain is only a look** (§5.4), and the people do not notice it.
   *Alternative:* no rain in this phase, until the city has real weather.
7. **Smooth before sharp.** If the Mac cannot do both, the picture gets a little softer before it gets slower than 60 a second. The time counts, not the number of draw calls, and it is measured in the real city (§7.1).
   Your Mac nearly does both already (§7.2).
   *Alternative:* always as sharp as the screen, and sometimes a picture comes late.
8. **Empty lots become gardens, courtyards and car parks** that nobody visits (§1.1).
   *Alternative:* more people in the same area. That would be another city, with new numbers for all earlier phases.
9. **Saves from Phase 5 end** (§4.3).
10. **A second builder for steps 1 to 3, beside Phase 5?** (§11) Decided: yes. So far, your rule was that only one thread writes code. The numbers from your Mac are good enough for this (§7.2). It needs a yes that names steps 1 to 3. **Phase 6 would then begin before Phase 5 is accepted**, and your rules ask for your clear yes to that too. The early yes covers steps 1 to 3 and the points 1, 7 and 8, which these steps need. All other points, and steps 4 to 7, wait for the end of Phase 5 and for a second yes.
    *Alternative:* one builder, and everything after Phase 5. It is calmer and costs less, and you see the city in 3D later.

These points become ADR-042. After an early yes, it holds only the points 1, 7, 8 and 10, and the others are added after the second yes. Changes to them, to §3, or to the limits of §7 come back to the owner.

## 11. The steps

Each step is one pull request. All of them go from this plan straight to code. If a step turns out to be unclear, it gets a short plan of its own.

| Step | Changes | Done when |
| --- | --- | --- |
| **1 The city stands** | The package `presentation` with `layout`, `scene` and `camera`; Three.js; the new parts of `city.map` (§4.1); the page shows 3D, with the flat map behind a button; click on a building. ADR-042, the roadmap, `RENDERING_ARCHITECTURE.md` | Criteria 4, 5 and 13. All cities, towns and the district open in Chromium and in Safari |
| **2 The look** | §1.1 without rain, reflections and lens: textures, windows (at first, from the time of day), trees, sky, sun, shadows, lamps; gardens and yards | The owner looks at it next to Version 1. Shadows are calm when the camera moves |
| **3 The speed check** | The measuring run of §7.2, with recorded movements as test data; squares, levels of detail, and the sharpness that adapts | **Criterion 2 for everything that exists so far, on the M1 Pro.** If it fails after the list of §7.2, work stops for the owner |
| **4 Streets with rules** | §4.3, §5.1, §5.2, and lights and pavements on the flat map | First the time of a wake-up, before and after (§7.1). Then criteria 7, 8, 9 and 12. **Once, outside the test suite: four weeks in each city with six seeds**, which is also the check of criterion 9 |
| **5 Life in the city** | `city.moves`; `motion`; people, cars, buses, the train; windows from people; click and follow | Criteria 3, 6, 10 and 11, and criterion 2 again. The owner looks at it at 08:15 and 17:15 |
| **6 Rain and lens** | §5.4, wet streets, reflections, glow, blur, colours at noon | Criterion 2 again, with everything on. The owner chooses how strong the blur is |
| **7 The whole** | The week, the measuring run in all cities, and the report of the phase | All of §9. Then work stops for the owner's and ChatGPT's review |

**The order.** Steps 1 to 3 come first because they can still change the plan: if a city without people is too slow, nothing after it makes sense. Step 4 changes only the simulation. Step 5 needs both.

**Two builders.** The second builder works on steps 1 to 3 since 2026-12-26. Step 4 changes only the simulation and the flat map, and does not need the 3D view. So with the owner's yes, **the first builder can start step 4 when Phase 5 is accepted, while the second one finishes steps 2 and 3.** Step 5 needs both, and from there on one builder is enough.

If the speed check in step 3 fails, step 4 is not lost: the lights, lanes and pavements are on the flat map too.

## 12. The check against Phase 5

Steps 4 to 7 were first tried on throwaway buses. Now the same rules ran on the real code of Phase 5.

| What | Result |
| --- | --- |
| Lines, stops, vehicles, `city.map` and `city.now` | They are as this plan expected. Nothing in steps 5 to 7 changes |
| The traffic rules of §5.1 | They hold without any change. The numbers in §5.1 are new |
| **A mistake in the first trial** | People who got off a bus began their walk at the door of somebody else. So walks looked longer, and more people were late than in truth. A walk takes 1.5 minutes longer, and not 2.5 |
| The time of a wake-up | Measured on the M1 Pro now, 0.028 to 0.030 ms. The estimate with pavements stays at up to 0.038 ms (limit 0.04) |
| A bus that jumps back on the map | A known limit in the report of Phase 5. Step 4 solves it (§5.1, rule 4) |
