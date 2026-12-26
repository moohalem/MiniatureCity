/**
 * The page's entry: starts the simulation worker (ADR-003) with the city of the page's address, and
 * shows the clock, the city in 3D or as a flat map, and the inspector. The page only asks questions and sends commands; the
 * simulation runs in the worker.
 */
import { CityView, layoutCity } from '@cityscape/presentation';
import { WorkerClient, type CityCitizen, type CityMap, type CityNow } from '@cityscape/sim-host';
import { readChoice } from './choice.js';
import { ClockView, SHELL_SPEEDS, type ButtonElement, type ShellSpeed, type TextElement } from './clock-view.js';
import { describeCity, describeSelection, peopleAround } from './inspector.js';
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

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: location.search });
const client = new WorkerClient(worker, { onFrame: (h) => view.frame(h), onError: (e) => view.error(e) });
view.bind(client);
client.ready.then(
  (r) => view.ready(r.speed, r.paused),
  () => undefined, // reported through onError
);

// The form opens the page again, with the choice in its address.
for (const [id, value] of Object.entries(readChoice(location.search))) byId<HTMLInputElement | HTMLSelectElement>(id).value = String(value);

const canvas = byId<HTMLCanvasElement>('map');
const field = byId<HTMLInputElement>('person');
const inspector = byId<HTMLElement>('inspector');
const holiday = byId('holiday');
const people = byId('people');

async function ask<T>(kind: string): Promise<T> {
  const r = await client.query(kind);
  if (!r.ok) throw new Error(`${kind}: ${r.error.message}`);
  return r.result as unknown as T;
}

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
function start3d(map: CityMap, onPick: ConstructorParameters<typeof CityView>[2]): CityView | undefined {
  try {
    const view = new CityView(byId<HTMLCanvasElement>('scene'), layoutCity(map, readChoice(location.search).character), onPick);
    const buttons: Readonly<Record<string, () => void>> = {
      'turn-left': () => view.turn(-1 / 12),
      'turn-right': () => view.turn(1 / 12),
      'look-down': () => view.turn(0, 1 / 30),
      'look-flat': () => view.turn(0, -1 / 30),
      nearer: () => view.zoom(0.6),
      further: () => view.zoom(1 / 0.6),
      'whole-city': () => view.home(),
    };
    for (const [id, move] of Object.entries(buttons)) byId(id).addEventListener('click', move);
    return view;
  } catch (e) {
    show(false);
    byId<HTMLButtonElement>('show-3d').disabled = true;
    byId('no-3d').textContent = `This browser cannot show the city in 3D: ${e instanceof Error ? e.message : String(e)}`;
    return undefined;
  }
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
  const view3d = start3d(map, (facility, use) => {
    selection = facility === undefined ? undefined : { kind: 'building', facility };
    freeLot = use;
    field.value = '';
  });

  canvas.addEventListener('click', (e) => {
    selection = pick(view, map, now, { x: e.offsetX, y: e.offsetY });
    field.value = selection?.kind === 'person' ? String(selection.citizen) : '';
  });
  field.addEventListener('input', () => {
    selection = field.value === '' ? undefined : { kind: 'person', citizen: field.valueAsNumber };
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
          button.addEventListener('click', () => {
            field.value = String(citizen);
            selection = { kind: 'person', citizen };
          });
          line.append(button, ' ');
        }
        return line;
      }),
    );
  };

  for (;;) {
    await new Promise(requestAnimationFrame);
    const selected = selection;
    const [latest, answer] = await Promise.all([ask<CityNow>('city.now'), selected?.kind === 'person' ? client.query('city.citizen', { citizen: selected.citizen }) : undefined]);
    now = latest;
    holiday.hidden = !now.holiday;
    // Without an answer, there is nobody with that number.
    const person = answer?.ok === true ? (answer.result as unknown as CityCitizen) : undefined;

    view3d?.time((now.now / 3_600_000) % 24);
    view3d?.mark(selected?.kind === 'building' ? selected.facility : person?.place);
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
    inspector.textContent = selected === undefined && freeLot !== undefined && !city3d.hidden ? `A ${freeLot}. It is only decoration: nobody in the city goes there.` : describeSelection(selected, map, now, person);
    showPeople(person);
  }
}
void client.ready.then(showMap, () => undefined);
