/**
 * Pedestrians + traffic + city life (buses, drivers, deliveries, events),
 * headless. Prints per-tick timings (30 Hz fixed step) for a normal and a
 * stress population, and an evening with a concert and a festival running.
 * Run with `npm run bench`.
 */
import { it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { cloneConfig } from '../src/core/Config';
import { generateCity } from '../src/world/CityGenerator';
import { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import { PedestrianSystem } from '../src/simulation/pedestrians/PedestrianSystem';
import { drivingConditions } from '../src/simulation/traffic/TrafficSystem';
import { Environment } from '../src/simulation/Environment';
import { EventSystem } from '../src/simulation/events/CityEvents';

interface Row {
  scenario: string;
  blocks: string;
  residents: number;
  outdoors: number;
  vehiclesDriving: number;
  pedMsAvg: number;
  pedMsP95: number;
  trafficMsAvg: number;
  envMsAvg: number;
  eventsMsAvg: number;
  totalMsAvg: number;
  totalMsP95: number;
  totalMsP99: number;
  totalMsMax: number;
  attending: number;
  riding: number;
  staffOut: number;
  heapMB: number;
  crossings: number;
  pedRescues: number;
  trafficRescues: number;
}

function scenario(name: string, size: number, population: number, hour = 12.5, rain = 0, density = 1, events: ('concert' | 'festival' | 'market' | 'roadworks')[] = []): Row {
  const cfg = cloneConfig();
  cfg.city.blocksX = cfg.city.blocksZ = size;
  const city = generateCity(cfg.city);
  const tr = new TrafficSystem(city, { incidents: false, density });
  const env = new Environment(city.seed, hour, rain > 0.8 ? 'heavy-rain' : rain > 0 ? 'rain' : 'clear');
  tr.conditions = drivingConditions(env.state.wetness, env.state.rain, env.state.visibility);
  const ps = new PedestrianSystem(city, tr, { population });
  tr.crosswalks = ps;
  tr.life = ps;
  const ev = new EventSystem(city);
  ev.traffic = tr;
  ev.standable = (x, z, r) => ps.net.standableDry(x, z, r);
  ps.events = ev;
  // events started at `hour`, already set up
  const day = 5 * 24;
  for (const k of events) ev.startNow(k, day + hour - 1);
  ev.step(day + hour - 0.5, { rain });
  ev.step(day + hour, { rain });
  const dt = 1 / 30;
  // let the population come out (trip starts are rate-limited, like the app) and crowds gather
  for (let i = 0; i < 30 * (events.length ? 240 : 120); i++) {
    tr.step(dt, hour, false);
    ps.step(dt, hour, false, rain);
    if (i % 30 === 0) ev.step(day + hour, { rain });
  }
  const ped: number[] = [];
  const trf: number[] = [];
  const envMs: number[] = [];
  const evMs: number[] = [];
  const c0 = ps.stats.crossingsStarted;
  for (let i = 0; i < 30 * 60; i++) {
    const a = performance.now();
    tr.step(dt, hour, false);
    const b = performance.now();
    ps.step(dt, hour, false, rain);
    const c = performance.now();
    env.step(dt * 60, hour);
    const d = performance.now();
    ev.step(day + hour, { rain });
    evMs.push(performance.now() - d);
    envMs.push(d - c);
    trf.push(b - a);
    ped.push(c - b);
  }
  const avg = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const pct = (v: number[], q: number) => [...v].sort((x, y) => x - y)[Math.min(v.length - 1, Math.floor(v.length * q))] as number;
  const p95 = (v: number[]) => pct(v, 0.95);
  const total = ped.map((v, i) => v + (trf[i] as number) + (envMs[i] as number) + (evMs[i] as number));
  const st = ps.stats;
  return {
    scenario: name,
    blocks: `${size}×${size}`,
    residents: ps.peds.length,
    outdoors: ps.stats.outdoors,
    vehiclesDriving: tr.stats.driving,
    pedMsAvg: +avg(ped).toFixed(3),
    pedMsP95: +p95(ped).toFixed(3),
    trafficMsAvg: +avg(trf).toFixed(3),
    envMsAvg: +avg(envMs).toFixed(4),
    eventsMsAvg: +avg(evMs).toFixed(4),
    totalMsAvg: +avg(total).toFixed(3),
    totalMsP95: +p95(total).toFixed(3),
    totalMsP99: +pct(total, 0.99).toFixed(3),
    totalMsMax: +Math.max(...total).toFixed(3),
    attending: st.attending,
    riding: st.riding,
    staffOut: st.drivers + st.couriers + st.crew,
    heapMB: +(process.memoryUsage().heapUsed / 1048576).toFixed(1),
    crossings: ps.stats.crossingsStarted - c0,
    pedRescues: ps.stats.rescues,
    trafficRescues: tr.stats.rescues,
  };
}

it('pedestrian benchmark', () => {
  const rows = [
    scenario('normal (default city)', 8, 1),
    scenario('stress (default city, 3.3× population)', 8, 3.3),
    scenario('stress (large city)', 14, 1),
    scenario('stress (large city, heavy rain, 2.6× population, 1.7× traffic)', 14, 2.6, 12.5, 1, 1.7),
    scenario('events (default city, evening concert + festival + roadworks)', 8, 1, 19.5, 0, 1, ['concert', 'festival', 'roadworks']),
    scenario('events stress (large city, 2× population, concert + festival + market)', 14, 2, 19.5, 0, 1.4, ['concert', 'festival', 'market']),
  ];
  console.table(rows);
  mkdirSync('bench/results', { recursive: true });
  writeFileSync('bench/results/pedestrians.json', JSON.stringify({ date: new Date().toISOString(), node: process.version, rows }, null, 2));
});
