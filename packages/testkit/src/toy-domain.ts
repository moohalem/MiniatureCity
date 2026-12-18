/**
 * The test-only toy domain (PHASE_0_PLAN §6.1, ROADMAP A0-1, plan D5). Deterministic but busy
 * enough to catch ordering bugs. It is not a city domain and must never look like one.
 *
 * - `agents` agents (default 10,000) in a SoA table (`counter`, `energy`, `pings`, `rngCtr`, plus
 *   `pending`, the handle of the agent's one pending `act`, and `self`).
 * - `act` per agent: draws from `rand(seed, TOY_ACT, agent, rngCtr++)`; schedules its next `act`
 *   at `now + delay` (exponential via `dmath.log`, whole ms; 5% delay 0, a same-time cascade); 20%
 *   sends `ping{to, from}` to a keyed-random agent; 3% cancels another agent's pending `act` and
 *   schedules a new one (lazy cancel); 0.5% schedules a `far` event 1–3 h ahead (far queue). While
 *   the micro window is active, `act` reads a particle position (event-after-micro order).
 * - The `ping` subscriber updates the recipient and, for every eighth sender, schedules a `nudge`
 *   at the current time with a lower order (40) than the sender (50): the next-pass rule.
 * - A recurring `quarter` event every 15 game minutes (`every`).
 * - The toy micro participant (`toy-micro.ts`): 500 particles, active only in configured windows.
 * - Command `poke{agent}`.
 * - Invariants: `sum(pings)` equals messages delivered; every agent has exactly one pending `act`.
 * - Extra chunk `stats` (the delivered-message count lives outside the tables, to exercise domain
 *   extra chunks in snapshots and the state hash).
 */
import {
  commandKinds,
  eventKinds,
  messageKinds,
  streamIds,
} from '@cityscape/contracts';
import {
  defineSchema,
  dmath,
  err,
  HOUR,
  KernelError,
  MINUTE,
  ok,
  rand,
  requireRange,
  simTime,
  type Duration,
  type EventHandle,
  type Handle,
  type JsonValue,
  type ScheduledEvent,
  type Table,
} from '@cityscape/kernel';
import type { DomainModule, DomainScheduler, ExtraChunk, InvariantReport, MessageSender, RegisterContext } from '@cityscape/sim-host';
import { createToyMicro, type ToyMicro, type ToyWindow } from './toy-micro.js';

export const TOY_DOMAIN = 'toy';
export const TOY_ORDER = 50;
/** Order of `nudge`: lower than the sender's, so it runs in the next same-time pass. */
export const TOY_NUDGE_ORDER = 40;

export const TOY_EVENTS = eventKinds(TOY_DOMAIN, { act: 1, nudge: 2, quarter: 3, far: 4, windowOpen: 5, windowClose: 6 });
export const TOY_STREAMS = streamIds(TOY_DOMAIN, { act: 1 });
export type ToyMessages = { ping: { to: number; from: number } };
export const TOY_MESSAGES = messageKinds<ToyMessages>()(TOY_DOMAIN, ['ping']);
export type ToyCommand = { k: 'poke'; agent: number };
export const TOY_COMMANDS = commandKinds(TOY_DOMAIN, ['poke']);

export const TOY_AGENT = defineSchema({
  name: 'toyAgent',
  version: 1,
  columns: { counter: 'u32', energy: 'f64', pings: 'u32', rngCtr: 'u32', pending: 'u32', self: 'handle' },
} as const);
export const TOY_STATS = defineSchema({
  name: 'toyStats',
  version: 1,
  columns: { actsScheduled: 'f64', actsFired: 'f64', actsCancelled: 'f64', farPending: 'f64', nudges: 'f64', quarters: 'f64', pokes: 'f64' },
} as const);

export type ToySettings = {
  readonly agents: number;
  /** Mean of the exponential `act` delay, game ms. */
  readonly meanDelayMs: number;
  readonly particles: number;
  /** Daily micro windows `[start, end)` in ms since midnight. */
  readonly windows: readonly ToyWindow[];
};

export const DEFAULT_TOY_SETTINGS: ToySettings = Object.freeze({
  agents: 10_000,
  meanDelayMs: 10 * MINUTE,
  particles: 500,
  // The first window opens off-grid (06:00:00.050): materialisation must wait for 06:00:00.100.
  windows: Object.freeze([Object.freeze([6 * HOUR + 50, 6 * HOUR + 15 * MINUTE] as const), Object.freeze([18 * HOUR, 18 * HOUR + 10 * MINUTE] as const)]),
});

/** Reads toy settings from `config.domains.toy` (missing fields take the defaults). */
export function toySettings(v: JsonValue | undefined): ToySettings {
  if (v === undefined) return DEFAULT_TOY_SETTINGS;
  requireRange(typeof v === 'object' && v !== null && !Array.isArray(v), 'toy settings must be an object');
  const o = v as { readonly [k: string]: JsonValue };
  for (const k of Object.keys(o)) requireRange(['agents', 'meanDelayMs', 'particles', 'windows'].includes(k), `unknown toy setting '${k}'`);
  const int = (k: string, lo: number, hi: number, d: number): number => {
    const x = o[k];
    if (x === undefined) return d;
    requireRange(typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi, `toy setting ${k} must be an integer in ${lo}..${hi}`);
    return x;
  };
  let windows = DEFAULT_TOY_SETTINGS.windows;
  const w = o['windows'];
  if (w !== undefined) {
    requireRange(Array.isArray(w), 'toy setting windows must be an array');
    windows = (w as readonly JsonValue[]).map((x) => {
      requireRange(Array.isArray(x) && x.length === 2, 'a toy window is [start, end]');
      const [s, e] = x as readonly number[];
      requireRange(Number.isInteger(s) && Number.isInteger(e) && (s ?? -1) >= 0 && (s ?? 0) < (e ?? 0) && (e ?? 0) < 86_400_000, 'a toy window is [start, end) within one day');
      return [s as number, e as number] as const;
    });
  }
  return Object.freeze({
    agents: int('agents', 1, 1 << 20, DEFAULT_TOY_SETTINGS.agents),
    meanDelayMs: int('meanDelayMs', 1, 7 * 86_400_000, DEFAULT_TOY_SETTINGS.meanDelayMs),
    particles: int('particles', 1, 1 << 16, DEFAULT_TOY_SETTINGS.particles),
    windows,
  });
}

/** Read-only facts about a toy instance, for tests. */
export interface ToyProbe {
  readonly settings: ToySettings;
  readonly delivered: number;
  readonly agents: Table<typeof TOY_AGENT, string>;
  readonly stats: Table<typeof TOY_STATS, string>;
  readonly micro: ToyMicro;
}

export interface ToyDomain extends DomainModule {
  /** Available after `register`. */
  readonly probe: ToyProbe;
}

/** Builds a fresh toy domain module (one per simulation: modules hold their state). */
export function createToyDomain(): ToyDomain {
  let settings = DEFAULT_TOY_SETTINGS;
  let seed = 0;
  let agents!: Table<typeof TOY_AGENT, string>;
  let stats!: Table<typeof TOY_STATS, string>;
  let sched!: DomainScheduler;
  let ctxClock!: RegisterContext['clock'];
  let ping!: MessageSender<ToyMessages>;
  let micro!: ToyMicro;
  let delivered = 0;
  const { act, nudge, quarter, far, windowOpen, windowClose } = TOY_EVENTS.ids;
  const S_ACT = TOY_STREAMS.ids.act;

  const bump = (col: keyof (typeof TOY_STATS)['columns'], by = 1): void => {
    const c = stats.col(col);
    c[0] = (c[0] ?? 0) + by;
  };
  const draw = (i: number): number => {
    const ctr = agents.col('rngCtr');
    const c = ctr[i] ?? 0;
    ctr[i] = c + 1;
    return rand(seed, S_ACT, i, c);
  };
  const scheduleAct = (i: number, at: number): void => {
    agents.col('pending')[i] = sched.schedule(simTime(at), act, agents.col('self')[i] ?? 0);
    bump('actsScheduled');
  };

  const onAct = (e: ScheduledEvent): void => {
    const i = agents.index(e.target as Handle<'toyAgent'>);
    const now = e.time;
    bump('actsFired');
    const r = draw(i);
    const u = draw(i);
    const counter = agents.col('counter');
    counter[i] = (counter[i] ?? 0) + 1;
    const energy = agents.col('energy');
    if (micro.isActive()) energy[i] = (energy[i] ?? 0) + micro.sampleX(i) * 1e-3;
    const delay = r < 0.05 ? 0 : Math.round(-dmath.log(1 - u) * settings.meanDelayMs);
    scheduleAct(i, now + delay);
    if (r >= 0.05 && r < 0.25) {
      const peer = Math.floor(draw(i) * settings.agents);
      ping.send('ping', { to: agents.col('self')[peer] ?? 0, from: i });
    } else if (r >= 0.25 && r < 0.28) {
      const other = Math.floor(draw(i) * settings.agents);
      if (other !== i && sched.cancel((agents.col('pending')[other] ?? 0) as EventHandle)) {
        bump('actsCancelled');
        scheduleAct(other, now + 1 + Math.floor(draw(i) * settings.meanDelayMs));
      }
    } else if (r >= 0.28 && r < 0.285) {
      sched.schedule(simTime(now + HOUR + Math.floor(u * 2 * HOUR)), far, e.target);
      bump('farPending');
    }
  };

  const onEvent = (e: ScheduledEvent): void => {
    switch (e.kind) {
      case act:
        onAct(e);
        return;
      case nudge: {
        const i = agents.index(e.target as Handle<'toyAgent'>);
        const energy = agents.col('energy');
        energy[i] = (energy[i] ?? 0) * 0.5;
        return;
      }
      case quarter:
        bump('quarters');
        return;
      case far: {
        const i = agents.index(e.target as Handle<'toyAgent'>);
        const energy = agents.col('energy');
        energy[i] = (energy[i] ?? 0) - 1;
        bump('farPending', -1);
        return;
      }
      case windowOpen:
        micro.open();
        return;
      case windowClose:
        micro.close();
        return;
      default:
        throw new KernelError('state', `toy: unexpected event kind ${e.kind}`);
    }
  };

  const statsChunk: ExtraChunk = Object.freeze({
    name: 'stats',
    version: 1,
    write: () => {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, delivered, true);
      return b;
    },
    prepareRestore: (bytes: Uint8Array, version: number) => {
      if (version !== 1 || bytes.length !== 8) return err('toy stats chunk must be 8 bytes (version 1)');
      const v = new DataView(bytes.buffer, bytes.byteOffset, 8).getFloat64(0, true);
      if (!(Number.isSafeInteger(v) && v >= 0)) return err('toy delivered count must be a non-negative integer');
      return ok(() => {
        delivered = v;
      });
    },
  });

  const mod: ToyDomain = {
    name: TOY_DOMAIN,
    order: TOY_ORDER,
    get probe(): ToyProbe {
      return { settings, delivered, agents, stats, micro };
    },
    register(ctx) {
      settings = toySettings(ctx.settings);
      seed = ctx.config.seed;
      sched = ctx.scheduler;
      ctxClock = ctx.clock;
      agents = ctx.createTable(TOY_AGENT, { initialCapacity: settings.agents });
      stats = ctx.createTable(TOY_STATS, { initialCapacity: 1 });
      micro = createToyMicro(ctx, settings.particles);
      ctx.events(TOY_EVENTS, onEvent);
      ctx.streams(TOY_STREAMS);
      ping = ctx.messages(TOY_MESSAGES);
      ctx.subscribe<ToyMessages, 'ping'>('ping', (m) => {
        const to = m.payload.to as Handle<'toyAgent'>;
        if (!agents.isLive(to)) return;
        const i = agents.index(to);
        const pings = agents.col('pings');
        pings[i] = (pings[i] ?? 0) + 1;
        const energy = agents.col('energy');
        energy[i] = (energy[i] ?? 0) + 0.5;
        delivered += 1;
        if (m.payload.from % 8 === 0) {
          sched.schedule(ctxClock.now, nudge, to, 0, TOY_NUDGE_ORDER);
          bump('nudges');
        }
      });
      ctx.commands<ToyCommand>(TOY_COMMANDS, (cmd) => {
        const a = cmd.agent;
        if (!(Number.isInteger(a) && a >= 0 && a < settings.agents)) return; // ignored: not an agent
        const energy = agents.col('energy');
        energy[a] = (energy[a] ?? 0) + 100;
        bump('pokes');
      });
      ctx.micro(micro.participant);
    },
    init() {
      stats.alloc();
      micro.init();
      for (let i = 0; i < settings.agents; i++) {
        const h = agents.alloc();
        const slot = agents.index(h);
        agents.col('self')[slot] = h;
      }
      for (let i = 0; i < settings.agents; i++) scheduleAct(i, Math.floor(draw(i) * settings.meanDelayMs));
      sched.every((15 * MINUTE) as Duration, 0 as Duration, quarter, 0);
      for (const [start, end] of settings.windows) {
        sched.every(86_400_000 as Duration, start as Duration, windowOpen, 0);
        sched.every(86_400_000 as Duration, end as Duration, windowClose, 0);
      }
    },
    extraChunks: () => [statsChunk],
    checkInvariants(): InvariantReport {
      const out: string[] = [];
      let pingSum = 0;
      const pings = agents.col('pings');
      const pending = agents.col('pending');
      for (let i = 0; i < settings.agents; i++) {
        pingSum += pings[i] ?? 0;
        if (!sched.isPending((pending[i] ?? 0) as EventHandle)) out.push(`agent ${i} has no pending act`);
      }
      if (pingSum !== delivered) out.push(`sum(pings) ${pingSum} != delivered ${delivered}`);
      const s = (c: keyof (typeof TOY_STATS)['columns']): number => stats.col(c)[0] ?? 0;
      const outstanding = s('actsScheduled') - s('actsFired') - s('actsCancelled');
      if (outstanding !== settings.agents) out.push(`${outstanding} acts outstanding for ${settings.agents} agents`);
      if (s('farPending') < 0) out.push('negative farPending');
      out.push(...agents.checkInvariants(), ...micro.checkInvariants());
      return out.slice(0, 20);
    },
  };
  return mod;
}

