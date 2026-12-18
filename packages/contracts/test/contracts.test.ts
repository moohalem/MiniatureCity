import { KernelError, type EventKind, type MessageBus, type StreamId } from '@cityscape/kernel';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  CITY_DOMAINS,
  commandKinds,
  defineDomains,
  DOMAIN_ORDER,
  eventKinds,
  HOUSEKEEPING_ORDER,
  KindRegistry,
  MAX_DOMAIN_ORDER,
  messageKinds,
  streamIds,
  type DomainName,
  type DomainTable,
} from '../src/index.js';

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : `other: ${String(e)}`;
  }
  return 'no error';
};

// Test-only tables (plan D5: domain-specific kinds live in domains, never in contracts).
const TOY = defineDomains({ alpha: 5, beta: 1 });
type ToyMessages = { ping: { n: number }; pong: { n: number; m: number } };

describe('domains', () => {
  it('CITY_DOMAINS follows SIMULATION §3.3 order classes', () => {
    expect(CITY_DOMAINS.names).toEqual(['environment', 'cityevents', 'emergency', 'facilities', 'economy', 'citizens', 'mobility']);
    expect(CITY_DOMAINS.orderOf('citizens')).toBe(50);
    expect(CITY_DOMAINS.orderOf('mobility')).toBe(DOMAIN_ORDER.mobility);
    expect(MAX_DOMAIN_ORDER).toBeLessThan(HOUSEKEEPING_ORDER);
    for (const n of CITY_DOMAINS.names) expect(CITY_DOMAINS.orderOf(n)).toBeLessThanOrEqual(MAX_DOMAIN_ORDER);
    expect(Object.isFrozen(DOMAIN_ORDER)).toBe(true);
    expect(Object.isFrozen(CITY_DOMAINS.names)).toBe(true);
  });

  it('sorts names by order, not insertion order', () => {
    expect(TOY.names).toEqual(['beta', 'alpha']);
  });

  it('has() is an own-property type guard', () => {
    expect(CITY_DOMAINS.has('economy')).toBe(true);
    expect(CITY_DOMAINS.has('rendering')).toBe(false);
    expect(CITY_DOMAINS.has('toString')).toBe(false);
    expect(CITY_DOMAINS.has('__proto__')).toBe(false);
    const s: string = 'citizens';
    if (CITY_DOMAINS.has(s)) expectTypeOf(s).toEqualTypeOf<DomainName>();
  });

  it('orderOf rejects unknown names at run time', () => {
    expect(code(() => CITY_DOMAINS.orderOf('nope' as DomainName))).toBe('range');
    expect(code(() => CITY_DOMAINS.orderOf('toString' as DomainName))).toBe('range');
  });

  it('rejects invalid tables', () => {
    expect(code(() => defineDomains({}))).toBe('range');
    expect(code(() => defineDomains({ Bad: 1 }))).toBe('range');
    expect(code(() => defineDomains({ 'a-b': 1 }))).toBe('range');
    expect(code(() => defineDomains({ a: -1 }))).toBe('range');
    expect(code(() => defineDomains({ a: 1.5 }))).toBe('range');
    expect(code(() => defineDomains({ a: HOUSEKEEPING_ORDER }))).toBe('range');
    expect(code(() => defineDomains({ a: Number.NaN }))).toBe('range');
    expect(code(() => defineDomains({ a: '1' } as unknown as Record<string, number>))).toBe('range');
    expect(code(() => defineDomains([] as unknown as Record<string, number>))).toBe('range');
    expect(code(() => defineDomains({ a: 3, b: 3 }))).toBe('state');
  });

  it('types: DomainName is the closed union', () => {
    expectTypeOf<DomainName>().toEqualTypeOf<'environment' | 'cityevents' | 'emergency' | 'facilities' | 'economy' | 'citizens' | 'mobility'>();
    expectTypeOf(TOY).toEqualTypeOf<DomainTable<'alpha' | 'beta'>>();
    // @ts-expect-error 'rendering' is not a domain
    void (() => CITY_DOMAINS.orderOf('rendering'));
  });
});

describe('kind builders', () => {
  it('build frozen sets with typed ids', () => {
    const ev = eventKinds('alpha', { act: 1, rest: 2 });
    expectTypeOf(ev.ids.act).toEqualTypeOf<EventKind>();
    expect(ev.ids).toEqual({ act: 1, rest: 2 });
    expect(Object.isFrozen(ev) && Object.isFrozen(ev.ids) && Object.isFrozen(ev.entries)).toBe(true);
    const st = streamIds('alpha', { roll: 0xffff_ffff });
    expectTypeOf(st.ids.roll).toEqualTypeOf<StreamId>();
    const msg = messageKinds<ToyMessages>()('beta', ['ping', 'pong']);
    expect(msg.names).toEqual(['ping', 'pong']);
    const cmd = commandKinds('beta', ['poke']);
    expectTypeOf(cmd.names).toEqualTypeOf<readonly 'poke'[]>();
    // @ts-expect-error unknown event name
    void ev.ids.nope;
    // @ts-expect-error message names must be keys of the payload map
    void (() => messageKinds<ToyMessages>()('beta', ['pang']));
  });

  it('reject invalid names and ids', () => {
    expect(code(() => eventKinds('alpha', { Act: 1 }))).toBe('range');
    expect(code(() => eventKinds('alpha', { act: -1 }))).toBe('range');
    expect(code(() => eventKinds('alpha', { act: 0x1_0000 }))).toBe('range');
    expect(code(() => eventKinds('alpha', { act: 1.5 }))).toBe('range');
    expect(code(() => eventKinds('alpha', [] as unknown as Record<string, number>))).toBe('range');
    expect(code(() => streamIds('alpha', { roll: 2 ** 32 }))).toBe('range');
    expect(code(() => commandKinds('beta', ['9lives']))).toBe('range');
    expect(code(() => commandKinds('beta', 'poke' as unknown as string[]))).toBe('range');
    expect(code(() => commandKinds('Beta', ['poke']))).toBe('range');
  });

  it('reject duplicates inside one set', () => {
    expect(code(() => eventKinds('alpha', { a: 1, b: 1 }))).toBe('state');
    expect(code(() => streamIds('alpha', { a: 7, b: 7 }))).toBe('state');
    expect(code(() => commandKinds('beta', ['poke', 'poke']))).toBe('state');
    expect(code(() => messageKinds<ToyMessages>()('beta', ['ping', 'ping']))).toBe('state');
  });
});

describe('KindRegistry', () => {
  const full = (): KindRegistry<'alpha' | 'beta'> =>
    new KindRegistry(TOY)
      .add(eventKinds('alpha', { act: 3, rest: 1 }))
      .add(eventKinds('beta', { wake: 2 }))
      .add(streamIds('alpha', { roll: 9 }))
      .add(messageKinds<ToyMessages>()('alpha', ['pong']))
      .add(messageKinds<ToyMessages>()('beta', ['ping']))
      .add(commandKinds('alpha', ['zap', 'aim']))
      .add(commandKinds('beta', ['poke']));

  it('looks kinds up by name and id', () => {
    const r = full();
    expect(r.get('event', 'act')).toEqual({ space: 'event', owner: 'alpha', name: 'act', id: 3 });
    expect(r.byId('stream', 9)?.name).toBe('roll');
    expect(r.ownerOfEvent(2)).toBe('beta');
    expect(r.ownerOfEvent(99)).toBeUndefined();
    expect(r.get('command', 'act')).toBeUndefined();
  });

  it('lists deterministically, independent of registration order', () => {
    const a = full();
    const b = new KindRegistry(TOY)
      .add(commandKinds('beta', ['poke']))
      .add(commandKinds('alpha', ['zap', 'aim']))
      .add(messageKinds<ToyMessages>()('beta', ['ping']))
      .add(messageKinds<ToyMessages>()('alpha', ['pong']))
      .add(streamIds('alpha', { roll: 9 }))
      .add(eventKinds('beta', { wake: 2 }))
      .add(eventKinds('alpha', { rest: 1, act: 3 }));
    for (const s of ['event', 'stream', 'message', 'command'] as const) expect(b.list(s)).toEqual(a.list(s));
    expect(a.list('event').map((e) => e.id)).toEqual([1, 2, 3]);
    // beta (order 1) before alpha (order 5), then by name
    expect(a.commandNames()).toEqual(['poke', 'aim', 'zap']);
    expect(a.list('message').map((e) => e.name)).toEqual(['ping', 'pong']);
  });

  it('rejects names and ids already registered, atomically', () => {
    const r = full();
    expect(code(() => r.add(eventKinds('beta', { act: 40 })))).toBe('state');
    expect(code(() => r.add(eventKinds('beta', { fresh: 40, clash: 3 })))).toBe('state');
    expect(r.get('event', 'fresh')).toBeUndefined();
    expect(code(() => r.add(streamIds('beta', { other: 9 })))).toBe('state');
    expect(code(() => r.add(commandKinds('beta', ['zap'])))).toBe('state');
    expect(code(() => r.add(messageKinds<ToyMessages>()('alpha', ['ping'])))).toBe('state');
    // the same name may exist in different spaces
    expect(code(() => r.add(commandKinds('beta', ['act'])))).toBe('no error');
  });

  it('rejects unknown owners and forged sets', () => {
    const r = new KindRegistry(TOY);
    expect(code(() => r.add(eventKinds('gamma', { x: 1 }) as never))).toBe('range');
    const forged = { space: 'event', owner: 'alpha', entries: [{ space: 'stream', owner: 'alpha', name: 'x', id: 1 }] };
    expect(code(() => r.add(forged as never))).toBe('range');
    expect(code(() => r.add(null as never))).toBe('range');
    expect(r.list('event')).toEqual([]);
  });

  it('re-validates hand-built sets atomically (the registry is the trust boundary)', () => {
    const r = new KindRegistry(TOY).add(eventKinds('alpha', { act: 1 }));
    const ev = (entries: object[]) => ({ space: 'event', owner: 'beta', entries: entries.map((e) => ({ space: 'event', owner: 'beta', ...e })) }) as never;
    // two names, one id: would overwrite the byId mapping
    expect(code(() => r.add(ev([{ name: 'a', id: 7 }, { name: 'b', id: 7 }])))).toBe('state');
    expect(code(() => r.add(ev([{ name: 'a', id: 7 }, { name: 'Bad', id: 8 }])))).toBe('range');
    expect(code(() => r.add(ev([{ name: 'a', id: 7 }, { name: 'b', id: 0x1_0000 }])))).toBe('range');
    expect(code(() => r.add(ev([{ name: 'a', id: 7 }, { name: 'b', id: 1.5 }])))).toBe('range');
    expect(code(() => r.add(ev([{ name: 'a', id: 7 }, { name: 'b' }])))).toBe('range');
    expect(code(() => r.add(ev([{ name: 'a', id: 7 }, null as unknown as object])))).toBe('range');
    const cmdSet = { space: 'command', owner: 'beta', entries: [{ space: 'command', owner: 'beta', name: 'x', id: 3 }] } as never;
    expect(code(() => r.add(cmdSet))).toBe('range');
    const oddSpace = { space: 'weird', owner: 'beta', entries: [{ space: 'weird', owner: 'beta', name: 'x', id: undefined }] } as never;
    expect(code(() => r.add(oddSpace))).toBe('range');
    // nothing from any rejected set was added
    expect(r.list('event').map((e) => e.name)).toEqual(['act']);
    expect(r.byId('event', 7)).toBeUndefined();
    expect(r.list('command')).toEqual([]);
    // a well-formed hand-built set is accepted
    r.add(ev([{ name: 'a', id: 7 }, { name: 'b', id: 8 }]));
    expect([r.byId('event', 7)?.name, r.byId('event', 8)?.name]).toEqual(['a', 'b']);
  });

  it('refuses registration after seal', () => {
    const r = full();
    r.seal();
    r.seal();
    expect(r.sealed).toBe(true);
    expect(code(() => r.add(commandKinds('beta', ['late'])))).toBe('state');
  });

  it('types: owners are checked against the domain table', () => {
    const r = new KindRegistry(CITY_DOMAINS);
    // @ts-expect-error 'rendering' is not a domain of the table
    void (() => r.add(commandKinds('rendering', ['x'])));
    expectTypeOf(r.ownerOfEvent(1)).toEqualTypeOf<DomainName | undefined>();
  });

  it('feeds the kernel: command names and message payload types line up', () => {
    const msgs = messageKinds<ToyMessages>()('beta', ['ping', 'pong']);
    expectTypeOf<MessageBus<NonNullable<(typeof msgs)['payloads']>>>().toEqualTypeOf<MessageBus<ToyMessages>>();
    expect(msgs.payloads).toBeUndefined();
    expect(full().commandNames().length).toBe(3);
  });
});
