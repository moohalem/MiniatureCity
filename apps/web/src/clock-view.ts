/**
 * The clock and speed of the page (T8.1, D6) as DOM text: game clock, requested and achieved speed, run
 * state, and the speed buttons (pause, 1×, 5×, 30×, 120×, 600×). It depends on small element interfaces, not
 * on the DOM itself, so it is unit-tested in Node. Elements carry `data-*` attributes with the raw
 * values (`data-now`, `data-speed`) for tests and tools.
 */
import type { CommandReply, FrameHeader, WorkerClientError } from '@cityscape/sim-host';

/** Speeds offered by the buttons (A0-5). */
export const SHELL_SPEEDS = [1, 5, 30, 120, 600] as const;
export type ShellSpeed = (typeof SHELL_SPEEDS)[number];

export interface TextElement {
  textContent: string | null;
  readonly dataset: Record<string, string | undefined>;
}

export interface ButtonElement {
  disabled: boolean;
  setAttribute(name: string, value: string): void;
  addEventListener(type: 'click', listener: () => void): void;
}

export interface ShellElements {
  readonly clock: TextElement;
  readonly requested: TextElement;
  readonly achieved: TextElement;
  /** The lowest achieved speed since a speed was chosen, and when it was. */
  readonly lowest: TextElement;
  readonly status: TextElement;
  readonly pause: ButtonElement;
  readonly speeds: Readonly<Record<ShellSpeed, ButtonElement>>;
}

/** The commands the view sends (a `WorkerClient` satisfies it). */
export interface ShellClient {
  command(command: { k: 'pause' } | { k: 'resume' } | { k: 'setSpeed'; speed: ShellSpeed }): Promise<CommandReply>;
}

const p2 = (n: number): string => String(n).padStart(2, '0');

/** `Day 1 · 00:00:00` (day 1 starts at game time 0). */
export function formatClock(t: number): string {
  const day = Math.floor(t / 86_400_000) + 1;
  const s = Math.floor(t / 1000) % 86_400;
  return `Day ${day} · ${p2(Math.floor(s / 3600))}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`;
}

/** `600×`, `4.98×`, `0×`. */
export function formatSpeed(s: number): string {
  if (!(s > 0)) return '0×';
  return `${s >= 100 ? s.toFixed(0) : s >= 10 ? s.toFixed(1) : s.toFixed(2)}×`;
}

/** Nobody can read a number that changes faster than this, in ms. */
const READABLE = 500;
/** The achieved speed is an average over a second. So it says nothing for a while after a new speed or a pause, in ms. */
const SETTLE = 2000;

export class ClockView {
  readonly #el: ShellElements;
  /** The clock on the wall, in ms. */
  readonly #wall: () => number;
  /** When the achieved speed was last written, and from when on the lowest one counts. */
  #written = -Infinity;
  #counts = Infinity;
  #lowest = Infinity;
  #speed: ShellSpeed | number = 5;
  #paused = false;
  #failed = false;

  constructor(el: ShellElements, wall: () => number = () => performance.now()) {
    this.#el = el;
    this.#wall = wall;
    this.#setEnabled(false);
    this.#status('starting…');
  }

  /** The worker is ready: show its speed and enable the buttons. */
  ready(speed: number, paused: boolean): void {
    if (this.#failed) return;
    this.#speed = speed;
    this.#paused = paused;
    this.#setEnabled(true);
    this.#counts = this.#wall() + SETTLE;
    this.#showRequested();
    this.#status(paused ? 'paused' : 'running');
  }

  frame(h: FrameHeader): void {
    this.#el.clock.textContent = formatClock(h.now);
    this.#el.clock.dataset['now'] = String(h.now);
    this.#el.achieved.dataset['speed'] = String(h.speed);
    const wall = this.#wall();
    if (wall >= this.#written + READABLE || !(h.speed > 0)) {
      this.#written = wall;
      this.#el.achieved.textContent = formatSpeed(h.speed);
    }
    if (!this.#paused && wall >= this.#counts && h.speed < this.#lowest) {
      this.#lowest = h.speed;
      this.#el.lowest.textContent = `${formatSpeed(h.speed)} (${formatClock(h.now)})`;
    }
  }

  error(e: WorkerClientError): void {
    if (!e.fatal) return;
    this.#failed = true;
    this.#setEnabled(false);
    this.#status(`stopped: ${e.message}`);
  }

  /** Wires the buttons to `client`. */
  bind(client: ShellClient): void {
    this.#el.pause.addEventListener('click', () => void this.#send(client, { k: 'pause' }));
    for (const s of SHELL_SPEEDS) {
      this.#el.speeds[s].addEventListener('click', () => void this.#select(client, s));
    }
  }

  async #select(client: ShellClient, speed: ShellSpeed): Promise<void> {
    if (this.#speed !== speed && !(await this.#send(client, { k: 'setSpeed', speed }))) return;
    if (this.#paused) await this.#send(client, { k: 'resume' });
  }

  async #send(client: ShellClient, command: Parameters<ShellClient['command']>[0]): Promise<boolean> {
    let r: CommandReply;
    try {
      r = await client.command(command);
    } catch (e) {
      this.#status(`command failed: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
    if (!r.ok) {
      this.#status(`command refused: ${r.error.message}`);
      return false;
    }
    const o = r.outcome as { k?: unknown; speed?: unknown; paused?: unknown };
    if (o.k === 'time-control' && typeof o.speed === 'number' && typeof o.paused === 'boolean') {
      if (o.speed !== this.#speed) {
        this.#lowest = Infinity;
        this.#el.lowest.textContent = '–';
      }
      this.#counts = this.#wall() + SETTLE;
      this.#speed = o.speed;
      this.#paused = o.paused;
      this.#showRequested();
      this.#status(o.paused ? 'paused' : 'running');
    }
    return true;
  }

  #showRequested(): void {
    this.#el.requested.textContent = this.#paused ? `paused (${this.#speed}×)` : `${this.#speed}×`;
    this.#el.requested.dataset['speed'] = String(this.#speed);
    this.#el.requested.dataset['paused'] = String(this.#paused);
    this.#el.pause.setAttribute('aria-pressed', String(this.#paused));
    for (const s of SHELL_SPEEDS) this.#el.speeds[s].setAttribute('aria-pressed', String(!this.#paused && this.#speed === s));
  }

  #setEnabled(on: boolean): void {
    this.#el.pause.disabled = !on;
    for (const s of SHELL_SPEEDS) this.#el.speeds[s].disabled = !on;
  }

  #status(text: string): void {
    this.#el.status.textContent = text;
    this.#el.status.dataset['state'] = this.#failed ? 'failed' : text === 'paused' || text === 'running' || text === 'starting…' ? text.replace('…', '') : 'notice';
  }
}
