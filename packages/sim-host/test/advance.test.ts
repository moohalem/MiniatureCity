import { KernelError, MINUTE, simTime, TICK } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { createSimulation, HOUSEKEEPING_EVENT, MAX_PASSES_PER_INSTANT, MAX_SAME_TIME_PASSES, type MinuteRecord, type Simulation } from '../src/index.js';
import { at, config, createProbe, type Probe } from './support.js';

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : `other: ${String(e)}`;
  }
  return 'no error';
};

function build(setup: (p: Probe) => void = () => {}, opts: Parameters<typeof createSimulation>[2] = {}): { sim: Simulation; p: Probe } {
  const p = createProbe();
  setup(p);
  return { sim: createSimulation(config(), [p], opts), p };
}

describe('advance loop (SIMULATION §3.3)', () => {
  it('processes events at their exact timestamps and jumps between them', () => {
    const { sim, p } = build((p) => {
      p.plan = [
        [5, p.ids.tick, 0],
        [1234, p.ids.tick, 0],
        [1234, p.ids.tick, 0],
        [9_999, p.ids.tick, 0],
      ];
    });
    const r = sim.advanceTo(at(10_000));
    expect(p.trace).toEqual(['5:tick@10', '1234:tick@10', '1234:tick@10', '9999:tick@10']);
    // 3 event instants + the target instant; no micro steps, no 100 ms grid.
    expect(r).toEqual({ now: 10_000, instants: 4, reachedTarget: true });
    expect(sim.telemetry().microSteps).toBe(0);
  });

  it('runs the micro step first at a shared grid instant, on the grid only, while active', () => {
    const { sim, p } = build((p) => {
      p.plan = [
        [150, p.ids.activate, 0],
        [300, p.ids.tick, 0],
        [430, p.ids.deactivate, 0],
        [700, p.ids.tick, 0],
      ];
    });
    sim.advanceTo(at(1000));
    expect(p.trace).toEqual([
      '150:activate@10',
      // activated off-grid at 150: the first step waits for the grid (200)
      '200:step',
      '200:resolve',
      '300:step',
      '300:resolve',
      '300:tick@10',
      '400:step',
      '400:resolve',
      '430:deactivate@10',
      '700:tick@10',
    ]);
    expect(sim.telemetry().microSteps).toBe(3);
  });

  it('applies commands first in their applyAt instant (D1: now + 1)', () => {
    const { sim, p } = build((p) => {
      p.plan = [[101, p.ids.tick, 0]];
    });
    sim.advanceTo(at(100));
    const s = sim.submit({ k: 'mark', x: 3 });
    expect(s.applyAt).toBe(101);
    sim.advanceTo(at(200));
    expect(p.trace).toEqual(['101:cmd(3)', '101:tick@10']);
    expect(sim.commandLog.size).toBe(1);
    expect(code(() => sim.submit({ k: 'nope' }))).toBe('range');
  });

  it('runs same-time events added during a drain in the next pass, by (order, seq)', () => {
    const { sim, p } = build((p) => {
      p.plan = [
        [50, p.ids.late, 0, 30],
        [50, p.ids.tick, 1, 20],
      ];
    });
    sim.advanceTo(at(60));
    // pass 1: tick (order 20) then late (30); pass 2: the tick late scheduled (order 5).
    expect(p.trace).toEqual(['50:tick#1@20', '50:late@30', '50:tick#99@5']);
  });

  it(`continues a cascade beyond ${MAX_SAME_TIME_PASSES} passes at the same t, deterministically`, () => {
    const run = () => {
      const { sim, p } = build((p) => {
        p.chainLength = 20;
        p.plan = [
          [500, p.ids.chain, 0],
          [501, p.ids.tick, 0],
        ];
      });
      // target == the cascade's time: the instant is still completed before returning
      sim.advanceTo(at(500));
      return { sim, p };
    };
    const a = run();
    expect(a.p.trace.length).toBe(21);
    expect(a.p.trace.every((s) => s.startsWith('500:chain'))).toBe(true);
    expect(a.sim.telemetry().sameTimeOverflows).toBe(2);
    expect(a.sim.now).toBe(500);
    expect(a.sim.log.toArray().map((r) => r.kind)).toContain('host.sameTimeOverflow');
    a.sim.advanceTo(at(600));
    expect(a.p.trace.at(-1)).toBe('501:tick@10');
    expect(run().sim.stateHash().global).toBe(run().sim.stateHash().global);
  });

  it('halts a runaway same-time cascade with KernelError(overflow)', () => {
    const { sim } = build((p) => {
      p.chainLength = Number.MAX_SAFE_INTEGER;
      p.plan = [[5, p.ids.chain, 0]];
    });
    expect(code(() => sim.advanceTo(at(10)))).toBe('overflow');
    expect(MAX_PASSES_PER_INSTANT).toBeGreaterThan(MAX_SAME_TIME_PASSES);
  });

  it('flushes messages per instant', () => {
    const { sim, p } = build((p) => {
      p.plan = [[70, p.ids.tick, 7]];
    });
    sim.advanceTo(at(100));
    expect(p.trace).toEqual(['70:tick#7@10', '70:note(70)']);
    expect(sim.telemetry().messages).toBe(1);
  });

  it('empty instants (pacing targets) change nothing but the clock', () => {
    const plan = (p: Probe) => {
      p.plan = [
        [33, p.ids.tick, 0],
        [61_000, p.ids.tick, 0],
        [125_000, p.ids.tick, 0],
      ];
    };
    const minutes = (step: number) => {
      const out: MinuteRecord[] = [];
      const { sim } = build(plan, { onMinute: (r) => out.push(r) });
      for (let t = step; t <= 180_000; t += step) sim.advanceTo(at(t));
      sim.advanceTo(at(180_000));
      return { trail: out.map((m) => [m.time, m.hash]), final: sim.stateHash().global };
    };
    const once = minutes(180_000);
    expect(minutes(7).trail).toEqual(once.trail);
    expect(minutes(7).final).toEqual(once.final);
    expect(minutes(1013).trail).toEqual(once.trail);
  });

  it('takes the minute hash after the whole housekeeping instant (D4)', () => {
    const recs: MinuteRecord[] = [];
    const { sim } = build(
      (p) => {
        // At 60 000: `late` (order 10) runs in pass 1 with housekeeping (order 1000) and schedules a
        // same-time tick (order 5) that runs in pass 2, after housekeeping fired.
        p.plan = [[MINUTE, p.ids.late, 0]];
      },
      { onMinute: (r) => recs.push(r) },
    );
    sim.advanceTo(at(MINUTE));
    expect(recs).toHaveLength(1);
    expect(recs[0]?.time).toBe(MINUTE);
    expect(recs[0]?.hash).toBe(sim.stateHash().global);
    expect(recs[0]?.perDomain.get('probe')).toBe(sim.stateHash().perDomain.get('probe'));
    sim.advanceTo(at(5 * MINUTE));
    expect(recs.map((r) => r.time)).toEqual([1, 2, 3, 4, 5].map((m) => m * MINUTE));
  });

  it('forceGrid makes every grid point an instant without stepping inactive participants', () => {
    const { sim, p } = build(() => {}, { forceGrid: true });
    const r = sim.advanceTo(at(10 * TICK));
    expect(r.instants).toBe(10);
    expect(p.trace).toEqual([]);
    expect(sim.telemetry().microSteps).toBe(0);
  });

  it('stops between instants when the budget runs out, and never mid-instant', () => {
    const { sim, p } = build((p) => {
      p.plan = [
        [10, p.ids.tick, 0],
        [20, p.ids.tick, 0],
        [30, p.ids.tick, 0],
      ];
    });
    let n = 0;
    const r = sim.advanceTo(at(100), { left: () => n++ < 2 });
    expect(r).toEqual({ now: 20, instants: 2, reachedTarget: false });
    expect(p.trace).toEqual(['10:tick@10', '20:tick@10']);
  });

  it('rejects bad targets, reentrancy and calls during an instant', () => {
    const { sim, p } = build((p) => {
      p.plan = [[10, p.ids.rogue, 0]];
    });
    sim.advanceTo(at(5));
    expect(code(() => sim.advanceTo(at(4)))).toBe('range');
    expect(code(() => sim.advanceTo(1.5 as never))).toBe('range');
    p.rogue = () => sim.advanceTo(at(20));
    expect(code(() => sim.advanceTo(at(20)))).toBe('state');
    const q = build((p) => {
      p.plan = [[10, p.ids.rogue, 0]];
    });
    q.p.rogue = () => q.sim.submit({ k: 'mark', x: 1 });
    expect(code(() => q.sim.advanceTo(at(20)))).toBe('state');
  });

  it('reserves the housekeeping kind and order for the host', () => {
    expect(HOUSEKEEPING_EVENT).toBe(0xffff);
    const { sim, p } = build();
    expect(code(() => p.sched.schedule(at(10), p.ids.tick, 0, 0, 1000))).toBe('range');
    expect(code(() => p.sched.schedule(at(10), HOUSEKEEPING_EVENT, 0))).toBe('state');
    expect(code(() => p.sched.every(MINUTE as never, 0 as never, p.ids.tick, 0, -1))).toBe('range');
    expect(sim.pendingEvents).toBe(1); // housekeeping series only
    expect(simTime(0)).toBe(0);
  });
});
