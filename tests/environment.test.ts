import { describe, expect, it } from 'vitest';
import { computeLighting, sunDirection, windowsLitAt } from '../src/environment/DayNight';
import { Simulation } from '../src/simulation/Simulation';
import { DEFAULT_CONFIG } from '../src/core/Config';

describe('day/night model', () => {
  it('puts the sun up at noon, down at midnight, rising in the east', () => {
    expect(sunDirection(12).elevation).toBeGreaterThan(50);
    expect(sunDirection(0).elevation).toBeLessThan(-20);
    const morning = sunDirection(8).dir;
    expect(morning[0]).toBeGreaterThan(0); // east = +x
    const evening = sunDirection(17).dir;
    expect(evening[0]).toBeLessThan(0);
    // noon sun is to the south (+z) at a northern latitude
    expect(sunDirection(12).dir[2]).toBeGreaterThan(0);
  });

  it('has sunrise and sunset at plausible hours', () => {
    let rise = -1;
    let set = -1;
    for (let h = 0; h < 24; h += 0.01) {
      const a = sunDirection(h).elevation;
      const b = sunDirection(h + 0.01).elevation;
      if (a < 0 && b >= 0) rise = h;
      if (a >= 0 && b < 0) set = h;
    }
    expect(rise).toBeGreaterThan(4);
    expect(rise).toBeLessThan(6.5);
    expect(set).toBeGreaterThan(17.5);
    expect(set).toBeLessThan(20);
  });

  it('night factor and lighting are continuous over the day', () => {
    expect(computeLighting(12).night).toBe(0);
    expect(computeLighting(0).night).toBe(1);
    let prev = computeLighting(0);
    for (let h = 0.05; h < 24; h += 0.05) {
      const s = computeLighting(h);
      expect(Math.abs(s.night - prev.night)).toBeLessThan(0.1);
      expect(s.keyIntensity).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(s.exposure)).toBe(true);
      prev = s;
    }
  });

  it('lights more windows in the evening than before dawn', () => {
    expect(windowsLitAt(20)).toBeGreaterThan(windowsLitAt(4));
    expect(windowsLitAt(-4)).toBeCloseTo(windowsLitAt(20));
  });
});

describe('long-running simulation', () => {
  it('stays consistent over a simulated week', () => {
    const sim = new Simulation({ ...DEFAULT_CONFIG.sim, startHour: 0, timeScale: 600 });
    let hours = 0;
    let days = 0;
    sim.events.on('hour', () => hours++);
    sim.events.on('day', () => days++);
    const stepsPerDay = (86400 / 600) * 30;
    for (let i = 0; i < stepsPerDay * 7; i++) sim.step();
    expect(days).toBe(7);
    expect(hours).toBe(7 * 24);
    expect(sim.time.dayName).toBe('Monday');
    expect(sim.time.hour).toBeCloseTo(0, 3);
  });
});
