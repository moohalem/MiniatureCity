/**
 * Test doubles for the worker host and client (T8.1): a manual wall clock and timer queue, and an
 * in-memory channel that copies messages with `structuredClone` (transferring frames), delivered
 * asynchronously like `postMessage`.
 */
import type { HostTimers, WallClock, WorkerLike, WorkerScope } from '../src/index.js';

export class ManualWall implements WallClock {
  t = 0;
  now(): number {
    return this.t;
  }
}

export class ManualTimers implements HostTimers {
  readonly queue: { fn: () => void; ms: number }[] = [];
  set(fn: () => void, ms: number): unknown {
    const h = { fn, ms };
    this.queue.push(h);
    return h;
  }
  clear(handle: unknown): void {
    const i = this.queue.indexOf(handle as { fn: () => void; ms: number });
    if (i >= 0) this.queue.splice(i, 1);
  }
  /** Runs the oldest timer (false when none is pending). */
  fire(): boolean {
    const h = this.queue.shift();
    if (h === undefined) return false;
    h.fn();
    return true;
  }
}

type Listener = (ev: { readonly data?: unknown; readonly message?: unknown }) => void;
type ScopeListener = (ev: { readonly data: unknown }) => void;

/** A scope that records what the host posts (cloned, frames decoded by the test). */
export class RecordingScope implements WorkerScope {
  readonly posted: unknown[] = [];
  readonly listeners: ScopeListener[] = [];
  postMessage(message: unknown, transfer?: ArrayBuffer[]): void {
    this.posted.push(structuredClone(message, transfer === undefined ? undefined : { transfer }));
  }
  addEventListener(_type: 'message', listener: ScopeListener): void {
    this.listeners.push(listener);
  }
  removeEventListener(_type: 'message', listener: ScopeListener): void {
    const i = this.listeners.indexOf(listener);
    if (i >= 0) this.listeners.splice(i, 1);
  }
  /** Delivers a message from the main thread (synchronously). */
  send(data: unknown): void {
    for (const l of [...this.listeners]) l({ data: structuredClone(data) });
  }
  /** Posted messages of kind `t`. */
  of(t: string): Record<string, unknown>[] {
    return this.posted.filter((m) => (m as { t?: unknown }).t === t) as Record<string, unknown>[];
  }
}

/** A connected worker scope and `WorkerLike`; delivery is asynchronous (microtasks). */
export function channel(): { scope: WorkerScope; worker: WorkerLike & { terminated: boolean; emit(type: 'error' | 'messageerror' | 'message', ev: { data?: unknown; message?: unknown }): void } } {
  const toWorker: ScopeListener[] = [];
  const toMain: Record<'message' | 'error' | 'messageerror', Listener[]> = { message: [], error: [], messageerror: [] };
  const scope: WorkerScope = {
    postMessage(message, transfer) {
      const copy = structuredClone(message, transfer === undefined ? undefined : { transfer });
      queueMicrotask(() => {
        if (!worker.terminated) for (const l of toMain.message) l({ data: copy });
      });
    },
    addEventListener(_type, l) {
      toWorker.push(l);
    },
    removeEventListener(_type, l) {
      const i = toWorker.indexOf(l);
      if (i >= 0) toWorker.splice(i, 1);
    },
  };
  const worker = {
    terminated: false,
    postMessage(message: unknown) {
      const copy = structuredClone(message);
      queueMicrotask(() => {
        if (!worker.terminated) for (const l of [...toWorker]) l({ data: copy });
      });
    },
    addEventListener(type: 'message' | 'error' | 'messageerror', l: Listener) {
      toMain[type].push(l);
    },
    terminate() {
      worker.terminated = true;
    },
    emit(type: 'error' | 'messageerror' | 'message', ev: { data?: unknown; message?: unknown }) {
      for (const l of toMain[type]) l(ev);
    },
  };
  return { scope, worker };
}

/** Lets queued microtasks (message deliveries, awaited commands) run. */
export async function flush(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise<void>((r) => setImmediate(r));
}
