# Version 2 asset and reuse audit

**Audited state:** tag `v2.0-final` (`phase-8-city-life` @ `ec00136` + archived review docs).
**Also checked:** the local Version 2 working copy on the author's MacBook Pro (read-only),
including Git-ignored folders.
**Purpose:** list everything in Version 2 that could be reused by Cityscape 3.0, classify it,
and keep reusable assets apart from legacy simulation code. This audit approves nothing for
porting by itself: a candidate is ported only when the Version 3 architecture has a slot for it
and the port is recorded here.

## 1. Summary

- **There are no Blender files, meshes, textures, HDRIs, fonts or audio in Version 2.** Neither
  the repository (any branch) nor the local working copy holds `.blend`, `.glb/.gltf`, `.fbx`,
  `.obj`, `.ktx2`, `.hdr`, `.exr`, `.jpg`, `.tga` or `.psd` files. Every building, vehicle,
  pedestrian, texture, window pattern, sky and puddle was generated in code. The "asset base" of
  Version 2 is therefore **procedural recipes, GLSL shaders and tuned parameters**, not files.
- The only binary files are 24 PNG screenshots (24 MB) in `docs/`, plus Git-ignored local
  folders: `snapshots/` (184 MB of verification screenshots) and `dist/` (1.1 MB build output).
  The ignored folders were not committed; they stay on the local machine.
- Reusable value splits into four kinds: (A) GLSL shaders, (B) procedural geometry recipes,
  (C) algorithms and tuned parameters, (D) test and benchmark tooling. Simulation orchestration,
  system boundaries and data structures are **not** carried over (see section 6).

## 2. What was copied into `v3-development`

| Copied to | From `v2.0-final` | Why |
| --- | --- | --- |
| `assets/v2-reference/shaders/` (23 files, 1,107 lines) | `src/assets/shaders/` | Highest-value visual assets; self-contained text files. |
| `assets/v2-reference/screenshots/` (24 files) | `docs/*.png` | The visual target for Version 3 rendering. |

Nothing else was copied. TypeScript recipes and algorithms are referenced by path at the tag and
ported only when needed.

## 3. Classification key

| Verdict | Meaning |
| --- | --- |
| **Port** | Worth porting largely as-is, behind a Version 3 interface. |
| **Port with rewrite** | The idea and tuned numbers are valuable; the code is coupled to Version 2 data structures and must be rewritten. |
| **Reference** | Read it for behaviour, numbers or lessons; do not port the code. |
| **Discard** | Not useful for Version 3. |

## 4. Asset inventory

### A. GLSL shaders (`assets/v2-reference/shaders/`)

All are written against Three.js `ShaderMaterial` / `onBeforeCompile` conventions and V2
uniform names, so each needs adapting to the Version 3 material contract.

| Shader | Lines | Purpose | Verdict |
| --- | --- | --- | --- |
| `cityFacade.glsl` | 80 | Procedural window grids (punched, curtain wall, shopfront, industrial, house), `fwidth` anti-aliasing, per-window glass tint, night glow | **Port with rewrite**: Version 3 must drive window lighting from real building occupancy (V2 used a global `uLit` curve). |
| `city.vert/frag.glsl` | 46 | Shared building material, per-vertex roughness/metalness | Port |
| `cityWet.glsl`, `groundWet.glsl`, `ground.frag.glsl` | 189 | Wet darkening, drainage-guided puddles, rain ripples | Port |
| `cityRefl.glsl` | 59 | Bounded planar reflection sampling | Port (paired with `PlanarReflection.ts` logic) |
| `sky.vert/frag.glsl` | 119 | Sky dome, drifting cloud deck, stars | Port |
| `lightPool.*`, `lampBeam.*` | 133 | Street-lamp ground pools and volumetric beams | Port |
| `vehicleBeam.*`, `vehicleSpill.*` | 129 | Headlight beams, brake/emergency light spill | Port |
| `opticsCoc/Blur/Composite.frag.glsl`, `tiltShift.frag.glsl` | 265 | Depth of field and tilt-shift | Port |
| `grade.frag.glsl`, `fullscreen.vert.glsl` | 87 | Colour grade, CA, vignette | Port |

### B. Procedural geometry recipes (TypeScript, at `v2.0-final`)

| Source | Lines | Contents | Verdict |
| --- | --- | --- | --- |
| `src/world/Buildings.ts` | 593 | 12 building recipes (detached, terraced, apartment ± shops, shops, office, high-rise, industrial, hospital, police, fire, town hall, school) producing `Primitive` lists | **Port with rewrite** into the Version 3 *building visual recipe* layer. In V2 the recipe also decided the building's function; in V3 the semantic building (type, capacities, entrances) is decided first and the recipe only draws it. |
| `src/world/LotFrame.ts` | 151 | Lot-local (frontage, depth) frame that makes recipes orientation-free | Port. Generalise to non-rectangular parcels. |
| `src/world/Palette.ts` | 127 | Art-directed sRGB palettes | Port as data (JSON). |
| `src/world/Parks.ts`, `Vegetation.ts` | 255 | Park layouts (cross, diagonal, pond), tree kinds | Port with rewrite (V3 parks must emit walkable semantic features, not only geometry). |
| `src/renderer/vehicles/BodyGeometry.ts`, `BodyStyles.ts` | 1,431 | Extruded, bevelled bodies for 10 vehicle classes, arches, per-vertex material channels | Port. These are pure visual generators. |
| `src/renderer/vehicles/WheelGeometry.ts`, `WheelLayout.ts`, `VehicleWheels.ts` | ~1,000 | Lathed tyres, rims, hubs, twin rears | Port |
| `src/renderer/vehicles/VehicleLights.ts` | 319 | Per-class lamp layouts, deterministic emergency flash patterns | Port |
| `src/simulation/traffic/VehicleMechanics.ts` | 186 | Dimensions, axles, wheelbases, steering and suspension specs for 10 classes | **Port as data**. In V3 the sim needs only length/width/performance; the rest is presentation data. |
| `src/renderer/PedestrianView.ts`, `Models.ts` | 666 | Three instanced box bodies posed in the vertex shader (stride, sit, talk, umbrella, parcel) | Port with rewrite: V3 needs more silhouettes and an animation-state contract from the sim snapshot. |
| `src/renderer/EventView.ts` | 227 | Stalls, stages, cones, barriers, tape | Port with rewrite (props become data-driven event layouts). |

### C. Algorithms and tuned parameters

| Source | Contents | Verdict |
| --- | --- | --- |
| `src/core/Random.ts` | Mulberry32 streams, `fork(label)`, FNV-1a and lowbias32 hashes | **Reference.** The fork-per-stage discipline carries over. V3 uses counter-based keyed randomness for agents (see ADRs). The hashes can be reused. |
| `src/core/Clock.ts` | Fixed-step accumulator with catch-up cap and `alpha` | Reference. V3 separates the sim clock (worker) from the render clock. |
| `src/simulation/traffic/Vehicle.ts`, `TrafficSystem.ts` | IDM parameters, weather `drivingConditions`, junction reservations with conflict matrices, gridlock watchdog | **Port with rewrite**: the car-following model and tuned constants are good; the system that also generates demand is not. |
| `src/simulation/traffic/TrafficNetwork.ts` | Lane + Bézier turn edges, conflict clearance, curb slots, bus stops | Port with rewrite for a general (non-grid) road graph. |
| `src/simulation/traffic/Signals.ts` | Actuated two-phase controller with pedestrian demand and emergency pre-emption | Port with rewrite (multi-phase plans). |
| `src/simulation/traffic/VehicleDynamics.ts` | Ackermann steering, non-holonomic rear-axle tractrix, suspension roll/pitch/heave, `RenderPose` | **Port into presentation.** It never fed back into traffic in V2; in V3 it moves out of the simulation entirely. |
| `src/simulation/pedestrians/PedNetwork.ts` | Sidewalk band graph, crossings mapped to lanes, door edges, stamped-buffer A* | Port with rewrite (general geometry). |
| `src/simulation/pedestrians/PedestrianSystem.ts` | Local avoidance, group formation, crossing safety (`CrosswalkGate`, Phase 8D.3a proofs), bus boarding | **Reference.** The 2,300+ line system mixes six responsibilities; its behaviours and the crossing-safety invariants are valuable specifications, the code is not. |
| `src/simulation/Environment.ts`, `Weather.ts` | Weather state machine, seeded 3-hour automatic weather, wetness and puddle dynamics | Port (already pure and deterministic). |
| `src/simulation/Calendar.ts` | Weekday/weekend/holiday calendar with seeded holidays | Port |
| `src/environment/DayNight.ts`, `Atmosphere.ts` | 9-phase sun/sky lighting model, weathered lighting, PMREM capture | Port |
| `src/renderer/Shadows.ts`, `PlanarReflection.ts`, `WetSurface.ts`, `DynamicLightPool.ts`, `QualitySettings.ts`, `PostProcessing.ts`, `CameraOptics.ts`, `OpticsBlurPass.ts`, `SceneManager.ts` (chunked batching) | Rendering techniques with measured budgets | Port, adapted to the V3 render contract. |
| `src/camera/CameraController.ts` | Damped orbit/pan/zoom-to-cursor | Port |
| `src/simulation/citylife/*` | Building profiles, destination index (CSR buckets), archetype schedules, behaviour LOD 0–3 | **Reference.** Useful tables (opening hours, archetype shares, schedule templates) to seed V3 data files; the modules were bolted onto V2's pedestrian system and are not ported. |
| `src/simulation/events/CityEvents.ts` | Event lifecycle, daily programme, layouts | Reference. |

### D. Tooling

| Source | Verdict |
| --- | --- |
| `scripts/verify-dist.mjs`, `browser.mjs`, `snapshot.mjs` (headless Chrome verification and scripted screenshots) | Port with rewrite into `tools/`. |
| `scripts/bench-browser.mjs`, `bench-soak.mjs`, `bench/` | Port the method (percentiles, soak sampling); V3 benchmarks are defined in `PERFORMANCE_STRATEGY.md`. |
| `scripts/*views.json` (camera bookmarks) | Reference. |
| Golden-hash determinism tests (`tests/vehicle-dynamics.test.ts`) | Reference: the practice is kept, the hashes are not. |
| `bench/results/*.json`, `docs/audit-data/` | Reference: baseline numbers to compare V3 against. |

## 5. Separation rules for Version 3

1. Reusable assets live in `assets/`. Code lives in `packages/` and `apps/`. They never mix.
2. `assets/v2-reference/` is read-only reference. V3 code never imports from it; a ported shader
   is copied into the renderer package and adapted there.
3. No Version 2 TypeScript is copied into `v3-development`. Ports are rewrites against V3
   interfaces, each recorded in the table above (change the verdict to "Ported in <commit>").
4. New source art (for example Blender files or texture sources) goes in a new `assets/`
   subfolder and is tracked with Git LFS once the asset pipeline in
   `RENDERING_ARCHITECTURE.md` is approved.

## 6. What is deliberately not carried over

These are Version 2 architectural foundations that Version 3 replaces. They are listed so that
"reuse for convenience" does not reintroduce them.

- The single 30 Hz loop that steps every system, and the split time base in which movement runs
  in real seconds while schedules run in accelerated game time (`SimTime.advance` multiplies by
  `timeScale`, while `TrafficSystem` and `PedestrianSystem` integrate with the unscaled step).
- Subsystems that create their own demand (`TrafficSystem.manageTrips` random trips,
  `pedestrianDemand` curves, anonymous driver/courier staff pools).
- The rectangular-grid-only road and block model (`RoadNetwork` is an `nx × nz` grid).
- Building function derived from the visual recipe, and `occupants` as a static estimate.
- `PedestrianSystem` as the owner of citizens, households, trips, transit riding and event crowds.
- Composition-root wiring that steps subsystems directly (`Application` warm-up loop).
- The single-file `file://` build as the only distribution target (see the ADRs on workers).
