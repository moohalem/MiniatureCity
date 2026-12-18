/**
 * A small deterministic simulation built only from kernel parts, for snapshot tests (PR E). It is
 * shaped like the host's advance loop (kernel README, integration contract: commands, then
 * same-time passes of drainAt + flush, then flush; minute hash after the instant, D4), with no micro
 * step. The real host and toy domain arrive in PR G; this is test-only.
 *
 * It deliberately exercises everything a snapshot must carry: two domains, tables with every column
 * type, alloc/free (free lists, generations), an arena with push/release, keyed RNG counters in a
 * store, same-time cascades, a lower-order same-time event, cancel and reschedule, recurring series
 * (created and cancelled at run time), far-queue events (> 1 h ahead), messages, and live commands
 * that are stamped but not yet applied when a snapshot is taken.
 */
import {
  captureSnapshot,
  CommandLog,
  CommandQueue,
  createScheduler,
  defineSchema,
  dmath,
  eventKind,
  f64leBytes,
  hashState,
  handleIndex,
  HOUR,
  MessageBus,
  MINUTE,
  NULL_HANDLE,
  rand,
  restoreSnapshot,
  SimClock,
  simTime,
  StoreRegistry,
  streamId,
  xxhash32,
  type ChunkCodec,
  type Duration,
  type EventHandle,
  type Handle,
  type HashContributor,
  type RecurringHandle,
  type RestoreOptions,
  type SimTime,
} from '../../src/index.js';

export const AGENT = defineSchema({
  name: 'agent',
  version: 1,
  columns: { energy: 'f64', pings: 'u32', ctr: 'u32', self: 'handle', pending: 'u32', mood: 'i32', level: 'u8', zone: 'u16', series: 'u32' },
} as const);
export const COUNTER = defineSchema({ name: 'counter', version: 1, columns: { value: 'i32', tag: 'u8', weight: 'f64' } } as const);

const ACT = eventKind(1);
const TICKLE = eventKind(2);
const MINUTE_KIND = eventKind(3);
const FAR = eventKind(4);
const PULSE = eventKind(5);
const S_ACT = streamId(7);

type Msgs = { ping: { to: number; from: number }; tally: { delta: number } };
export type Cmd = { k: 'poke'; agent: number } | { k: 'spawn' } | { k: 'kill'; agent: number } | { k: 'pulse'; agent: number; on: boolean };
export const KINDS = ['poke', 'spawn', 'kill', 'pulse'];

export interface ScenarioConfig {
  readonly seed: number;
  readonly agents: number;
  readonly farBucket?: number;
  /** Live commands: `[receivedAt, command]`, ascending `receivedAt`. */
  readonly live?: readonly (readonly [number, Cmd])[];
}

export interface Checkpoint {
  readonly time: number;
  readonly hash: number;
}

export function defaultLive(n: number, until: number, seed: number): [number, Cmd][] {
  const out: [number, Cmd][] = [];
  for (let k = 0; k < n; k++) {
    const t = Math.floor(rand(seed, streamId(99), k, 0) * until);
    const r = rand(seed, streamId(99), k, 1);
    const agent = Math.floor(rand(seed, streamId(99), k, 2) * 64);
    const cmd: Cmd = r < 0.4 ? { k: 'poke', agent } : r < 0.6 ? { k: 'spawn' } : r < 0.8 ? { k: 'kill', agent } : { k: 'pulse', agent, on: r < 0.9 };
    out.push([t, cmd]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

export class Scenario {
  readonly clock = new SimClock();
  readonly registry = new StoreRegistry();
  readonly scheduler;
  readonly bus;
  readonly commands;
  readonly log = new CommandLog<Cmd>();
  readonly agents;
  readonly trail;
  readonly counters;
  readonly checkpoints: Checkpoint[] = [];
  readonly cfg: ScenarioConfig;
  #live: (readonly [number, Cmd])[];
  #minuteFlag = false;

  /** `init: false` builds the same structure without the initial state (a restore target). */
  constructor(cfg: ScenarioConfig, init = true) {
    this.cfg = cfg;
    this.#live = [...(cfg.live ?? [])];
    const toy = this.registry.registerDomain('toy', 50);
    const aux = this.registry.registerDomain('aux', 10);
    this.agents = this.registry.createTable(toy, AGENT, { initialCapacity: 0 });
    this.trail = this.registry.createArena(toy, 'trail', 'u32', { initialCapacity: 0 });
    this.counters = this.registry.createTable(aux, COUNTER, { initialCapacity: 0 });
    this.registry.seal();
    this.scheduler = createScheduler(this.clock, cfg.farBucket === undefined ? { initialCapacity: 0 } : { farBucket: cfg.farBucket, initialCapacity: 0 });
    this.bus = new MessageBus<Msgs>(this.clock);
    this.bus.register('ping', 'toy');
    this.bus.register('tally', 'toy');
    this.bus.subscribe('ping', 'toy', (m) => this.#onPing(m.payload.to, m.payload.from));
    this.bus.subscribe('tally', 'aux', (m) => this.#onTally(m.payload.delta));
    this.bus.seal();
    this.commands = new CommandQueue<Cmd>({ kinds: KINDS, log: this.log });
    if (!init) return;
    for (let k = 0; k < 4; k++) {
      const i = this.counters.index(this.counters.alloc());
      this.counters.col('tag')[i] = k;
    }
    for (let a = 0; a < cfg.agents; a++) this.#spawn(simTime(a % 13));
    this.scheduler.every(MINUTE as Duration, 0 as Duration, MINUTE_KIND, 0, 1000);
  }

  /** Global state hash: stores + scheduler, bus, command cursor and clock, in the host's order. */
  stateHash(): number {
    return hashState(this.registry, this.extras()).global;
  }

  extras(): HashContributor[] {
    const clock = this.clock;
    return [
      { name: 'scheduler', hash: () => this.scheduler.hash() },
      { name: 'bus', hash: () => this.bus.hash() },
      { name: 'commands', hash: () => this.commands.hash() },
      { name: 'clock', hash: () => xxhash32(f64leBytes([clock.now, clock.microSteps])) },
    ];
  }

  /** Processes every instant with `t <= limit` and stops between instants. */
  runUntil(limit: number): void {
    for (;;) {
      while (this.#live.length > 0 && (this.#live[0]?.[0] ?? 0) <= this.clock.now) {
        const [, cmd] = this.#live.shift() as readonly [number, Cmd];
        this.commands.submit(cmd, this.clock.now);
      }
      const nextLive = this.#live.length > 0 ? (this.#live[0]?.[0] ?? Infinity) : Infinity;
      // Live input arrives between instants; its arrival time is an (otherwise empty) instant.
      const t = Math.min(this.scheduler.peekTime(), this.commands.nextDueTime(), nextLive);
      if (t > limit || t === Infinity) return;
      this.#instant(t as SimTime);
    }
  }

  /** Commands not yet received (host state, outside the snapshot). */
  remainingLive(): (readonly [number, Cmd])[] {
    return [...this.#live];
  }

  capture(codec: ChunkCodec = 'none', withLog = false): Promise<Uint8Array> {
    return captureSnapshot(
      this,
      { config: { agents: this.cfg.agents, farBucket: this.cfg.farBucket ?? null, scenario: 'pr-e' }, dataPacks: [{ id: 'test-pack', hash: 0x1234_5678 }], worldHash: 0, seed: this.cfg.seed, stateHash: this.stateHash() },
      withLog ? { codec, commandLog: this.log } : { codec },
    );
  }

  /** Builds a restore target for `cfg`, restores `bytes` into it, and gives it the remaining live commands. */
  static async restore(cfg: ScenarioConfig, bytes: Uint8Array, opts: RestoreOptions = {}, init = false) {
    const s = new Scenario({ ...cfg, live: [] }, init);
    const r = await restoreSnapshot(bytes, s, { stateHash: () => s.stateHash(), ...opts });
    return { scenario: s, result: r };
  }

  setLive(live: readonly (readonly [number, Cmd])[]): void {
    this.#live = [...live];
  }

  #instant(t: SimTime): void {
    this.clock.advanceTo(t);
    for (const c of this.commands.takeDue(t)) this.#apply(c.cmd);
    for (let pass = 0; this.scheduler.peekTime() === t && pass < 8; pass++) {
      this.scheduler.drainAt(t, (e) => this.#dispatch(e.kind, e.target, e.arg, e.time));
      this.bus.flush(t);
    }
    this.bus.flush(t);
    if (this.#minuteFlag) {
      this.#minuteFlag = false;
      this.checkpoints.push({ time: t, hash: this.stateHash() });
    }
  }

  #draw(i: number): number {
    const ctr = this.agents.col('ctr');
    const c = ctr[i] ?? 0;
    ctr[i] = c + 1;
    return rand(this.cfg.seed, S_ACT, i, c);
  }

  #spawn(at: SimTime): void {
    const h = this.agents.alloc();
    const i = this.agents.index(h);
    this.agents.col('self')[i] = h;
    this.agents.col('zone')[i] = i % 7;
    this.agents.col('series')[i] = NULL_HANDLE;
    this.agents.col('pending')[i] = this.scheduler.schedule(at, ACT, h, 0, 50);
  }

  #liveAgent(slot: number): number {
    // Commands name agents by slot; only live slots are acted on.
    if (slot >= this.agents.highWater) return -1;
    const h = this.agents.col('self')[slot] ?? 0;
    // A freed row is zeroed, and 0 is the handle of slot 0, so also check the slot.
    return this.agents.isLive(h as Handle<'agent'>) && handleIndex(h as Handle<'agent'>) === slot ? slot : -1;
  }

  #apply(cmd: Cmd): void {
    if (cmd.k === 'spawn') {
      this.#spawn(simTime(this.clock.now + 1));
      return;
    }
    const i = this.#liveAgent(cmd.agent);
    if (i < 0) return;
    const a = this.agents;
    if (cmd.k === 'poke') {
      a.col('energy')[i] = (a.col('energy')[i] ?? 0) + 100;
    } else if (cmd.k === 'kill') {
      this.scheduler.cancel((a.col('pending')[i] ?? 0) as EventHandle);
      const series = a.col('series')[i] ?? NULL_HANDLE;
      if (series !== NULL_HANDLE) this.scheduler.cancelRecurring(series as RecurringHandle);
      a.free(a.col('self')[i] as Handle<'agent'>);
    } else {
      const series = a.col('series')[i] ?? NULL_HANDLE;
      if (cmd.on && series === NULL_HANDLE) {
        const period = 7_000 + (i % 5) * 1_000;
        a.col('series')[i] = this.scheduler.every(period as Duration, (i * 37) % period as Duration, PULSE, a.col('self')[i] ?? 0, 20);
      } else if (!cmd.on && series !== NULL_HANDLE) {
        this.scheduler.cancelRecurring(series as RecurringHandle);
        a.col('series')[i] = NULL_HANDLE;
      }
    }
  }

  #dispatch(kind: number, target: number, arg: number, time: number): void {
    if (kind === MINUTE_KIND) {
      this.#minuteFlag = true;
      return;
    }
    const h = target as Handle<'agent'>;
    if (!this.agents.isLive(h)) return;
    const a = this.agents;
    const i = a.index(h);
    if (kind === TICKLE) {
      a.col('energy')[i] = (a.col('energy')[i] ?? 0) * 0.5;
      return;
    }
    if (kind === PULSE) {
      a.col('level')[i] = ((a.col('level')[i] ?? 0) + 1) & 0xff;
      this.bus.send('tally', { delta: 1 });
      return;
    }
    if (kind === FAR) {
      a.col('mood')[i] = (a.col('mood')[i] ?? 0) - 3 - arg;
      return;
    }
    // ACT
    const r = this.#draw(i);
    const u = this.#draw(i);
    const delay = r < 0.05 ? 0 : Math.floor(-dmath.log(1 - u) * 2_000);
    a.col('pending')[i] = this.scheduler.schedule(simTime(time + delay), ACT, h, 0, 50);
    a.col('mood')[i] = (a.col('mood')[i] ?? 0) + (r < 0.5 ? 1 : -1);
    if (r > 0.8) {
      const peerSlot = Math.floor(this.#draw(i) * a.highWater);
      const peer = this.#liveAgent(peerSlot);
      if (peer >= 0) this.bus.send('ping', { to: a.col('self')[peer] ?? 0, from: i });
    }
    if (r > 0.3 && r < 0.33) {
      // Cancel and reschedule another agent's pending act (lazy cancel + new seq).
      const other = this.#liveAgent(Math.floor(this.#draw(i) * a.highWater));
      if (other >= 0 && other !== i) {
        const ph = (a.col('pending')[other] ?? 0) as EventHandle;
        if (this.scheduler.isPending(ph)) a.col('pending')[other] = this.scheduler.reschedule(ph, simTime(time + 1 + Math.floor(u * 3_000)));
      }
    }
    if (r > 0.4 && r < 0.42) this.scheduler.schedule(simTime(time + 2 * HOUR + Math.floor(u * HOUR)), FAR, h, i & 7, 30);
    if (r > 0.6 && r < 0.65) {
      const zone = a.col('zone')[i] ?? 0;
      this.trail.push([i, zone, Math.floor(u * 1000)].slice(0, 1 + (i % 3)));
    }
    if (r > 0.98 && this.trail.top > 0) {
      // Release the first live block found from a keyed position (exercises coalescing).
      const start = Math.floor(u * this.trail.top);
      for (let o = start; o < this.trail.top; o++) {
        try {
          const blk = this.trail.read(o, 1 + (this.trail.get(o, 0) % 3));
          this.trail.release(o, blk.length);
          break;
        } catch {
          // not a block start of that length
        }
      }
    }
  }

  #onPing(to: number, from: number): void {
    const h = to as Handle<'agent'>;
    if (!this.agents.isLive(h)) return;
    const i = this.agents.index(h);
    this.agents.col('pings')[i] = (this.agents.col('pings')[i] ?? 0) + 1;
    this.agents.col('energy')[i] = (this.agents.col('energy')[i] ?? 0) + 0.25;
    if ((from & 3) === 0) this.scheduler.schedule(this.clock.now, TICKLE, to, 0, 10);
    this.bus.send('tally', { delta: -1 });
  }

  #onTally(delta: number): void {
    const c = this.counters;
    const i = (Math.abs(delta) + c.count) % c.count;
    c.col('value')[i] = (c.col('value')[i] ?? 0) + delta;
    c.col('weight')[i] = (c.col('weight')[i] ?? 0) + delta * 0.125;
  }
}
