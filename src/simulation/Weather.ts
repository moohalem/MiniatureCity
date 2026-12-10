/**
 * Weather kinds and the conditions each one drives towards. Pure data (no
 * Three.js); `Environment` eases the live state toward these targets.
 */
export type Weather = 'clear' | 'cloudy' | 'overcast' | 'light-rain' | 'rain' | 'heavy-rain' | 'fog';
export const WEATHER_KINDS: readonly Weather[] = ['clear', 'cloudy', 'overcast', 'light-rain', 'rain', 'heavy-rain', 'fog'];

/** 'auto' follows a seeded weather schedule; anything else holds that weather. */
export type WeatherMode = 'auto' | Weather;

export const WEATHER_LABEL: Record<Weather, string> = {
  clear: 'Clear',
  cloudy: 'Partly cloudy',
  overcast: 'Overcast',
  'light-rain': 'Light rain',
  rain: 'Rain',
  'heavy-rain': 'Heavy rain',
  fog: 'Fog',
};

export interface WeatherTargets {
  /** Cloud cover 0..1. */
  cloud: number;
  /** Rain intensity 0..1 (1 ≈ a downpour). */
  rain: number;
  /** Ground fog / mist 0..1. */
  fog: number;
  /** Wind 0..1 (slants the rain, sways trees). */
  wind: number;
}

export const WEATHER_TARGETS: Record<Weather, WeatherTargets> = {
  clear: { cloud: 0.05, rain: 0, fog: 0, wind: 0.15 },
  cloudy: { cloud: 0.45, rain: 0, fog: 0, wind: 0.3 },
  overcast: { cloud: 0.85, rain: 0, fog: 0.12, wind: 0.3 },
  'light-rain': { cloud: 0.8, rain: 0.3, fog: 0.15, wind: 0.25 },
  rain: { cloud: 0.92, rain: 0.62, fog: 0.22, wind: 0.45 },
  'heavy-rain': { cloud: 1, rain: 1, fog: 0.35, wind: 0.75 },
  fog: { cloud: 0.6, rain: 0, fog: 0.9, wind: 0.05 },
};
