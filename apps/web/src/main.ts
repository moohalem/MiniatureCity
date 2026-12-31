/**
 * The page's entry: starts the simulation worker (ADR-003) with the city of the page's address, and
 * shows the clock, the city in 3D or as a flat map, and the inspector. The page only asks questions and sends commands; the
 * simulation runs in the worker.
 */
import { CityView, layoutCity, QUALITY, type Level, type Picked, type Target } from '@cityscape/presentation';
import { WorkerClient, type CityCitizen, type CityMap, type CityMoney, type CityMoves, type CityNow, type CityStop } from '@cityscape/sim-host';
import { buildingsOf } from './buildings.js';
import { readChoice } from './choice.js';
import { ClockView, SHELL_SPEEDS, type ButtonElement, type ShellSpeed, type TextElement } from './clock-view.js';
import { describeCity, describeEvent, describeSelection, peopleAround } from './inspector.js';
import { drawGround, drawMap, fitMap, pick, type Selection } from './map.js';

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`#${id} is missing from index.html`);
  return el as T;
};

const speeds = {} as Record<ShellSpeed, ButtonElement>;
for (const s of SHELL_SPEEDS) speeds[s] = byId<HTMLButtonElement>(`speed-${s}`);

const view = new ClockView({
  clock: byId<HTMLElement>('clock') as TextElement,
  requested: byId<HTMLElement>('requested') as TextElement,
  achieved: byId<HTMLElement>('achieved') as TextElement,
  lowest: byId<HTMLElement>('lowest') as TextElement,
  status: byId<HTMLElement>('status') as TextElement,
  pause: byId<HTMLButtonElement>('pause'),
  speeds,
});

/** In a pause, the button already shows the rain that starts when the city goes on. */
const rain = byId<HTMLButtonElement>('rain');
rain.addEventListener('click', () => {
  const raining = rain.ariaPressed !== 'true';
  rain.ariaPressed = String(raining);
  void client.command({ k: 'setRain', raining });
});

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: location.search });
const client = new WorkerClient(worker, { onFrame: (h) => view.frame(h), onError: (e) => view.error(e) });
view.bind(client);
client.ready.then(
  (r) => {
    view.ready(r.speed, r.paused);
    rain.disabled = false;
  },
  () => undefined, // reported through onError
);

// The form opens the page again, with the choice in its address.
for (const [id, value] of Object.entries(readChoice(location.search))) byId<HTMLInputElement | HTMLSelectElement>(id).value = String(value);

const canvas = byId<HTMLCanvasElement>('map');
const field = byId<HTMLInputElement>('person');
const inspector = byId<HTMLElement>('inspector');
const holiday = byId('holiday');
const people = byId('people');
const follow = byId<HTMLButtonElement>('follow');

async function ask<T>(kind: string, args?: Parameters<typeof client.query>[1]): Promise<T> {
  const r = await client.query(kind, args);
  if (!r.ok) throw new Error(`${kind}: ${r.error.message}`);
  return r.result as unknown as T;
}

/** In 3D, the page asks this often who moves where, and how it is in the buildings, in ms. In between, the view moves everybody by itself. */
const [MOVES, BUILDINGS] = [100, 500];

const city3d = byId('city-3d');
/** Shows the city in 3D or the flat map. The other one is not drawn. */
function show(in3d: boolean): void {
  city3d.hidden = !in3d;
  canvas.hidden = in3d;
  byId('show-3d').ariaPressed = String(in3d);
  byId('show-map').ariaPressed = String(!in3d);
}
byId('show-3d').addEventListener('click', () => show(true));
byId('show-map').addEventListener('click', () => show(false));

/** The city in 3D with its buttons, or nothing if the browser cannot draw it. Then the flat map is there. */
function start3d(map: CityMap, onPick: ConstructorParameters<typeof CityView>[3]): CityView | undefined {
  try {
    const view = new CityView(byId<HTMLCanvasElement>('scene'), map, layoutCity(map, readChoice(location.search).character), onPick);
    const buttons: Readonly<Record<string, () => void>> = {
      'turn-left': () => view.turn(-1 / 12),
      'turn-right': () => view.turn(1 / 12),
      'look-down': () => view.turn(0, 1 / 30),
      'look-flat': () => view.turn(0, -1 / 30),
      nearer: () => view.zoom(0.6),
      further: () => view.zoom(1 / 0.6),
      'whole-city': () => view.home(),
      follow: () => view.follow(!view.follows),
    };
    for (const [id, move] of Object.entries(buttons)) byId(id).addEventListener('click', move);
    const quality = byId<HTMLSelectElement>('quality');
    const remembered = localStorage.getItem('quality');
    if (remembered !== null && remembered in QUALITY) quality.value = remembered;
    view.quality(quality.value as Level);
    quality.addEventListener('change', () => {
      localStorage.setItem('quality', quality.value);
      view.quality(quality.value as Level);
    });
    let pictures = 0;
    view.onPicture = () => pictures++;
    // Often enough to see a change, and slow enough to read.
    const EVERY = 2;
    setInterval(() => {
      byId('pictures').textContent = pictures === 0 || city3d.hidden ? '' : `${Math.round(pictures / EVERY)} pictures a second, sharpness ${view.sharpness}`;
      pictures = 0;
    }, EVERY * 1000);
    return view;
  } catch (e) {
    show(false);
    byId<HTMLButtonElement>('show-3d').disabled = true;
    byId('no-3d').textContent = `This browser cannot show the city in 3D: ${e instanceof Error ? e.message : String(e)}`;
    return undefined;
  }
}

/** A car stands for its driver. A bus or a train has a number made of its line and the start of its trip. */
function selectionOf(picked: Exclude<Picked, { kind: 'lot' }>, lines: number): Selection {
  if (picked.kind === 'building' || picked.kind === 'stop') return picked;
  if (picked.kind === 'person' || picked.kind === 'car') return { kind: 'person', citizen: picked.id };
  const line = picked.id % lines;
  return { kind: 'vehicle', line, start: (picked.id - line) / lines };
}

function targetOf(selected: Selection | undefined, person: CityCitizen | undefined, lines: CityMap['lines']): Target | undefined {
  if (selected === undefined || selected.kind === 'building' || selected.kind === 'stop') return selected;
  if (selected.kind === 'vehicle') return { kind: lines[selected.line]!.kind, id: selected.start * lines.length + selected.line };
  const inside = person?.place;
  return person === undefined ? undefined : { kind: 'person', id: selected.citizen, ...(inside === undefined ? {} : { inside }) };
}

async function showMap(): Promise<void> {
  const map = await ask<CityMap>('city.map');
  byId('city').textContent = describeCity(map);
  const ctx = canvas.getContext('2d')!;
  /** What never moves. It is drawn again only when the size of the map changes. */
  const ground = document.createElement('canvas');
  const groundCtx = ground.getContext('2d')!;
  let view = fitMap(map, 0);
  let selection: Selection | undefined;
  let now = await ask<CityNow>('city.now');
  /** An empty lot that was clicked last, unless something else is selected. */
  let freeLot: string | undefined;
  /** Whom the camera follows as soon as the view has the answer about them. */
  let goTo: Selection | undefined;
  const select = (to: Selection | undefined): void => {
    selection = goTo = to;
    freeLot = undefined;
    field.value = to?.kind === 'person' ? String(to.citizen) : '';
  };
  const view3d = start3d(map, (picked) => {
    select(picked === undefined || picked.kind === 'lot' ? undefined : selectionOf(picked, map.lines.length));
    if (picked?.kind === 'lot') freeLot = picked.use;
  });

  canvas.addEventListener('click', (e) => {
    select(pick(view, map, now, { x: e.offsetX, y: e.offsetY }));
  });
  field.addEventListener('input', () => {
    selection = goTo = field.value === '' ? undefined : { kind: 'person', citizen: field.valueAsNumber };
  });

  /** The people around the selected person, as buttons that select them. They are made again only when they change. */
  let shown = '';
  const showPeople = (person?: CityCitizen): void => {
    const groups = person === undefined ? [] : peopleAround(person);
    if (JSON.stringify(groups) === shown) return;
    shown = JSON.stringify(groups);
    people.replaceChildren(
      ...groups.map(({ title, people: citizens }) => {
        const line = document.createElement('p');
        line.append(`${title}: `);
        for (const citizen of citizens) {
          const button = document.createElement('button');
          button.textContent = `Person ${citizen}`;
          button.addEventListener('click', () => select({ kind: 'person', citizen }));
          line.append(button, ' ');
        }
        return line;
      }),
    );
  };

  /** What has happened today, as buttons that show the place. */
  let events = '';
  const showEvents = (): void => {
    const lines = now.events.map((event) => describeEvent(event, now.now));
    if (lines.join() === events) return;
    events = lines.join();
    byId('today').replaceChildren(
      ...now.events.map((event, i) => {
        const button = document.createElement('button');
        button.textContent = lines[i]!;
        button.addEventListener('click', () => view3d?.goTo(event));
        return button;
      }),
    );
  };

  let [askedMoves, askedNow]: [number, number] = [-Infinity, -Infinity];
  let shownFor: Selection | undefined;
  for (;;) {
    const frame = await new Promise(requestAnimationFrame);
    const selected = selection;
    if (view3d !== undefined && !city3d.hidden) {
      if (frame - askedMoves >= MOVES) {
        askedMoves = frame;
        const moves = await ask<CityMoves>('city.moves', { since: view3d.heard });
        view3d.hear(moves);
        view3d.time((moves.now / 3_600_000) % 24);
      }
      if (frame - askedNow < BUILDINGS && selected === shownFor) continue;
    }
    [askedNow, shownFor] = [frame, selected];
    const [latest, answer, atStop, account] = await Promise.all([
      ask<CityNow>('city.now'),
      selected?.kind === 'person' ? client.query('city.citizen', { citizen: selected.citizen }) : undefined,
      selected?.kind === 'stop' ? ask<CityStop>('city.stop', { stop: selected.stop }) : undefined,
      selected === undefined || selected.kind === 'building' ? client.query('city.money', selected && { facility: selected.facility }) : undefined,
    ]);
    now = latest;
    holiday.hidden = !now.holiday;
    showEvents();
    // Without an answer, there is nobody with that number.
    const person = answer?.ok === true ? (answer.result as unknown as CityCitizen) : undefined;
    // Without an answer, nobody works in that building.
    const money = account?.ok === true ? (account.result as unknown as CityMoney) : undefined;

    view3d?.city(buildingsOf(map, now));
    view3d?.mark(targetOf(selected, person, map.lines));
    if (goTo !== undefined && goTo === selected) {
      if (goTo.kind !== 'building' && goTo.kind !== 'stop') view3d?.follow();
      goTo = undefined;
    }
    follow.hidden = selected === undefined || selected.kind === 'building' || selected.kind === 'stop';
    follow.ariaPressed = String(view3d?.follows ?? false);
    if (!canvas.hidden) {
      if (view.width !== canvas.clientWidth || canvas.width !== Math.round(view.width * devicePixelRatio)) {
        view = fitMap(map, canvas.clientWidth);
        for (const c of [canvas, ground]) {
          c.width = Math.round(view.width * devicePixelRatio);
          c.height = Math.round(view.height * devicePixelRatio);
        }
        groundCtx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
        drawGround(groundCtx, view, map);
      }
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      drawMap(ctx, view, map, now, selected, person, ground);
    }
    inspector.textContent = selected === undefined && freeLot !== undefined && !city3d.hidden ? `A ${freeLot}. It is only decoration: nobody in the city goes there.` : describeSelection(selected, map, now, person, city3d.hidden ? undefined : (view3d?.mover?.inside ?? view3d?.mover)?.hidden, atStop?.next, money);
    showPeople(person);
  }
}
void client.ready.then(showMap, () => undefined);
