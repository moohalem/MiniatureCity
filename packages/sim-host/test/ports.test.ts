/** Ports between domains: wiring, refusals, and what each kind of port may do (Phase 1 PR 1, ADR-032). */
import { eventKinds, messageKinds } from '@cityscape/contracts';
import { defineSchema, OwnershipViolation, ReadOnlyViolation, ReentrantRequest, simTime, type AuditMode, type Duration, type EventHandle, type RecurringHandle, type Table } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { createSimulation, type DomainModule, type DomainPorts, type DomainScheduler, type MessageSender, type PortGroup, type RegisterContext, type Simulation } from '../src/index.js';
import { config } from './support.js';

const MODES: readonly AuditMode[] = ['always', 'off'];
const ROW = defineSchema({ name: 'shopRow', version: 1, columns: { sold: 'u32' } } as const);
const BUYER_ROW = defineSchema({ name: 'buyerRow', version: 1, columns: { bought: 'u32' } } as const);
const SHOP_EVENTS = eventKinds('shop', { restock: 1 });
const BUYER_EVENTS = eventKinds('buyer', { go: 2 });
type ShopMessages = { sold: { n: number } };
const SHOP_MESSAGES = messageKinds<ShopMessages>()('shop', ['sold']);

type ShopPorts = {
  read: { sold(): number; probe(): unknown };
  request: { sell(n: number, then?: () => unknown): number };
};

interface Shop extends DomainModule {
  table: Table<typeof ROW, string>;
  sched: DomainScheduler;
  sender: MessageSender<ShopMessages>;
  /** Body of the read port `probe`. */
  probe: () => unknown;
}

function createShop(): Shop {
  const shop: Shop = {
    name: 'shop',
    order: 10,
    table: undefined as never,
    sched: undefined as never,
    sender: undefined as never,
    probe: () => 'fine',
    register(ctx) {
      shop.table = ctx.createTable(ROW);
      shop.sched = ctx.scheduler;
      ctx.events(SHOP_EVENTS as never, () => undefined);
      shop.sender = ctx.messages(SHOP_MESSAGES as never) as MessageSender<ShopMessages>;
      ctx.exposePorts<ShopPorts['read'], ShopPorts['request']>({
        read: { sold: () => shop.table.view().col('sold').get(0), probe: () => shop.probe() },
        request: {
          sell: (n, then) => {
            const sold = shop.table.col('sold');
            sold[0] = (sold[0] ?? 0) + n;
            shop.sender.send('sold', { n });
            then?.();
            return sold[0];
          },
        },
      });
    },
    init: () => void shop.table.alloc(),
    checkInvariants: () => [],
  };
  return shop;
}

interface Buyer extends DomainModule {
  shop: ShopPorts;
  trace: string[];
  onInit: () => void;
}

/** Requires `shop`; runs `go` in an event at t = 1000. */
function createBuyer(go: (b: Buyer) => void): Buyer {
  const b: Buyer = {
    name: 'buyer',
    order: 20,
    requires: ['shop'],
    shop: undefined as never,
    trace: [],
    onInit: () => undefined,
    register(ctx) {
      const table = ctx.createTable(BUYER_ROW);
      b.shop = ctx.portsOf<ShopPorts>('shop');
      ctx.events(BUYER_EVENTS as never, () => go(b));
      ctx.subscribe<ShopMessages, 'sold'>('sold', (m) => b.trace.push(`sold ${m.payload.n}`));
      b.onInit = () => {
        table.alloc();
        ctx.scheduler.schedule(simTime(1000), BUYER_EVENTS.ids.go, 0);
      };
    },
    init: () => b.onInit(),
    checkInvariants: () => [],
  };
  return b;
}

function setup(go: (b: Buyer, s: Shop) => void, audit: AuditMode): { shop: Shop; buyer: Buyer; sim: Simulation; run: () => void } {
  const shop = createShop();
  const buyer = createBuyer((b) => go(b, shop));
  const sim = createSimulation(config(), [shop, buyer], { audit });
  return { shop, buyer, sim, run: () => void sim.advanceTo(simTime(2000)) };
}

/** A module that only registers. */
const bare = (name: string, order: number, register: (ctx: RegisterContext) => void, requires: readonly string[] = []): DomainModule => ({
  name,
  order,
  requires,
  register,
  init: () => undefined,
  checkInvariants: () => [],
});
const NO_PORTS: DomainPorts = { read: {}, request: {} };
const build = (...mods: DomainModule[]) => createSimulation(config(), mods);

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('expected a throw');
}

describe('port wiring', () => {
  it.each(MODES)('request ports change the owner, read ports answer, messages wait for the flush (audit %s)', (audit) => {
    const { shop, buyer, run } = setup((b) => {
      b.trace.push(`had ${b.shop.read.sold()}`, `sell ${b.shop.request.sell(3)}`, `now ${b.shop.read.sold()}`);
    }, audit);
    run();
    expect(buyer.trace).toEqual(['had 0', 'sell 3', 'now 3', 'sold 3']);
    expect(shop.table.col('sold')[0]).toBe(3);
    expect(Object.isFrozen(buyer.shop) && Object.isFrozen(buyer.shop.read) && Object.isFrozen(buyer.shop.request)).toBe(true);
  });

  it('portsOf reaches only required domains that expose ports', () => {
    const a = bare('a', 1, (ctx) => ctx.exposePorts(NO_PORTS));
    const silent = bare('silent', 2, () => undefined);
    expect(() => build(a, bare('b', 3, (ctx) => void ctx.portsOf('a')))).toThrow(/not in its requires/);
    expect(() => build(silent, bare('b', 3, (ctx) => void ctx.portsOf('silent'), ['silent']))).toThrow(/exposes no ports/);
    expect(() => build(a, bare('b', 3, (ctx) => void ctx.portsOf('a'), ['a']))).not.toThrow();
  });

  it('exposePorts works once, only in register(), and only with functions', () => {
    const twice = bare('a', 1, (ctx) => {
      ctx.exposePorts(NO_PORTS);
      ctx.exposePorts(NO_PORTS);
    });
    expect(() => build(twice)).toThrow(/only once/);
    let late!: RegisterContext;
    build(bare('a', 1, (ctx) => void (late = ctx)));
    expect(() => late.exposePorts(NO_PORTS)).toThrow(/only allowed in register/);
    const bad = (ports: unknown) => bare('a', 1, (ctx) => ctx.exposePorts(ports as DomainPorts));
    expect(() => build(bad({ read: { x: 1 }, request: {} }))).toThrow(/read port 'x' is not a function/);
    expect(() => build(bad({ read: {} }))).toThrow(/needs a 'request' object/);
  });

  it.each(['read', 'request'] as const)('a %s port cannot be called during register()', (group) => {
    const ports: DomainPorts = { read: { x: () => 1 }, request: { x: () => 1 } };
    const a = bare('a', 1, (ctx) => ctx.exposePorts(ports));
    const b = bare('b', 2, (ctx) => void ctx.portsOf<{ read: { x(): number }; request: { x(): number } }>('a')[group].x(), ['a']);
    expect(() => build(a, b)).toThrow(/not in register/);
  });

  it('a request port cannot be called outside a dispatch', () => {
    const { buyer, run } = setup(() => undefined, 'off');
    run();
    expect(() => buyer.shop.request.sell(1)).toThrow(/outside a dispatch/);
    expect(buyer.shop.read.sold()).toBe(0);
  });
});

describe('what a port may do', () => {
  it.each(MODES)('a read port cannot write its own domain, call a request port, send or schedule (audit %s)', (audit) => {
    const kind = SHOP_EVENTS.ids.restock;
    const attempts: [string, string, (s: Shop, b: Buyer) => unknown][] = [
      ['col', 'shopRow', (s) => (s.table.col('sold')[0] = 1)],
      ['alloc', 'shopRow', (s) => s.table.alloc()],
      ['request', 'shop.sell', (_, b) => b.shop.request.sell(1)],
      ['send', 'sold', (s) => s.sender.send('sold', { n: 1 })],
      ['schedule', 'scheduler', (s) => s.sched.schedule(simTime(5000), kind, 0)],
      ['every', 'scheduler', (s) => s.sched.every(1000 as Duration, 0 as Duration, kind, 0)],
      ['cancel', 'scheduler', (s) => s.sched.cancel(0 as EventHandle)],
      ['reschedule', 'scheduler', (s) => s.sched.reschedule(0 as EventHandle, simTime(5000))],
      ['cancelRecurring', 'scheduler', (s) => s.sched.cancelRecurring(0 as RecurringHandle)],
    ];
    for (const [operation, target, attempt] of attempts) {
      const x = setup((b) => b.shop.read.probe(), audit);
      x.shop.probe = () => attempt(x.shop, x.buyer);
      const e = thrown(x.run);
      expect(e).toBeInstanceOf(ReadOnlyViolation);
      expect(e).toMatchObject({ code: 'state', operation, target });
    }
  });

  it.each(MODES)('re-entry through a callback argument is refused (audit %s)', (audit) => {
    const x = setup((b) => b.shop.request.sell(1, () => b.shop.request.sell(1)), audit);
    const e = thrown(x.run);
    expect(e).toBeInstanceOf(ReentrantRequest);
    expect(e).toMatchObject({ target: 'shop', scope: ['buyer', 'shop'] });
  });

  it('a handler still may not write a required domain directly', () => {
    const e = thrown(setup((_, s) => (s.table.col('sold')[0] = 1), 'always').run);
    expect(e).toBeInstanceOf(OwnershipViolation);
    expect(e).toMatchObject({ dispatcher: 'buyer', owner: 'shop', scope: ['buyer'] });
  });
});

describe('init', () => {
  const start = (init: (b: Buyer, s: Shop) => void, audit: AuditMode) => {
    const shop = createShop();
    const buyer = createBuyer(() => undefined);
    const register = buyer.register.bind(buyer);
    buyer.register = (ctx) => {
      register(ctx);
      const own = buyer.onInit;
      buyer.onInit = () => {
        own();
        init(buyer, shop);
      };
    };
    return { shop, sim: createSimulation(config(), [shop, buyer], { audit }) };
  };

  it("is audited: it may not write another domain's store", () => {
    const e = thrown(() => start((_, s) => (s.table.col('sold')[0] = 1), 'always'));
    expect(e).toMatchObject({ name: 'OwnershipViolation', dispatcher: 'buyer', owner: 'shop' });
  });

  it("may use request ports, in the owner's scope, and read ports, read-only", () => {
    const { shop, sim } = start((b) => expect([b.shop.request.sell(2), b.shop.read.sold()]).toEqual([2, 2]), 'always');
    expect(shop.table.col('sold')[0]).toBe(2);
    expect(sim.telemetry().auditedCalls).toBe(2);
    const e = thrown(() =>
      start((b, s) => {
        s.probe = () => s.table.alloc();
        b.shop.read.probe();
      }, 'off'),
    );
    expect(e).toBeInstanceOf(ReadOnlyViolation);
  });
});

// Port groups are declared with `type`; this pins that such a type satisfies `PortGroup`.
const _typed: PortGroup = {} as ShopPorts['request'];
void _typed;
