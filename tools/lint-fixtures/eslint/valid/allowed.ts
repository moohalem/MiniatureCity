// expect: clean
// Allowed in deterministic code: correctly rounded / exact Math functions, typed arrays, plain
// arithmetic. Proves the bans are not over-broad.
export function step(x: number, y: number): number {
  const d = Math.sqrt(x * x + y * y);
  return Math.floor(d) + Math.abs(Math.min(x, y)) + Math.max(Math.round(x), Math.trunc(y));
}
export const column = new Float64Array(16);
