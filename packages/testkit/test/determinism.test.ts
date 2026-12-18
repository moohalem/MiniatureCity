import { DAY, HOUR, simTime, type ScheduledEvent } from '@cityscape/kernel';
import { createSimulation, PacedHost, type DomainModule, type MinuteRecord, type WallClock } from '@cityscape/sim-host';
import { describe, expect, it } from 'vitest';
import { createToyRun, hashTrail, toyConfig, toyModules, type ToyRunOptions } from '../src/index.js';

const SMALL: ToyRunOptions = { toy: { agents: 1_000 } };
const NO_MICRO: ToyRunOptions = { toy: { agents: 1_000, windows: [] } };
/** Generous: coverage instrumentation makes these runs several times slower. */
const SLOW = 300_000;

const headless = (o: ToyRunOptions, until: number, opts: Parameters<typeof createToyRun>[1] = {}) => {
  const run = createToyRun(o, opts);
  run.sim.advanceTo(simTime(until));
  return run;
};

/** A wall clock that only moves when told to; `cost` ms pass on every read (simulated CPU time). */
class SimulatedWall implements WallClock {
  t = 0;
  cost = 0;
  now(): number {
    this.t += this.cost;
    return this.t;
  }
}

/** Runs the toy under the pacing loop with a simulated wall clock until `until` game ms. */
function paced(o: ToyRunOptions, until: number, speed: 1 | 5 | 30 | 120 | 600, opts: { sliceMs?: number; cost?: number; budgetMs?: number; each?: (host: PacedHost, slice: number) => Promise<void> | void } = {}) {
  const minutes: MinuteRecord[] = [];
  const wall = new SimulatedWall();
  const sim = createSimulation(toyConfig(o), toyModules(o), { onMinute: (r) => minutes.push(r) });
  const host = new PacedHost(sim, { wall, modules: () => toyModules(o), speed, sliceBudgetMs: opts.budgetMs ?? 6 });
  wall.cost = opts.cost ?? 0;
  const stats = { limitedSlices: 0 };
  return {
    minutes,
    host,
    stats,
    async run() {
      for (let slice = 0; host.sim.now < until; slice++) {
        wall.t += opts.sliceMs ?? 8;
        await opts.each?.(host, slice);
        if (host.tick().limited) stats.limitedSlices++;
      }
    },
  };
}

describe('determinism (SD-1, A0-1)', () => {
  it('the same config twice in one process gives identical minute hashes (2 game hours)', () => {
    const a = headless(SMALL, 2 * HOUR);
    const b = headless(SMALL, 2 * HOUR);
    expect(a.minutes).toHaveLength(120);
    expect(hashTrail(b.minutes)).toEqual(hashTrail(a.minutes));
    expect(b.sim.stateHash().global).toBe(a.sim.stateHash().global);
    const other = headless({ ...SMALL, seed: 43 }, 10 * 60_000);
    expect(other.minutes[0]?.hash).not.toBe(a.minutes[0]?.hash);
  });

  it(
    'paced at 1× and 5× (simulated wall clock) matches headless at every minute (2 game hours)',
    async () => {
      const ref = hashTrail(headless(SMALL, 2 * HOUR).minutes);
      for (const speed of [1, 5] as const) {
        const p = paced(SMALL, 2 * HOUR, speed);
        await p.run();
        expect(hashTrail(p.minutes).slice(0, 120)).toEqual(ref);
      }
    },
    SLOW,
  );

  it('throttling to a 25% slice budget lowers achieved speed but not results (SD-4)', async () => {
    const until = HOUR;
    const ref = hashTrail(headless(SMALL, until).minutes);
    const fast = paced(SMALL, until, 600, { cost: 0.05, budgetMs: 1_000 });
    await fast.run();
    // 0.5 ms of an 8 ms slice, and every wall-clock read costs time: the loop cannot keep up.
    const slow = paced(SMALL, until, 600, { cost: 0.05, budgetMs: 0.5 });
    await slow.run();
    expect(hashTrail(fast.minutes).slice(0, 60)).toEqual(ref);
    expect(hashTrail(slow.minutes).slice(0, 60)).toEqual(ref);
    expect(slow.host.telemetry().achievedSpeed).toBeLessThan(fast.host.telemetry().achievedSpeed);
    expect(slow.stats.limitedSlices).toBeGreaterThan(0);
    expect(fast.stats.limitedSlices).toBe(0);
    // Both runs stopped at different instants; bring them to the same time and compare everything.
    for (const p of [fast, slow]) p.host.sim.advanceTo(simTime(2 * until));
    expect(slow.host.sim.stateHash().global).toBe(fast.host.sim.stateHash().global);
    expect(slow.host.sim.telemetry().events).toBe(fast.host.sim.telemetry().events);
    expect(slow.host.sim.telemetry().microSteps).toBe(fast.host.sim.telemetry().microSteps);
  });

  it('setSpeed, pause and resume change pacing, never hashes', async () => {
    const until = HOUR;
    const ref = hashTrail(headless(SMALL, until).minutes);
    const p = paced(SMALL, until, 30, {
      each: async (host, slice) => {
        if (slice % 97 === 5) await host.command({ k: 'pause' });
        if (slice % 97 === 20) await host.command({ k: 'resume' });
        if (slice % 211 === 50) await host.command({ k: 'setSpeed', speed: slice % 2 === 0 ? 600 : 120 });
      },
    });
    await p.run();
    expect(hashTrail(p.minutes).slice(0, 60)).toEqual(ref);
    expect(p.host.sim.commandLog.size).toBe(0);
  });
});

describe('event-jump equivalence (SD-9) and no micro cost when idle (SD-10)', () => {
  it(
    'with no micro entities, forcing a step every 100 ms equals jumping between events over a day',
    () => {
      const jump = headless(NO_MICRO, DAY);
      const grid = headless(NO_MICRO, DAY, { forceGrid: true });
      expect(grid.minutes).toHaveLength(24 * 60);
      expect(hashTrail(grid.minutes)).toEqual(hashTrail(jump.minutes));
      expect(grid.sim.telemetry().instants).toBeGreaterThan(jump.sim.telemetry().instants + 800_000);
    },
    SLOW,
  );

  it('an all-meso day executes zero micro steps and instants ≈ distinct event timestamps', () => {
    const times = new Set<number>();
    const observe = (m: DomainModule): DomainModule => ({
      ...m,
      name: m.name,
      order: m.order,
      register: (ctx) =>
        m.register({
          ...ctx,
          events: (set, handler) => ctx.events(set, (e: ScheduledEvent) => {
            times.add(e.time);
            handler(e);
          }),
        }),
      init: (c) => m.init(c),
      checkInvariants: (c) => m.checkInvariants(c),
      extraChunks: () => m.extraChunks?.() ?? [],
    });
    const mods = toyModules(NO_MICRO).map(observe);
    const minutes: number[] = [];
    const sim = createSimulation(toyConfig(NO_MICRO), mods, { onMinute: (r) => minutes.push(r.time) });
    sim.advanceTo(simTime(DAY));
    for (const t of minutes) times.add(t); // housekeeping instants
    const tm = sim.telemetry();
    expect(tm.microSteps).toBe(0);
    expect(tm.instants).toBeLessThanOrEqual(1.1 * times.size);
    expect(tm.instants).toBeLessThanOrEqual(times.size + 1 + tm.sameTimeOverflows);
  }, SLOW);
});
