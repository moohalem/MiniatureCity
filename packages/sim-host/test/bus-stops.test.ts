/** Where buses stop in a generated city (PHASE_7_5_PLAN.md §9, criteria 1 to 3 and 11). `CITIES=100` looks at so many cities of each character. */
import { DAY, HOUR, simTime } from '@cityscape/kernel';
import { expect, it } from 'vitest';
import { createSimulation, restoreSimulation, type CityMap, type CityNow, type CityStop, type MapPoint } from '../src/index.js';
import { CITIES_TEXT, load, SLOW } from './town-support.js';

const COUNT = Number(process.env['CITIES'] ?? 2);
/** Half of a bus, half of a zebra crossing, and from the middle of a bus to that of the next one right behind it, in metres. */
const [BUS, ZEBRA, NEXT] = [6, 1.15, 13];

/** How far `p` is from the line from `a` to `b`. */
function distance(p: MapPoint, a: MapPoint, b: MapPoint): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const part = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(a.x + part * dx - p.x, a.y + part * dy - p.y);
}

it.each(['grid-city', 'old-town', 'garden-suburb'])('every bus stop of a %s is on the pavement behind its crossing, and buses there stand clear of all zebra crossings', (character) => {
  let shared = 0;
  const wrong: string[] = [];
  for (let seed = 1; seed <= COUNT; seed++) {
    const { config, modules, simulation, queries } = load(undefined, undefined, character, seed, 'city');
    const { busStops, lines, streets, widths, crossings } = queries['city.map'](createSimulation(config, modules(), simulation), {}) as CityMap;
    // Each stop of each bus line is at one place.
    const calls = busStops.flatMap((stop) => stop.calls.map(({ line, stop }) => `${line} ${stop}`));
    expect(calls.sort()).toEqual(lines.flatMap(({ kind, stops }, line) => (kind === 'bus' ? stops.map((_, stop) => `${line} ${stop}`) : [])).sort());
    expect(new Set(busStops.map(({ x, y }) => `${x} ${y}`)).size).toBe(busStops.length);
    const zebras = crossings.flatMap((crossing) => crossing.streets.map(({ zebra: [a, b] }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })));
    for (const { x, y, angle, calls } of busStops) {
      const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
      const { line, stop } = calls[0]!;
      const node = lines[line]!.stops[stop]!;
      const report = (what: string): void => void wrong.push(`seed ${seed}, stop ${stop} of line ${line}: ${what}`);
      // The nearest street has it in the middle of its pavement, and on the right of the buses that leave the crossing.
      const near = streets.flatMap(({ path, main }) => path.slice(1).map((b, i) => distance({ x, y }, path[i]!, b) - (main ? widths!.mainRoad : widths!.otherRoad) / 2));
      const off = Math.min(...near) - widths!.pavement / 2;
      // Beside a slight bend, the kerb is a little nearer.
      if (off < -0.2 || off > 1e-6) report(`is ${off} m beside the middle of the pavement`);
      const [behind, right] = [(x - node.x) * dx + (y - node.y) * dy, (x - node.x) * dy - (y - node.y) * dx];
      if (behind < BUS || right < 0) report('is not behind its crossing on the right');
      const isShared = new Set(calls.map((call) => call.line)).size > 1;
      shared += Number(isShared);
      // A little less at a bend.
      for (const back of isShared ? [0, NEXT] : [0]) {
        for (const zebra of zebras) {
          const along = (zebra.x - x) * dx + (zebra.y - y) * dy + back;
          if (Math.abs(along) < BUS + ZEBRA - 0.3 && Math.abs((zebra.x - x) * dy - (zebra.y - y) * dx) < 12) report(`bus ${back === 0 ? 1 : 2} stands on a zebra crossing`);
        }
      }
    }
  }
  expect(wrong).toEqual([]);
  // In a garden suburb, few stops have more than one line.
  if (character !== 'garden-suburb') expect(shared).toBeGreaterThan(0);
}, SLOW * COUNT);

it('`city.stop` says when the next buses come, and they come', () => {
  const { config, modules, simulation, queries } = load(undefined, undefined, 'old-town', 1, 'town');
  const sim = createSimulation(config, modules(), simulation);
  const { busStops, lines } = queries['city.map'](sim, {}) as CityMap;
  const next = (stop: number): readonly number[] => (queries['city.stop'](sim, { stop }) as CityStop).next;
  // At noon, no bus is late. Nobody gets on where a line ends, and the bus is gone as soon as it is empty.
  sim.advanceTo(simTime(12 * HOUR));
  const expected = busStops.flatMap(({ x, y, calls }, stop) => next(stop).flatMap((at, i) => (calls[i]!.stop === lines[calls[i]!.line]!.stops.length - 1 ? [] : [{ at, line: calls[i]!.line, x, y }]))).sort((a, b) => a.at - b.at);
  expect(expected.length).toBeGreaterThanOrEqual(4);
  for (const { at, line, x, y } of expected) {
    expect(at).toBeGreaterThan(12 * HOUR);
    // The doors are open for some seconds. The bus is on the road beside the stop.
    sim.advanceTo(simTime(at + 1000));
    const { vehicles } = queries['city.now'](sim, {}) as CityNow;
    expect(vehicles.some((bus) => bus.line === line && Math.hypot(bus.x - x, bus.y - y) < 10), `line ${line} at ${at / HOUR}`).toBe(true);
  }
  // After the last bus of the day, it is the first one of the next day.
  sim.advanceTo(simTime(23.9 * HOUR));
  expect(Math.min(...next(0))).toBeGreaterThan(DAY + 4 * HOUR);
  expect(Math.max(...next(0))).toBeLessThan(DAY + 8 * HOUR);
  for (const wrong of [{ stop: -1 }, { stop: busStops.length }, { stop: '0' }, {}, { stop: 0, line: 1 }]) expect(typeof queries['city.stop'](sim, wrong)).toBe('string');
}, SLOW);

it('refuses a save from before the stops moved, names both versions, and the running city stays as it is', async () => {
  const version = JSON.parse(CITIES_TEXT).manifest.version as string;
  const old = load(undefined, CITIES_TEXT.replace(`"version": "${version}"`, '"version": "0.9.0"'), 'old-town', 1, 'town');
  const before = createSimulation(old.config, old.modules(), old.simulation);
  before.advanceTo(simTime(8 * HOUR));
  const { config, modules, simulation } = load(undefined, undefined, 'old-town', 1, 'town');
  const [running, other] = [0, 1].map(() => createSimulation(config, modules(), simulation)) as [typeof before, typeof before];
  running.advanceTo(simTime(8 * HOUR));
  expect(await restoreSimulation(await before.save(), config, modules(), simulation)).toEqual({
    ok: false,
    error: { code: 'incompatible', message: `the snapshot was made with version 0.9.0 of the 'cities' data pack, and this build has version ${version}: people live by other rules now, so older runs cannot go on` },
  });
  for (const sim of [running, other]) sim.advanceTo(simTime(DAY));
  expect(running.stateHash()).toEqual(other.stateHash());
}, SLOW);
