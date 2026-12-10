import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/core/Config';
import { Simulation } from '../src/simulation/Simulation';
import { Environment, autoWeather } from '../src/simulation/Environment';
import { WEATHER_KINDS, WEATHER_TARGETS } from '../src/simulation/Weather';
import type { Weather } from '../src/simulation/Weather';
import { applyWeather, computeLighting } from '../src/environment/DayNight';
import { generateCity } from '../src/world/CityGenerator';
import { TrafficSystem, drivingConditions, trafficDemand } from '../src/simulation/traffic/TrafficSystem';
import { PedestrianSystem, pedestrianDemand, rainDemand, umbrellaShare } from '../src/simulation/pedestrians/PedestrianSystem';
import { hashString } from '../src/core/Random';

const HOUR = 3600;

/** Step an environment through `hours` of game time in 1-minute steps, recording each step. */
function run(env: Environment, fromAbsHour: number, hours: number, every = 60) {
  const out: { t: number; cloud: number; rain: number; wet: number; puddles: number }[] = [];
  let t = fromAbsHour;
  for (let i = 0; i < (hours * HOUR) / every; i++) {
    t += every / HOUR;
    env.step(every, t);
    const s = env.state;
    out.push({ t, cloud: s.cloud, rain: s.rain, wet: s.wetness, puddles: s.puddles });
  }
  return out;
}

describe('time progression', () => {
  it('advances the game clock at the time scale and rolls over days into the weekend', () => {
    const cfg = cloneConfig().sim;
    const sim = new Simulation({ ...cfg, startHour: 23.5, startDayOfWeek: 4 });
    // 30 real seconds at 60× = 30 game minutes
    for (let i = 0; i < 30 * cfg.hz; i++) sim.step();
    expect(sim.time.hour).toBeCloseTo(0, 3);
    expect(sim.time.dayName).toBe('Saturday');
    expect(sim.time.dayType).toBe('weekend');
    // a shorter day: double the time scale, double the rate
    sim.time.timeScale = 120;
    const h0 = sim.absHour;
    for (let i = 0; i < 30 * cfg.hz; i++) sim.step();
    expect(sim.absHour - h0).toBeCloseTo(1, 3);
  });

  it('emits hour and day events exactly once each', () => {
    const cfg = cloneConfig().sim;
    const sim = new Simulation({ ...cfg, startHour: 22, startDayOfWeek: 0 });
    let hours = 0;
    let days = 0;
    sim.events.on('hour', () => hours++);
    sim.events.on('day', () => days++);
    // 4 game hours
    for (let i = 0; i < (4 * HOUR * cfg.hz) / cfg.timeScale; i++) sim.step();
    expect(hours).toBe(4);
    expect(days).toBe(1);
  });

  it('jumps the weather to the new time when the clock is set', () => {
    const sim = new Simulation(cloneConfig().sim);
    sim.reseedEnvironment('jump');
    sim.setWeatherMode('auto');
    sim.setHour(15);
    expect(sim.environment.state.weather).toBe(sim.environment.weatherAt(sim.absHour));
  });
});

describe('schedules', () => {
  it('has weekday morning and evening rush hours, and a later, flatter weekend', () => {
    for (const f of [trafficDemand, pedestrianDemand]) {
      expect(f(8, false)).toBeGreaterThan(f(11, false) * 0.9);
      expect(f(8, false)).toBeGreaterThan(f(3, false) * 4);
      expect(f(17.8, false)).toBeGreaterThan(f(15, false) * 0.9);
      expect(f(8, true)).toBeLessThan(f(8, false));
    }
    expect(trafficDemand(8, false)).toBeGreaterThan(trafficDemand(10.5, false));
  });

  it('puts more vehicles and people out at rush hour than in the small hours', () => {
    const cfg = cloneConfig();
    cfg.city.blocksX = cfg.city.blocksZ = 5;
    const city = generateCity(cfg.city);
    const out = (hour: number) => {
      const tr = new TrafficSystem(city, { incidents: false });
      const ps = new PedestrianSystem(city, tr);
      tr.crosswalks = ps;
      for (let i = 0; i < 30 * 60; i++) {
        tr.step(1 / 30, hour, false);
        ps.step(1 / 30, hour, false);
      }
      return { cars: tr.stats.driving, people: ps.stats.outdoors };
    };
    const rush = out(8);
    const night = out(3);
    expect(rush.cars).toBeGreaterThan(night.cars * 2);
    expect(rush.people).toBeGreaterThan(night.people * 3);
  });
});

describe('weather transitions', () => {
  it('closes the sky before the rain starts, and reaches the target in about an hour', () => {
    const env = new Environment(1, 12, 'clear');
    env.mode = 'heavy-rain';
    const trace = run(env, 12, 2);
    const firstRain = trace.find((s) => s.rain > 0.01)!;
    expect(firstRain.cloud).toBeGreaterThan(0.55);
    // monotonic build-up
    for (let i = 1; i < trace.length; i++) {
      expect(trace[i]!.cloud).toBeGreaterThanOrEqual(trace[i - 1]!.cloud - 1e-9);
      expect(trace[i]!.rain).toBeGreaterThanOrEqual(trace[i - 1]!.rain - 1e-9);
    }
    const end = trace[trace.length - 1]!;
    expect(end.cloud).toBeCloseTo(WEATHER_TARGETS['heavy-rain'].cloud, 2);
    expect(end.rain).toBeCloseTo(WEATHER_TARGETS['heavy-rain'].rain, 2);
    // no jumps: every 1-minute change is small
    for (let i = 1; i < trace.length; i++) expect(Math.abs(trace[i]!.rain - trace[i - 1]!.rain)).toBeLessThan(0.04);
  });

  it('wets surfaces in rain, fills puddles more slowly, and dries them afterwards', () => {
    const env = new Environment(2, 10, 'clear');
    env.mode = 'rain';
    const wetting = run(env, 10, 1.5);
    const half = wetting[Math.floor(wetting.length / 2)]!;
    expect(half.wet).toBeGreaterThan(half.puddles);
    expect(env.state.wetness).toBeGreaterThan(0.8);
    expect(env.state.puddles).toBeGreaterThan(0.3);
    env.mode = 'clear';
    const drying = run(env, 11.5, 4);
    const end = drying[drying.length - 1]!;
    expect(end.rain).toBe(0);
    expect(end.wet).toBeLessThan(0.15);
    // puddles outlast the surface film
    const t20 = drying.findIndex((s) => s.wet < 0.2);
    expect(drying[t20]!.puddles).toBeGreaterThan(drying[t20]!.wet);
  });

  it('switches street lights on for gloom and fog by day, and always at night', () => {
    const at = (w: Weather, hour: number) => {
      const e = new Environment(3, hour, w);
      return e.state;
    };
    expect(at('clear', 13).lights).toBe(0);
    expect(at('heavy-rain', 13).lights).toBeGreaterThan(0.5);
    expect(at('fog', 13).lights).toBeGreaterThan(0.3);
    expect(at('clear', 23).lights).toBeGreaterThan(0.95);
    expect(at('fog', 13).visibility).toBeLessThan(at('clear', 13).visibility * 0.5);
    expect(at('overcast', 13).daylight).toBeLessThan(at('clear', 13).daylight);
  });

  it('follows a deterministic automatic schedule with variety', () => {
    const seed = hashString('weather:miniature');
    const a = Array.from({ length: 7 * 8 }, (_, i) => autoWeather(seed, i * 3 + 1.5));
    const b = Array.from({ length: 7 * 8 }, (_, i) => autoWeather(seed, i * 3 + 1.5));
    expect(a).toEqual(b);
    expect(new Set(a).size).toBeGreaterThanOrEqual(4);
    const other = Array.from({ length: 7 * 8 }, (_, i) => autoWeather(hashString('weather:other'), i * 3 + 1.5));
    expect(other).not.toEqual(a);
    // the first morning is fair
    expect(autoWeather(seed, 9.5)).toBe('clear');
    // and two environments stepped identically end identically
    const e1 = new Environment('x', 9);
    const e2 = new Environment('x', 9);
    run(e1, 9, 30, 120);
    run(e2, 9, 30, 120);
    expect(e1.state).toEqual(e2.state);
  });

  it('dims and softens daylight under cloud', () => {
    const noon = computeLighting(12.5);
    const env = (w: Weather) => new Environment(4, 12.5, w).state;
    const clear = applyWeather(noon, env('clear'));
    const over = applyWeather(noon, env('overcast'));
    expect(over.keyIntensity).toBeLessThan(clear.keyIntensity * 0.4);
    expect(over.shadow).toBeLessThan(clear.shadow * 0.5);
    for (const w of WEATHER_KINDS) {
      const s = applyWeather(computeLighting(22), env(w));
      expect(s.lights).toBeGreaterThanOrEqual(s.night);
    }
  });
});

describe('weather-dependent behaviour', () => {
  it('slows traffic and lengthens gaps on wet roads and in fog', () => {
    const dry = drivingConditions(0, 0, 1);
    const wet = drivingConditions(1, 1, 0.6);
    expect(dry).toEqual({ speed: 1, headway: 1, demand: 1 });
    expect(wet.speed).toBeLessThan(0.85);
    expect(wet.headway).toBeGreaterThan(1.4);
  });

  it('keeps traffic flowing (slower) in heavy rain', () => {
    const cfg = cloneConfig();
    cfg.city.blocksX = cfg.city.blocksZ = 6;
    const city = generateCity(cfg.city);
    const drive = (wetness: number, vis: number) => {
      const tr = new TrafficSystem(city, { incidents: false });
      tr.conditions = drivingConditions(wetness, wetness, vis);
      let speed = 0;
      let n = 0;
      for (let i = 0; i < 30 * 150; i++) {
        tr.step(1 / 30, 12, false);
        if (i > 30 * 60 && i % 30 === 0) {
          speed += tr.stats.avgSpeed;
          n++;
        }
      }
      return { speed: speed / n, rescues: tr.stats.rescues, trips: tr.stats.tripsCompleted };
    };
    const dry = drive(0, 1);
    const wet = drive(1, 0.55);
    expect(wet.speed).toBeLessThan(dry.speed * 0.95);
    expect(wet.rescues).toBe(0);
    expect(wet.trips).toBeGreaterThan(10);
  });

  it('sends fewer people out and more umbrellas up as rain gets heavier', () => {
    expect(rainDemand(0)).toBe(1);
    expect(rainDemand(0.3)).toBeGreaterThan(rainDemand(0.62));
    expect(rainDemand(0.62)).toBeGreaterThan(rainDemand(1));
    expect(umbrellaShare(0)).toBe(0);
    expect(umbrellaShare(0.3)).toBeLessThan(umbrellaShare(1));
    expect(umbrellaShare(1)).toBeGreaterThan(0.9);
  });

  it('runs the whole simulation through a rainy day with traffic and pedestrians intact', () => {
    const cfg = cloneConfig();
    cfg.city.blocksX = cfg.city.blocksZ = 5;
    const city = generateCity(cfg.city);
    const sim = new Simulation({ ...cfg.sim, startHour: 7, timeScale: 240 });
    sim.reseedEnvironment(city.seed);
    sim.setWeatherMode('rain');
    const tr = new TrafficSystem(city, { incidents: false });
    const ps = new PedestrianSystem(city, tr);
    tr.crosswalks = ps;
    sim.traffic = tr;
    sim.pedestrians = ps;
    let umbrellas = 0;
    for (let i = 0; i < 30 * 120; i++) {
      sim.step();
      if (i % 300 === 0) umbrellas = Math.max(umbrellas, ps.peds.filter((p) => p.building < 0 && p.umbrella).length);
    }
    expect(sim.environment.state.rain).toBeGreaterThan(0.4);
    expect(sim.environment.state.wetness).toBeGreaterThan(0.5);
    expect(tr.conditions.speed).toBeLessThan(1);
    expect(tr.stats.rescues).toBe(0);
    expect(ps.stats.rescues).toBeLessThanOrEqual(1);
    expect(ps.stats.tripsCompleted).toBeGreaterThan(20);
    expect(umbrellas).toBeGreaterThan(5);
  });
});
