/**
 * Scheduler + messages + commands + stores + hashing together, in a minimal advance loop shaped
 * like SIMULATION §3.3 (no micro step; the real loop is sim-host's, PR G). Test-only scenario.
 */
import { describe, expect, it } from 'vitest';
import {
  CommandLog,
  commandLogFromNdjson,
  CommandQueue,
  createScheduler,
  defineSchema,
  eventKind,
  hashState,
  MessageBus,
  MINUTE,
  OwnershipAudit,
  rand,
  SimClock,
  simTime,
  StoreRegistry,
  streamId,
  type Duration,
  type Handle,
  type SimTime,
  type StampedCommand,
} from '../src/index.js';

const AGENT = defineSchema({ name: 'agent', version: 1, columns: { energy: 'f64', pings: 'u32', ctr: 'u32' } } as const);
const ACT = eventKind(1);
const TICKLE = eventKind(2);
const MINUTE_KIND = eventKind(3);
type Msgs = { ping: { to: number; from: number } };
type Cmd = { k: 'poke'; agent: number };
const KINDS = ['poke'];
const N = 200;
const SEED = 20261213;
const S_ACT = streamId(1);

interface RunOptions {
  /** Live submissions: `(receivedAt, agent)`, submitted when the run reaches `receivedAt`. */
  readonly live?: readonly [number, number][];
  readonly replay?: CommandLog;
  readonly farBucket?: number;
  readonly until: number;
}

function run(opts: RunOptions) {
  const clock = new SimClock();
  const reg = new StoreRegistry();
  const tok = reg.registerDomain('toy', 50);
  const agents = reg.createTable(tok, AGENT, { initialCapacity: 0 });
  reg.seal();
  const sched = createScheduler(clock, opts.farBucket === undefined ? {} : { farBucket: opts.farBucket });
  const bus = new MessageBus<Msgs>(clock);
  bus.register('ping', 'toy');
  bus.subscribe('ping', 'toy', (m) => {
    const i = agents.index(m.payload.to as Handle<'agent'>);
    agents.col('pings')[i] = (agents.col('pings')[i] ?? 0) + 1;
    agents.col('energy')[i] = (agents.col('energy')[i] ?? 0) + 0.25;
    if ((m.payload.from & 3) === 0) sched.schedule(clock.now, TICKLE, m.payload.to, 0, 10); // same time, lower order
  });
  bus.seal();
  const log = new CommandLog<Cmd>();
  const queue = new CommandQueue<Cmd>({ kinds: KINDS, log });
  if (opts.replay !== undefined) for (const c of opts.replay.entries()) queue.enqueue(c as StampedCommand<Cmd>);
  const audit = new OwnershipAudit(reg, 'always');

  const handles: Handle<'agent'>[] = [];
  for (let a = 0; a < N; a++) {
    const h = agents.alloc();
    handles.push(h);
    sched.schedule(simTime(a % 17), ACT, h, 0, 50);
  }
  sched.every(MINUTE as Duration, 0 as Duration, MINUTE_KIND, 0, 1000);

  const draw = (i: number) => {
    const c = agents.col('ctr')[i] ?? 0;
    agents.col('ctr')[i] = c + 1;
    return rand(SEED, S_ACT, i, c);
  };
  const dispatch = (e: { kind: number; target: number; time: number }) =>
    audit.run('toy', () => {
      const h = e.target as Handle<'agent'>;
      if (e.kind === MINUTE_KIND) {
        minuteFlag = true;
        return;
      }
      const i = agents.index(h);
      if (e.kind === TICKLE) {
        agents.col('energy')[i] = (agents.col('energy')[i] ?? 0) * 0.5;
        return;
      }
      const r = draw(i);
      const delay = r < 0.05 ? 0 : Math.floor(r * 5000);
      sched.schedule(simTime(e.time + delay), ACT, h, 0, 50); // delay 0: same-time cascade
      if (r > 0.8) bus.send('ping', { to: handles[Math.floor(draw(i) * N)] ?? h, from: i });
    });

  const hashes: number[] = [];
  let minuteFlag = false;
  const live = [...(opts.live ?? [])];
  for (;;) {
    // Live input arrives "between instants": stamp it with the last processed instant.
    while (live.length > 0 && (live[0]?.[0] ?? 0) <= clock.now) {
      const [, agent] = live.shift() as [number, number];
      queue.submit({ k: 'poke', agent }, clock.now);
    }
    const nextLive = live.length > 0 ? (live[0]?.[0] ?? Infinity) : Infinity;
    const t = Math.min(sched.peekTime(), queue.nextDueTime(), nextLive, opts.until);
    if (t > opts.until || t === Infinity) break;
    clock.advanceTo(t as SimTime);
    for (const c of queue.takeDue(t as SimTime)) {
      const i = agents.index(handles[c.cmd.agent] as Handle<'agent'>);
      agents.col('energy')[i] = (agents.col('energy')[i] ?? 0) + 100;
    }
    for (let pass = 0; sched.peekTime() === t && pass < 8; pass++) {
      sched.drainAt(t as SimTime, dispatch);
      bus.flush(t as SimTime);
    }
    bus.flush(t as SimTime);
    if (minuteFlag) {
      minuteFlag = false;
      hashes.push(hashState(reg, [sched, bus, queue].map((x, k) => ({ name: String(k), hash: () => x.hash() }))).global);
    }
    if (t === opts.until) break;
  }
  return { hashes, log, audits: audit.audited, delivered: bus.delivered, applied: queue.applied };
}

const UNTIL = 20 * MINUTE;
const LIVE: [number, number][] = [
  [0, 1],
  [0, 2],
  [12_345, 7],
  [12_345, 8],
  [5 * MINUTE, 199],
  [11 * MINUTE + 1, 0],
];

describe('kernel integration: scheduler + messages + commands + stores + hash', () => {
  it('is deterministic: identical runs give identical minute hashes', () => {
    const a = run({ until: UNTIL, live: LIVE });
    const b = run({ until: UNTIL, live: LIVE });
    expect(a.hashes.length).toBe(20);
    expect(a.delivered).toBeGreaterThan(100);
    expect(a.audits).toBeGreaterThan(1000); // every dispatch audited, no OwnershipViolation
    expect(b.hashes).toEqual(a.hashes);
  });

  it('replaying the command log reproduces the live run exactly (D1)', () => {
    const live = run({ until: UNTIL, live: LIVE });
    expect(live.applied).toBe(LIVE.length);
    const parsed = commandLogFromNdjson<Cmd>(live.log.toNdjson(), KINDS);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const replay = run({ until: UNTIL, replay: parsed.value });
    expect(replay.hashes).toEqual(live.hashes);
  });

  it('commands change the state (the hashes are sensitive to them)', () => {
    const withCmds = run({ until: UNTIL, live: LIVE });
    const without = run({ until: UNTIL });
    expect(without.hashes).not.toEqual(withCmds.hashes);
  });

  it('the far queue does not change results', () => {
    const heapOnly = run({ until: UNTIL, live: LIVE, farBucket: 0 });
    const tiny = run({ until: UNTIL, live: LIVE, farBucket: 1000 });
    const hour = run({ until: UNTIL, live: LIVE });
    expect(tiny.hashes).toEqual(heapOnly.hashes);
    expect(hour.hashes).toEqual(heapOnly.hashes);
  });
});
