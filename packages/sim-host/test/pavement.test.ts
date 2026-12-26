/** Where people walk in a living city (Phase 6 step 4, criterion 7): on pavements, over zebra crossings while everybody on foot has green, and straight across only to or from a door. */
import type { MobilityPorts } from '@cityscape/mobility';
import { HOUR, simTime, unwrap } from '@cityscape/kernel';
import { expect, it } from 'vitest';
import { createSimulation, restoreSimulation, type CityMap, type CityNow, type MapPoint } from '../src/index.js';
import { cells, load, SLOW } from './town-support.js';

const WALK = 1;
/** How far the point is from the line from `a` to `b`; `undefined` beside its ends. */
function distance(p: MapPoint, a: MapPoint, b: MapPoint): number | undefined {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const part = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
  return part < 0 || part > 1 ? undefined : Math.hypot(a.x + part * dx - p.x, a.y + part * dy - p.y);
}

/** Steps of 13 s from 07:30 on. The rain starts and stops twice, also while people are on zebra crossings: a shower of a minute, and a longer one. */
const RAIN = new Map([[40, true], [45, false], [92, true], [200, false]]);
it.each(['grid-city', 'old-town', 'garden-suburb'])('nobody walks on a road in the %s, except at green or to a door, also in the rain, and after a save while people wait at the lights and under roofs', async (character) => {
  const { config, modules, simulation, queries } = load(undefined, undefined, character, 1, 'city');
  const options = { ...simulation, audit: 'off' } as const;
  const sim = createSimulation(config, modules(), options);
  const map = queries['city.map'](sim, {}) as CityMap;
  const { widths, crossings, facilities, streets, lines } = map;
  expect(widths).toEqual({ mainRoad: 13, otherRoad: 7, pavement: 3 });
  /** In squares of 50 m: what is near a point. */
  const near = new Map<string, { roads: { a: MapPoint; b: MapPoint; half: number }[]; zebras: { crossing: number; ends: readonly [MapPoint, MapPoint] }[] }>();
  const squareOf = ({ x, y }: MapPoint) => {
    const key = `${Math.floor(x / 50)},${Math.floor(y / 50)}`;
    const square = near.get(key) ?? { roads: [], zebras: [] };
    near.set(key, square);
    return square;
  };
  const alongside = (a: MapPoint, b: MapPoint): Set<ReturnType<typeof squareOf>> => {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 10);
    return new Set(Array.from({ length: steps + 1 }, (_, i) => i / steps).flatMap((t) => [-10, 0, 10].flatMap((dx) => [-10, 0, 10].map((dy) => squareOf({ x: a.x + t * (b.x - a.x) + dx, y: a.y + t * (b.y - a.y) + dy })))));
  };
  for (const { path, main } of streets) path.slice(1).forEach((b, i) => {
    for (const square of alongside(path[i]!, b)) square.roads.push({ a: path[i]!, b, half: (main ? widths!.mainRoad : widths!.otherRoad) / 2 });
  });
  crossings.forEach(({ streets: arms }, crossing) => {
    for (const { zebra } of arms) for (const square of alongside(...zebra)) square.zebras.push({ crossing, ends: zebra });
  });
  expect(crossings.length).toBeGreaterThan(100);

  const doorOf = (place: number): MapPoint | undefined => {
    const footprint = facilities[place]?.footprint;
    return footprint && { x: (footprint[0]!.x + footprint[1]!.x) / 2, y: (footprint[0]!.y + footprint[1]!.y) / 2 };
  };
  const { positionOf } = sim.readPorts<MobilityPorts['read']>('mobility');
  const wrong: string[] = [];
  const seen = { walkers: 0, onZebra: 0, toDoor: 0 };
  let saved: Uint8Array | undefined;
  for (let time = 7.5 * HOUR, step = 0; time < 8.5 * HOUR; time += 13_000, step += 1) {
    sim.advanceTo(simTime(time));
    const raining = RAIN.get(step);
    if (raining !== undefined) sim.submit({ k: 'setRain', raining });
    const { lights } = queries['city.now'](sim, {}) as CityNow;
    const [leg, origin, facility, alight] = ['leg', 'origin', 'facility', 'alight'].map((column) => cells(sim, 'journey', column)) as [ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>, ReturnType<typeof cells>];
    for (let who = 0; who < sim.stores.table('journey').count; who++) {
      if (leg.get(who) !== WALK) continue;
      seen.walkers += 1;
      const at = positionOf(who)!;
      const { roads, zebras } = squareOf(at);
      if (!roads.some(({ a, b, half }) => (distance(at, a, b) ?? Infinity) < half - 0.05)) continue;
      const on = zebras.find(({ ends }) => (distance(at, ...ends) ?? Infinity) < 0.01);
      if (on !== undefined) {
        seen.onZebra += 1;
        if (lights[on.crossing] !== 'walk') wrong.push(`${who} is on a zebra crossing at ${time} while ${lights[on.crossing]} has green`);
        continue;
      }
      const doors = [doorOf(origin.get(who)), alight.get(who) > 0 ? undefined : doorOf(facility.get(who))];
      if (doors.some((door) => door && Math.hypot(door.x - at.x, door.y - at.y) < 60)) seen.toDoor += 1;
      else wrong.push(`${who} is on a road at ${at.x}, ${at.y} at ${time}`);
    }
    if (saved === undefined && time > 7.9 * HOUR && lights.filter((light) => light !== 'walk').length > lights.length / 2) saved = await sim.save();
  }
  expect(wrong).toEqual([]);
  expect(seen.walkers).toBeGreaterThan(100_000);
  expect(seen.onZebra).toBeGreaterThan(1000);
  expect(seen.toDoor).toBeLessThan(seen.walkers / 50);
  expect(lines.length).toBeGreaterThan(0);

  // After loading, nobody has a way in memory, and everybody is at the same place.
  const rest = unwrap(await restoreSimulation(saved!, config, modules(), options));
  const places = (run: typeof sim): unknown => Array.from({ length: 10_000 }, (_, who) => run.readPorts<MobilityPorts['read']>('mobility').positionOf(who));
  rest.advanceTo(simTime(rest.now + 20_000));
  const again = createSimulation(config, modules(), options);
  /** Goes on until `time`, with the rain from now on. */
  const goOn = (run: typeof sim, until: number): void => {
    for (const [step, raining] of RAIN) {
      const at = 7.5 * HOUR + step * 13_000;
      if (at < run.now || at >= until) continue;
      run.advanceTo(simTime(at));
      run.submit({ k: 'setRain', raining });
    }
    run.advanceTo(simTime(until));
  };
  goOn(again, rest.now);
  expect(places(rest)).toEqual(places(again));
  for (const run of [rest, again]) goOn(run, 8.5 * HOUR);
  expect(rest.stateHash()).toEqual(again.stateHash());
}, SLOW);

it.each(['grid-city', 'old-town', 'garden-suburb'])('no car is on a zebra crossing of the %s while people cross', (character) => {
  const { config, modules, simulation, queries } = load(undefined, undefined, character, 1, 'city');
  const map = queries['city.map'](createSimulation(config, modules(), simulation), {}) as CityMap;
  /** The last car passes when its green ends, 3 s before people start. They need a second from the middle of the pavement to the road, but the car has left by then: at 30 km/h over the whole crossing. */
  const longest = map.crossings.flatMap(({ streets }) => streets.flatMap(({ zebra: from }) => streets.map(({ zebra: to }) => {
    const middle = (ends: readonly [MapPoint, MapPoint]): MapPoint => ({ x: (ends[0].x + ends[1].x) / 2, y: (ends[0].y + ends[1].y) / 2 });
    return Math.hypot(middle(from).x - middle(to).x, middle(from).y - middle(to).y);
  })));
  expect((Math.max(...longest) + map.widths!.pavement) / (30 / 3.6)).toBeLessThan(3 + 1.5 / 1.35);
}, SLOW);
