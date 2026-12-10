#!/usr/bin/env node
/**
 * Browser benchmark of the built single file (dist/miniature-city-2.html):
 * city size × conditions × quality preset, with traffic and ≥1,500 people out.
 * Records frame time, CPU time per frame and simulation tick percentiles,
 * JS heap and GPU resource counts, and writes bench/results/browser.json.
 *
 *   node scripts/bench-browser.mjs [--quick] [--size 1600x1000] [--cities 8,14] [--qualities high] [--only day]
 *
 * Runs headless Chrome with vsync and the frame-rate cap off, so frame times are
 * real rendering cost rather than the display refresh.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const scriptDir = fileURLToPath(new URL('.', import.meta.url));

const args = process.argv.slice(2);
const quick = args.includes('--quick');
const size = args.includes('--size') ? args[args.indexOf('--size') + 1] : '1600x1000';
const file = join(rootDir, 'dist', 'miniature-city-2.html');
if (!existsSync(file)) {
  console.error('build first: npm run build');
  process.exit(2);
}

const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const list = (flag, fallback) => (args.includes(flag) ? args[args.indexOf(flag) + 1].split(',') : fallback);
const cities = list('--cities', quick ? ['8'] : ['8', '14']).map(Number);
const conditions = [
  { name: 'day', hour: 13, weather: 'clear' },
  { name: 'night', hour: 21, weather: 'clear' },
  { name: 'rain', hour: 13, weather: 'rain' },
  { name: 'heavy rain', hour: 13, weather: 'heavy-rain' },
  { name: 'events', hour: 19.5, weather: 'clear', events: ['concert', 'festival', 'roadworks'] },
];
const qualities = list('--qualities', quick ? ['high'] : ['low', 'medium', 'high']);
if (only) conditions.splice(0, conditions.length, ...conditions.filter((c) => c.name === only));

// Population per scenario so that at least ~1,600 people are outdoors whatever the hour and weather.
const scenario = (blocks, c, q, first) => `(async () => {
  const m = window.miniatureCity;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  m.setSpeed(1);
  m.setAdaptive(false);
  m.setQuality('${q}');
  if (${first}) {
    if (m.city.blocks.length !== ${blocks * blocks}) m.regenerate('miniature', ${blocks}, 0.1, 1);
    m.setTrafficDensity(${blocks >= 14 ? 1.7 : 2});
    m.setWeather('${c.weather}', true);
    m.setHour(${c.hour});
    const env = m.sim.environment.state;
    const g = (x, cc, w) => Math.exp(-0.5 * ((x - cc) / w) ** 2);
    const h = ${c.hour};
    const demand = 0.012 + 0.17 * g(h, 8.1, 0.9) + 0.21 * g(h, 12.6, 1.2) + 0.12 * g(h, 15.5, 1.6) + 0.21 * g(h, 17.8, 1.2) + 0.08 * g(h, 20.5, 1.4);
    const rainK = 1 - 0.62 * Math.min(1, env.rain * 1.2);
    const pop = Math.max(1, 1650 / (${blocks * blocks} * 30 * demand * rainK));
    m.setPopulation(pop);
    m.pedestrians.warmUp(60, m.sim.time.hour, false, env.rain);
    m.traffic.warmUp(40, m.sim.time.hour, false);
    for (const k of ${JSON.stringify(c.events ?? [])}) m.startEvent(k);
    // set up and let the crowds gather (the sim runs ahead without rendering)
    if (${(c.events ?? []).length}) for (let i = 0; i < 30 * 150; i++) m.sim.step();
    m.cameraCtl.preset('isometric', true);
  }
  await sleep(4000);
  m.perf.clear();
  await sleep(${quick ? 5000 : 8000});
  const s = m.perf.summary();
  const r = (p) => p ? { avg: +p.avg.toFixed(2), p50: +p.p50.toFixed(2), p95: +p.p95.toFixed(2), p99: +p.p99.toFixed(2), max: +p.max.toFixed(2) } : null;
  const info = m.renderer.webgl.info;
  const mem = performance.memory;
  return 'BENCH' + JSON.stringify({
    city: '${blocks}×${blocks}', condition: '${c.name}', quality: '${q}',
    pedestriansOut: m.pedestrians.stats.outdoors, residents: m.pedestrians.peds.length,
    vehiclesDriving: m.traffic.stats.driving, vehicles: m.traffic.vehicles.length,
    rainDrops: m.weatherView ? m.weatherView.drops : 0,
    frameMs: r(s.frame), cpuMs: r(s.cpu), tickMs: r(s.tick),
    tickPedMs: r(s.tickPedestrians), tickTrafficMs: r(s.tickTraffic), tickEnvMs: r(s.tickEnvironment), tickEventsMs: r(s.tickEvents),
    eventsActive: m.events.active, attending: m.pedestrians.stats.attending, riding: m.pedestrians.stats.riding,
    staffOut: m.pedestrians.stats.drivers + m.pedestrians.stats.couriers + m.pedestrians.stats.crew,
    drawCalls: info.render.calls, triangles: info.render.triangles,
    heapMB: mem ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null,
    geometries: info.memory.geometries, textures: info.memory.textures,
    contextLost: m.renderer.contextLost, frames: m.perf.summary().frame?.n ?? 0,
  });
})()`;

// one fresh browser per city × condition, so scenarios do not inherit each other's memory or GPU state
const rows = [];
for (const b of cities) {
  for (const c of conditions) {
    const steps = [{ wait: 6 }];
    qualities.forEach((q, i) => steps.push({ eval: scenario(b, c, q, i === 0) }));
    const url = `${pathToFileURL(file).href}?size=${b}`;
    const out = spawnSync(process.execPath, [join(scriptDir, 'snapshot.mjs'), url, join(rootDir, 'snapshots', 'bench'), '--size', size, '--uncapped', '--steps', JSON.stringify(steps)], {
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    });
    for (const line of out.stdout.split('\n')) {
      const i = line.indexOf('BENCH');
      if (i >= 0) rows.push(JSON.parse(JSON.parse(line.slice(line.indexOf('"'))).slice(5)));
      else if (/error|exception|context lost/i.test(line)) console.log(line);
    }
    console.log(`done ${b}×${b} ${c.name}`);
  }
}
const resultsDir = join(rootDir, 'bench', 'results');
mkdirSync(resultsDir, { recursive: true });
writeFileSync(join(resultsDir, 'browser.json'), JSON.stringify({ date: new Date().toISOString(), viewport: size, chrome: 'headless, vsync off', rows }, null, 2));
console.table(rows.map((r) => ({
  city: r.city, cond: r.condition, q: r.quality, peds: r.pedestriansOut, cars: r.vehiclesDriving,
  'frame p50': r.frameMs?.p50, 'frame p95': r.frameMs?.p95, 'frame p99': r.frameMs?.p99,
  'cpu p95': r.cpuMs?.p95, 'tick p50': r.tickMs?.p50, 'tick p95': r.tickMs?.p95, 'tick p99': r.tickMs?.p99, 'events p95': r.tickEventsMs?.p95, att: r.attending, heapMB: r.heapMB, calls: r.drawCalls,
})));
process.exit(rows.length ? 0 : 1);
