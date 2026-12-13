/** Input generators for dmath accuracy and golden tests (shared by Vitest and Playwright). */
import { lcg } from './support/ulp.js';

export type Unary = 'sin' | 'cos' | 'tan' | 'exp' | 'log' | 'atan';
export type Binary = 'pow' | 'atan2';

const logUniform = (r: () => number, lo: number, hi: number) => 10 ** (lo + r() * (hi - lo));
const sign = (r: () => number) => (r() < 0.5 ? -1 : 1);

export function unaryInput(fn: Unary, r: () => number): number {
  const u = r();
  switch (fn) {
    case 'sin':
    case 'cos':
    case 'tan':
      if (u < 0.4) return (r() * 2 - 1) * 2 * Math.PI;
      if (u < 0.7) return sign(r) * logUniform(r, -10, 6);
      if (u < 0.8) return sign(r) * logUniform(r, 6, 300); // Payne–Hanek reduction
      return Math.floor(r() * 2e6 - 1e6) * (Math.PI / 2) + (r() * 2 - 1) * 1e-6; // near multiples of pi/2
    case 'exp':
      return u < 0.8 ? r() * 1455 - 745 : sign(r) * logUniform(r, -20, 0);
    case 'log':
      return u < 0.8 ? logUniform(r, -323, 308) : 1 + sign(r) * logUniform(r, -15, -1);
    case 'atan':
      return sign(r) * logUniform(r, -20, 70);
  }
}

export function binaryInput(fn: Binary, r: () => number): [number, number] {
  const u = r();
  if (fn === 'atan2') return [sign(r) * logUniform(r, -300, 300), sign(r) * logUniform(r, -300, 300)];
  if (u < 0.6) return [logUniform(r, -30, 30), r() * 60 - 30];
  if (u < 0.75) return [-logUniform(r, -10, 10), Math.round(r() * 60 - 30)]; // negative base, integer exponent
  if (u < 0.85) return [1 + sign(r) * logUniform(r, -12, -6), sign(r) * logUniform(r, 9, 12)]; // |1-x| tiny, |y| > 2^31
  if (u < 0.95) return [logUniform(r, -320, -308), r() * 2 - 1]; // subnormal base
  return [logUniform(r, -3, 3), sign(r) * logUniform(r, -20, 0)]; // exponent near 0
}

export const UNARY: readonly Unary[] = ['sin', 'cos', 'tan', 'exp', 'log', 'atan'];
export const BINARY: readonly Binary[] = ['pow', 'atan2'];

export const SPECIALS: readonly number[] = [
  0, -0, Infinity, -Infinity, Number.NaN, 1, -1, 0.5, -0.5, 2, -2, 3, 4, 10, Math.PI, -Math.PI, Math.PI / 2, Math.E,
  Number.MIN_VALUE, -Number.MIN_VALUE, 2.2250738585072014e-308, Number.MAX_VALUE, -Number.MAX_VALUE, 1e-300, 1e300,
  709.782712893384, 709.79, -745.1332191019411, -746, 1 + Number.EPSILON, 1 - Number.EPSILON / 2, 2 ** 31, 2 ** 53,
  2 ** 64, 2 ** 66, 0.6744, 7 / 16, 11 / 16, 19 / 16, 2.4375,
];

export function seededInputs(seed: number): () => number {
  return lcg(seed);
}
