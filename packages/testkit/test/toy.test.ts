import { DAY, HOUR, MINUTE, TICK, simTime } from '@cityscape/kernel';
import { createSimulation, type DomainModule } from '@cityscape/sim-host';
import { describe, expect, it } from 'vitest';
import { createSyntheticDomain, createToyDomain, createToyRun, DEFAULT_TOY_SETTINGS, minutes, toyConfig, toySettings } from '../src/index.js';

const DAY_TIMEOUT = 120_000;

describe('toy domain (PHASE_0_PLAN §6.1, T6.2)', () => {
  it(
    'runs one game day headless at the default 10,000 agents with every invariant holding',
    () => {
      const { sim, toy, minutes: m } = createToyRun({}, { invariants: { everyMinutes: 60, onViolation: 'throw' } });
      expect(toy.probe.settings).toEqual(DEFAULT_TOY_SETTINGS);
      const r = sim.advanceTo(simTime(DAY));
      expect(r.reachedTarget).toBe(true);
      expect(m).toHaveLength(24 * 60);
      expect(sim.checkInvariants()).toEqual([]);
      const tm = sim.telemetry();
      // ~144 acts per agent per day at a 10-minute mean, plus cancellations, nudges, far events…
      expect(tm.events).toBeGreaterThan(1_400_000);
      expect(tm.messages).toBe(toy.probe.delivered);
      expect(tm.messages).toBeGreaterThan(250_000);
      // Micro only inside the two windows, on grid instants from the first grid point after the
      // open up to and including the close: 06:00:00.100–06:15 (9,000) and 18:00:00.100–18:10 (6,000).
      expect(tm.microSteps).toBe((15 * MINUTE) / TICK + (10 * MINUTE) / TICK);
      expect(toy.probe.micro.window.col('opened')[0]).toBe(2);
      // off-grid window start (06:00:00.050): particles appear on the next grid instant
      expect((toy.probe.micro.window.col('materialisedAt')[0] ?? 1) % TICK).toBe(0);
      expect(toy.probe.stats.col('quarters')[0]).toBe(96);
      expect(toy.probe.stats.col('actsCancelled')[0]).toBeGreaterThan(1000);
      expect(toy.probe.stats.col('nudges')[0]).toBeGreaterThan(1000);
    },
    DAY_TIMEOUT,
  );

  it('the first window materialises at 06:00:00.100, not at the off-grid open', () => {
    const { sim, toy } = createToyRun({ toy: { agents: 50 } });
    sim.advanceTo(simTime(6 * HOUR + 60));
    expect(toy.probe.micro.isActive()).toBe(false);
    expect(toy.probe.micro.participant.active()).toBe(true); // pending materialisation
    sim.advanceTo(simTime(6 * HOUR + 100));
    expect(toy.probe.micro.isActive()).toBe(true);
    expect(toy.probe.micro.window.col('materialisedAt')[0]).toBe(6 * HOUR + 100);
  });

  it('poke changes the agent and is ignored for non-agents', () => {
    const { sim, toy } = createToyRun({ toy: { agents: 10 } });
    sim.advanceTo(minutes(1));
    const e = toy.probe.agents.col('energy')[3] ?? 0;
    sim.submit({ k: 'poke', agent: 3 });
    sim.submit({ k: 'poke', agent: 99 });
    sim.submit({ k: 'poke', agent: 1.5 });
    sim.advanceTo(simTime(MINUTE + 1));
    expect((toy.probe.agents.col('energy')[3] ?? 0) - e).toBeGreaterThanOrEqual(99);
    expect(toy.probe.stats.col('pokes')[0]).toBe(1);
  });

  it('validates its settings', () => {
    expect(toySettings({ agents: 5 }).agents).toBe(5);
    expect(() => toySettings({ agents: 0 })).toThrow();
    expect(() => toySettings({ wat: 1 })).toThrow();
    expect(() => toySettings({ windows: [[10, 5]] })).toThrow();
    expect(() => toySettings([])).toThrow();
    expect(toySettings({ windows: [] }).windows).toEqual([]);
  });

  it('detects a broken invariant (pings without delivery)', () => {
    const { sim, toy } = createToyRun({ toy: { agents: 20 } });
    sim.advanceTo(minutes(30));
    expect(sim.checkInvariants()).toEqual([]);
    const pings = toy.probe.agents.col('pings');
    pings[0] = (pings[0] ?? 0) + 1;
    expect(sim.checkInvariants().map((v) => v.message)).toEqual([expect.stringContaining('sum(pings)')]);
  });

  it('runs with 50k-row synthetic stores under the ownership audit without violations', () => {
    const modules: DomainModule[] = [createToyDomain(), createSyntheticDomain()];
    const sim = createSimulation(toyConfig({ toy: { agents: 200 }, synthetic: { rows: 50_000 } }), modules, { audit: { sampleEvery: 97 }, invariants: { everyMinutes: 30, onViolation: 'throw' } });
    sim.advanceTo(simTime(2 * HOUR));
    expect(sim.telemetry().auditedCalls).toBeGreaterThan(10);
    expect(sim.stores.table('synRow').count).toBe(50_000 - Math.ceil(50_000 / 7));
  });
});
