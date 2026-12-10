/**
 * Pure day/night and weather-integrated lighting model: game hour + weather
 * state → sun position, time-of-day phase, and a continuous art-directed
 * lighting state. No Three.js dependency, so it is shared safely with the
 * simulation (for sun elevation) and fully unit-testable.
 *
 * Allocation-free variants (`computeLightingInto`, `applyWeatherInto`,
 * `evaluateLightingInto`) write into caller-owned buffers for the frame loop.
 */

export type RGB = [number, number, number];

export type TimeOfDayPhase =
  | 'pre-dawn'
  | 'sunrise'
  | 'morning'
  | 'midday'
  | 'afternoon'
  | 'golden-hour'
  | 'sunset'
  | 'dusk'
  | 'night';

export type WeatherLightingTier = 'basic' | 'full';

export interface LightingState {
  hour: number;
  phase: TimeOfDayPhase;
  /** Unit vector from the scene towards the sun (y up, north = −z). */
  sunDir: [number, number, number];
  sunElevationDeg: number;
  /** Direction of the active key light (sun by day, moon by night). */
  keyDir: [number, number, number];
  keyColor: RGB;
  keyIntensity: number;
  hemiSky: RGB;
  hemiGround: RGB;
  hemiIntensity: number;
  skyZenith: RGB;
  skyHorizon: RGB;
  sunGlow: RGB;
  /** Smooth 0..1 visibility of the solar disc above the horizon. */
  sunDisc: number;
  /** Smooth 0..1 twilight / golden-hour scattering along the sun horizon. */
  horizonGlow: number;
  /** 0 = full day, 1 = full night. */
  night: number;
  /** Base directional shadow strength 0..1 (fades cleanly to 0 across the horizon handover). */
  shadow: number;
  /** Multiplier on directional shadow penumbra width (>= 1). */
  shadowSoftnessScale: number;
  /** Calibrated IBL environment intensity. */
  envIntensity: number;
  /** Atmospheric fog colour (sRGB) harmonised with sky and time of day. */
  fogColor: RGB;
  /** 0..1 how strongly the sky horizon blends into atmospheric fog. */
  fogSkyBlend: number;
  /** Fraction of windows lit (only visible after dark). */
  windowsLit: number;
  exposure: number;
  bloom: number;
  /** Post-processing colour grade warmth (-1 cool night … +1 warm golden hour). */
  warmth: number;
}

const D2R = Math.PI / 180;
const LAT = 42 * D2R;
const DECL = 14 * D2R;
const SIN_LAT = Math.sin(LAT);
const COS_LAT = Math.cos(LAT);
const SIN_DECL = Math.sin(DECL);
const COS_DECL = Math.cos(DECL);
const TAN_DECL = Math.tan(DECL);

/** Elevated south-west moonlight direction for crisp nocturnal architectural silhouettes. */
const MOON_LEN = Math.hypot(-0.42, 0.74, 0.52);
const MOON_DIR: readonly [number, number, number] = [-0.42 / MOON_LEN, 0.74 / MOON_LEN, 0.52 / MOON_LEN];
const MOON_COLOR: readonly [number, number, number] = [0.64, 0.78, 1.0];

/** Sun direction written into `outDir`; returns solar elevation in degrees. */
export function sunDirectionInto(hour: number, outDir: [number, number, number]): number {
  const H = (hour - 12) * 15 * D2R;
  const sinEl = SIN_LAT * SIN_DECL + COS_LAT * COS_DECL * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(-Math.sin(H), TAN_DECL * COS_LAT - SIN_LAT * Math.cos(H));
  const ce = Math.cos(el);
  // azimuth measured from north towards east; east = +x, north = −z
  outDir[0] = Math.sin(az) * ce;
  outDir[1] = Math.sin(el);
  outDir[2] = -Math.cos(az) * ce;
  return el / D2R;
}

/** Sun direction for an hour of the day at a mid-latitude in late spring. */
export function sunDirection(hour: number): { dir: [number, number, number]; elevation: number } {
  const dir: [number, number, number] = [0, 0, 0];
  const elevation = sunDirectionInto(hour, dir);
  return { dir, elevation };
}

/** Descriptive time-of-day phase for telemetry, tests, and inspection. */
export function timeOfDayPhase(hour: number, elevationDeg: number): TimeOfDayPhase {
  const h = ((hour % 24) + 24) % 24;
  if (elevationDeg < -12) return 'night';
  if (h < 12) {
    if (elevationDeg < -1) return 'pre-dawn';
    if (elevationDeg < 6) return 'sunrise';
    if (elevationDeg < 46) return 'morning';
    return 'midday';
  }
  if (elevationDeg >= 46) return 'midday';
  if (elevationDeg >= 15) return 'afternoon';
  if (elevationDeg >= 3) return 'golden-hour';
  if (elevationDeg >= -2) return 'sunset';
  return 'dusk';
}

type Key<T> = readonly [number, T];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** C¹ smoothstep segment interpolation — monotonic between knots, zero allocations. */
function sampleSmooth(tab: readonly Key<number>[], x: number): number {
  const first = tab[0]!;
  if (x <= first[0]) return first[1];
  const last = tab.length - 1;
  for (let i = 1; i <= last; i++) {
    const b = tab[i]!;
    if (x <= b[0]) {
      const a = tab[i - 1]!;
      const t = (x - a[0]) / (b[0] - a[0]);
      const s = t * t * (3 - 2 * t);
      return a[1] + (b[1] - a[1]) * s;
    }
  }
  return tab[last]![1];
}

function sampleRGBInto(tab: readonly Key<RGB>[], x: number, out: RGB): void {
  const first = tab[0]!;
  if (x <= first[0]) {
    out[0] = first[1][0];
    out[1] = first[1][1];
    out[2] = first[1][2];
    return;
  }
  const last = tab.length - 1;
  for (let i = 1; i <= last; i++) {
    const b = tab[i]!;
    if (x <= b[0]) {
      const a = tab[i - 1]!;
      const t = (x - a[0]) / (b[0] - a[0]);
      const s = t * t * (3 - 2 * t);
      out[0] = a[1][0] + (b[1][0] - a[1][0]) * s;
      out[1] = a[1][1] + (b[1][1] - a[1][1]) * s;
      out[2] = a[1][2] + (b[1][2] - a[1][2]) * s;
      return;
    }
  }
  const end = tab[last]![1];
  out[0] = end[0];
  out[1] = end[1];
  out[2] = end[2];
}

// Keyframes by sun elevation in degrees.
const SUN_COLOR: readonly Key<RGB>[] = [
  [-6, [0.96, 0.36, 0.18]],
  [-1, [1.0, 0.45, 0.21]],
  [3, [1.0, 0.58, 0.28]],
  [9, [1.0, 0.74, 0.44]],
  [18, [1.0, 0.88, 0.70]],
  [34, [1.0, 0.96, 0.89]],
  [55, [1.0, 0.985, 0.95]],
];

// Reaches exactly 0 at -1.5° so sun→moon handover at -1.75° happens at zero energy.
const SUN_INT: readonly Key<number>[] = [
  [-1.5, 0],
  [0.5, 0.34],
  [4, 1.22],
  [10, 2.15],
  [22, 2.95],
  [42, 3.35],
  [60, 3.45],
];

const ZENITH: readonly Key<RGB>[] = [
  [-18, [0.035, 0.058, 0.145]],
  [-10, [0.06, 0.095, 0.22]],
  [-4, [0.12, 0.165, 0.34]],
  [1, [0.22, 0.31, 0.58]],
  [9, [0.25, 0.45, 0.80]],
  [26, [0.24, 0.50, 0.88]],
];

const HORIZON: readonly Key<RGB>[] = [
  [-18, [0.085, 0.125, 0.235]],
  [-10, [0.18, 0.16, 0.30]],
  [-4, [0.60, 0.30, 0.28]],
  [0.5, [0.96, 0.52, 0.30]],
  [6, [0.98, 0.72, 0.46]],
  [14, [0.82, 0.83, 0.86]],
  [30, [0.70, 0.82, 0.94]],
];

const HEMI_SKY: readonly Key<RGB>[] = [
  [-16, [0.22, 0.30, 0.54]],
  [-8, [0.28, 0.33, 0.56]],
  [-2, [0.38, 0.36, 0.56]],
  [6, [0.54, 0.54, 0.70]],
  [18, [0.56, 0.68, 0.88]],
  [40, [0.56, 0.70, 0.94]],
];

const HEMI_GROUND: readonly Key<RGB>[] = [
  [-16, [0.09, 0.105, 0.155]],
  [-6, [0.12, 0.12, 0.17]],
  [1, [0.24, 0.17, 0.14]],
  [10, [0.34, 0.25, 0.19]],
  [26, [0.38, 0.34, 0.28]],
];

const HEMI_INT: readonly Key<number>[] = [
  [-16, 0.52],
  [-8, 0.56],
  [-2, 0.60],
  [5, 0.72],
  [16, 0.85],
  [36, 0.94],
];

const ENV_INT: readonly Key<number>[] = [
  [-16, 0.42],
  [-8, 0.48],
  [-1, 0.56],
  [8, 0.70],
  [24, 0.82],
  [45, 0.88],
];

const EXPOSURE: readonly Key<number>[] = [
  [-16, 0.96],
  [-6, 0.95],
  [0, 0.92],
  [10, 0.88],
  [36, 0.84],
];

const WINDOWS_TAB: readonly Key<number>[] = [
  [0, 0.3],
  [2, 0.14],
  [4.5, 0.08],
  [6.5, 0.28],
  [8.5, 0.22],
  [16, 0.25],
  [19, 0.5],
  [22, 0.42],
  [24, 0.3],
];

/** Fraction of windows with lights on at a given hour. */
export function windowsLitAt(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return sampleSmooth(WINDOWS_TAB, h);
}

/** Create a mutable LightingState buffer for zero-allocation frame updates. */
export function createLightingState(): LightingState {
  return {
    hour: 12,
    phase: 'midday',
    sunDir: [0, 1, 0],
    sunElevationDeg: 60,
    keyDir: [0, 1, 0],
    keyColor: [1, 1, 1],
    keyIntensity: 3,
    hemiSky: [0.6, 0.7, 0.9],
    hemiGround: [0.4, 0.35, 0.3],
    hemiIntensity: 1,
    skyZenith: [0.24, 0.5, 0.88],
    skyHorizon: [0.7, 0.82, 0.94],
    sunGlow: [1, 0.98, 0.94],
    sunDisc: 1,
    horizonGlow: 0,
    night: 0,
    shadow: 1,
    shadowSoftnessScale: 1,
    envIntensity: 0.85,
    fogColor: [0.7, 0.82, 0.94],
    fogSkyBlend: 0,
    windowsLit: 0.22,
    exposure: 0.84,
    bloom: 0.06,
    warmth: 0,
  };
}

/**
 * Pure day/night lighting evaluation written into `out` (zero allocations).
 * Sun→moon handover occurs inside the deadband `e ∈ [-2.0°, -1.5°]` where
 * both sun and moon intensities and shadow strengths are strictly 0.
 */
export function computeLightingInto(hour: number, out: LightingState): LightingState {
  const h = ((hour % 24) + 24) % 24;
  const e = sunDirectionInto(h, out.sunDir);
  const night = smoothstep(3, -10, e);
  const sunI = sampleSmooth(SUN_INT, e);
  const moonFade = smoothstep(-2.0, -11.5, e);
  const moonI = 0.62 * moonFade;
  const useSun = e >= -1.75;

  // Subtle afternoon warmth asymmetry (periodic across midnight: 0 at 00:00 and 24:00).
  const pm = smoothstep(10.5, 15.5, h) * (1 - smoothstep(20.5, 22.5, h));
  const lowSun = smoothstep(-8, 4, e) * (1 - smoothstep(12, 30, e));
  const pmWarm = pm * lowSun;

  out.hour = hour;
  out.phase = timeOfDayPhase(h, e);
  out.sunElevationDeg = e;

  if (useSun) {
    out.keyDir[0] = out.sunDir[0];
    out.keyDir[1] = out.sunDir[1];
    out.keyDir[2] = out.sunDir[2];
    sampleRGBInto(SUN_COLOR, e, out.keyColor);
    out.keyColor[0] = Math.min(1, out.keyColor[0] + 0.02 * pmWarm);
    out.keyColor[1] = Math.max(0, out.keyColor[1] - 0.03 * pmWarm);
    out.keyColor[2] = Math.max(0, out.keyColor[2] - 0.05 * pmWarm);
    out.keyIntensity = sunI;
  } else {
    out.keyDir[0] = MOON_DIR[0];
    out.keyDir[1] = MOON_DIR[1];
    out.keyDir[2] = MOON_DIR[2];
    out.keyColor[0] = MOON_COLOR[0];
    out.keyColor[1] = MOON_COLOR[1];
    out.keyColor[2] = MOON_COLOR[2];
    out.keyIntensity = moonI;
  }

  sampleRGBInto(HEMI_SKY, e, out.hemiSky);
  sampleRGBInto(HEMI_GROUND, e, out.hemiGround);
  out.hemiIntensity = sampleSmooth(HEMI_INT, e);

  sampleRGBInto(ZENITH, e, out.skyZenith);
  sampleRGBInto(HORIZON, e, out.skyHorizon);
  // Subtle golden-hour/sunset warmth shift vs crisper sunrise/morning.
  out.skyHorizon[0] = Math.min(1, out.skyHorizon[0] + 0.04 * pmWarm);
  out.skyHorizon[1] = Math.max(0, out.skyHorizon[1] - 0.02 * pmWarm);
  out.skyHorizon[2] = Math.max(0, out.skyHorizon[2] - 0.05 * pmWarm);

  // Continuous twilight glow and solar disc extinction (no hard cutoff at -6°).
  const glowFade = smoothstep(-10.5, -1.0, e);
  sampleRGBInto(SUN_COLOR, e, out.sunGlow);
  out.sunGlow[0] *= glowFade;
  out.sunGlow[1] *= glowFade;
  out.sunGlow[2] *= glowFade;

  out.sunDisc = smoothstep(-1.5, 2.5, e);
  out.horizonGlow = smoothstep(-11.0, -1.5, e) * (1 - 0.78 * smoothstep(8.0, 28.0, e));
  out.night = night;

  // Directional shadows fade smoothly to 0 across the horizon before moonlight shadows fade in.
  const sunShadow = smoothstep(-1.5, 5.5, e);
  const moonShadow = 0.42 * moonFade;
  out.shadow = useSun ? sunShadow : moonShadow;
  out.shadowSoftnessScale = 1 + 0.55 * (1 - smoothstep(0, 26, e)) + 0.45 * night;

  out.envIntensity = sampleSmooth(ENV_INT, e);
  out.fogColor[0] = out.skyHorizon[0];
  out.fogColor[1] = out.skyHorizon[1];
  out.fogColor[2] = out.skyHorizon[2];
  out.fogSkyBlend = 0.12 * lowSun;

  out.windowsLit = windowsLitAt(h);
  out.exposure = sampleSmooth(EXPOSURE, e);
  // Restrained daytime bloom prevents washed-out roofs and road markings.
  out.bloom = 0.06 + 0.36 * night + 0.05 * out.horizonGlow;
  out.warmth = (0.55 + 0.25 * pm) * lowSun * (1 - night) - 0.38 * night;
  return out;
}

export function computeLighting(hour: number): LightingState {
  return computeLightingInto(hour, createLightingState());
}

/** Weather inputs for `applyWeather` (a subset of the simulation's EnvironmentState). */
export interface WeatherLight {
  cloud: number;
  rain: number;
  fog: number;
  daylight: number;
  visibility: number;
  lights: number;
}

export interface WeatheredLighting extends LightingState {
  /** Shadow strength 0..1 (overcast skies, rain and fog diffuse shadows). */
  shadow: number;
  /** Artificial lights 0..1 (street, vehicle and window lights). */
  lights: number;
  visibility: number;
  /** Atmospheric fog density factor 0..1 (0 = clear air, 1 = dense fog/storm). */
  fogDensity: number;
}

export function createWeatheredLighting(): WeatheredLighting {
  return {
    ...createLightingState(),
    lights: 0,
    visibility: 1,
    fogDensity: 0,
  };
}

function greyInPlace(c: RGB, k: number, amount: number): void {
  const m = (c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15) * k;
  c[0] += (m - c[0]) * amount;
  c[1] += (m - c[1]) * amount;
  c[2] += (m - c[2]) * amount;
}

function mixRGBInPlace(c: RGB, r: number, g: number, b: number, t: number): void {
  c[0] += (r - c[0]) * t;
  c[1] += (g - c[1]) * t;
  c[2] += (b - c[2]) * t;
}

/**
 * Weather-integrated lighting written into `out` (zero allocations).
 * `tier = 'basic'` (Low preset) applies core attenuation and fog visibility;
 * `tier = 'full'` (Medium/High/Ultra) adds storm tinting, fog scatter lift,
 * nocturnal cloud-bounce tinting, and horizon-fog blending.
 */
export function applyWeatherInto(
  ls: LightingState,
  w: WeatherLight,
  out: WeatheredLighting,
  tier: WeatherLightingTier = 'full',
): WeatheredLighting {
  const c = clamp01(w.cloud);
  const rain = clamp01(w.rain);
  const fog = clamp01(w.fog);
  const vis = clamp01(w.visibility);
  const daylight = clamp01(w.daylight);
  const night = ls.night;
  const full = tier === 'full';

  // Copy scalar & vector fields from base day/night state.
  out.hour = ls.hour;
  out.phase = ls.phase;
  out.sunDir[0] = ls.sunDir[0];
  out.sunDir[1] = ls.sunDir[1];
  out.sunDir[2] = ls.sunDir[2];
  out.sunElevationDeg = ls.sunElevationDeg;
  out.keyDir[0] = ls.keyDir[0];
  out.keyDir[1] = ls.keyDir[1];
  out.keyDir[2] = ls.keyDir[2];
  out.keyColor[0] = ls.keyColor[0];
  out.keyColor[1] = ls.keyColor[1];
  out.keyColor[2] = ls.keyColor[2];
  out.hemiSky[0] = ls.hemiSky[0];
  out.hemiSky[1] = ls.hemiSky[1];
  out.hemiSky[2] = ls.hemiSky[2];
  out.hemiGround[0] = ls.hemiGround[0];
  out.hemiGround[1] = ls.hemiGround[1];
  out.hemiGround[2] = ls.hemiGround[2];
  out.skyZenith[0] = ls.skyZenith[0];
  out.skyZenith[1] = ls.skyZenith[1];
  out.skyZenith[2] = ls.skyZenith[2];
  out.skyHorizon[0] = ls.skyHorizon[0];
  out.skyHorizon[1] = ls.skyHorizon[1];
  out.skyHorizon[2] = ls.skyHorizon[2];
  out.sunGlow[0] = ls.sunGlow[0];
  out.sunGlow[1] = ls.sunGlow[1];
  out.sunGlow[2] = ls.sunGlow[2];
  out.night = night;

  // Direct light attenuation:
  // - By day: cloud cover, rain and dense fog progressively diffuse and attenuate direct sunlight.
  // - By night: cloud/rain/fog soften moonlight while preserving readable silhouettes (>= 0.18).
  const directDay = Math.max(0.03, (1 - 0.88 * Math.pow(c, 1.3)) * (1 - 0.58 * fog) * (1 - 0.42 * rain));
  const directNight = Math.max(0.18, (1 - 0.52 * c) * (1 - 0.42 * fog) * (1 - 0.25 * rain));
  const direct = directDay + (directNight - directDay) * night;
  out.keyIntensity = ls.keyIntensity * direct;

  // Diffuse ambient fill:
  // - By day: overcast keeps workable fill; heavy rain darkens noticeably; fog lifts pale scatter slightly.
  // - By night: dry low cloud catches subtle city glow (+16%), while rain and fog stay darker/moodier.
  const hemiDay = (0.62 + 0.38 * daylight) * (1 - 0.16 * rain) * (1 + (full ? 0.10 : 0.04) * fog);
  const hemiNight = (1 + (full ? 0.16 : 0.08) * c * (1 - 0.55 * rain)) * (1 - 0.14 * rain) * (1 - 0.10 * fog);
  out.hemiIntensity = ls.hemiIntensity * (hemiDay + (hemiNight - hemiDay) * night);

  // Desaturation & storm darkening of sky and hemisphere colours.
  const gray = Math.min(1, c * 0.92 + fog * 0.65 + rain * 0.25);
  const dark = Math.max(0.28, 1 - 0.34 * c * c - 0.28 * rain - 0.08 * fog * night);

  greyInPlace(out.hemiSky, 1.0 - 0.12 * rain, gray * 0.72);
  greyInPlace(out.hemiGround, 1.0 - 0.15 * rain, gray * 0.55);
  greyInPlace(out.skyZenith, 0.94 * dark, gray);
  greyInPlace(out.skyHorizon, 0.98 * dark, Math.min(1, gray * 0.92));

  if (full) {
    // Cool slate-blue storm tone during rain/heavy-rain daytime.
    const storm = rain * (1 - night * 0.55);
    if (storm > 0.001) {
      mixRGBInPlace(out.keyColor, 0.76, 0.82, 0.92, storm * 0.35);
      mixRGBInPlace(out.hemiSky, 0.44, 0.50, 0.60, storm * 0.42);
      mixRGBInPlace(out.skyZenith, 0.18, 0.22, 0.29, storm * 0.52);
      mixRGBInPlace(out.skyHorizon, 0.36, 0.41, 0.48, storm * 0.48);
    }
    // Pale luminous scatter in daytime fog; hushed deep indigo-grey veil at night.
    if (fog > 0.001) {
      const fogDay = fog * (1 - night);
      const fogNight = fog * night;
      mixRGBInPlace(out.hemiSky, 0.74, 0.78, 0.82, fogDay * 0.55);
      mixRGBInPlace(out.skyHorizon, 0.78, 0.81, 0.84, fogDay * 0.65);
      mixRGBInPlace(out.skyZenith, 0.66, 0.71, 0.76, fogDay * 0.45);
      mixRGBInPlace(out.hemiSky, 0.19, 0.24, 0.36, fogNight * 0.55);
      mixRGBInPlace(out.skyHorizon, 0.13, 0.165, 0.25, fogNight * 0.72);
      mixRGBInPlace(out.skyZenith, 0.065, 0.088, 0.15, fogNight * 0.55);
    }
    // Subtle warm skyglow under dry nocturnal cloud cover.
    const nightBounce = c * night * (1 - 0.5 * rain);
    if (nightBounce > 0.001) {
      mixRGBInPlace(out.hemiSky, 0.22, 0.20, 0.24, nightBounce * 0.35);
      mixRGBInPlace(out.skyHorizon, 0.095, 0.085, 0.11, nightBounce * 0.42);
    }
  }

  // Sun disc & twilight glow attenuated by cloud, rain, and fog.
  const sunClear = Math.max(0, (1 - 0.92 * c) * (1 - 0.75 * fog) * (1 - 0.85 * rain));
  out.sunDisc = ls.sunDisc * sunClear;
  out.horizonGlow = ls.horizonGlow * Math.max(0, (1 - 0.82 * c) * (1 - 0.65 * fog));
  out.sunGlow[0] = ls.sunGlow[0] * direct;
  out.sunGlow[1] = ls.sunGlow[1] * direct;
  out.sunGlow[2] = ls.sunGlow[2] * direct;

  // Shadows soften and weaken under clouds, fog, and rain (never negative, continuous across horizon).
  const shadowWeather = Math.max(0.05, (1 - 0.84 * Math.pow(c, 1.35)) * (1 - 0.68 * fog) * (1 - 0.35 * rain));
  out.shadow = ls.shadow * shadowWeather;
  out.shadowSoftnessScale = Math.min(2.8, ls.shadowSoftnessScale + 0.85 * c + 0.65 * fog + 0.35 * rain);

  // Calibrated IBL responds to weather dimming without flattening night silhouettes.
  const envWeather = (1 - 0.28 * c * c - 0.22 * rain) * (1 - 0.12 * fog * night);
  out.envIntensity = Math.max(0.16, ls.envIntensity * envWeather);

  // Atmospheric fog colour & density: naturally tracks sky horizon and mist visibility.
  out.fogColor[0] = out.skyHorizon[0];
  out.fogColor[1] = out.skyHorizon[1];
  out.fogColor[2] = out.skyHorizon[2];
  const mist = clamp01(1 - vis);
  if (mist > 0.001) {
    // Daytime mist pulls slightly brighter/milky; night mist stays low-luminance blue-grey.
    const mistLift = full ? 1.04 - 0.22 * night - 0.14 * rain : 1.0 - 0.15 * night;
    greyInPlace(out.fogColor, mistLift, mist * (full ? 0.82 : 0.65));
  }
  out.fogDensity = clamp01(fog * 0.85 + rain * 0.32 + c * 0.08);
  out.fogSkyBlend = full ? clamp01(ls.fogSkyBlend + fog * 0.78 + rain * 0.32) : clamp01(fog * 0.55 + rain * 0.2);

  // Camera exposure opens gently under daytime overcast/rain, restrained at night.
  out.exposure = ls.exposure * (1 + (0.12 * c + 0.05 * rain) * (1 - night) - 0.04 * fog * night);
  out.windowsLit = Math.min(1, ls.windowsLit + 0.25 * w.lights * (1 - night));
  out.bloom = ls.bloom + 0.12 * w.lights * rain;
  out.warmth = ls.warmth * (1 - 0.8 * c) * (1 - 0.55 * fog) - (full ? 0.14 * rain * (1 - night) : 0);
  out.lights = Math.max(night, w.lights);
  out.visibility = vis;
  return out;
}

/**
 * Lighting under weather: clouds, rain and fog attenuate direct sunlight and
 * shadows, shift sky and ambient fill, and blend naturally into atmospheric fog.
 */
export function applyWeather(
  ls: LightingState,
  w: WeatherLight,
  tier: WeatherLightingTier = 'full',
): WeatheredLighting {
  return applyWeatherInto(ls, w, createWeatheredLighting(), tier);
}

/** Convenience zero-allocation helper combining day/night + weather evaluation. */
export function evaluateLightingInto(
  hour: number,
  w: WeatherLight,
  scratchBase: LightingState,
  out: WeatheredLighting,
  tier: WeatherLightingTier = 'full',
): WeatheredLighting {
  computeLightingInto(hour, scratchBase);
  return applyWeatherInto(scratchBase, w, out, tier);
}
