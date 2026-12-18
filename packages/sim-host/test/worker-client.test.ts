import { PROTOCOL_VERSION } from '@cityscape/protocol';
import { describe, expect, it } from 'vitest';
import { simConfigIdentity, startWorker, WorkerClient, type FrameHeader, type WorkerClientError } from '../src/index.js';
import { config, createProbe } from './support.js';
import { channel, flush, ManualTimers, ManualWall } from './worker.js';

const v = PROTOCOL_VERSION;

function connected(o: { rogueAt?: number } = {}) {
  const { scope, worker } = channel();
  const wall = new ManualWall();
  const timers = new ManualTimers();
  const frames: FrameHeader[] = [];
  const errors: WorkerClientError[] = [];
  const client = new WorkerClient(worker, { onFrame: (h) => frames.push(h), onError: (e) => errors.push(e) });
  const host = startWorker(
    {
      config: config(5),
      modules: () => {
        const p = createProbe();
        if (o.rogueAt !== undefined) {
          p.plan = [[o.rogueAt, p.ids.rogue, 0]];
          p.rogue = () => {
            throw new Error('rogue event');
          };
        }
        return [p];
      },
      wall,
      timers,
    },
    scope,
  );
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      wall.t += 8;
      timers.fire();
    }
  };
  return { client, host, worker, frames, errors, step };
}

describe('WorkerClient ↔ WorkerHost', () => {
  it('resolves ready, receives frames in order and round-trips commands and queries', async () => {
    const { client, frames, errors, step } = connected();
    expect(client.state).toBe('starting');
    const ready = await client.ready;
    expect(ready).toEqual({ configId: simConfigIdentity(config(5)), commandKinds: ['setSpeed', 'pause', 'resume', 'save', 'load', 'mark'], queryKinds: ['host.config', 'host.hashDetail', 'host.minuteHashes', 'host.stateHash', 'host.telemetry'], speed: 5, paused: false });
    expect(client.state).toBe('running');
    step(5);
    await flush();
    expect(frames.map((f) => f.now)).toEqual([0, 40, 80, 120, 160, 200]);
    expect(client.lastFrame?.now).toBe(200);

    const speed = client.command({ k: 'setSpeed', speed: 600 });
    const bad = client.command({ k: 'setSpeed', speed: 7 });
    expect(await speed).toEqual({ ok: true, outcome: { k: 'time-control', speed: 600, paused: false } });
    expect(await bad).toMatchObject({ ok: false, error: { code: 'bad-value', path: '$.speed' } });
    step(2);
    await flush();
    expect(client.lastFrame?.now).toBe(200 + 2 * 8 * 600);
    const q = await client.query('host.telemetry');
    expect(q).toMatchObject({ v, ok: true, result: { speed: 600, paused: false } });
    expect(await client.query('host.nope', { a: 1 })).toMatchObject({ ok: false, error: { code: 'unknown-kind' } });
    expect(errors).toEqual([]);
  });

  it('pauses and resumes through the client', async () => {
    const { client, step } = connected();
    await client.ready;
    expect(await client.command({ k: 'pause' })).toEqual({ ok: true, outcome: { k: 'time-control', speed: 5, paused: true } });
    await flush();
    const t = client.lastFrame?.now;
    expect(client.lastFrame?.speed).toBe(0);
    step(10);
    await flush();
    expect(client.lastFrame?.now).toBe(t);
    await client.command({ k: 'resume' });
    step(10);
    await flush();
    expect(client.lastFrame?.now).toBe((t ?? 0) + 400);
  });

  it('shuts down: closed resolves, the worker is terminated and later calls reject', async () => {
    const { client, worker, host } = connected();
    await client.ready;
    await client.shutdown();
    expect(host.state).toBe('closed');
    expect(client.state).toBe('closed');
    expect(worker.terminated).toBe(true);
    await expect(client.command({ k: 'pause' })).rejects.toThrow('the worker is closed');
    await expect(client.query('host.telemetry')).rejects.toThrow('the worker is closed');
    await client.shutdown(); // idempotent
  });

  it('a fatal worker error rejects commands but keeps queries for diagnosis', async () => {
    const { client, step, errors } = connected({ rogueAt: 100 });
    await client.ready;
    const pending = client.command({ k: 'save', slot: 'x' });
    const settled = pending.then(
      () => 'resolved',
      (e: unknown) => String(e),
    );
    step(5);
    await flush();
    expect(client.state).toBe('failed');
    expect(client.failure).toBe('simulation stopped: Error: rogue event');
    expect(errors).toEqual([{ source: 'worker', fatal: true, message: 'simulation stopped: Error: rogue event' }]);
    expect(await settled).toBe('Error: the worker failed: simulation stopped: Error: rogue event'); // its late answer is ignored
    await expect(client.command({ k: 'pause' })).rejects.toThrow('the worker failed: simulation stopped: Error: rogue event');
    expect(await client.query('host.minuteHashes')).toMatchObject({ ok: true, result: { checkpoints: [] } });
    await client.shutdown();
    expect(client.state).toBe('closed');
  });

  it('an uncaught worker error or messageerror is fatal and rejects everything pending', async () => {
    const { client, worker, errors } = connected();
    await client.ready;
    const c = client.command({ k: 'pause' });
    const q = client.query('host.telemetry');
    worker.emit('error', { message: 'ReferenceError: x is not defined' });
    await expect(c).rejects.toThrow('ReferenceError');
    await expect(q).rejects.toThrow('ReferenceError');
    expect(errors).toEqual([{ source: 'script', fatal: true, message: 'ReferenceError: x is not defined' }]);
    await expect(client.query('host.telemetry')).rejects.toThrow('the worker failed');
    worker.emit('messageerror', {}); // already failed: ignored
    expect(errors).toHaveLength(1);
    await client.shutdown(); // terminates a crashed worker
    expect(worker.terminated).toBe(true);

    const other = connected();
    other.worker.emit('error', {});
    await expect(other.client.ready).rejects.toThrow('uncaught error in the worker');
    const third = connected();
    third.worker.emit('messageerror', {});
    expect(third.errors).toEqual([{ source: 'channel', fatal: true, message: 'a message from the worker could not be deserialized' }]);
  });

  it('reports invalid or unexpected messages from the worker without failing', async () => {
    const { client, worker, errors } = connected();
    await client.ready;
    worker.emit('message', { data: { v, t: 'frame', frame: new ArrayBuffer(4) } });
    worker.emit('message', { data: { v, t: 'command-result', id: 999, ok: true, outcome: null } });
    worker.emit('message', { data: { v, t: 'query-result', response: { v, id: 999, ok: true, result: 1 } } });
    worker.emit('message', { data: { v, t: 'error', fatal: false, message: 'note' } });
    worker.emit('message', { data: { v, t: 'ready', configId: 1, commandKinds: [], queryKinds: [], speed: 1, paused: false } });
    const f = new ArrayBuffer(24);
    const d = new DataView(f);
    d.setUint16(0, 1, true);
    d.setUint32(4, 77, true);
    worker.emit('message', { data: { v, t: 'frame', frame: f } });
    expect(errors.map((e) => [e.source, e.fatal, e.message.slice(0, 40)])).toEqual([
      ['channel', false, 'invalid message from the worker at $.fra'],
      ['channel', false, 'command-result for unknown id 999'],
      ['channel', false, 'query-result for unknown id 999'],
      ['worker', false, 'note'],
      ['channel', false, 'frame seq 77 follows 0'],
    ]);
    expect(client.state).toBe('running');
  });

  it('terminate closes at once', async () => {
    const { client, worker } = connected();
    const r = client.ready;
    const c = client.command({ k: 'pause' });
    client.terminate();
    await expect(r).rejects.toThrow('the worker was terminated');
    await expect(c).rejects.toThrow('the worker was terminated');
    expect(worker.terminated).toBe(true);
    worker.emit('message', { data: { v, t: 'closed' } }); // ignored once closed
    expect(client.state).toBe('closed');
  });
});
