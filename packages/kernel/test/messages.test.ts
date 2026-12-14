import { describe, expect, it } from 'vitest';
import {
  defineSchema,
  KernelError,
  MAX_MESSAGE_DEPTH,
  MessageBus,
  SimClock,
  simTime,
  StoreRegistry,
  utf16leBytes,
  xxhash32,
  type Handle,
  type Message,
} from '../src/index.js';

type M = {
  ping: { to: number; n: number };
  pong: { from: number };
  died: { agent: number };
};

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : `other: ${String(e)}`;
  }
  return 'no error';
};

function setup() {
  const clock = new SimClock();
  const bus = new MessageBus<M>(clock);
  bus.register('ping', 'alpha');
  bus.register('pong', 'beta');
  bus.register('died', 'alpha');
  return { clock, bus };
}

describe('MessageBus', () => {
  it('queues on send and delivers on flush, stamped with time, seq and source', () => {
    const { clock, bus } = setup();
    const got: Message<M>[] = [];
    bus.subscribe('ping', 'beta', (m) => got.push(m));
    bus.seal();
    clock.advanceTo(simTime(42));
    bus.send('ping', { to: 3, n: 1 });
    expect([bus.pending, got.length]).toEqual([1, 0]);
    expect(bus.flush(simTime(42))).toBe(1);
    expect(got).toEqual([{ kind: 'ping', time: 42, seq: 0, source: 'alpha', payload: { to: 3, n: 1 } }]);
    expect(Object.isFrozen(got[0])).toBe(true);
    expect(Object.isFrozen(got[0]?.payload)).toBe(true);
    expect([bus.pending, bus.seq, bus.delivered]).toEqual([0, 1, 1]);
  });

  it('delivers in seq order, each message to subscribers in subscription order', () => {
    const { bus, clock } = setup();
    const log: string[] = [];
    bus.subscribe('ping', 'gamma', (m) => log.push(`gamma:ping${m.payload.n}`));
    bus.subscribe('pong', 'alpha', (m) => log.push(`alpha:pong${m.payload.from}`));
    bus.subscribe('ping', 'beta', (m) => log.push(`beta:ping${m.payload.n}`));
    bus.seal();
    expect(bus.subscribersOf('ping')).toEqual(['gamma', 'beta']);
    expect(bus.ownerOf('pong')).toBe('beta');
    bus.send('ping', { to: 1, n: 1 });
    bus.send('pong', { from: 9 });
    bus.send('ping', { to: 1, n: 2 }); // several messages to the same subscribers
    bus.flush(clock.now);
    expect(log).toEqual(['gamma:ping1', 'beta:ping1', 'alpha:pong9', 'gamma:ping2', 'beta:ping2']);
  });

  it('delivers messages sent by handlers in the same flush, after those already queued', () => {
    const { bus, clock } = setup();
    const log: string[] = [];
    bus.subscribe('ping', 'beta', (m) => {
      log.push(`ping${m.payload.n}`);
      bus.send('pong', { from: m.payload.n });
    });
    bus.subscribe('pong', 'alpha', (m) => log.push(`pong${m.payload.from}`));
    bus.seal();
    bus.send('ping', { to: 0, n: 1 });
    bus.send('ping', { to: 0, n: 2 });
    expect(bus.flush(clock.now)).toBe(4);
    expect(log).toEqual(['ping1', 'ping2', 'pong1', 'pong2']);
  });

  it(`throws overflow on chains deeper than ${MAX_MESSAGE_DEPTH}`, () => {
    const { bus, clock } = setup();
    bus.subscribe('ping', 'alpha', (m) => {
      if (m.payload.n < 20) bus.send('ping', { to: 0, n: m.payload.n + 1 });
    });
    bus.seal();
    bus.send('ping', { to: 0, n: 1 });
    expect(code(() => bus.flush(clock.now))).toBe('overflow');

    const ok = setup();
    let deepest = 0;
    ok.bus.subscribe('ping', 'alpha', (m) => {
      deepest = m.payload.n;
      if (m.payload.n < MAX_MESSAGE_DEPTH) ok.bus.send('ping', { to: 0, n: m.payload.n + 1 });
    });
    ok.bus.seal();
    ok.bus.send('ping', { to: 0, n: 0 });
    expect(ok.bus.flush(ok.clock.now)).toBe(MAX_MESSAGE_DEPTH + 1);
    expect(deepest).toBe(MAX_MESSAGE_DEPTH);
  });

  it('rejects unknown kinds, bad payloads and use in the wrong phase', () => {
    const { bus, clock } = setup();
    expect(code(() => bus.send('ping', { to: 1, n: 1 }))).toBe('state'); // not sealed yet
    expect(code(() => bus.subscribe('nope' as 'ping', 'beta', () => undefined))).toBe('range');
    expect(code(() => bus.register('ping', 'gamma'))).toBe('state');
    expect(code(() => bus.register('Bad' as 'ping', 'gamma'))).toBe('range');
    expect(code(() => bus.subscribe('ping', 'Bad', () => undefined))).toBe('range');
    bus.seal();
    bus.seal();
    expect(bus.sealed).toBe(true);
    expect(code(() => bus.register('pong', 'x'))).toBe('state');
    expect(code(() => bus.subscribe('ping', 'beta', () => undefined))).toBe('state');
    expect(code(() => bus.send('nope' as 'ping', { to: 1, n: 1 }))).toBe('range');
    for (const bad of [null, [1], new Date(0), { to: '1', n: 1 }, { to: Number.NaN, n: 1 }, { to: 1, n: { x: 1 } }]) {
      expect(code(() => bus.send('ping', bad as never))).toBe('range');
    }
    expect(bus.pending).toBe(0);
    expect(code(() => bus.flush(clock.now))).toBe('no error');
  });

  it('copies payloads: later changes by the sender are not seen', () => {
    const { bus, clock } = setup();
    let seen = -1;
    bus.subscribe('ping', 'beta', (m) => (seen = m.payload.n));
    bus.seal();
    const p = { to: 1, n: 5 };
    bus.send('ping', p);
    p.n = 6;
    bus.flush(clock.now);
    expect(seen).toBe(5);
  });

  it('refuses to flush messages stamped later than t, and is not reentrant', () => {
    const { bus, clock } = setup();
    bus.subscribe('ping', 'beta', () => bus.flush(clock.now));
    bus.seal();
    clock.advanceTo(simTime(10));
    bus.send('ping', { to: 1, n: 1 });
    expect(code(() => bus.flush(simTime(9)))).toBe('state');
    expect(bus.pending).toBe(1); // nothing was consumed
    expect(code(() => bus.flush(simTime(10)))).toBe('state'); // reentrant flush from the handler
  });

  it('lets a handler exception propagate and keeps later messages queued', () => {
    const { bus, clock } = setup();
    const got: number[] = [];
    bus.subscribe('ping', 'beta', (m) => {
      if (m.payload.n === 1) throw new RangeError('boom');
      got.push(m.payload.n);
    });
    bus.seal();
    bus.send('ping', { to: 0, n: 1 });
    bus.send('ping', { to: 0, n: 2 });
    expect(() => bus.flush(clock.now)).toThrow(RangeError);
    expect(bus.pending).toBe(1);
    bus.flush(clock.now);
    expect(got).toEqual([2]);
  });

  it('carries handles that subscribers check against the owner view (stale references)', () => {
    const reg = new StoreRegistry();
    const tok = reg.registerDomain('alpha', 0);
    const agents = reg.createTable(tok, defineSchema({ name: 'agent', version: 1, columns: { e: 'f64' } }));
    reg.seal();
    const { bus, clock } = setup();
    const view = reg.table<{ name: 'agent'; version: 1; columns: { e: 'f64' } }>('agent');
    const outcome: string[] = [];
    bus.subscribe('died', 'beta', (m) => {
      const h = m.payload.agent as Handle<'agent'>;
      outcome.push(view.isLive(h) ? 'live' : 'stale');
    });
    bus.seal();
    const a = agents.alloc();
    const b = agents.alloc();
    bus.send('died', { agent: a });
    agents.free(a); // freed before delivery: the handle is stale when the subscriber runs
    bus.send('died', { agent: b });
    bus.flush(clock.now);
    expect(outcome).toEqual(['stale', 'live']);
  });

  it('hash covers kind, source, payload and depth of pending messages (review on PR #6)', () => {
    type W = { a: { x: number; y: number }; b: { x: number; y: number }; c: { x: number; y: number } };
    /** A sealed bus where `a` (owner alpha) and `b` (owner beta) share payload shapes. */
    const mk = (cOwner = 'alpha') => {
      const clock = new SimClock();
      const bus = new MessageBus<W>(clock);
      bus.register('a', 'alpha');
      bus.register('b', 'beta');
      bus.register('c', cOwner);
      return { clock, bus };
    };
    const pendingHash = (send: (bus: MessageBus<W>) => void, cOwner?: string) => {
      const { bus } = mk(cOwner);
      bus.seal();
      send(bus);
      return bus.hash();
    };
    const base = pendingHash((b) => b.send('a', { x: 1, y: 2 }));
    // Equivalent message, different key insertion order: same hash.
    expect(pendingHash((b) => b.send('a', { y: 2, x: 1 }))).toBe(base);
    expect(pendingHash((b) => b.send('a', { x: 1, y: 2 }))).toBe(base);
    // Kind, payload value, payload key, sign of zero: different hashes.
    expect(pendingHash((b) => b.send('b', { x: 1, y: 2 }))).not.toBe(base);
    expect(pendingHash((b) => b.send('a', { x: 1, y: 3 }))).not.toBe(base);
    expect(pendingHash((b) => b.send('a', { x: 1, z: 2 } as never))).not.toBe(base);
    const zero = pendingHash((b) => b.send('a', { x: 0, y: 2 }));
    expect(pendingHash((b) => b.send('a', { x: -0, y: 2 }))).not.toBe(zero);
    // Source (same kind name, different owner): different hashes.
    expect(pendingHash((b) => b.send('c', { x: 1, y: 2 }), 'alpha')).not.toBe(pendingHash((b) => b.send('c', { x: 1, y: 2 }), 'gamma'));

    // Depth: a message sent from inside a flush is pending with depth 1, one sent outside with depth 0.
    const outside = mk();
    outside.bus.seal();
    outside.bus.send('a', { x: 0, y: 0 }); // seq 0, delivered below
    outside.bus.flush(outside.clock.now);
    outside.bus.send('b', { x: 9, y: 9 }); // seq 1, depth 0, pending
    const inside = mk();
    let captured = 0;
    inside.bus.subscribe('a', 'beta', () => {
      inside.bus.send('b', { x: 9, y: 9 }); // seq 1, depth 1
      captured = inside.bus.hash(); // pending: the message just sent
      throw new RangeError('stop before it is delivered');
    });
    inside.bus.seal();
    inside.bus.send('a', { x: 0, y: 0 });
    expect(() => inside.bus.flush(inside.clock.now)).toThrow(RangeError);
    expect([inside.bus.pending, outside.bus.pending, inside.bus.seq, outside.bus.seq]).toEqual([1, 1, 2, 2]);
    expect(inside.bus.hash()).toBe(captured);
    expect(inside.bus.hash()).not.toBe(outside.bus.hash());
  });

  it('hash encoding is unambiguous for delimiter-bearing payload keys (review on PR #6)', () => {
    type W = { a: Record<string, number> };
    const hashOf = (payload: Record<string, number>) => {
      const clock = new SimClock();
      const bus = new MessageBus<W>(clock);
      bus.register('a', 'alpha');
      bus.seal();
      bus.send('a', payload);
      return bus.hash();
    };
    expect(hashOf({ 'x=1;y': 2 })).not.toBe(hashOf({ x: 1, y: 2 }));
    expect(hashOf({ 'a;1': 2 })).not.toBe(hashOf({ a: 1, '1': 2 }));
    expect(hashOf({ '': 1 })).not.toBe(hashOf({ ' ': 1 }));
    // Key insertion order is still irrelevant, including for unusual keys.
    expect(hashOf({ 'x=1;y': 2, b: 3, '9': 4 })).toBe(hashOf({ '9': 4, b: 3, 'x=1;y': 2 }));
  });

  it('hash is a fixed function of the canonical encoding (review on PR #6)', () => {
    const { bus, clock } = setup();
    bus.seal();
    clock.advanceTo(simTime(7));
    bus.send('ping', { n: 2, to: 1 });
    // seq;pending, then per message: seq;time;depth;len:kind;len:source;keyCount;len:key;value…
    const canonical = '1;1\n0;7;0;4:ping;5:alpha;2;1:n;2;2:to;1';
    expect(bus.hash()).toBe(xxhash32(utf16leBytes(canonical)));
    expect(bus.hash()).toMatchInlineSnapshot(`2874683034`);
  });

  it('hash covers seq and pending messages', () => {
    const a = setup();
    const b = setup();
    for (const s of [a, b]) {
      s.bus.subscribe('ping', 'beta', () => undefined);
      s.bus.seal();
      s.bus.send('ping', { to: 1, n: 1 });
    }
    expect(a.bus.hash()).toBe(b.bus.hash());
    a.bus.flush(a.clock.now);
    expect(a.bus.hash()).not.toBe(b.bus.hash());
    b.bus.flush(b.clock.now);
    expect(a.bus.hash()).toBe(b.bus.hash());
  });
});
