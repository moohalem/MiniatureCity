import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSimulation, loadCity, simTime, type CityCitizen, type CityMap, type CityNow } from '@cityscape/sim-host';
import { expect, test, type Page } from '@playwright/test';
import { fitMap, toCanvas } from '../src/map.js';

/**
 * The built page (apps/web/dist/app, from `pnpm build`). A0-5 (PHASE_0_PLAN §6.2 "Browser"): it
 * boots its simulation worker with the city; the clock advances at 1×, 5× and 600× with achieved-speed telemetry
 * within ±10% of the requested speed; pause stops game time; resume continues; no console errors.
 * The page is served by request interception, so no server is needed.
 */
const app = fileURLToPath(new URL('../dist/app/', import.meta.url));
const ORIGIN = 'http://cityscape.test';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.map': 'application/json' };

/** Without WebGL, the page shows the flat map. The test machines have no graphics chip, so the 3D view would take the processor from the simulation. */
const noWebGl = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...more: unknown[]) {
      return kind.startsWith('webgl') ? null : (original as (...args: unknown[]) => unknown).call(this, kind, ...more);
    } as typeof original;
  });

async function open(page: Page, { path = '', search = '', state = 'running', in3d = false, small = false }: { path?: string; search?: string; state?: string; in3d?: boolean; small?: boolean } = {}): Promise<string[]> {
  // The processor draws the 3D view here, so it is small, and in the lowest quality.
  if (in3d) {
    await page.setViewportSize({ width: 640, height: 480 });
    await page.addInitScript(() => void (localStorage.getItem('quality') ?? localStorage.setItem('quality', 'low')));
    // The first picture takes the longest, and a city starts at 600×. On a slow machine, people would be at work before that picture is there.
    if (small) await page.addInitScript(() => {
      let styled = false;
      new MutationObserver((_, observer) => {
        if (!styled && document.head !== null) {
          styled = true;
          document.head.append(Object.assign(document.createElement('style'), { textContent: '#scene { width: 160px !important; height: 120px !important; min-height: 0 !important; }' }));
        }
        if (document.getElementById('status')?.dataset['state'] !== 'running') return;
        observer.disconnect();
        document.getElementById('speed-1')!.click();
      }).observe(document, { subtree: true, childList: true, attributes: true });
    });
  }
  else await noWebGl(page);
  if (!existsSync(join(app, 'index.html'))) throw new Error('apps/web/dist/app is missing: run `pnpm build` first');
  const problems: string[] = [];
  page.on('console', (m) => {
    // A note about the speed of the software that draws in place of a graphics chip. It comes with every picture that a test takes.
    if (m.text().includes('GPU stall due to ReadPixels')) return;
    if (!in3d && m.text().includes('Error creating WebGL context')) return;
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = normalize(join(app, path === '/' ? 'index.html' : path));
    if (!file.startsWith(app) || !existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
  });
  await page.goto(`${ORIGIN}/${path}${search}`);
  if (path === '') await expect(page.locator('#status')).toHaveAttribute('data-state', state, { timeout: 30_000 });
  return problems;
}

const now = (page: Page): Promise<number> => page.locator('#clock').getAttribute('data-now').then(Number);
const achieved = (page: Page): Promise<number> => page.locator('#achieved').getAttribute('data-speed').then(Number);

/** Game ms advanced per wall ms over `ms` of wall time, measured in the page. */
async function measured(page: Page, ms: number): Promise<number> {
  return page.evaluate(async (wait) => {
    const read = (): number => Number(document.getElementById('clock')?.dataset['now']);
    const t0 = performance.now();
    const g0 = read();
    await new Promise((r) => setTimeout(r, wait));
    return (read() - g0) / (performance.now() - t0);
  }, ms);
}

test('the simulation runs in the worker, not on the page thread', () => {
  const assets = join(app, 'assets');
  // A string from Simulation's constructor marks the simulation code.
  const marker = 'a simulation needs at least one domain module';
  const simulation = readdirSync(assets).filter((f) => f.endsWith('.js') && readFileSync(join(assets, f), 'utf8').includes(marker));
  expect(simulation).toEqual([expect.stringMatching(/^worker-/)]);
  // The pages only start it as a worker. What they load themselves has another name.
  for (const page of ['index.html', 'measure.html']) {
    const html = readFileSync(join(app, page), 'utf8');
    const loaded = [...html.matchAll(/assets\/([^"]+\.js)/g)].map((m) => m[1]!);
    expect(loaded.length).toBeGreaterThan(0);
    for (const f of loaded) expect(readFileSync(join(assets, f), 'utf8')).not.toContain(marker);
  }
});

test('A0-5: clock, speeds 1×/5×/600× with achieved speed within ±10%, pause and resume', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = await open(page);
  await page.locator('#show-map').click();
  await expect(page.locator('#requested')).toHaveText('600×');

  for (const speed of [1, 5, 600] as const) {
    await page.locator(`#speed-${speed}`).click();
    await expect(page.locator('#requested')).toHaveAttribute('data-speed', String(speed));
    await expect(page.locator(`#speed-${speed}`)).toHaveAttribute('aria-pressed', 'true');
    // The achieved speed is averaged over one wall second; wait for the window to fill.
    await expect.poll(() => achieved(page), { timeout: 10_000, intervals: [250] }).toBeGreaterThanOrEqual(speed * 0.9);
    await expect.poll(() => achieved(page), { timeout: 10_000, intervals: [250] }).toBeLessThanOrEqual(speed * 1.1);
    // Independent check from the page's own clock: game time really advances at about that rate.
    const rate = await measured(page, 1500);
    expect(rate, `game ms per wall ms at ${speed}×`).toBeGreaterThan(speed * 0.8);
    expect(rate, `game ms per wall ms at ${speed}×`).toBeLessThan(speed * 1.2);
  }

  await page.locator('#pause').click();
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'paused');
  await expect(page.locator('#achieved')).toHaveAttribute('data-speed', '0');
  const paused = await now(page);
  await page.waitForTimeout(1000);
  expect(await now(page)).toBe(paused);

  await page.locator('#speed-5').click();
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'running');
  await expect.poll(() => now(page), { timeout: 5000 }).toBeGreaterThan(paused);
  const rate = await measured(page, 1000);
  expect(rate).toBeGreaterThan(5 * 0.7);
  expect(rate).toBeLessThan(5 * 1.3);
  await expect(page.locator('#clock')).toHaveText(/^Day 1 · \d\d:\d\d:\d\d$/);
  expect(problems).toEqual([]);
});

test('the map shows the district, and the inspector a person and a building', async ({ page }) => {
  const problems = await open(page);
  await page.locator('#show-map').click();
  await page.locator('#pause').click();
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'paused');
  const map = page.locator('#map');
  const inspector = page.locator('#inspector');
  const picture = (): Promise<string> => map.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  await expect(inspector).toHaveText(/^Click on a person, a building, a bus stop, a bus, a train or a car\.\nThe city has [\d,.]+ in money\nLast week: no payday yet$/);
  const colours = await map.evaluate((c) => {
    const { width, height } = c as HTMLCanvasElement;
    return new Set(new Uint32Array((c as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, width, height).data.buffer)).size;
  });
  expect(colours).toBeGreaterThan(10);

  const before = await picture();
  await page.locator('#person').fill('3');
  // It is still night: at 600×, 03:00 is 18 seconds after the start.
  await expect(inspector).toContainText('Person 3: student\nNow: sleeping at home');
  await expect.poll(picture).not.toBe(before);

  // A parent of person 3 is a button.
  await page.locator('#people').getByRole('button', { name: 'Person 0', exact: true }).click();
  await expect(inspector).toContainText('Person 0: adult');
  await expect(page.locator('#person')).toHaveValue('0');

  // The school is at x 355 to 445 and y 135 to 185 of a district that is 1800 metres wide.
  const spot = await map.evaluate((c) => {
    const scale = (c.clientWidth - 32) / 1800;
    return { x: 16 + 400 * scale, y: c.clientHeight - 16 - (160 - 24) * scale };
  });
  await map.click({ position: spot });
  await expect(inspector).toContainText(/^Building \d+: school\nClosed\nPeople inside: 0\nMoney: 0\.00\nLast week: no payday yet$/);
  await expect(page.locator('#person')).toHaveValue('');

  // It rains on the whole map as soon as the city goes on, until the button is pressed again.
  const corner = (): Promise<number> => map.evaluate((c) => {
    const pixel = document.createElement('canvas').getContext('2d')!;
    pixel.drawImage(c as HTMLCanvasElement, 0, 0);
    return pixel.getImageData(1, 1, 1, 1).data[3]!;
  });
  const rain = page.locator('#rain');
  for (const raining of [true, false]) {
    expect(await corner() > 0).toBe(!raining);
    await rain.click();
    await expect(rain).toHaveAttribute('aria-pressed', String(raining));
    await page.locator('#speed-5').click();
    await expect.poll(async () => (await corner()) > 0).toBe(raining);
  }
  expect(problems).toEqual([]);
});

test('the form opens a generated city, and the address keeps the choice', async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator('#city')).toHaveText('');
  // The form offers what the pack has.
  const { sections } = JSON.parse(readFileSync(fileURLToPath(new URL('../../../packs/cities/pack.json', import.meta.url)), 'utf8')) as { sections: Record<'characters' | 'sizes', { id: string }[]> };
  const offered = (id: string): Promise<string[]> => page.locator(`${id} option`).evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
  expect(await offered('#character')).toEqual(['', ...sections.characters.map((c) => c.id)]);
  expect(await offered('#size')).toEqual(sections.sizes.map((s) => s.id));

  await page.locator('#character').selectOption('old-town');
  await page.locator('#seed').fill('7');
  await page.locator('#events').selectOption('off');
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(page).toHaveURL(`${ORIGIN}/?character=old-town&size=town&seed=7&events=off`);
  await expect(page.locator('#city')).toHaveText(/^7\d\d × 7\d\d m · 1\d\.\d km of streets · \d\d blocks of 0\.\d hectares on average · 486 lots · 41% of the junctions are four-way · 190 buildings · 60% of the beds are in apartments · 35% of the businesses are on the main street$/);
  await expect(page.locator('#status')).toHaveAttribute('data-state', 'running');
  await expect(page.locator('#character')).toHaveValue('old-town');
  await expect(page.locator('#seed')).toHaveValue('7');
  await expect(page.locator('#events')).toHaveValue('off');
  // The run starts at midnight.
  await page.locator('#person').fill('999');
  await expect(page.locator('#inspector')).toContainText(/^Person 999: \w+\nNow: sleeping at home/);
  await page.locator('#show-map').click();
  await expect.poll(() => page.locator('#map').evaluate((c) => (c as HTMLCanvasElement).width)).toBeGreaterThan(300);
  // Streets fill the whole width of the map: something is drawn close to both sides.
  const drawn = await page.locator('#map').evaluate((c) => {
    const { width, height } = c as HTMLCanvasElement;
    const { data } = (c as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, width, height);
    const columns = data.reduce((seen, v, i) => (v > 0 ? seen.add(Math.floor(i / 4) % width) : seen), new Set<number>());
    return [Math.min(...columns) < 60, Math.max(...columns) > width - 60];
  });
  expect(drawn).toEqual([true, true]);

  // A bus stop tells which buses come.
  const pack = (name: string): string => readFileSync(fileURLToPath(new URL(`../../../packs/${name}/pack.json`, import.meta.url)), 'utf8');
  const { config, modules, simulation, queries } = loadCity(pack('core'), 7, { packText: pack('cities'), character: 'old-town', size: 'town' });
  const city = queries['city.map'](createSimulation(config, modules(), simulation), {}) as CityMap;
  const stop = city.busStops.find(({ calls }) => calls[0]!.stop === 1)!;
  await page.locator('#map').click({ position: toCanvas(fitMap(city, await page.locator('#map').evaluate((c) => c.clientWidth)), stop) });
  await expect(page.locator('#inspector')).toContainText(/^Bus stop, with the next buses by the timetable\nBus \d+ to the [a-z-]+: \d\d:\d\d, /);
  expect(problems).toEqual([]);
});

test('an address with a wrong choice shows why there is no city, and the form is still there', async ({ page }) => {
  for (const [search, why] of [
    ['?character=new-town', "no character 'new-town'"],
    ['?character=old-town&size=village', "no size 'village'"],
    ['?seed=-1', 'seed: must be a u32'],
  ] as const) {
    await open(page, { search, state: 'failed' });
    await expect(page.locator('#status')).toContainText(why);
    await expect(page.getByRole('button', { name: 'Open' })).toBeEnabled();
  }
});

/** How many colours the 3D view shows, counted on a picture of it. */
async function coloursIn3d(page: Page): Promise<number> {
  const png = (await page.locator('#scene').screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const ctx = new OffscreenCanvas(picture.width, picture.height).getContext('2d')!;
    ctx.drawImage(picture, 0, 0);
    return new Set(new Uint32Array(ctx.getImageData(0, 0, picture.width, picture.height).data.buffer)).size;
  }, png);
}

/** Who is the first to go to work by car, and who by bus, on the first day of a town? And when are they on the road? */
function commuters(character: string): { readonly [by in 'car' | 'bus']: { readonly citizen: number; readonly at: number } } {
  const pack = (name: string): string => readFileSync(new URL(`../../../packs/${name}/pack.json`, import.meta.url), 'utf8');
  const { config, modules, simulation, queries } = loadCity(pack('core'), 1, { packText: pack('cities'), character, size: 'town' });
  const sim = createSimulation(config, modules(), { ...simulation, audit: 'off' });
  const goesToWork = (citizen: number): boolean => (queries['city.citizen']!(sim, { citizen }) as unknown as CityCitizen).goal === 'work';
  let [car, bus]: ({ citizen: number; at: number } | undefined)[] = [];
  for (let at = 6 * 3_600_000; car === undefined || bus === undefined; at += 30_000) {
    sim.advanceTo(simTime(at));
    const now = queries['city.now']!(sim, {}) as unknown as CityNow;
    const [driver, rider] = [now.cars.map(({ people }) => people[0]!).find(goesToWork), now.vehicles.flatMap(({ riders }) => riders).find(goesToWork)];
    if (driver !== undefined) car ??= { citizen: driver, at };
    if (rider !== undefined) bus ??= { citizen: rider, at };
  }
  return { car, bus };
}

test.describe('in 3D', () => {
  // One after the other: each of them needs the whole processor.
  test.describe.configure({ mode: 'default' });

  for (const search of ['', ...['grid-city', 'old-town', 'garden-suburb'].flatMap((character) => ['town', 'city'].map((size) => `?character=${character}&size=${size}`))]) {
    test(`the city is there in 3D: ${search || 'the district'}`, async ({ page }) => {
      test.setTimeout(240_000);
      const problems = await open(page, { search, in3d: true, small: true });
      await page.locator('#pause').click();
      await expect.poll(() => coloursIn3d(page), { timeout: 150_000 }).toBeGreaterThan(20);
      await expect(page.locator('#no-3d')).toHaveText('');
      expect(problems).toEqual([]);
    });
  }

  test('the quality changes at once, the camera stays, and the page remembers it, also in the rain', async ({ page }) => {
    test.setTimeout(240_000);
    const problems = await open(page, { search: '?character=grid-city', in3d: true });
    // Nothing of the page lies over the picture.
    await page.addStyleTag({ content: '#scene { width: 300px !important; height: 200px !important; min-height: 0 !important; } #bar { position: static !important; } #camera { opacity: 0; }' });
    const quality = page.locator('#quality');
    await expect(quality).toHaveValue('low', { timeout: 60_000 });
    const picture = async (): Promise<string> => (await page.locator('#scene').screenshot()).toString('base64');
    // Near enough for the mirror, and a street with lamps is in the picture: on a rainy night, only the glow of lights tells Medium from Low.
    for (let i = 0; i < 5; i++) await page.locator('#nearer').click();
    await page.locator('#rain').click();
    await page.waitForTimeout(3000);
    await page.locator('#pause').click();
    await expect(page.locator('#status')).toHaveAttribute('data-state', 'paused');
    /** The picture of a level when nothing changes any more. */
    const still = async (): Promise<string> => {
      let [before, now] = ['', await picture()];
      while (before !== now) {
        await page.waitForTimeout(500);
        [before, now] = [now, await picture()];
      }
      return now;
    };
    const low = await still();
    const pictures = [low];
    for (const level of ['medium', 'high', 'ultra']) {
      await quality.selectOption(level);
      pictures.push(await still());
    }
    expect(new Set(pictures).size).toBe(4);
    await quality.selectOption('low');
    expect(await still()).toBe(low);
    await quality.selectOption('medium');
    await page.reload();
    await expect(quality).toHaveValue('medium', { timeout: 60_000 });
    expect(problems).toEqual([]);
    // The page is large again now. Its last pictures would take the time of the next test.
    await page.goto('about:blank');
  });

  test('a click selects a building, and "Whole city" always leads back', async ({ page }) => {
    test.setTimeout(240_000);
    const problems = await open(page, { search: '?character=old-town', in3d: true });
    await page.locator('#pause').click();
    const scene = page.locator('#scene');
    const picture = async (): Promise<string> => (await scene.screenshot()).toString('base64');
    /** The picture when the camera has stopped. */
    const still = async (): Promise<string> => {
      let [before, now] = ['', await picture()];
      while (before !== now) [before, now] = [now, await picture()];
      return now;
    };
    // As long as in the tests above: this picture is larger, and a slow test machine needs about a minute for the first one.
    await expect.poll(() => coloursIn3d(page), { timeout: 150_000 }).toBeGreaterThan(20);
    // Not before: while the page draws its first picture, it cannot show that the city has stopped.
    await expect(page.locator('#status')).toHaveAttribute('data-state', 'paused');
    const start = await still();

    const { width, height } = (await scene.boundingBox())!;
    const inspector = page.locator('#inspector');
    for (let k = 0; k < 40 && !(await inspector.textContent())!.startsWith('Building'); k++) {
      await scene.click({ position: { x: width * (0.3 + 0.01 * k), y: height / 2 } });
      await page.waitForTimeout(50);
    }
    await expect(inspector).toContainText(/^Building \d+: /);
    // The building is marked, until a click on the land around the city.
    await expect.poll(picture, { timeout: 20_000 }).not.toBe(start);
    await scene.click({ position: { x: 5, y: height / 2 } });
    await expect(inspector).toHaveText(/^Click on a person, a building, a bus stop, a bus, a train or a car\.\nThe city has [\d,.]+ in money\nLast week: no payday yet$/);
    // An empty lot is only decoration.
    for (let k = 0; k < 40 && !(await inspector.textContent())!.includes('only decoration'); k++) {
      await scene.click({ position: { x: width * (0.3 + 0.01 * k), y: height * 0.55 } });
      await page.waitForTimeout(50);
    }
    await expect(inspector).toContainText(/^A .+\. It is only decoration/);
    await scene.click({ position: { x: 5, y: height / 2 } });

    // As far away as a hand can bring it.
    await scene.hover();
    for (const [x, y] of [[0, -400], [90, 0], [0, 900], [0, -3000]] as const) await page.mouse.wheel(x, y);
    await page.mouse.down();
    await page.mouse.move(5, 5, { steps: 4 });
    await page.mouse.up();
    for (const button of ['turn-left', 'look-flat', 'look-flat', 'nearer', 'look-down', 'turn-right', 'further']) await page.locator(`#${button}`).click();
    expect(await still()).not.toBe(start);
    await page.locator('#whole-city').click();
    // The mouse is no longer on the picture.
    await expect.poll(still, { timeout: 60_000 }).toBe(start);
    expect(problems).toEqual([]);
  });

  test('the camera follows people to work, by car and by bus, at 1×, 30× and 600×', async ({ page }) => {
    test.setTimeout(600_000);
    const { car, bus } = commuters('garden-suburb');
    const problems = await open(page, { search: '?character=garden-suburb', in3d: true, small: true });
    // The bar at the top must not hide the picture, and a small one is fast enough to follow.
    await page.setViewportSize({ width: 480, height: 900 });
    await page.addStyleTag({ content: '#scene { width: 300px !important; height: 300px !important; min-height: 0 !important; }' });
    const inspector = page.locator('#inspector');
    // A picture takes seconds here, and a normal click waits for the next one.
    const speed = (times: number): Promise<void> => page.locator(`#speed-${times}`).dispatchEvent('click');
    /** Is the mark above the selected person in the middle of the picture? Then the camera is with them. */
    const isInTheMiddle = async (): Promise<boolean> => {
      const png = (await page.locator('#scene').screenshot()).toString('base64');
      return page.evaluate(async (data) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const { width, height } = picture;
        const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
        ctx.drawImage(picture, 0, 0);
        const colours = ctx.getImageData(width * 0.4, height * 0.25, width * 0.2, height * 0.4).data;
        let count = 0;
        // Magenta, darker in the shade.
        for (let i = 0; i < colours.length; i += 4) {
          const [red, green, blue] = [colours[i]!, colours[i + 1]!, colours[i + 2]!];
          if (red > 60 && green < red * 0.4 && blue > red * 0.3 && blue < red * 0.8) count++;
        }
        return count > 10;
      }, png);
    };
    const isFollowed = (): Promise<void> => expect.poll(isInTheMiddle, { timeout: 90_000 }).toBe(true);

    // The flat map leaves the processor to the simulation.
    await page.locator('#show-map').click();
    // The pictures that were already ordered must be done first. Else the page stands still for seconds, which are hours of the city at 600×.
    await page.screenshot();
    // Slower and slower, so that a busy machine does not miss the ride: at each speed, it can be ten seconds late.
    for (const [times, minutes] of [[600, 120], [120, 25], [30, 8]] as const) {
      await speed(times);
      await expect.poll(() => now(page), { timeout: 120_000, intervals: [50] }).toBeGreaterThan(car.at - minutes * 60_000);
    }
    // If this fails, the ride was missed, and what follows cannot work.
    expect(await now(page)).toBeLessThan(car.at);
    await speed(1);
    await page.locator('#show-3d').click();
    await page.locator('#person').fill(String(car.citizen));
    await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'true');
    await isFollowed();
    await speed(5);
    await expect(inspector).toContainText(/to work, in a car/, { timeout: 240_000 });
    await speed(1);
    await isFollowed();
    await expect(inspector).toContainText('in a car');
    await speed(30);
    await expect(inspector).toContainText(/Now: working in building/, { timeout: 60_000 });
    // The bus leaves soon.
    await speed(1);
    await isFollowed();

    await page.locator('#person').fill(String(bus.citizen));
    await speed(30);
    await expect(inspector).toContainText(/to work, in bus/, { timeout: 180_000 });
    await isFollowed();
    await speed(600);
    await expect(inspector).toContainText(/Now: working in building/, { timeout: 30_000 });
    await isFollowed();
    // Whoever moves the camera away stays where they are.
    await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'true');
    const { x, y } = (await page.locator('#scene').boundingBox())!;
    await page.mouse.move(x + 100, y + 100);
    await page.mouse.down();
    await page.mouse.move(x + 200, y + 150, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('#follow')).toHaveAttribute('aria-pressed', 'false');
    expect(problems).toEqual([]);
  });

  test('the speed check flies through a scene and writes a report', async ({ page }) => {
    test.setTimeout(240_000);
    const problems = await open(page, { path: 'measure.html', search: '?seconds=0.5', in3d: true });
    // Its picture always has 1600 × 1000 points, which is too many for a machine that draws with the processor.
    await page.addStyleTag({ content: '#place canvas { width: 320px !important; height: 300px !important; }' });
    await page.locator('#all').click();
    // The numbers of a machine without a graphics chip say nothing. It is enough that there are some.
    await expect(page.locator('#report')).toHaveValue(/first picture after \d+ ms[^]*(ok|LATE) +quiet street, day .* calls, .*triangles\n +alone: shadows [\d.]+, ground [\d.]+, houses [\d.]+, trees [\d.]+, life [\d.]+, picture at 1.75 [\d.]+, picture at 1.25 /, { timeout: 200_000 });
    expect(problems).toEqual([]);
  });

  test('the speed check shows a fire alarm', async ({ page }) => {
    test.setTimeout(120_000);
    const problems = await open(page, { path: 'measure.html', search: '?seconds=0.5', in3d: true });
    await page.addStyleTag({ content: '#place canvas { width: 320px !important; height: 300px !important; }' });
    await page.locator('#events').click();
    await expect(page.locator('#report')).toHaveValue(/(ok|LATE) +emptied office, \d+ people .*triangles/, { timeout: 100_000 });
    expect(problems).toEqual([]);
  });
});

test('without WebGL, the page says so and shows the flat map', async ({ page }) => {
  await open(page);
  await expect(page.locator('#no-3d')).toContainText('This browser cannot show the city in 3D');
  await expect(page.locator('#show-3d')).toBeDisabled();
  await expect(page.locator('#map')).toBeVisible();
});
