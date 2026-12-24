/**
 * `WorkerHost` (ADR-003, T8.1): runs one simulation inside a Web Worker and talks to the main
 * thread only through the protocol's worker channel (`protocol/channel.ts`, plan §9.7 J1). Like
 * `NodeHost`, this adapter is one of the few places that reads wall time and uses host timers
 * (lint exempts it from the sim-host core rules); everything it drives is deterministic and it
 * only decides *when* slices run.
 *
 * Behaviour:
 * - `start()` builds the simulation, posts `ready` once and then runs a slice every `sliceMs` wall
 *   ms through `PacedHost.tick`. After each slice whose time or speed changed it posts a frame
 *   (24-byte header only in Phase 0; `speed` = achieved game ms per wall ms, 0 while paused).
 * - `command` envelopes go to `PacedHost.command` and are answered by one `command-result`.
 * - `query` envelopes are answered by one `query-result` (kinds in `WORKER_QUERY_KINDS`
 *   and `WorkerHostOptions.queries`).
 * - A throw while building or advancing the simulation is fatal: the worker posts
 *   `error {fatal: true}`, stops its loop, refuses later commands with `stopped` and still answers
 *   queries (the recorded minute hashes help diagnose the failure).
 * - `shutdown` stops the loop and answers `closed`, the last message.
 * - `runUntil` (harness use, T8.2): simulate as fast as the slice budget allows up to that game
 *   time, then pause there exactly. Pacing commands take effect once it has arrived.
 */
import {
  channelText,
  FRAME_HEADER_BYTES,
  FRAME_SCHEMA,
  HOST_COMMAND_KINDS,
  PROTOCOL_VERSION,
  validateQueryRequest,
  validateToWorker,
  writeFrameHeader,
  type ChannelCommandError,
  type FromWorker,
  type QueryArgs,
  type QueryErrorCode,
  type QueryRequest,
  type QueryResponse,
  type SpeedPreset,
} from '@cityscape/protocol';
import { simTime, type JsonValue } from '@cityscape/kernel';
import { simConfigIdentity, type SimConfig } from './config.js';
import type { DomainModule } from '@cityscape/contracts';
import { PacedHost, type SaveSlots, type WallClock } from './host.js';
import { SYSTEM_WALL_CLOCK } from './node-host.js';
import { DETAIL_LEVELS, detailCheckpoint, minuteCheckpoint, type Checkpoint, type DetailLevel } from './run-record.js';
import { createSimulation, type MinuteRecord, type Simulation, type SimulationOptions } from './simulation.js';

declare function setTimeout(fn: () => void, ms: number): unknown;
declare function clearTimeout(handle: unknown): void;

/** The parts of a `DedicatedWorkerGlobalScope` (or a test double) the host uses. */
export interface WorkerScope {
  postMessage(message: unknown, transfer?: ArrayBuffer[]): void;
  addEventListener(type: 'message', listener: (ev: { readonly data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (ev: { readonly data: unknown }) => void): void;
}

/** Host timers (injectable for tests). */
export interface HostTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const SYSTEM_TIMERS: HostTimers = Object.freeze({ set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (h: unknown) => clearTimeout(h) });

/** Answers a question about the simulation without changing it. A string is a `bad-args` message. */
export type HostQuery = (sim: Simulation, args: QueryArgs) => JsonValue | string;

/** A `bad-args` message if `args` has others than the `allowed` ones. */
export function unknownArguments(args: QueryArgs, allowed: readonly string[]): string | undefined {
  const extra = Object.keys(args).filter((k) => !allowed.includes(k));
  return extra.length > 0 ? `unknown argument(s): ${extra.sort().join(', ')}` : undefined;
}

export interface WorkerHostOptions {
  readonly config: SimConfig;
  /** Builds fresh domain modules (at start and for every load). */
  readonly modules: () => readonly DomainModule[];
  /** Further simulation options (the host supplies `onMinute`). */
  readonly simulation?: Omit<SimulationOptions, 'onMinute' | 'replay'>;
  /** Initial speed (default `DEFAULT_SPEED`). */
  readonly speed?: SpeedPreset;
  /** Start paused (default false). */
  readonly paused?: boolean;
  /** Simulate unpaced up to this game time (ms), then pause there (T8.2 harness). */
  readonly runUntil?: number;
  readonly wall?: WallClock;
  readonly timers?: HostTimers;
  /** Wall ms between slices (default 8, SIMULATION §2.2). */
  readonly sliceMs?: number;
  /** Wall ms one slice may spend simulating (default 6). */
  readonly sliceBudgetMs?: number;
  /** Minute checkpoints kept for `host.minuteHashes` (default 1440, one game day). */
  readonly minuteHistory?: number;
  readonly slots?: SaveSlots;
  /** Further questions that the worker answers, by kind. */
  readonly queries?: Readonly<Record<string, HostQuery>>;
}

/** Queries that every worker answers (sorted). */
export const WORKER_QUERY_KINDS: readonly string[] = Object.freeze(['host.config', 'host.hashDetail', 'host.minuteHashes', 'host.stateHash', 'host.telemetry']);

export type WorkerHostState = 'idle' | 'running' | 'failed' | 'closed';

type Listener = (ev: { readonly data: unknown }) => void;

export class WorkerHost {
  readonly #scope: WorkerScope;
  readonly #opts: WorkerHostOptions;
  readonly #wall: WallClock;
  readonly #timers: HostTimers;
  readonly #sliceMs: number;
  readonly #historyCap: number;
  readonly #listener: Listener;
  readonly #queries: Readonly<Record<string, HostQuery>>;
  readonly #queryKinds: readonly string[];
  #host: PacedHost | undefined = undefined;
  #state: WorkerHostState = 'idle';
  #timer: unknown = undefined;
  #seq = 0;
  #lastFrame: { now: number; speed: number } | undefined = undefined;
  #history: Checkpoint[] = [];
  #dropped = 0;
  #loads = 0;
  #runUntil: number | undefined;
  #fastWall = 0;

  constructor(scope: WorkerScope, opts: WorkerHostOptions) {
    this.#scope = scope;
    this.#opts = opts;
    this.#wall = opts.wall ?? SYSTEM_WALL_CLOCK;
    this.#timers = opts.timers ?? SYSTEM_TIMERS;
    this.#sliceMs = opts.sliceMs ?? 8;
    this.#historyCap = opts.minuteHistory ?? 1440;
    if (!(Number.isSafeInteger(this.#historyCap) && this.#historyCap >= 1)) throw new RangeError('minuteHistory must be a positive integer');
    if (!(Number.isFinite(this.#sliceMs) && this.#sliceMs >= 0)) throw new RangeError('sliceMs must be a non-negative number');
    const until = opts.runUntil;
    if (until !== undefined && !(Number.isSafeInteger(until) && until >= 0)) throw new RangeError('runUntil must be a non-negative safe integer');
    this.#runUntil = until;
    this.#queries = opts.queries ?? {};
    this.#queryKinds = [...WORKER_QUERY_KINDS, ...Object.keys(this.#queries)];
    this.#listener = (ev) => this.#receive(ev.data);
    scope.addEventListener('message', this.#listener);
  }

  get state(): WorkerHostState {
    return this.#state;
  }

  /** The paced host (undefined before `start` or if the simulation could not be built). */
  get host(): PacedHost | undefined {
    return this.#host;
  }

  /** Builds the simulation, posts `ready` and starts the slice loop. */
  start(): void {
    if (this.#state !== 'idle') return;
    try {
      const onMinute = (r: MinuteRecord): void => this.#recordMinute(r);
      const simOpts: SimulationOptions = { ...this.#opts.simulation, onMinute };
      const sim = createSimulation(this.#opts.config, this.#opts.modules(), simOpts);
      this.#host = new PacedHost(sim, {
        wall: this.#wall,
        modules: this.#opts.modules,
        restoreOptions: simOpts,
        ...(this.#opts.speed === undefined ? {} : { speed: this.#opts.speed }),
        ...(this.#opts.sliceBudgetMs === undefined ? {} : { sliceBudgetMs: this.#opts.sliceBudgetMs }),
        ...(this.#opts.slots === undefined ? {} : { slots: this.#opts.slots }),
      });
      if (this.#opts.paused === true) this.#host.pacer.pause();
      this.#state = 'running';
      this.#post({
        v: PROTOCOL_VERSION,
        t: 'ready',
        configId: simConfigIdentity(sim.config),
        commandKinds: [...HOST_COMMAND_KINDS, ...sim.commandKinds],
        queryKinds: this.#queryKinds,
        speed: this.#host.pacer.speed,
        paused: this.#host.pacer.paused,
      });
      this.#frame(0, true);
      this.#fastWall = this.#wall.now();
      this.#schedule();
    } catch (e) {
      this.#fail(e);
    }
  }

  /** Stops the loop and posts `closed` (same as a `shutdown` message). */
  shutdown(): void {
    if (this.#state === 'closed') return;
    this.#stopTimer();
    this.#state = 'closed';
    this.#post({ v: PROTOCOL_VERSION, t: 'closed' });
    this.#scope.removeEventListener('message', this.#listener);
  }

  /** One slice (the timer calls this; tests may call it directly). */
  slice(): void {
    const host = this.#host;
    if (this.#state !== 'running' || host === undefined) return;
    try {
      const until = this.#runUntil;
      if (until !== undefined) {
        const before = host.sim.now;
        const start = this.#wall.now();
        const deadline = start + (this.#opts.sliceBudgetMs ?? 6);
        const wall = this.#wall;
        const r = host.sim.advanceTo(simTime(Math.max(until, before)), { left: () => wall.now() < deadline });
        const elapsed = Math.max(this.#wall.now() - this.#fastWall, 1e-3);
        this.#fastWall = this.#wall.now();
        if (r.reachedTarget) {
          this.#runUntil = undefined;
          host.pacer.pause(); // a later resume resets the host's wall reference
          this.#frame(0, true);
        } else {
          this.#frame((r.now - before) / elapsed, false);
        }
        return;
      }
      host.tick();
      this.#frame(host.pacer.paused ? 0 : host.pacer.achievedSpeed(), false);
    } catch (e) {
      this.#fail(e);
    }
  }

  #schedule(): void {
    if (this.#state !== 'running') return;
    this.#timer = this.#timers.set(() => {
      this.#timer = undefined;
      this.slice();
      this.#schedule();
    }, this.#sliceMs);
  }

  #stopTimer(): void {
    if (this.#timer !== undefined) this.#timers.clear(this.#timer);
    this.#timer = undefined;
  }

  #fail(e: unknown): void {
    this.#stopTimer();
    if (this.#state === 'closed') return;
    this.#state = 'failed';
    const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    this.#post({ v: PROTOCOL_VERSION, t: 'error', fatal: true, message: channelText(`simulation stopped: ${message}`) });
  }

  #post(m: FromWorker, transfer?: ArrayBuffer[]): void {
    if (transfer === undefined) this.#scope.postMessage(m);
    else this.#scope.postMessage(m, transfer);
  }

  /** Posts a frame when time or speed changed since the last one (or when `force`). */
  #frame(speed: number, force: boolean): void {
    const host = this.#host;
    if (host === undefined) return;
    const s = Number.isFinite(speed) && speed > 0 ? Math.fround(Math.min(speed, 3e38)) : 0;
    const now = host.sim.now;
    const last = this.#lastFrame;
    if (!force && last !== undefined && last.now === now && last.speed === s) return;
    this.#lastFrame = { now, speed: s };
    const buf = new ArrayBuffer(FRAME_HEADER_BYTES);
    writeFrameHeader(new DataView(buf), { schema: FRAME_SCHEMA, seq: this.#seq, now, speed: s, attentionVersion: 0 });
    this.#seq = (this.#seq + 1) >>> 0;
    this.#post({ v: PROTOCOL_VERSION, t: 'frame', frame: buf }, [buf]);
  }

  #recordMinute(r: MinuteRecord): void {
    this.#history.push(minuteCheckpoint(r));
    if (this.#history.length > this.#historyCap) {
      this.#history.shift();
      this.#dropped += 1;
    }
  }

  #receive(data: unknown): void {
    if (this.#state === 'closed') return;
    const m = validateToWorker(data);
    if (!m.ok) {
      const e = m.error;
      // A request whose envelope is readable but whose payload is not still gets its one answer,
      // so the client's pending promise settles.
      const o = isRecord(data) && data['v'] === PROTOCOL_VERSION ? data : undefined;
      if (o?.['t'] === 'command' && isU32(o['id']) && e.path.startsWith('$.command')) {
        this.#post({ v: PROTOCOL_VERSION, t: 'command-result', id: o['id'], ok: false, error: { code: e.code, path: `$${e.path.slice('$.command'.length)}`, message: channelText(e.message) } });
        return;
      }
      const req = o?.['t'] === 'query' && isRecord(o['request']) ? o['request'] : undefined;
      if (req !== undefined && isU32(req['id']) && e.path.startsWith('$.request')) {
        this.#post({ v: PROTOCOL_VERSION, t: 'query-result', response: { v: PROTOCOL_VERSION, id: req['id'], ok: false, error: { code: 'bad-args', message: channelText(`$${e.path.slice('$.request'.length)}: ${e.message}`) } } });
        return;
      }
      this.#post({ v: PROTOCOL_VERSION, t: 'error', fatal: false, message: channelText(`invalid message at ${e.path} (${e.code}): ${e.message}`) });
      return;
    }
    const env = m.value;
    switch (env.t) {
      case 'shutdown':
        this.shutdown();
        return;
      case 'query':
        this.#post({ v: PROTOCOL_VERSION, t: 'query-result', response: this.#query(env.request) });
        return;
      case 'command':
        void this.#command(env.id, env.command);
        return;
    }
  }

  async #command(id: number, command: JsonValue): Promise<void> {
    const host = this.#host;
    const refuse = (error: ChannelCommandError): void => this.#post({ v: PROTOCOL_VERSION, t: 'command-result', id, ok: false, error });
    if (this.#state !== 'running' || host === undefined) {
      refuse({ code: 'stopped', path: '$', message: `the simulation is ${this.#state === 'idle' ? 'not started' : 'stopped'}` });
      return;
    }
    let r;
    try {
      r = await host.command(command);
    } catch (e) {
      this.#fail(e);
      refuse({ code: 'stopped', path: '$', message: 'the simulation stopped while handling this command' });
      return;
    }
    if ((this.#state as WorkerHostState) === 'closed') return; // shut down while awaiting
    if (!r.ok) {
      refuse({ code: r.error.code, path: r.error.path, message: channelText(r.error.message) });
      return;
    }
    const outcome = r.value;
    if (outcome.k === 'loaded') {
      this.#history = [];
      this.#dropped = 0;
      this.#loads += 1;
    }
    this.#post({ v: PROTOCOL_VERSION, t: 'command-result', id, ok: true, outcome: { ...outcome } });
    if (outcome.k === 'time-control' || outcome.k === 'loaded') this.#frame(host.pacer.paused ? 0 : host.pacer.achievedSpeed(), true);
  }

  #query(raw: JsonValue): QueryResponse {
    const v = PROTOCOL_VERSION;
    const bad = (id: number, code: QueryErrorCode, message: string): QueryResponse => ({ v, id, ok: false, error: { code, message: channelText(message) } });
    const q = validateQueryRequest(raw, this.#queryKinds);
    if (!q.ok) {
      const rawId = isRecord(raw) ? raw['id'] : undefined;
      const id = isU32(rawId) ? rawId : 0;
      const code: QueryErrorCode = q.error.code === 'unsupported-version' ? 'unsupported-version' : q.error.code === 'unknown-kind' ? 'unknown-kind' : 'bad-args';
      return bad(id, code, `${q.error.path}: ${q.error.message}`);
    }
    const host = this.#host;
    if (host === undefined) return bad(q.value.id, 'failed', 'the simulation was not built');
    try {
      const result = this.#answer(q.value, host);
      return typeof result === 'string' ? bad(q.value.id, 'bad-args', result) : { v, id: q.value.id, ok: true, result };
    } catch (e) {
      return bad(q.value.id, 'failed', e instanceof Error ? e.message : String(e));
    }
  }

  /** The result of a valid request, or a `bad-args` message. */
  #answer(q: QueryRequest, host: PacedHost): JsonValue | string {
    const args = q.args;
    const only = (allowed: readonly string[]): string | undefined => unknownArguments(args, allowed);
    const sim = host.sim;
    const further = this.#queries[q.kind];
    if (further !== undefined) return further(sim, args);
    switch (q.kind) {
      case 'host.config':
        return only([]) ?? { config: sim.config as unknown as JsonValue, configId: simConfigIdentity(sim.config) };
      case 'host.telemetry': {
        const t = host.telemetry();
        return only([]) ?? { ...t, sim: { ...t.sim }, achievedSpeed: Number.isFinite(t.achievedSpeed) ? t.achievedSpeed : 0, state: this.#state, loads: this.#loads };
      }
      case 'host.stateHash': {
        if (only([]) !== undefined) return only([]) as string;
        const h = sim.stateHash();
        const domains: Record<string, number> = {};
        for (const [d, x] of h.perDomain.entries()) domains[d] = x;
        return { t: sim.now, global: h.global, domains };
      }
      case 'host.hashDetail': {
        const e = only(['level']);
        if (e !== undefined) return e;
        const level = args['level'] ?? 'stores';
        if (typeof level !== 'string' || !DETAIL_LEVELS.includes(level as DetailLevel)) return `level must be one of ${DETAIL_LEVELS.join(', ')}`;
        return detailCheckpoint(sim.hashDetail(), level as DetailLevel) as unknown as JsonValue;
      }
      default: {
        // host.minuteHashes
        const e = only(['from']);
        if (e !== undefined) return e;
        const from = args['from'] ?? 0;
        if (typeof from !== 'number' || !Number.isSafeInteger(from) || from < 0) return 'from must be a non-negative safe integer (game ms)';
        const checkpoints = this.#history.filter((c) => c.t >= from);
        return { now: sim.now, dropped: this.#dropped, loads: this.#loads, checkpoints: checkpoints as unknown as JsonValue };
      }
    }
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isU32(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff;
}
