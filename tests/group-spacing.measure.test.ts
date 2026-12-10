/* L3 measurement (docs/audit-phase-1-to-5.md, Part 3): close and persistent pedestrian overlaps, cohesion and completion over 14 h. Run with L3OUT=out.json npx vitest run tests/group-spacing.measure.test.ts */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { world } from './support/world';
import type { Pedestrian } from '../src/simulation/pedestrians/Pedestrian';

it.skipIf(!process.env.L3OUT)('L3 overlap measurement', () => {
  const runs: unknown[] = [];
  const R = 0.3;
  for (const [seed, n] of [['miniature', 8], ['alpha', 8], ['harbor', 6]] as const) {
    for (const pop of [1, 2, 3]) {
      const w = world(seed, n, pop, 7, 4, 'clear');
      const ps = w.ps;
      const runLen = 30 * 60 * 14;
      let samples = 0, closeAll = 0, closeUnrelated = 0, closeFollower = 0, worst = 0;
      const streak = new Map<string, number>();
      let persistent = 0, persistentFollower = 0, longest = 0;
      let ghosts = 0;
      const prevGhost = new Float64Array(ps.peds.length);
      const prevLat = new Float64Array(ps.peds.length);
      const lastDir = new Int8Array(ps.peds.length);
      let reversals = 0, walkerSteps = 0, cohSum = 0, cohN = 0, cohMax = 0;
      const since = new Map<number, number>();
      let stranded = 0;
      // group completion: followers that do their part at the destination vs. followers dropped from their group
      const P = ps as any;
      let followerArrivals = 0, followerDrops = 0, rescues0 = 0;
      const arrive = P.arriveMember.bind(ps);
      P.arriveMember = (p: Pedestrian, leader: Pedestrian) => { if (p !== leader && p.goal && !p.local) followerArrivals++; return arrive(p, leader); };
      const leave = P.leaveGroup.bind(ps);
      P.leaveGroup = (p: Pedestrian) => { if (p.slot > 0 && p.building < 0) followerDrops++; return leave(p); };
      void rescues0;
      const t0 = performance.now();
      for (let i = 0; i < runLen; i++) {
        w.sim.step();
        for (const p of ps.peds) {
          if (p.ghost > 2.4 && prevGhost[p.id]! <= 0) ghosts++;
          prevGhost[p.id] = p.ghost;
          // sideways jitter: direction reversals of the lateral motion (> 2 mm per step) while on a path
          if (p.building < 0 && p.ride < 0 && !p.local && p.path.length >= 2) {
            const dl = p.lat - prevLat[p.id]!;
            const dir = dl > 0.002 ? 1 : dl < -0.002 ? -1 : 0;
            if (dir !== 0 && lastDir[p.id] !== 0 && dir !== lastDir[p.id]) reversals++;
            if (dir !== 0) lastDir[p.id] = dir;
            walkerSteps++;
          } else lastDir[p.id] = 0;
          prevLat[p.id] = p.lat;
        }
        if (i % 150) continue;
        samples++;
        const outs = ps.peds.filter((p) => p.building < 0 && p.ride < 0);
        const grid = new Map<number, Pedestrian[]>();
        const key = (x: number, z: number) => (Math.floor(x) + 2000) * 4096 + (Math.floor(z) + 2000);
        for (const p of outs) { const k = key(p.x, p.z); let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(p); }
        let now = 0;
        const seen = new Set<string>();
        for (const p of outs) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const q of grid.get(key(p.x + dx, p.z + dz)) ?? []) {
          if (q.id <= p.id || Math.hypot(q.x - p.x, q.z - p.z) >= R) continue;
          closeAll++; now++;
          const related = p.group >= 0 && p.group === q.group;
          if (related) continue;
          closeUnrelated++;
          const fol = (p.group >= 0 && p.slot > 0) || (q.group >= 0 && q.slot > 0);
          if (fol) closeFollower++;
          const pk = `${p.id}-${q.id}`;
          seen.add(pk);
          const s = (streak.get(pk) ?? 0) + 1;
          streak.set(pk, s);
          if (s === 6) { persistent++; if (fol) persistentFollower++; }
          longest = Math.max(longest, s * 5);
        }
        for (const k of [...streak.keys()]) if (!seen.has(k)) streak.delete(k);
        worst = Math.max(worst, now);
        // stranded followers (> 60 s short of goal with the leader done)
        for (const p of ps.peds) {
          if (p.group < 0 || p.slot === 0 || p.building >= 0 || p.local || p.path.length < 2) { since.delete(p.id); continue; }
          const g = ps.groups[p.group];
          const L = g ? (ps.peds[g.members[0] as number] as Pedestrian) : null;
          const done = !!L && (L.building >= 0 || L.path !== p.path || !!L.local || ['resting', 'socializing', 'shopping', 'attending'].includes(L.state));
          const total = p.cum[p.cum.length - 1] as number;
          if (done && p.v < 0.05 && p.progress < total - 0.05) { const t = since.get(p.id) ?? i; since.set(p.id, t); stranded = Math.max(stranded, (i - t) / 30); } else since.delete(p.id);
          // cohesion: how far a follower is from its leader while both walk the same route
          if (L && !done && L.path === p.path) { const dd = Math.hypot(L.x - p.x, L.z - p.z); cohSum += dd; cohN++; cohMax = Math.max(cohMax, dd); }
        }
      }
      const ms = (performance.now() - t0) / runLen;
      runs.push({ seed, blocks: n, population: pop, samples, outdoorsAtEnd: ps.stats.outdoors, closePairsPerSample: +(closeAll / samples).toFixed(1), unrelatedPerSample: +(closeUnrelated / samples).toFixed(1), followerInvolvedPerSample: +(closeFollower / samples).toFixed(1), worstSample: worst, persistentPairs30s: persistent, persistentWithFollower: persistentFollower, longestPairS: longest, ghostFirings: ghosts, strandedMaxS: Math.round(stranded), lateralReversalsPerWalkerMin: +(reversals / Math.max(1, walkerSteps / (30 * 60))).toFixed(3), followerLeaderMeanM: +(cohSum / Math.max(1, cohN)).toFixed(2), followerLeaderMaxM: +cohMax.toFixed(1), followerArrivals, followerDrops, groupCompletion: +(followerArrivals / Math.max(1, followerArrivals + followerDrops)).toFixed(4), pedRescues: ps.stats.rescues, trafficRescues: w.tr.stats.rescues, trips: ps.stats.tripsCompleted, wallMsPerStep: +ms.toFixed(3), pedMsAvg: +(w.sim.pedestrianMs / runLen).toFixed(3) });
      console.log(JSON.stringify(runs[runs.length - 1]));
    }
  }
  writeFileSync(process.env.L3OUT!, JSON.stringify({ date: new Date().toISOString(), window: 'Friday 07:00–21:00, clear', threshold_m: R, runs }, null, 2));
}, 3600000);
