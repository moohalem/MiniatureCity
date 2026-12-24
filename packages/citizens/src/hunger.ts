/**
 * How the level of a need changes. It is a whole number from 0 to `FULL`, and changes by a whole
 * number per millisecond, so every answer is exact.
 */

/** 100 percent. A rate is in billionths of it per millisecond. */
export const FULL = 1_000_000_000;
export const percent = (n: number): number => (n * FULL) / 100;

/** The ms until `level` first is at `limit` or past it. 0 if it is there already, `Infinity` if it moves away or stands still. */
export function timeUntil(level: number, rate: number, limit: number): number {
  if (level === limit) return 0;
  const time = (limit - level) / rate;
  return time > 0 ? Math.ceil(time) : Infinity;
}

/** The level after `ms`, kept between 0 and `FULL`. It multiplies only before a bound is reached, so the product stays small. */
export function levelAfter(level: number, rate: number, ms: number): number {
  const bound = rate > 0 ? FULL : 0;
  return ms >= timeUntil(level, rate, bound) ? bound : level + rate * ms;
}
