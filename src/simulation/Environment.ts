/**
 * Environmental simulation: weather, surface water and lighting conditions as
 * plain numbers, advanced on the fixed simulation step in game time. No
 * Three.js; the renderer and the traffic/pedestrian systems read `state`.
 *
 * - Weather eases toward the targets of the current kind (clouds first, rain
 *   follows once the sky has closed in, rain stops before the clouds break).
 * - In 'auto' mode the kind is a pure function of the seed and game time
 *   (3-hour slots, weighted by season-neutral climate odds), so a seed always
 *   has the same weather and time jumps stay consistent.
 * - Wetness rises with rain and dries with sun and wind; puddles fill more
 *   slowly and last longer.
 * - `lights` is when street, vehicle and window lights come on: after dusk, or
 *   earlier under heavy cloud, rain and fog.
 */
import { hashInt, hashString } from '../core/Random';
import { sunDirection } from '../environment/DayNight';
import type { Weather, WeatherMode, WeatherTargets } from './Weather';
import { WEATHER_KINDS, WEATHER_TARGETS } from './Weather';

export interface EnvironmentState {
  /** The weather currently being moved toward. */
  weather: Weather;
  cloud: number;
  rain: number;
  fog: number;
  wind: number;
  /** Surface film of water 0..1 (darkens, makes surfaces glossy). */
  wetness: number;
  /** Standing water 0..1 (how far puddles have spread). */
  puddles: number;
  /** Share of clear-sky daylight that reaches the ground, 0..1. */
  daylight: number;
  /** Visibility 0..1 (1 = clear air). */
  visibility: number;
  /** Artificial lights on, 0..1. */
  lights: number;
  sunElevation: number;
}

/** Climate odds for the automatic schedule. */
const AUTO_ODDS: [Weather, number][] = [
  ['clear', 0.3],
  ['cloudy', 0.24],
  ['overcast', 0.14],
  ['light-rain', 0.12],
  ['rain', 0.09],
  ['heavy-rain', 0.05],
  ['fog', 0.06],
];
const AUTO_SLOT_HOURS = 3;

/** Seconds of game time for a full change of each quantity (rates per game second). */
const RATE = {
  cloud: 1 / (40 * 60),
  rain: 1 / (30 * 60),
  fog: 1 / (45 * 60),
  wind: 1 / (20 * 60),
};

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function approach(v: number, target: number, maxStep: number): number {
  return v < target ? Math.min(target, v + maxStep) : Math.max(target, v - maxStep);
}

export class Environment {
  mode: WeatherMode = 'auto';
  readonly state: EnvironmentState;
  private readonly seed: number;

  constructor(seed: string | number, hour = 12, mode: WeatherMode = 'auto', day = 0) {
    this.seed = typeof seed === 'string' ? hashString(seed) : seed >>> 0;
    this.mode = mode;
    const w = this.weatherAt(day * 24 + hour);
    const t = WEATHER_TARGETS[w];
    const wet = Math.min(1, t.rain * 2);
    this.state = {
      weather: w,
      cloud: t.cloud,
      rain: t.rain,
      fog: t.fog,
      wind: t.wind,
      wetness: wet,
      puddles: Math.min(1, t.rain * 1.3),
      daylight: 1,
      visibility: 1,
      lights: 0,
      sunElevation: 0,
    };
    this.derive(hour);
  }

  /** Weather kind at an absolute game hour (days × 24 + hour). */
  weatherAt(absHour: number): Weather {
    if (this.mode !== 'auto') return this.mode;
    return autoWeather(this.seed, absHour);
  }

  /** Jump straight to the current target (no transition), e.g. after a time skip. */
  settle(absHour: number): void {
    const s = this.state;
    s.weather = this.weatherAt(absHour);
    const t = WEATHER_TARGETS[s.weather];
    s.cloud = t.cloud;
    s.rain = t.rain;
    s.fog = t.fog;
    s.wind = t.wind;
    s.wetness = Math.max(s.wetness, Math.min(1, t.rain * 2));
    s.puddles = Math.max(s.puddles, Math.min(1, t.rain * 1.3));
    this.derive(absHour % 24);
  }

  /**
   * Advance by `gameDt` game seconds. `absHour` is the game time after the step
   * (days × 24 + hour).
   */
  step(gameDt: number, absHour: number): void {
    const s = this.state;
    s.weather = this.weatherAt(absHour);
    const t: WeatherTargets = WEATHER_TARGETS[s.weather];
    s.cloud = approach(s.cloud, t.cloud, RATE.cloud * gameDt);
    // rain needs a closed sky; it eases off before the clouds break up
    const rainCap = Math.max(0, (s.cloud - 0.55) / 0.45);
    s.rain = approach(s.rain, Math.min(t.rain, rainCap * 1.05), RATE.rain * gameDt);
    s.fog = approach(s.fog, t.fog, RATE.fog * gameDt);
    s.wind = approach(s.wind, t.wind, RATE.wind * gameDt);
    const hour = ((absHour % 24) + 24) % 24;
    const sun = Math.max(0, Math.sin((sunDirection(hour).elevation * Math.PI) / 180));
    // surface water: wets within minutes in rain, dries over an hour or two
    const hrs = gameDt / 3600;
    const dry = (0.35 + 1.2 * sun * (1 - s.cloud) + 0.4 * s.wind) * (1 - s.rain);
    s.wetness = Math.max(0, Math.min(1, s.wetness + hrs * (s.rain * 6 * (1 - s.wetness) - dry * s.wetness * (s.wetness > 0.02 ? 1 : 4))));
    const fill = s.rain > 0.15 ? (s.rain - 0.1) * 1.6 * (1 - s.puddles) : 0;
    s.puddles = Math.max(0, Math.min(1, s.puddles + hrs * (fill - dry * 0.12 * (1 - s.rain))));
    this.derive(hour);
  }

  private derive(hour: number): void {
    const s = this.state;
    const el = sunDirection(((hour % 24) + 24) % 24).elevation;
    s.sunElevation = el;
    s.daylight = Math.max(0.12, 1 - 0.72 * s.cloud ** 1.5 - 0.15 * s.rain - 0.2 * s.fog);
    s.visibility = Math.max(0.15, 1 - 0.7 * s.fog - 0.35 * s.rain);
    const dusk = smooth(6, -4, el);
    const gloom = smooth(0.35, 0.85, 1 - s.daylight) * smooth(-2, 12, el) * 0.9;
    s.lights = Math.min(1, Math.max(dusk, gloom, (1 - s.visibility) * 0.8 * (el > -4 ? 1 : 0)));
  }
}

/** Deterministic automatic weather: a seeded pick per slot, with a soft bias toward the previous slot. */
export function autoWeather(seed: number, absHour: number): Weather {
  // the first morning is always fair, so a fresh city opens in sunshine
  if (absHour >= 0 && absHour < 12) return absHour < 6 ? 'cloudy' : 'clear';
  const slot = Math.floor(absHour / AUTO_SLOT_HOURS);
  const pick = (k: number): Weather => {
    const r = hashInt(seed ^ hashInt(k * 2654435761)) / 4294967296;
    let acc = 0;
    for (const [w, p] of AUTO_ODDS) {
      acc += p;
      if (r < acc) return w;
    }
    return 'clear';
  };
  // persistence: half the time the weather carries over from the previous slot
  const stay = hashInt(seed ^ hashInt(slot * 40503 + 7)) / 4294967296 < 0.45;
  return stay ? pick(slot - 1) : pick(slot);
}

export { WEATHER_KINDS };
