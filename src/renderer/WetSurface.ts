/**
 * Pure TypeScript wet-surface, puddle-field, ripple-decay, and reflection-budget
 * model (no Three.js). Mirrors the GLSL math in `cityWet.glsl` so deterministic
 * puddle generation, placement constraints, wetness/drying transitions, ripple
 * decay, and quality budgets are directly unit-testable.
 */
import { hashString } from '../core/Random';

export interface WetReflectionBudget {
  /** Whether the bounded y = 0 planar reflection render pass is active. */
  planarEnabled: boolean;
  /** Reflection render-target scale relative to drawing buffer (0 on Low). */
  planarScale: number;
  /** Hard upper bound on reflection render-target width (pixels). */
  maxWidth: number;
  /** Hard upper bound on reflection render-target height (pixels). */
  maxHeight: number;
  /** Anisotropic roughness filter tap count on wet asphalt (1 = off, 3 = Med, 5 = High, 7 = Ultra). */
  filterTaps: number;
  /** Include trees in the planar reflection pass (High+). */
  includeTrees: boolean;
  /** Include fine details (pedestrians, small props) in the planar reflection pass (Ultra). */
  includeDetails: boolean;
  /** Radial segment count for simplified reflected wheel LOD (0 when planar reflection is off). */
  wheelSegments: number;
  /** Puddle geometry/detail tier: 0 = limited (Low), 1 = moderate (Med), 2 = full organic (High/Ultra). */
  puddleQuality: 0 | 1 | 2;
  /** Rain ripple tier: 0 = minimal shimmer (Low), 1 = 2-layer (Med), 2 = 3-layer (High), 3 = 4-layer + micro-impacts (Ultra). */
  rippleQuality: 0 | 1 | 2 | 3;
  /** Directional glint intensity multiplier (1.0 fallback on Low, subtle grazing accent on planar tiers). */
  glintFallbackScale: number;
}

export interface RoadGridSpec {
  originX: number;
  originZ: number;
  pitch: number;
  halfWidth: number;
}

export interface PuddleSample {
  /** True when (x, z) lies inside the asphalt roadway footprint. */
  onRoad: boolean;
  /** Standing-water coverage mask 0..1 (0 = no puddle, 1 = full standing water). */
  mask: number;
  /** Interior basin depth 0..1 (higher in deeper centers, lower near edges). */
  depth: number;
  /** Damp meniscus / wet darkened rim right around a puddle boundary, 0..1. */
  rim: number;
  /** Drainage bias near curb gutters and intersection aprons, 0..1. */
  gutter: number;
}

export interface WetAsphaltParams {
  /** Diffuse albedo multiplier (1 = dry, darker as wetness and puddle depth rise). */
  albedoScale: number;
  /** Effective PBR roughness (dry ~0.90 → damp ~0.44 → saturated ~0.16 → puddle ~0.035). */
  roughness: number;
  /** Strictly dielectric (0) so wet asphalt never looks metallic. */
  metalness: number;
  /** Wet-film specular/reflection blend weight 0..1. */
  wetGloss: number;
  /** Effective Fresnel base reflectivity at normal incidence. */
  f0: number;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Matches GLSL `cityHash(vec2 p)` in `city.frag.glsl`. */
export function cityHash2(x: number, y: number): number {
  let px = fract(x * 123.34);
  let py = fract(y * 456.21);
  const d = px * (px + 45.32) + py * (py + 45.32);
  px += d;
  py += d;
  return fract(px * py);
}

/** Matches GLSL `cityNoise(vec2 p)` in `city.frag.glsl`. */
export function cityNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = cityHash2(ix, iy);
  const b = cityHash2(ix + 1, iy);
  const c = cityHash2(ix, iy + 1);
  const d = cityHash2(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

/** Deterministic shader seed offset in [0, 997) for a city seed string. */
export function puddleSeedOffset(seed: string): number {
  return (hashString(`puddles:${seed}`) % 9970) * 0.1;
}

/**
 * Evaluate the deterministic organic puddle field at world position `(x, z)`.
 * Mirrors the exact drainage & domain-warped math in `cityWet.glsl`:
 * - Strictly constrained to road surfaces (`onRoad`).
 * - Biased toward curb gutters, wheel tracks, and intersection drainage aprons.
 * - Domain-warped multi-octave noise creates irregular organic boundaries of
 *   varied sizes and basin depths rather than uniform circular decals.
 */
export function evaluatePuddleField(
  x: number,
  z: number,
  grid: RoadGridSpec,
  puddleLevel: number,
  seedOffset = 0,
  quality: 0 | 1 | 2 = 2,
): PuddleSample {
  const pLvl = clamp(puddleLevel, 0, 1);
  if (grid.pitch <= 0 || grid.halfWidth <= 0) {
    return { onRoad: false, mask: 0, depth: 0, rim: 0, gutter: 0 };
  }
  const gx = (x - grid.originX) / grid.pitch;
  const gz = (z - grid.originZ) / grid.pitch;
  const fx = fract(gx) * grid.pitch;
  const fz = fract(gz) * grid.pitch;
  const dcx = Math.min(fx, grid.pitch - fx);
  const dcz = Math.min(fz, grid.pitch - fz);
  const hw = grid.halfWidth;
  const onX = dcx <= hw;
  const onZ = dcz <= hw;
  const onRoad = onX || onZ;

  if (!onRoad || pLvl <= 0.001) {
    return { onRoad, mask: 0, depth: 0, rim: 0, gutter: 0 };
  }

  const inJunction = onX && onZ;
  const dLine = inJunction ? Math.min(dcx, dcz) : onX ? dcx : dcz;
  // Curb gutter drainage (strongest near road edges) + subtle wheel-track depression + junction corner apron
  const gutter = smoothstep(hw * 0.48, hw * 0.94, dLine);
  const rut = Math.exp(-Math.pow((dLine - hw * 0.42) / (hw * 0.24), 2)) * 0.11;
  const cornerApron = inJunction ? smoothstep(hw * 0.35, hw * 0.92, Math.max(dcx, dcz)) * 0.14 : 0;

  // Domain warp so puddles form organic irregular shapes rather than grid-aligned blobs
  const sx = x + seedOffset * 1.37;
  const sz = z - seedOffset * 0.89;
  let wx = sx;
  let wz = sz;
  if (quality >= 1) {
    const warpX = cityNoise2(sx * 0.19 + 5.1, sz * 0.19 - 2.3) - 0.5;
    const warpZ = cityNoise2(sx * 0.19 - 8.7, sz * 0.19 + 6.4) - 0.5;
    const warpAmp = quality >= 2 ? 2.6 : 1.7;
    wx += warpX * warpAmp;
    wz += warpZ * warpAmp;
  }

  // Multi-scale basin field: macro depressions (varied large/small puddles) + meso pools + fine edge breakup
  const macro = cityNoise2(wx * 0.085 + 3.2, wz * 0.085 + 7.9);
  const meso = cityNoise2(wx * 0.24 + 11.0, wz * 0.24 - 4.0);
  const fine = quality >= 2 ? cityNoise2(wx * 0.68 - 6.3, wz * 0.68 + 13.1) : 0.5;
  const basin = macro * 0.46 + meso * 0.38 + fine * 0.16;

  // Soft curb inset so puddles hug the gutter without clipping through curb stone
  const edgeFade = 1 - smoothstep(hw * 0.93, hw * 1.0, inJunction ? Math.min(dcx, dcz) : dLine);
  const drainBias = gutter * 0.24 + rut + cornerApron;
  const level = basin + drainBias - (1 - pLvl) * 0.68;

  const mask = smoothstep(0.47, 0.56, level) * edgeFade;
  const depth = smoothstep(0.50, 0.78, level) * mask;
  const rim = smoothstep(0.39, 0.50, level) * (1 - mask) * edgeFade;

  return { onRoad: true, mask, depth, rim, gutter };
}

/**
 * Continuous wet-asphalt PBR response (dry → damp → saturated → standing puddle).
 * Guarantees smooth darkening, roughness reduction, and dielectric (non-metallic) reflection.
 */
export function wetAsphaltResponse(
  wetness: number,
  puddleMask: number,
  puddleDepth: number,
  microNoise = 0.5,
  wearNoise = 0.5,
): WetAsphaltParams {
  const w = clamp(wetness, 0, 1);
  const pm = clamp(puddleMask, 0, 1);
  const pd = clamp(puddleDepth, 0, 1);
  const mn = clamp(microNoise, 0, 1);
  const wn = clamp(wearNoise, 0, 1);

  // Patchy drying/wetting transition: dampness is naturally uneven at intermediate wetness
  const patchShift = (wn - 0.5) * 0.32;
  const localWet = smoothstep(0.0, 1.0, w * 1.16 + patchShift * (1 - w * 0.72));
  const sat = smoothstep(0.18, 0.95, localWet);

  // Progressive darkening: dry 1.0 → damp ~0.72 → saturated ~0.48 → deep puddle ~0.32
  const wetDark = 1 - localWet * (0.28 + 0.22 * sat);
  const puddleDark = 1 - pm * (0.24 + 0.18 * pd);
  const albedoScale = clamp(wetDark * puddleDark, 0.25, 1.0);

  // Wetness-dependent roughness with micro-aggregate variation (avoids uniform plastic sheen)
  const dryRough = 0.88 + (mn - 0.5) * 0.08;
  const wetRough = 0.15 + mn * 0.14 + (1 - wn) * 0.07; // 0.15..0.36 across wet asphalt
  const dampRough = dryRough + (wetRough - dryRough) * Math.pow(localWet, 0.82);
  const puddleRough = 0.025 + (1 - pd) * 0.032; // 0.025..0.057 in puddles
  const roughness = clamp(dampRough + (puddleRough - dampRough) * pm, 0.02, 0.98);

  const wetGloss = clamp(localWet * (0.52 + 0.48 * sat), 0, 1);
  // Water dielectric F0 = 0.02; slightly boosted effective film response on saturated asphalt/puddles
  const f0 = 0.02 + 0.02 * wetGloss;

  return {
    albedoScale,
    roughness,
    metalness: 0,
    wetGloss,
    f0,
  };
}

/**
 * Renderer-side smooth rain-ripple energy (0..1).
 * Rises quickly as rainfall begins and decays smoothly over ~2.5 s when rain
 * stops so puddle surfaces settle organically instead of popping flat.
 */
export function stepRippleEnergy(current: number, rain: number, puddles: number, wetness: number, dt: number): number {
  const cur = clamp(current, 0, 1);
  const r = clamp(rain, 0, 1);
  const surfaceWater = clamp(Math.max(puddles, wetness * 0.65), 0, 1);
  const safeDt = clamp(dt, 0, 0.5);
  const target = r * smoothstep(0.02, 0.22, surfaceWater);
  const tau = target > cur ? 0.55 : 2.5;
  const k = 1 - Math.exp(-safeDt / tau);
  const next = cur + (target - cur) * k;
  return next < 0.001 && target === 0 ? 0 : clamp(next, 0, 1);
}

/** Compute bounded planar reflection render-target dimensions for a quality preset. */
export function computeReflectionSize(
  drawingWidth: number,
  drawingHeight: number,
  budget: WetReflectionBudget,
): { width: number; height: number } {
  if (!budget.planarEnabled || budget.planarScale <= 0 || budget.maxWidth <= 0 || budget.maxHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const dw = Math.max(1, Math.floor(Number.isFinite(drawingWidth) ? drawingWidth : 1));
  const dh = Math.max(1, Math.floor(Number.isFinite(drawingHeight) ? drawingHeight : 1));
  let w = Math.round(dw * budget.planarScale);
  let h = Math.round(dh * budget.planarScale);
  if (w > budget.maxWidth) {
    const s = budget.maxWidth / w;
    w = budget.maxWidth;
    h = Math.round(h * s);
  }
  if (h > budget.maxHeight) {
    const s = budget.maxHeight / h;
    h = budget.maxHeight;
    w = Math.round(w * s);
  }
  w = Math.max(64, Math.min(budget.maxWidth, w & ~1));
  h = Math.max(64, Math.min(budget.maxHeight, h & ~1));
  return { width: w, height: h };
}
