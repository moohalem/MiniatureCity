/**
 * `WorkerClient` (T8.1): the main-thread end of the worker channel (`protocol/channel.ts`, plan
 * §9.7 J1). Applications import it from sim-host (ARCHITECTURE §5.1: apps import only sim-host,
 * presentation and ui), hand it a `Worker` running `startWorker`, and get typed promises for
 * commands and queries plus a callback per frame. Every message from the worker is validated;
 * a message that fails validation is reported through `onError` and otherwise ignored.
 *
 * Lifecycle: `starting` until `ready`; `running`; `failed` after a fatal error (worker report,
 * uncaught worker error or `messageerror`): pending and later commands reject, queries still go to
 * a worker that reported its own failure; `closed` after `closed` or `terminate()`.
 */
import { DetMap } from '@cityscape/kernel';
import {
  PROTOCOL_VERSION,
  validateFromWorker,
  type ChannelCommandError,
  type FrameHeader,
  type QueryArgs,
  type QueryResponse,
  type ReadyEnvelope,
  type ToWorker,
} from '@cityscape/protocol';
import type { JsonValue } from '@cityscape/kernel';

/** The parts of a DOM `Worker` (or a test double) the client uses. */
export interface WorkerLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message' | 'error' | 'messageerror', listener: (ev: { readonly data?: unknown; readonly message?: unknown }) => void): void;
  terminate(): void;
}

export type WorkerReady = Omit<ReadyEnvelope, 'v' | 't'>;

export type CommandReply = { readonly ok: true; readonly outcome: JsonValue } | { readonly ok: false; readonly error: ChannelCommandError };

export interface WorkerClientError {
  /** `worker`: reported by the worker; `script`: uncaught error in the worker; `channel`: invalid message. */
  readonly source: 'worker' | 'script' | 'channel';
  readonly fatal: boolean;
  readonly message: string;
}

export interface WorkerClientHandlers {
  onFrame?(header: FrameHeader, frame: ArrayBuffer): void;
  onError?(e: WorkerClientError): void;
}

export type WorkerClientState = 'starting' | 'running' | 'failed' | 'closed';

interface Pending<T> {
  resolve(v: T): void;
  reject(e: Error): void;
}

function deferred<T>(): { promise: Promise<T> } & Pending<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export class WorkerClient {
  readonly #worker: WorkerLike;
  readonly #handlers: WorkerClientHandlers;
  readonly #ready = deferred<WorkerReady>();
  readonly #closed = deferred<void>();
  readonly #commands = new DetMap<number, Pending<CommandReply>>();
  readonly #queries = new DetMap<number, Pending<QueryResponse>>();
  #state: WorkerClientState = 'starting';
  #nextCommand = 1;
  #nextQuery = 1;
  #frame: FrameHeader | undefined = undefined;
  #failure: string | undefined = undefined;
  /** False once the worker cannot answer (closed, crashed). */
  #answering = true;

  constructor(worker: WorkerLike, handlers: WorkerClientHandlers = {}) {
    this.#worker = worker;
    this.#handlers = handlers;
    // Callers that never await these must not see unhandled rejections.
    this.#ready.promise.catch(() => undefined);
    this.#closed.promise.catch(() => undefined);
    worker.addEventListener('message', (ev) => this.#receive(ev.data));
    worker.addEventListener('error', (ev) => this.#fatal('script', typeof ev.message === 'string' && ev.message !== '' ? ev.message : 'uncaught error in the worker'));
    worker.addEventListener('messageerror', () => this.#fatal('channel', 'a message from the worker could not be deserialized'));
  }

  get state(): WorkerClientState {
    return this.#state;
  }

  /** Resolves with the worker's `ready` message; rejects if the worker fails first. */
  get ready(): Promise<WorkerReady> {
    return this.#ready.promise;
  }

  /** The newest frame header received (undefined before the first frame). */
  get lastFrame(): FrameHeader | undefined {
    return this.#frame;
  }

  /** Why the client failed (undefined unless `state` is `failed`). */
  get failure(): string | undefined {
    return this.#failure;
  }

  /** Sends a command; resolves with the worker's answer (a refusal is a reply, not a rejection). */
  command(command: JsonValue): Promise<CommandReply> {
    const blocked = this.#blocked();
    if (blocked !== undefined) return Promise.reject(blocked);
    const id = this.#nextCommand;
    this.#nextCommand = this.#nextCommand >= 0xffff_ffff ? 1 : this.#nextCommand + 1;
    const d = deferred<CommandReply>();
    this.#commands.set(id, d);
    this.#send({ v: PROTOCOL_VERSION, t: 'command', id, command });
    return d.promise;
  }

  /** Sends a query; resolves with the response (errors are responses with `ok: false`). */
  query(kind: string, args: QueryArgs = {}): Promise<QueryResponse> {
    // A worker that reported its own failure still answers queries (minute hashes help diagnosis).
    const blocked = this.#answering ? undefined : this.#blocked();
    if (blocked !== undefined) return Promise.reject(blocked);
    const id = this.#nextQuery;
    this.#nextQuery = this.#nextQuery >= 0xffff_ffff ? 1 : this.#nextQuery + 1;
    const d = deferred<QueryResponse>();
    this.#queries.set(id, d);
    this.#send({ v: PROTOCOL_VERSION, t: 'query', request: { v: PROTOCOL_VERSION, id, kind, args } });
    return d.promise;
  }

  /** Asks the worker to stop; resolves when it answers `closed`. */
  shutdown(): Promise<void> {
    if (this.#state === 'closed') return Promise.resolve();
    if (this.#answering) this.#send({ v: PROTOCOL_VERSION, t: 'shutdown' });
    else this.terminate();
    return this.#closed.promise;
  }

  /** Terminates the worker at once. */
  terminate(): void {
    this.#worker.terminate();
    this.#close(new Error('the worker was terminated'));
  }

  #blocked(): Error | undefined {
    if (this.#state === 'failed') return new Error(`the worker failed: ${this.#failure ?? ''}`);
    if (this.#state === 'closed') return new Error('the worker is closed');
    return undefined;
  }

  #send(m: ToWorker): void {
    this.#worker.postMessage(m);
  }

  #receive(data: unknown): void {
    if (this.#state === 'closed') return;
    const r = validateFromWorker(data);
    if (!r.ok) {
      this.#handlers.onError?.({ source: 'channel', fatal: false, message: `invalid message from the worker at ${r.error.path} (${r.error.code}): ${r.error.message}` });
      return;
    }
    const m = r.value;
    switch (m.t) {
      case 'ready': {
        if (this.#state !== 'starting') return;
        this.#state = 'running';
        const { v: _v, t: _t, ...info } = m;
        this.#ready.resolve(info);
        return;
      }
      case 'frame':
        if (this.#frame !== undefined && m.header.seq !== ((this.#frame.seq + 1) >>> 0)) {
          this.#handlers.onError?.({ source: 'channel', fatal: false, message: `frame seq ${m.header.seq} follows ${this.#frame.seq}` });
        }
        this.#frame = m.header;
        this.#handlers.onFrame?.(m.header, m.frame);
        return;
      case 'command-result': {
        const p = this.#commands.get(m.id);
        if (p === undefined) {
          // After a failure, late answers to rejected requests are expected.
          if (this.#state === 'running') this.#handlers.onError?.({ source: 'channel', fatal: false, message: `command-result for unknown id ${m.id}` });
          return;
        }
        this.#commands.delete(m.id);
        p.resolve(m.ok ? { ok: true, outcome: m.outcome } : { ok: false, error: m.error });
        return;
      }
      case 'query-result': {
        const p = this.#queries.get(m.response.id);
        if (p === undefined) {
          // After a failure, late answers to rejected requests are expected.
          if (this.#state === 'running') this.#handlers.onError?.({ source: 'channel', fatal: false, message: `query-result for unknown id ${m.response.id}` });
          return;
        }
        this.#queries.delete(m.response.id);
        p.resolve(m.response);
        return;
      }
      case 'error':
        if (m.fatal) this.#fatal('worker', m.message);
        else this.#handlers.onError?.({ source: 'worker', fatal: false, message: m.message });
        return;
      case 'closed':
        this.#worker.terminate();
        this.#close(new Error('the worker closed'));
        return;
    }
  }

  #fatal(source: WorkerClientError['source'], message: string): void {
    if (this.#state === 'failed' || this.#state === 'closed') return;
    this.#state = 'failed';
    this.#failure = message;
    this.#answering = source === 'worker';
    const e = new Error(`the worker failed: ${message}`);
    this.#ready.reject(e);
    // Commands cannot complete; queries may still be answered by a worker that reported failure.
    this.#rejectAll(this.#commands, e);
    if (source !== 'worker') this.#rejectAll(this.#queries, e);
    this.#handlers.onError?.({ source, fatal: true, message });
  }

  #close(e: Error): void {
    if (this.#state === 'closed') return;
    this.#state = 'closed';
    this.#answering = false;
    this.#ready.reject(e);
    this.#rejectAll(this.#commands, e);
    this.#rejectAll(this.#queries, e);
    this.#closed.resolve();
  }

  #rejectAll<T>(m: DetMap<number, Pending<T>>, e: Error): void {
    const pending = [...m.values()];
    m.clear();
    for (const p of pending) p.reject(e);
  }
}
