/**
 * Golden snapshot and golden schema manifest (SIMULATION §8.2, §8.3 "Tests: golden snapshots";
 * PHASE_0_PLAN §4.6). The committed file pins the byte layout: if capturing the same scenario
 * produces different bytes, the format or a schema changed. That is allowed only together with a
 * version bump (FORMAT_VERSION / KERNEL_CHUNK_VERSIONS / a table's schema version), a migration
 * where old saves must still load, and regenerated fixtures:
 *
 *   CITYSCAPE_UPDATE_GOLDEN=1 pnpm vitest run packages/kernel/test/snapshot-golden.test.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, KERNEL_CHUNK_VERSIONS, KERNEL_CHUNKS, MINUTE, readSnapshot, utf8Decode } from '../src/index.js';
import { defaultLive, Scenario, type ScenarioConfig } from './support/snapshot-scenario.js';

const FIXTURES = new URL('./fixtures/', import.meta.url);
const SNAP = new URL('snapshot-golden.cssnap', FIXTURES);
const EXPECT = new URL('snapshot-golden.json', FIXTURES);
const MANIFEST = new URL('snapshot-schema-manifest.json', FIXTURES);
const UPDATE = process.env['CITYSCAPE_UPDATE_GOLDEN'] === '1';

const CFG: ScenarioConfig = { seed: 2026, agents: 16, live: defaultLive(8, 30 * MINUTE, 2026) };
const SAVE_AT = 20 * MINUTE;
const END = 30 * MINUTE;

async function produce() {
  const s = new Scenario(CFG);
  s.runUntil(SAVE_AT);
  const bytes = await s.capture('none', true);
  const remaining = s.remainingLive();
  s.runUntil(END);
  return { bytes, remaining, finalHash: s.stateHash(), checkpoints: s.checkpoints.filter((c) => c.time > SAVE_AT) };
}

async function manifestOf(bytes: Uint8Array) {
  const r = await readSnapshot(bytes);
  if (!r.ok) throw new Error(r.error.message);
  const m = JSON.parse(utf8Decode(r.value.chunk(KERNEL_CHUNKS.manifest)?.bytes ?? new Uint8Array(0))) as unknown;
  return { formatVersion: FORMAT_VERSION, kernelChunks: KERNEL_CHUNK_VERSIONS, stores: (m as { stores: unknown }).stores };
}

describe('golden snapshot', () => {
  it('capturing the golden scenario reproduces the committed bytes', async () => {
    const p = await produce();
    if (UPDATE) {
      writeFileSync(SNAP, p.bytes);
      writeFileSync(EXPECT, `${JSON.stringify({ finalHash: p.finalHash, checkpoints: p.checkpoints }, null, 2)}\n`);
      writeFileSync(MANIFEST, `${JSON.stringify(await manifestOf(p.bytes), null, 2)}\n`);
    }
    const golden = new Uint8Array(readFileSync(SNAP));
    expect(p.bytes.length).toBe(golden.length);
    expect(p.bytes.every((b, i) => b === golden[i]), 'snapshot bytes changed: bump a version, add a migration, regenerate (see file comment)').toBe(true);
  });

  it('the committed snapshot loads and continues to the recorded outcome', async () => {
    const golden = new Uint8Array(readFileSync(SNAP));
    const expected = JSON.parse(readFileSync(EXPECT, 'utf8')) as { finalHash: number; checkpoints: unknown[] };
    const { scenario, result } = await Scenario.restore(CFG, golden);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.commandLog?.size).toBeGreaterThan(0);
    const s = new Scenario(CFG);
    s.runUntil(SAVE_AT);
    scenario.setLive(s.remainingLive());
    scenario.runUntil(END);
    expect(scenario.checkpoints).toEqual(expected.checkpoints);
    expect(scenario.stateHash()).toBe(expected.finalHash);
  });

  it('schema manifest: a column change needs a version bump and a fixture update', async () => {
    const golden = JSON.parse(readFileSync(MANIFEST, 'utf8')) as Awaited<ReturnType<typeof manifestOf>>;
    const now = await manifestOf((await produce()).bytes);
    const key = (s: { domain: string; name: string }) => `${s.domain}.${s.name}`;
    type Store = { domain: string; name: string; version: number };
    for (const s of now.stores as Store[]) {
      const g = (golden.stores as Store[]).find((x) => key(x) === key(s));
      if (g !== undefined && g.version === s.version) {
        expect(s, `${key(s)} changed without a schema version bump`).toEqual(g);
      }
    }
    expect(now, 'schema versions changed: add migrations and regenerate the golden fixtures').toEqual(golden);
  });
});
