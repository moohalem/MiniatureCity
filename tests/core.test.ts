import { describe, expect, it } from 'vitest';
import { FixedStepClock } from '../src/core/Clock';
import { EventBus } from '../src/core/EventBus';
import { Rng, valueNoise2 } from '../src/core/Random';
import { DEFAULT_CONFIG } from '../src/core/Config';
import { SimTime } from '../src/simulation/SimTime';
import { Simulation } from '../src/simulation/Simulation';

describe('Rng', () => {
  it('repeats for the same seed', () => {
    const a = new Rng('seed');
    const b = new Rng('seed');
    for (let i = 0; i < 1000; i++) expect(a.next()).toBe(b.next());
  });
  it('stays in range', () => {
    const r = new Rng(42);
    for (let i = 0; i < 5000; i++) {
      const v = r.int(-3, 7);
      expect(v).toBeGreaterThanOrEqual(-3);
      expect(v).toBeLessThanOrEqual(7);
      const f = r.next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
    }
  });
  it('forks independent of parent consumption', () => {
    const a = new Rng('p');
    const b = new Rng('p');
    b.next();
    b.next();
    expect(a.fork('x').next()).toBe(b.fork('x').next());
    expect(a.fork('x').next()).not.toBe(a.fork('y').next());
  });
  it('noise is smooth and bounded', () => {
    for (let i = 0; i < 200; i++) {
      const v = valueNoise2(7, i * 0.13, i * 0.07);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(Math.abs(valueNoise2(7, i * 0.13 + 0.001, i * 0.07) - v)).toBeLessThan(0.01);
    }
  });
});

describe('FixedStepClock', () => {
  it('produces a frame-rate independent number of steps', () => {
    const run = (fps: number) => {
      const c = new FixedStepClock(30, 100);
      let steps = 0;
      for (let t = 0; t < 10 * fps; t++) steps += c.advance(1 / fps, 1);
      return steps;
    };
    for (const fps of [24, 60, 144]) expect(Math.abs(run(fps) - 300)).toBeLessThanOrEqual(1);
  });
  it('scales with speed and pauses at 0', () => {
    const c = new FixedStepClock(30, 100);
    expect(c.advance(1, 0)).toBe(0);
    expect(c.advance(0.1, 2)).toBe(6);
  });
  it('caps steps per frame and drops the backlog', () => {
    const c = new FixedStepClock(30, 4);
    expect(c.advance(0.25, 8)).toBe(4);
    expect(c.droppedSteps).toBeGreaterThan(0);
    expect(c.alpha).toBe(0);
  });
});

describe('SimTime and Simulation', () => {
  it('wraps days and weekdays', () => {
    const t = new SimTime(23, 4, 60);
    expect(t.dayName).toBe('Friday');
    t.advance(120); // 2 game hours
    expect(t.hour).toBeCloseTo(1);
    expect(t.dayName).toBe('Saturday');
    expect(t.dayType).toBe('weekend');
    t.setHour(7.5);
    expect(t.format()).toBe('07:30');
  });
  it('emits hour events in fixed steps', () => {
    const sim = new Simulation({ ...DEFAULT_CONFIG.sim, startHour: 0 });
    const hours: number[] = [];
    sim.events.on('hour', (e) => hours.push(e.hour));
    for (let i = 0; i < 30 * 60 * 3; i++) sim.step(); // 3 sim minutes = 3 game hours
    expect(hours).toEqual([1, 2, 3]);
  });
  it('event bus unsubscribes', () => {
    const bus = new EventBus<{ a: number }>();
    let n = 0;
    const off = bus.on('a', (v) => (n += v));
    bus.emit('a', 2);
    off();
    bus.emit('a', 2);
    expect(n).toBe(2);
  });
});
