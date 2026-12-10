/**
 * L3 (docs/audit-phase-1-to-5.md): people walking in a group keep their body space from everyone
 * else, at crowded curbs and around people standing still, while still arriving with their group.
 *
 * Each case runs three cities through the Friday morning rush (07:30–09:30, clear) at one population
 * level and watches every pair of unrelated people outdoors twice a game-second. A pair closer than
 * 0.3 m centre to centre (shoulders are about 0.44 m across) for 3 s or more is a persistent overlap.
 * Limits sit at about half of what 0.5.1 produced, so a regression shows while dense curbs at 300 %
 * (which still crowd past the curb's width, see the audit) do not make the test flaky.
 */
import { describe, expect, it } from 'vitest';
import type { Pedestrian } from '../src/simulation/pedestrians/Pedestrian';
import { world } from './support/world';

const SEEDS = [['miniature', 8], ['alpha', 8], ['harbor', 6]] as const;
const R = 0.3;
const SAMPLE = 15; // steps between samples: 0.5 s
const PERSIST = 6; // samples: 3 s

interface Run {
  /** persistent overlaps with a group follower and someone outside its group */
  follower: number;
  /** ... where the other person was standing still */
  followerStill: number;
  /** ... between members of two different groups */
  groupGroup: number;
  /** ... at a curb, both waiting to cross, one a follower */
  curbFollower: number;
  /** persistent overlaps between any two people waiting at a curb */
  curb: number;
  /** sideways turnarounds of 3 cm or more per minute of waiting at a curb */
  queueSway: number;
  strandedS: number;
  /** longest anyone stood still on the roadway (s) */
  roadStillS: number;
  arrivals: number;
  drops: number;
  pedRescues: number;
  trafficRescues: number;
}

function run(seed: string, n: number, pop: number): Run {
  const w = world(seed, n, pop, 7.5, 4, 'clear');
  const ps = w.ps;
  const P = ps as any;
  const r: Run = { follower: 0, followerStill: 0, groupGroup: 0, curbFollower: 0, curb: 0, queueSway: 0, strandedS: 0, roadStillS: 0, arrivals: 0, drops: 0, pedRescues: 0, trafficRescues: 0 };
  // a follower that does its part at the destination, or one cut loose from its group on the way
  const arrive = P.arriveMember.bind(ps);
  P.arriveMember = (p: Pedestrian, leader: Pedestrian) => {
    if (p !== leader && p.goal && !p.local) r.arrivals++;
    return arrive(p, leader);
  };
  const leave = P.leaveGroup.bind(ps);
  P.leaveGroup = (p: Pedestrian) => {
    if (p.slot > 0 && p.building < 0) r.drops++;
    return leave(p);
  };
  const streak = new Map<number, number>();
  const since = new Map<number, number>();
  const N = ps.peds.length;
  const ext = new Float64Array(N);
  const dir = new Int8Array(N);
  let swayN = 0;
  let waitSteps = 0;
  const still = new Float64Array(N);
  for (let i = 0; i < 2 * 1800; i++) {
    w.sim.step();
    for (const p of ps.peds) {
      if (p.onRoad && p.v < 0.05 && p.building < 0) r.roadStillS = Math.max(r.roadStillS, (still[p.id] = (still[p.id] as number) + 1 / 30));
      else still[p.id] = 0;
      if (p.state !== 'waiting' || p.building >= 0 || p.local) {
        dir[p.id] = 0;
        ext[p.id] = p.lat;
        continue;
      }
      waitSteps++;
      const d = p.lat - (ext[p.id] as number);
      const k = dir[p.id] as number;
      if (k === 0) {
        if (Math.abs(d) > 0.03) (dir[p.id] = d > 0 ? 1 : -1), (ext[p.id] = p.lat);
      } else if (d * k > 0) ext[p.id] = p.lat;
      else if (-d * k > 0.03) swayN++, (dir[p.id] = -k), (ext[p.id] = p.lat);
    }
    if (i % SAMPLE) continue;
    const out = ps.peds.filter((p) => p.building < 0 && p.ride < 0);
    const seen = new Set<number>();
    for (let a = 0; a < out.length; a++) {
      const p = out[a] as Pedestrian;
      for (let b = a + 1; b < out.length; b++) {
        const q = out[b] as Pedestrian;
        if (Math.abs(p.x - q.x) >= R || Math.abs(p.z - q.z) >= R || Math.hypot(p.x - q.x, p.z - q.z) >= R) continue;
        if (p.group >= 0 && p.group === q.group) continue;
        const key = Math.min(p.id, q.id) * N + Math.max(p.id, q.id);
        seen.add(key);
        const s = (streak.get(key) ?? 0) + 1;
        streak.set(key, s);
        if (s !== PERSIST) continue;
        const fp = p.group >= 0 && p.slot > 0;
        const fq = q.group >= 0 && q.slot > 0;
        const curb = p.state === 'waiting' && q.state === 'waiting';
        if (fp || fq) r.follower++;
        if ((fp && q.v < 0.05) || (fq && p.v < 0.05)) r.followerStill++;
        if (p.group >= 0 && q.group >= 0) r.groupGroup++;
        if (curb) r.curb++;
        if (curb && (fp || fq)) r.curbFollower++;
      }
    }
    for (const k of [...streak.keys()]) if (!seen.has(k)) streak.delete(k);
    // a follower standing short of its goal while the leader has already arrived (as in H2)
    for (const p of ps.peds) {
      if (p.group < 0 || p.slot === 0 || p.building >= 0 || p.local || p.path.length < 2) {
        since.delete(p.id);
        continue;
      }
      const g = ps.groups[p.group];
      const L = g ? (ps.peds[g.members[0] as number] as Pedestrian) : null;
      const done = !!L && (L.building >= 0 || L.path !== p.path || !!L.local || ['resting', 'socializing', 'shopping', 'attending'].includes(L.state));
      const total = p.cum[p.cum.length - 1] as number;
      if (done && p.v < 0.05 && p.progress < total - 0.05) {
        const t = since.get(p.id) ?? i;
        since.set(p.id, t);
        r.strandedS = Math.max(r.strandedS, (i - t) / 30);
      } else since.delete(p.id);
    }
  }
  r.queueSway = swayN / Math.max(1, waitSteps / 1800);
  r.pedRescues = ps.stats.rescues;
  r.trafficRescues = w.tr.stats.rescues;
  return r;
}

// limits per population level, summed over the three cities (0.5.1 gave, in order:
// follower 29/95/195, followerStill 18/44/109, groupGroup 4/20/28, curbFollower 18/44/100, curb 87/286/637)
const LIMITS = {
  1: { follower: 3, followerStill: 2, groupGroup: 2, curbFollower: 2, curb: 15 },
  2: { follower: 45, followerStill: 22, groupGroup: 10, curbFollower: 22, curb: 200 },
  3: { follower: 70, followerStill: 45, groupGroup: 14, curbFollower: 40, curb: 380 },
} as const;

describe('L3 · group members keep their space', () => {
  for (const pop of [1, 2, 3] as const) {
    it(`three cities at ${pop * 100} % population through the morning rush`, () => {
      const runs = SEEDS.map(([seed, n]) => ({ seed, ...run(seed, n, pop) }));
      const sum = (k: keyof (typeof LIMITS)[1]) => runs.reduce((a, r) => a + r[k], 0);
      const lim = LIMITS[pop];
      if (process.env.L3LOG) console.log('L3LOG', pop, JSON.stringify(Object.fromEntries((['follower', 'followerStill', 'groupGroup', 'curbFollower', 'curb'] as const).map((k) => [k, sum(k)]))), JSON.stringify(runs.map((r) => [r.seed, +r.queueSway.toFixed(1), r.strandedS, +r.roadStillS.toFixed(1), r.arrivals, r.drops])));
      // followers clear of people outside their group, moving or still, at the curb and between groups
      expect(sum('follower'), 'followers overlapping unrelated people').toBeLessThanOrEqual(lim.follower);
      expect(sum('followerStill'), 'followers overlapping people standing still').toBeLessThanOrEqual(lim.followerStill);
      expect(sum('groupGroup'), 'members of different groups overlapping').toBeLessThanOrEqual(lim.groupGroup);
      expect(sum('curbFollower'), 'followers overlapping others at a crowded curb').toBeLessThanOrEqual(lim.curbFollower);
      expect(sum('curb'), 'people waiting at a curb overlapping').toBeLessThanOrEqual(lim.curb);
      for (const r of runs) {
        // a queue at the curb stands: no more than an occasional shuffle
        expect(r.queueSway, `${r.seed}: sway in the curb queue`).toBeLessThan(40);
        // groups stay together and get where they were going
        expect(r.arrivals, `${r.seed}: followers arriving`).toBeGreaterThan(0);
        expect(r.drops, `${r.seed}: followers cut loose on the way`).toBe(0);
        expect(r.strandedS, `${r.seed}: longest stranded follower (s)`).toBeLessThan(60);
        // a queue never backs up onto the crossing: nobody stands in the road
        expect(r.roadStillS, `${r.seed}: longest stop on the roadway (s)`).toBeLessThan(5);
        // nobody needs the watchdog
        expect(r.pedRescues, `${r.seed}: pedestrian rescues`).toBe(0);
        expect(r.trafficRescues, `${r.seed}: traffic rescues`).toBe(0);
      }
    }, 300000);
  }

  it('is deterministic: the same seed walks everyone to the same place', () => {
    const snap = () => {
      const w = world('alpha', 8, 2, 7.5, 4, 'clear');
      for (let i = 0; i < 1200; i++) w.sim.step();
      return w.ps.peds.map((p) => `${p.id}:${p.state}:${p.x.toFixed(4)},${p.z.toFixed(4)},${p.lat.toFixed(4)}`).join('|');
    };
    expect(snap()).toBe(snap());
  }, 120000);
});
