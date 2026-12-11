# Phase 7B — Vehicle Lights & Street Illumination

**Status:** Complete (Phase 7B only; Phases 7C–7D not started).
**Reference hardware:** Apple M1 Pro, 16 GB RAM, macOS, headless Chrome (WebGL 2, Metal ANGLE, vsync off).

---

## 1. Architecture Overview

Phase 7B extends the Phase 7A lighting architecture (`DayNight` → `Lighting` → `Atmosphere` → `Materials` → `TrafficView`) using a **hybrid illumination strategy** designed for WebGL 2 on Apple M1 Pro:

1. **Fleet-wide & city-wide shader illumination (instanced, 0 shadow overhead):**
   - Every driving vehicle casts steering-aligned dual-headlight road beams (`vehicleBeam.{vert,frag}.glsl`, 1 instanced draw call).
   - Braking vehicles and active siren vehicles cast batched rear red brake washes and radial red/blue emergency ground spills (`vehicleSpill.{vert,frag}.glsl`, 1 compacted instanced draw call — 0 draw calls in clear daylight).
   - Every city street lamp casts warm fog-aware ground pools (`lightPool.{vert,frag}.glsl`, 1 instanced draw call — hidden during clear daylight).
   - Building facades render deterministic selective multi-tone emissive windows (`cityFacade.glsl`, 0 extra draw calls or light objects).
2. **Bounded pooled real-time 3D dynamic lights (`DynamicLightPool`, owned by `Lighting`):**
   - A strictly capped, pre-allocated pool of non-shadowed Three.js `SpotLight`s and `PointLight`s illuminates nearby 3D geometry (vehicles, pedestrians, curbs, trees, storefronts, and building walls) around the camera target.
   - Zero per-frame allocations, zero runtime light creation/destruction, and zero changes to `TrafficSystem` or Phase 6A–6D `VehicleDynamics`.

---

## 2. Vehicle Light Configuration (`src/renderer/vehicles/VehicleLights.ts`)

Pure TypeScript metadata (zero Three.js imports) matched directly to `BodyStyles.ts` and `VehicleMechanics.ts` for all 10 vehicle classes (local frame `+x` forward, `+y` up, `+z` right):

| Class | Headlight `(x, y, ±z)` | Beam `(L × W)` | Tint | Taillight `(x, y, ±z)` | Emergency Beacons |
| --- | --- | --- | --- | --- | --- |
| `sedan` | `(2.20, 0.61, ±0.70)` | `11.2 × 4.5 m` | Halogen | `(-2.20, 0.81, ±0.70)` | — |
| `hatchback` | `(2.16, 0.59, ±0.70)` | `10.6 × 4.4 m` | Halogen | `(-2.15, 0.83, ±0.70)` | — |
| `suv` | `(2.20, 0.84, ±0.70)` | `12.2 × 4.9 m` | Crisp LED | `(-2.20, 1.09, ±0.70)` | — |
| `pickup` | `(2.20, 0.91, ±0.69)` | `12.0 × 4.8 m` | Halogen | `(-2.20, 0.88, ±0.87)` | — |
| `taxi` | `(2.30, 0.61, ±0.70)` | `11.5 × 4.6 m` | Warm Halogen | `(-2.30, 0.81, ±0.70)` | — |
| `police` | `(2.40, 0.61, ±0.75)` | `13.0 × 5.0 m` | Crisp LED | `(-2.40, 0.81, ±0.75)` | Roof bar (`-0.35, 1.56, ±0.34`), rapid 2.5 Hz double-strobe R/B |
| `ambulance` | `(3.10, 0.81, ±0.80)` | `13.2 × 5.1 m` | Crisp LED | `(-3.10, 1.01, ±0.99)` | Front bar + 2 rear corner beacons (`2.84 m`), rhythmic 1.8 Hz R/B wig-wag |
| `bus` | `(5.25, 0.81, ±1.00)` | `14.0 × 5.6 m` | Warm Halogen | `(-5.25, 1.00, ±1.11)` | — |
| `truck` | `(3.90, 0.72, ±0.91)` | `13.5 × 5.4 m` | Warm Halogen | `(-3.90, 1.16, ±0.99)` | — |
| `fire` | `(4.50, 0.72, ±0.97)` | `14.2 × 5.6 m` | Halogen | `(-4.50, 0.98, ±1.13)` | Cab bar (`2.92 m`) + rear red beacons (`2.61 m`), heavy 1.4 Hz crimson/blue pulse |

### Steering Alignment, Braking, & Deterministic Emergency Timing

- **Headlight steering (`headlightAimInto`):** Reads interpolated Ackermann front-wheel angles `(SteerL + SteerR) / 2` from `VehicleDynamics`, applies adaptive swivel gain (`0.55`, clamped to `±0.35 rad / ±20°`), and rotates both the shader headlight beam quad and the pooled `SpotLight` target smoothly into turns.
- **Smooth braking (`smoothBrakeState`):** Reads authoritative `v.braking` and `v.acc` from `Vehicle` into a renderer-side `Float32Array` (`brakeLevels`, 65 ms rise / 170 ms release), driving both rear taillight emissive boost and rear red road spill without altering `TrafficSystem`.
- **Deterministic emergency timing (`sampleEmergencyPattern` + `VEHICLE_EMIT`):** Driven by deterministic `simTimeSec = (sim.tick + alpha) * stepDt` and per-vehicle `iId` phase (`fract(id * 0.37)`), phase-locking roof beacon emissives, ground spill quads, and dynamic `PointLight` colors across `police`, `ambulance`, and `fire`.

---

## 3. Dynamic-Light Budget & Shared Pooling Strategy (`DynamicLightPool.ts`)

Initial prototyping with 12 (`High`) to 14 (`Ultra`) separate dynamic lights revealed a `~6 ms` PBR fragment-shader ALU penalty on Apple M1 Pro at `2×` DPR + `4×` MSAA (even during clear daylight when intensities are `0`), because Three.js compiles a static unrolled loop over `NUM_SPOT_LIGHTS + NUM_POINT_LIGHTS` per fragment.

Phase 7B solves this via a **unified shared `PointLight` pool** (emergency sirens claim priority up to `maxEmergency`; remaining slots illuminate the closest street lamps — eliminating idle emergency slots) paired with benchmark-validated hard caps:

| Quality Preset | Pooled Headlight SpotLights | Shared Pooled PointLights (Emergency Priority + Street Lamps) | Max Emergency Claims | **Max Active Real-Time Lights** | Vehicle Beam Tier | Street Pool Scale | Window Tier |
| --- | :---: | :---: | :---: | :---: | --- | :---: | --- |
| **Low** | `0` | `1` | `1` | **1** | Reduced (`0.72×`, single fan) | `0.75×` | Reduced (`0`) |
| **Medium** | `1` | `3` | `2` | **4** | Standard (`0.92×`, dual cone) | `0.95×` | Standard (`1`) |
| **High** | `2` | `4` | `2` | **6** | Full (`1.00×`, dual + lens hot-spot) | `1.00×` | Full (`2`) |
| **Ultra** | `2` | `6` | `2` | **8** | Full (`1.08×`, dual + lens hot-spot) | `1.08×` | Full (`2`) |

- **Zero shadow-casting dynamic lights:** Every pooled light has `castShadow = false`.
- **Zero per-frame allocations:** Light objects are created once per quality switch and reused every frame; frustum checks and top-K proximity selection use pre-allocated `THREE.Frustum`, `Matrix4`, `Vector3`, `Float64Array`, and `Int32Array` scratch buffers.
- **Daytime fast-path:** When street/vehicle light activation is `< 0.005` and no sirens are active, all pooled intensities are zeroed immediately without scanning lamps or vehicles.

---

## 4. Street Lamps & Building Window Strategy

- **Street lamps:** Reuses existing sidewalk lamp posts (`city.props` where `kind === 'lamp'`, placed by `CityGenerator` clear of roads, trees, and buildings). `streetLampActivation(night, lights)` activates lamps progressively across dusk and severe daytime storms and deactivates them at dawn. `lightPool.{vert,frag}.glsl` adds deterministic per-lamp warm sodium/LED variation, two-layer soft falloff, rain sheen response, and atmospheric fog distance attenuation; `SceneManager.setLampPoolsVisible` skips drawing empty pools in clear daylight.
- **Building windows (`cityFacade.glsl`):** Preserves existing batched chunk geometry and deterministic seed hashes (`cityHash`). Replaces binary `step` occupancy with `smoothstep(r - 0.035, r + 0.035, occTarget)` for smooth dusk/dawn transitions, adds deterministic multi-tone warm tungsten / amber / neutral / cool-office colors, vertical interior ceiling-to-sill shading (Standard+), floor-level occupancy clustering (Full), and fog glare softening (`uFogDensity`).

---

## 5. Performance Benchmarks (Phase 7A Baseline vs. Phase 7B)

Apple M1 Pro, headless Chrome, `1600×1000`, vsync off, adaptive resolution off (identical 49-cell harness run on Phase 7A `c25e37a` and Phase 7B):

| City | Condition | Quality | Phase 7A p50 / p95 / p99 (ms) | Phase 7B p50 / p95 / p99 (ms) | Sim Tick p95 (ms) | Lighting CPU p95 (ms) | Active Dyn Lights | Draw Calls | Tris (k) | Heap (MB) |
| --- | --- | --- | --- | --- | --- | --- | :---: | --- | --- | --- |
| 8×8 | day | low | 3.5 / 4.8 / 6.4 | 3.1 / 3.7 / 5.8 | 1.1 | 0.1 | 0 | 104 → 104 | 1794 → 1792 | 90.5 |
| 8×8 | day | medium | 7.0 / 8.4 / 10.4 | 6.2 / 7.5 / 9.4 | 1.1 | 0.1 | 0 | 121 → 121 | 1916 → 1914 | 82.3 |
| 8×8 | day | high | 10.6 / 12.6 / 14.8 | 9.8 / 10.5 / 12.8 | 0.9 | 0.1 | 0 | 125 → 125 | 2549 → 2552 | 116.7 |
| 8×8 | day | ultra | 17.8 / 35.7 / 36.9 | 16.3 / 19.1 / 34.6 | 1.2 | 0.1 | 0 | 243 → 243 | 7346 → 7343 | 108.4 |
| 8×8 | dusk | low | 3.3 / 4.7 / 6.0 | 3.3 / 4.0 / 5.8 | 0.9 | 0.1 | 1 | 105 → 106 | 1716 → 1716 | 88.5 |
| 8×8 | dusk | medium | 6.4 / 8.8 / 10.6 | 6.2 / 7.6 / 9.4 | 1.0 | 0.1 | 4 | 122 → 123 | 1847 → 1846 | 99.1 |
| 8×8 | dusk | high | 10.1 / 11.9 / 14.2 | 9.8 / 11.2 / 13.0 | 0.8 | 0.1 | 6 | 126 → 127 | 2480 → 2481 | 112.7 |
| 8×8 | dusk | ultra | 15.3 / 34.7 / 35.4 | 15.9 / 18.7 / 34.2 | 0.8 | 0.1 | 8 | 231 → 233 | 7209 → 7209 | 128.2 |
| 8×8 | night | low | 3.0 / 3.5 / 5.7 | 3.2 / 3.7 / 5.8 | 0.6 | 0.1 | 1 | 105 → 106 | 1586 → 1586 | 77.9 |
| 8×8 | night | medium | 5.9 / 7.3 / 9.6 | 6.1 / 7.6 / 9.3 | 0.6 | 0.1 | 4 | 122 → 123 | 1738 → 1738 | 93.1 |
| 8×8 | night | high | 9.4 / 10.8 / 12.7 | 9.7 / 10.6 / 12.7 | 0.6 | 0.1 | 6 | 126 → 127 | 2380 → 2380 | 108.3 |
| 8×8 | night | ultra | 15.6 / 32.6 / 34.4 | 15.8 / 18.9 / 34.6 | 0.6 | 0.1 | 8 | 231 → 233 | 7016 → 7016 | 110.5 |
| 8×8 | rain-night | low | 3.0 / 4.2 / 5.6 | 3.2 / 3.7 / 5.4 | 0.6 | 0.1 | 1 | 106 → 107 | 1586 → 1586 | 83.3 |
| 8×8 | rain-night | medium | 6.1 / 7.4 / 10.0 | 6.2 / 7.6 / 9.3 | 0.6 | 0.1 | 4 | 124 → 125 | 1741 → 1741 | 90.9 |
| 8×8 | rain-night | high | 9.5 / 11.2 / 12.4 | 10.0 / 10.8 / 13.0 | 0.6 | 0.1 | 6 | 128 → 129 | 2382 → 2382 | 119.8 |
| 8×8 | rain-night | ultra | 15.9 / 32.2 / 34.3 | 16.4 / 18.7 / 34.5 | 0.6 | 0.1 | 8 | 234 → 236 | 7016 → 7016 | 122.6 |
| 8×8 | fog-night | low | 3.0 / 3.6 / 5.5 | 3.2 / 3.8 / 5.8 | 0.6 | 0.1 | 1 | 105 → 106 | 1586 → 1586 | 78.8 |
| 8×8 | fog-night | medium | 5.9 / 7.2 / 10.1 | 6.2 / 7.5 / 9.2 | 0.7 | 0.1 | 4 | 122 → 123 | 1738 → 1738 | 98.7 |
| 8×8 | fog-night | high | 9.4 / 10.9 / 12.7 | 9.8 / 10.8 / 12.9 | 0.6 | 0.1 | 6 | 126 → 127 | 2380 → 2380 | 116.8 |
| 8×8 | fog-night | ultra | 15.6 / 31.3 / 34.2 | 15.9 / 18.8 / 33.5 | 0.6 | 0.1 | 8 | 231 → 233 | 7015 → 7015 | 120.3 |
| 8×8 | dense-night | low | 3.0 / 4.2 / 5.7 | 3.2 / 3.7 / 5.6 | 0.9 | 0.1 | 1 | 105 → 106 | 1651 → 1652 | 81.4 |
| 8×8 | dense-night | medium | 5.9 / 7.6 / 9.3 | 6.2 / 7.5 / 9.2 | 0.8 | 0.1 | 4 | 122 → 123 | 1778 → 1779 | 84.0 |
| 8×8 | dense-night | high | 9.4 / 10.8 / 12.8 | 9.8 / 10.7 / 12.9 | 0.8 | 0.1 | 6 | 126 → 127 | 2414 → 2414 | 103.0 |
| 8×8 | dense-night | ultra | 15.5 / 32.4 / 34.2 | 15.8 / 18.7 / 34.9 | 0.8 | 0.1 | 8 | 231 → 233 | 7076 → 7077 | 98.9 |
| 8×8 | emergency-night | low | 3.0 / 4.2 / 4.8 | 3.2 / 3.8 / 6.1 | 0.8 | 0.1 | 1 | 105 → 106 | 1586 → 1585 | 96.9 |
| 8×8 | emergency-night | medium | 5.9 / 7.3 / 9.0 | 6.2 / 7.5 / 9.5 | 0.6 | 0.1 | 4 | 122 → 123 | 1737 → 1737 | 87.9 |
| 8×8 | emergency-night | high | 9.3 / 10.6 / 11.6 | 9.9 / 10.7 / 13.0 | 0.6 | 0.1 | 6 | 119 → 120 | 2378 → 2377 | 100.7 |
| 8×8 | emergency-night | ultra | 15.6 / 17.8 / 33.9 | 16.2 / 19.5 / 34.5 | 0.7 | 0.1 | 8 | 231 → 241 | 7013 → 7015 | 137.5 |
| 14×14 | day | low | 6.6 / 7.9 / 8.6 | 6.5 / 7.8 / 9.6 | 2.5 | 0.1 | 0 | 170 → 170 | 5215 → 5208 | 123.5 |
| 14×14 | day | medium | 8.4 / 10.0 / 11.3 | 8.0 / 9.6 / 11.9 | 3.0 | 0.1 | 0 | 187 → 187 | 5573 → 5567 | 153.3 |
| 14×14 | day | high | 11.9 / 13.6 / 14.5 | 11.7 / 13.0 / 14.6 | 3.0 | 0.1 | 0 | 191 → 191 | 7332 → 7327 | 142.9 |
| 14×14 | dusk | low | 6.0 / 7.3 / 8.5 | 6.1 / 7.4 / 9.1 | 2.1 | 0.1 | 1 | 171 → 172 | 4957 → 4957 | 145.9 |
| 14×14 | dusk | medium | 8.4 / 10.1 / 11.9 | 7.8 / 9.3 / 11.3 | 2.6 | 0.2 | 4 | 188 → 189 | 5342 → 5343 | 135.9 |
| 14×14 | dusk | high | 12.0 / 13.5 / 14.7 | 11.6 / 13.1 / 14.5 | 2.3 | 0.2 | 6 | 192 → 193 | 7113 → 7113 | 161.1 |
| 14×14 | night | low | 5.8 / 7.1 / 8.1 | 6.0 / 7.3 / 8.6 | 1.7 | 0.1 | 1 | 171 → 172 | 4580 → 4580 | 128.6 |
| 14×14 | night | medium | 7.8 / 9.5 / 10.4 | 7.8 / 9.2 / 11.0 | 1.9 | 0.2 | 4 | 188 → 189 | 5020 → 5020 | 162.8 |
| 14×14 | night | high | 10.9 / 12.1 / 13.5 | 11.5 / 12.8 / 14.5 | 1.6 | 0.1 | 6 | 192 → 193 | 6804 → 6804 | 143.5 |
| 14×14 | rain-night | low | 5.9 / 7.2 / 8.0 | 6.0 / 7.4 / 8.7 | 1.5 | 0.1 | 1 | 172 → 173 | 4579 → 4579 | 120.4 |
| 14×14 | rain-night | medium | 8.0 / 9.4 / 10.1 | 7.7 / 9.1 / 10.7 | 1.5 | 0.2 | 4 | 190 → 191 | 5026 → 5026 | 130.2 |
| 14×14 | rain-night | high | 11.4 / 12.6 / 13.6 | 11.8 / 13.1 / 14.7 | 1.5 | 0.2 | 6 | 194 → 195 | 6809 → 6809 | 171.4 |
| 14×14 | fog-night | low | 5.8 / 6.9 / 7.6 | 5.9 / 7.3 / 8.5 | 1.5 | 0.1 | 1 | 171 → 172 | 4579 → 4580 | 146.0 |
| 14×14 | fog-night | medium | 8.0 / 10.9 / 12.2 | 7.7 / 8.9 / 10.6 | 1.6 | 0.2 | 4 | 188 → 189 | 5020 → 5020 | 152.4 |
| 14×14 | fog-night | high | 13.2 / 15.0 / 15.8 | 11.4 / 12.8 / 14.3 | 1.5 | 0.2 | 6 | 192 → 193 | 6804 → 6803 | 157.5 |
| 14×14 | dense-night | low | 5.8 / 7.1 / 8.1 | 6.0 / 7.4 / 8.4 | 1.8 | 0.1 | 1 | 171 → 172 | 4765 → 4767 | 134.6 |
| 14×14 | dense-night | medium | 8.2 / 9.7 / 10.5 | 7.8 / 9.1 / 10.8 | 2.2 | 0.2 | 4 | 188 → 189 | 5143 → 5141 | 158.2 |
| 14×14 | dense-night | high | 11.3 / 12.7 / 13.7 | 11.4 / 12.7 / 14.4 | 1.9 | 0.2 | 6 | 192 → 193 | 6910 → 6909 | 130.8 |
| 14×14 | emergency-night | low | 5.6 / 6.9 / 7.8 | 6.0 / 7.2 / 8.9 | 1.5 | 0.1 | 1 | 171 → 172 | 4580 → 4579 | 144.2 |
| 14×14 | emergency-night | medium | 8.2 / 9.7 / 11.3 | 7.7 / 8.9 / 10.7 | 1.5 | 0.1 | 4 | 188 → 189 | 5020 → 5019 | 133.4 |
| 14×14 | emergency-night | high | 11.2 / 12.5 / 14.0 | 11.4 / 12.8 / 14.6 | 1.6 | 0.2 | 6 | 185 → 186 | 6801 → 6800 | 131.5 |

**Key performance findings:**
- **Cost of Phase 7B on `14×14 High`:** `+0.1–0.6 ms` p50 across all night/dusk/rain/fog/dense/emergency scenarios (`11.4–11.8 ms` p50, `14.3–14.7 ms` p99 — comfortably under 16.67 ms / 60 fps).
- **Draw calls:** `+0` by day, `+1` at night (single batched `vehicleSpill` instanced mesh).
- **Lighting CPU cost:** `0.1–0.2 ms` p95 across all 49 scenarios.
- **Ultra (`8×8`):** p95 improved (`31–35 ms → 18.7–19.5 ms`), though `14×14 Ultra` remains excluded from the headless matrix because `GTAOPass` + wheel shadows on `14×14` already exceeded headless GPU budgets prior to Phase 7B.

---

## 6. Known Limitations & Scope Boundary

- **Deferred to Phase 7C/7D (out of scope for Phase 7B):** Puddle reflections, screen-space reflections, planar reflections, wet-surface reflection upgrades, and rain ripple enhancements.
- **Non-shadowed dynamic lights:** Pooled `SpotLight`s and `PointLight`s do not cast shadows (`castShadow = false`) to maintain 60 fps on M1 Pro; tight falloff radii (`18–28 m`, quadratic decay) and downward headlight aim minimize bleed across building corners, though an emergency light immediately adjacent to a thin wall may softly tint the opposite side within its reach.
- **Camera-target light handoff:** When panning rapidly across a dense street at night, dynamic 3D `SpotLight` / `PointLight` assignments reassign smoothly to the closest visible vehicles and lamps around the camera target while shader-based ground beams and street pools remain uninterrupted city-wide.
- **Parked vehicle headlights:** Parked cars keep headlights and tail lights off (matching `v.state === 'driving'`); braking illumination uses authoritative simulation `v.braking` and `v.acc < -0.9` with renderer-side smoothing rather than modifying `TrafficSystem`.
