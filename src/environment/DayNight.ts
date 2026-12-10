/**
 * Pure day/night model: game hour → sun position and an art-directed lighting
 * state. No Three.js dependency, so it is unit-testable.
 */

export type RGB = [number, number, number];

export interface LightingState {
  hour: number;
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
  /** 0 = full day, 1 = full night. */
  night: number;
  /** Fraction of windows lit (only visible after dark). */
  windowsLit: number;
  exposure: number;
  bloom: number;
}

const D2R = Math.PI / 180;
const LAT = 42 * D2R;
const DECL = 14 * D2R;

/** Sun direction for an hour of the day at a mid-latitude in late spring. */
export function sunDirection(hour: number): { dir: [number, number, number]; elevation: number } {
  const H = (hour - 12) * 15 * D2R;
  const sinEl = Math.sin(LAT) * Math.sin(DECL) + Math.cos(LAT) * Math.cos(DECL) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(-Math.sin(H), Math.tan(DECL) * Math.cos(LAT) - Math.sin(LAT) * Math.cos(H));
  const ce = Math.cos(el);
  // azimuth measured from north towards east; east = +x, north = −z
  return { dir: [Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce], elevation: el / D2R };
}

type Key<T> = [number, T];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function sample(tab: Key<number>[], x: number): number {
  const first = tab[0] as Key<number>;
  if (x <= first[0]) return first[1];
  for (let i = 1; i < tab.length; i++) {
    const b = tab[i] as Key<number>;
    if (x <= b[0]) {
      const a = tab[i - 1] as Key<number>;
      return lerp(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
    }
  }
  return (tab[tab.length - 1] as Key<number>)[1];
}

function sampleRGB(tab: Key<RGB>[], x: number): RGB {
  return [0, 1, 2].map((k) => sample(tab.map(([e, c]) => [e, c[k] as number] as Key<number>), x)) as RGB;
}

// Keyframes by sun elevation in degrees.
const SUN_COLOR: Key<RGB>[] = [
  [-4, [1.0, 0.42, 0.2]],
  [2, [1.0, 0.55, 0.28]],
  [8, [1.0, 0.75, 0.5]],
  [20, [1.0, 0.92, 0.8]],
  [45, [1.0, 0.98, 0.94]],
];
const SUN_INT: Key<number>[] = [
  [-2, 0],
  [2, 0.9],
  [10, 2.2],
  [30, 3.0],
  [60, 3.3],
];
const ZENITH: Key<RGB>[] = [
  [-18, [0.02, 0.03, 0.07]],
  [-8, [0.06, 0.08, 0.2]],
  [-2, [0.2, 0.25, 0.45]],
  [6, [0.34, 0.5, 0.78]],
  [25, [0.3, 0.55, 0.88]],
];
const HORIZON: Key<RGB>[] = [
  [-18, [0.04, 0.05, 0.1]],
  [-8, [0.16, 0.14, 0.26]],
  [-2, [0.85, 0.45, 0.32]],
  [4, [0.98, 0.7, 0.45]],
  [12, [0.8, 0.82, 0.85]],
  [30, [0.72, 0.82, 0.92]],
];
const HEMI_SKY: Key<RGB>[] = [
  [-14, [0.14, 0.18, 0.36]],
  [-4, [0.35, 0.33, 0.5]],
  [4, [0.7, 0.62, 0.62]],
  [20, [0.62, 0.72, 0.9]],
];
const HEMI_GROUND: Key<RGB>[] = [
  [-14, [0.05, 0.05, 0.07]],
  [0, [0.3, 0.22, 0.18]],
  [20, [0.42, 0.38, 0.3]],
];
const HEMI_INT: Key<number>[] = [
  [-14, 0.46],
  [-4, 0.5],
  [6, 0.9],
  [30, 1.15],
];
const EXPOSURE: Key<number>[] = [
  [-14, 1.05],
  [-2, 1.0],
  [10, 0.88],
  [40, 0.82],
];

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Fraction of windows with lights on at a given hour. */
export function windowsLitAt(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const tab: Key<number>[] = [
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
  return sample(tab, h);
}

export function computeLighting(hour: number): LightingState {
  const { dir, elevation: e } = sunDirection(hour);
  const night = smoothstep(3, -9, e);
  const sunI = sample(SUN_INT, e);
  // Moon: fixed high in the south-west sky, fading in as the sun sets.
  const moonDir: [number, number, number] = normalize([-0.45, 0.78, 0.42]);
  const moonI = 0.55 * smoothstep(-1, -10, e);
  const useSun = e > -1;
  return {
    hour,
    sunDir: dir,
    sunElevationDeg: e,
    keyDir: useSun ? dir : moonDir,
    keyColor: useSun ? sampleRGB(SUN_COLOR, e) : [0.62, 0.72, 1.0],
    keyIntensity: useSun ? sunI : moonI,
    hemiSky: sampleRGB(HEMI_SKY, e),
    hemiGround: sampleRGB(HEMI_GROUND, e),
    hemiIntensity: sample(HEMI_INT, e),
    skyZenith: sampleRGB(ZENITH, e),
    skyHorizon: sampleRGB(HORIZON, e),
    sunGlow: e > -6 ? sampleRGB(SUN_COLOR, e) : [0, 0, 0],
    night,
    windowsLit: windowsLitAt(hour),
    exposure: sample(EXPOSURE, e),
    bloom: 0.1 + 0.4 * night,
  };
}

function normalize(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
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
  /** Shadow strength 0..1 (overcast skies wash shadows out). */
  shadow: number;
  /** Artificial lights 0..1 (street, vehicle and window lights). */
  lights: number;
  visibility: number;
}

function mixRGB(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function grey(c: RGB, k: number, amount: number): RGB {
  const m = (c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15) * k;
  return [c[0] + (m - c[0]) * amount, c[1] + (m - c[1]) * amount, c[2] + (m - c[2]) * amount];
}

/**
 * Lighting under weather: clouds take the direct sun away first (and soften
 * shadows), the sky greys out and darkens, the diffuse sky fill holds up better
 * than the sun, and exposure opens slightly as a camera would.
 */
export function applyWeather(ls: LightingState, w: WeatherLight): WeatheredLighting {
  const c = w.cloud;
  // by day clouds take the sun away; at night the moonlit key stays partly on so the city still reads
  const directDay = Math.max(0.04, 1 - 0.92 * Math.pow(c, 1.25)) * (1 - 0.3 * w.fog);
  const direct = directDay + (Math.max(directDay, 0.55) - directDay) * ls.night;
  const sky = 0.55 + 0.45 * w.daylight;
  const gray = Math.min(1, c * 0.95 + w.fog * 0.4);
  const dark = 1 - 0.38 * c * c - 0.12 * w.rain;
  return {
    ...ls,
    keyIntensity: ls.keyIntensity * direct,
    // at night low cloud reflects the city's light back down: a warm, brighter sky fill
    hemiIntensity: ls.hemiIntensity * (sky * (1 + 0.25 * c * (1 - ls.night)) * (1 - ls.night) + (1 + 1.1 * c) * ls.night),
    hemiSky: mixRGB(grey(ls.hemiSky, 1.05, gray * 0.7), [0.5, 0.4, 0.34], c * ls.night * 0.55),
    skyZenith: grey(ls.skyZenith, 0.95 * dark, gray),
    skyHorizon: mixRGB(grey(ls.skyHorizon, 1.0 * dark, gray * 0.9), [0.2, 0.15, 0.13], c * ls.night * 0.6),
    sunGlow: [ls.sunGlow[0] * direct, ls.sunGlow[1] * direct, ls.sunGlow[2] * direct],
    exposure: ls.exposure * (1 + 0.16 * c * (1 - ls.night)),
    windowsLit: Math.min(1, ls.windowsLit + 0.25 * w.lights * (1 - ls.night)),
    bloom: ls.bloom + 0.15 * w.lights * w.rain,
    shadow: 1 - 0.85 * Math.pow(c, 1.4),
    lights: Math.max(ls.night, w.lights),
    visibility: w.visibility,
  };
}
