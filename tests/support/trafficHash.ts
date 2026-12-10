/** FNV-1a hash of the traffic state (and the people), for golden comparisons across versions. */
import type { world } from './world';

type W = ReturnType<typeof world>;

const buf = new DataView(new ArrayBuffer(8));

export class Hasher {
  h = 0x811c9dc5;
  num(x: number): void {
    buf.setFloat64(0, x);
    for (let i = 0; i < 8; i++) {
      this.h ^= buf.getUint8(i);
      this.h = Math.imul(this.h, 0x01000193) >>> 0;
    }
  }
  str(s: string): void {
    for (let i = 0; i < s.length; i++) {
      this.h ^= s.charCodeAt(i);
      this.h = Math.imul(this.h, 0x01000193) >>> 0;
    }
  }
  hex(): string {
    return this.h.toString(16).padStart(8, '0');
  }
}

/** Every vehicle's route position, speed and pose. */
export function hashTraffic(w: W, into: Hasher): void {
  for (const v of w.tr.vehicles) {
    into.str(v.state);
    into.num(v.edge);
    into.num(v.s);
    into.num(v.v);
    into.num(v.lat);
    into.num(v.x);
    into.num(v.z);
    into.num(v.hx);
    into.num(v.hz);
    into.num(v.px);
    into.num(v.pz);
  }
}

export function hashPeople(w: W, into: Hasher): void {
  for (const p of w.ps.peds) {
    into.str(p.state);
    into.num(p.x);
    into.num(p.z);
  }
}

/**
 * Run a city for `hours` game hours from 06:00 on a Thursday (1800 ticks an hour), hashing the
 * traffic every 5 game minutes and the people at the end.
 */
export function goldenRun(make: () => W, hours: number): { traffic: string; people: string; rescues: number } {
  const w = make();
  const h = new Hasher();
  const n = Math.round(hours * 1800);
  for (let i = 1; i <= n; i++) {
    w.sim.step();
    if (i % 150 === 0) hashTraffic(w, h);
  }
  const hp = new Hasher();
  hashPeople(w, hp);
  return { traffic: h.hex(), people: hp.hex(), rescues: w.tr.stats.rescues };
}
