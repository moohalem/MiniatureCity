/**
 * Browser shell entry (T8.1): starts the simulation worker and binds the DOM text view. The page
 * thread only renders text and sends commands; the simulation runs in the worker (ADR-003).
 */
import { WorkerClient } from '@cityscape/sim-host';
import { ClockView, SHELL_SPEEDS, type ButtonElement, type ShellSpeed, type TextElement } from './clock-view.js';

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
  status: byId<HTMLElement>('status') as TextElement,
  pause: byId<HTMLButtonElement>('pause'),
  speeds,
});

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'cityscape-sim' });
const client = new WorkerClient(worker, { onFrame: (h) => view.frame(h), onError: (e) => view.error(e) });
view.bind(client);
client.ready.then(
  (r) => view.ready(r.speed, r.paused),
  () => undefined, // reported through onError
);
