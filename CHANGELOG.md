# Changelog

## Unreleased — Phase 7D: camera optics and cinematic rendering (2026-12-11)

Adds controllable depth-aware Depth of Field, full Tilt-Shift miniature-photography controls
(position, width, softness, angle, blur), bounded exposure and highlight roll-off, 6 restrained
color-grading presets, toggleable subtle lens effects, and a dedicated `Camera & optics` UI section
on top of the existing `EffectComposer` pipeline. `TrafficSystem`, Phase 6 vehicle dynamics/geometry,
Phase 7A lighting, Phase 7B vehicle/street lights, Phase 7C wet surfaces/reflections, and v0.5.2
golden hashes are unchanged. Phase 8 has not started. Full architecture, visual acceptance, and
benchmarks are in `docs/phase-7d-camera-optics.md`.

### Added

- **Pure camera-optics & color-grading model (`src/renderer/CameraOptics.ts`):** Signed near/far
  DoF Circle-of-Confusion math (`evaluateDofCoC`), log-space smooth focus rack (`stepSmoothFocus`),
  horizontal & angled tilt-shift focus-band math (`evaluateTiltShiftCoC`), bounded temporally smooth
  exposure (`computeExposure`), 6 restrained color-grading presets (`neutral`, `warm-daylight`,
  `overcast`, `golden-hour`, `cinematic-night`, `rainy-night`), zero-allocation `resolveGradeInto`,
  reduced-resolution blur target sizing (`computeBlurTargetSize`), and optional URL parameter parsing
  (`parseOpticsUrlParams`).
- **Unified reduced-res blur pass (`src/renderer/OpticsBlurPass.ts`, `opticsCoc.frag.glsl`,
  `opticsBlur.frag.glsl`, `opticsComposite.frag.glsl`):** Replaces legacy 2× full-res 17-tap
  tilt-shift with a single reusable 2-RT (`HalfFloatType`) reduced-resolution pass combining DoF
  and Tilt-Shift with Karis specular prefiltering, foreground halo suppression, near-field dilation,
  and zero-cost bypass when disabled.
- **Upgraded linear-HDR color grade (`src/assets/shaders/grade.frag.glsl`, `PostProcessing.ts`):**
  Adds hue-preserving HDR highlight roll-off knee above `1.35`, gentle night shadow toe lift,
  temperature/tint/split-toning, toggleable vignette, and opt-in quality-gated subtle radial
  chromatic aberration (`≤ 0.24%` High, `≤ 0.34%` Ultra). Attaches independent `DepthTexture`s to
  composer MSAA targets only when DoF is active.
- **Quality budgets & `Camera & optics` UI (`QualitySettings.ts`, `Controls.ts`, `Application.ts`,
  `main.ts`):** Per-preset blur scales, tap counts, DoF/CA gating (`Low` disables DoF & CA;
  `Medium`/`High`/`Ultra` scale `0.5×`/`0.5×`/`0.75×` with `13`/`17`/`21` taps), dedicated UI
  section, `setOptics`/`opticsStats` API, and URL query parameter support.
- **Performance (3-run median, M1 Pro `1600×1000`, vsync off):** Zero regressions vs. Phase 7C
  `4febcf4`; `14×14 High night-rain` improves from `15.8 / 18.1 / 33.1 ms` to `15.5 / 17.8 / 31.9 ms`
  even with full cinematic optics (DoF + Tilt-Shift + Rainy-Night grade + Vignette + CA) enabled.
- **Tests (`tests/camera-optics.test.ts`):** 9 tests covering focus distance & smooth transitions,
  signed DoF CoC, horizontal & angled tilt-shift bands, quality preset budgets & Low fallback,
  exposure bounds, all 6 grading presets & neutral equivalence, blur RT resizing & `OpticsBlurPass`
  disposal, NaN/Infinity prevention, and URL parsing (**224 passed, 1 skipped** across 19 test files).
- **Visual evidence:** Before (`snapshots/phase-7d-baseline/`) and after (`snapshots/phase-7d/`)
  captures covering all 15 acceptance scenarios (24 frames + `telemetry.json`).

## Unreleased — Phase 7C: wet surfaces, puddles, and reflections (2026-12-11)

Adds continuous wet-asphalt shading, deterministic domain-warped drainage-guided road puddles,
bounded `y = 0` planar reflections of real city light sources and architecture, multi-layer
concentric rain ripples with smooth settling decay, and quality-tiered reflection budgets with
directional glint/PMREM fallback on Low. `TrafficSystem`, Phase 6 vehicle dynamics/geometry,
Phase 7A lighting, Phase 7B vehicle/street lights, and v0.5.2 golden hashes are unchanged.
Phase 7D has not started. Full architecture, visual acceptance results, and 28-cell benchmarks
are in `docs/phase-7c-wet-surfaces-reflections.md`.

### Added

- **Pure wet-surface & puddle math (`src/renderer/WetSurface.ts`):** Deterministic seed-keyed
  road puddle field (`evaluatePuddleField`, `puddleSeedOffset`), continuous dielectric wet-asphalt
  PBR response (`wetAsphaltResponse`), smooth rain-ripple settling decay (`stepRippleEnergy`),
  and bounded reflection resolution sizing (`computeReflectionSize`).
- **Bounded planar reflection pass (`src/renderer/PlanarReflection.ts`):** Single reusable
  `HalfFloatType` `WebGLRenderTarget` driven by a right-handed `y = 0` mirrored camera
  (`mirrorCameraAcrossPlane`, `det = +1`, zero winding flip, zero shadow-map re-renders, zero
  shader recompilation, zero per-frame allocations). Captures street lamps, vehicle headlights,
  tail/brake lights, flashing emergency lightbars, illuminated building windows, traffic signals,
  trees (High+), full scene details (Ultra), and open sky/clouds. Skips completely (`0` draw
  calls) when dry or on Low quality.
- **Dedicated ground/road material & upgraded wet shaders (`Materials.ground`, `ground.frag.glsl`,
  `groundWet.glsl`, `cityRefl.glsl`):** Split road/ground shading from `Materials.city` to keep
  building fragments at their slim Phase 7B register budget while adding micro-aggregate and
  wheel-track variation, organic puddles with basin depth and damp rims, multi-layer concentric
  rain ripples perturbing both normals and reflection UVs, anisotropic wet-asphalt reflection
  streaks, dielectric Fresnel, and a wet-road `directSpecular` soft-knee preventing grazing
  headlight bloom blowouts.
- **Upgraded Low-quality fallback glints (`src/renderer/WeatherView.ts`):** Extended directional
  wet-road glints to use per-class vehicle light coordinates, phase-locked red/blue emergency
  strobes, and fog attenuation as a deliberate fallback on Low (`1.0×`), tapering to `0.08×` on
  Medium and `0×` (pure planar) on High/Ultra.
- **Quality preset budgets (`src/renderer/QualitySettings.ts`):** Added `wetReflection` budgets
  across Low (`0×0` fallback), Medium (`0.25×` cap `480×300`, 3-tap), High (`0.40×` cap `768×480`,
  5-tap, trees), and Ultra (`0.50×` cap `1024×640`, 7-tap, full details).
- **Tests (`tests/wet-surfaces-reflections.test.ts`):** 10 tests covering deterministic puddle
  generation, road-only & gutter drainage placement constraints, continuous non-metallic wetness
  transitions, drying behavior, ripple intensity & smooth decay, quality budgets & Low fallback,
  right-handed mirror camera math, resource lifecycle & zero-creation reuse, and NaN/Infinity
  guards (**210 passed, 1 skipped** across 18 test files).
- **Visual evidence:** Before (`snapshots/phase-7c-baseline/`) and after (`snapshots/phase-7c/`)
  captures across all 17 acceptance scenarios (18 frames + `telemetry.json`).

### Fixed (Vehicle Ground Contact & Street-Lamp Volumetric Integration)

- **Eliminated 18 cm tyre waterline (`Models.ts`, `SceneManager.ts`, `lightPool.{vert,frag}.glsl`):**
  Replaced floating `y = 0.18 m` street-lamp quads with conformed 2-step `streetLampPoolGeometry`
  (road `y = 0.016 m`, sidewalk `y = curb + 0.012 m`, soft back-edge fade clear of building
  facades) so lamp pools never cut across vehicle tyres or bleed through walls.
- **Preserved reflected wheels & lowered road decals (`TrafficView.ts`, `WeatherView.ts`):**
  Kept `VehicleWheels` visible in planar reflections across all planar quality tiers so vehicles
  in wet puddles reflect complete tyres meeting `y = 0`; lowered and tightened contact shadows
  (`y = 0.014 m`), headlight beams (`0.017 m`), rear/emergency spills (`0.018–0.020 m`), and
  fallback glints (`0.021 m`).
- **Added restrained street-lamp atmospheric scattering beams (`Models.ts`, `Materials.ts`,
  `SceneManager.ts`, `lampBeam.{vert,frag}.glsl`):** Single instanced mesh (0 draw calls in
  clear daylight) connecting each luminaire lens (`y = 4.73 m`) softly down into its conformed
  road illumination pool with Fresnel edge fade, rain/fog scattering, and near-camera fade.
- **Tests (`tests/wet-surfaces-reflections.test.ts`):** Added 3 geometry & ground-contact tests
  (**213 passed, 1 skipped** across 18 test files).

### Optimized (Reflection Wheel Geometry LOD)

- **Reflection-specific wheel LOD (`WheelGeometry.ts`, `QualitySettings.ts`, `WetSurface.ts`,
  `PlanarReflection.ts`):** Added `reflectionWheelGeometry` (`6 × N` tris/wheel: outer tread,
  sidewall annulus, metallic rim disc, inner back disc at unit radius `1.0`) with quality-tiered
  segment budgets (`Low: 0`, `Medium: 8` = `48` tris / `-87.5%`, `High: 10` = `60` tris / `-88.3%`,
  `Ultra: 12` = `72` tris / `-88.8%`). Full primary-camera `wheelGeometry` is unchanged.
- **Zero-copy reflection mesh swap (`VehicleWheels.ts`, `TrafficView.ts`):** Added 3 fleet-wide
  reflection `InstancedMesh`es aliasing `instanceMatrix`, `iBlur`, `iRim`, and `material` from
  the primary wheel meshes; `TrafficView.setReflectionPass(active)` swaps visibility with zero
  per-frame allocations, zero extra draw calls, and zero extra reflection render targets.
- **Performance (3-run median, M1 Pro `1600×1000`, vsync off):** Reduced `14×14 High night-rain`
  by `-1.25M` tris (`11,491k → 10,241k`), p50 `16.5 → 15.8 ms`, and p95 `33.9 → 18.1 ms`
  (`-15.8 ms`, eliminating the Metal double-frame backpressure cliff); `14×14 Medium night-rain`
  dropped `-949k` tris (`7,890k → 6,941k`) and p50 `11.0 → 10.5 ms`.
- **Tests (`tests/wet-surfaces-reflections.test.ts`):** Added 2 reflection wheel LOD & zero-copy
  sharing tests (**215 passed, 1 skipped** across 18 test files).

## Unreleased — Phase 7B: vehicle lights and street illumination (2026-12-11)

Adds per-class vehicle lighting, steering-aligned headlight road beams, smooth brake lights and
rear ground wash, distinct deterministic emergency beacon patterns and light spill, fog-aware
warm street-lamp illumination, enhanced selective building windows, and a bounded shared
dynamic-light pool integrated into the Phase 7A lighting controller. `TrafficSystem`, Phase 6
vehicle dynamics, Phase 7A day/night transitions, and v0.5.2 golden hashes are unchanged.
Phases 7C–7D (wet-surface / puddle / screen-space / planar reflections) have not started. Full
architecture and 49-cell benchmarks are in `docs/phase-7b-vehicle-street-lighting.md`.

### Added

- **Per-class vehicle light specs & helpers (`src/renderer/vehicles/VehicleLights.ts`):**
  Authoritative headlight, taillight, beam footprint/tint, and emergency beacon coordinates for
  all 10 classes (`sedan`, `hatchback`, `suv`, `pickup`, `taxi`, `police`, `ambulance`, `bus`,
  `truck`, `fire`), steering-aligned `headlightAimInto` from `VehicleDynamics`, renderer-side
  `smoothBrakeState`, deterministic `sampleEmergencyPattern` (`police` 2.5 Hz double-strobe,
  `ambulance` 1.8 Hz wig-wag, `fire` 1.4 Hz heavy crimson/blue pulse), and progressive
  `streetLampActivation`.
- **Bounded shared dynamic light pool (`src/renderer/DynamicLightPool.ts`, wired into `Lighting`):**
  Pre-allocated, zero-allocation pool of non-shadowed `SpotLight`s (headlights) and shared
  `PointLight`s (active emergency sirens with priority + nearest street lamps), frustum-culled
  and strictly capped per preset (**Low: 1**, **Medium: 4**, **High: 6**, **Ultra: 8**).
- **Dedicated vehicle & street light shaders:**
  - `src/assets/shaders/vehicleBeam.{vert,frag}.glsl`: steering-aligned dual-headlight road beams
    with smooth longitudinal/angular falloff, fog scatter widening, distance fog fade, and quality
    tiers.
  - `src/assets/shaders/vehicleSpill.{vert,frag}.glsl`: compacted single-draw rear red tail/brake
    wash + phase-locked emergency red/blue ground spill with fog fade.
  - `src/assets/shaders/lightPool.{vert,frag}.glsl`: dedicated warm street-lamp pools with
    deterministic per-lamp sodium/LED warmth variation, two-layer soft falloff, rain sheen, and
    fog distance attenuation (hidden during clear daylight).
- **Enhanced selective building windows (`src/assets/shaders/cityFacade.glsl`):** Smooth
  `smoothstep` dusk/dawn transitions, deterministic multi-tone warm/amber/neutral/cool office
  colors, vertical interior shading (Standard+), floor-level clustering (Full), and fog glare
  softening.
- **Tests (`tests/vehicle-street-lights.test.ts`):** 8 tests covering all 10 vehicle light
  placements & body geometry emitters, steering-aligned headlight aim, smooth brake transitions,
  distinct deterministic emergency patterns, progressive dusk/dawn street-lamp activation,
  selective window occupancy, per-quality budgets, and zero-creation light-pool reuse
  (**200 passed, 1 skipped** across 17 test files).
- **Visual evidence:** All 17 acceptance scenarios + `telemetry.json` in `snapshots/phase-7b/`.

### Performance

- Apple M1 Pro, headless Chrome, 1600×1000, vsync off, 49-cell matrix (`8×8` Low–Ultra, `14×14`
  Low–High × `day`, `dusk`, `night`, `rain-night`, `fog-night`, `dense-night`, `emergency-night`):
  - **Draw calls:** `+0` by day, `+1` at night (single batched `vehicleSpill` mesh).
  - **Lighting CPU:** `0.1–0.2 ms` p95 across all 49 cells.
  - **`14×14 High`:** `11.4–11.8 ms` p50 / `12.7–13.1 ms` p95 / `14.3–14.7 ms` p99 (`+0.1–0.6 ms`
    vs Phase 7A baseline; zero 35 ms spikes).

## Unreleased — Phase 7A: lighting architecture and day/night foundation (2026-12-11)

Establishes a unified, allocation-free lighting architecture and continuous day/night + weather
foundation on top of the existing renderer, without modifying `TrafficSystem`, Phase 6 vehicle
systems, `Environment` simulation determinism, or v0.5.2 golden hashes. Phase 7B–7D features
(vehicle/street-lamp/window lighting and wet-surface reflections) are not started. Full design
notes and benchmark tables are in `docs/phase-7a-lighting-architecture.md`.

### Added

- **Coherent lighting architecture (`src/renderer/Lighting.ts`, `src/environment/DayNight.ts`):**
  - Explicit 9-phase time-of-day classification (`pre-dawn`, `sunrise`, `morning`, `midday`,
    `afternoon`, `golden-hour`, `sunset`, `dusk`, `night`) driven by the existing 30 Hz
    simulation clock (`sunDirection` preserved identically for simulation determinism).
  - Allocation-free `computeLightingInto`, `applyWeatherInto`, and `evaluateLightingInto`
    pipelines with monotonic `C¹` smoothstep curve interpolation.
  - `Lighting.evaluate()`, `Lighting.setQuality()`, inspectable `Lighting.state` and
    `Lighting.shadowConfig`, and live `Lighting` telemetry row + `perf.push('lighting', ...)`
    timing in `Application.ts`.
- **Quality-integrated lighting & atmosphere tiers (`src/renderer/QualitySettings.ts`):**
  - Low: `weatherLighting: 'basic'`, `atmosphereQuality: 'reduced'` (2 cloud octaves, 0.50 h IBL refresh), `1024²` hard shadows.
  - Medium: `weatherLighting: 'full'`, `atmosphereQuality: 'standard'` (3 cloud octaves, twilight horizon scattering, 0.25 h IBL refresh), `2048²` 16-tap soft shadows.
  - High / Ultra: `weatherLighting: 'full'`, `atmosphereQuality: 'enhanced'` (4 cloud octaves, sun-lit cloud silver lining, 0.18 h IBL refresh), `4096²` 16-tap soft shadows + tree casters.
- **Shadow stability (`src/renderer/Shadows.ts`):** Zero-allocation `fitShadowCamera` with
  shadow-texel snapping to stop shadow-edge crawl during continuous sun motion, plus texel- and
  grazing-angle-aware `bias` and `normalBias` (`shadowBiasFor`).
- **Sky & fog integration (`src/environment/Atmosphere.ts`, `src/assets/shaders/sky.frag.glsl`):**
  Smooth solar disc extinction (`uSunDisc`), twilight horizon scattering (`uHorizonGlow`),
  seamless fog-to-sky horizon blending (`uFogColor`, `uFogBlend`), per-frame smooth
  `scene.environmentIntensity`, and zero per-frame allocations.
- **Tests (`tests/lighting.test.ts`):** 9 new tests covering continuous 24 h sun motion and
  midnight wrap, all 9 time-of-day phases, zero-discontinuity horizon handover, distinct
  day/golden-hour/night identities, all 7 weather kinds across day and night, allocation-free
  equivalence, quality preset switches mid-transition, and bounded shadow frustums/biases
  (**192 passed, 1 skipped** across 16 test files).
- **Visual evidence:** 14 acceptance scenarios (19 screenshots + `telemetry.json`) in
  `snapshots/phase-7a/`.

### Fixed

- **Horizon lighting & shadow discontinuities:** Eliminated the abrupt `-1°` key-light jump
  (`sunI = 0.225 → 0`) and `-6°` `sunGlow` cutoff by fading solar intensity and shadows cleanly
  to `0` at `-1.5°` before lunar illumination fades in at `-2.0°` (zero-energy deadband
  `[-2.0°, -1.5°]`).
- **Over-bright stormy nights & washed-out daytime bloom:** Replaced the `2.1×` nocturnal cloud
  hemisphere boost so rainy/foggy nights remain moodier and darker than clear nights while
  preserving readable silhouettes; lowered clear daytime bloom (`0.10 → 0.06`) and balanced
  midday hemisphere fill (`1.15 → 0.94`) for crisper architectural contrast.
- **Per-frame allocations** removed from `DayNight.ts`, `Lighting.ts`, `Shadows.ts`, and
  `Atmosphere.ts`.

### Performance

- Apple M1 Pro, headless Chrome, 1600×1000, vsync off, 24-cell matrix (`8×8` & `14×14` ×
  `day`, `night`, `rain-day`, `rain-night` × `Low`, `Medium`, `High`):
  - **+0 draw calls**, **+0 triangles**, **0.1 ms p95** lighting CPU.
  - `14×14 High` frame times: `10.9–11.5 ms` p50 / `12.7–13.2 ms` p95 / `14.4–15.2 ms` p99
    (vs `11.5–12.0` / `14.2–14.9` / `15.4–16.3 ms` Phase 6D baseline).

## Unreleased — Phase 6D final corrections: non-holonomic lateral continuity (2026-12-10)

Completes the remaining Phase 6D vehicle-pose corrections without modifying `TrafficSystem`, routes,
road geometry, or v0.5.2 golden hashes. Details, root-cause traces and measurements are in
`docs/phase-6-vehicle-architecture.md`, §14.9.

### Fixed

- **Bus siren-yield and pull-away rear-axle slip (54.9° / 15.5° → ≤ 0.03°).** Replaced direct
  lateral placement (`ye = y + err`) with exact non-holonomic rear-axle integration
  (`ye = yHold + u·tan ψ`) driven by a curvature-limited braking envelope and low-passed target
  slope (`LAT_SLOPE_TAU = 0.08 s`, `LAT_BRAKE_FRAC = 0.35`). This eliminates both the 54.9°
  siren-yield oscillation slip (`miniature` `bus#227`) and the 15.5° angled bus-stop pull-away slip
  (`alpha` `bus#231`), as well as the 2.7° / 4.25° bus and truck pull-out slip.
- **Bus-stop departure and tick-0 startup jumps.** Preserved base tracking (`track`) across
  non-teleport dwells (`atBusStop` → `tryRejoin`) and started non-teleport departures from the
  synced drawn pose, removing the 1.8–2.2 cm stationary jump on `tryRejoin` and tick-0 lateral
  slips after `snap()`.
- **Taxi short-trip kink (44.1° → ≤ 0.02°).** Same-lane trips shorter than 16 m where pull-out
  (7 m) and pull-in (9 m) overlap now use the C¹ product blend `1 − a·b` for the render lateral
  target, eliminating the `Math.max` slope-reversal kink while preserving exact final parking
  alignment.
- **Stationary sideways sliding during yielding.** When `|ds| ≤ 1e-5`, the render pose is held
  bit-identical and any lateral offset change (such as `yieldT` ramping while stopped) is deferred
  until the vehicle moves, then steered smoothly at feasible curvature.
- **Build path handling (`scripts/finalize.mjs`).** Switched `dist` resolution to `fileURLToPath()`
  so `npm run build` works in workspace paths containing spaces.

### Added

- 8 deterministic regression tests in `tests/vehicle-yaw.test.ts` (22 tests in file; **183 passed,
  1 skipped** overall): bus long-dwell angled pull-away, bus tick-0 spawn near stop, bus siren-yield
  ramp/oscillation/recovery, bus and truck 7 m pull-outs, 7 m and 4 m taxi short-trip kinks,
  consecutive lateral manoeuvres, stationary yielding + resumption, interpolated `RenderPose` +
  `VehicleWheels` chassis alignment, and tightened city-wide checks (`< 1°` max rear slip across all
  turns and lateral moves, 0 stationary slides).
- Before/after visual showcase in `snapshots/phase-6d-final/{before,after}/`.

### Known limitations

- **Large-vehicle 7 m pull-out lag:** Because buses and trucks respect `kMax` instead of slipping,
  their rear axle smoothly trails the 7 m traffic profile by up to 0.23 m (truck) / 0.45 m (bus) and
  finishes centring over ~11 m / ~15 m.
- **Tight 2.3 m intersection turns & off-tracking:** Unchanged (deferred road-geometry proposal, §14.6).
- **Browser slow-state p99 episodes (27–35 ms):** Pre-existing GPU back-pressure episodes persist
  (1 of 10 runs in this sweep: 14×14 heavy rain at 34.4 ms p99).
- **Dynamics cost:** 0.014 ms (8×8 normal) / 0.039 ms (14×14 normal) / 0.073 ms (14×14 rush) /
  0.083 ms (14×14 intersection-heavy) mean per tick; p99 reaches 0.12–0.15 ms at 14×14 rush.

## Unreleased — Phase 6D: vehicle yaw, lateral motion and cornering (2026-12-07)

Vehicles now corner and change lanes like vehicles. The front axle follows the lane, the rear axle
trails it without slipping sideways, and pull-ins, pull-outs and bus stops swing the body about its
rear axle instead of sliding it. This is derived render state: traffic, routes and IDM are unchanged,
and the v0.5.2 golden hashes still pass. Details are in `docs/phase-6-vehicle-architecture.md`, §14.

### Fixed

- **Rear wheels crabbing in turns.** The drawn body used to rotate about its rear bumper (the bumper
  chord), carrying the rear axle sideways at 27–41° of slip (p95). The rear axle now trails the front
  axle as a tractrix: rear-axle slip in turns is 0 for every class (from p95 19–29°, max 38°). The rear wheels were always fixed to the
  chassis; it was the chassis that crabbed.
- **Bodies sliding sideways** through pull-ins, pull-outs and bus stops (about 26° of sustained
  slip). The lateral offset is now applied at the rear axle, and the body yaws by the slope of the
  offset, at most 0.5 rad and no faster than its steering allows. Rear-axle slip in these moves is
  below 1° for cars (from 26°). Every move still ends parallel, exactly on the traffic pose.
- **Lateral steps.** A bus leaving its stop, and buses on their first tick, used to jump 0.35–1.2 m
  sideways in one tick, as the traffic pose does. The gap is now let out along a smoothstep the
  vehicle can steer.
- **Allocations.** Per-frame allocations in `TrafficView` (body, blob and headlight-pool loops) and
  in the wet-road glints are removed.

### Changed

- The steering angle comes from the motion of the drawn front axle, so the front wheels point where
  they roll. It holds at standstill instead of straightening.
- Front and rear wheels spin by the distance their own axle travels, so the rear rolls less in a
  turn.
- Body, wheels, contact shadow, headlight pool and wet-road glints share one interpolated render
  pose (`src/renderer/vehicles/RenderPose.ts`). `DYN_STRIDE` is now 14 (`DYN.X/Z/HX/HZ`).

### Added

- 14 tests in `tests/vehicle-yaw.test.ts`:
  - straight, gentle and tight curves, a 90° turn for five classes, entry and exit;
  - stopping mid-turn, reverse;
  - rear-axle rolling ratio and unsteered rear axles;
  - pull-in, lateral steps, spawn and teleport;
  - a city run checking rear slip, jumps and parked poses.
- A recorded-path test rig, `tests/support/pathRig.ts`.
- Before/after screenshots in `snapshots/phase-6d/`.

### Known limitations

- **Bus pull-aways.** Buses and trucks cannot steer the 7 m pull-out profile. Their rear axle
  slips up to 4° (truck) and 2.7° p95 / 15–55° max (bus) in lateral moves; the yaw is limited by their curvature rather than faked.
- **Off-tracking.** On tight right turns the rear axle runs up to 0.3–0.8 m inside the old chord
  pose, as a real vehicle's does. Long vehicles' rear wheels come close to the inner kerb.
- **Short trips.** A trip whose pull-out and pull-in profiles meet at a kink briefly slips
  (one taxi in 3 h, up to 45°).
- **Dynamics cost.** It rises from 0.028 to 0.071 ms per tick at 14×14 (mean), with p95
  0.085 ms. The p99 is noisy (0.12–0.23 ms) in both builds.
- **Slow-state episodes** are still present in the browser benchmark (10 of 40 runs at 14×14, in both 6C and 6D); see the docs, §14.7.

## Unreleased — Phase 6C: vehicle bodies, wheel arches and suspension (2026-12-06)

Vehicles now have modelled bodies with curved wheel arches, and the bodies roll, pitch and dip on
their suspension. Traffic and pedestrians are unchanged (the v0.5.2 golden hashes still pass).
Details are in `docs/phase-6-vehicle-architecture.md`, §13.

### Added

- A distinct body for every class: sedan, hatchback, SUV, pickup (with an open cargo bed), taxi,
  police, ambulance, bus, truck and fire engine. Each is a set of extruded side profiles with
  rounded, bevelled edges and gentle curves, over the length, axles and wheels of `VehicleMechanics`.
  Bodies have bonnet and boot transitions, a tapered greenhouse, windscreens and windows, bumpers,
  grilles, lamp housings, mirrors, door seams, handles and class-specific equipment.
- Curved wheel arches sized from the suspension limits, with dark liners. They keep 2 cm of
  clearance to every tyre at rest, at full lock, and at the roll and pitch limits. Tandem axles
  share one opening; twin tyres sit under flares or mudguards.
- Visual suspension: the body turns about its roll and pitch centre with the interpolated roll,
  pitch and heave from `VehicleDynamics`, while the wheels stay on the road. Parked bodies are level.
- Separate surfaces in one material: paint, glass, plastic trim, chrome, metal, liner and rubber,
  through per-vertex roughness and metalness. Lights work as before; no new lights.
- Body detail by quality preset (bevel and arch segments, small parts). Silhouette, arches and
  suspension are present on every preset. Changing quality rebuilds and disposes the body geometries.
- Bodies cast their shadow through the Low-detail body (same silhouette and arches), drawn only
  into the shadow map on a new shadow-only layer and sharing the body's instance matrices. This
  adds no draw calls and cuts the shadow-pass triangles of the new bodies by about half.
- 13 tests in `tests/vehicle-bodies.test.ts`: dimensions, distinct silhouettes, arches, clearance
  (static, limit and in traffic), the body matrix, per-class suspension, interpolation and rest,
  determinism, quality changes, shadow casters and disposal.
- Screenshots in `snapshots/phase-6c/` (33 views, including the hatchback after its length correction).

### Changed

- SUVs and pickups ride on a softer suspension (more roll and pitch, up to 3.0° and 2.3°); bus
  roll is restrained (up to 1.8°). Only the visual constants changed; the dynamics code did not.
- The box vehicle models and rectangular wheel wells are retired.

### Fixed

- Final acceptance correction: the hatchback is drawn **4.36 m** long over its bumpers, against its
  4.4 m footprint (it was 4.11 m, outside the 0.1 m bound). The roof ends 0.5 m ahead of the tail,
  so the tailgate stays raked. Axles, wheelbase, wheels, arches and every other class are unchanged.
  The dimensions test now checks every body's length to within 0.1 m.

### Known limitations

- Occasional slow-state benchmark episodes with p99 27–34 ms: 11 of 40 scenario runs for 6C, 4 of 60
  for 6B. Every one is listed in the docs, §13.8.
- More triangles: the scene goes from 5.04 M to 7.45 M at 14×14 High.
- Bus windows read very dark, and no vehicle has an interior.
- No road-induced heave: the road is flat.
- Tight-turn tyre scrub on buses and trucks, inherited from Phases 6A and 6B.

## Unreleased — Phase 6B: circular, articulated wheels (2026-12-06)

Vehicles now have real wheels instead of black boxes. Traffic and pedestrians are unchanged (the
v0.5.2 golden hashes still pass). Details are in `docs/phase-6-vehicle-architecture.md`, §12.

### Added

- Circular wheels for every vehicle: a lathed tyre with shoulders, tread and sidewall; a
  recessed rim with spokes or vent holes; and a hub, in alloy, steel and heavy styles. They are
  sized and placed from `VehicleMechanics`. The bus, truck and fire engine have twin rear tyres as
  separate wheels.
- Wheel articulation from `VehicleDynamics` only. The front wheels steer at their own Ackermann
  angles, and every wheel rolls by the distance travelled, interpolated between ticks. Parked and
  straight wheels stay straight, and stopped wheels stop.
- Wheel wells cut into the box bodies, so wheels show from the side.
- Wheel detail by quality preset: 10/12/16/20 segments around. Wheels cast shadows on Ultra only.
- 12 tests: layout, wells, circular geometry, winding, steering and spin direction, reverse,
  continuity across ticks, distance-based spin, rim scaling and disposal. There are 148 tests in total.
- `scripts/bench-browser.mjs`: `--cities` and `--qualities` filters.

### Changed

- The old box wheels are gone from the body models.

### Fixed

- The truck's chassis rail z-fought with the cab front.

### Performance

- **Draw calls:** +3, one per wheel style; none extra in the shadow pass below Ultra.
- **Frame time:** frame p50 at High is unchanged within noise on 8×8 and 14×14 (A/B against 6A), and
  p99 is at most 14.7 ms.
- **Triangles:** about +1.5 M at 14×14.
- **CPU:** wheel matrices cost 0.15 ms per frame for 3,094 wheels.

## Unreleased — Phase 6A: vehicle mechanics and derived dynamics (2026-12-06)

Simulation-only groundwork for detailed vehicles. Nothing is drawn differently yet, and traffic is
bit-for-bit identical to 0.5.2 (golden hashes, three cities, 3 game hours). Details, measurements and
deviations from the design are in `docs/phase-6-vehicle-architecture.md`, §11.

### Added

- `VehicleMechanics`: one source of vehicle dimensions and mechanics for every kind and car body.
  Covers axles, wheelbase, tracks, wheel and tyre sizes, steering limits and suspension constants.
- `VehicleDynamics`: a derived layer, not a physics engine. It is computed after each traffic tick
  from the existing pose, and traffic never reads it. It provides:
  - per-wheel front steering: a bicycle model from yaw rate and speed, with a path-geometry
    fallback at low speed, split by Ackermann geometry, limited through the turning centre and
    rate-limited;
  - wheel spin from the distance actually travelled;
  - yaw rate and accelerations;
  - damped roll, pitch and heave;
  - previous and current buffers for interpolation, reset at every teleport.
- Tests: the mechanics table, Ackermann, spin, springs, golden traffic hashes, plausibility,
  teleport resets and a simulation-is-three-free check (33 new, 136 in total).

### Performance

- The dynamics step costs 0.027 ms per tick at 14×14 stress (0.034 ms with heavy traffic), measured
  as a same-process on/off A/B.

## 0.5.2 — L3: group members keep their space (2026-12-06)

A focused fix for L3, the one finding the 0.5.1 audit left open. No other behaviour changed. The
measurements, root cause and remaining limitations are in `docs/audit-phase-1-to-5.md`, Part 3.

### Fixed

- **Group followers walked through other people (L3).** Followers kept their formation and never
  ran local avoidance, so two groups at a crowded curb, or a group passing people standing still,
  stood inside each other. Followers now use the same avoidance as single walkers (queue behind,
  step aside), and the leader's existing wait keeps the group together.
- **People level with each other ignored each other.** Avoidance only looked strictly ahead.
  People side by side, or a step behind, now push gently apart sideways (spacing about 0.5 m,
  speed unchanged, deterministic).
- **Crossings.**
  - A follower holds the crosswalk only once its leader has actually started across.
  - Nobody waits on the roadway: leaders on the road do not stop for lagging members.
  - Anyone on the road edges past people instead of stopping.
  - Followers close up beside a leader held just past the kerb.
- **Follower pass-through.** A follower held in a queue gets the same short pass-through as single
  walkers: after 12 s, or 30 s while its leader also waits at the curb.

### Measured (0.5.1 → 0.5.2)

- **Overlaps.** Over 14 game hours in 3 cities at 100, 200 and 300 % population:
  - overlaps lasting 30 s or more fall 57–95 %;
  - those involving a follower fall 84–100 %;
  - close pairs per sample roughly halve.
- **Groups.** Completion stays 1.0, with 0 followers dropped, 0 stranded over 60 s and 0 rescues.
  Trips are within ±3 %.
- **Roadway.** The longest stop on the road falls from 14.5 s to 0.9 s.
- **Cost.** The pedestrian tick costs +6 to +21 % (up to +0.36 ms) in `npm run bench`. Frame times
  in the browser matrix are within run-to-run noise.
- **Known limitation.** At junctions overloaded by event crowds, the worst moment can be denser
  than before: zz-top 50 h, worst sample 236 → 691 pairs. Members now queue instead of passing
  through, but the crowd still drains on its own.

### Tests

- `tests/group-spacing.test.ts`:
  - follower spacing from unrelated people, people standing still and other groups;
  - crowded curbs and queue stability;
  - no stop on the roadway;
  - completion, stranding and rescues;
  - determinism.

  It covers three cities at 100, 200 and 300 % population. The three population tests fail on
  0.5.1.
- `tests/group-spacing.measure.test.ts` holds the 14 h measurement. It runs only with `L3OUT=<file>`.
- `npm test`: 103 passed.

## 0.5.1 — Phase 1–5 audit and stabilization (2026-12-06)

A full audit of Phases 1–5 with no new features. The findings, reproductions, evidence
and measurements are in `docs/audit-phase-1-to-5.md`.

### Fixed

- **Incidents never reached "on scene" (H1).** Every emergency call was "stood down" on
  its first step, because the vehicle's `respond` mission is only applied when it pulls
  away. The incident now counts a pending `respond` plan, so it goes setup → active (tape
  at the door while the vehicle is on scene) → teardown → ended.
- **Group followers stranded at their destination (H2).** Followers behind the front
  row kept their formation gap after the leader arrived, so they stopped short of the
  door, seat or event place and could not arrive. Up to 133 were stuck at once until the
  40 s watchdog. They now close up and arrive with their leader. Event crowds grow as a result
  (they were losing most of their groups): 22–41 → 116–179 present in the browser
  benchmark's event scenes. Fewer people are left standing outdoors at 03:00.
- **Event attendance went stale (M1).** Setting the clock back zeroed the count while the
  visitors were still there, and a population change kept the old count. People now
  drift off and are counted out as they leave, and a new population starts from zero.
  Places claimed before a re-layout carry over safely.
- **GPU buffer leak (M2).** Traffic, pedestrian, weather and city views freed their
  geometries but not their `InstancedMesh` instance buffers. That was about 78 GL buffers
  per regeneration and 4 per population change. A shared `disposeInstances()` now
  releases them, and live buffers stay flat across regenerations.
- **Turning cars starved by walkers (N1, found while re-measuring).** At a busy corner,
  people on the parallel crosswalk could hold every green a turning car got, until the
  gridlock watchdog lifted the car out after 150 s. Once a car at the stop line has
  waited 40 s on a green, people at the curb now let it through first
  (`TrafficSystem.starvedAt`).
- **Ambulance overlapping a car that was pulling over (L1).** A car stopped yielding as
  soon as the siren vehicle's nose passed it, and swung back into the ambulance's side. It
  now stays pulled over until the siren vehicle's tail has cleared it.
- **Holiday checkbox (L2).**
  - Unticking it on a seeded holiday did nothing (the box ticked itself again). It now
    makes the day an ordinary one.
  - Unticking also packs up the holiday's festival. A street festival started by hand
    is left alone.
  - The user's choices carry over to a regenerated city.

### Measured performance (M1 Pro, headless Chrome 1600×1000, vsync off)

- Frame times are equal or lower than 0.5.0 in every city, condition and preset: p50
  −1.8 to +0.2 ms, and p99 at or under 13.5 ms everywhere. The draw calls are unchanged.
  The 0.5.0 outliers (14×14 heavy rain High, 14×14 events Medium) did not recur.
- Event scenes now have 94–179 people at their places (22–41 before), at the same frame cost.
- Headless tick average and p95 are slightly lower in every scenario, and there are no
  rescues. One step peaks at 19 ms in the 2,449-person events stress test (p99 5.1 ms).
- New soak run (8×8 and 14×14 × 100 % and 200 %, High, 8×, about 20 game hours): no
  degradation. Frame p50 stays within ±0.5 ms, the heap has no trend, and geometries and
  programs rise once at the first rain, then stay flat.
- Full tables are in `docs/audit-phase-1-to-5.md`.

### Remaining limitations

- Group followers do not avoid other walkers, so two groups waiting at a crowded curb can
  stand inside each other (visual only, pre-existing).
- The other 0.5.0 limitations still apply. Incident onlooker places are still empty.

### Tests and tooling

- `tests/stabilization.test.ts` adds 12 regression tests, one or more per finding. Each
  was checked to fail without its fix (the holiday and disposal tests use APIs that did
  not exist before).
- `tests/support/world.ts` wires a whole city as `Application` does, and checks the
  cross-system invariants the audit used:
  - slots, occupancy and per-edge overlaps;
  - riders and bus passengers;
  - event attendance;
  - the staff pool and stop queues.
- `npm run bench:soak` (`scripts/bench-soak.mjs`) samples frame and tick percentiles,
  heap, agent counts and GPU resources every 30 s, for 8×8 and 14×14 at normal and high
  population.

## 0.5.0 — Phase 5B: City life (2026-12-06)

### Simulation (no Three.js)

- **Calendar** (`src/simulation/Calendar.ts`).
  - Weekday, weekend and holiday timetables.
  - About one week in three has a seeded public holiday on a weekday, and the user can
    declare today a holiday.
  - Holidays run the weekend timetable: only a quarter of workers commute, and there is
    no school.
- **City events** (`src/simulation/events/CityEvents.ts`).
  - A deterministic daily programme: markets (Wednesday, Saturday and holidays), concerts
    (Friday and Saturday evenings), festivals (holidays), roadworks (most weekdays), and an
    incident for every emergency call.
  - Every event has a clear lifecycle: scheduled → setup → active → teardown → ended, or
    cancelled.
  - Rain calls outdoor events off at setup, and heavy rain ends them early.
  - Setting the clock back schedules events that had not started yet again.
  - Layouts:
    - Stages go where the largest dry crowd fits, with rows of audience places.
    - Market stalls stand in a ring, with two customer places in front of each.
    - Roadworks set out cones, barriers and three crew places along a closed run of curb
      parking.
    - Incidents get tape posts at the door.
  - The concert picks the park, of the three biggest, where a stage fits best; markets use
    another park.
- **Buses carry people** (`PedestrianSystem`, `CityLifeGate`).
  - People take the bus for long trips (over 250 m, or 170 m in rain) if a stop on one
    line is within 230 m of each end and the ride is at least 20% faster than walking.
  - They queue at the shelter in arrival order and give up after 150 s.
  - Riders alight first, then the queue boards in order up to 40 passengers.
  - The dwell time follows the number boarding and alighting (7–30 s). Buses wait for the
    last boarder, for up to 15 s more.
- **Drivers walk to and from parked cars.**
  - A parked private car calls a driver from the staff pool. The driver walks from a
    nearby door to the car's curb-side door, and the car leaves once the driver is aboard
    (or after 120 s).
  - On arrival the driver steps out and walks into a building.
- **Deliveries.**
  - Trucks head mostly to shops in the morning (72% before 11:00, 40% after).
  - The truck parks with hazard lights on. A courier carries a parcel to the door, stays
    inside 8–18 s and walks back, and the truck then leaves. It leaves after 240 s if the
    courier never comes back.
- **Event visitors and staff.**
  - Residents within 420 m are invited, nearest first and households together, from late
    setup on, up to a fill target (market 70%, concert 85%, festival 80%, less in rain).
  - They stay 1–7 minutes at their place.
  - Stallholders, performers on the stage and roadworks crews come from the staff pool.
  - Busy events raise the outdoor demand by up to 30%.
- **Roadworks in traffic.** Closed curb slots are taken out of parking. Passing vehicles
  slow to 4.2 m/s within 22 m.
- **Movement fix.** People queued nose to nose at a corner could block each other for good.
  After 12 s stuck, a short pass-through without avoidance (2.5 s) clears them. The old
  40 s rescue stays as a backstop.
- Simulation stats add stops, riders, boardings, alightings, drivers, couriers, crew,
  visitors, cars waiting for drivers, and deliveries.

### Rendering

- `EventView`: instanced stalls with striped canopies, goods and lamps; a stage with
  deck, back wall, roof, coloured lamps, speakers and light poles; cones, barriers and
  tape. Sets rise during setup and sink during teardown. The stage deck, backdrop and
  lamps glow with the event lights after dark. The view rebuilds only when an event
  changes or a set is moving.
- Vehicles: hazard lights (both indicators) on delivery trucks.
- People: couriers carry a parcel with both arms forward. Bus riders are hidden.

### UI and tooling

- A **City life** panel section: today's timetable, a holiday checkbox, Market, Concert,
  Festival and Works buttons, and the day's events with times, phase, place and visitor
  count.
- Stats panel rows: events step cost, day kind, events, buses, parking and deliveries.
- `tests/citylife.test.ts` adds 17 tests:
  - calendar determinism and holiday declaration;
  - event schedule, full lifecycles, setup and teardown progress, rain cancellation and
    early end, rewind, and keeping stage and crowd out of ponds;
  - roadworks closing and reopening slots;
  - a full Saturday in the 8×8 city: market and concert crowds, bus boarding within
    capacity, drivers and couriers, an incident lifecycle, no stuck staff, rescues and
    tick cost.
- The emergency test in `traffic.test.ts` now pools three seeds, because a single seed is
  too noisy.
- Benchmarks now run with city life wired in, and add event scenarios. The Node bench
  reports p99, max and heap; the browser bench reports the events tick and visitor counts.
- `scripts/life-views.json`: steps for the city-life screenshots in `docs/life-*.png`.

### Measured performance

Apple M1 Pro, Chrome headless, 1600×1000, vsync off, about 1,570–1,760 people outdoors in
every run. The "events" condition is 19:30 with a concert, a festival and roadworks
running (22–41 visitors at their places, plus stallholders, performers and crew).
Frame times in ms:

| City | Preset | p50 (day / night / rain / events) | p95 range | p99 range |
| --- | --- | --- | --- | --- |
| 8×8 | Low | 3.1 / 3.9 / 3.4–4.1 / 3.3 | 5.3–6.1 | 5.9–7.5 |
| 8×8 | Medium | 5.8 / 6.8 / 6.1–6.4 / 7.1 | 8.5–9.6 | 9.6–11.6 |
| 8×8 | High | 8.3 / 9.7 / 8.9–9.0 / 9.0 | 11.1–13.3 | 13.3–14.7 |
| 14×14 | Low | 4.5 / 5.3 / 5.1–5.4 / 6.2 | 7.1–9.3 | 8.0–11.3 |
| 14×14 | Medium | 6.8 / 7.6 / 7.2–7.3 / 8.5 | 8.9–10.8 | 10.4–12.1 |
| 14×14 | High | 9.5 / 9.8 / 10.2–10.7 / 10.8 | 12.4–14.2 | 14.5–15.5 |

- Two runs in the full sweep had outliers: 14×14 heavy rain on High (p50 15.2 ms) and
  14×14 events on Medium (p99 29.9 ms). Re-run on their own, they measured 10.7 / 13.5 /
  15.4 ms and 7.1 / 9.2 / 10.7 ms (p50 / p95 / p99). The outliers were headless-GPU noise.
- Frames on High are roughly 0.5–1 ms slower than in 0.4.0. The cause is the extra
  people outdoors (drivers, couriers, crews and visitors) and the event sets.
- Simulation tick p50 / p95 / p99: 1.7–3.5 / 2.1–4.7 / 2.3–7.6 ms. The events step stays
  at or under 0.1 ms p95.
- JS heap: 49–95 MB on 8×8, 126–166 MB on 14×14. Draw calls: 101–125 on 8×8, 167–191 on
  14×14 (EventView adds four instanced meshes).
- No WebGL context loss in any run.
- Headless Node (simulation only, all city life wired):

  | Scenario | Outdoors | Tick avg / p95 / p99 / max (ms) | Heap |
  | --- | --- | --- | --- |
  | 8×8, noon | 506 | 0.40 / 0.51 / 0.64 / 0.77 | 35 MB |
  | 8×8, evening, concert + festival + roadworks (98 visitors) | 414 | 0.35 / 0.43 / 0.64 / 3.5 | 39 MB |
  | 8×8, 3.3× population | 1,577 | 0.99 / 1.19 / 1.36 / 1.68 | 47 MB |
  | 14×14, heavy rain, 2.6× population, 1.7× traffic (573 driving) | 1,436 | 1.79 / 2.31 / 2.70 / 3.11 | 72 MB |
  | 14×14, 2× population, concert + festival + market (120 visitors) | 2,435 | 2.49 / 3.42 / 4.26 / 9.7 | 70 MB |

  There were no rescues in any scenario. The events step averages 0.0002–0.002 ms.
- The full-Saturday test (8×8, 07:30–21:30, every system on) averages under 0.5 ms per
  tick.

### Known limitations

- Drivers, couriers and event crews are a transient staff pool, not residents. A resident
  never drives their own car.
- People walk in real seconds while the clock runs 60× faster. Events therefore invite the
  nearest households first, and visits are short (1–7 minutes).
- Incident onlooker places are laid out but nobody stands in them yet.
- Deliveries need a free curb slot; trucks do not double-park.
- Moves to and from a vehicle, a stall or a stage place are straight lines from the
  nearest path node, so they can clip low furniture.
- Only parks host markets, concerts and festivals; no street closures for events.
- Holidays only change the timetable and add a festival; there are no decorations.

## 0.4.0 — Phase 5A: Environmental simulation (2026-12-06)

### Simulation (`src/simulation/Environment.ts`, no Three.js)

- **Environment state**, stepped on the fixed 30 Hz clock in game time: cloud, rain, fog,
  wind, surface wetness, puddles, daylight, visibility, lights-on level and sun elevation.
- **Weather kinds:** clear, cloudy, overcast, light rain, rain, heavy rain, fog. Each sets
  targets that the state eases toward. Clouds close in before rain starts (rain is capped
  until cloud passes 0.55), and rain stops before the clouds break. A full change takes
  30–45 game minutes.
- **Automatic weather** is a pure function of the seed and game time: 3-hour slots, climate
  odds, about 45% persistence from the previous slot. The first morning is always fair.
  Jumping the clock settles the weather straight to the new time.
- **Surface water:** roads wet within minutes of rain and dry over one to two hours (faster
  in sun and wind). Puddles fill more slowly and outlast the surface film.
- **Lights** come on after dusk, and by day under heavy cloud, rain and fog.
- **Traffic** reads `drivingConditions`: lower speeds and longer IDM time headways on wet
  roads and in poor visibility, and slightly more car demand in rain. Emergency vehicles
  are exempt.
- **Pedestrians** read rain intensity: fewer leisure trips (down to about 40% demand in a
  downpour), faster walking, and umbrellas for up to 97% of people outdoors.
- **Schedules** (unchanged curves, now tested): weekday morning and evening rush hours, a
  later and flatter weekend, quiet small hours.

### Rendering

- Cloud-dependent daylight: dimmer and softer key light, weaker shadows, greyer sky with a
  procedural cloud deck, stars hidden by cloud.
- Fog distance follows visibility.
- City surface shader: wet darkening and gloss, rain streaks on walls, puddles in road
  dips and gutters with sky reflections, rain ripples (High and Ultra).
- Rain streaks: GPU line segments in a world-anchored volume around the camera target,
  scaled with camera distance.
- Wet-road light glints from street lamps and vehicle head and tail lights (Medium and up).
- Window, street and vehicle lights follow the environment's `lights` level, so they come
  on in a daytime storm.

| Preset | Rain streaks | Wet-road glints | Ripples |
| --- | --- | --- | --- |
| Low | 2,500 | no | no |
| Medium | 7,000 | yes | no |
| High | 14,000 | yes | yes |
| Ultra | 22,000 | yes | yes |

No full-screen passes were added on any preset.

### UI and tooling

- Environment panel section: weather (Automatic or any kind) and day length (6–96 minutes).
- `?weather=` URL parameter.
- Stats panel rows: environment step cost, weather, surfaces and driving conditions.
- `PerfRecorder`: frame, CPU and per-system tick percentiles (p50, p95, p99, max).
- `npm run bench:browser`: headless Chrome, vsync off, a fresh browser per city and
  condition, writes `bench/results/browser.json`.
- 14 new tests in `tests/weather.test.ts` (time progression, schedules, weather
  transitions, wetting and drying, lights, determinism, traffic and pedestrian responses,
  a full rainy-day run).

### Measured performance

Apple M1 Pro, Chrome headless, 1600×1000, vsync off. About 1,600–1,650 people outdoors in
every run. Frame times in ms across day, night, rain and heavy rain:

| City | Preset | p50 | p95 | p99 |
| --- | --- | --- | --- | --- |
| 8×8 | Low | 3.1–3.3 | 3.8–4.6 | ~5.5 |
| 8×8 | Medium | 5.3–5.7 | 6.6–6.9 | 8.2–8.7 |
| 8×8 | High | 8.1–8.5 | 9.3–9.8 | 11.2–12.0 |
| 14×14 | Low | 4.5–4.7 | 5.1–5.6 | 6.4–7.0 |
| 14×14 | Medium | 6.2–6.5 | 7.6–7.9 | 9.0–9.5 |
| 14×14 | High | 9.1–9.5 | 10.3–10.8 | 12.3–12.8 |

- Vehicles driving on 14×14: 500–643 by day and in rain, 339–362 at night.
- Simulation tick p50 / p95: 1.7–3.0 / 1.9–3.9 ms. The environment step costs about 0.01 ms.
- Rain adds about 0.2–0.4 ms per frame.
- JS heap: 55–81 MB on 8×8, 125–164 MB on 14×14.
- Draw calls: 94–118 on 8×8, 160–184 on 14×14.
- Headless Node (simulation only), 14×14 heavy rain with 1,406 people outdoors and 584
  vehicles driving: 1.67 ms average tick, 2.2 ms p95, no rescues.

### Known limitations

- Reflections are faked: wet-road glints are additive quads and puddles reflect only the
  sky environment map. There are no screen-space or planar reflections.
- Vehicles and pedestrians do not look wet, and there are no splash particles.
- The 8×8 city's fleet is 234 vehicles, so it cannot reach 500 vehicles driving.
- Leisure ends at about 21:42, so the streets are nearly empty late at night.
- Browser timings come from headless Chrome; on a real display, vsync caps frames at the
  refresh rate.
- No lightning, snow or seasons.

## 0.3.0 — Phase 4: Pedestrians (2026-12-06)

### Simulation (`src/simulation/pedestrians/`, no Three.js)

- **Navigation graph** (`PedNetwork`), built from the generated city:
  - sidewalk rings on a walking line 2.25 m from the curb;
  - crossings inside every zebra band, each mapped to the traffic lanes it cuts;
  - door paths to every building;
  - park paths, bench seats and gathering spots.

  Street trees and bus shelters narrow the walking band. Routes are A*.
- **City data.**
  - Buildings now record a `door` on the front wall with a clear straight path to the
    sidewalk.
  - Parks export their path segments.
  - No random draws were added, so existing seeds generate the same cities.
- **Population.**
  - About 30 residents per block, in households of 1–4: workers, students, retirees and
    children.
  - Homes, workplaces and schools are assigned by distance.
  - A daily demand curve (commute, lunch, afternoon, evening; different at weekends) sets
    how many people are outdoors.
- **Trips and activities.**
  - Trips: commuting, lunch, shopping, park visits (bench or spot), meeting friends, and
    household outings.
  - States: inside, walking, waiting, crossing, shopping, working, resting, socializing.
  - People leave and enter buildings through their doors.
  - Late at night, stragglers are sent home.
- **Groups and families** walk side by side where the sidewalk allows it and in single
  file where it narrows. They wait for each other and break up at home.
- **Movement.**
  - Each person has their own speed, stride and preferred lateral offset.
  - People keep right and step aside for oncoming walkers. They queue behind slower walkers
    going the same way, which cannot deadlock.
  - Neighbours are found with a 2 m spatial hash rebuilt each tick by counting sort, with
    no all-pairs checks.
  - A watchdog moves on anyone stuck for 40 s; it does not fire in the test runs.
- **Crossings.**
  - At signals, people start only during the first 15 s of their axis's green and never
    during emergency pre-emption.
  - Everywhere, they wait while a vehicle is committed to the zebra or could not stop for
    them. They also wait while a siren is at the junction.
- **Traffic sees pedestrians** through a new `CrosswalkGate`:
  - a turn across an occupied or claimed crossing is not granted;
  - waiting pedestrians count as demand for that signal phase;
  - people on the road extend the green until they reach the far curb;
  - a crossing is held from the moment someone decides to walk, not only once they are on
    the tarmac.
- **Weather** (`Weather.ts`): in the rain, about 55% fewer people go out, and those who do
  carry umbrellas.

### Rendering and UI

- **`PedestrianView`.** Three box-built bodies (trousers, skirt/dress, long coat with hat),
  one `InstancedMesh` each. Clothing, skin and hair colours are per instance, and children
  are scaled down.
  - The vertex shader animates the walk: hip, knee and shoulder swing and a body bob. It
    also poses sitting, talking gestures and umbrellas.
  - The shadow depth pass uses the same posing.
  - Only people outdoors are drawn. Instances are compacted and interpolated between ticks.
  - Every person gets a soft contact shadow.
- **Panel.** A new Pedestrians section has a population slider (0–300%) and a weather
  selector. Rain also dims the key light, greys the sky and adds haze.
- **Statistics** show pedestrian step time, people outdoors and by state, groups, trips,
  crossings and the average wait.

### Tests and benchmark

- **`tests/pedestrians.test.ts`** adds 18 tests:
  - graph connectivity, the walking line, crossings inside the zebra bands, and route
    validity;
  - all eight states visited and the expected state transitions;
  - building entries and exits;
  - people stay on sidewalks, paths and crossings and out of buildings;
  - crossings start only on the walk signal;
  - no vehicle body overlaps a pedestrian on the road;
  - groups stay together, and parks and shops draw people;
  - traffic keeps flowing with 0 rescues;
  - the day/night density curve, the rain response, and determinism.

  All 56 tests pass.
- **`npm run bench`** (headless Node, 30 Hz, noon, traffic running, 60 s measured after
  120 s of warm-up):

  | Scenario | Outdoors | Vehicles driving | Pedestrian step | Traffic step |
  | --- | --- | --- | --- | --- |
  | 8×8, 100% | 466 | 128 | 0.30 ms avg, 0.35 ms p95 | 0.06 ms |
  | 8×8, 330% | 1,535 | 124 | 0.83 ms avg, 0.98 ms p95 | 0.07 ms |
  | 14×14, 100% | 1,423 | 380 | 1.10 ms avg, 1.29 ms p95 | 0.29 ms |

  There were 0 pedestrian and 0 traffic rescues in every scenario.
- **Browser** (dev build in headless Chrome, High preset, 1600×1000, adaptive resolution
  off):

  | Scenario | People drawn | Frame rate | CPU per frame |
  | --- | --- | --- | --- |
  | 8×8 | 468 | 60 fps (vsync cap) | 1.97 ms |
  | 8×8, 330% | 1,548 | 60 fps | 2.63 ms |
  | 14×14 (373 vehicles) | 1,429 | 60 fps | 2.63 ms |

  In the browser, the pedestrian step measured 1.0–2.6 ms per tick, slower than in Node.
- `npm run verify` now also fails if no pedestrians are out.

## 0.2.2 — Diorama polish (2026-12-06)

- **Road markings no longer glow in daylight.**
  - The bloom threshold is now 1.55 by day, so only real light sources bloom in daylight. At
    night it drops to 0.8, the same as before.
  - Paint is slightly less white and less glossy.
- **Ground variation.** Upward-facing grass, soil and asphalt get broad tonal patches. Lawns
  vary from sun-bleached to lush, and asphalt looks worn in places. Fine noise was already
  there.
- **Plinth.**
  - A wooden lip now frames the top edge, like a model-railway baseboard.
  - An engraved brass nameplate on the front names the city (from the seed) and lists its
    building and block counts. It is drawn on a canvas at startup, so the file still needs
    no downloads.
- **Vehicle contact shadows.** A soft rounded-rectangle shadow under every vehicle keeps
  traffic grounded, including on the Low preset where vehicles cast no shadow-map shadows.
- **Benchmark (14×14, High, 8×, headless Chrome):** 60 fps, 388 vehicles driving, traffic
  0.21 ms/tick, 0 rescues. 39 tests pass.

## 0.2.1 — Traffic tuning and studio polish (2026-12-06)

### Traffic

- **Stop signs.** At unsignalised T-junctions, the stem approach has a stop sign. Drivers
  come to a full stop at the line before asking to go, then give way to priority-road
  traffic whose path crosses theirs.
- **Turn indicators.** Vehicles blink amber before a left or right turn.
- **Pulling over for sirens.** Vehicles ahead of an emergency vehicle on the same street ease
  toward the curb and slow down. They do not pull over when the curb is taken by parked cars
  or they are close to the stop line. The emergency vehicle then passes them.
- **Car variety.** Four car bodies: sedan, hatchback, SUV and pickup.
- **Gridlock fixes.** The rescue watchdog had been firing; it now stays idle:
  - A stop-sign driver giving way no longer holds back the priority road. That had caused a
    mutual wait.
  - A grant held behind a car that is not going yet is cancelled, so it no longer blocks the
    other street.
  - A queue whose exit lane is jammed no longer keeps its signal green.

### Rendering

- **Soft shadows.** The PCF soft shadow chunk uses 16 Vogel-disc taps instead of 5. The blur
  radius is set in metres (0.9 m) and converted to shadow-map texels, so softness stays the
  same at any zoom or shadow-map size.
- **Studio backdrop** (new default; "Open sky" is still in the panel). The diorama sits on a
  table in front of a seamless paper sweep that follows the time of day, down to dark navy
  at night. The plinth leaves a soft contact shadow on the table, and the shadow camera
  covers it. Fog fades into the paper colour. Reflections still use the open sky.
- **Stop-sign models** are red stepped octagons with a white rim.

### Tests

- 39 tests pass.
- New checks:
  - stop-sign compliance (no rolling stops);
  - indicators on every turn;
  - vehicles pull over and the emergency vehicles arrive, with three dispatches on an 8×8 city;
  - 0 rescues.

### Performance

- **Traffic step (Node), 15 simulated minutes from 7:00 to 21:00:** 0.05 ms/tick on 8×8 and
  0.18 ms/tick on 14×14, with 0 rescues on five cities.
- **Browser stress run (headless Chrome, 14×14, High quality, 17:30, 8× speed):** 60 fps with
  691 vehicles (388 driving); traffic 0.38 ms/tick.

### Limitations

- Stop signs are only on T-junction stems. There are no all-way stops yet.
- Vehicles pull over only on straight lane edges, not inside junctions.
- The studio paper colour is fixed. It is not themeable from the panel yet.

## 0.2.0 — Phase 3: traffic simulation (2026-12-06)

### Implemented

- **Traffic graph** (`src/simulation/traffic/TrafficNetwork.ts`). The directed lanes from the
  road network are drivable edges. Every allowed movement through a junction is a turn edge
  following a Bézier path from the incoming lane to the outgoing one. Each turn edge lists
  the turn paths it conflicts with, found geometrically with 2.6 m clearance; paths that
  share an exit lane also conflict. The graph also holds curbside parking slots (about 1,400
  on 8×8), two circular bus lines with stops, and signals at every 4-way junction.
- **Vehicles.** Seven kinds: car, taxi, bus, truck, police car, ambulance and fire engine.
  Each has its own size and Intelligent Driver Model parameters (desired speed, acceleration,
  comfortable braking, jam distance, time headway).
- **Car following.** IDM, with leaders found along each vehicle's own route. Each edge keeps
  its occupants ordered front to back, so there is no all-pairs search. Vehicles slow for
  curves before reaching them, using each turn path's speed limit derived from its radius.
- **Intersection reservation.** A vehicle can enter a junction only after it reserves its
  turn path. A reservation needs no conflicting path to be reserved, a permitting signal,
  and enough room on the exit lane, so vehicles never block the box. Vehicles that have
  waited longer get priority. A waiting left-turner claims its path, which holds back
  newly arriving oncoming traffic and prevents starvation. A red light cancels any
  reservation the driver can still comfortably give up.
- **Actuated signals.** Each signal runs two phases: green, then amber (3 s), then all-red
  (1.5 s). Green lasts 7 to 26 s and ends early when the green approaches are empty and the
  other axis has demand. Neighbouring signals are offset so the grid is not in lock-step.
- **Routing.** Dijkstra over the edge graph, costed by travel time. Lane speeds are measured
  continuously and smoothed, so routes avoid congested streets. Turns carry small penalties.
- **Trips, destinations and parking.** The number of civilian vehicles on the road follows a
  weekday or weekend demand curve with morning and evening rush hours. The destination mix
  changes with the hour: work in the morning, shops at midday, home in the evening. Trucks
  run between industry and shops during working hours. Vehicles reserve a curbside slot
  near their destination, pull out into a gap, park, and stay a while.
- **Buses.** They loop their lines, pull into stops, wait 9 s, and wait for a gap to rejoin.
  Traffic passes a bus while it is at a stop.
- **Emergency vehicles.** Ambulances, police cars and fire engines wait at their stations.
  Random incidents (about one every 2.5 game hours) or the panel buttons dispatch them with
  sirens: they drive faster, get top reservation priority, and pre-empt signals to green
  within 80 m. After 20 to 40 s on scene they return to the station. Two police cars patrol.
- **Gridlock watchdog.** A vehicle that has not moved for 150 s is lifted into a free slot,
  and the event is counted. No rescues happened in any test or benchmark run.
- **Rendering** (`src/renderer/TrafficView.ts`, `VehicleModels.ts`):
  - One instanced mesh per vehicle kind. Poses are interpolated between 30 Hz ticks, and
    long vehicles articulate through turns because they are placed from their front and
    rear points on the path.
  - A custom shader adds headlights, tail lights and brake lights, a glowing taxi sign,
    and alternating red and blue beacons.
  - Headlight pools light the road at night.
  - Signal heads on mast arms show their live colour.
  - Bus stops have shelters.
- **UI.** A Traffic section in the panel with a density slider (0 to 200%), a random
  incidents toggle, Ambulance, Police and Fire dispatch buttons, and a short dispatch log.
  The statistics now cover vehicles, demand, average speed, queued vehicles, trips,
  reservations, rescues and traffic step time.

### Tests (12 new, 38 in total)

- **Graph checks:**
  - Every lane leads into a turn path, and every turn path starts and ends exactly on its lanes.
  - Conflicts are symmetric.
  - Perpendicular straight paths conflict, and opposing straight paths don't.
  - A left turn conflicts with oncoming straight traffic.
  - Turn paths from the same approach never conflict.
  - Routes between 40 lane pairs are connected chains.
  - Bus lines are closed loops with at least 2 stops.
- **A 4-minute rush-hour run on 6×6 blocks, checked every tick:**
  - No vehicle leaves its lane, and none overlaps another.
  - No two conflicting turn paths are ever in use at the same time.
  - No vehicle enters a junction on red while the cross street has green, and every signal cycles.
  - Queues form, trips complete, buses stop at their stops, and there are no gridlock rescues.
- **Behaviour checks:**
  - Demand is higher in rush hour than at night, both in the curve and in the vehicles on the road.
  - The same seed gives identical vehicle states.
  - A dispatched ambulance reaches the scene, with signal pre-emption observed.

### Performance (M1 Pro, headless Chrome, 1600×1000, High, adaptive resolution off)

| City | Vehicles (driving) | Speed | FPS | CPU/frame | Draw calls |
| --- | --- | --- | --- | --- | --- |
| 8×8 | 234 (116) | 1× | 60 | 1.8 ms | 90 |
| 8×8 | 234 (163) | 8× | 60 | 1.2 ms | 90 |
| 14×14 | 691 (338) | 1× | 60 | 1.7 ms | 156 |
| 14×14, density 200% | 691 (631) | 8× | 60 | 2.6 ms | 156 |

One traffic tick takes about 0.035 ms for 8×8 (234 vehicles) and 0.13 ms for 14×14
(691 vehicles), measured in Node over 14 simulated hours. In those runs the gridlock
watchdog never had to step in.

### Known limitations

- Streets have one lane in each direction, so there are no lane changes or overtaking.
  Vehicles don't pull over for sirens; emergency vehicles get priority at junctions and signals.
- Junctions without signals have no stop signs; reservations alone resolve them.
- Vehicles can't be inspected yet (Phase 6).

## 0.1.1 — Visual polish pass (2026-12-06)

- **Tilt-shift blur fixed.** The old 5-tap blur left visible blocky copies in the out-of-focus
  areas. It is now a 17-tap gaussian with taps a quarter-radius apart, so it stays smooth at full strength.
- **Flat roofs look like roofs.** The top of a facade box used to take the wall's material, so
  curtain-wall towers had reflective blue glass roofs. Tops now get a rough grey membrane
  (glass and metal walls) or a darker version of the wall colour.
- **Water moves.** Ponds and fountains have animated ripple normals, which catch sun and sky
  reflections, plus slowly drifting tonal variation. The base colour is a bit deeper.
- **Calmer night.** Shopfronts and cool-white windows no longer blow out to pure white under
  bloom. Night ambient light is slightly stronger and bluer, so streets and lawns read better.
- **Less glare by day.** Sidewalks, curbs, paving and plaza are about 10% darker.
- No change to performance: 69 draw calls and 60 fps at High on 8×8.

## 0.1.0 — Phase 0 + Phase 1 vertical slice (2026-12-06)

### Implemented

- **Foundation:** TypeScript (strict), Vite 8, Three.js r187, and a single-file build through
  `vite-plugin-singlefile`. Also a fixed-step 30 Hz clock with interpolation, seeded forkable RNG,
  a typed event bus, central config, a calendar (`SimTime`) with hour and day events,
  WebGL context-loss handling, and resize handling.
- **City generation:** a grid road network with directed right-hand lanes and lane
  connectivity (strongly connected, no U-turns). Four districts: downtown, commercial,
  residential, and an industrial belt along one edge. Parks, a school block, a civic plaza,
  and hospital, police and fire stations.
- **Lots and buildings:** lot subdivision with guaranteed street frontage, and 12 building
  recipes: detached, terraced, apartment, shops, office, high-rise, industrial, school,
  hospital, police, fire and town hall.
- **Streets and parks:** sidewalks with curbs, lane markings, zebra crossings and stop lines.
  Street trees, lamps, hydrants, benches and bins. Parks come in three layouts (cross with
  bandstand, diagonal with fountain, pond with loop path and jetty) with playgrounds,
  flower beds and trees. A countryside margin surrounds the diorama, which sits on a soil
  and wood plinth.
- **Rendering:** batched static geometry in spatial chunks and instanced vegetation and props.
  One shared city material with procedural facades and night windows. A physically based
  day/night model (solar position at 42°N), with moonlight, sky dome, stars, fog and an
  environment map. Fitted shadow maps, MSAA, bloom, tilt-shift, colour grade, vignette and
  optional GTAO. Four quality presets and adaptive resolution.
- **Interaction:** a damped orbit camera with zoom-to-cursor, touch and keyboard input, and
  presets (Isometric, Overview, Top-down, Street, Skyline). Rotate in quarter turns, and
  auto-orbit. A building inspector shows name, address, floors, height and occupants, with
  a selection box and "fly to". A zoning overlay has a legend. The control panel covers
  time, speed, time presets, seed, size, park ratio, skyline height, graphics settings
  and statistics.

### Decisions

- **Units are metres.** Blocks are 48 m curb to curb with 3 m sidewalks, roads are 10 m
  wide with 3.5 m lanes, so an 8×8 city spans about 474 m.
- **Buildings are data.** They are lists of primitives in the world layer, which keeps
  generation testable without WebGL and lets later phases query geometry, such as picking
  and the pedestrian entrances still to come.
- **Picking ray-casts the data model's part bounds** instead of GPU meshes. Batched
  geometry has no per-building objects.
- **Simulation speeds are 0, 1, 2, 4 and 8×.** Time-of-day pace comes from `timeScale`
  (one game minute per real second at 1×), so later traffic stays stable at 30 Hz.
- **Soft shadows use PCF with a radius.** Three r187 removed `PCFSoftShadowMap`.

### Tests

- 26 unit tests: RNG determinism and fork independence, fixed-step independence from frame rate,
  calendar wrapping, road-graph size and strong connectivity, right-hand lane offsets,
  generator determinism across seeds, at least 3 districts and at least 8 categories over
  8 seeds, lots inside blocks with frontage, no overlapping lots, every building part inside
  its lot, no trees inside buildings, sizes 3/5/12, a sun path with sunrise and sunset in
  range, continuity of the lighting state, and a simulated week of hour/day events.
- `npm run verify` checks the built file statically, then loads it from `file://` in headless
  Chrome. It confirms there are no network requests and no errors, switches Ultra and Low
  quality, regenerates the city, and forces a WebGL context loss and restore.

### Performance (Apple M1 Pro, headless Chrome with ANGLE/Metal, 1600×1000, adaptive resolution off)

| City | Quality | FPS | CPU/frame | Draw calls |
| --- | --- | --- | --- | --- |
| 8×8 | High | 60 (vsync) | 0.5 ms | 69 |
| 8×8 | Ultra (GTAO) | 47 | 0.6 ms | 125 |
| 14×14 | High | 60 (vsync) | — | 135 |
| 14×14 | Ultra | 41 | 0.7 ms | 257 |

Generating a city takes about 90 ms for 8×8 and about 220 ms for 14×14.
