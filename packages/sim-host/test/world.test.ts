import { readFileSync } from 'node:fs';
import { definePackSchema, loadPack, type LoadedPack, type SectionSchemas } from '@cityscape/data';
import { createSnapshotWriter, KernelError, MINUTE, readSnapshot, unwrap } from '@cityscape/kernel';
import { CAPACITY_ROLES, type WorldView } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { corePackSchema, createSimulation, restoreSimulation, validateSimConfig, type DomainModule, type SimConfig } from '../src/index.js';
import { at, config, createProbe } from './support.js';

/** The hash of the district in `packs/core/pack.json`. It changes only when the district does. */
const DISTRICT_HASH = '59587ac4';

const TEXT = readFileSync(new URL('../../../packs/core/pack.json', import.meta.url), 'utf8');
const core = unwrap(loadPack(TEXT, corePackSchema));

const pinned = (pack: LoadedPack<SectionSchemas>): SimConfig => unwrap(validateSimConfig({ ...config(), dataPacks: [{ id: pack.manifest.id, version: pack.manifest.version, hash: pack.hash }] }));

/** A busy domain, and one that reads the world in `register`. */
function modules(): { list: DomainModule[]; world: () => WorldView | undefined } {
  const probe = createProbe();
  probe.plan = [1, 2, 3, 4].map((m) => [m * MINUTE - 7, probe.ids.tick, m]);
  let world: WorldView | undefined;
  const reader: DomainModule = { name: 'reader', order: 20, register: (ctx) => void (world = ctx.world), init: () => {}, checkInvariants: () => [] };
  return { list: [probe, reader], world: () => world };
}

const thrown = (fn: () => unknown): KernelError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof KernelError) return e;
    throw e;
  }
  throw new Error('nothing thrown');
};

describe('the core district', () => {
  const { facilityTypes } = core.sections;
  const world = createSimulation(pinned(core), modules().list, { packs: [core] }).world!;
  const facilities = Array.from({ length: world.facilityCount }, (_, f) => f);

  it('has the buildings of the plan', () => {
    const counts = facilityTypes.map((t, type) => [t.id, facilities.filter((f) => world.facilityType(f) === type).length]);
    expect(Object.fromEntries(counts)).toEqual({ apartments: 6, house: 6, school: 1, office: 2, grocery: 2, 'general-store': 1, cafe: 1 });
  });

  it('has room for the people of the plan', () => {
    const [staff, , resident, student] = CAPACITY_ROLES.map((role) => facilities.reduce((n, f) => n + world.capacity(f, role), 0));
    expect(resident).toBeGreaterThanOrEqual(120);
    expect(staff).toBeGreaterThanOrEqual(60);
    expect(student).toBeGreaterThanOrEqual(30);
  });

  it('keeps its golden hash', () => {
    expect(world.hash.toString(16)).toBe(DISTRICT_HASH);
  });
});

describe('the world of a run', () => {
  it('is there when domains register, and does not change', () => {
    const m = modules();
    const sim = createSimulation(pinned(core), m.list, { packs: [core] });
    expect(m.world()).toBe(sim.world);
    sim.advanceTo(at(5 * MINUTE));
    expect(sim.world!.computeHash()).toBe(sim.world!.hash);
  });

  it('is missing without the core pack', () => {
    expect(createSimulation(config(), [createProbe()]).world).toBeUndefined();
    expect(thrown(() => createSimulation(config(), modules().list)).code).toBe('state');
  });

  it('survives a copy of the context, as module wrappers make', () => {
    const copying = (m: DomainModule): DomainModule => ({ ...m, register: (ctx) => m.register({ ...ctx }) });
    const m = modules();
    const sim = createSimulation(pinned(core), m.list.map(copying), { packs: [core] });
    expect(m.world()).toBe(sim.world);
    const plain: DomainModule = { name: 'plain', order: 1, register: () => {}, init: () => {}, checkInvariants: () => [] };
    expect(() => createSimulation(config(), [copying(plain)])).not.toThrow();
  });

  it('refuses an invalid district and a pack loaded with another schema', () => {
    const lost = unwrap(loadPack(TEXT.replace('"entrances": ["main-3"]', '"entrances": ["main-33"]'), corePackSchema));
    expect(thrown(() => createSimulation(pinned(lost), modules().list, { packs: [lost] })).message).toContain(".entrances[0]: no node 'main-33'");
    const empty = unwrap(loadPack(JSON.stringify({ manifest: core.manifest, sections: {} }), definePackSchema({})));
    expect(thrown(() => createSimulation(pinned(empty), modules().list, { packs: [empty] })).message).toContain('corePackSchema');
  });
});

describe('save and load with a world', () => {
  const run = () => {
    const minutes: number[] = [];
    return { minutes, opts: { packs: [core], onMinute: (m: { hash: number }) => void minutes.push(m.hash) } };
  };
  /** A snapshot taken between minutes 2 and 3. */
  const saved = async (): Promise<Uint8Array> => {
    const sim = createSimulation(pinned(core), modules().list, { packs: [core] });
    sim.advanceTo(at(2.5 * MINUTE));
    return sim.save();
  };
  const refusal = async (bytes: Uint8Array, pack: LoadedPack<SectionSchemas>): Promise<string> => {
    const r = await restoreSimulation(bytes, pinned(pack), modules().list, { packs: [pack] });
    return r.ok ? 'restored' : `${r.error.code}: ${r.error.message}`;
  };

  it('continues exactly like an uninterrupted run', async () => {
    const whole = run();
    createSimulation(pinned(core), modules().list, whole.opts).advanceTo(at(5 * MINUTE));
    const rest = run();
    const m = modules();
    const sim = unwrap(await restoreSimulation(await saved(), pinned(core), m.list, rest.opts));
    expect(m.world()).toBe(sim.world);
    sim.advanceTo(at(5 * MINUTE));
    expect(rest.minutes).toHaveLength(3);
    expect(rest.minutes).toEqual(whole.minutes.slice(2));
  });

  it('refuses an edited pack', async () => {
    const edited = unwrap(loadPack(TEXT.replace('"x": 870', '"x": 871'), corePackSchema));
    expect(edited.hash).not.toBe(core.hash);
    expect(await refusal(await saved(), edited)).toMatch(/^incompatible: /);
  });

  it('refuses another world built from the same pack', async () => {
    const reader = unwrap(await readSnapshot(await saved()));
    /** The snapshot again, with this `worldHash` in its header. */
    const rewritten = (worldHash: number): Promise<Uint8Array> => {
      const w = createSnapshotWriter();
      w.header({ ...reader.header, worldHash });
      for (const id of reader.chunkIds) {
        const c = reader.chunk(id)!;
        w.chunk(id, c.schemaVersion, c.bytes);
      }
      return w.finish();
    };
    expect(await refusal(await rewritten(reader.header.worldHash), core)).toBe('restored');
    expect(await refusal(await rewritten(reader.header.worldHash ^ 1), core)).toBe('incompatible: the snapshot was taken with a different world');
  });
});
