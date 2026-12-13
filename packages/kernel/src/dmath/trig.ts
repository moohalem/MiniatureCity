/**
 * Deterministic sin, cos, tan (ports of FDLIBM k_sin.c, k_cos.c, k_tan.c, e_rem_pio2.c,
 * k_rem_pio2.c, s_sin.c, s_cos.c, s_tan.c; see NOTICE.md). Full double range, including
 * Payne–Hanek reduction for huge arguments.
 */
import { fromWords, hi, lo, scalbn, withLow } from './words.js';

// ---- kernels on [-pi/4, pi/4] -------------------------------------------------------------

const S1 = -1.66666666666666324348e-1;
const S2 = 8.33333333332248946124e-3;
const S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6;
const S5 = -2.50507602534068634195e-8;
const S6 = 1.58969099521155010221e-10;

function kSin(x: number, y: number, iy: number): number {
  const z = x * x;
  const w = z * z;
  const r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6);
  const v = z * x;
  if (iy === 0) return x + v * (S1 + z * r);
  return x - ((z * (0.5 * y - v * r) - y) - v * S1);
}

const C1 = 4.16666666666666019037e-2;
const C2 = -1.38888888888741095749e-3;
const C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7;
const C5 = 2.08757232129817482790e-9;
const C6 = -1.13596475577881948265e-11;

function kCos(x: number, y: number): number {
  const z = x * x;
  let w = z * z;
  const r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6));
  const hz = 0.5 * z;
  w = 1.0 - hz;
  return w + (((1.0 - w) - hz) + (z * r - x * y));
}

const T = [
  3.33333333333334091986e-1, 1.33333333333201242699e-1, 5.39682539762260521377e-2,
  2.18694882948595424599e-2, 8.86323982359930005737e-3, 3.59207910759131235356e-3,
  1.45620945432529025516e-3, 5.88041240820264096874e-4, 2.46463134818469906812e-4,
  7.81794442939557092300e-5, 7.14072491382608190305e-5, -1.85586374855275456654e-5,
  2.59073051863633712884e-5,
] as const;
const PIO4 = 7.85398163397448278999e-1;
const PIO4LO = 3.06161699786838301793e-17;

function kTan(x: number, y: number, iy: number): number {
  const hx = hi(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x3fe59428) {
    // |x| >= 0.6744
    if (hx < 0) {
      x = -x;
      y = -y;
    }
    const z0 = PIO4 - x;
    const w0 = PIO4LO - y;
    x = z0 + w0;
    y = 0.0;
  }
  let z = x * x;
  let w = z * z;
  let r = T[1] + w * (T[3] + w * (T[5] + w * (T[7] + w * (T[9] + w * T[11]))));
  let v = z * (T[2] + w * (T[4] + w * (T[6] + w * (T[8] + w * (T[10] + w * T[12])))));
  let s = z * x;
  r = y + z * (s * (r + v) + y);
  r += T[0] * s;
  w = x + r;
  if (ix >= 0x3fe59428) {
    v = iy;
    return (1 - ((hx >> 30) & 2)) * (v - 2.0 * (x - ((w * w) / (w + v) - r)));
  }
  if (iy === 1) return w;
  // compute -1.0 / (x + r) accurately
  z = withLow(w, 0);
  v = r - (z - x);
  const a = -1.0 / w;
  const t = withLow(a, 0);
  s = 1.0 + t * z;
  return t + a * (s + t * v);
}

// ---- argument reduction ------------------------------------------------------------------

/** 24-bit chunks of 2/pi (enough for double precision). */
const IPIO2 = [
  0xa2f983, 0x6e4e44, 0x1529fc, 0x2757d1, 0xf534dd, 0xc0db62, 0x95993c, 0x439041, 0xfe5163,
  0xabdebb, 0xc561b7, 0x246e3a, 0x424dd2, 0xe00649, 0x2eea09, 0xd1921c, 0xfe1deb, 0x1cb129,
  0xa73ee8, 0x8235f5, 0x2ebb44, 0x84e99c, 0x7026b4, 0x5f7e41, 0x3991d6, 0x398353, 0x39f49c,
  0x845f8b, 0xbdf928, 0x3b1ff8, 0x97ffde, 0x05980f, 0xef2f11, 0x8b5a0a, 0x6d1f6d, 0x367ecf,
  0x27cb09, 0xb74f46, 0x3f669e, 0x5fea2d, 0x7527ba, 0xc7ebe5, 0xf17b3d, 0x0739f7, 0x8a5292,
  0xea6bfb, 0x5fb11f, 0x8d5d08, 0x560330, 0x46fc7b, 0x6babf0, 0xcfbc20, 0x9af436, 0x1da9e3,
  0x91615e, 0xe61b08, 0x659985, 0x5f14a0, 0x68408d, 0xffd880, 0x4d7327, 0x310606, 0x1556ca,
  0x73a8c9, 0x60e27b, 0xc08c6b,
] as const;

const PIO2 = [
  1.57079625129699707031e0, 7.54978941586159635335e-8, 5.39030252995776476554e-15,
  3.28200341580791294123e-22, 1.27065575308067607349e-29, 1.22933308981111328932e-36,
  2.73370053816464559624e-44, 2.16741683877804819444e-51,
] as const;

const two24 = 1.67772160000000000000e7;
const twon24 = 5.96046447753906250000e-8;

const at = (a: ArrayLike<number>, i: number): number => a[i] ?? 0;

/** Payne–Hanek reduction for double precision (k_rem_pio2.c with prec = 1, jk = 4). */
function kRemPio2(x: number[], y: [number, number], e0: number, nx: number): number {
  const jk = 4;
  const jp = jk;
  const jx = nx - 1;
  let jv = Math.trunc((e0 - 3) / 24);
  if (jv < 0) jv = 0;
  let q0 = e0 - 24 * (jv + 1);
  const f: number[] = [];
  const q: number[] = [];
  const iq: number[] = [];
  const fq: number[] = [];

  let j = jv - jx;
  const m = jx + jk;
  for (let i = 0; i <= m; i++, j++) f[i] = j < 0 ? 0 : at(IPIO2, j);
  for (let i = 0; i <= jk; i++) {
    let fw = 0.0;
    for (j = 0; j <= jx; j++) fw += at(x, j) * at(f, jx + i - j);
    q[i] = fw;
  }
  let jz = jk;
  let z: number;
  let n: number;
  let ih: number;
  for (;;) {
    // distill q[] into iq[] reversingly
    let i = 0;
    z = at(q, jz);
    for (j = jz; j > 0; i++, j--) {
      const fw = Math.trunc(twon24 * z) | 0;
      iq[i] = Math.trunc(z - two24 * fw) | 0;
      z = at(q, j - 1) + fw;
    }
    z = scalbn(z, q0);
    z -= 8.0 * Math.floor(z * 0.125);
    n = Math.trunc(z) | 0;
    z -= n;
    ih = 0;
    if (q0 > 0) {
      const t = at(iq, jz - 1) >> (24 - q0);
      n += t;
      iq[jz - 1] = at(iq, jz - 1) - (t << (24 - q0));
      ih = at(iq, jz - 1) >> (23 - q0);
    } else if (q0 === 0) ih = at(iq, jz - 1) >> 23;
    else if (z >= 0.5) ih = 2;

    if (ih > 0) {
      n += 1;
      let carry = 0;
      for (i = 0; i < jz; i++) {
        const v = at(iq, i);
        if (carry === 0) {
          if (v !== 0) {
            carry = 1;
            iq[i] = 0x1000000 - v;
          }
        } else iq[i] = 0xffffff - v;
      }
      if (q0 > 0) {
        if (q0 === 1) iq[jz - 1] = at(iq, jz - 1) & 0x7fffff;
        else if (q0 === 2) iq[jz - 1] = at(iq, jz - 1) & 0x3fffff;
      }
      if (ih === 2) {
        z = 1.0 - z;
        if (carry !== 0) z -= scalbn(1.0, q0);
      }
    }
    // check if recomputation is needed
    if (z === 0) {
      let acc = 0;
      for (i = jz - 1; i >= jk; i--) acc |= at(iq, i);
      if (acc === 0) {
        let k = 1;
        while (at(iq, jk - k) === 0) k++;
        for (i = jz + 1; i <= jz + k; i++) {
          f[jx + i] = at(IPIO2, jv + i);
          let fw = 0.0;
          for (j = 0; j <= jx; j++) fw += at(x, j) * at(f, jx + i - j);
          q[i] = fw;
        }
        jz += k;
        continue;
      }
    }
    break;
  }

  // chop off zero terms
  if (z === 0.0) {
    jz -= 1;
    q0 -= 24;
    while (at(iq, jz) === 0) {
      jz--;
      q0 -= 24;
    }
  } else {
    z = scalbn(z, -q0);
    if (z >= two24) {
      const fw = Math.trunc(twon24 * z) | 0;
      iq[jz] = Math.trunc(z - two24 * fw) | 0;
      jz += 1;
      q0 += 24;
      iq[jz] = fw;
    } else iq[jz] = Math.trunc(z) | 0;
  }

  let fw = scalbn(1.0, q0);
  for (let i = jz; i >= 0; i--) {
    q[i] = fw * at(iq, i);
    fw *= twon24;
  }
  for (let i = jz; i >= 0; i--) {
    fw = 0.0;
    for (let k = 0; k <= jp && k <= jz - i; k++) fw += at(PIO2, k) * at(q, i + k);
    fq[jz - i] = fw;
  }
  fw = 0.0;
  for (let i = jz; i >= 0; i--) fw += at(fq, i);
  y[0] = ih === 0 ? fw : -fw;
  fw = at(fq, 0) - fw;
  for (let i = 1; i <= jz; i++) fw += at(fq, i);
  y[1] = ih === 0 ? fw : -fw;
  return n & 7;
}

const invpio2 = 6.36619772367581382433e-1;
const pio2_1 = 1.57079632673412561417e0;
const pio2_1t = 6.07710050650619224932e-11;
const pio2_2 = 6.07710050630396597660e-11;
const pio2_2t = 2.02226624879595063154e-21;
const pio2_3 = 2.02226624871116645580e-21;
const pio2_3t = 8.47842766036889956997e-32;
const RINT = 6755399441055744.0; // 0x1.8p52

/**
 * Reduces x to y[0] + y[1] in [-pi/4, pi/4] and returns n with x ≈ n·pi/2 + y (e_rem_pio2.c).
 * The caller handles |x| <= pi/4 and non-finite x.
 */
function remPio2(x: number, y: [number, number]): number {
  const hx = hi(x);
  const ix = hx & 0x7fffffff;

  // The C original jumps ("goto medium") to the medium case near multiples of pi/2, where the
  // one-step reduction would cancel badly.
  let medium = false;
  if (ix <= 0x400f6a7a) {
    // |x| ~<= 5pi/4
    if ((ix & 0xfffff) === 0x921fb) medium = true; // |x| ~= pi/2 or pi
    else return smallReduce(x, hx, ix <= 0x4002d97c ? 1 : 2, y);
  } else if (ix <= 0x401c463b) {
    // |x| ~<= 9pi/4
    if (ix <= 0x4015fdbc) {
      if (ix === 0x4012d97c) medium = true; // |x| ~= 3pi/2
      else return smallReduce(x, hx, 3, y);
    } else if (ix === 0x401921fb) medium = true; // |x| ~= 2pi
    else return smallReduce(x, hx, 4, y);
  }
  if (medium || ix < 0x413921fb) {
    // medium: |x| ~< 2^20 (pi/2)
    const fn = x * invpio2 + RINT - RINT;
    const n = fn | 0;
    let r = x - fn * pio2_1;
    let w = fn * pio2_1t;
    const j = ix >> 20;
    y[0] = r - w;
    let i = j - ((hi(y[0]) >> 20) & 0x7ff);
    if (i > 16) {
      let t = r;
      w = fn * pio2_2;
      r = t - w;
      w = fn * pio2_2t - ((t - r) - w);
      y[0] = r - w;
      i = j - ((hi(y[0]) >> 20) & 0x7ff);
      if (i > 49) {
        t = r;
        w = fn * pio2_3;
        r = t - w;
        w = fn * pio2_3t - ((t - r) - w);
        y[0] = r - w;
      }
    }
    y[1] = r - y[0] - w;
    return n;
  }
  // large arguments
  const low = lo(x);
  const e0 = (ix >> 20) - 1046;
  let z = fromWords(ix - (e0 << 20), low);
  const tx: number[] = [0, 0, 0];
  for (let i = 0; i < 2; i++) {
    tx[i] = Math.trunc(z) | 0;
    z = (z - at(tx, i)) * two24;
  }
  tx[2] = z;
  let nx = 3;
  while (at(tx, nx - 1) === 0) nx--;
  const ty: [number, number] = [0, 0];
  const n = kRemPio2(tx, ty, e0, nx);
  if (hx < 0) {
    y[0] = -ty[0];
    y[1] = -ty[1];
    return -n;
  }
  y[0] = ty[0];
  y[1] = ty[1];
  return n;
}

function smallReduce(x: number, hx: number, k: number, y: [number, number]): number {
  if (hx > 0) {
    const z = x - k * pio2_1;
    y[0] = z - k * pio2_1t;
    y[1] = z - y[0] - k * pio2_1t;
    return k;
  }
  const z = x + k * pio2_1;
  y[0] = z + k * pio2_1t;
  y[1] = z - y[0] + k * pio2_1t;
  return -k;
}

// ---- public functions --------------------------------------------------------------------

const yy: [number, number] = [0, 0];

export function sin(x: number): number {
  const ix = hi(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    if (ix < 0x3e500000) return x; // |x| < 2^-26
    return kSin(x, 0.0, 0);
  }
  if (ix >= 0x7ff00000) return x - x; // NaN or Inf
  const n = remPio2(x, yy);
  switch (n & 3) {
    case 0:
      return kSin(yy[0], yy[1], 1);
    case 1:
      return kCos(yy[0], yy[1]);
    case 2:
      return -kSin(yy[0], yy[1], 1);
    default:
      return -kCos(yy[0], yy[1]);
  }
}

export function cos(x: number): number {
  const ix = hi(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    if (ix < 0x3e46a09e) return 1.0; // |x| < 2^-27 sqrt(2)
    return kCos(x, 0.0);
  }
  if (ix >= 0x7ff00000) return x - x;
  const n = remPio2(x, yy);
  switch (n & 3) {
    case 0:
      return kCos(yy[0], yy[1]);
    case 1:
      return -kSin(yy[0], yy[1], 1);
    case 2:
      return -kCos(yy[0], yy[1]);
    default:
      return kSin(yy[0], yy[1], 1);
  }
}

export function tan(x: number): number {
  const ix = hi(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    if (ix < 0x3e400000) return x; // |x| < 2^-27
    return kTan(x, 0.0, 1);
  }
  if (ix >= 0x7ff00000) return x - x;
  const n = remPio2(x, yy);
  return kTan(yy[0], yy[1], 1 - ((n & 1) << 1));
}
