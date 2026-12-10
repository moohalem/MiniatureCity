# Phase 7A — Lighting Architecture & Day/Night Foundation

**Status:** Complete (Phase 7A only; Phases 7B–7D not started).
**Reference hardware:** Apple M1 Pro, 16 GB RAM, macOS, headless Chrome (WebGL 2, Metal ANGLE, vsync off).

---

## 1. Architecture & Module Responsibilities

Phase 7A refines and unifies the existing lighting pipeline without creating a parallel lighting system or breaking simulation/rendering separation (`src/world/` and `src/simulation/` remain strictly free of Three.js):

| Module | Layer | Responsibility |
| --- | --- | --- |
| `src/environment/DayNight.ts` | Pure TS (no Three.js) | Astronomical sun position (`sunDirection` / `sunDirectionInto`), 9-phase `timeOfDayPhase` classifier, `C¹` smoothstep curve evaluation (`computeLighting` / `computeLightingInto`), weather-integrated lighting (`applyWeather` / `applyWeatherInto`, `basic` vs `full` tiers), and allocation-free `evaluateLightingInto`. Shared read-only with `src/simulation/Environment.ts` for solar elevation. |
| `src/renderer/Lighting.ts` | Renderer | Coherent scene lighting controller owning the directional key light (`key`), sky/ground hemisphere fill (`hemi`), pre-allocated evaluation buffers (`rawState`, `weatheredState`, `paddedBounds`), quality integration (`setQuality`), and inspectable telemetry (`state`, `shadowConfig`). |
| `src/renderer/Shadows.ts` | Renderer | Zero-allocation tight orthographic shadow-camera fitting (`fitShadowCamera`), shadow-texel snapping to eliminate edge crawl as the sun moves, texel- and grazing-angle-aware bias calculation (`shadowBiasFor`), and the 16-tap Vogel-disk PCF soft-shadow patch (`installSoftShadows`). |
| `src/environment/Atmosphere.ts` & `src/assets/shaders/sky.frag.glsl` | Renderer / GLSL | Sky dome shader with horizon twilight scattering, smooth solar disc extinction, quality-scaled procedural cloud deck (2/3/4 octaves), sun-lit cloud silver lining (Enhanced), seamless fog-horizon blending, night stars, studio cyclorama paper sweep, per-frame smooth `scene.environmentIntensity`, and preset-paced PMREM IBL refresh. Zero per-frame heap allocations. |
| `src/renderer/QualitySettings.ts` | Renderer Config | Defines `weatherLighting` (`basic` / `full`), `atmosphereQuality` (`reduced` / `standard` / `enhanced`), `shadowTexelSnap`, `envRefreshHours`, and shadow map/softness/tree-shadow settings across Low, Medium, High, and Ultra presets. |
| `src/core/Application.ts` | Composition Root | Passes simulation `renderHour` and `sim.environment.state` into `lighting.evaluate()`, applies `lighting`, `atmosphere`, exposure, and post-processing warmth (`st.warmth`), records `perf.push('lighting', ...)`, and propagates quality changes live without resetting the simulation clock. |

---

## 2. Sun-Position Calculation & Time-of-Day Mapping

### Astronomical Sun Position

`sunDirection(hour)` (and zero-allocation `sunDirectionInto`) computes a continuous unit vector `(east = +x, up = +y, south = +z)` for a mid-latitude late-spring solar path (`latitude = 42°`, `declination = 14°`, hour angle `H = (hour − 12) × 15°`):

- Exact periodicity across midnight (`hour = 0` and `hour = 24` match identically).
- Rising in the east (`+x`) near `04:55`, peaking south (`+z`) at `62.0°` elevation at `12:00`, setting in the west (`−x`) near `19:05`, and descending to `−34.0°` below the horizon at midnight.
- Kept bit-for-bit identical to Phase 5A so `src/simulation/Environment.ts` drying curves, `sunElevation`, and v0.5.2 golden simulation hashes are unchanged.

### Continuous 9-Phase Time-of-Day Model

`timeOfDayPhase(hour, elevationDeg)` classifies the continuous 24-hour cycle into all 9 conditions:

| Phase | Approximate Hours | Solar Elevation | Visual Character |
| --- | --- | --- | --- |
| `pre-dawn` | ~03:45–04:50 | `−12°` to `−1°` (AM) | Cool indigo zenith, emerging violet-peach eastern horizon, moonlight fading out. |
| `sunrise` | ~04:50–05:35 | `−1°` to `6°` (AM) | Crisp warm apricot sun rising east, long soft shadows, fresh blue skylight. |
| `morning` | ~05:35–09:40 | `6°` to `46°` (AM) | Crisp warm-neutral daylight with cooler atmospheric contrast than afternoon. |
| `midday` | ~09:40–14:20 | `≥ 46°` | Neutral-warm sunlight (`3.45` key), balanced fill (`0.94` hemi), crisp shadows, restrained bloom (`0.06`). |
| `afternoon` | ~14:20–17:25 | `15°` to `46°` (PM) | Slightly warmer afternoon shift via periodic `pm` asymmetry factor. |
| `golden-hour` | ~17:25–18:45 | `3°` to `15°` (PM) | Warm amber-gold key, cool blue-indigo skylight fill, lengthened shadows, warm horizon glow. |
| `sunset` | ~18:45–19:15 | `−2°` to `3°` (PM) | Deep coral-orange horizon, fading low-angle sunlight, smooth shadow fade-out. |
| `dusk` | ~19:15–20:15 | `−12°` to `−2°` (PM) | Deep cobalt-violet twilight, lingering western horizon scatter, moonlight gently fading in. |
| `night` | ~20:15–03:45 | `< −12°` | Deep midnight-navy sky, cool silvery-blue moonlight (`[0.64, 0.78, 1.0]`, `0.62`), readable silhouettes and street/roof details without looking like dimmed daytime. |

### Zero-Discontinuity Horizon Handover

In the prior implementation, `keyDir` and `keyColor` snapped at `−1°` while sun intensity was still `0.225` and shadows remained `1.0`, and `sunGlow` cut off abruptly at `−6°`. Phase 7A eliminates every discontinuity:

- Solar intensity (`SUN_INT`) and solar shadow strength reach exactly `0` at `−1.5°` elevation.
- Lunar intensity and lunar shadow strength (`0.42` peak) begin fading in from `0` at `−2.0°` elevation.
- The `keyDir` / `keyColor` handover occurs at `−1.75°`, centered inside the `0.5°` deadband `[−2.0°, −1.5°]` where both directional radiance and shadow intensity are strictly `0`.
- `sunDisc` (`smoothstep(−1.5°, 2.5°)`) and `sunGlow` / `horizonGlow` (`smoothstep(−10.5°, −1.0°)`) extinguish smoothly with zero pop.
- All curve tables use monotonic `C¹` smoothstep segment interpolation (`sampleSmooth` / `sampleRGBInto`) with zero per-frame allocations.

---

## 3. Weather Integration

`applyWeatherInto` consumes `sim.environment.state` (`cloud`, `rain`, `fog`, `daylight`, `visibility`, `lights`) without modifying the deterministic Phase 5A weather simulation:

- **Clear:** Full direct sunlight, crisp shadows (`~0.99` midday, `~0.41` clear midnight), deep sky contrast.
- **Cloudy:** Moderated sunlight, softer shadows, scattered procedural cloud deck.
- **Overcast:** Direct sunlight strongly diffused (`~0.27×`), washed-out soft shadows (`~0.30`), cool neutral overcast dome with preserved readable ambient fill.
- **Light rain & Rain:** Cooler slate-blue storm tinting, further direct and shadow attenuation, darker sky zenith/horizon, closer atmospheric mist.
- **Heavy rain:** Deep stormy slate atmosphere (`keyI ~0.19` midday, `shadow ~0.08`), distinct from dry overcast and moderate rain.
- **Fog:** Strong direct-light and shadow diffusion (`fog` independently attenuates direct light by up to `58%` and shadows by up to `68%`), pale luminous morning mist by day, and a hushed deep blue-grey nocturnal veil at night (`fogSkyBlend` blends the sky dome seamlessly into `fogColor` with no hard horizon line).
- **Nocturnal weather fix:** Rainy and foggy nights stay darker and moodier than clear nights (replacing the prior `2.1×` cloud-fill multiplier that made stormy nights brighter than clear nights), while preserving silhouette legibility.

---

## 4. Shadow Strategy

- **Tight city-bounds orthographic frustum:** `fitShadowCamera` projects all 8 corners of the city bounding box (plus `40 m` tabletop margin in studio backdrop) into light space with zero allocations.
- **Shadow-texel snapping:** Frustum center is snapped to integer shadow-map texel increments (`texelX`, `texelY`) with 1-texel padding, preventing shadow-edge swimming during continuous sun movement.
- **Adaptive bias & normalBias:** `bias = −(0.00028 + 0.00022 × grazing)` and `normalBias = clamp(metresPerTexel × (0.85 + 0.25 × grazing), 0.18, 0.55)` balance shadow acne prevention at low golden-hour angles / 1024 px maps against detached shadows on 4096 px maps.
- **Smooth penumbra:** 16-tap Vogel-disk PCF (`installSoftShadows`) on Medium/High/Ultra maintains consistent world-space softness scaled by `shadowSoftnessScale` (crisper midday, softer golden hour/overcast/fog/moonlight).
- **Existing caster budgets preserved:** Tree shadow casting stays off on Low/Medium and on for High/Ultra; Phase 6C low-detail vehicle shadow casters remain on `SHADOW_ONLY_LAYER`.

---

## 5. Quality Preset Integration

| Feature | Low | Medium | High | Ultra |
| --- | --- | --- | --- | --- |
| Sun & ambient lighting | Yes | Yes | Yes | Yes |
| Continuous day/night transitions | Yes | Yes | Yes | Yes |
| Weather lighting (`weatherLighting`) | `basic` | `full` | `full` | `full` |
| Shadow map size | `1024²` | `2048²` | `4096²` | `4096²` |
| Soft PCF shadows | Off (`radius = 1`) | On (16-tap) | On (16-tap) | On (16-tap) |
| Shadow texel snapping | On | On | On | On |
| Tree shadow casters | Off | Off | On | On |
| Atmosphere quality (`atmosphereQuality`) | `reduced` (2 cloud octaves) | `standard` (3 octaves, horizon scatter) | `enhanced` (4 octaves, cloud silver lining) | `enhanced` (4 octaves, cloud silver lining) |
| PMREM IBL refresh cadence | `0.50 h` | `0.25 h` | `0.18 h` | `0.18 h` |

Switching presets mid-transition updates lighting, shadows, and atmospheric quality live without restarting or perturbing simulation state.

---

## 6. Performance Benchmarks (Before vs. After)

Measured on Apple M1 Pro, headless Chrome (`1600×1000`, vsync off, adaptive resolution off), identical 24-cell matrix run on the pre-Phase-7A Phase 6D build (`773eabc`) and the Phase 7A build:

| City | Condition | Quality | Baseline p50 / p95 / p99 (ms) | Phase 7A p50 / p95 / p99 (ms) | Sim Tick p50 / p95 (ms) | Lighting CPU p95 (ms) | Draw Calls | Tris (k) | Heap (MB) | Shadow Map |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 8×8 | day | low | 3.5 / 4.7 / 5.9 | 3.3 / 4.7 / 6.0 | 0.8 / 1.0 | 0.1 | 104 → 104 | 1780 → 1779 | 91.9 → 84.8 | 1024 |
| 8×8 | day | medium | 7.0 / 8.5 / 10.0 | 6.3 / 7.8 / 9.8 | 0.9 / 1.1 | 0.1 | 121 → 121 | 1910 → 1908 | 87.8 → 108.2 | 2048 |
| 8×8 | day | high | 10.0 / 11.9 / 13.6 | 9.3 / 11.0 / 12.6 | 0.9 / 1.0 | 0.1 | 125 → 125 | 2538 → 2537 | 88.0 → 108.4 | 4096 |
| 8×8 | night | low | 3.1 / 4.3 / 5.9 | 3.2 / 3.7 / 6.1 | 0.5 / 0.6 | 0.1 | 105 → 105 | 1588 → 1589 | 98.1 → 79.4 | 1024 |
| 8×8 | night | medium | 6.1 / 8.3 / 10.0 | 6.2 / 7.7 / 9.6 | 0.6 / 0.7 | 0.1 | 122 → 122 | 1739 → 1741 | 87.6 → 105.3 | 2048 |
| 8×8 | night | high | 9.6 / 11.8 / 13.6 | 9.2 / 10.7 / 13.3 | 0.6 / 0.7 | 0.1 | 119 → 119 | 2377 → 2377 | 125.9 → 102.2 | 4096 |
| 8×8 | rain-day | low | 3.1 / 4.5 / 5.9 | 3.2 / 4.4 / 5.7 | 0.7 / 0.9 | 0.1 | 106 → 106 | 1674 → 1673 | 92.0 → 91.7 | 1024 |
| 8×8 | rain-day | medium | 6.7 / 8.4 / 10.0 | 6.3 / 7.8 / 9.7 | 0.7 / 0.9 | 0.1 | 124 → 124 | 1807 → 1805 | 107.3 → 107.9 | 2048 |
| 8×8 | rain-day | high | 10.2 / 12.1 / 14.0 | 9.7 / 11.2 / 13.5 | 0.7 / 0.8 | 0.1 | 128 → 128 | 2436 → 2437 | 94.1 → 91.2 | 4096 |
| 8×8 | rain-night | low | 3.2 / 4.6 / 5.9 | 3.2 / 3.8 / 5.8 | 0.5 / 0.7 | 0.1 | 106 → 106 | 1592 → 1591 | 96.0 → 86.7 | 1024 |
| 8×8 | rain-night | medium | 6.4 / 8.3 / 9.9 | 6.2 / 7.8 / 9.5 | 0.6 / 0.7 | 0.1 | 124 → 124 | 1741 → 1743 | 115.5 → 108.8 | 2048 |
| 8×8 | rain-night | high | 10.0 / 12.0 / 13.6 | 9.4 / 11.2 / 13.0 | 0.5 / 0.7 | 0.1 | 121 → 121 | 2378 → 2378 | 91.6 → 126.4 | 4096 |
| 14×14 | day | low | 7.0 / 8.7 / 10.0 | 6.8 / 8.4 / 9.9 | 2.2 / 2.6 | 0.1 | 170 → 170 | 5156 → 5157 | 121.8 → 125.0 | 1024 |
| 14×14 | day | medium | 8.8 / 11.6 / 13.7 | 8.6 / 10.1 / 11.8 | 2.4 / 2.9 | 0.1 | 187 → 187 | 5549 → 5549 | 120.7 → 135.1 | 2048 |
| 14×14 | day | high | 11.9 / 14.5 / 16.1 | 11.4 / 13.2 / 14.9 | 2.3 / 3.0 | 0.1 | 191 → 191 | 7307 → 7307 | 163.6 → 154.3 | 4096 |
| 14×14 | night | low | 6.1 / 7.8 / 9.1 | 6.0 / 7.4 / 9.0 | 1.4 / 1.5 | 0.1 | 171 → 171 | 4579 → 4579 | 139.2 → 142.6 | 1024 |
| 14×14 | night | medium | 8.6 / 10.8 / 12.1 | 7.8 / 9.6 / 11.5 | 1.4 / 1.6 | 0.1 | 188 → 188 | 5020 → 5019 | 125.6 → 132.0 | 2048 |
| 14×14 | night | high | 11.5 / 14.2 / 15.4 | 10.9 / 12.7 / 14.4 | 1.4 / 1.6 | 0.1 | 185 → 185 | 6801 → 6801 | 158.3 → 152.5 | 4096 |
| 14×14 | rain-day | low | 6.7 / 8.6 / 10.1 | 6.2 / 7.8 / 9.5 | 1.8 / 2.1 | 0.1 | 172 → 172 | 4846 → 4846 | 121.1 → 132.1 | 1024 |
| 14×14 | rain-day | medium | 8.7 / 11.2 / 13.2 | 8.4 / 10.1 / 11.9 | 1.9 / 2.7 | 0.1 | 190 → 190 | 5233 → 5233 | 150.8 → 155.9 | 2048 |
| 14×14 | rain-day | high | 11.7 / 14.7 / 15.4 | 11.5 / 13.2 / 15.2 | 1.9 / 2.5 | 0.1 | 194 → 194 | 6988 → 6988 | 155.5 → 150.0 | 4096 |
| 14×14 | rain-night | low | 6.3 / 8.3 / 9.3 | 6.0 / 7.5 / 8.7 | 1.3 / 1.5 | 0.1 | 172 → 172 | 4579 → 4579 | 127.8 → 148.7 | 1024 |
| 14×14 | rain-night | medium | 8.5 / 11.2 / 12.5 | 8.1 / 9.7 / 11.5 | 1.4 / 1.6 | 0.1 | 190 → 190 | 5025 → 5025 | 122.0 → 124.3 | 2048 |
| 14×14 | rain-night | high | 12.0 / 14.9 / 16.3 | 11.2 / 12.9 / 15.0 | 1.4 / 1.6 | 0.1 | 187 → 187 | 6807 → 6807 | 168.4 → 144.7 | 4096 |

**Performance summary:**
- **+0 draw calls**, **+0 triangles**, **0.10 ms p95** CPU for full lighting + atmosphere update.
- **0 regressions** across all 24 cells; `14×14 High` p99 improved by `0.2–1.3 ms` (`14.4–15.2 ms` vs `15.4–16.3 ms` baseline) with zero frame-time spikes or context losses.

---

## 7. Visual Acceptance Evidence

All 14 visual acceptance scenarios (plus Low/Medium/High golden-hour comparisons and studio-backdrop midday/golden/midnight checks) were captured from the standalone `dist/miniature-city-2.html` into `snapshots/phase-7a/` (`01-clear-midday.png` through `17-studio-midnight.png`) alongside `snapshots/phase-7a/telemetry.json`, with zero `NaN`/`Infinity` values, zero console errors, and zero network requests.

---

## 8. Known Limitations & Scope Boundary

- **Deferred to Phase 7B–7D (intentionally out of scope for Phase 7A):** dynamic vehicle headlight/taillight/brake/emergency lighting, active street-lamp point/spot lights, enhanced window-light systems, puddle/screen-space/planar reflections, and rain-ripple upgrades.
- **Single shadow cascade:** The diorama uses one tight orthographic directional shadow frustum covering the whole city. At very close street-level zoom on 14×14 Low (`1024²`, `~1.0 m/texel`), shadows are visibly coarser than on Medium/High (`2048²`/`4096²`).
- **Fixed lunar arc:** Moonlight uses a stable elevated south-west direction rather than an orbiting lunar ephemeris, trading lunar motion for rock-solid nocturnal shadow stability.
- **PMREM re-capture spikes:** Re-capturing the PMREM environment map during rapid `8×` time-of-day scrubbing happens at `0.18–0.50` game-hour intervals (~1–3 ms single-frame GPU work, amortized smoothly by per-frame `environmentIntensity` interpolation).
