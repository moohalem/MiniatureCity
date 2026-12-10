/**
 * Fixed-step accumulator: turns variable real frame time into a whole number
 * of fixed simulation steps, plus an interpolation factor for rendering.
 */
export class FixedStepClock {
  readonly step: number;
  maxStepsPerFrame: number;
  /** Real-time frame deltas above this are clamped (tab switches, breakpoints). */
  maxFrameDelta = 0.25;
  private acc = 0;
  private dropped = 0;

  constructor(hz: number, maxStepsPerFrame: number) {
    if (!(hz > 0)) throw new Error(`FixedStepClock: invalid rate ${hz}`);
    this.step = 1 / hz;
    this.maxStepsPerFrame = maxStepsPerFrame;
  }

  /**
   * @param realDt seconds of real time since the last frame
   * @param speed  simulation speed multiplier (0 = paused)
   * @returns number of fixed steps to run this frame
   */
  advance(realDt: number, speed: number): number {
    const dt = Math.min(Math.max(realDt, 0), this.maxFrameDelta) * Math.max(speed, 0);
    this.acc += dt;
    let n = Math.floor(this.acc / this.step);
    if (n > this.maxStepsPerFrame) {
      // Too far behind: run the budget and drop the backlog rather than spiralling.
      this.dropped += n - this.maxStepsPerFrame;
      n = this.maxStepsPerFrame;
      this.acc = 0;
    } else {
      this.acc -= n * this.step;
    }
    return n;
  }

  /** Fraction of a step accumulated but not yet simulated, in [0, 1). */
  get alpha(): number {
    return Math.min(this.acc / this.step, 0.999999);
  }

  /** Total steps dropped because the frame budget was exceeded. */
  get droppedSteps(): number {
    return this.dropped;
  }

  reset(): void {
    this.acc = 0;
  }
}

/** Rolling frame statistics for the HUD and adaptive resolution. */
export class FrameStats {
  private samples: number[] = [];
  private cpu: number[] = [];
  private readonly size: number;

  constructor(size = 90) {
    this.size = size;
  }

  push(frameMs: number, cpuMs: number): void {
    this.samples.push(frameMs);
    this.cpu.push(cpuMs);
    if (this.samples.length > this.size) this.samples.shift();
    if (this.cpu.length > this.size) this.cpu.shift();
  }

  get count(): number {
    return this.samples.length;
  }

  get avgFrameMs(): number {
    return avg(this.samples);
  }

  get avgCpuMs(): number {
    return avg(this.cpu);
  }

  get fps(): number {
    const a = this.avgFrameMs;
    return a > 0 ? 1000 / a : 0;
  }

  clear(): void {
    this.samples.length = 0;
    this.cpu.length = 0;
  }
}

function avg(a: number[]): number {
  if (a.length === 0) return 0;
  let s = 0;
  for (const v of a) s += v;
  return s / a.length;
}

/** Percentile summary of a sample window. */
export interface Percentiles {
  n: number;
  avg: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export function percentiles(values: readonly number[]): Percentiles {
  if (values.length === 0) return { n: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))] as number;
  return { n: s.length, avg: avg(s), p50: at(0.5), p95: at(0.95), p99: at(0.99), max: s[s.length - 1] as number };
}

/** Long ring buffer of named timings for benchmarking (frame, cpu, sim tick …). */
export class PerfRecorder {
  private readonly data = new Map<string, number[]>();
  constructor(private readonly size = 1800) {}

  push(name: string, v: number): void {
    let a = this.data.get(name);
    if (!a) this.data.set(name, (a = []));
    a.push(v);
    if (a.length > this.size) a.shift();
  }

  clear(): void {
    this.data.clear();
  }

  summary(): Record<string, Percentiles> {
    const out: Record<string, Percentiles> = {};
    for (const [k, v] of this.data) out[k] = percentiles(v);
    return out;
  }
}
