/** Centralised configuration. Every tunable lives here; systems receive slices of it. */

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface CityConfig {
  seed: string;
  blocksX: number;
  blocksZ: number;
  /** Curb-to-curb block size in metres (includes sidewalk). */
  blockSize: number;
  roadWidth: number;
  laneWidth: number;
  lanesPerDirection: number;
  sidewalkWidth: number;
  /** Fraction of eligible blocks turned into parks. */
  parkRatio: number;
  /** Multiplier on building heights. */
  heightScale: number;
}

export interface SimConfig {
  /** Fixed simulation rate in Hz. */
  hz: number;
  maxStepsPerFrame: number;
  /** Game seconds per simulated second at speed 1 (60 → one game minute per real second). */
  timeScale: number;
  startHour: number;
  /** 0 = Monday. */
  startDayOfWeek: number;
}

export interface RenderConfig {
  quality: QualityName;
  fov: number;
  adaptiveResolution: boolean;
  tiltShift: number;
}

export interface AppConfig {
  city: CityConfig;
  sim: SimConfig;
  render: RenderConfig;
}

export const DEFAULT_CONFIG: Readonly<AppConfig> = Object.freeze<AppConfig>({
  city: {
    seed: 'miniature',
    blocksX: 8,
    blocksZ: 8,
    blockSize: 48,
    roadWidth: 10,
    laneWidth: 3.5,
    lanesPerDirection: 1,
    sidewalkWidth: 3,
    parkRatio: 0.1,
    heightScale: 1,
  },
  sim: {
    hz: 30,
    maxStepsPerFrame: 16,
    timeScale: 60,
    startHour: 9.5,
    startDayOfWeek: 0,
  },
  render: {
    quality: 'high',
    fov: 30,
    adaptiveResolution: true,
    tiltShift: 0.55,
  },
});

export function cloneConfig(c: Readonly<AppConfig> = DEFAULT_CONFIG): AppConfig {
  return { city: { ...c.city }, sim: { ...c.sim }, render: { ...c.render } };
}

export const CITY_LIMITS = { minBlocks: 3, maxBlocks: 14 } as const;
