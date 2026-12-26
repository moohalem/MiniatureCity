# @cityscape/presentation

The city in 3D (PHASE_6_PLAN.md, ADR-042), drawn with Three.js. So far it is steps 1 to 3 of the phase: the city itself with the look
of Version 1, by day and at night, a camera, a click on a building, and what the speed check needs. People, cars, rain, reflections and lens effects come later.

It gets the answer to `city.map` and imports no code of the simulation (RA-3; dependency-cruiser `layer-presentation`). `CityPlan` says which parts
of the answer it needs, and TypeScript checks in `apps/web` that they fit.

```ts
const view = new CityView(canvas, layoutCity(map, 'old-town'), (facility, use) => { /* a building was clicked, an empty lot with its use, or neither */ });
view.time(17.5); // the time of day, for the light
view.mark(facility); // marks a building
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
| `src/pick.ts` | Which house a ray meets |
| `src/scene.ts` | Everything that stands in the city, for the picture, for the shadows and for the lamp light |
| `src/squares.ts` | Everything that stands in the city, sorted into squares of 40 m |
| `src/sight.ts` | What a camera sees, with some room around it |
| `src/sharpness.ts` | How many pixels are drawn for each point. Less when pictures come late. Pure |
| `src/batch.ts` | Many things of one shape in one draw call |
| `src/trees.ts` | The shapes of the trees, each with four levels of detail |
| `src/shaders.ts`, `src/materials.ts` | The shaders of Version 1, cut down to what is used, and the textures that they paint when the page starts |
| `src/recording.ts` | For the speed check: where everybody is in a recording of real movements, until step 5. Pure |
| `src/corners.ts` | A trial for the speed check: Version 1's darker corners. The page does not use it |
| `src/view.ts` | The canvas: mouse, trackpad and touch, light, and drawing. It draws only when something has changed |

**A house of the view is not the outline on the flat map.** It is the best rectangle in the lot that is clear of roads and pavements, and at least 6 × 6 m.
In an old town, about one of 4,000 lots is too narrow for that. Its house takes a part of the pavement, and never a part of the road.

**How a picture is made.** The shadows of the sun or the moon are drawn into a picture of 4096 × 4096 points, and the light of all lamps from above into one of 2048 × 2048. Both
follow the camera in whole points and in few sizes. Shadows have a soft edge of about 30 cm, as in Version 1, however near the camera is. So shadows stay calm, and both are drawn again only when the camera has moved far enough or the light has changed. Then
the sky and the city are drawn, straight onto the canvas.

**Only what is in sight is drawn.** The scene copies the things of all squares in sight into one batch for each shape. So a picture needs about 30 draw calls, however many squares there are. It chooses again only
when the camera has moved by 3% of its distance or turned by 3 degrees, and once when it stops. Trees have four levels of detail by the distance of their square. From 330 m on, their leaves are solid pieces, because the graphics chip must draw everything behind leaves that are cut out. The signs and roofs of houses are drawn at every distance, and doors, lamps and what stands in gardens end at 700 m. The light changes at most ten times a second.

**Smooth before sharp.** While the view draws all the time, it counts pictures that come more than 20 ms after the one before. When more than 5% of 60 are late, it goes from 2 pixels for each point to 1.75, 1.5 and 1.25. After ten good seconds, it tries more again.

Everything is in metres. In the layout, `y` goes to the north. In the scene, heights are `y`, and the north is at `-z`.

Tests: `test/` has the camera, the scene and small cities. `apps/web/test/layout.test.ts` checks 100 real towns and 3 real cities of each character
(`CITY_SEEDS=100` for as many cities), and `apps/web/e2e/app.spec.ts` opens all of them in Chromium.
