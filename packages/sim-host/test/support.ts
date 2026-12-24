/**
 * Small inline domains for sim-host unit tests (the toy domain lives in testkit; these exist so the
 * host's rules can be tested one at a time with an exact trace).
 */
import { commandKinds, eventKinds, messageKinds } from '@cityscape/contracts';
import { defineSchema, simTime, type Duration, type EventKind, type ScheduledEvent, type SimTime, type Table } from '@cityscape/kernel';
import type { DomainModule, DomainScheduler, MessageSender, MicroParticipant, RegisterContext } from '../src/index.js';
import { defaultSimConfig, type SimConfig } from '../src/index.js';

export const config = (seed = 1, domains: SimConfig['domains'] = {}): SimConfig => defaultSimConfig(seed, domains);

export const PROBE_ROW = defineSchema({ name: 'probeRow', version: 1, columns: { v: 'f64', n: 'u32' } } as const);
export const PROBE_EVENTS = eventKinds('probe', { tick: 1, chain: 2, late: 3, activate: 4, deactivate: 5, rogue: 6, spawnAt: 7 });
export type ProbeMessages = { note: { x: number } };
export const PROBE_MESSAGES = messageKinds<ProbeMessages>()('probe', ['note']);
export type ProbeCommand = { k: 'mark'; x: number };
export const PROBE_COMMANDS = commandKinds('probe', ['mark']);

export interface Probe extends DomainModule {
  readonly trace: string[];
  readonly sched: DomainScheduler;
  readonly table: Table<typeof PROBE_ROW, string>;
  readonly ids: typeof PROBE_EVENTS.ids;
  /** Events to schedule in init: [time, kind, arg, order?] (target 0). */
  plan: [number, EventKind, number, number?][];
  microActive: boolean;
  chainLength: number;
  /** Called from the `rogue` event with the register context (ownership tests). */
  rogue?: () => void;
  note?: MessageSender<ProbeMessages>;
}

/** A domain that records everything the host does to it, as `time:what` strings. */
export function createProbe(order = 10): Probe {
  let sched!: DomainScheduler;
  let table!: Table<typeof PROBE_ROW, string>;
  let clock!: RegisterContext['clock'];
  const ids = PROBE_EVENTS.ids;
  const p: Probe = {
    name: 'probe',
    order,
    trace: [],
    plan: [],
    microActive: false,
    chainLength: 0,
    get sched() {
      return sched;
    },
    get table() {
      return table;
    },
    ids,
    register(ctx) {
      sched = ctx.scheduler;
      clock = ctx.clock;
      table = ctx.createTable(PROBE_ROW, { initialCapacity: 4 });
      ctx.events(PROBE_EVENTS as never, (e: ScheduledEvent) => {
        const t = e.time;
        const what = (Object.keys(ids) as (keyof typeof ids)[]).find((k) => ids[k] === e.kind) ?? '?';
        p.trace.push(`${t}:${what}${e.arg ? `#${e.arg}` : ''}@${e.order}`);
        const v = table.col('v');
        v[0] = (v[0] ?? 0) * 1.5 + e.kind + t;
        if (e.kind === ids.chain && e.arg < p.chainLength) sched.schedule(t, ids.chain, 0, e.arg + 1);
        if (e.kind === ids.late) sched.schedule(t, ids.tick, 0, 99, 5);
        if (e.kind === ids.activate) p.microActive = true;
        if (e.kind === ids.deactivate) p.microActive = false;
        if (e.kind === ids.rogue) p.rogue?.();
        if (e.kind === ids.tick && e.arg === 7) p.note?.send('note', { x: t });
      });
      p.note = ctx.messages(PROBE_MESSAGES as never) as MessageSender<ProbeMessages>;
      ctx.subscribe<ProbeMessages, 'note'>('note', (m) => p.trace.push(`${clock.now}:note(${m.payload.x})`));
      ctx.commands<ProbeCommand>(PROBE_COMMANDS as never, (cmd, t) => {
        p.trace.push(`${t}:cmd(${cmd.x})`);
        const n = table.col('n');
        n[0] = (n[0] ?? 0) + cmd.x;
      });
      const micro: MicroParticipant = {
        active: () => p.microActive,
        step: (t) => p.trace.push(`${t}:step`),
        resolveBoundaries: (t) => p.trace.push(`${t}:resolve`),
      };
      ctx.micro(micro);
    },
    init() {
      table.alloc();
      for (const [t, k, arg, o] of p.plan) sched.schedule(simTime(t), k, 0, arg, o);
    },
    checkInvariants: () => [],
  };
  return p;
}

export const every = (period: number): Duration => period as Duration;
export const at = (t: number): SimTime => simTime(t);

const SCRIPT_EVENTS = eventKinds('script', { step: 60_001 });

export interface Script extends DomainModule {
  /** `[time, what to do]`. Set before the run starts; for a restore, set the same list again. */
  steps: [number, () => void][];
}

/**
 * A test domain that runs functions inside its own event handler, where they may call the request ports
 * of the domains in `requires`, as a real domain does. `register` takes those ports and subscribes.
 */
export function createScript(requires: readonly string[], register: (ctx: RegisterContext) => void): Script {
  let start!: () => void;
  const s: Script = {
    name: 'script',
    /** After every domain of the city. */
    order: 70,
    requires,
    steps: [],
    register(ctx) {
      ctx.events(SCRIPT_EVENTS as never, (e: ScheduledEvent) => s.steps[e.target]?.[1]());
      start = () => s.steps.forEach(([t], i) => ctx.scheduler.schedule(simTime(t), SCRIPT_EVENTS.ids.step, i));
      register(ctx);
    },
    init: () => start(),
    checkInvariants: () => [],
  };
  return s;
}
