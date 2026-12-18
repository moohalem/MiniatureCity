/**
 * The toy micro participant (PHASE_0_PLAN §6.1): `particles` particles (default 500) owned by the
 * toy domain, active only in configured daily windows. Positions are integrated with
 * `dmath.sin/cos` per micro step, so they test grid alignment and the micro/event order at shared
 * instants (the toy `act` reads a particle while the window is active).
 *
 * Activation follows the rule in `sim-host/micro.ts`: the `windowOpen` event only marks
 * materialisation as pending; the particles appear in `resolveBoundaries` at the next grid instant
 * (SIMULATION §3.3 rule 5), so a window that opens off-grid waits up to 99 ms. `windowClose` ends it.
 */
import { defineSchema, dmath, TICK, type SimTime, type Table } from '@cityscape/kernel';
import type { MicroParticipant, RegisterContext } from '@cityscape/sim-host';

export type ToyWindow = readonly [start: number, end: number];

export const TOY_PARTICLE = defineSchema({ name: 'toyParticle', version: 1, columns: { x: 'f64', z: 'f64', phase: 'f64' } } as const);
export const TOY_WINDOW = defineSchema({
  name: 'toyWindow',
  version: 1,
  columns: { active: 'u8', pending: 'u8', steps: 'u32', materialisedAt: 'f64', opened: 'u32' },
} as const);

const HALF_BOX = 50;

export interface ToyMicro {
  readonly participant: MicroParticipant;
  readonly particles: Table<typeof TOY_PARTICLE, string>;
  readonly window: Table<typeof TOY_WINDOW, string>;
  init(): void;
  open(): void;
  close(): void;
  isActive(): boolean;
  /** x of particle `i mod particles` (0 when inactive). */
  sampleX(i: number): number;
  checkInvariants(): string[];
}

export function createToyMicro(ctx: RegisterContext, count: number): ToyMicro {
  const particles = ctx.createTable(TOY_PARTICLE, { initialCapacity: count });
  const win = ctx.createTable(TOY_WINDOW, { initialCapacity: 1 });
  const flag = (c: 'active' | 'pending'): boolean => (win.col(c)[0] ?? 0) === 1;
  const set = (c: 'active' | 'pending', v: boolean): void => {
    win.col(c)[0] = v ? 1 : 0;
  };

  const participant: MicroParticipant = Object.freeze({
    active: () => flag('active') || flag('pending'),
    step: (t: SimTime) => {
      void t;
      if (!flag('active')) return;
      const dt = TICK / 1000;
      const x = particles.col('x');
      const z = particles.col('z');
      const phase = particles.col('phase');
      for (let k = 0; k < count; k++) {
        const p = (phase[k] ?? 0) + 0.7 * dt;
        phase[k] = p;
        x[k] = (x[k] ?? 0) + dmath.cos(p) * 1.5 * dt;
        z[k] = (z[k] ?? 0) + dmath.sin(p) * 1.5 * dt;
      }
      const steps = win.col('steps');
      steps[0] = (steps[0] ?? 0) + 1;
    },
    resolveBoundaries: (t: SimTime) => {
      if (flag('pending')) {
        const x = particles.col('x');
        const z = particles.col('z');
        const phase = particles.col('phase');
        for (let k = 0; k < count; k++) {
          x[k] = (k % 25) * 2 - 25;
          z[k] = Math.floor(k / 25) * 2 - 25;
          phase[k] = k * 0.1;
        }
        set('pending', false);
        set('active', true);
        win.col('materialisedAt')[0] = t;
        return;
      }
      if (!flag('active')) return;
      const x = particles.col('x');
      const z = particles.col('z');
      for (let k = 0; k < count; k++) {
        const xv = x[k] ?? 0;
        const zv = z[k] ?? 0;
        if (xv > HALF_BOX) x[k] = xv - 2 * HALF_BOX;
        else if (xv < -HALF_BOX) x[k] = xv + 2 * HALF_BOX;
        if (zv > HALF_BOX) z[k] = zv - 2 * HALF_BOX;
        else if (zv < -HALF_BOX) z[k] = zv + 2 * HALF_BOX;
      }
    },
  });

  return {
    participant,
    particles,
    window: win,
    init() {
      win.alloc();
      for (let k = 0; k < count; k++) particles.alloc();
    },
    open() {
      if (flag('active')) return;
      set('pending', true);
      const o = win.col('opened');
      o[0] = (o[0] ?? 0) + 1;
    },
    close() {
      set('pending', false);
      set('active', false);
    },
    isActive: () => flag('active'),
    sampleX: (i: number) => (flag('active') ? (particles.col('x')[i % count] ?? 0) : 0),
    checkInvariants() {
      const out: string[] = [];
      if (flag('active') && flag('pending')) out.push('toy window both active and pending');
      const a = win.col('active')[0] ?? 0;
      const p = win.col('pending')[0] ?? 0;
      if (a > 1 || p > 1) out.push('toy window flags must be 0 or 1');
      const m = win.col('materialisedAt')[0] ?? 0;
      if (m % TICK !== 0) out.push(`toy particles materialised off-grid at ${m}`);
      return [...out, ...particles.checkInvariants(), ...win.checkInvariants()];
    },
  };
}
