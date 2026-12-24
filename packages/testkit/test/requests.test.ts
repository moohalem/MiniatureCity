/** Ports and request scopes end to end: a game day, planted breaches and determinism (Phase 1 PR 1). */
import { Worker } from 'node:worker_threads';
import { DAY, OwnershipViolation, ReadOnlyViolation, ReentrantRequest, simTime, type AuditMode } from '@cityscape/kernel';
import { createSimulation, restoreSimulation, type MinuteRecord } from '@cityscape/sim-host';
import { describe, expect, it } from 'vitest';
import { createRequestFixture, hashTrail, type RequestFixtureOptions } from '../src/index.js';

/** Generous: coverage instrumentation makes these runs several times slower. */
const SLOW = 60_000;
const BOTH: readonly AuditMode[] = ['always', 'off'];

function day(audit: AuditMode, opts: RequestFixtureOptions = {}) {
  const f = createRequestFixture(opts);
  const minutes: MinuteRecord[] = [];
  const sim = createSimulation(f.config, f.modules, { audit, onMinute: (r) => minutes.push(r), invariants: { everyMinutes: 1, onViolation: 'throw' } });
  sim.advanceTo(simTime(DAY));
  return { sim, stats: f.stats, trail: hashTrail(minutes) };
}

function breach(audit: AuditMode, opts: RequestFixtureOptions): unknown {
  try {
    day(audit, opts);
  } catch (e) {
    return e;
  }
  throw new Error('the planted breach was not caught');
}

describe('request fixture', () => {
  it('runs a day under full audit without a violation, and the audit does not change the result', () => {
    const audited = day('always');
    expect(audited.trail).toHaveLength(1440);
    expect(audited.stats.reads).toBeGreaterThan(500);
    expect(audited.stats.nested).toBeGreaterThan(500);
    expect(audited.stats.requests).toBeGreaterThan(audited.stats.nested);
    expect(audited.sim.telemetry().auditedCalls).toBeGreaterThan(500);
    const off = day('off');
    expect(off.sim.telemetry().auditedCalls).toBe(0);
    expect(off.trail).toEqual(audited.trail);
    expect(off.stats).toEqual(audited.stats);
    expect(new Set(audited.trail.map(([, h]) => h)).size).toBe(1440);
  }, SLOW);

  it('catches a foreign write inside a nested request and in the outer handler', () => {
    const inner = breach('always', { violate: 'inner' });
    expect(inner).toBeInstanceOf(OwnershipViolation);
    expect(inner).toMatchObject({ dispatcher: 'courier', owner: 'visitor', store: 'visitorRow', column: 'moves', scope: ['visitor', 'courier'] });
    const outer = breach('always', { violate: 'outer' });
    expect(outer).toBeInstanceOf(OwnershipViolation);
    expect(outer).toMatchObject({ dispatcher: 'visitor', owner: 'venue', store: 'venueSpot', column: 'occupancy', scope: ['visitor'] });
  });

  it.each(BOTH)('refuses a read port that writes its own store or calls a request port (audit %s)', (audit) => {
    const own = breach(audit, { violate: 'readOwn' });
    expect(own).toBeInstanceOf(ReadOnlyViolation);
    expect(own).toMatchObject({ operation: 'col', target: 'venueSpot' });
    const request = breach(audit, { violate: 'readRequest' });
    expect(request).toBeInstanceOf(ReadOnlyViolation);
    expect(request).toMatchObject({ operation: 'request', target: 'venue.enter' });
  });

  it("detects a read port writing through a retained column under 'always', also when it then throws", () => {
    const retained = breach('always', { violate: 'retained' });
    expect(retained).toBeInstanceOf(ReadOnlyViolation);
    expect(retained).toMatchObject({ operation: 'write', target: 'venue.venueSpot.occupancy' });
    expect((retained as Error).cause).toBeUndefined();
    const thenThrows = breach('always', { violate: 'retainedThrow' });
    expect(thenThrows).toMatchObject({ operation: 'write', target: 'venue.venueSpot.occupancy' });
    expect((thenThrows as Error).cause).toBeInstanceOf(RangeError);
  });

  it.each(BOTH)('refuses re-entry through a callback (audit %s)', (audit) => {
    const e = breach(audit, { reenter: true });
    expect(e).toBeInstanceOf(ReentrantRequest);
    expect(e).toMatchObject({ target: 'courier', scope: ['visitor', 'courier'] });
  });
});

describe('request fixture determinism', () => {
  it('a save and load at midday continues the same minute-hash trail', async () => {
    const f = createRequestFixture();
    const sim = createSimulation(f.config, f.modules);
    sim.advanceTo(simTime(DAY / 2));
    const bytes = await sim.save();
    const again = createRequestFixture();
    const minutes: MinuteRecord[] = [];
    const r = await restoreSimulation(bytes, again.config, again.modules, { audit: 'always', onMinute: (m) => minutes.push(m) });
    if (!r.ok) throw new Error(r.error.message);
    r.value.advanceTo(simTime(DAY));
    expect(minutes.length).toBeGreaterThan(700);
    expect(hashTrail(minutes)).toEqual(day('off').trail.slice(-minutes.length));
  }, SLOW);

  // Runs the compiled packages, so it needs `pnpm build` (CI builds before testing).
  it('a worker thread produces the same trail as this process', async () => {
    const url = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);
    const code = `
      const { parentPort } = require('node:worker_threads');
      (async () => {
        const { createRequestFixture, hashTrail } = await import(${url('../dist/src/index.js')});
        const { createSimulation } = await import(${url('../../sim-host/dist/src/index.js')});
        const f = createRequestFixture();
        const minutes = [];
        createSimulation(f.config, f.modules, { onMinute: (r) => minutes.push(r) }).advanceTo(${DAY});
        parentPort.postMessage(hashTrail(minutes));
      })();`;
    const worker = new Worker(code, { eval: true, execArgv: [] });
    const trail = await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
    });
    await worker.terminate();
    expect(trail).toEqual(day('off').trail);
  }, SLOW);
});
