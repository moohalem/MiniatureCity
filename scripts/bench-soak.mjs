#!/usr/bin/env node
/**
 * Soak benchmark of the built single file: does anything degrade over time?
 * City size × population (normal = 100 %, high = 200 %) at the High preset and
 * 8× speed with automatic weather, events and incidents. Samples frame-time
 * percentiles, tick cost, JS heap, agent counts and GPU resources every 30 s of
 * real time for 3 minutes (about 20 game hours at 8× with the 24-minute day),
 * and writes bench/results/soak.json. --cities/--pops run a subset and merge it
 * into the existing soak.json.
 *
 *   node scripts/bench-soak.mjs [--minutes 3] [--size 1600x1000] [--cities 8,14] [--pops 1,2]
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const scriptDir = fileURLToPath(new URL('.', import.meta.url));

const args = process.argv.slice(2);
const size = args.includes('--size') ? args[args.indexOf('--size') + 1] : '1600x1000';
const minutes = args.includes('--minutes') ? Number(args[args.indexOf('--minutes') + 1]) : 3;
const file = join(rootDir, 'dist', 'miniature-city-2.html');
if (!existsSync(file)) {
  console.error('build first: npm run build');
  process.exit(2);
}

const list = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1].split(',').map(Number) : d);
const samples = Math.max(2, Math.round((minutes * 60) / 30));
const soak = (blocks, pop) => `(async () => {
  const m = window.miniatureCity;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  m.setAdaptive(false);
  m.setQuality('high');
  if (m.city.blocks.length !== ${blocks * blocks}) m.regenerate('miniature', ${blocks}, 0.1, 1);
  m.setWeather('auto', true);
  m.setHour(7);
  m.setPopulation(${pop});
  m.setSpeed(8);
  const out = [];
  let retries = 0;
  const t0 = performance.now();
  for (let k = 0; k < ${samples}; k++) {
    m.perf.clear();
    await sleep(30000);
    const s = m.perf.summary();
    // no frames recorded yet (page still settling): sample again
    if ((!s.frame || !s.tick) && retries++ < 3) {
      k--;
      continue;
    }
    const info = m.renderer.webgl.info;
    const st = m.pedestrians.stats;
    out.push({
      realS: Math.round((performance.now() - t0) / 1000), game: m.sim.time.dayName + ' ' + m.sim.time.format(),
      weather: m.sim.environment.state.weather,
      frameP50: +s.frame.p50.toFixed(2), frameP95: +s.frame.p95.toFixed(2), frameP99: +s.frame.p99.toFixed(2),
      tickAvg: +s.tick.avg.toFixed(2), tickP95: +s.tick.p95.toFixed(2),
      heapMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1),
      vehicles: m.traffic.vehicles.length, driving: m.traffic.stats.driving, pedsOut: st.outdoors,
      staffOut: st.drivers + st.couriers + st.crew, attending: st.attending, riding: st.riding,
      events: m.events.active, calls: info.render.calls, triangles: info.render.triangles,
      geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs.length,
      pedRescues: st.rescues, trafficRescues: m.traffic.stats.rescues,
    });
  }
  return 'SOAK' + JSON.stringify({ city: '${blocks}×${blocks}', population: ${pop}, samples: out });
})()`;

const runs = [];
for (const b of list('--cities', [8, 14])) {
  for (const pop of list('--pops', [1, 2])) {
    const steps = [{ wait: 6 }, { eval: soak(b, pop) }];
    const url = `${pathToFileURL(file).href}?size=${b}`;
    const out = spawnSync(process.execPath, [join(scriptDir, 'snapshot.mjs'), url, join(rootDir, 'snapshots', 'bench'), '--size', size, '--uncapped', '--steps', JSON.stringify(steps)], {
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    });
    for (const line of out.stdout.split('\n')) {
      const i = line.indexOf('SOAK');
      if (i >= 0) runs.push(JSON.parse(JSON.parse(line.slice(line.indexOf('"'))).slice(4)));
      else if (/error|exception|context lost/i.test(line)) console.log(line);
    }
    console.log(`done ${b}×${b} population ${pop * 100}%`);
  }
}
const resultsDir = join(rootDir, 'bench', 'results');
const resultsFile = join(resultsDir, 'soak.json');
mkdirSync(resultsDir, { recursive: true });
const subset = args.includes('--cities') || args.includes('--pops');
const prev = subset && existsSync(resultsFile) ? JSON.parse(readFileSync(resultsFile, 'utf8')).runs : [];
const merged = [...prev.filter((p) => !runs.some((r) => r.city === p.city && r.population === p.population)), ...runs];
merged.sort((a, b) => parseInt(a.city) - parseInt(b.city) || a.population - b.population);
writeFileSync(resultsFile, JSON.stringify({ date: new Date().toISOString(), viewport: size, preset: 'high', speed: 8, chrome: 'headless, vsync off', runs: merged }, null, 2));
for (const r of runs) {
  console.log(`\n${r.city} population ${r.population * 100}%`);
  console.table(r.samples.map((s) => ({ t: s.realS, game: s.game, wx: s.weather, p50: s.frameP50, p95: s.frameP95, p99: s.frameP99, tick: s.tickAvg, tickP95: s.tickP95, heapMB: s.heapMB, cars: s.driving, peds: s.pedsOut, temp: s.staffOut, ev: s.events, calls: s.calls, tris: s.triangles, geos: s.geometries, progs: s.programs })));
}
process.exit(runs.length ? 0 : 1);
