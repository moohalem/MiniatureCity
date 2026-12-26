/**
 * Records real movements as test data for the 3D view (PHASE_6_PLAN.md §9): two minutes from 08:30 on, in the form of `city.moves` (§4.2).
 * Until step 5, the simulation does not answer that question. So this asks where everybody is, once a second.
 *
 * pnpm build && node tools/bench/record-moves.mjs
 */
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { createSimulation, HOUR, loadCity } from '@cityscape/sim-host';

const [START, LENGTH, STEP] = [8.5 * HOUR, 120_000, 1000];
/** A point is left out if a straight line passes it this near, in metres. */
const NEAR = 0.3;
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const [core, cities] = [read('packs/core/pack.json'), read('packs/cities/pack.json')];

/** As few points as possible. Each one is `[x, y, time]`. */
function simplify(points) {
  const kept = [points[0]];
  let from = 0;
  for (let to = 2; to <= points.length; to++) {
    const [a, b] = [points[from], points[to]];
    const straight = b !== undefined && points.slice(from + 1, to).every(([x, y, t]) => {
      const part = (t - a[2]) / (b[2] - a[2]);
      return Math.hypot(a[0] + (b[0] - a[0]) * part - x, a[1] + (b[1] - a[1]) * part - y) < NEAR;
    });
    if (straight) continue;
    from = to - 1;
    kept.push(points[from]);
  }
  return kept;
}

for (const character of ['grid-city', 'old-town', 'garden-suburb']) {
  const { config, modules, simulation, queries } = loadCity(core, 1, { packText: cities, character, size: 'city' });
  const sim = createSimulation(config, modules(), { ...simulation, audit: 'off' });
  const { lines } = queries['city.map'](sim, {});
  /** The points of everybody who is on the way now, and all movements that have ended. */
  const [open, moves] = [new Map(), []];
  const end = (key) => {
    const { kind, id, points, people } = open.get(key);
    if (points.length > 1) moves.push({ kind, id, line: simplify(points).flat(), ...(people === undefined ? {} : { people }) });
    open.delete(key);
  };
  for (let time = 0; time <= LENGTH; time += STEP) {
    sim.advanceTo(START + time);
    const now = queries['city.now'](sim, {});
    const riding = new Set([...now.cars.flatMap(({ people }) => people), ...now.vehicles.flatMap(({ riders }) => riders)]);
    const seen = [
      ...now.cars.map(({ x, y, people }) => ({ kind: 'car', id: people[0], x, y, people })),
      ...now.vehicles.map(({ line, start, x, y }) => ({ kind: lines[line].kind, id: line * 1e6 + start / 1000, x, y })),
      ...now.travellers.filter(({ citizen }) => !riding.has(citizen)).map(({ citizen, x, y }) => ({ kind: 'person', id: citizen, x, y })),
    ];
    const keys = new Set(seen.map(({ kind, id }) => `${kind} ${id}`));
    for (const key of [...open.keys()]) if (!keys.has(key)) end(key);
    for (const { kind, id, x, y, people } of seen) {
      const key = `${kind} ${id}`;
      if (!open.has(key)) open.set(key, { kind, id, points: [], people });
      open.get(key).points.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10, time]);
    }
  }
  for (const key of [...open.keys()]) end(key);
  const file = `apps/web/recordings/${character}.json`;
  const text = `{"what":"A recording of real movements in the ${character}, seed 1, Monday from 08:30 on (tools/bench/record-moves.mjs)","length":${LENGTH},"moves":[\n${moves.map((m) => JSON.stringify(m)).join(',\n')}\n]}\n`;
  writeFileSync(new URL(`../../${file}`, import.meta.url), text);
  console.log(file, `${Math.round(text.length / 1000)} KB`, Object.entries(Object.groupBy(moves, ({ kind }) => kind)).map(([kind, all]) => `${all.length} ${kind}`).join(', '));
}
