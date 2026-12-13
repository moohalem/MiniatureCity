/** Distance in units in the last place between two doubles (NaN == NaN; +0 and -0 are 1 apart only via ordering). */
const b = new BigInt64Array(1);
const f = new Float64Array(b.buffer);

function ordered(x: number): bigint {
  f[0] = x;
  const v = b[0] ?? 0n;
  return v < 0n ? -(v & 0x7fff_ffff_ffff_ffffn) : v;
}

export function ulpDistance(a: number, c: number): number {
  if (Number.isNaN(a) || Number.isNaN(c)) return Number.isNaN(a) && Number.isNaN(c) ? 0 : Infinity;
  if (Object.is(a, c)) return 0;
  const d = ordered(a) - ordered(c);
  return Number(d < 0n ? -d : d);
}

/** Exact bit pattern as 16 hex digits (for golden files). */
export function bitsHex(x: number): string {
  f[0] = x;
  return BigInt.asUintN(64, b[0] ?? 0n).toString(16).padStart(16, '0');
}

export function fromBitsHex(h: string): number {
  b[0] = BigInt.asIntN(64, BigInt(`0x${h}`));
  return f[0] ?? 0;
}

/** Small deterministic generator for test inputs (independent of the code under test). */
export function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const hi = s;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (hi * 2097152 + (s >>> 11)) / 9007199254740992; // 53 bits
  };
}
