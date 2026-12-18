/**
 * Save/load equivalence on the kernel scenario (SD-3 shape, PHASE_0_PLAN §6.2 "Save/load"): a run
 * that is snapshotted, restored into fresh objects and continued produces exactly the same minute
 * hashes, final state and command log as the uninterrupted run. Fixed checkpoints here; random
 * save points in snapshot-restore.property.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { commandLogFromNdjson, HOUR, MINUTE, readSnapshot } from '../src/index.js';
import { defaultLive, KINDS, Scenario, type ScenarioConfig } from './support/snapshot-scenario.js';

const END = HOUR + 30 * MINUTE;
const SLOW = 60_000; // ms per test: each runs the scenario two or three times
const CFG: ScenarioConfig = { seed: 20261214, agents: 40, live: defaultLive(60, END, 20261214) };

function uninterrupted(cfg: ScenarioConfig, end = END): Scenario {
  const s = new Scenario(cfg);
  s.runUntil(end);
  return s;
}

async function resumed(cfg: ScenarioConfig, at: number, codec: 'none' | 'deflate', end = END) {
  const a = new Scenario(cfg);
  a.runUntil(at);
  const before = a.stateHash();
  const bytes = await a.capture(codec);
  expect(a.stateHash()).toBe(before); // capturing changes nothing
  const { scenario: b, result } = await Scenario.restore(cfg, bytes);
  if (!result.ok) throw new Error(`restore failed: ${result.error.code}: ${result.error.message}`);
  expect(b.stateHash()).toBe(before);
  expect(b.clock.now).toBe(a.clock.now);
  b.setLive(a.remainingLive());
  b.runUntil(end);
  a.runUntil(end); // the original continues too: capture must not have disturbed it
  return { a, b, savedAt: before, bytes };
}

describe('snapshot restore reproduces uninterrupted execution', () => {
  const base = uninterrupted(CFG);

  it('the scenario is busy enough to mean something', () => {
    expect(base.checkpoints.length).toBe(90);
    expect(base.bus.delivered).toBeGreaterThan(1_000);
    expect(base.commands.applied).toBe(60);
    expect(base.scheduler.farSize).toBeGreaterThan(0);
    expect(base.scheduler.recurringCount).toBeGreaterThan(1);
    expect(base.trail.blocks).toBeGreaterThan(0);
    expect(base.agents.count).not.toBe(CFG.agents); // spawns and kills happened
  });

  for (const at of [0, 1, 59_999, 60_000, 17 * MINUTE + 123, HOUR + 1, HOUR + 20 * MINUTE]) {
    for (const codec of ['none', 'deflate'] as const) {
      it(`save at ${at} ms (${codec}) → identical later minute hashes and final state`, async () => {
        const { a, b } = await resumed(CFG, at, codec);
        const later = base.checkpoints.filter((c) => c.time > at);
        expect(b.checkpoints).toEqual(later);
        expect(a.checkpoints).toEqual(base.checkpoints);
        expect(b.stateHash()).toBe(base.stateHash());
        // The restored run logs the commands it received after the save: the tail of the full log.
        const lines = base.log.toNdjson().split('\n').slice(0, -1);
        expect(b.log.toNdjson()).toBe(lines.slice(lines.length - b.log.size).map((l) => `${l}\n`).join(''));
      }, SLOW);
    }
  }

  it('restores with commands stamped but not yet applied (applyAt = now + 1)', async () => {
    const live = [[30_000, { k: 'poke', agent: 3 }] as const, [30_000, { k: 'spawn' } as const] as const, [45_000, { k: 'kill', agent: 5 }] as const];
    const cfg: ScenarioConfig = { seed: 7, agents: 40, live };
    const ref = uninterrupted(cfg, HOUR);
    const a = new Scenario(cfg);
    a.runUntil(30_000); // the commands were received at 30 000 and apply at 30 001
    expect(a.commands.pending).toBe(2);
    const { scenario: b, result } = await Scenario.restore(cfg, await a.capture());
    expect(result.ok).toBe(true);
    expect(b.commands.pending).toBe(2);
    b.setLive(a.remainingLive());
    b.runUntil(HOUR);
    expect(b.stateHash()).toBe(ref.stateHash());
    expect(b.commands.applied).toBe(3);
  }, SLOW);

  it('restoring into an already running simulation overwrites it completely', async () => {
    const a = new Scenario(CFG);
    a.runUntil(HOUR);
    const bytes = await a.capture();
    const other = new Scenario({ ...CFG, seed: 1, agents: 7 }); // different state, same structure
    other.runUntil(2 * HOUR);
    const { scenario: b, result } = await Scenario.restore(CFG, bytes, {}, true);
    expect(result.ok).toBe(true);
    b.setLive(a.remainingLive());
    b.runUntil(END);
    expect(b.stateHash()).toBe(base.stateHash());
  }, SLOW);

  it('a restored run can be saved and restored again (chained)', async () => {
    const a = new Scenario(CFG);
    a.runUntil(40 * MINUTE);
    const r1 = await Scenario.restore(CFG, await a.capture('deflate'));
    expect(r1.result.ok).toBe(true);
    r1.scenario.setLive(a.remainingLive());
    r1.scenario.runUntil(70 * MINUTE);
    const r2 = await Scenario.restore(CFG, await r1.scenario.capture());
    expect(r2.result.ok).toBe(true);
    r2.scenario.setLive(r1.scenario.remainingLive());
    r2.scenario.runUntil(END);
    expect(r2.scenario.stateHash()).toBe(base.stateHash());
    expect(r2.scenario.checkpoints).toEqual(base.checkpoints.filter((c) => c.time > 70 * MINUTE));
  }, SLOW);

  it('the same state always gives byte-identical snapshots (codec none)', async () => {
    const x = new Scenario(CFG);
    const y = new Scenario(CFG);
    x.runUntil(HOUR);
    y.runUntil(HOUR);
    const bx = await x.capture();
    expect(await y.capture()).toEqual(bx);
    const { scenario: z } = await Scenario.restore(CFG, bx);
    expect(await z.capture()).toEqual(bx); // restore → capture is the identity
  }, SLOW);

  it('carries the command log and replays it to the same state', async () => {
    const a = new Scenario(CFG);
    a.runUntil(HOUR);
    const bytes = await a.capture('none', true);
    const { scenario: b, result } = await Scenario.restore(CFG, bytes);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.commandLog?.toNdjson()).toBe(a.log.toNdjson());
    // The log in the snapshot replays from the start to the snapshot's state.
    const replay = new Scenario({ ...CFG, live: [] });
    const parsed = commandLogFromNdjson(result.value.commandLog?.toNdjson() ?? '', KINDS);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    for (const c of parsed.value.entries()) replay.commands.enqueue(c as never);
    replay.runUntil(HOUR);
    expect(replay.stateHash()).toBe(b.stateHash());
    const header = await readSnapshot(bytes);
    expect(header.ok && header.value.header.now).toBe(a.clock.now);
  }, SLOW);
});
