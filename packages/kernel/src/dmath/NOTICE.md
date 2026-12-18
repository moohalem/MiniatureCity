# dmath provenance

`trig.ts`, `exp-log.ts`, `atan.ts` and `words.ts` are TypeScript ports of FDLIBM routines as
distributed in FreeBSD msun / OpenLibm (`e_rem_pio2.c`, `k_rem_pio2.c`, `k_sin.c`, `k_cos.c`,
`k_tan.c`, `s_sin.c`, `s_cos.c`, `s_tan.c`, `e_exp.c`, `e_log.c`, `e_pow.c`, `s_atan.c`,
`e_atan2.c`, `s_scalbn.c`). The same algorithms back V8's `Math` functions, which is why results
usually match `Math.*` bit for bit; our guarantee is that *our* results are identical on every
engine, because only IEEE-754 basic operations and integer bit manipulation are used.

Changes from FDLIBM, all deliberate:

- `pow`, branch `|y| > 2^31` with `|1 - x| <= 2^-20`: FDLIBM's product `ivln2_h * t` is inexact,
  which costs up to ~550 ulp. `t` is split so that the high product is exact.
- `pow` follows ECMAScript rather than C99 for `pow(1, NaN)` and `pow(±1, ±Infinity)` (NaN).
- Every NaN result is the canonical quiet NaN `0x7ff8000000000000` (`index.ts`): the sign of a NaN made
  by an invalid operation depends on the CPU (x86-64 sets it, ARM64 does not).

The original notice, preserved as required:

> Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
>
> Developed at SunSoft, a Sun Microsystems, Inc. business.
> Permission to use, copy, modify, and distribute this software is freely granted, provided that
> this notice is preserved.
