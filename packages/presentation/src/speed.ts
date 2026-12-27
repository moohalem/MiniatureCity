/** What the speed check needs (PHASE_6_PLAN.md §7.2). Pure functions. */
import type { Point } from './geometry.js';
import type { Drawn } from './life.js';

/** As fast as people walk, in metres for each ms. */
const WALK = 0.0013;

/** `count` people in one place, at most `radius` metres around it, for the events of Phase 7. Each of them walks in a small circle. */
export function crowdAt(time: number, middle: Point, count: number, radius: number): Drawn[] {
  return Array.from({ length: count }, (_, id) => {
    const [far, around, circle] = [radius * Math.sqrt((id + 0.5) / count), id * 2.39996, 1 + (id % 5) * 0.3];
    const way = time * WALK;
    const turn = way / circle + id;
    return {
      kind: 'person',
      id,
      x: middle.x + far * Math.cos(around) + circle * Math.cos(turn),
      y: middle.y + far * Math.sin(around) + circle * Math.sin(turn),
      angle: turn + Math.PI / 2,
      way,
      steer: 0,
      pace: 1,
      umbrella: id % 2 === 0,
    };
  });
}

/** Half, 95%, 99% and the slowest of some times. */
export function summary(times: readonly number[]): { readonly half: number; readonly p95: number; readonly p99: number; readonly slowest: number } {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (part: number): number => sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0;
  return { half: at(0.5), p95: at(0.95), p99: at(0.99), slowest: at(1) };
}
