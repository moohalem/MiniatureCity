# Miniature City 2.0

A procedural, living miniature-city diorama built with TypeScript, Three.js and
custom GLSL. Delivered as one standalone, offline HTML file:
**`dist/miniature-city-2.html`**.

## Commands

You need Node.js 20 or newer.

| Command | What it does |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run dev` | Start the dev server at http://localhost:5173 |
| `npm test` | Run unit tests (Vitest) |
| `npm run typecheck` | Run the TypeScript strict type check |
| `npm run build` | Type-check, bundle into one file, rename it to `dist/miniature-city-2.html`, and run static standalone checks |
| `npm run verify [shotsDir]` | Run the static checks again, then open the built file from `file://` in headless Chrome. It fails on any network request, console error or uncaught exception. It also exercises quality presets, regeneration and WebGL context loss/restore, and saves screenshots. |
| `npm run bench` | Headless pedestrian + traffic + city-life benchmark (normal and stress populations, and evenings with events running). Reports tick average, p95, p99, max and heap. Writes `bench/results/pedestrians.json`. |
| `npm run bench:browser [-- --quick]` | Browser benchmark of the built file: 8×8 and 14×14 × day/night/rain/heavy rain/events × Low/Medium/High, with vsync off. Records frame, CPU and sim-tick percentiles and memory, and writes `bench/results/browser.json`. |
| `npm run bench:soak [-- --minutes 3]` | Soak benchmark of the built file: 8×8 and 14×14 × normal (100%) and high (200%) population at High, 8× speed, automatic weather. Samples frame and tick percentiles, heap, agents and GPU resources every 30 s to show any degradation over time. Writes `bench/results/soak.json`. |
| `node scripts/snapshot.mjs <url> <dir> --steps '<json>'` | Scriptable headless-Chrome screenshots and console capture. Used for visual checks. |

URL parameters: `?seed=harbor&size=10&quality=low|medium|high|ultra&hour=21.5&weather=heavy-rain` (weather: `auto`, `clear`, `cloudy`, `overcast`, `light-rain`, `rain`, `heavy-rain`, `fog`; optional camera optics: `dof=1&focus=95&focusRange=24&dofBlur=0.6&tilt=1&tiltPos=0.5&tiltWidth=0.14&tiltAngle=0&tiltBlur=0.55&ev=0&grade=neutral|warm-daylight|overcast|golden-hour|cinematic-night|rainy-night&vignette=1&ca=0`).
In the browser console, `window.miniatureCity` is the running `Application`, for debugging.

## Controls

Drag to orbit. Right-drag or shift-drag to pan. Use the wheel or pinch to zoom toward the cursor.
WASD/arrow keys move the view, Q/E rotate it, and R/F zoom.
The Environment section sets the weather (Automatic or a fixed kind) and the day length. The Pedestrians section sets the population (0–300%).
The City life section shows the day's timetable (weekday, weekend or holiday) and the day's events with their phase. It can declare today a holiday, and start a market, concert, festival or roadworks now.
Click a building to inspect it. Space pauses, 1–4 set the speed, and H hides the panel.

## Architecture

```
src/
├── main.ts                 boot, URL params, global error reporting
├── core/                   Application (composition root + frame loop), Clock (fixed step),
│                           EventBus, Config (all tunables), Random (seeded, forkable streams)
├── world/                  pure data, no Three.js
│   ├── City.ts             data model: blocks, lots, buildings (as primitives), trees, props
│   ├── CityGenerator.ts    seed → City; base, roads/markings, sidewalks, blocks, furniture
│   ├── RoadNetwork.ts      intersection grid, segments, directed right-hand lanes, lane connectivity
│   ├── Zoning.ts           downtown / commercial / residential / industrial + parks, school, civic, services
│   ├── Blocks.ts           lot subdivision (grid and perimeter strips with street frontage)
│   ├── LotFrame.ts         lot-local (frontage, depth) frame so recipes are orientation-free
│   ├── Buildings.ts        12 building recipes
│   ├── Parks.ts, Vegetation.ts, Palette.ts
├── simulation/             Simulation (fixed-step root, hour/day events), SimTime (clock),
│                           Calendar (weekday / weekend / holiday, seeded holidays)
│   └── traffic/            TrafficNetwork (lane + turn edges, conflicts, parking, bus lines),
│                           TrafficSystem (demand, trips, IDM, reservations, emergencies),
│                           Signals (actuated two-phase), Routing (Dijkstra), Vehicle (kinds, IDM),
│                           VehicleMechanics (dimensions, axles, steering & suspension specs),
│                           VehicleDynamics (derived Ackermann steering, spin, springs, render pose)
│   ├── pedestrians/        PedNetwork (sidewalk/crossing/door/park-path graph, A*, obstacles),
│   │                       PedestrianSystem (households, schedules, trips, groups, crossings,
│   │                       avoidance, activities), Pedestrian (record, states, looks)
│   ├── events/             CityEvents: EventSystem (daily programme, lifecycle, layouts of stalls,
│   │                       stages, roadworks and incident cordons)
│   ├── Environment.ts      weather state machine, surface water, visibility, lights-on (pure)
│   └── Weather.ts          weather kinds and their target conditions
├── environment/            DayNight (pure 9-phase sun/day-night/weather lighting model),
│                           Atmosphere (quality-scaled sky, fog-horizon blend, PMREM IBL)
├── renderer/               Renderer (WebGL, sizing, context loss), SceneManager (batching + instancing),
│                           GeometryBuilder, Materials (slim building facade + wet/reflection ground shaders),
│                           Lighting (allocation-free directional/hemi + DynamicLightPool),
│                           PlanarReflection + WetSurface (bounded y = 0 planar reflections, organic puddles, ripples),
│                           Shadows (texel-snapped frustum, adaptive bias, 16-tap PCF),
│                           PostProcessing, OpticsBlurPass, CameraOptics (unified DoF/tilt-shift, presets, exposure),
│                           QualitySettings (+ adaptive resolution, light/reflection/optics budgets), Models,
│                           TrafficView + VehicleModels (instanced vehicles, headlight beams, brake/emergency spills, signals, shelters),
│                           vehicles/ (BodyGeometry, BodyStyles, BodyMotion, WheelGeometry,
│                           WheelLayout, VehicleWheels, VehicleLights, RenderPose),
│                           PedestrianView (instanced, shader-animated people),
│                           WeatherView (rain streaks, wet-road light glints),
│                           EventView (instanced stalls, stages, cones, barriers, tape)
├── camera/                 CameraController (damped orbit/pan/zoom-to-cursor), CameraPresets
├── ui/                     Controls, HUD, Inspector, Overlays (zoning), styles
└── assets/shaders/         GLSL (imported with ?raw, inlined at build)
```

### Key rules the code follows

- **World and simulation never import Three.js.** The generator produces plain
  `Primitive` records, such as a box, gable, hip, wedge, cylinder, cone or dome, each with a
  material kind and an optional procedural facade. The renderer turns them into meshes.
- **Determinism.** Every generation stage draws from `Rng.fork(label)`, so a seed
  plus a config always gives the same city. A stage that changes how it consumes
  randomness never shifts the other stages.
- **Static geometry is built once per city.** Buildings and details are merged
  into one geometry per 2×2-block chunk, which keeps frustum culling working, and all
  of them share a single `MeshStandardMaterial`. Per-vertex attributes select roughness and
  metalness, the window pattern, night glow and surface noise. Trees, lamps, benches,
  hydrants and bins are `InstancedMesh`es. An 8×8 city draws in about 70 calls.
- **Fixed-step simulation.** The simulation runs at 30 Hz, independent of the frame rate, with
  catch-up capped per frame. Rendering interpolates the clock with `alpha`.
- **Procedural windows.** The facade shader draws the window grid: punched, curtain wall,
  shopfront, industrial strip or house. It anti-aliases the grid with `fwidth`, varies glass
  colour per window, and lights windows at night based on a time-of-day occupancy curve.

### Rendering pipeline

Render (HDR, MSAA + resolved DepthTexture when DoF is enabled) → GTAO (Ultra) → bloom →
unified reduced-res `OpticsBlurPass` (depth-aware Depth of Field and/or horizontal/angled
Tilt-Shift miniature photography, bypassed when off) → cinematic colour grade (highlight roll-off,
shadow toe preservation, 6 optional presets, optional subtle radial CA, toggleable vignette) →
output (ACES tone mapping with bounded exposure + sRGB). With post-processing off (Low default),
the scene renders straight to the canvas. See `docs/phase-7d-camera-optics.md` for full camera-optics
architecture, presets, and benchmarks. The shadow camera is fitted to the city
(and, with the studio backdrop, the table around it) from the light's view each frame.
Shadows use a 16-tap PCF filter whose blur radius is fixed in metres, so softness does
not change with zoom or shadow-map size.

**Backdrop.** "Studio table" is the default: the diorama sits on a table in front of a paper
sweep lit by the time of day, with a contact shadow under the plinth. "Open sky" shows the
procedural sky dome instead. Environment reflections use the sky in both modes.
The plinth has a wooden lip and a brass nameplate naming the city. Vehicles also get soft
contact shadows, so they stay grounded on every quality preset. The sky is captured into a PMREM environment map
only when the light changes noticeably.

| Preset | Pixel ratio | Shadows | MSAA | Post / Optics | AO |
| --- | --- | --- | --- | --- | --- |
| Low | 1 | 1024, no tree shadows | – | off by default (lightweight `0.35×` tilt-shift if enabled, DoF off) | – |
| Medium | 1.5 | 2048 | 2× | bloom, `0.5×` DoF & tilt-shift (13-tap), grade | – |
| High | 2 | 4096 | 4× | bloom, `0.5×` DoF & tilt-shift (17-tap), grade, subtle CA | – |
| Ultra | 2 | 4096 | 4× | bloom, `0.75×` DoF & tilt-shift (21-tap), grade, subtle CA | GTAO |

Adaptive resolution lowers the render scale, down to a per-preset floor, when frames stay
above about 21 ms, and raises it again when there is headroom.

### Traffic

Vehicles live on a graph of lane edges and turn edges (Bézier paths across junction boxes),
positioned by their front bumper along an edge. Each tick (30 Hz) runs these steps:

1. Start trips to follow the time-of-day demand.
2. Step the actuated signals.
3. Grant junction reservations: no conflicting path reserved, signal permits, exit lane has room.
4. Compute IDM accelerations against the leader found along the route, stop lines and stopping points.
5. Integrate the motion.

T-junction stems have stop signs. Vehicles signal their turns, and pull over for sirens
behind them.

Each edge keeps its occupants ordered front to back, which works as the spatial index, so
there are no all-pairs checks. Emergency vehicles pre-empt signals and take top reservation
priority. See `CHANGELOG.md` for the full list and the test coverage.

### Vehicles (Phases 6A–6D)

Detailed vehicle geometry, articulation and motion are built as a derived layer on top of
`TrafficSystem` so traffic rules, routing, IDM and the v0.5.2 golden simulation hashes remain
unchanged (and `src/simulation/` remains free of Three.js):

- **Mechanics & derived dynamics (Phase 6A):** `VehicleMechanics` is the single source of truth
  for all 10 classes (sedan, hatchback, SUV, pickup, taxi, police, ambulance, bus, truck and
  fire engine), defining dimensions, axles, wheelbases, tracks, wheel/tyre sizes, steering
  limits and suspension parameters. `VehicleDynamics` runs after each 30 Hz traffic tick and
  stores double-buffered state (`DYN_STRIDE = 14`) for smooth frame interpolation and clean
  resets on teleport, computing Ackermann front-wheel steering (bicycle model with low-speed
  path fallback, curvature- and rate-limited), distance-based wheel spin, yaw rate,
  accelerations, and damped body roll, pitch and heave.
- **Circular wheels & steering articulation (Phase 6B):** `WheelGeometry`, `WheelLayout` and
  `VehicleWheels` build instanced lathed tyres (shoulders, tread, sidewall), recessed rims with
  spokes or vent holes, and hubs in alloy, steel and heavy styles (including twin rear tyres on
  buses, trucks and fire engines). Front wheels articulate at their individual Ackermann angles
  and hold steering lock at standstill; every wheel rolls by the distance its own axle travels.
  Radial detail scales per quality preset (10/12/16/20 segments; wheel shadows on Ultra).
- **Body geometry, wheel arches & suspension (Phase 6C):** `BodyGeometry`, `BodyStyles` and
  `BodyMotion` build distinct extruded, bevelled bodies for all 10 classes (bonnets, boots,
  tapered greenhouses, bumpers, grilles, lamp housings, mirrors, door seams and class-specific
  equipment) with curved wheel arches and dark liners maintaining ≥ 2 cm tyre clearance across
  full lock and suspension limits. Per-vertex roughness and metalness separate paint, glass,
  trim, chrome, metal, liner and rubber in one material. Moving bodies roll, pitch and heave on
  their suspension while wheels stay planted on the road (parked bodies stay level), and shadow
  passes use Low-detail silhouettes on a dedicated shadow-only layer.
- **Motion continuity & non-holonomic cornering (Phase 6D):** Front axles follow the lane while
  rear axles trail as a non-holonomic tractrix (`ye = yHold + u·tan ψ`) with curvature-limited
  lateral braking envelopes, eliminating rear-wheel crabbing in turns and sideways body sliding
  in pull-ins, pull-outs, bus stops and siren yields (rear-axle slip `< 1°` city-wide and
  `≤ 0.03°` in tested bus/taxi scenarios). Short overlapping pull-out/pull-in trips use a C¹
  product blend (`1 − a·b`) to remove slope-reversal kinks, non-teleport dwells preserve tracking
  across departure, and stationary vehicles hold a bit-identical pose without sideways sliding.
  Body, wheels, contact shadow, headlight pool and wet-road glints share one interpolated
  `RenderPose`. See `docs/phase-6-vehicle-architecture.md` for full details and measurements.

### Pedestrians

**Navigation graph** (`PedNetwork`, built once per city from the generated data):

- a walking line 2.25 m in from each curb around every block, with a lateral band that
  narrows past street trees and bus shelters;
- crossing edges through each zebra band, mapped to the traffic lanes they cut;
- a door edge from the sidewalk to each building's entrance (the generator now records a
  door on the front wall with a clear straight path to the sidewalk);
- park paths, benches (two seats each) and gathering spots.

Routes are A* over this graph. Crossings carry a cost penalty, so people stay on their
side of the street unless crossing saves real distance.

**People** (`PedestrianSystem`): about 30 residents per block in households of 1–4, as
workers, students, retirees and children. Each has a home and, for workers and students, a
workplace or school chosen by distance. The number of people outdoors follows a time-of-day
demand curve (commute peaks, lunch, evening) and drops in the rain. Trips start in small
batches every half second until the outdoor count meets the target:

- commuting;
- lunch, shopping and errands at nearby shops;
- park visits to a bench or a spot;
- meeting friends, who stand in a circle and talk;
- household outings as a group.

States: inside, walking, waiting, crossing, shopping, working, resting, socializing.

**Each tick (30 Hz):**

1. Start or end trips.
2. Rebuild a 2 m spatial hash (counting sort, no all-pairs checks).
3. Move each leader along its route. It keeps right, steps aside for oncoming people,
   queues behind slower ones, and narrows past obstacles.
4. Move followers along the leader's path, side by side where the sidewalk is wide enough
   and in single file where it is not.
5. Animate stride, sitting and talking.

**Crossings.** At signalised junctions people step off the curb only while their axis has
had green for less than 15 s and no emergency pre-emption is active. Everywhere they also
check that no vehicle is committed to the zebra or unable to stop. Traffic in turn sees
the pedestrians through a `CrosswalkGate`:

- a turn across an occupied or claimed crossing is not granted;
- waiting pedestrians count as demand for that signal phase;
- people still on the road hold the green until they reach the far curb.

**Rendering** (`PedestrianView`): three box-built bodies (trousers, skirt/dress, long coat with
hat), one `InstancedMesh` each, with per-instance clothing, skin and hair colours and scale
for children. Legs, knees and arms swing in the vertex shader about hip, knee and shoulder
pivots. Sitting, talking gestures and umbrellas are shader poses too, and the shadow depth
pass uses the same posing. Only people outdoors are drawn; each frame the visible instances
are compacted and their poses interpolated between ticks.

### Environment

`Simulation` owns an `Environment` (no Three.js) that steps with the fixed 30 Hz clock in
game time:

- **Weather kinds:** clear, partly cloudy, overcast, light rain, rain, heavy rain and fog.
  Each sets targets for cloud, rain, fog and wind, which the live state eases toward.
  Clouds build first and rain follows only once the sky has closed, over roughly half an
  hour of game time; rain eases off before the clouds break.
- **Automatic weather** is a pure function of the city seed and game time, in 3-hour slots
  with persistence. The same seed always has the same weather, and jumping the clock lands
  on the weather for that time. The first morning is always fair.
- **Surface water.** Wetness rises within minutes of rain and dries with sun and wind.
  Puddles fill more slowly and outlast the surface film.
- **Derived values:** `daylight` (cloud and rain dimming), `visibility` (fog and rain) and
  `lights`. Street, vehicle and window lights come on at dusk, or earlier under heavy cloud,
  rain or fog.

**Schedules.** Traffic and pedestrian demand follow weekday curves (morning and evening
rush, lunch) and flatter, later weekend curves. The day length at 1× is adjustable (6–96
minutes) and the speed buttons multiply it.

**Responses to weather:**

- Traffic: desired speed drops and the time headway grows on wet roads and in poor
  visibility (`drivingConditions`), and slightly more people drive when it rains.
- Pedestrians: fewer go out as rain gets heavier, more of them carry umbrellas, they walk a
  little faster, and outings shift from parks to shops.

**Rendering** reads the environment state each frame:

- `applyWeather` (pure) turns the day/night lighting into weathered lighting. Clouds take
  the direct sun first and wash out shadows (`shadow.intensity`). The sky fill holds up,
  sky colours grey out, and exposure opens a little. At night low cloud picks up a warm
  glow from the city.
- The sky shader draws a drifting cloud deck that closes with cover and hides the stars.
- Fog distance and colour follow visibility.
- City surface shader: wet surfaces darken and turn glossy (porous grass much less so).
  Walls get rain streaks. Puddles spread along the gutters and dips of the roadway as
  puddle level rises; they are near-mirror and reflect the sky environment map. On High and
  Ultra, rain ripples ring the puddles.
- Rain: GPU-animated line streaks in a world-anchored volume around the camera target,
  scaled with zoom. The count follows intensity, capped per preset.
- Wet-road reflections: stretched glints under street lamps and vehicle head/tail lights,
  drawn as additive ground quads aimed at the camera (Medium and up).

None of this adds a full-screen pass.

| Preset | Rain streaks (max) | Wet-road glints | Puddle ripples |
| --- | --- | --- | --- |
| Low | 2,500 | – | – |
| Medium | 7,000 | ✓ | – |
| High | 14,000 | ✓ | ✓ |
| Ultra | 22,000 | ✓ | ✓ |

### City life

Traffic and pedestrians are linked through a small interface (`CityLifeGate`) that
`PedestrianSystem` implements, so neither depends on the other's internals. Events live in
`simulation/events/` and are stepped by `Simulation` after the environment.

- **Buses.** People whose trip is long (over 250 m, or 170 m in rain) look for a stop
  within 230 m of each end on one line. They take the bus only if it is at least 20%
  faster than walking. They queue at the shelter in arrival order and give up after
  150 s. When a bus stops, riders alight first, then the queue boards in order up to
  40 passengers. The dwell time follows the number boarding and alighting (7–30 s), and
  the bus waits until the last boarder is on. Riders are hidden while aboard and step
  off at their stop to walk the rest of the way.
- **Drivers.** A parked private car does not leave by itself. It calls a driver, who
  appears from a nearby building and walks to the door on the curb side. The car pulls out
  once the driver is aboard (or after 120 s). On arrival, the driver gets out and walks to
  a building. Drivers come from a staff pool, not the residents.
- **Deliveries.** Trucks deliver to shops (mostly in the morning). The truck parks with
  its hazard lights on. A courier carries a parcel to the shop door, stays inside for a
  few seconds and walks back, and then the truck leaves.
- **Events and their lifecycle:** scheduled → setup → active → teardown → ended, or
  cancelled.
  - The set goes up during setup and comes down during teardown.
  - Rain above 0.45 calls an outdoor event off before setup. Rain above 0.75 ends a
    running one early.
  - Setting the clock back schedules events again if they had not started by then.
- **The daily programme** is deterministic per seed:

  | Event | When | Where |
  | --- | --- | --- |
  | Market | Wednesday, Saturday and holidays, 08:00–13:00 | A park |
  | Concert | Friday and Saturday, 19:00–22:30 | The park where a stage fits best |
  | Festival | Holidays, 11:00–19:00 | That same park, with stage and stalls |
  | Roadworks | On most weekdays | A run of curb parking |
  | Incidents | Each emergency call | The building the call is for |

  - Roadworks close four curb slots, set out cones, barriers and a crew of three, and slow
    passing traffic.
  - An incident gets a taped cordon at the door while the emergency vehicle is on scene.
- **Visitors.** Residents nearby are invited, nearest first and households together, from
  late setup on. Each takes a place: in rows facing the stage, or two in front of each
  stall. Stallholders and performers come from the staff pool. Stage, stalls and crowd
  are kept off ponds, tree trunks and furniture.
- **Holidays.** About one week in three has a public holiday on a weekday (seeded), and the
  user can declare today one. Unticking the box makes today an ordinary day, even a seeded
  holiday, and the holiday festival packs up. Holidays run the weekend timetable: no school, few
  commuters and later leisure.

## Single-file build

`vite-plugin-singlefile` inlines all JS, CSS and shaders. Shaders are imported as
`?raw` strings. The app needs no images or fonts, because every texture and pattern is
procedural. `scripts/finalize.mjs` renames the output and fails the build if `dist/`
holds more than one file or the HTML references any external script, stylesheet,
image, `url()` or `@import`. `npm run verify` then loads the file from `file://` and
fails on any network request.

## Status

Phases 0, 1, 3, 4 (pedestrians), 5A (environment), 5B (city life), 6A–6D (vehicle mechanics
and derived dynamics, circular articulated wheels with Ackermann steering, distinct vehicle bodies
with curved arches and suspension, and non-holonomic motion continuity), **Phase 7A (lighting
architecture, continuous 9-phase day/night transitions, weather-integrated lighting, texel-snapped
shadows, and quality-tiered atmosphere)**, **Phase 7B (per-class vehicle headlights/tail/brake
and deterministic emergency lighting, fog-aware street-lamp illumination, enhanced selective
building windows, and bounded dynamic-light pooling)**, and **Phase 7C (continuous wet asphalt,
organic drainage-guided puddles, bounded `y = 0` planar reflections of city lights and buildings,
and settling rain ripples)** are complete, along with the 0.2.1 traffic tuning, 0.2.2 diorama
polish, and 0.5.1/0.5.2 audit stabilization. Phase 7D has not started.

See `docs/audit-phase-1-to-5.md` for the Phase 1–5 audit findings and measurements,
`docs/phase-6-vehicle-architecture.md` for the Phase 6A–6D architecture and verification data,
`docs/phase-7a-lighting-architecture.md` for the Phase 7A lighting architecture and benchmarks,
`docs/phase-7b-vehicle-street-lighting.md` for the Phase 7B vehicle/street lighting architecture
and benchmarks, `docs/phase-7c-wet-surfaces-reflections.md` for the Phase 7C wet-surface and
planar-reflection report, and `CHANGELOG.md` for the complete history.
