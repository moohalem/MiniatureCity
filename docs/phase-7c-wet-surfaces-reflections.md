# Phase 7C — Wet Surfaces, Puddles & Reflections

**Status:** Complete (Phase 7C only; Phase 7D has not started).
**Reference hardware:** Apple M1 Pro, 16 GB RAM, macOS, headless Chrome (WebGL 2, Metal ANGLE, vsync off).

---

## 1. Architecture & Reflection Technique Rationale

### Why Bounded Planar Reflection (`y = 0`) + Hybrid Fallback Beats SSR Alone Here

Every asphalt road surface and road puddle in Miniature City 2.0 lies on one exact horizontal plane (`y = 0.0`). Evaluating WebGL 2 reflection techniques against this architecture:

- **Screen-Space Reflections (SSR) alone** fail on Miniature City 2.0's elevated isometric and diorama camera pitches (`0.15–0.85 rad`), where tall illuminated building facades, high street-lamp fixtures (`y = 4.66 m`), and vehicles behind nearer geometry are frequently off-screen or depth-occluded in screen space—causing missing light reflections and harsh screen-edge cutouts.
- **Unrestricted per-vehicle/per-puddle cubemaps or planar mirrors** are prohibited by draw-call and render-target budgets.
- **Selected Hybrid Technique (`PlanarReflection` + Dedicated Ground Material + Directional Glint/PMREM Fallback):**
  1. **Single bounded `y = 0` planar reflection pass (`src/renderer/PlanarReflection.ts`):** Mirrors `mainCamera` across `y = 0` using a **strictly right-handed camera basis (`det = +1`)** (`mirrorCameraAcrossPlane`), preserving scene triangle winding and backface culling without cloning or flipping any materials. Renders into **one** reusable, quality-scaled `HalfFloatType` `WebGLRenderTarget` (`samples: 0`, linear HDR) with `shadowMap.autoUpdate = false` (zero shadow-map re-renders, zero shader recompilation). Captures **true reflections** of:
     - Street lamps (posts and HDR emissive lamp heads)
     - Vehicle bodies, headlights, tail lights, and brighter brake lights
     - Emergency vehicle flashing red/blue roof lightbars (phase-locked)
     - Illuminated building windows and shopfronts
     - Traffic signals, trees (High+), pedestrians/wheels/props (Ultra), and open sky/clouds/stars (even in studio backdrop mode)
     - Naturally hardware-depth-occluded by solid buildings (lights behind buildings never bleed through walls).
  2. **Dedicated ground/road material split (`Materials.ground` vs. `Materials.city`):** Isolating wet-asphalt, domain-warped puddle, concentric ripple, and planar reflection shaders onto the single batched `ground` mesh (`Materials.ground`) keeps `Materials.city` (buildings & plinth) at its slim Phase 7B register footprint—avoiding Apple Silicon fragment register-pressure penalties on building pixels and accelerating the reflection pass itself.
  3. **Zero-cost dry skip & Low fallback:** When `wetness <= 0.008 && puddles <= 0.008` or on **Low** quality, the reflection pass skips completely (`0` render targets, `0` extra draw calls, `0.00 ms`), binding a `1×1` placeholder `DataTexture` so shaders never recompile across dry↔rain or quality transitions. On **Low**, `WeatherView`'s upgraded directional glints (supporting street lamps, per-class headlights, tail/brake lights, and phase-locked emergency strobes with fog attenuation) + sky PMREM IBL provide a deliberate, coherent fallback.

---

## 2. Wet Asphalt Material (`src/assets/shaders/groundWet.glsl` & `src/renderer/WetSurface.ts`)

- **Continuous wetness progression:** Drives darkening and roughness continuously from dry (`albedo 1.0`, `roughness ~0.90`) → damp (`~0.72`, `~0.44`) → saturated (`~0.48`, `~0.16`) → deep puddle (`~0.32`, `0.025–0.055`), free of threshold popping.
- **Non-plastic micro-surface & drying patchiness:** Multi-scale aggregate grain (`microGrain`), macro wear variation (`macroWear`), wheel-track lane film boost, and patchy intermediate drying/wetting (`localWet`) prevent wet streets from reading as uniform plastic.
- **Strictly dielectric (non-metallic):** `metalnessFactor = 0.0` on wet asphalt and puddles; physical water dielectric Fresnel (`IOR 1.333`) keeps reflected lamps, taillights, and emergency beacons color-accurate rather than metallic-tinted.
- **Anisotropic wet-asphalt reflection stretching (`src/assets/shaders/cityRefl.glsl`):** Standing puddles sample the planar reflection sharply (disturbed by rain ripples), while rough wet asphalt runs a compact low-register vertically elongated multi-tap kernel (3 taps Medium, 5 taps High, 7 taps Ultra) scaled by `roughnessFactor` to produce realistic vertical light ribbons.
- **Grazing specular stability:** A smooth Reinhard soft-knee (`ds / (1 + 0.75 * ds)`) on `reflectedLight.directSpecular` on wet roads prevents pooled `SpotLight`s and `PointLight`s from blowing out into white bloom balls on `0.03`-roughness puddles at grazing angles.

---

## 3. Organic Drainage-Guided Puddles (`src/renderer/WetSurface.ts` & `groundWet.glsl`)

- **Strict roadway placement:** Masked to `onRoad && up > 0.9 && vCityPos.y < 0.06` using `uRoadGrid` (`originX`, `originZ`, `pitch`, `halfWidth`), with soft curb inset fade (`edgeFade`). Puddles never float above roads, clip vehicles, or appear on sidewalks, parks, or roofs.
- **Deterministic per-seed layout:** Offset by `puddleSeedOffset(city.seed)` so identical seeds always reproduce the exact same puddles while different seeds produce unique layouts.
- **Organic shapes & drainage guidance:** Combines curb-gutter drainage bias (`0.48–0.94 * halfWidth`), subtle wheel-track depressions, and intersection corner aprons with **2D domain-warped multi-octave basin noise** (`macro + meso + fine`), yielding irregular puddles of varied sizes, interior depths (`cityPuddleDepth`), and darkened damp meniscus rims (`puddleRim`).

---

## 4. Rain Ripples & Settling Decay

- **Multi-layer concentric wave packets:** Up to 4 overlapping grid-jittered expanding ring layers (1 Low, 2 Medium, 3 High, 4 Ultra + fine downpour shimmer) using smooth Gaussian wave packets (no hard `step` popping). Rain intensity controls both drop spawn density and amplitude.
- **Dual-path perturbation:** `cityRippleGrad` perturbs both PBR surface normals (`<normal_fragment_maps>`) and planar reflection UVs (`cityRefl.glsl`), visibly rippling reflected street lamps, headlights, taillights, emergency beacons, and illuminated windows without harsh noise.
- **Smooth settling decay (`stepRippleEnergy`):** Renderer-side exponential smoothing (`τ_rise = 0.55 s`, `τ_decay = 2.5 s`) makes puddles visibly calm into glassy mirrors over several seconds after rainfall stops rather than snapping flat on one frame.

---

## 5. Quality Preset Budgets (`src/renderer/QualitySettings.ts`)

| Preset | Wet Asphalt | Puddles (`puddleQuality`) | Planar Reflection Target | Reflected Content | Reflected Wheels (`wheelSegments`) | Anisotropic Filter | Ripples (`rippleQuality`) | Fallback Glints |
| --- | --- | --- | --- | --- | :---: | :---: | --- | :---: |
| **Low** | Basic continuous wet darkening & dielectric sheen | Limited (`0`) | **Off** (`0×0`, `0` targets) | PMREM sky + upgraded directional glints (lamps, headlights, tail/brake, emergency) | Off (`0`) | `1` tap (off) | Minimal (`0`, 1-layer shimmer) | `1.00×` (active fallback) |
| **Medium** | Full wet response + micro-variation | Moderate (`1`, domain-warped) | `0.25×` (cap `480×300`, `1` HalfFloat RT) | Buildings/windows, lamps, vehicles/lights, LOD wheels, signals, sky | `8` seg (`48` tris/wheel) | `3` taps | Simplified (`1`, 2-layer + decay) | `0.08×` (subtle grazing) |
| **High** | Full wet response + micro-variation | Full (`2`, multi-scale organic + rim) | `0.40×` (cap `768×480`, `1` HalfFloat RT) | Buildings/windows, lamps, vehicles/lights, LOD wheels, signals, trees, sky | `10` seg (`60` tris/wheel) | `5` taps | Full (`2`, 3-layer + wet-film impacts + decay) | `0.00×` (pure planar) |
| **Ultra** | Full wet response + micro-variation | Full (`2`, multi-scale organic + rim) | `0.50×` (cap `1024×640`, `1` HalfFloat RT) | Full scene above `y = 0` (LOD wheels, pedestrians, props) | `12` seg (`72` tris/wheel) | `7` taps | Highest (`3`, 4-layer + micro-shimmer + decay) | `0.00×` (pure planar) |

---

## 6. Performance Benchmarks (Phase 7B Baseline vs. Phase 7C)

Apple M1 Pro (16 GB RAM), headless Chrome, `1600×1000`, vsync off, adaptive resolution off (28-cell matrix).
*Note on host load:* During the post-implementation benchmark run, concurrent macOS WebKit/WindowServer GPU activity added a uniform ~1.3× baseline shift across all dry and wet cells alike (visible directly in `day-dry` rows where planar reflection is completely off with identical draw calls and triangles). Both absolute measurements and the clean within-run dry→rain reflection delta are reported below.
*Known pre-existing exclusion:* `14×14 Ultra` (`GTAOPass` + wheel shadows) already exceeded headless Chrome timeouts prior to Phase 7B and remains excluded (unchanged from Phase 7B).

| City | Condition | Quality | Phase 7B p50 / p99 (ms) | Phase 7C p50 / p99 (ms) | CPU p95 (ms) | Refl RT | Refl Targets | Draw Calls (7B → 7C) | Tris k (7B → 7C) | Heap (MB) |
| --- | --- | --- | --- | --- | --- | --- | :---: | --- | --- | --- |
| 8×8 | day-dry | low | 3.1 / 5.8 | 3.6 / 7.7 | 6.4 | off | 0 | 104 → 104 | 1792 → 1795 | 105.2 |
| 8×8 | day-dry | medium | 6.8 / 9.8 | 9.3 / 14.0 | 11.0 | off | 0 | 121 → 121 | 1914 → 1913 | 117.3 |
| 8×8 | day-dry | high | 10.1 / 13.4 | 13.9 / 28.2 | 15.4 | off | 0 | 125 → 125 | 2548 → 2554 | 100.8 |
| 8×8 | day-dry | ultra | 16.6 / 34.7 | 21.8 / 27.7 | 24.6 | off | 0 | 243 → 243 | 7346 → 7347 | 130.0 |
| 8×8 | day-rain | low | 3.1 / 5.8 | 3.7 / 7.7 | 6.5 | off | 0 | 107 → 108 | 1653 → 1655 | 87.6 |
| 8×8 | day-rain | medium | 6.9 / 10.2 | 10.0 / 14.5 | 11.9 | 400×250 | 1 | 125 → 160 | 1776 → 2297 | 114.7 |
| 8×8 | day-rain | high | 10.6 / 14.2 | 15.4 / 33.8 | 17.7 | 640×400 | 1 | 129 → 168 | 2411 → 3472 | 102.5 |
| 8×8 | day-rain | ultra | 16.8 / 35.1 | 24.6 / 30.7 | 27.4 | 800×500 | 1 | 236 → 284 | 7064 → 9190 | 104.8 |
| 8×8 | night-dry | low | 3.0 / 5.6 | 3.5 / 7.7 | 6.3 | off | 0 | 106 → 106 | 1586 → 1586 | 93.6 |
| 8×8 | night-dry | medium | 6.6 / 9.9 | 8.8 / 13.7 | 11.0 | off | 0 | 123 → 123 | 1738 → 1738 | 119.6 |
| 8×8 | night-dry | high | 9.8 / 13.4 | 14.0 / 28.9 | 15.7 | off | 0 | 127 → 127 | 2381 → 2381 | 98.8 |
| 8×8 | night-dry | ultra | 16.4 / 34.4 | 22.6 / 30.0 | 25.5 | off | 0 | 233 → 233 | 7013 → 7016 | 111.5 |
| 8×8 | night-rain | low | 3.1 / 5.7 | 3.6 / 7.8 | 6.5 | off | 0 | 107 → 108 | 1586 → 1588 | 87.2 |
| 8×8 | night-rain | medium | 6.8 / 10.1 | 9.7 / 14.3 | 11.9 | 400×250 | 1 | 125 → 160 | 1740 → 2261 | 92.4 |
| 8×8 | night-rain | high | 10.4 / 13.5 | 15.0 / 33.2 | 17.4 | 640×400 | 1 | 129 → 168 | 2383 → 3444 | 124.5 |
| 8×8 | night-rain | ultra | 16.6 / 35.5 | 24.5 / 31.3 | 27.3 | 800×500 | 1 | 236 → 284 | 7017 → 9130 | 128.5 |
| 14×14 | day-dry | low | 6.7 / 9.8 | 7.2 / 12.1 | 10.3 | off | 0 | 170 → 170 | 5203 → 5205 | 120.3 |
| 14×14 | day-dry | medium | 8.4 / 11.8 | 11.2 / 17.6 | 14.2 | off | 0 | 187 → 187 | 5565 → 5565 | 122.1 |
| 14×14 | day-dry | high | 12.1 / 15.7 | 15.9 / 34.5 | 19.3 | off | 0 | 191 → 191 | 7326 → 7327 | 140.2 |
| 14×14 | day-rain | low | 6.2 / 8.7 | 6.9 / 11.7 | 10.3 | off | 0 | 173 → 174 | 4784 → 4792 | 133.5 |
| 14×14 | day-rain | medium | 8.4 / 12.3 | 12.6 / 26.1 | 15.5 | 400×250 | 1 | 191 → 259 | 5140 → 6673 | 160.9 |
| 14×14 | day-rain | high | 12.1 / 15.9 | 18.0 / 35.5 | 22.0 | 640×400 | 1 | 195 → 267 | 6895 → 9904 | 132.7 |
| 14×14 | night-dry | low | 5.8 / 8.6 | 6.3 / 11.1 | 9.9 | off | 0 | 172 → 172 | 4579 → 4579 | 123.6 |
| 14×14 | night-dry | medium | 8.3 / 11.6 | 11.0 / 16.3 | 13.4 | off | 0 | 189 → 189 | 5020 → 5020 | 153.6 |
| 14×14 | night-dry | high | 12.1 / 15.4 | 15.7 / 34.3 | 19.2 | off | 0 | 193 → 193 | 6804 → 6804 | 136.0 |
| 14×14 | night-rain | low | 6.7 / 9.5 | 6.8 / 11.1 | 10.0 | off | 0 | 173 → 174 | 4579 → 4585 | 153.0 |
| 14×14 | night-rain | medium | 9.0 / 12.9 | 12.4 / 26.2 | 15.5 | 400×250 | 1 | 191 → 259 | 5026 → 6557 | 142.7 |
| 14×14 | night-rain | high | 13.2 / 17.3 | 18.1 / 35.1 | 21.6 | 640×400 | 1 | 195 → 267 | 6810 → 9820 | 159.9 |

**Key performance findings:**
- **Dry cost:** `+0` draw calls, `0` reflection targets, `0.00 ms` reflection pass overhead.
- **Material-split optimization:** Splitting `Materials.ground` from `Materials.city` removed building-fragment register pressure and cut `14×14 night-rain high` p50 by `-3.7 ms` (`21.8 ms → 18.1 ms`) and `14×14 night-rain medium` by `-4.2 ms` (`16.6 ms → 12.4 ms`).
- **True dry→rain reflection cost (within-run delta):**
  - Low: `+0.1 ms` (`0` targets, fallback glints only).
  - Medium (`400×250` RT): `+0.7–0.9 ms` on `8×8`, `+1.4 ms` on `14×14` (`+35` to `+68` reflection draw calls, `0.4–0.7 ms` CPU).
  - High (`640×400` RT): `+1.0–1.5 ms` on `8×8`, `+2.1–2.4 ms` on `14×14` (`+39` to `+72` reflection draw calls).
  - Ultra (`800×500` RT): `+1.9–2.8 ms` on `8×8` (`+48` reflection draw calls).

---

## 7. Visual Acceptance Results

All 17 acceptance scenarios (plus Low vs. Ultra comparison pair, 18 frames total) were captured from consistent cameras before (`snapshots/phase-7c-baseline/`) and after (`snapshots/phase-7c/` + `telemetry.json`) and inspected visually at both avenue distance and close puddle zoom:

- Confirmed progressive dry → damp → heavy-rain asphalt darkening without metallic look or popping (`01`–`03`).
- Confirmed rainy golden hour, dusk, and night transitions with reflected street lamps, traffic signals, and illuminated building windows (`04`–`06`, `10`, `12`).
- Confirmed visible reflected headlights, tail lights, brighter brake lights, and flashing red/blue police emergency beacons on wet asphalt and inside puddles (`07`–`09`, `11`). Visual inspection caught an initial approaching-headlight `SpotLight` GGX bloom blowout (`07`, `11`) and minor glint overlap on High/Ultra (`10`, `17b`); both were fixed via the wet-road `directSpecular` soft-knee and setting `glintFallbackScale = 0` on High/Ultra, then re-verified.
- Confirmed concentric rain ripples visibly disturbing reflected lights during heavy rain (`13`), settling smoothly after rain stops (`14`), uneven drying patches with lingering gutter puddles (`15`), foggy rainy night attenuation (`16`), and clear Low-fallback vs. Ultra-planar scaling (`17a`, `17b`).

---

## 8. Known Limitations & Deferred Work

- **Wheel spray / tire splashes (deferred):** Per Phase 7C scope guidelines, vehicle wheel water splashes were intentionally deferred to avoid adding per-vehicle particle emitters and to keep Phase 6 vehicle systems untouched.
- **Sidewalk & rooftop planar reflections:** The bounded planar mirror lies strictly on the `y = 0` roadway plane; raised sidewalks (`y = 0.15 m`) and rooftops receive continuous wet darkening, micro-roughness, and PMREM sky reflections rather than separate height-offset planar passes.
- **Single-height mirror approximation for road markings (`y = 0.012 m`):** Painted crosswalks and lane lines sit `1.2 cm` above `y = 0`, which is visually imperceptible at street and diorama scales.
- **Phase 7D not started:** Post-processing upgrades, advanced atmospheric/volumetric lighting, or final lighting polish belong to Phase 7D and have not begun.

---

## 9. Vehicle Ground Contact & Street-Lamp Volumetric Integration Addendum

A focused visual follow-up addressed two defects observed in rainy close-ups:

1. **Tyre-ground contact on wet roads:** Physically, every vehicle's tyres already rest at `y = 0.000 m`. The apparent partial submersion was caused by:
   - `lightPools` floating at `y = curbHeight + 0.03 = 0.18 m` across the entire roadway (slicing across the lower 55% of a `0.33 m` car wheel whenever street lamps activated during night or rainy daytime gloom).
   - `TrafficView.setReflectionPass` hiding `wheels.group` on Medium/High planar reflections, leaving reflected vehicles wheel-less in puddles.
   - Vehicle contact shadows (`blobs`, `y = 0.04 m`, `polygonOffset: -2`), beams (`0.032 m`), spills (`0.028/0.036 m`), and fallback glints (`0.035 m`) sitting 3–4 cm above the road.
   - **Fix:** Replaced flat `y = 0.18 m` lamp quads with conformed 2-step `streetLampPoolGeometry` (road `y = 0.016 m`, sidewalk `y = curbHeight + 0.012 m`, fading to `0` at `x = -2.25 m` clear of building walls); kept `wheels.group` always visible in planar reflections (`+3` instanced draws); lowered `blobs` (`0.014 m`, tightened footprint, `polygonOffset: -0.25/-0.5`), `beams` (`0.017 m`), `spills` (`0.018/0.020 m`), and `glints` (`0.021 m`).
2. **Street-lamp atmospheric beam & ground integration:** Added 1 instanced draw call (`lampBeams`, `streetLampBeamGeometry` + `lampBeam.{vert,frag}.glsl`, hidden in clear daylight) anchoring a restrained, Fresnel-softened scattering cone from each luminaire lens (`y = 4.73 m`) down to its road pool centre (`y = 0.016 m`), harmonized with the ground-conformed pool and planar luminaire reflection.
3. **Unloaded M1 Pro benchmark verification (`1600×1000`, vsync off):**
   - `8×8 day-dry High`: `9.7 ms` p50 / `12.8 ms` p99 (vs Phase 7B `10.1 / 13.4 ms`).
   - `8×8 night-rain High`: `11.3 ms` p50 / `14.6 ms` p99 (`+0.9 ms` vs Phase 7B `10.4 / 13.5 ms`).
   - `14×14 night-dry High`: `12.3 ms` p50 / `16.1 ms` p99 (`+0.2 ms` vs Phase 7B `12.1 / 15.4 ms`).
   - `14×14 night-rain Medium`: `12.0 ms` p50 / `15.2 ms` p99; `14×14 night-rain High`: `17.9 ms` p50 (reflecting 16-segment wheels on all vehicles adds `+1.67M` tris at `14×14`).

---

## 10. Reflection Wheel Geometry Optimization

### Architecture & Quality Budgets

To eliminate the ~1.25–1.67M reflected wheel triangle overhead introduced by reflecting full primary wheels on `8×8` and `14×14` cities without regressing tyre-ground contact or wheel silhouette quality:

- **Primary camera untouched:** `wheelGeometry(...)` in `src/renderer/vehicles/WheelGeometry.ts` is unchanged. All primary-camera wheels keep their full multi-ring rounded tread, inset dishes, lug nuts, and alloy spokes/vented discs.
- **Reflection-specific wheel LOD (`reflectionWheelGeometry`):** Builds a compact closed cylinder of `6 × N` triangles (`2N` outer tread + `2N` outer rubber sidewall annulus + `N` metallic rim disc + `N` inner rubber back disc) at the exact unit outer radius (`1.0`) with matching vertex attributes (`position`, `normal`, `color`, `aMat`, `aBlur`, `aRim`) so it shares the existing wheel shader material.
- **Quality budgets (`REFLECTION_WHEEL_SEGMENTS`, wired into `QUALITY_PRESETS[*].wetReflection.wheelSegments`):**
  - **Low:** `0` (planar reflections off).
  - **Medium:** `8` segments → `48` tris/wheel (vs. `384` primary = **-87.5%**).
  - **High:** `10` segments → `60` tris/wheel (vs. `512` primary = **-88.3%**).
  - **Ultra:** `12` segments → `72` tris/wheel (vs. `640` primary = **-88.8%**).
- **Zero-copy reflection pass swap (`VehicleWheels.ts`, `TrafficView.ts`):** Each of the 3 fleet-wide wheel sets (`alloy`, `steel`, `heavy`) owns a paired `reflMesh: THREE.InstancedMesh` (`castShadow = false`, `receiveShadow = false`) that aliases `reflMesh.instanceMatrix = mesh.instanceMatrix`, `iBlur`, `iRim`, and `material`. `TrafficView.setReflectionPass(active)` calls `wheels.setReflectionPass(active)` to flip `.visible` flags and sync `.count` with zero per-frame matrix copies, zero heap allocations, zero extra draw calls, and zero extra reflection render targets.

### Visual Acceptance (Before `87ef6de` vs. After LOD)

All 8 required scenarios captured at identical camera positions (`snapshots/refl-lod-before/` vs. `snapshots/refl-lod-after/`):

1. `01-yellow-car-rain-night.png` — Circular reflected wheels & metallic rims match `87ef6de`; `-395k` tris (`4,119k → 3,724k`).
2. `02-puddle-yellow-car-close.png` — Close-up puddle reflection preserves tyre-ground contact and circular silhouette.
3. `03-steered-front-wheels.png` — Reflected front wheel tracks Ackermann steering angle (`-0.38 rad`) accurately.
4. `04-bus-reflection.png` — Dual-axle bus reflection complete (`-426k` tris).
5. `05-truck-reflection.png` — Heavy truck reflection complete (`-426k` tris).
6. `06-emergency-vehicle-reflection.png` — Police cruiser + red/blue emergency reflections intact.
7. `07-14x14-high-rain-night.png` — Dense `14×14 High` avenue reflection intact (`11,206k → 9,956k`, **`-1,250k` tris**).
8. `08-14x14-medium-rain-night.png` — Dense `14×14 Medium` avenue reflection intact (`7,605k → 6,655k`, **`-950k` tris**).

### 3-Repetition Benchmark Validation (`1600×1000`, vsync off, adaptive resolution off)

Three independent repetitions with settle pauses on an unloaded Apple M1 Pro (16 GB RAM), comparing:
- **Phase 7B (`27a61f5`):** Prior single-run unloaded baseline (no planar reflection).
- **Pre-LOD (`87ef6de`):** 3-run baseline immediately prior to LOD on identical machine conditions.
- **Post-LOD:** 3-run measurement immediately after LOD on identical machine conditions.

> **CPU vs. GPU measurement note:** `CPU p95` and `Refl CPU p95` measure JavaScript/WebGL submission wall-clock time, not isolated Metal GPU execution time. On `8×8 High night-rain`, the WebGL driver periodically flushes the Metal command queue inside the reflection pass submit call (making `Refl CPU p95` read ~`10.8 ms` while `14×14` reads `0.4 ms` because the flush occurs later at main-pass present). End-to-end `frameMs` (`p50`/`p95`/`p99`) reflects total combined GPU+CPU pacing.

| Scenario | Phase 7B p50 / p95 / p99 (ms) | `87ef6de` p50 runs (med ± rng) | Post-LOD p50 runs (med ± rng) | `87ef6de` → Post p95 med (ms) | `87ef6de` → Post p99 runs (med) | CPU p95 (ms) | Refl CPU p95 (ms) | Refl RT | Calls | Tris k (`7B` / `87ef6de` → Post) |
| --- | --- | --- | --- | --- | --- | :---: | :---: | :---: | :---: | --- |
| **8×8 High day-dry** | 10.1 / 11.7 / 13.4 | `10.5, 10.2, 10.3` (**10.3**, `0.3`) | `10.3, 10.1, 10.1` (**10.1**, `0.2`) | 11.1 → **11.6** | `13.5, 13.2, 13.6` (13.5) → `13.7, 13.3, 13.4` (**13.4**) | 10.9 | 0.0 | off | 125 | `2,548` / `2,585` → **2,585** (`0k`) |
| **8×8 High night-rain** | 10.4 / 11.8 / 13.5 | `11.0, 10.9, 11.0` (**11.0**, `0.1`) | `10.9, 10.8, 10.9` (**10.9**, `0.1`) | 12.3 → **12.4** | `14.4, 14.5, 14.5` (14.5) → `14.1, 14.4, 13.8` (**14.1**) | 11.8 | 10.8 | 640×400 | 172 | `2,383` / `4,011` → **3,584** (`-427k`) |
| **14×14 Medium day-dry** | 8.4 / 10.0 / 11.8 | `8.3, 8.3, 8.4` (**8.3**, `0.1`) | `8.2, 8.3, 8.3` (**8.3**, `0.1`) | 9.9 → **10.2** | `11.3, 11.5, 11.3` (11.3) → `11.7, 11.8, 11.3` (**11.7**) | 9.4 | 0.0 | off | 187 | `5,565` / `5,641` → **5,641** (`0k`) |
| **14×14 Medium night-rain** | 9.0 / 11.4 / 12.9 | `11.0, 11.0, 11.0` (**11.0**, `0.0`) | `10.5, 10.5, 10.5` (**10.5**, `0.0`) | 12.6 → **12.2** | `13.9, 13.9, 14.7` (13.9) → `13.7, 14.2, 13.9` (**13.9**) | 11.7 | 0.4 | 400×250 | 263 | `5,026` / `7,890` → **6,941** (`-949k`) |
| **14×14 High day-dry** | 12.1 / 13.8 / 15.7 | `12.0, 12.0, 11.9` (**12.0**, `0.1`) | `11.9, 11.9, 11.7` (**11.9**, `0.2`) | 13.7 → **13.9** | `15.1, 15.8, 15.5` (15.5) → `14.6, 15.1, 14.6` (**14.6**) | 13.0 | 0.0 | off | 191 | `7,326` / `7,424` → **7,424** (`0k`) |
| **14×14 High night-rain** | 13.2 / 15.4 / 17.3 | `16.6, 16.4, 16.5` (**16.5**, `0.2`) | `15.8, 15.8, 15.5` (**15.8**, `0.3`) | 33.9 → **18.1** (`-15.8 ms`) | `34.8, 34.6, 34.8` (34.8) → `33.1, 33.9, 18.6` (**33.1**) | 16.9 | 0.4 | 640×400 | 271 | `6,810` / `11,491` → **10,241** (`-1,250k`) |

### Key Takeaways & Remaining Cost

- **Triangle reduction:** `-1.25M` tris on `14×14 High night-rain` (`11,491k → 10,241k`), `-949k` tris on `14×14 Medium night-rain` (`7,890k → 6,941k`), and `-427k` tris on `8×8 High night-rain` (`4,011k → 3,584k`) with zero added draw calls.
- **`14×14 High night-rain` p95 cliff eliminated:** Reducing p50 from `16.5 ms` → `15.8 ms` brought median frame time back under the 60 Hz (`16.67 ms`) Metal swapchain cadence across all 3 runs, collapsing p95 from **`33.9 ms` → `18.1 ms` (`-15.8 ms`)** and dropping Run 3 p99 to `18.6 ms` (Runs 1–2 still show rare 1% tail frames crossing `16.67 ms` into a `33.1–33.9 ms` swap stall).
- **`14×14 Medium night-rain`:** Improved cleanly from `11.0 ms` → `10.5 ms` p50 (`0.0 ms` spread across all 3 runs) and `12.6 ms` → `12.2 ms` p95.
- **Remaining gap vs. Phase 7B (`+2.6 ms` on `14×14 High`, `+1.5 ms` on `14×14 Medium`):** Expected baseline cost of rendering the mirrored `640×400` / `400×250` planar reflection pass (buildings, illuminated windows, street lamps, trees on High, vehicles, and 10-/8-segment LOD wheels) plus the atmospheric street-lamp scattering beams. Further reductions would require culling distant buildings/trees or shrinking the planar reflection target below `640×400`, which would visibly degrade reflection fidelity.
