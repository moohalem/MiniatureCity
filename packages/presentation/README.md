# @cityscape/presentation

The city in 3D (PHASE_6_PLAN.md, ADR-042), drawn with Three.js. So far it is steps 1 to 5 of the phase: the city itself with the look
of Version 1, by day and at night, with everybody and everything that moves in it. A camera, a click on whatever there is, and following somebody. Rain, reflections and lens effects come later.

It gets the answers to `city.map` and `city.moves`, and imports no code of the simulation (RA-3; dependency-cruiser `layer-presentation`). `CityPlan` says which parts
of the answer it needs, and TypeScript checks in `apps/web` that they fit.

```ts
const view = new CityView(canvas, map, layoutCity(map, 'old-town'), (picked) => { /* a building, a person, a car, a bus, a train, an empty lot, or nothing was clicked */ });
view.hear(moves); // about ten times a second: the answer to `city.moves` with { since: view.heard }
view.city({ windows, cars, children }); // for each building, which part of its windows shines, and how many cars stand there
view.time(17.5); // the time of day, for the light
view.mark({ kind: 'person', id: 12 }); // marks somebody or something, or a building
view.follow(); // and goes along with them
view.home(); // shows the whole city
```

| File | Contents |
| --- | --- |
| `src/layout.ts` | Where everything stands: pavements around the blocks, and a house for each building. Pure, so the same city always gives the same layout |
| `src/decoration.ts` | What the view adds: lamps, road markings, trees, and something on every empty lot. Pure. Nobody in the simulation knows about it |
| `src/types.ts` | What a layout is made of |
| `src/geometry.ts` | Plane geometry, and the best rectangle in a lot |
| `src/style.ts` | The numbers that make the three characters look different |
| `src/camera.ts` | Where the camera is, how it moves, and where it may not go. Pure |
| `src/light.ts` | The light of a time of day, and which part of the city gets shadows. Pure |
| `src/motion.ts` | Where everybody and everything is in the picture, from the states of `city.moves`. Pure |
| `src/roads.ts` | A point on a street, from how far along it and how far beside its middle it is. Pure |
| `src/life.ts` | Draws people, cars, buses and trains, and the parked cars |
| `src/models.ts`, `src/shape.ts` | The shapes of people, cars, buses and trains, after those of Version 1 |
| `src/track.ts` | The track of the train on its pillars, and its stations. Pure |
| `src/pick.ts` | Which house a ray meets, or who is nearest to it |
| `src/scene.ts` | Everything that stands in the city, for the picture, for the shadows and for the lamp light |
| `src/squares.ts` | Everything that stands in the city, sorted into squares of 40 m |
| `src/sight.ts` | What a camera sees, with some room around it |
| `src/sharpness.ts` | How many pixels are drawn for each point. Less when pictures come late. Pure |
| `src/batch.ts` | Many things of one shape in one draw call |
| `src/trees.ts` | The shapes of the trees, each with five levels of detail |
| `src/shaders.ts`, `src/materials.ts` | The shaders of Version 1, cut down to what is used, and the textures that they paint when the page starts |
| `src/speed.ts` | For the speed check: a crowd of 1,000 people, and how to sum up many times. Pure |
| `src/view.ts` | The canvas: mouse, trackpad and touch, light, and drawing. It draws only when something has changed |

**A house of the view is not the outline on the flat map.** It is the best rectangle in the lot that is clear of roads and pavements, and at least 6 × 6 m.
In an old town, about one of 4,000 lots is too narrow for that. Its house takes a part of the pavement, and never a part of the road.

**How a picture is made.** The shadows of the sun or the moon are drawn into a picture of 4096 × 4096 points, and the light of all lamps from above into one of 2048 × 2048. Both
follow the camera in whole points and in few sizes. Shadows have a soft edge of about 30 cm, as in Version 1, however near the camera is. So shadows stay calm, and both are drawn again only when the camera has moved far enough or the light has changed. Then
the sky and the city are drawn, straight onto the canvas.

**Only what is in sight is drawn.** The scene copies the things of all squares in sight into one batch for each shape. So a picture needs about 30 draw calls, however many squares there are. It chooses again only
when the camera has moved by 3% of its distance or turned by 3 degrees, and once when it stops. Trees have five levels of detail by the distance of their square. From 170 m on, their leaves are solid pieces, because the graphics chip must draw everything behind leaves that are cut out. The signs and roofs of houses are drawn at every distance, and doors, lamps and what stands in gardens end at 700 m. The light changes at most ten times a second.

**How everything moves.** The simulation says for each person, car, bus and train what it does from which moment on: it moves along a line, it waits, it comes along with somebody, or it ends. The picture is 0.2 seconds
behind the last answer, so it knows what comes next. `motion` puts people beside each other and into rows where they wait, and cars into lanes, one behind the other. A car for which its street has no room is held back, and so is a car that drives past a line to its building (PHASE_6_PLAN.md §5.1.1).
From the second picture on, each car follows its place smoothly, and never goes back. When more than two seconds of the city lie between two pictures, as at 600×, everything stands at once where it belongs.

**How cars and buses turn.** The front wheels follow the way, and the rear wheels only roll after them, as in Version 1 (`put` in `motion.ts`). In a normal turn, no wheel slides,
a long bus has its rear wheels further inside, and its rear end swings out. The rear wheels of a bus steer, too, against the front wheels and half as far, so it cuts corners less.
There are no forces and no springs. Four limits:

- On a street of 7 m, a bus that turns right still rolls over the corner of the pavement with a rear wheel, up to 2.2 m inside. Without rear wheels that steer, it is 3.2 m.
- A bus that turns round at the end of its line, back into the street it came from, still slides: about 7 m at the rear and 9 m at the front, and it rolls back about 2 m. The crossing is too small for a bus of 12 m to turn round. At one stop of the garden suburb, it touches people who wait: 5 in an hour of the morning.
- Both front wheels have the same angle, and all wheels of a car turn at the same speed.
- After a complete answer or a jump in time, and always at 600×, a car is put on its way at once, with its rear wheels on the way too.


**Where the picture is not exact.** The simulation has one line for all lanes of a street, and gives each car 7.5 m in it. In the picture, each lane empties at its own speed, and a bus needs 15 m. So in the rush hour of a large city, some cars stand further back in their line than in the simulation. While many cars go over a crossing, two of them can touch for a moment.
Over a day (`LIFE_SIZE=city`), 3 to 4% of the cars and buses in the grid city and the garden suburb are more than a car length away from their place, and 0.3% or fewer touch another one. In an old town and in all towns, it is less than 1%. Cars that come out of a building or go into one also drive through people on the pavement, because the simulation has no rule for it.

**Smooth before sharp.** While the view draws all the time, it counts pictures that come more than 20 ms after the one before. When more than 5% of 60 are late, it goes from 2 pixels for each point to 1.75, 1.5 and 1.25. After ten good seconds, it tries more again.

Everything is in metres. In the layout, `y` goes to the north. In the scene, heights are `y`, and the north is at `-z`.

Tests: `test/` has the camera, the scene, small cities, and cars and a bus in small worlds with fixed choices. `apps/web/test/life.test.ts` compares a whole day of a town of each character with the simulation, at random moments
(`LIFE_SIZE=city` for large cities). `apps/web/test/layout.test.ts` checks 100 real towns and 3 real cities of each character
(`CITY_SEEDS=100` for as many cities), and `apps/web/e2e/app.spec.ts` opens all of them in Chromium.
