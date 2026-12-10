import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  applyWeather,
  computeLighting,
  createLightingState,
  createWeatheredLighting,
  evaluateLightingInto,
  sunDirection,
  timeOfDayPhase,
} from '../src/environment/DayNight';
import type { RGB, TimeOfDayPhase, WeatheredLighting } from '../src/environment/DayNight';
import { Environment, WEATHER_KINDS } from '../src/simulation/Environment';
import type { Weather } from '../src/simulation/Weather';
import { QUALITY_PRESETS } from '../src/renderer/QualitySettings';
import { Lighting } from '../src/renderer/Lighting';
import { fitShadowCamera, shadowBiasFor } from '../src/renderer/Shadows';
import { Atmosphere } from '../src/environment/Atmosphere';

function assertFiniteRGB(c: RGB, label: string): void {
  for (let i = 0; i < 3; i++) {
    const v = c[i]!;
    expect(Number.isFinite(v), `${label}[${i}] finite`).toBe(true);
    expect(v, `${label}[${i}] >= 0`).toBeGreaterThanOrEqual(0);
    expect(v, `${label}[${i}] <= 1.5`).toBeLessThanOrEqual(1.5);
  }
}

function assertValidWeatheredLighting(s: WeatheredLighting): void {
  expect(Number.isFinite(s.hour)).toBe(true);
  expect(Number.isFinite(s.sunElevationDeg)).toBe(true);
  expect(Math.hypot(s.sunDir[0], s.sunDir[1], s.sunDir[2])).toBeCloseTo(1, 5);
  expect(Math.hypot(s.keyDir[0], s.keyDir[1], s.keyDir[2])).toBeCloseTo(1, 5);
  assertFiniteRGB(s.keyColor, 'keyColor');
  assertFiniteRGB(s.hemiSky, 'hemiSky');
  assertFiniteRGB(s.hemiGround, 'hemiGround');
  assertFiniteRGB(s.skyZenith, 'skyZenith');
  assertFiniteRGB(s.skyHorizon, 'skyHorizon');
  assertFiniteRGB(s.sunGlow, 'sunGlow');
  assertFiniteRGB(s.fogColor, 'fogColor');
  expect(s.keyIntensity).toBeGreaterThanOrEqual(0);
  expect(s.hemiIntensity).toBeGreaterThan(0);
  expect(s.night).toBeGreaterThanOrEqual(0);
  expect(s.night).toBeLessThanOrEqual(1);
  expect(s.shadow).toBeGreaterThanOrEqual(0);
  expect(s.shadow).toBeLessThanOrEqual(1);
  expect(s.shadowSoftnessScale).toBeGreaterThanOrEqual(1);
  expect(s.sunDisc).toBeGreaterThanOrEqual(0);
  expect(s.sunDisc).toBeLessThanOrEqual(1);
  expect(s.horizonGlow).toBeGreaterThanOrEqual(0);
  expect(s.horizonGlow).toBeLessThanOrEqual(1);
  expect(s.envIntensity).toBeGreaterThan(0);
  expect(s.exposure).toBeGreaterThan(0);
  expect(s.bloom).toBeGreaterThanOrEqual(0);
  expect(s.lights).toBeGreaterThanOrEqual(0);
  expect(s.lights).toBeLessThanOrEqual(1);
  expect(s.visibility).toBeGreaterThan(0);
  expect(s.visibility).toBeLessThanOrEqual(1);
  expect(s.fogDensity).toBeGreaterThanOrEqual(0);
  expect(s.fogDensity).toBeLessThanOrEqual(1);
  expect(s.fogSkyBlend).toBeGreaterThanOrEqual(0);
  expect(s.fogSkyBlend).toBeLessThanOrEqual(1);
  expect(Number.isFinite(s.warmth)).toBe(true);
}

describe('Phase 7A · continuous sun & time-of-day model', () => {
  it('moves the sun continuously across 24 hours with smooth midnight wrap', () => {
    const dt = 0.02;
    let prev = sunDirection(0);
    for (let h = dt; h <= 24; h += dt) {
      const cur = sunDirection(h);
      const len = Math.hypot(cur.dir[0], cur.dir[1], cur.dir[2]);
      expect(len).toBeCloseTo(1, 6);
      const dot = prev.dir[0] * cur.dir[0] + prev.dir[1] * cur.dir[1] + prev.dir[2] * cur.dir[2];
      expect(dot).toBeGreaterThan(0.9999);
      expect(Math.abs(cur.elevation - prev.elevation)).toBeLessThan(0.35);
      prev = cur;
    }
    const end = sunDirection(24);
    const start = sunDirection(0);
    expect(end.elevation).toBeCloseTo(start.elevation, 6);
    expect(end.dir[0]).toBeCloseTo(start.dir[0], 6);
    expect(end.dir[1]).toBeCloseTo(start.dir[1], 6);
    expect(end.dir[2]).toBeCloseTo(start.dir[2], 6);
  });

  it('reaches all 9 time-of-day phases cleanly and puts the sun below horizon at night', () => {
    const seen = new Set<TimeOfDayPhase>();
    for (let h = 0; h < 24; h += 0.05) {
      const s = computeLighting(h);
      seen.add(s.phase);
      expect(s.phase).toBe(timeOfDayPhase(h, s.sunElevationDeg));
    }
    const required: TimeOfDayPhase[] = [
      'pre-dawn',
      'sunrise',
      'morning',
      'midday',
      'afternoon',
      'golden-hour',
      'sunset',
      'dusk',
      'night',
    ];
    for (const p of required) expect(seen.has(p), `phase "${p}" visited`).toBe(true);

    // Night sun is well below the horizon; midday sun is high above it.
    expect(computeLighting(0).sunDir[1]).toBeLessThan(-0.3);
    expect(computeLighting(23).sunDir[1]).toBeLessThan(-0.3);
    expect(computeLighting(12).sunDir[1]).toBeGreaterThan(0.8);
  });

  it('transitions continuously with zero discontinuities across sunrise, sunset, and midnight', () => {
    const step = 0.01; // 36 game seconds
    let prev = computeLighting(0);
    for (let h = step; h <= 24; h += step) {
      const cur = computeLighting(h);
      // Effective directional radiance (keyColor * keyIntensity) must never pop across sun↔moon crossover.
      for (let c = 0; c < 3; c++) {
        const dKey = Math.abs(cur.keyColor[c]! * cur.keyIntensity - prev.keyColor[c]! * prev.keyIntensity);
        expect(dKey, `key radiance jump at h=${h.toFixed(2)}`).toBeLessThan(0.06);
        const dGlow = Math.abs(cur.sunGlow[c]! - prev.sunGlow[c]!);
        expect(dGlow, `sunGlow jump at h=${h.toFixed(2)}`).toBeLessThan(0.05);
        const dZen = Math.abs(cur.skyZenith[c]! - prev.skyZenith[c]!);
        expect(dZen, `skyZenith jump at h=${h.toFixed(2)}`).toBeLessThan(0.04);
        const dHor = Math.abs(cur.skyHorizon[c]! - prev.skyHorizon[c]!);
        expect(dHor, `skyHorizon jump at h=${h.toFixed(2)}`).toBeLessThan(0.06);
      }
      expect(Math.abs(cur.shadow - prev.shadow), `shadow jump at h=${h.toFixed(2)}`).toBeLessThan(0.04);
      expect(Math.abs(cur.hemiIntensity - prev.hemiIntensity)).toBeLessThan(0.03);
      expect(Math.abs(cur.sunDisc - prev.sunDisc)).toBeLessThan(0.08);
      expect(Math.abs(cur.horizonGlow - prev.horizonGlow)).toBeLessThan(0.06);
      expect(Math.abs(cur.exposure - prev.exposure)).toBeLessThan(0.02);
      prev = cur;
    }

    // Verify exact handover deadband: when sun crosses -1.75°, both intensity and shadow are 0.
    const handoverHours: number[] = [];
    for (let h = 0; h < 24; h += 0.005) {
      const el = sunDirection(h).elevation;
      if (el >= -1.95 && el <= -1.55) handoverHours.push(h);
    }
    expect(handoverHours.length).toBeGreaterThan(2);
    for (const h of handoverHours) {
      const s = computeLighting(h);
      expect(s.keyIntensity).toBe(0);
      expect(s.shadow).toBe(0);
    }
  });

  it('gives daytime, golden hour, and nighttime distinct visual identities', () => {
    const midday = computeLighting(12.5);
    const golden = computeLighting(18.2);
    const night = computeLighting(0);

    // Golden hour: warmer sunlight (lower blue/red ratio), lower sun, warmer grade than midday.
    const middayBR = midday.keyColor[2] / midday.keyColor[0];
    const goldenBR = golden.keyColor[2] / golden.keyColor[0];
    expect(goldenBR).toBeLessThan(middayBR * 0.7);
    expect(golden.sunElevationDeg).toBeLessThan(15);
    expect(golden.sunElevationDeg).toBeGreaterThan(3);
    expect(golden.warmth).toBeGreaterThan(midday.warmth + 0.2);

    // Nighttime: much darker sky & ambient, cool blue moonlight, lower IBL, still readable (> 0).
    expect(night.skyZenith[2]).toBeLessThan(midday.skyZenith[2] * 0.25);
    expect(night.hemiIntensity).toBeLessThan(midday.hemiIntensity * 0.65);
    expect(night.hemiIntensity).toBeGreaterThan(0.25);
    expect(night.keyIntensity).toBeLessThan(midday.keyIntensity * 0.25);
    expect(night.keyIntensity).toBeGreaterThan(0.25);
    expect(night.keyColor[2]).toBeGreaterThan(night.keyColor[0]); // cool moonlight vs warm daylight
    expect(night.envIntensity).toBeLessThan(midday.envIntensity * 0.55);
    expect(midday.bloom).toBeLessThan(0.12); // restrained daylight bloom
  });
});

describe('Phase 7A · weather integration & allocation-free evaluation', () => {
  it('stays finite and within valid bounds across all hours, weathers, and tiers', () => {
    const hours = [-4, 0, 4.3, 5.2, 8.5, 12.5, 16, 18.2, 19.1, 20.2, 23.5, 24, 36.7];
    const scratchBase = createLightingState();
    const scratchOut = createWeatheredLighting();

    for (const w of WEATHER_KINDS) {
      for (const h of hours) {
        const env = new Environment('phase7a-test', ((h % 24) + 24) % 24, w).state;
        for (const tier of ['basic', 'full'] as const) {
          const direct = applyWeather(computeLighting(h), env, tier);
          const pooled = evaluateLightingInto(h, env, scratchBase, scratchOut, tier);
          assertValidWeatheredLighting(direct);
          assertValidWeatheredLighting(pooled);
          expect(pooled).toEqual(direct);
        }
      }
    }
  });

  it('differentiates clear, cloudy, overcast, rain, heavy-rain, and fog by day and night', () => {
    const at = (w: Weather, hour: number) => {
      const env = new Environment('wx-diff', hour, w).state;
      return applyWeather(computeLighting(hour), env, 'full');
    };

    const clearDay = at('clear', 13);
    const cloudyDay = at('cloudy', 13);
    const overcastDay = at('overcast', 13);
    const rainDay = at('rain', 13);
    const heavyDay = at('heavy-rain', 13);
    const fogDay = at('fog', 9);

    // Progressive direct light and shadow attenuation across worsening daytime weather.
    expect(cloudyDay.keyIntensity).toBeLessThan(clearDay.keyIntensity);
    expect(overcastDay.keyIntensity).toBeLessThan(cloudyDay.keyIntensity * 0.6);
    expect(rainDay.keyIntensity).toBeLessThan(overcastDay.keyIntensity);
    expect(heavyDay.keyIntensity).toBeLessThan(rainDay.keyIntensity);

    expect(overcastDay.shadow).toBeLessThan(clearDay.shadow * 0.45);
    expect(heavyDay.shadow).toBeLessThan(overcastDay.shadow * 0.6);
    expect(fogDay.shadow).toBeLessThan(at('clear', 9).shadow * 0.4);
    expect(fogDay.fogDensity).toBeGreaterThan(clearDay.fogDensity + 0.6);
    expect(fogDay.fogSkyBlend).toBeGreaterThan(0.6);

    // Heavy rain daytime sky is darker than dry overcast.
    const luma = (c: RGB) => c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15;
    expect(luma(heavyDay.skyZenith)).toBeLessThan(luma(overcastDay.skyZenith));

    // Rainy/foggy night remains darker/moodier than clear night (never turns into bright daytime).
    const clearNight = at('clear', 23);
    const rainNight = at('rain', 23);
    const fogNight = at('fog', 23);
    expect(rainNight.keyIntensity).toBeLessThan(clearNight.keyIntensity);
    expect(rainNight.hemiIntensity).toBeLessThanOrEqual(clearNight.hemiIntensity * 1.05);
    expect(fogNight.hemiIntensity).toBeLessThan(clearNight.hemiIntensity);
    expect(fogNight.fogDensity).toBeGreaterThan(0.7);
    expect(luma(fogNight.fogColor)).toBeLessThan(0.2);
  });
});

describe('Phase 7A · Lighting controller, shadows, and quality presets', () => {
  it('configures Low, Medium, High, and Ultra quality presets consistently', () => {
    const low = QUALITY_PRESETS.low;
    const med = QUALITY_PRESETS.medium;
    const high = QUALITY_PRESETS.high;
    const ultra = QUALITY_PRESETS.ultra;

    expect(low.weatherLighting).toBe('basic');
    expect(med.weatherLighting).toBe('full');
    expect(high.weatherLighting).toBe('full');
    expect(ultra.weatherLighting).toBe('full');

    expect(low.atmosphereQuality).toBe('reduced');
    expect(med.atmosphereQuality).toBe('standard');
    expect(high.atmosphereQuality).toBe('enhanced');
    expect(ultra.atmosphereQuality).toBe('enhanced');

    expect(low.shadowMapSize).toBeLessThan(med.shadowMapSize);
    expect(med.shadowMapSize).toBeLessThan(high.shadowMapSize);
    expect(low.softShadows).toBe(false);
    expect(med.softShadows).toBe(true);
    expect(high.softShadows).toBe(true);
  });

  it('applies lighting, texel-snapped shadows, and preset switches mid-transition cleanly', () => {
    const lighting = new Lighting();
    const atmo = new Atmosphere();
    const bounds = { x0: -250, z0: -250, x1: 250, z1: 250 };
    lighting.setCityBounds(bounds, 90);
    lighting.margin = 40;

    const env = new Environment('preset-switch', 18.5, 'cloudy').state;
    const camPos = new THREE.Vector3(200, 180, 200);

    for (const q of ['low', 'medium', 'high', 'ultra'] as const) {
      const preset = QUALITY_PRESETS[q];
      lighting.setQuality(preset, preset.shadows);
      atmo.setQuality(preset.atmosphereQuality, preset.envRefreshHours);

      const st = lighting.evaluate(18.5, env);
      lighting.apply(st);
      atmo.cloud = env.cloud;
      atmo.visibility = env.visibility;
      atmo.update(st, camPos, 320, 12.5);

      const cfg = lighting.shadowConfig;
      expect(cfg.mapSize).toBe(preset.shadowMapSize);
      expect(cfg.soft).toBe(preset.softShadows);
      expect(cfg.enabled).toBe(true);
      expect(Number.isFinite(cfg.metresPerTexel) && cfg.metresPerTexel > 0).toBe(true);
      expect(cfg.bias).toBeLessThan(0);
      expect(cfg.normalBias).toBeGreaterThanOrEqual(0.18);
      expect(cfg.normalBias).toBeLessThanOrEqual(0.55);
      expect(preset.softShadows ? cfg.radius >= 1.5 : cfg.radius === 1).toBe(true);
      expect(atmo.atmosphereQuality).toBe(preset.atmosphereQuality);
      expect(Number.isFinite(atmo.fog.near) && atmo.fog.near > 0).toBe(true);
      expect(atmo.fog.far).toBeGreaterThan(atmo.fog.near);
    }

    atmo.dispose();
  });

  it('produces valid shadow frustums and bounded biases across elevations', () => {
    const light = new THREE.DirectionalLight();
    light.shadow.mapSize.set(2048, 2048);
    const bounds = { x0: -240, z0: -240, x1: 240, z1: 240 };

    for (const h of [6, 12, 18.5, 23]) {
      const st = computeLighting(h);
      const mpt = fitShadowCamera(light, st.keyDir, bounds, 95, -7, true);
      const cam = light.shadow.camera;
      expect(Number.isFinite(mpt) && mpt > 0).toBe(true);
      expect(cam.right).toBeGreaterThan(cam.left);
      expect(cam.top).toBeGreaterThan(cam.bottom);
      expect(cam.far).toBeGreaterThan(cam.near);
      expect(cam.near).toBeGreaterThanOrEqual(0.5);

      const { bias, normalBias } = shadowBiasFor(mpt, st.keyDir[1]);
      expect(bias).toBeLessThan(0);
      expect(normalBias).toBeGreaterThanOrEqual(0.18);
      expect(normalBias).toBeLessThanOrEqual(0.55);
    }
  });
});
