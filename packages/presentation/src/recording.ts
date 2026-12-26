/** Real movements that were recorded, as test data for the view until step 5 (PHASE_6_PLAN.md §9). Pure functions. */
import type { Point } from './geometry.js';

/** Where somebody is, or a car, a bus or a train. */
export interface StandIn extends Point {
  readonly kind: 'person' | 'car' | 'bus' | 'train';
  readonly angle: number;
}

export interface Recording {
  /** In ms. */
  readonly length: number;
  /** `line` is x, y, time, and again: a straight line at an even speed between two points. */
  readonly moves: readonly { readonly kind: string; readonly line: readonly number[] }[];
}

/** Who is on the way at a moment, and where. After its end, the recording begins again. */
export function standInsAt({ length, moves }: Recording, time: number): StandIn[] {
  const now = time % length;
  return moves.flatMap(({ kind, line }) => {
    if (now < line[2]! || now > line.at(-1)!) return [];
    let i = 0;
    while (line[i + 5]! < now) i += 3;
    const [x0, y0, t0, x1, y1, t1] = line.slice(i, i + 6) as [number, number, number, number, number, number];
    const part = (now - t0) / (t1 - t0);
    return [{ kind: kind as StandIn['kind'], x: x0 + (x1 - x0) * part, y: y0 + (y1 - y0) * part, angle: Math.atan2(y1 - y0, x1 - x0) }];
  });
}

/** The recorded people as a crowd of `count` in one place, `radius` metres around it. Each of them moves as recorded, a few metres back and forth. */
export function crowdAt(recording: Recording, time: number, middle: Point, count: number, radius: number): StandIn[] {
  const people = recording.moves.filter(({ kind }) => kind === 'person');
  return Array.from({ length: count }, (_, i) => {
    const { line } = people[i % people.length]!;
    const [begin, end] = [line[2]!, line.at(-1)!];
    // There and back, so that nobody jumps.
    const at = (time + i * 7919) % (2 * (end - begin));
    const [who] = standInsAt({ length: Infinity, moves: [{ kind: 'person', line }] }, begin + (at < end - begin ? at : 2 * (end - begin) - at));
    const [far, angle] = [radius * Math.sqrt((i + 0.5) / count), i * 2.39996];
    const near = (d: number): number => 6 * Math.sin(d / 6);
    return { ...who!, x: middle.x + far * Math.cos(angle) + near(who!.x - line[0]!), y: middle.y + far * Math.sin(angle) + near(who!.y - line[1]!) };
  });
}

/** Half, 95%, 99% and the slowest of some times. */
export function summary(times: readonly number[]): { readonly half: number; readonly p95: number; readonly p99: number; readonly slowest: number } {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (part: number): number => sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0;
  return { half: at(0.5), p95: at(0.95), p99: at(0.99), slowest: at(1) };
}
