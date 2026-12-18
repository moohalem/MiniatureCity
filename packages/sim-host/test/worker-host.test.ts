import { MINUTE, simTime } from '@cityscape/kernel';
import { PROTOCOL_VERSION, readFrameHeader, type FrameHeader } from '@cityscape/protocol';
import { describe, expect, it } from 'vitest';
import { createSimulation, MemorySlots, simConfigIdentity, startWorker, WORKER_QUERY_KINDS, WorkerHost, type DomainModule, type WorkerHostOptions } from '../src/index.js';
import { config, createProbe, type Probe } from './support.js';
import { ManualTimers, ManualWall, RecordingScope } from './worker.js';

const v = PROTOCOL_VERSION;

function setup(o: Partial<WorkerHostOptions> & { probe?: (p: Probe) => void } = {}) {
  const scope = new RecordingScope();
  const wall = new ManualWall();
  const timers = new ManualTimers();
  const probes: Probe[] = [];
  const modules = (): DomainModule[] => {
    const p = createProbe();
    o.probe?.(p);
    probes.push(p);
    return [p];
  };
  const host = startWorker({ config: config(3), modules, wall, timers, slots: new MemorySlots(), ...o }, scope);
  /** Advances the wall clock by `ms` and runs one slice through the timer. */
  const step = (ms = 8, n = 1): void => {
    for (let i = 0; i < n; i++) {
      wall.t += ms;
      timers.fire();
    }
  };
  const frames = (): FrameHeader[] =>
    scope.of('frame').map((m) => {
      const h = readFrameHeader(new DataView(m['frame'] as ArrayBuffer));
      if (!h.ok) throw new Error(h.error.message);
      return h.value;
    });
  const last = (): FrameHeader => {
    const f = frames();
    const x = f[f.length - 1];
    if (x === undefined) throw new Error('no frame');
    return x;
  };
  const results = (t: string) => scope.of(t);
  return { scope, wall, timers, host, step, frames, last, results, probes };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r));
};

describe('WorkerHost lifecycle', () => {
  it('posts ready, then a first frame, and runs a slice per timer tick', () => {
    const { scope, host, step, frames, timers } = setup();
    expect(host.state).toBe('running');
    const [ready, first] = scope.posted as Record<string, unknown>[];
    expect(ready).toEqual({ v, t: 'ready', configId: simConfigIdentity(config(3)), commandKinds: ['setSpeed', 'pause', 'resume', 'save', 'load', 'mark'], queryKinds: [...WORKER_QUERY_KINDS], speed: 5, paused: false });
    expect(first?.['t']).toBe('frame');
    expect(frames()[0]).toEqual({ schema: 1, seq: 0, now: 0, speed: 0, attentionVersion: 0 });
    expect(timers.queue[0]?.ms).toBe(8);
    step(8, 10);
    const f = frames();
    expect(f.map((x) => x.seq)).toEqual(Array.from({ length: f.length }, (_, i) => i));
    expect(f[f.length - 1]?.now).toBe(400); // 80 wall ms at 5×
    expect(f[f.length - 1]?.speed).toBe(5);
    host.start(); // no-op once started
    expect(scope.of('ready')).toHaveLength(1);
  });

  it('shutdown answers closed, stops the loop and ignores later messages', () => {
    const { scope, host, step, timers } = setup();
    step();
    scope.send({ v, t: 'shutdown' });
    expect(host.state).toBe('closed');
    expect(scope.posted[scope.posted.length - 1]).toEqual({ v, t: 'closed' });
    expect(timers.queue).toHaveLength(0);
    expect(scope.listeners).toHaveLength(0);
    const n = scope.posted.length;
    host.slice();
    host.shutdown();
    expect(scope.posted).toHaveLength(n);
  });

  it('validates its options', () => {
    const scope = new RecordingScope();
    const base = { config: config(), modules: () => [createProbe()] };
    expect(() => new WorkerHost(scope, { ...base, minuteHistory: 0 })).toThrow(RangeError);
    expect(() => new WorkerHost(scope, { ...base, sliceMs: Number.NaN })).toThrow(RangeError);
    expect(() => new WorkerHost(scope, { ...base, runUntil: -1 })).toThrow(RangeError);
    const idle = new WorkerHost(scope, base);
    expect(idle.state).toBe('idle');
    expect(idle.host).toBeUndefined();
    idle.slice(); // nothing to do before start
    expect(scope.posted).toEqual([]);
  });
});

describe('WorkerHost time control', () => {
  it('changes speed, pauses (time stops, frames stop) and resumes', async () => {
    const { scope, step, last, frames } = setup();
    step(8, 5);
    scope.send({ v, t: 'command', id: 1, command: { k: 'setSpeed', speed: 600 } });
    await flush();
    expect(scope.of('command-result')).toEqual([{ v, t: 'command-result', id: 1, ok: true, outcome: { k: 'time-control', speed: 600, paused: false } }]);
    const t0 = last().now;
    step(8, 125); // one wall second
    expect(last().now - t0).toBe(600_000);
    expect(last().speed).toBeCloseTo(600, 3);

    scope.send({ v, t: 'command', id: 2, command: { k: 'pause' } });
    await flush();
    expect(last().speed).toBe(0);
    const paused = last();
    const n = frames().length;
    step(8, 50);
    expect(frames()).toHaveLength(n); // nothing changed: no frames
    expect(last()).toEqual(paused);

    scope.send({ v, t: 'command', id: 3, command: { k: 'resume' } });
    await flush();
    step(8, 10);
    expect(last().now).toBe(paused.now + 48_000); // 80 ms at 600×, none owed for the pause
  });

  it('can start paused at a given speed', () => {
    const { scope, step, last } = setup({ speed: 1, paused: true });
    expect(scope.of('ready')[0]).toMatchObject({ speed: 1, paused: true });
    step(8, 20);
    expect(last().now).toBe(0);
  });
});

describe('WorkerHost commands and errors', () => {
  it('queues domain commands, refuses invalid ones and reports invalid envelopes without stopping', async () => {
    const { scope, step, probes, host } = setup();
    step();
    scope.send({ v, t: 'command', id: 7, command: { k: 'mark', x: 5 } });
    scope.send({ v, t: 'command', id: 8, command: { k: 'nope' } });
    scope.send({ v, t: 'command', id: 9, command: { k: 'setSpeed', speed: 2 } });
    scope.send({ v, t: 'command', id: 10, command: { k: 'mark', x: -0 } });
    await flush();
    const r = scope.of('command-result').sort((a, b) => (a['id'] as number) - (b['id'] as number));
    expect(r[0]).toEqual({ v, t: 'command-result', id: 7, ok: true, outcome: { k: 'queued', applyAt: 41, cseq: 0 } });
    expect(r.slice(1).map((x) => [x['id'], (x['error'] as { code: string }).code])).toEqual([
      [8, 'unknown-kind'],
      [9, 'bad-value'],
      [10, 'bad-value'],
    ]);
    expect(r[3]?.['error']).toEqual({ code: 'bad-value', path: '$.x', message: 'number 0 has no exact JSON form' }); // the -0 never reaches the host
    step();
    expect(probes[0]?.trace).toContain('41:cmd(5)');

    scope.send({ v: 2, t: 'command', id: 1, command: {} });
    scope.send({ v, t: 'launch' });
    scope.send('hello');
    scope.send({ v, t: 'command', id: -1, command: {} });
    scope.send({ v, t: 'query', request: { v, id: 4, kind: 'host.config', args: { x: Number.NaN } } });
    scope.send({ v, t: 'query', request: [Number.NaN] });
    expect(scope.of('query-result')[0]?.['response']).toEqual({ v, id: 4, ok: false, error: { code: 'bad-args', message: '$.args.x: number NaN has no exact JSON form' } });
    const errors = scope.of('error');
    expect(errors.map((e) => e['fatal'])).toEqual([false, false, false, false, false]);
    expect(errors.map((e) => String(e['message']).split(' (')[0])).toEqual(['invalid message at $.v', 'invalid message at $.t', 'invalid message at $', 'invalid message at $.id', 'invalid message at $.request[0]']);
    expect(host.state).toBe('running');
  });

  it('saves and loads; a load clears the minute history', async () => {
    const { scope, step, last, results } = setup({ speed: 600 });
    step(8, 30); // 144 game s
    scope.send({ v, t: 'command', id: 1, command: { k: 'save', slot: 'a' } });
    await flush();
    expect(results('command-result')[0]).toMatchObject({ id: 1, ok: true, outcome: { k: 'saved', slot: 'a' } });
    const savedAt = last().now;
    step(8, 30);
    scope.send({ v, t: 'query', request: { v, id: 1, kind: 'host.minuteHashes', args: {} } });
    const before = results('query-result')[0]?.['response'] as { result: { checkpoints: { t: number }[] } };
    expect(before.result.checkpoints.length).toBe(4);
    scope.send({ v, t: 'command', id: 2, command: { k: 'load', slot: 'a' } });
    scope.send({ v, t: 'command', id: 22, command: { k: 'save', slot: 'b' } }); // while loading
    await flush();
    scope.send({ v, t: 'command', id: 3, command: { k: 'load', slot: 'missing' } });
    await flush();
    expect(results('command-result').find((r) => r['id'] === 22)).toMatchObject({ ok: false, error: { code: 'busy' } });
    expect(results('command-result').find((r) => r['id'] === 2)).toMatchObject({ id: 2, ok: true, outcome: { k: 'loaded', slot: 'a', now: savedAt } });
    expect(results('command-result').find((r) => r['id'] === 3)).toMatchObject({ id: 3, ok: false, error: { code: 'no-such-slot' } });
    expect(last().now).toBe(savedAt);
    scope.send({ v, t: 'query', request: { v, id: 2, kind: 'host.minuteHashes', args: {} } });
    expect(results('query-result')[1]?.['response']).toMatchObject({ ok: true, result: { checkpoints: [], dropped: 0, loads: 1, now: savedAt } });
    step(8, 30);
    scope.send({ v, t: 'query', request: { v, id: 3, kind: 'host.minuteHashes', args: {} } });
    const after = results('query-result')[2]?.['response'] as { result: { checkpoints: { t: number }[] } };
    expect(after.result.checkpoints.map((c) => c.t)).toEqual(before.result.checkpoints.map((c) => c.t).filter((t) => t > savedAt));
  });

  it('stops on a throw while advancing, refuses commands and still answers queries', async () => {
    const { scope, step, host, timers } = setup({
      probe: (p) => {
        p.plan = [[100, p.ids.rogue, 0]];
        p.rogue = () => {
          throw new Error('boom');
        };
      },
    });
    step(8, 5); // reaches 100 at 5×
    expect(host.state).toBe('failed');
    expect(scope.of('error')).toEqual([{ v, t: 'error', fatal: true, message: 'simulation stopped: Error: boom' }]);
    expect(timers.queue).toHaveLength(0);
    scope.send({ v, t: 'command', id: 4, command: { k: 'pause' } });
    await flush();
    expect(scope.of('command-result')[0]).toMatchObject({ id: 4, ok: false, error: { code: 'stopped', message: 'the simulation is stopped' } });
    scope.send({ v, t: 'query', request: { v, id: 9, kind: 'host.telemetry', args: {} } });
    expect(scope.of('query-result')[0]?.['response']).toMatchObject({ id: 9, ok: true, result: { state: 'failed' } });
  });

  it('reports a simulation that cannot be built as fatal', async () => {
    const scope = new RecordingScope();
    const host = startWorker(
      {
        config: config(),
        modules: () => {
          throw new TypeError('no modules');
        },
        timers: new ManualTimers(),
      },
      scope,
    );
    expect(host.state).toBe('failed');
    expect(scope.posted).toEqual([{ v, t: 'error', fatal: true, message: 'simulation stopped: TypeError: no modules' }]);
    scope.send({ v, t: 'command', id: 1, command: { k: 'pause' } });
    scope.send({ v, t: 'query', request: { v, id: 2, kind: 'host.telemetry', args: {} } });
    await flush();
    expect(scope.of('command-result')[0]).toMatchObject({ ok: false, error: { code: 'stopped' } });
    expect(scope.of('query-result')[0]?.['response']).toMatchObject({ id: 2, ok: false, error: { code: 'failed' } });
    const other = startWorker({ config: config(), modules: () => [createProbe()], timers: new ManualTimers() }, new RecordingScope());
    expect(other.state).toBe('running');
    const notString = new RecordingScope();
    startWorker(
      {
        config: config(),
        modules: () => {
          throw 'plain';
        },
      },
      notString,
    );
    expect(notString.of('error')[0]?.['message']).toBe('simulation stopped: plain');
  });

  it('turns a throw inside a command into a fatal error', async () => {
    const { scope, host } = setup();
    const ph = host.host;
    if (ph === undefined) throw new Error('no host');
    ph.command = () => Promise.reject(new Error('kaput'));
    scope.send({ v, t: 'command', id: 5, command: { k: 'pause' } });
    await flush();
    expect(host.state).toBe('failed');
    expect(scope.of('command-result')[0]).toMatchObject({ id: 5, ok: false, error: { code: 'stopped' } });
  });

  it('drops the answer to a command that completes after shutdown', async () => {
    const { scope, host } = setup();
    scope.send({ v, t: 'command', id: 1, command: { k: 'save', slot: 's' } });
    scope.send({ v, t: 'shutdown' });
    await flush();
    expect(host.state).toBe('closed');
    expect(scope.of('command-result')).toEqual([]);
  });
});

describe('WorkerHost queries', () => {
  it('answers every query kind and refuses bad requests with the right code', () => {
    const { scope, step, host } = setup({ minuteHistory: 3, speed: 600 });
    step(8, 70); // 336 game s: 5 minutes
    const ask = (request: unknown): Record<string, unknown> => {
      scope.send({ v, t: 'query', request });
      const r = scope.of('query-result');
      return r[r.length - 1]?.['response'] as Record<string, unknown>;
    };
    const sim = host.host?.sim;
    if (sim === undefined) throw new Error('no sim');
    expect(ask({ v, id: 1, kind: 'host.config', args: {} })).toEqual({ v, id: 1, ok: true, result: { config: JSON.parse(JSON.stringify(sim.config)), configId: simConfigIdentity(sim.config) } });
    const hash = sim.stateHash();
    expect(ask({ v, id: 2, kind: 'host.stateHash', args: {} })).toEqual({ v, id: 2, ok: true, result: { t: sim.now, global: hash.global, domains: { probe: hash.perDomain.get('probe') } } });
    const tel = ask({ v, id: 3, kind: 'host.telemetry', args: {} });
    expect(tel).toMatchObject({ ok: true, result: { speed: 600, paused: false, speedLimited: false, state: 'running', loads: 0, sim: { now: sim.now, minutes: 5 } } });
    const mh = ask({ v, id: 4, kind: 'host.minuteHashes', args: {} }) as { result: { checkpoints: { t: number; global: number }[]; dropped: number } };
    expect(mh.result.checkpoints.map((c) => c.t)).toEqual([3, 4, 5].map((m) => m * MINUTE));
    expect(mh.result.dropped).toBe(2);
    const from = ask({ v, id: 5, kind: 'host.minuteHashes', args: { from: 4 * MINUTE + 1 } }) as { result: { checkpoints: { t: number }[] } };
    expect(from.result.checkpoints.map((c) => c.t)).toEqual([5 * MINUTE]);
    const detail = ask({ v, id: 6, kind: 'host.hashDetail', args: {} }) as { result: { stores: Record<string, unknown>; global: number } };
    expect(detail.result.global).toBe(hash.global);
    expect(Object.keys(detail.result.stores)).toEqual(['probe/probeRow']);
    const cols = ask({ v, id: 7, kind: 'host.hashDetail', args: { level: 'columns' } }) as { result: { stores: Record<string, { segments?: unknown }> } };
    expect(cols.result.stores['probe/probeRow']?.segments).toBeDefined();
    expect(ask({ v, id: 8, kind: 'host.hashDetail', args: { level: 'domains' } })).toMatchObject({ ok: true, result: { global: hash.global } });

    const code = (r: Record<string, unknown>): [unknown, unknown] => [r['id'], (r['error'] as { code?: unknown } | undefined)?.code];
    expect(code(ask({ v, id: 10, kind: 'host.nothing', args: {} }))).toEqual([10, 'unknown-kind']);
    expect(code(ask({ v: 9, id: 11, kind: 'host.config', args: {} }))).toEqual([11, 'unsupported-version']);
    expect(code(ask({ v, id: -3, kind: 'host.config', args: {} }))).toEqual([0, 'bad-args']);
    expect(code(ask([1]))).toEqual([0, 'bad-args']);
    expect(code(ask({ v, id: 12, kind: 'host.config', args: { x: 1 } }))).toEqual([12, 'bad-args']);
    expect(code(ask({ v, id: 13, kind: 'host.stateHash', args: { x: 1 } }))).toEqual([13, 'bad-args']);
    expect(code(ask({ v, id: 14, kind: 'host.telemetry', args: { x: 1 } }))).toEqual([14, 'bad-args']);
    expect(code(ask({ v, id: 15, kind: 'host.hashDetail', args: { level: 'all' } }))).toEqual([15, 'bad-args']);
    expect(code(ask({ v, id: 16, kind: 'host.hashDetail', args: { depth: 1 } }))).toEqual([16, 'bad-args']);
    expect(code(ask({ v, id: 17, kind: 'host.minuteHashes', args: { from: -1 } }))).toEqual([17, 'bad-args']);
    expect(code(ask({ v, id: 18, kind: 'host.minuteHashes', args: { to: 1 } }))).toEqual([18, 'bad-args']);
    sim.hashDetail = () => {
      throw new Error('detail failed');
    };
    expect(ask({ v, id: 19, kind: 'host.hashDetail', args: {} })).toMatchObject({ id: 19, ok: false, error: { code: 'failed', message: 'detail failed' } });
  });
});

describe('WorkerHost runUntil (T8.2 harness mode)', () => {
  it('runs unpaced to exactly the target, pauses there, and matches a direct run', () => {
    const until = 7 * MINUTE + 1234;
    const plan = (p: Probe): void => {
      p.plan = [
        [5, p.ids.tick, 1],
        [61_000, p.ids.chain, 0],
        [200_000, p.ids.tick, 2],
      ];
      p.chainLength = 4;
    };
    let calls = 0;
    // Each budget check advances the wall clock, so the run takes several slices.
    const wall = new ManualWall();
    const ticking = { now: () => (calls++, (wall.t += 1)) };
    const { step, last, host, results, scope } = setup({ probe: plan, runUntil: until, sliceBudgetMs: 3, wall: ticking as unknown as ManualWall, speed: 1 });
    let slices = 0;
    while (host.host?.pacer.paused !== true && slices < 1000) {
      step(0);
      slices += 1;
    }
    expect(slices).toBeGreaterThan(1);
    expect(last().now).toBe(until);
    expect(last().speed).toBe(0);
    const mid = results('frame').length;
    expect(mid).toBeGreaterThan(2);
    step(0, 5);
    expect(results('frame')).toHaveLength(mid); // paused at the target
    scope.send({ v, t: 'query', request: { v, id: 1, kind: 'host.minuteHashes', args: {} } });
    const trail = (scope.of('query-result')[0]?.['response'] as { result: { checkpoints: { t: number; global: number }[] } }).result.checkpoints;

    const p = createProbe();
    plan(p);
    const direct: [number, number][] = [];
    const sim = createSimulation(config(3), [p], { onMinute: (r) => direct.push([r.time, r.hash]) });
    sim.advanceTo(simTime(until));
    expect(trail.map((c) => [c.t, c.global])).toEqual(direct);
    expect(direct).toHaveLength(7);
    expect(calls).toBeGreaterThan(0);
  });
});
