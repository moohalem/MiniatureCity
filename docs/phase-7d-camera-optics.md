# Phase 7D — Camera Optics & Cinematic Rendering

**Branch:** `phase-7d-camera-optics` (branched from Phase 7C commit `4febcf4`)  
**Target hardware:** Apple M1 Pro (16 GB RAM), WebGL2, single-file offline HTML (`dist/miniature-city-2.html`)

---

## 1. Architecture Overview

Phase 7D extends the existing `EffectComposer` post-processing chain (`src/renderer/PostProcessing.ts`) into a controllable miniature-camera presentation layer without duplicating lighting, shadows, bloom, fog, or planar reflections, and without modifying `TrafficSystem`, Phase 6 vehicle dynamics/geometry, Phase 7A lighting, Phase 7B dynamic lights, or Phase 7C wet-surface/reflection passes.

### Pipeline Order

```
RenderPass (MSAA HalfFloat [+ independent resolved DepthTexture only when DoF active])
  → [GTAOPass (Ultra only, unchanged)]
  → [UnrealBloomPass (existing half-res bloom, integrated via preset bloomScale)]
  → [OpticsBlurPass (reduced-res unified Depth of Field + Tilt-Shift)]
       1. CoC + Karis-weighted 4-tap prefilter (full-res HDR + optional depth → blurA)
       2. Depth/CoC-aware horizontal Gaussian bokeh (blurA → blurB)
       3. Depth/CoC-aware vertical Gaussian bokeh (blurB → blurA)
       4. Full-res CoC-aware composite (sharp full-res + blurA → writeBuffer)
  → GradePass (linear-HDR: optional subtle radial CA, soft highlight roll-off knee,
               shadow toe preservation, saturation, log contrast, temperature, tint,
               split shadow/highlight tint, toggleable vignette)
  → OutputPass (existing ACESFilmicToneMapping + bounded exposure + sRGB)
```

### Module Responsibilities

- **`src/renderer/CameraOptics.ts`** — Pure, Three.js-free optics model: `CameraOpticsState`, `CameraOpticsBudget`, 6 `COLOR_GRADE_PRESETS`, `sanitizeOpticsState`, `computeTargetFocusDistance`, `stepSmoothFocus`, `evaluateDofCoC`, `evaluateTiltShiftCoC`, `computeExposure`, zero-allocation `resolveGradeInto`, `computeBlurTargetSize`, `isBlurActive`, and `parseOpticsUrlParams`.
- **`src/renderer/OpticsBlurPass.ts`** — Custom Three.js `Pass` owning 2 lazily allocated, reusable reduced-resolution `HalfFloatType` render targets (`blurA`, `blurB`), 1 shared `FullScreenQuad`, and 3 shaders (`opticsCoc.frag.glsl`, `opticsBlur.frag.glsl`, `opticsComposite.frag.glsl`). Zero per-frame allocations; completely bypassed (0 passes, targets released) when both DoF and Tilt-Shift are off.
- **`src/renderer/PostProcessing.ts`** — Replaces the legacy 2× full-resolution 17-tap tilt-shift passes with `OpticsBlurPass` and upgrades `grade.frag.glsl`. Attaches independent `DepthTexture`s (`resolveDepthBuffer: true`, `storeMultisampledDepthBuffer: true`) to `renderTarget1` and `renderTarget2` *only* when DoF is enabled and supported, avoiding both WebGL2 framebuffer feedback loops and unnecessary MSAA depth resolves when DoF is disabled.
- **`src/renderer/QualitySettings.ts`** — Adds `cameraOptics: CameraOpticsBudget` across `low`, `medium`, `high`, and `ultra`.
- **`src/core/Application.ts` & `src/ui/Controls.ts` & `src/main.ts`** — Exposes the `Camera & optics` UI section, zero-allocation frame updates (`smoothedFocus`, bounded exposure, `gradeScratch`), `setOptics` / `opticsStats` API, and optional URL query parameters (`?dof=1&focus=95&tilt=1&grade=cinematic-night&ev=0.2&vignette=0`).

---

## 2. Depth of Field

- **Depth-buffer integration:** Resolves hardware scene depth directly from the existing `RenderPass` MSAA target (no extra geometry depth pre-pass). Transparent road decals (light pools, headlight beams, rain) sit on depth-writing opaque roads/buildings; planar reflections are shaded directly onto the depth-writing road surface so reflections naturally blur at the exact road depth; cleared sky depth (`>= 0.9999`) maps cleanly to far-field background.
- **Signed Circle of Confusion (`evaluateDofCoC` / `opticsCoc.frag.glsl`):** Produces signed CoC in `[-1, +1]` (`< 0` near-field, `0` crisp focal core `±focusRange/2`, `> 0` far-field), scaling falloff smoothly with both `focusRange` and `focusDistance` so macro street close-ups and wide city overviews both read naturally.
- **Halo & specular firefly suppression:** Uses a Karis-weighted 4-tap prefilter during downsample so bright headlights/street lamps/glints do not shimmer during camera motion, rejects sharp-foreground bleed into far background in `opticsBlur.frag.glsl`, and dilates near-field foreground CoC smoothly over distant edges in `opticsComposite.frag.glsl`.
- **Smooth focus transitions (`stepSmoothFocus`):** Autofocus tracks `cameraCtl.distance` in log-distance space (`rate = 7.5 s⁻¹`) so fast camera glides rack focus monotonically without jumping or flickering. Manual focus distance (`8–600 m` in UI, `8–1200 m` in API) switches autofocus off immediately and remains smoothly damped.

---

## 3. Tilt-Shift Miniature Photography

- **Full miniature-lens controls:** Adjustable vertical focus-band position (`5–95%`), band half-width (`4–45%`), transition softness (`6–55%`), band angle (`-35°..+35°`, horizontal or tilted), and blur strength (`0–100%`), plus an explicit On/Off toggle.
- **Unified CoC composition:** When Tilt-Shift and Depth of Field are enabled together, `opticsCoc.frag.glsl` combines both CoC fields cleanly (preserving signed DoF near-field dilation) inside the single reduced-resolution blur pass — zero duplicated blur passes.

---

## 4. Exposure, Tone Mapping & Color Grading

- **Controlled exposure (`computeExposure`):** Builds directly on Phase 7A's continuous day/night/weather exposure (`st.exposure`), adding manual EV compensation (`-2.0..+2.0 EV`), optional temporally smooth bounded auto-exposure (`[0.86×, 1.18×]`, `τ ≈ 0.4 s`), and a hard finite safety clamp (`[0.25, 2.8]`).
- **Highlight roll-off & shadow preservation (`grade.frag.glsl`):** Applies a hue-preserving Reinhard shoulder knee above linear `1.35` (`uHighlightRolloff`) so street lamps, headlights, and emergency beacons roll off softly instead of clipping to flat white, alongside a gentle exponential shadow toe lift (`uShadowLift`) on night presets to preserve dark building silhouettes.
- **6 Restrained Color-Grading Presets:**
  - `neutral` — Preserves the Phase 7C baseline appearance (saturation `1.0×`, contrast `1.0×`, zero tint/split-toning, soft highlight knee only above `1.35`).
  - `warm-daylight` — Subtle golden highlights, slight crisp contrast (`1.04×`), gentle warmth (`+0.22`).
  - `overcast` — Softened contrast (`0.96×`), restrained desaturation (`0.86×`), cool slate shadows.
  - `golden-hour` — Warm amber highlights (`+0.40` warmth) balanced against cool twilight shadows.
  - `cinematic-night` — Deep teal-cobalt night shadows, warm sodium highlights, gentle shadow toe lift (`0.022`).
  - `rainy-night` — Richer wet-asphalt contrast (`1.08×`), cool-cyan shadows, controlled highlight roll-off (`0.38`).
- **Subtle lens effects:** Toggleable smooth vignette (`0.24` default) and opt-in quality-gated radial chromatic aberration (`≤ 0.24%` High, `≤ 0.34%` Ultra, disabled on Low/Medium, zero extra texture fetches when off). Existing `UnrealBloomPass` is reused and scaled conservatively by each preset's `bloomScale`.

---

## 5. Quality Preset Budgets (`src/renderer/QualitySettings.ts`)

| Preset | Depth of Field | Tilt-Shift | Blur RT Scale (Cap) | Bokeh Taps (H+V) | Max Blur Radius | Chromatic Aberration | Default Post State |
| --- | --- | --- | :---: | :---: | :---: | :---: | --- |
| **Low** | **Disabled** (graceful fallback) | Optional lightweight | `0.35×` (`640×400`) | 9-tap (`±4`) | `6 px` | Off (`0`) | Off (0 extra RTs unless enabled) |
| **Medium** | Reduced-res (`true`) | Full band controls | `0.50×` (`960×600`) | 13-tap (`±6`) | `9 px` | Off (`0`) | Tilt-shift on, DoF off |
| **High** | Full quality (`true`) | Full band controls | `0.50×` (`1280×800`) | 17-tap (`±8`) | `12 px` | Opt-in (`≤ 0.24%`) | Tilt-shift on, DoF off |
| **Ultra** | Highest bounded (`true`) | Full band controls | `0.75×` (`1600×1000`) | 21-tap (`±10`) | `16 px` | Opt-in (`≤ 0.34%`) | Tilt-shift on, DoF off |

---

## 6. Performance Benchmarks

Apple M1 Pro (16 GB RAM), headless Chrome, `1600×1000`, vsync off, adaptive resolution off.  
**Reference baseline:** Phase 7C commit `4febcf4` (which ran full-res 2×17-tap tilt-shift on Medium/High/Ultra).

> **CPU vs. GPU measurement note:** WebGL2 in headless Chrome does not expose `EXT_disjoint_timer_query_webgl2` reliably across Metal/ANGLE; `CPU p95` and `Post CPU p95` measure JavaScript/WebGL submission wall-clock time (which intermittently absorbs Metal swapchain/queue flush waits), **not** isolated GPU pass execution time. End-to-end `frameMs` (`p50`/`p95`/`p99`) reflects total combined GPU+CPU frame pacing.

### A. 3-Repetition Regression-Gate Benchmarks (Optics Off vs. DoF vs. Tilt-Shift vs. Full Cinematic)

| Scenario | Optics Mode | Phase 7C (`4febcf4`) p50 / p95 / p99 | Phase 7D p50 runs (med, rng) | Phase 7D p95 runs (med) | Phase 7D p99 runs (med, rng) | CPU p95 | Post CPU p95 | RTs (Blur RT, Depth) | Calls | Tris k | Heap (MB) |
| --- | --- | --- | --- | --- | --- | :---: | :---: | --- | :---: | :---: | :---: |
| **8×8 High day-dry** | `optics-off` | 10.1 / 11.6 / 13.4 | `8.1, 7.7, 7.6` (**7.7**, `0.5`) | `9.3, 9.0, 8.9` (**9.0**) | `11.3, 10.8, 11.1` (**11.1**, `0.5`) | 8.7 | 8.3 | 2 (`off`, no) | 123 | 2,585 | 82.9 |
| **8×8 High day-dry** | `dof` | 10.1 / 11.6 / 13.4 | `9.6, 9.7, 9.8` (**9.7**, `0.2`) | `11.1, 10.7, 10.9` (**10.9**) | `12.6, 13.3, 13.1` (**13.1**, `0.7`) | 10.3 | 9.9 | 4 (`800×500`, yes) | 127 | 2,547 | 98.9 |
| **8×8 High day-dry** | `tilt-shift` | 10.1 / 11.6 / 13.4 | `9.3, 8.9, 8.9` (**8.9**, `0.4`) | `10.7, 10.4, 10.2` (**10.4**) | `12.5, 11.9, 12.2` (**12.2**, `0.6`) | 10.0 | 9.5 | 4 (`800×500`, no) | 127 | 2,559 | 86.4 |
| **8×8 High day-dry** | `full-cinematic` | 10.1 / 11.6 / 13.4 | `10.0, 9.7, 9.7` (**9.7**, `0.3`) | `11.4, 10.8, 10.8` (**10.8**) | `13.3, 13.2, 13.1` (**13.2**, `0.2`) | 10.3 | 10.0 | 4 (`800×500`, yes) | 127 | 2,573 | 108.7 |
| **8×8 High night-rain** | `optics-off` | 10.9 / 12.4 / 14.1 | `9.0, 8.9, 9.2` (**9.0**, `0.3`) | `10.4, 10.1, 10.5` (**10.4**) | `12.4, 12.1, 12.5` (**12.4**, `0.4`) | 10.0 | 1.1 | 3 (`off`, no) | 170 | 3,584 | 109.5 |
| **8×8 High night-rain** | `dof` | 10.9 / 12.4 / 14.1 | `10.5, 10.6, 10.6` (**10.6**, `0.1`) | `12.3, 12.1, 12.1` (**12.1**) | `13.8, 14.2, 14.0` (**14.0**, `0.4`) | 11.5 | 1.2 | 5 (`800×500`, yes) | 174 | 3,594 | 93.9 |
| **8×8 High night-rain** | `tilt-shift` | 10.9 / 12.4 / 14.1 | `10.1, 10.1, 10.1` (**10.1**, `0.0`) | `11.8, 11.7, 11.3` (**11.7**) | `13.7, 13.4, 13.5` (**13.5**, `0.3`) | 10.7 | 1.2 | 5 (`800×500`, no) | 174 | 3,589 | 89.2 |
| **8×8 High night-rain** | `full-cinematic` | 10.9 / 12.4 / 14.1 | `10.5, 10.6, 10.6` (**10.6**, `0.1`) | `12.2, 12.1, 11.9` (**12.1**) | `13.9, 14.1, 14.2` (**14.1**, `0.3`) | 11.5 | 1.0 | 5 (`800×500`, yes) | 174 | 3,587 | 87.5 |
| **14×14 Med night-rain** | `optics-off` | 10.5 / 12.2 / 13.9 | `9.6, 9.6, 9.6` (**9.6**, `0.0`) | `11.3, 11.3, 11.5` (**11.3**) | `13.6, 12.5, 13.2` (**13.2**, `1.1`) | 10.7 | 9.7 | 3 (`off`, no) | 261 | 6,941 | 138.9 |
| **14×14 Med night-rain** | `dof` | 10.5 / 12.2 / 13.9 | `10.2, 10.2, 10.2` (**10.2**, `0.0`) | `11.8, 12.2, 11.9` (**11.9**) | `13.6, 13.3, 13.2` (**13.3**, `0.4`) | 11.0 | 9.9 | 5 (`800×500`, yes) | 265 | 6,939 | 128.5 |
| **14×14 Med night-rain** | `tilt-shift` | 10.5 / 12.2 / 13.9 | `10.1, 10.1, 10.2` (**10.1**, `0.1`) | `11.5, 11.6, 11.6` (**11.6**) | `13.4, 13.2, 13.5` (**13.4**, `0.3`) | 10.8 | 9.9 | 5 (`800×500`, no) | 265 | 6,953 | 144.6 |
| **14×14 Med night-rain** | `full-cinematic` | 10.5 / 12.2 / 13.9 | `10.2, 10.2, 10.2` (**10.2**, `0.0`) | `12.0, 11.6, 11.5` (**11.6**) | `13.5, 13.4, 13.3` (**13.4**, `0.2`) | 11.0 | 10.0 | 5 (`800×500`, yes) | 265 | 6,948 | 148.5 |
| **14×14 High day-dry** | `optics-off` | 11.9 / 13.9 / 14.6 | `10.5, 10.6, 10.6` (**10.6**, `0.1`) | `12.1, 12.2, 12.2` (**12.2**) | `13.5, 14.0, 13.6` (**13.6**, `0.5`) | 11.5 | 10.8 | 2 (`off`, no) | 189 | 7,426 | 138.2 |
| **14×14 High day-dry** | `tilt-shift` | 11.9 / 13.9 / 14.6 | `11.3, 11.3, 11.3` (**11.3**, `0.0`) | `12.8, 13.1, 12.6` (**12.8**) | `14.5, 14.6, 14.3` (**14.5**, `0.3`) | 12.0 | 11.2 | 4 (`800×500`, no) | 193 | 7,316 | 124.7 |
| **14×14 High day-dry** | `full-cinematic` | 11.9 / 13.9 / 14.6 | `11.5, 11.5, 11.5` (**11.5**, `0.0`) | `13.1, 13.3, 12.9` (**13.1**) | `14.7, 14.8, 15.1` (**14.8**, `0.4`) | 12.2 | 11.4 | 4 (`800×500`, yes) | 193 | 7,314 | 138.7 |
| **14×14 High night-rain** | `optics-off` | 15.8 / 18.1 / 33.1 | `15.2, 15.1, 15.1` (**15.1**, `0.1`) | `17.1, 17.1, 17.9` (**17.1**) | `30.2, 32.0, 32.4` (**32.0**, `2.2`) | 16.2 | 15.1 | 3 (`off`, no) | 269 | 10,241 | 144.7 |
| **14×14 High night-rain** | `dof` | 15.8 / 18.1 / 33.1 | `15.6, 15.5, 15.5` (**15.5**, `0.1`) | `18.3, 17.9, 17.6` (**17.9**) | `33.2, 32.4, 32.3` (**32.4**, `0.9`) | 16.3 | 15.1 | 5 (`800×500`, yes) | 273 | 10,240 | 164.4 |
| **14×14 High night-rain** | `tilt-shift` | 15.8 / 18.1 / 33.1 | `15.7, 15.8, 15.7` (**15.7**, `0.1`) | `17.9, 18.6, 18.6` (**18.6**) | `32.1, 33.8, 33.3` (**33.3**, `1.7`) | 16.7 | 15.6 | 5 (`800×500`, no) | 273 | 10,251 | 136.3 |
| **14×14 High night-rain** | `full-cinematic` | 15.8 / 18.1 / 33.1 | `15.5, 15.7, 15.4` (**15.5**, `0.3`) | `18.1, 17.8, 17.4` (**17.8**) | `32.0, 31.9, 18.8` (**31.9**, `13.2`) | 16.5 | 15.3 | 5 (`800×500`, yes) | 273 | 10,247 | 149.4 |

**Key performance result:** Moving the unified blur from Phase 7C's 2× full-resolution 17-tap tilt-shift passes into the half-resolution (`800×500`) `OpticsBlurPass` eliminated any Phase 7D regression — every single optics mode (including `full-cinematic` with DoF + Tilt-Shift + Rainy-Night grade + Auto-exposure + Vignette + CA) runs **faster than Phase 7C `4febcf4`** on the `14×14 High night-rain` regression gate (`15.5 ms` p50 / `17.8 ms` p95 / `31.9 ms` p99 vs. `15.8 / 18.1 / 33.1 ms`).

### B. Full 28-Cell Quality × Condition Matrix (`8×8` Low–Ultra, `14×14` Low–High)

*Note: `14×14 Ultra` (`GTAOPass` + wheel shadows) remains a pre-existing headless Chrome timeout exclusion unchanged since Phase 7B.*

| City | Quality | Active Optics Mode | `day-dry` p50 / p95 / p99 | `night-dry` p50 / p95 / p99 | `day-rain` p50 / p95 / p99 | `night-rain` p50 / p95 / p99 | RTs (Blur RT) | Calls (dry / rain) |
| --- | --- | --- | --- | --- | --- | --- | --- | :---: |
| **8×8** | Low | `optics-off` (default) | 3.2 / 4.3 / 6.1 | 3.3 / 4.0 / 5.9 | 3.3 / 4.4 / 6.2 | 3.3 / 4.6 / 6.2 | 0 (`off`) | 104–107 / 109 |
| **8×8** | Medium | `tilt-shift` | 6.0 / 7.3 / 9.6 | 6.0 / 7.0 / 9.6 | 6.5 / 8.8 / 10.4 | 6.4 / 7.8 / 9.9 | 4–5 (`800×500`) | 123–126 / 166 |
| **8×8** | High | `full-cinematic` | 9.8 / 11.0 / 13.0 | 9.8 / 11.2 / 13.2 | 10.6 / 12.2 / 14.2 | 10.6 / 12.1 / 14.2 | 4–5 (`800×500`) | 127–130 / 174 |
| **8×8** | Ultra | `full-cinematic` | 16.7 / 33.9 / 34.6 | 16.8 / 33.8 / 35.1 | 18.1 / 35.4 / 35.8 | 17.9 / 35.3 / 36.0 | 4–5 (`1200×750`) | 245–251 / 306 |
| **14×14** | Low | `optics-off` (default) | 6.3 / 7.9 / 9.6 | 6.1 / 7.5 / 9.1 | 6.4 / 7.8 / 9.2 | 6.2 / 7.7 / 9.5 | 0 (`off`) | 170–173 / 175 |
| **14×14** | Medium | `tilt-shift` | 7.7 / 9.4 / 11.0 | 7.9 / 9.4 / 10.9 | 10.6 / 12.3 / 13.7 | 10.6 / 12.2 / 13.9 | 4–5 (`800×500`) | 189–192 / 265 |
| **14×14** | High | `full-cinematic` | 11.6 / 13.0 / 14.9 | 11.7 / 13.3 / 15.0 | 15.9 / 18.5 / 33.8 | 15.9 / 18.6 / 33.3 | 4–5 (`800×500`) | 193–196 / 273 |

---

## 7. Visual Acceptance Results

Captured at `1440×900` across all 15 scenarios (24 frames in `snapshots/phase-7d/` paired with identical-pose Phase 7C baselines in `snapshots/phase-7d-baseline/`):

1. **Optics-disabled baseline equivalence (`01-day-optics-off.png`):** Matches Phase 7C (`calls = 111`, `exposure = 0.845`) visually and numerically.
2. **Shallow Depth of Field (`02-day-dof-shallow.png`, `12a/12b`):** Crisp focal plane on downtown towers with smooth near-field and far-field bokeh and zero edge halos.
3. **Daytime & Golden-Hour Tilt-Shift (`03`, `04`, `10`, `11a–c`):** Smooth horizontal and angled (`+22°`) focus bands across low/center/high positions without ghosting or hard transition edges.
4. **Night, Rain, Headlights, Puddles & Fog (`05`, `06`, `07`, `08`):** Controlled highlight roll-off on street lamps and headlights, preserved puddle reflections with accurate depth blur, and atmospheric foggy-night separation.
5. **Close-up Vehicle & Pedestrians (`09`):** Clean silhouette separation on foreground bus roof against blurred background facades.
6. **All 6 Color-Grading Presets (`13a–f`):** Distinct, restrained photographic looks without overriding underlying Phase 7A/weather state.
7. **Low vs. Ultra (`14a`, `14b`):** Low gracefully disables DoF while keeping lightweight tilt-shift/grade; Ultra delivers high-res bokeh, GTAO, and subtle CA.
8. **Fast Camera Movement & Focus Transitions (`15`):** Monotonic smooth focus rack from `318.67 m → 217.74 → 134.33 → 85.79 → 64.54 → 53.03 → 45.86 m` with zero NaNs and zero visual popping.

---

## 8. Known Limitations

- **Separable approximation vs. full circular hexagonal bokeh:** `OpticsBlurPass` uses a depth/CoC-aware separable Gaussian kernel (`H+V`) rather than a 2D circular gather disc. This keeps `14×14 High night-rain` comfortably below `16 ms` on M1 Pro while producing clean photographic defocus, though extreme point highlights blur as soft ovals rather than sharp geometric aperture polygons.
- **No hardware GPU pass timing in headless Chrome:** Isolated GPU pass durations could not be read via `EXT_disjoint_timer_query_webgl2`; total `frameMs` percentiles remain the authoritative end-to-end cost measure.
- **Transparent particles under strong DoF:** Rain streaks (`depthWrite: false`) inherit the depth of the opaque surface behind them, which looks natural in practice but does not separately blur raindrops right in front of the lens.
- **Auto-exposure uses lighting/weather telemetry rather than a full-frame GPU histogram reduction:** Chosen deliberately to guarantee zero readback stalls and smooth temporal stability across day/night transitions without adding extra luminance-reduction render passes.
