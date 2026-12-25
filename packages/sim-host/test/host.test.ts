import { commandKinds, eventKinds } from '@cityscape/contracts';
import { definePackSchema, loadPack } from '@cityscape/data';
import { defineSchema, err, KernelError, MINUTE, ok, OwnershipViolation, simTime, type Table } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import {
  createSimulation,
  defaultSimConfig,
  InvariantError,
  MemorySlots,
  NodeHost,
  Pacer,
  PacedHost,
  restoreSimulation,
  simConfigIdentity,
  simConfigText,
  validateSimConfig,
  type DomainModule,
  type ExtraChunk,
  type SimConfig,
  type WallClock,
} from '../src/index.js';
import { at, config, createProbe } from './support.js';

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : e instanceof OwnershipViolation ? 'ownership' : e instanceof InvariantError ? 'invariant' : `other: ${String(e)}`;
  }
  return 'no error';
};

const OTHER_ROW = defineSchema({ name: 'otherRow', version: 1, columns: { w: 'u32' } } as const);

/** A second domain owning one table, with an optional extra chunk and invariant report. */
function createOther(opts: { order?: number; extra?: ExtraChunk[]; invariants?: () => string[]; requires?: string[] } = {}): DomainModule & { table: Table<typeof OTHER_ROW, string> } {
  let table!: Table<typeof OTHER_ROW, string>;
  return {
    name: 'other',
    order: opts.order ?? 20,
    ...(opts.requires === undefined ? {} : { requires: opts.requires }),
    get table() {
      return table;
    },
    register(ctx) {
      table = ctx.createTable(OTHER_ROW);
    },
    init() {
      table.alloc();
    },
    extraChunks: () => opts.extra ?? [],
    checkInvariants: () => opts.invariants?.() ?? [],
  };
}

describe('SimConfig identity', () => {
  it('validates and freezes, and the identity follows the canonical text', () => {
    const c = config(7, { probe: { b: 1, a: [1, 2] } });
    expect(Object.isFrozen(c.domains)).toBe(true);
    expect(simConfigText(c)).toBe(
      '{"dataPacks":[],"domains":{"probe":{"a":[1,2],"b":1}},"features":{},"fidelity":"canonical","format":1,"seed":7,"sizePreset":"toy","startDayOfWeek":0}',
    );
    const reordered = validateSimConfig(JSON.parse(JSON.stringify({ ...c, domains: { probe: { a: [1, 2], b: 1 } } })) as unknown);
    expect(reordered.ok && simConfigIdentity(reordered.value)).toBe(simConfigIdentity(c));
    expect(simConfigIdentity(config(8, { probe: { b: 1, a: [1, 2] } }))).not.toBe(simConfigIdentity(c));
  });

  it('rejects malformed configs with a path', () => {
    const base = { ...config() } as Record<string, unknown>;
    const bad = (patch: Record<string, unknown>): string => {
      const r = validateSimConfig({ ...base, ...patch });
      return r.ok ? 'ok' : r.error.split(':')[0] ?? '';
    };
    expect(bad({ seed: -1 })).toBe('$.seed');
    expect(bad({ seed: 2 ** 32 })).toBe('$.seed');
    expect(bad({ format: 2 })).toBe('$.format');
    expect(bad({ fidelity: 'fast' })).toBe('$.fidelity');
    expect(bad({ startDayOfWeek: 7 })).toBe('$.startDayOfWeek');
    expect(bad({ sizePreset: 'Big City' })).toBe('$.sizePreset');
    expect(bad({ features: { x: 1 } })).toBe('$.features.x');
    expect(bad({ domains: { 'bad-name': 1 } })).toBe('$.domains.bad-name');
    expect(bad({ domains: { a: -0 } })).toBe('$.domains.a');
    expect(bad({ dataPacks: [{ id: 'b', version: '1.0.0', hash: 1 }, { id: 'a', version: '1.0.0', hash: 1 }] })).toBe('$.dataPacks[1].id');
    expect(bad({ dataPacks: [{ id: 'a', version: '1.0', hash: 1 }] })).toBe('$.dataPacks[0].version');
    expect(bad({ extra: 1 })).toBe('$');
    expect(bad({ city: { character: 'old-town', generator: 1 } })).toBe('ok');
    for (const city of [null, { character: 'old-town' }, { character: 'old-town', generator: 1, seed: 1 }]) expect(bad({ city })).toBe('$.city');
    expect(bad({ city: { character: 'Old town', generator: 1 } })).toBe('$.city.character');
    for (const generator of [0, 1.5, '1']) expect(bad({ city: { character: 'old-town', generator } })).toBe('$.city.generator');
    expect(validateSimConfig(null).ok).toBe(false);
  });
});

describe('composition', () => {
  it('validates the module list', () => {
    expect(code(() => createSimulation(config(), []))).toBe('range');
    expect(code(() => createSimulation(config(), [createProbe(), createProbe()]))).toBe('state');
    expect(code(() => createSimulation(config(), [createProbe(20), createOther({ order: 20 })]))).toBe('state');
    expect(code(() => createSimulation(config(), [createProbe(), createOther({ requires: ['later'] })]))).toBe('state');
    expect(code(() => createSimulation(config(), [createOther({ requires: ['probe'] }), createProbe()]))).toBe('state');
    expect(code(() => createSimulation(config(), [createProbe(), createOther({ requires: ['probe'] })]))).toBe('no error');
    expect(code(() => createSimulation(config(), [{ ...createOther(), name: 'Bad' }]))).toBe('range');
    expect(code(() => createSimulation(config(), [createProbe(1000)]))).toBe('range');
  });

  it('enforces register-only calls, kind ownership and reserved names', () => {
    const late: DomainModule = {
      name: 'late',
      order: 5,
      register: () => {},
      init: () => {},
      checkInvariants: () => [],
    };
    let ctxRef: Parameters<DomainModule['register']>[0] | undefined;
    const capture: DomainModule = { ...late, register: (c) => void (ctxRef = c) };
    createSimulation(config(), [capture]);
    expect(code(() => ctxRef?.createTable(OTHER_ROW))).toBe('state');
    expect(code(() => ctxRef?.commands(commandKinds('late', ['x']) as never, () => {}))).toBe('state');
    const early: DomainModule = { ...late, register: (c) => void c.scheduler.schedule(at(1), 1 as never, 0) };
    expect(code(() => createSimulation(config(), [early]))).toBe('state');
    const reserved: DomainModule = { ...late, register: (c) => c.commands(commandKinds('late', ['pause']) as never, () => {}) };
    expect(code(() => createSimulation(config(), [reserved]))).toBe('state');
    const hk: DomainModule = { ...late, register: (c) => c.events(eventKinds('late', { hk: 0xffff }) as never, () => {}) };
    expect(code(() => createSimulation(config(), [hk]))).toBe('state');
    const foreign: DomainModule = { ...late, register: (c) => c.events(eventKinds('probe', { x: 1 }) as never, () => {}) };
    expect(code(() => createSimulation(config(), [createProbe(), foreign]))).toBe('state');
    const p = createProbe();
    createSimulation(config(), [p, { ...late, register: (c) => c.events(eventKinds('late', { mine: 40 }) as never, () => {}) }]);
    expect(code(() => p.sched.schedule(at(5), 40 as never, 0))).toBe('state');
  });

  it('checks data packs against the config pins', () => {
    const schema = definePackSchema({});
    const text = JSON.stringify({ manifest: { format: 1, id: 'test.p', version: '1.0.0', title: 'p' }, sections: {} });
    const pack = loadPack(text, schema);
    if (!pack.ok) throw new Error('pack');
    const pinned = (hash: number): SimConfig => {
      const r = validateSimConfig({ ...config(), dataPacks: [{ id: 'test.p', version: '1.0.0', hash }] });
      if (!r.ok) throw new Error(r.error);
      return r.value;
    };
    let seen: unknown;
    const reader: DomainModule = { name: 'reader', order: 1, register: (c) => void (seen = c.packs.get('test.p')?.sections), init: () => {}, checkInvariants: () => [] };
    createSimulation(pinned(pack.value.hash), [reader], { packs: [pack.value] });
    expect(seen).toEqual({});
    expect(code(() => createSimulation(pinned(pack.value.hash ^ 1), [reader], { packs: [pack.value] }))).toBe('state');
    expect(code(() => createSimulation(pinned(pack.value.hash), [reader]))).toBe('state');
    expect(code(() => createSimulation(config(), [reader], { packs: [pack.value] }))).toBe('state');
  });
});

describe('ownership audit (D7)', () => {
  it('detects a foreign write in a dispatch and allows owner writes', () => {
    const p = createProbe();
    const o = createOther();
    p.plan = [[10, p.ids.rogue, 0]];
    const sim = createSimulation(config(), [p, o], { audit: 'always' });
    p.rogue = () => {
      p.table.col('v')[0] = 42; // own store: fine
    };
    sim.advanceTo(at(10));
    expect(sim.telemetry().auditedCalls).toBeGreaterThan(0);
    p.sched.schedule(at(20), p.ids.rogue, 0);
    p.rogue = () => {
      o.table.col('w')[0] = 7; // another domain's store
    };
    expect(code(() => sim.advanceTo(at(20)))).toBe('ownership');
  });

  it("is off by default (release), so the same write is not detected", () => {
    const p = createProbe();
    const o = createOther();
    p.plan = [[10, p.ids.rogue, 0]];
    p.rogue = () => {
      o.table.col('w')[0] = 7;
    };
    const sim = createSimulation(config(), [p, o]);
    expect(code(() => sim.advanceTo(at(10)))).toBe('no error');
  });
});

describe('invariants', () => {
  it('samples on housekeeping instants and throws or counts', () => {
    let broken = false;
    const mk = (mode: 'throw' | 'count') => createSimulation(config(), [createProbe(), createOther({ invariants: () => (broken ? ['broken'] : []) })], { invariants: { everyMinutes: 2, onViolation: mode } });
    const a = mk('throw');
    a.advanceTo(at(10 * MINUTE));
    expect(a.checkInvariants()).toEqual([]);
    broken = true;
    expect(code(() => a.advanceTo(at(12 * MINUTE)))).toBe('invariant');
    broken = false;
    const b = mk('count');
    broken = true;
    b.advanceTo(at(4 * MINUTE));
    expect(b.telemetry().invariantViolations).toBe(2);
    expect(b.checkInvariants()).toEqual([{ domain: 'other', message: 'broken' }]);
    broken = false;
  });
});

describe('save and restore', () => {
  const extra = (state: { v: number }): ExtraChunk => ({
    name: 'blob',
    version: 3,
    write: () => Uint8Array.of(state.v),
    prepareRestore: (bytes, version) => (version === 3 && bytes.length === 1 ? ok(() => void (state.v = bytes[0] ?? 0)) : err('bad blob')),
  });
  const modules = (state: { v: number }) => {
    const p = createProbe();
    p.plan = [
      [MINUTE + 5, p.ids.tick, 0],
      [3 * 3_600_000, p.ids.tick, 1],
    ];
    return { p, list: [p, createOther({ extra: [extra(state)] })] as DomainModule[] };
  };

  it('restores exactly, including extra chunks, the clock and the command log', async () => {
    const s1 = { v: 9 };
    const a = modules(s1);
    const sim = createSimulation(config(), a.list);
    sim.advanceTo(at(MINUTE + 10));
    sim.submit({ k: 'mark', x: 5 });
    const bytes = await sim.save({ includeLog: true });
    const s2 = { v: 0 };
    const b = modules(s2);
    const r = await restoreSimulation(bytes, config(), b.list);
    if (!r.ok) throw new Error(r.error.message);
    expect(s2.v).toBe(9);
    expect(r.value.now).toBe(MINUTE + 10);
    expect(r.value.stateHash().global).toBe(sim.stateHash().global);
    expect(r.value.commandLog.toNdjson()).toBe(sim.commandLog.toNdjson());
    sim.advanceTo(at(4 * 3_600_000));
    r.value.advanceTo(at(4 * 3_600_000));
    expect(r.value.stateHash().global).toBe(sim.stateHash().global);
    expect(b.p.trace).toEqual([`${MINUTE + 11}:cmd(5)`, '10800000:tick#1@10']);
  });

  it('changes nothing when saving (capture is pure)', async () => {
    const sim = createSimulation(config(), modules({ v: 1 }).list);
    sim.advanceTo(at(MINUTE));
    const h = sim.stateHash().global;
    await sim.save();
    expect(sim.stateHash().global).toBe(h);
  });

  it('refuses snapshots from another config, other packs, or with bad extra chunks', async () => {
    const sim = createSimulation(config(), modules({ v: 1 }).list);
    const bytes = await sim.save();
    const other = await restoreSimulation(bytes, config(2), modules({ v: 0 }).list);
    expect(!other.ok && other.error.code).toBe('incompatible');
    const fewer = await restoreSimulation(bytes, config(), [createProbe()]);
    expect(!fewer.ok && fewer.error.code).toBe('incompatible');
    const badExtra = modules({ v: 0 });
    (badExtra.list[1] as unknown as { extraChunks: () => ExtraChunk[] }).extraChunks = () => [{ ...extra({ v: 0 }), prepareRestore: () => err('nope') }];
    const r = await restoreSimulation(bytes, config(), badExtra.list);
    expect(!r.ok && r.error.code).toBe('malformed');
    const newer = modules({ v: 0 });
    (newer.list[1] as unknown as { extraChunks: () => ExtraChunk[] }).extraChunks = () => [{ ...extra({ v: 0 }), version: 4 }];
    const v = await restoreSimulation(bytes, config(), newer.list);
    expect(!v.ok && v.error.code).toBe('incompatible');
    const flipped = bytes.slice();
    flipped[flipped.length - 1] = (flipped[flipped.length - 1] ?? 0) ^ 1;
    const c = await restoreSimulation(flipped, config(), modules({ v: 0 }).list);
    expect(!c.ok && c.error.code).toBe('corrupt');
  });

  it('refuses to save during an instant', async () => {
    const p = createProbe();
    p.plan = [[10, p.ids.rogue, 0]];
    const sim = createSimulation(config(), [p]);
    let thrown: unknown;
    p.rogue = () => {
      sim.save().catch((e: unknown) => {
        thrown = e;
      });
    };
    sim.advanceTo(at(10));
    await Promise.resolve();
    expect(thrown instanceof KernelError && thrown.code).toBe('state');
  });
});

describe('pacing (SIMULATION §2.2)', () => {
  it('converts wall time into game time at the requested speed', () => {
    const sim = createSimulation(config(), [createProbe()]);
    const pacer = new Pacer({ speed: 5 });
    for (let i = 0; i < 125; i++) pacer.slice(sim, 8);
    expect(sim.now).toBe(5_000);
    expect(pacer.achievedSpeed()).toBeCloseTo(5, 6);
    pacer.setSpeed(600);
    pacer.slice(sim, 8);
    expect(sim.now).toBe(5_000 + 4_800);
    expect(code(() => pacer.setSpeed(7 as never))).toBe('range');
    expect(code(() => pacer.slice(sim, -1))).toBe('range');
  });

  it('keeps fractional owed time and pauses without catching up', () => {
    const sim = createSimulation(config(), [createProbe()]);
    const pacer = new Pacer({ speed: 1 });
    for (let i = 0; i < 4; i++) pacer.slice(sim, 0.25);
    expect(sim.now).toBe(1);
    pacer.pause();
    pacer.slice(sim, 1000);
    expect(sim.now).toBe(1);
    expect(pacer.achievedSpeed()).toBeLessThan(0.01);
    pacer.resume();
    pacer.slice(sim, 2);
    expect(sim.now).toBe(3);
  });

  it('reports "speed limited" when the budget cannot keep up, and caps the backlog', () => {
    const sim = createSimulation(config(), [createProbe()]);
    const pacer = new Pacer({ speed: 600, maxBacklogWallMs: 100 });
    const r = pacer.slice(sim, 1000, { left: () => false });
    expect(r.limited).toBe(true);
    expect(pacer.speedLimited).toBe(true);
    expect(pacer.owed).toBe(pacer.maxBacklog);
    expect(sim.now).toBe(0);
  });
});

describe('PacedHost and NodeHost', () => {
  class FakeWall implements WallClock {
    t = 0;
    now(): number {
      return this.t;
    }
  }
  const mk = (wall: WallClock) => {
    const modules = () => [createProbe()] as DomainModule[];
    return new PacedHost(createSimulation(config(), modules()), { wall, modules, slots: new MemorySlots(), speed: 5 });
  };

  it('handles time control, domain commands, save and load through the protocol boundary', async () => {
    const wall = new FakeWall();
    const host = mk(wall);
    wall.t = 100;
    host.tick();
    expect(host.sim.now).toBe(500);
    expect(await host.command({ k: 'setSpeed', speed: 30 })).toEqual(ok({ k: 'time-control', speed: 30, paused: false }));
    expect(await host.command({ k: 'mark', x: 2 })).toEqual(ok({ k: 'queued', applyAt: 501, cseq: 0 }));
    expect(await host.command({ k: 'save', slot: 'a' })).toMatchObject({ ok: true, value: { k: 'saved', slot: 'a' } });
    const savedHash = host.sim.stateHash().global;
    wall.t = 200;
    host.tick();
    expect(host.sim.now).toBe(3_500);
    const loaded = await host.command({ k: 'load', slot: 'a' });
    expect(loaded).toEqual(ok({ k: 'loaded', slot: 'a', now: 500 }));
    expect(host.sim.stateHash().global).toBe(savedHash);
    // save/load never enter the command log; the domain command does (H7)
    expect([...host.sim.commandLog.entries()].map((c) => c.cmd.k)).toEqual(['mark']);
    expect(await host.command({ k: 'pause' })).toEqual(ok({ k: 'time-control', speed: 30, paused: true }));
    wall.t = 1_000;
    host.tick();
    expect(host.sim.now).toBe(500);
    await host.command({ k: 'resume' });
    wall.t = 1_010;
    host.tick();
    expect(host.sim.now).toBe(800);
    expect(host.telemetry()).toMatchObject({ speed: 30, paused: false, speedLimited: false });
  });

  it('refuses domain commands, saves and loads while a save or load is in progress (review #9)', async () => {
    const wall = new FakeWall();
    const host = mk(wall);
    wall.t = 100;
    host.tick();
    expect(await host.command({ k: 'save', slot: 'a' })).toMatchObject({ ok: true });
    const before = host.sim;
    // A load is in flight (restore awaits): nothing may be queued on the simulation it replaces.
    // The commands are issued before the load can resolve (each checks `busy` synchronously).
    const loading = host.command({ k: 'load', slot: 'a' });
    const during = [
      host.command({ k: 'mark', x: 1 }),
      host.command({ k: 'save', slot: 'b' }),
      host.command({ k: 'load', slot: 'a' }),
      // Time control acts on the pacer, which the load keeps: it stays available.
      host.command({ k: 'pause' }),
    ];
    const [mark, save, load, pause] = await Promise.all(during);
    expect(mark).toMatchObject({ ok: false, error: { code: 'busy' } });
    expect(save).toMatchObject({ ok: false, error: { code: 'busy' } });
    expect(load).toMatchObject({ ok: false, error: { code: 'busy' } });
    expect(pause).toEqual(ok({ k: 'time-control', speed: 5, paused: true }));
    expect(before.commandLog.size).toBe(0);
    expect(await loading).toEqual(ok({ k: 'loaded', slot: 'a', now: 500 }));
    expect(host.sim).not.toBe(before);
    expect(host.sim.commandLog.size).toBe(0);
    expect(host.pacer.paused).toBe(true);
    expect(host.slots.get('b')).toBeUndefined();
    // Same while a save is in flight; afterwards commands are accepted again, exactly once.
    const saving = host.command({ k: 'save', slot: 'c' });
    const markDuringSave = host.command({ k: 'mark', x: 2 });
    expect(await markDuringSave).toMatchObject({ ok: false, error: { code: 'busy' } });
    expect(await saving).toMatchObject({ ok: true, value: { k: 'saved', slot: 'c' } });
    expect(await host.command({ k: 'mark', x: 3 })).toEqual(ok({ k: 'queued', applyAt: 501, cseq: 0 }));
    expect([...host.sim.commandLog.entries()].map((c) => c.cmd)).toEqual([{ k: 'mark', x: 3 }]);
  });

  it('rejects invalid client commands with protocol errors', async () => {
    const host = mk(new FakeWall());
    expect(await host.command({ k: 'setSpeed', speed: 2 })).toMatchObject({ ok: false, error: { code: 'bad-value', path: '$.speed' } });
    expect(await host.command({ k: 'teleport' })).toMatchObject({ ok: false, error: { code: 'unknown-kind' } });
    expect(await host.command({ k: 'mark', x: -0 })).toMatchObject({ ok: false, error: { code: 'bad-value', path: '$.x' } });
    expect(await host.command({ k: 'load', slot: 'missing' })).toMatchObject({ ok: false, error: { code: 'no-such-slot' } });
    expect(host.sim.commandLog.size).toBe(0);
  });

  it('NodeHost runs slices on real timers until stopped', async () => {
    const modules = () => [createProbe()] as DomainModule[];
    const host = new NodeHost(createSimulation(config(), modules()), { modules, speed: 600 });
    host.start();
    expect(host.running).toBe(true);
    await new Promise((r) => setTimeout(r, 120));
    host.stop();
    const t = host.sim.now;
    expect(t).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(host.sim.now).toBe(t);
    expect(host.running).toBe(false);
    expect(host.telemetry().slices).toBeGreaterThan(1);
  });
});

describe('defaults', () => {
  it('defaultSimConfig rejects bad seeds', () => {
    expect(code(() => defaultSimConfig(-1))).toBe('range');
    expect(simTime(1)).toBe(1);
  });
});
