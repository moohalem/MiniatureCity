/**
 * The speed check (PHASE_6_PLAN.md §7.2), a page of its own: it opens each city with its simulation, flies through fixed scenes, and writes
 * down how smooth they are and what each part of a picture costs.
 */
import { CityView, crowdAt, layoutCity, PARTS, summary, wholeCity, type CameraState, type Drawn, type Layout, type Level, type Part, type Picture } from '@cityscape/presentation';
import { WorkerClient, type CityMap, type CityMoves, type CityNow } from '@cityscape/sim-host';
import { buildingsOf } from './buildings.js';

const CITIES = ['grid-city', 'old-town', 'garden-suburb'];
/** The limits are for Safari. Chrome and the Claude app have its name in theirs. */
const SAFARI = /Version\/[\d.]+ .*Safari/.test(navigator.userAgent);
/** `?seconds=1` makes all scenes shorter, for tests. */
const SECONDS = Number(new URLSearchParams(location.search).get('seconds') ?? 20);
const LONG = SECONDS * 30;
/** The hours of the light. At night, it rains. In all scenes, the people and cars are those of the evening rush hour, which begins at `RUSH`: there are never more. */
const [DAY, NIGHT] = [8.5, 21];
const [HOUR, RUSH] = [3_600_000, SECONDS < 5 ? 0.02 : 17.2];
/** As the page of the city: how often it asks who moves where, and how it is in the buildings, in ms. */
const [MOVES, BUILDINGS] = [100, 500];
/** How often each part is measured. Half of the times are shorter than the number in the report. */
const TIMES = SECONDS < 5 ? 3 : 11;
const SHARPNESS = [1.75, 1.25] as const;
/** The limits are for High. The other levels are only looked at in the three hardest scenes, at night. */
const OTHERS: readonly Level[] = ['low', 'medium', 'ultra'];
const HARDEST = ['grid-city, whole city', 'garden-suburb, quiet street', 'grid-city, 1,000 people'];
/** So long it takes until the rain has begun or ended, in ms. */
const SHOWER = 4000;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const report = byId<HTMLTextAreaElement>('report');
const write = (line: string): void => {
  report.value += `${line}\n`;
  report.scrollTop = report.scrollHeight;
};
const say = (text: string): void => void (byId('now').textContent = text);
const picture = (): Promise<number> => new Promise(requestAnimationFrame);
const ms = (n: number): string => n.toFixed(1).padStart(5);

interface Scene {
  readonly name: string;
  readonly hour: number;
  /** The city and its light go on at 600×. */
  readonly fast?: boolean;
  camera(part: number): CameraState;
  crowd?(time: number): readonly Drawn[];
}

function scenesOf(layout: Layout, map: CityMap, aspect: number): Scene[] {
  const whole = wholeCity(layout, aspect);
  const middle = { x: (layout.west + layout.east) / 2, y: (layout.south + layout.north) / 2 };
  /** The crossing or the street that is nearest to a point. */
  const nearest = (streets: CityMap['streets'], to: typeof middle) => streets.map(({ path }) => path[0]!).reduce((a, b) => (Math.hypot(a.x - to.x, a.y - to.y) < Math.hypot(b.x - to.x, b.y - to.y) ? a : b));
  const centre = nearest(map.streets.filter(({ main }) => main), middle);
  const quiet = nearest(map.streets.filter(({ main }) => !main), { x: middle.x + (layout.east - layout.west) * 0.3, y: middle.y - (layout.north - layout.south) * 0.3 });
  const sway = (part: number): number => Math.sin(part * 2 * Math.PI);
  const places = [
    { name: 'quiet street', camera: (p: number) => ({ x: quiet.x + 40 * sway(p), y: quiet.y, distance: 55, yaw: 0.4 + p * 2, pitch: 0.3 }) },
    { name: 'middle of the city', camera: (p: number) => ({ x: centre.x, y: centre.y + 80 * sway(p), distance: 260 + 80 * sway(p), yaw: 0.4 + p, pitch: 0.55 }) },
    { name: 'whole city', camera: (p: number) => ({ ...whole, distance: whole.distance * (1 - 0.15 * Math.abs(sway(p))), yaw: p * 2 }) },
    { name: '1,000 people', camera: (p: number) => ({ x: centre.x, y: centre.y, distance: 55, yaw: p * 3, pitch: 0.45 }), crowd: (time: number) => crowdAt(time, centre, 1000, 28) },
  ];
  return [...[DAY, NIGHT].flatMap((hour) => places.map((place) => ({ ...place, hour }))), { ...places[1]!, name: 'middle, 600×', hour: DAY, fast: true }];
}

/** Between two pictures: how long, how much of it the page worked on the first one, and how many seconds after the start of the scene. */
interface Gap {
  readonly gap: number;
  readonly work: number;
  readonly second: number;
}

/** Flies through a scene, and gives back all pictures and what the page did for each of them. */
async function fly({ view, speed }: City, scene: Scene, seconds: number): Promise<{ gaps: number[]; work: number[]; last: Picture; sharpness: number; slowestLater: Gap }> {
  const [gaps, work]: [number[], number[]] = [[], []];
  await speed(scene.fast ? 600 : 1);
  let [last, moving, slowestLater]: [Picture | undefined, number, Gap] = [undefined, 0, { gap: 0, work: 0, second: 0 }];
  const start = await picture();
  let [shown, sharpness] = [0, Infinity];
  view.onPicture = (p) => {
    // The first second is for shaders and buffers.
    if (last !== undefined && p.at - start > Math.min(1000, seconds * 200)) {
      gaps.push(p.at - last.at);
      work.push(p.work + moving);
      if (p.at - start > 5000 && p.at - last.at > slowestLater.gap) slowestLater = { gap: p.at - last.at, work: last.work, second: (p.at - start) / 1000 };
    }
    last = p;
    sharpness = Math.min(sharpness, p.sharpness);
    if (p.at - shown > 500 && gaps.length > 0) {
      shown = p.at;
      const { half, p95, slowest } = summary(gaps);
      byId('numbers').textContent = `half ${ms(half)} ms · 95% ${ms(p95)} ms · slowest ${ms(slowest)} ms · sharpness ${p.sharpness}`;
    }
  };
  for (let now = start; now - start < seconds * 1000; now = await picture()) {
    const before = performance.now();
    const time = now - start;
    if (scene.fast) view.time((scene.hour + time / 6000) % 24);
    view.look(scene.camera(time / 20_000), scene.crowd?.(time));
    moving = performance.now() - before;
  }
  view.onPicture = undefined;
  if (last === undefined) throw new Error('nothing was drawn. Was the window hidden?');
  return { gaps, work, last, sharpness, slowestLater };
}

/** What each part costs alone, until the graphics chip is done. */
async function partsOf(view: CityView, night: boolean): Promise<string> {
  const texts: string[] = [];
  const measure = async (part: Part, sharpness: number): Promise<number> => {
    const times: number[] = [];
    for (let i = 0; i < TIMES; i++) {
      await picture();
      times.push(view.measure(part, sharpness));
    }
    return summary(times).half;
  };
  for (const part of PARTS) {
    if ((part === 'lamps' || part === 'mirror') && !night) continue;
    for (const sharpness of part === 'picture' ? SHARPNESS : [SHARPNESS[0]]) texts.push(`${part}${part === 'picture' ? ` at ${sharpness}` : ''} ${(await measure(part, sharpness)).toFixed(1)}`);
  }
  return texts.join(', ');
}

interface City {
  readonly view: CityView;
  readonly map: CityMap;
  now(): Promise<CityNow>;
  /** Starts an event of the city. */
  event(type: string, place: { readonly facility: number } | { readonly line: number; readonly stop: number }): Promise<unknown>;
  /** Goes on quickly to this hour of the first day, or until it is so. */
  until(hour: number, is?: (now: CityNow) => boolean): Promise<CityNow>;
  readonly scenes: readonly Scene[];
  speed(times: number): Promise<unknown>;
  /** Starts or stops the rain, and waits until it is there. */
  rain(raining: boolean): Promise<void>;
  close(): void;
}

/** Opens a city with its simulation at midnight. The page asks it for the same as the page of the city does. */
async function open(character: string): Promise<City> {
  say(`Opening the ${character}…`);
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: `?character=${character}&size=city&seed=1` });
  const client = new WorkerClient(worker, { onError: (e) => say(e.message) });
  await client.ready;
  const ask = async <T>(kind: string, args?: Parameters<typeof client.query>[1]): Promise<T> => {
    const answer = await client.query(kind, args);
    if (!answer.ok) throw new Error(answer.error.message);
    return answer.result as unknown as T;
  };
  const speed = (times: number): Promise<unknown> => client.command({ k: 'setSpeed', speed: times });
  const map = await ask<CityMap>('city.map');
  const canvas = document.createElement('canvas');
  const place = byId('place');
  place.replaceChildren(canvas);
  canvas.style.transform = `scale(${Math.min(place.clientWidth / canvas.clientWidth, place.clientHeight / canvas.clientHeight)})`;
  const start = performance.now();
  const layout = layoutCity(map, character);
  const built = performance.now();
  const view = new CityView(canvas, map, layout, () => undefined);
  view.time(DAY);
  view.look(wholeCity(layout, canvas.clientWidth / canvas.clientHeight));
  const first = view.measure('picture', SHARPNESS[0]);
  write(`\n${character}, ${canvas.clientWidth} × ${canvas.clientHeight} points`);
  write(`  first picture after ${Math.round(performance.now() - start)} ms (layout ${Math.round(built - start)}, picture itself ${Math.round(first)}); graphics memory at sharpness ${SHARPNESS.map((s) => `${s}: ${Math.round(view.memory(s))} MB`).join(', ')}`);
  const now = (): Promise<CityNow> => ask<CityNow>('city.now');
  const until = async (hour: number, is = (_: CityNow): boolean => false): Promise<CityNow> => {
    // The last minutes are slower, so that the scene begins in time.
    for (const [times, end] of [[600, hour * HOUR - 180_000], [60, hour * HOUR]] as const) {
      if ((await now()).now >= end) continue;
      await speed(times);
      for (let city = await now(); city.now < end && !is(city); city = await now()) {
        say(`In the ${character}, it is ${Math.floor(city.now / HOUR)} o'clock. The next scene is at ${Math.floor(hour)} o'clock.`);
        await new Promise((done) => setTimeout(done, 200));
      }
    }
    await speed(1);
    return now();
  };
  /** Asks again and again, but never before the last answer has come. */
  const repeat = (often: number, what: () => Promise<void>): ReturnType<typeof setInterval> => {
    let asking = false;
    return setInterval(() => {
      if (asking) return;
      asking = true;
      void what().finally(() => (asking = false));
    }, often);
  };
  const asks = [repeat(MOVES, async () => view.hear(await ask<CityMoves>('city.moves', { since: view.heard }))), repeat(BUILDINGS, async () => view.city(buildingsOf(map, await ask<CityNow>('city.now'))))];
  let isRaining = false;
  return {
    view,
    map,
    now,
    until,
    event: (type, place) => client.command({ k: 'startEvent', type, ...place }),
    speed,
    rain: async (raining) => {
      if (raining === isRaining) return;
      isRaining = raining;
      await client.command({ k: 'setRain', raining });
      await new Promise((done) => setTimeout(done, SHOWER));
    },
    scenes: scenesOf(layout, map, canvas.clientWidth / canvas.clientHeight),
    close: () => {
      asks.forEach(clearInterval);
      worker.terminate();
      view.dispose();
    },
  };
}

/** `level`: another one than High, for which there are no limits. */
function writeScene(name: string, { gaps, work, last, sharpness, slowestLater }: Awaited<ReturnType<typeof fly>>, level?: Level): boolean {
  const [g, w] = [summary(gaps), summary(work)];
  const good = gaps.length > 0 && g.p95 <= 20 && w.p95 <= 8 && sharpness >= Math.min(1.25, devicePixelRatio) && slowestLater.gap <= 100;
  write(`  ${level !== undefined ? '    ' : good ? 'ok  ' : 'LATE'} ${(level ?? name).padEnd(28)} half ${ms(g.half)}  95% ${ms(g.p95)}  99% ${ms(g.p99)}  slowest ${ms(g.slowest)} | page 95% ${ms(w.p95)} | sharpness ${last.sharpness}, lowest ${sharpness} | ${last.calls} calls, ${(last.triangles / 1e6).toFixed(1)}M triangles${slowestLater.gap > 100 ? `, one picture after ${ms(slowestLater.gap).trim()}, page ${ms(slowestLater.work).trim()}, at second ${Math.round(slowestLater.second)}` : ''}`);
  return good;
}

async function run(what: () => Promise<void>): Promise<void> {
  for (const id of ['all', 'garden', 'events', 'garden-events', 'old-bus', 'long']) byId<HTMLButtonElement>(id).disabled = true;
  report.value = '';
  write(`Speed check, Phase 7 step 10, ${new Date().toISOString().slice(0, 16)}Z`);
  write(`${navigator.userAgent}; screen ${devicePixelRatio} pixels for each point`);
  if (!SAFARI) write('NOT SAFARI: these numbers do not count for the limits.');
  write('All times in ms. Limits: 95% of the pictures at most 20 after the one before, page at most 8, sharpness at least 1.25. They are for the quality High.');
  try {
    await what();
    say('Done. Please copy the report.');
  } catch (e) {
    write(`STOPPED: ${e instanceof Error ? e.message : String(e)}`);
    say('It stopped. The report says why.');
  }
  for (const id of ['all', 'garden', 'events', 'garden-events', 'old-bus', 'long']) byId<HTMLButtonElement>(id).disabled = false;
  byId('copy').hidden = false;
}

byId('wrong').hidden = SAFARI;

const check = (characters: readonly string[]) => (): void => void run(async () => {
  let [good, all] = [0, 0];
  for (const character of characters) {
    const city = await open(character);
    const { view, scenes, close } = city;
    await city.until(RUSH);
    for (const scene of scenes) {
      const name = `${scene.name}, ${scene.hour === NIGHT ? 'rainy night' : 'day'}`;
      say(`${character}: ${name} (${++all} of ${scenes.length * characters.length})`);
      view.time(scene.hour);
      await city.rain(scene.hour === NIGHT);
      if (writeScene(name, await fly(city, scene, SECONDS))) good++;
      write(`       alone: ${await partsOf(view, scene.hour === NIGHT)}`);
      if (scene.hour !== NIGHT || !HARDEST.includes(`${character}, ${scene.name}`)) continue;
      for (const level of OTHERS) {
        say(`${character}: ${name}, in ${level}`);
        view.quality(level);
        const flown = await fly(city, scene, SECONDS);
        writeScene(name, flown, level);
        write(`       ${Math.round(view.memory(flown.last.sharpness))} MB of graphics memory`);
      }
      view.quality('high');
    }
    close();
  }
  write(`\n${good} of ${all} scenes keep the limits.`);
});
byId('all').addEventListener('click', check(CITIES));
byId('garden').addEventListener('click', check(['garden-suburb']));

/** The most crowded moments of the city events (PHASE_7_PLAN.md §9, criterion 12), at their own hour of one day. */
const events = (characters: readonly string[], onlyBus = false) => (): void => void run(async () => {
  let [good, all] = [0, 0];
  for (const character of characters) {
    const city = await open(character);
    const { view, map, event, until } = city;
    const middleOf = (facility: number) => {
      const points = map.facilities[facility]!.footprint;
      return { x: points.reduce((sum, { x }) => sum + x, 0) / points.length, y: points.reduce((sum, { y }) => sum + y, 0) / points.length };
    };
    const show = async (name: string, hour: number, { x, y }: { readonly x: number; readonly y: number }): Promise<void> => {
      say(`${character}: ${name} (${++all} of ${(onlyBus ? 4 : 5) * characters.length})`);
      view.time(hour);
      if (writeScene(name, await fly(city, { name, hour, camera: (part) => ({ x, y, distance: 55, yaw: part * 3, pitch: 0.45 }) }, SECONDS))) good++;
    };
    const buildings = map.facilities.map(({ type }, facility) => ({ type, facility }));
    const centre = middleOf(buildings.length >> 1);
    const far = (facility: number): number => Math.hypot(middleOf(facility).x - centre.x, middleOf(facility).y - centre.y);
    const park = buildings.filter(({ type }) => type === 'park').map(({ facility }) => facility).reduce((a, b) => (far(a) < far(b) ? a : b));
    // Before 03:00, so that people plan for this evening.
    await event('park-concert', { facility: park });

    const { facilities } = await until(SECONDS < 5 ? 0.1 : 10);
    const office = buildings.filter(({ type }) => type === 'office').map(({ facility }) => facility).reduce((a, b) => (facilities[a]!.inside >= facilities[b]!.inside ? a : b));
    await event('fire-alarm', { facility: office });
    if (SECONDS >= 5) await until(10.03);
    await show(`emptied office, ${facilities[office]!.inside} people`, 10, middleOf(office));
    if (SECONDS >= 5) {
      const { vehicles } = await until(17.12);
      const full = vehicles.filter(({ line, broken }) => map.lines[line]!.kind === 'bus' && broken === undefined).reduce((a, b) => (a.riders.length >= b.riders.length ? a : b));
      // It breaks down at one of the next stops where there is room behind it.
      for (let stop = 1; stop < map.lines[full.line]!.stops.length - 1; stop++) await event('bus-breakdown', { line: full.line, stop });
      const isIt = ({ line, start, broken }: CityNow['vehicles'][number]): boolean => line === full.line && start === full.start && broken === true;
      const bus = (await until(17.5, (now) => now.vehicles.some(isIt))).vehicles.find(isIt);
      if (bus === undefined) write(`       no bus broke down in time`);
      else for (let time = 0; time < (onlyBus ? 3 : 1); time++) await show(`broken bus, ${full.riders.length} people`, 17.3, bus);
      if (onlyBus) {
        city.close();
        continue;
      }

      const evening = await until(19.5);
      await show(`concert, ${evening.facilities[park]!.inside} people`, 19.5, middleOf(park));
      await city.rain(true);
      await show('concert in the rain', 19.5, middleOf(park));
      await until(21.02);
      await show('end of the concert, rain', 21, middleOf(park));
    }
    city.close();
  }
  write(`\n${good} of ${all} scenes keep the limits.`);
});
byId('events').addEventListener('click', events(CITIES));
byId('garden-events').addEventListener('click', events(['garden-suburb']));
byId('old-bus').addEventListener('click', events(['old-town'], true));

/** The size of the memory of the page, where the browser tells it (not in Safari). */
const heap = (): number | undefined => (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;

byId('long').addEventListener('click', () => void run(async () => {
  const city = await open('grid-city');
  const { scenes, close } = city;
  await city.until(RUSH);
  const scene = scenes[1]!;
  const before = heap();
  for (let minute = 1; minute <= 10; minute++) {
    say(`Ten minutes in the grid city: minute ${minute}`);
    writeScene(`minute ${minute}`, await fly(city, scene, LONG / 10));
  }
  write(before === undefined ? '  This browser does not tell its memory.' : `  memory of the page: ${((heap()! - before) / 1e6).toFixed(1)} MB more than at the start`);
  close();
}));

byId('copy').addEventListener('click', () => {
  report.select();
  void navigator.clipboard.writeText(report.value).then(() => say('Copied.'), () => say('Please copy the marked text by hand.'));
});
