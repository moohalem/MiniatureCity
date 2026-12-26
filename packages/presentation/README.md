# @cityscape/presentation

The city in 3D (PHASE_6_PLAN.md, ADR-042), drawn with Three.js. So far it is step 1 of the phase: streets, pavements, houses and grass in simple
colours, a camera, and a click on a building.

It gets the answer to `city.map` and imports no code of the simulation (RA-3; dependency-cruiser `layer-presentation`). `CityPlan` says which parts
of the answer it needs, and TypeScript checks in `apps/web` that they fit.

```ts
const view = new CityView(canvas, layoutCity(map, 'old-town'), (facility) => { /* a building was clicked, or none */ });
view.mark(facility); // marks a building
view.home(); // shows the whole city
```

| File | Contents |
| --- | --- |
| `src/layout.ts` | Where everything stands: pavements around the blocks, and a house for each building. Pure, so the same city always gives the same layout |
| `src/geometry.ts` | Plane geometry, and the best rectangle in a lot |
| `src/style.ts` | The numbers that make the three characters look different |
| `src/camera.ts` | Where the camera is, how it moves, and where it may not go. Pure |
| `src/pick.ts` | Which house a ray meets |
| `src/scene.ts` | The meshes |
| `src/view.ts` | The canvas: mouse, trackpad and touch, light, and drawing. It draws only when something has changed |

**A house of the view is not the outline on the flat map.** It is the best rectangle in the lot that is clear of roads and pavements, and at least 6 × 6 m.
In an old town, about one of 4,000 lots is too narrow for that. Its house takes a part of the pavement, and never a part of the road.

Everything is in metres. In the layout, `y` goes to the north. In the scene, heights are `y`, and the north is at `-z`.

Tests: `test/` has the camera, the scene and small cities. `apps/web/test/layout.test.ts` checks 100 real towns and 3 real cities of each character
(`CITY_SEEDS=100` for as many cities), and `apps/web/e2e/app.spec.ts` opens all of them in Chromium.
