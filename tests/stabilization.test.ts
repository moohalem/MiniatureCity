/**
 * Regression tests for the Phase 1–5 audit (docs/audit-phase-1-to-5.md).
 * Each block names the finding it guards.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { cloneConfig } from '../src/core/Config';
import { FixedStepClock } from '../src/core/Clock';
import { Simulation } from '../src/simulation/Simulation';
import { Calendar, holidayOn } from '../src/simulation/Calendar';
import type { Pedestrian } from '../src/simulation/pedestrians/Pedestrian';
import { Materials } from '../src/renderer/Materials';
import { TrafficView } from '../src/renderer/TrafficView';
import { PedestrianView } from '../src/renderer/PedestrianView';
import { WeatherView } from '../src/renderer/WeatherView';
import { disposeInstances } from '../src/renderer/dispose';
import { check, world } from './support/world';

const MIN = 30 * 60; // fixed steps per game hour at the default 60× clock (30 Hz × 60 s)

describe('H1 · incidents reach the scene', () => {
  it('a dispatched call goes setup → active → teardown → ended, never "stood down"', () => {
    const w = world('miniature', 8, 1, 10, 1, 'clear', false);
    const seen = new Map<number, string[]>();
    // random calls are raised inside the traffic step, so the event system sees them before the vehicle pulls away
    for (const k of ['ambulance', 'police', 'fire'] as const) expect(w.tr.dispatch(k)).toBeTruthy();
    w.ev.step(w.sim.absHour, w.sim.environment.state);
    for (let i = 0; i < 3 * MIN; i++) {
      w.sim.step();
      for (const e of w.ev.events) {
        if (e.kind !== 'incident') continue;
        const list = seen.get(e.id) ?? [];
        if (list[list.length - 1] !== e.phase) list.push(e.phase);
        seen.set(e.id, list);
      }
    }
    const incidents = w.ev.events.filter((e) => e.kind === 'incident');
    expect(incidents.length).toBe(3);
    for (const e of incidents) {
      expect(e.note).not.toBe('stood down');
      expect(seen.get(e.id)).toEqual(['setup', 'active', 'teardown', 'ended']);
    }
  });
});

describe('H2 · group followers arrive with their leader', () => {
  it('no follower stands short of its goal for more than a minute once the leader has arrived', () => {
    const w = world('miniature', 8, 1, 7.5, 4, 'clear');
    const ps = w.sim.pedestrians!;
    const since = new Map<number, number>();
    let worst = 0;
    for (let i = 0; i < 8 * MIN; i++) {
      w.sim.step();
      if (i % 150) continue;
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
          const t0 = since.get(p.id) ?? i;
          since.set(p.id, t0);
          worst = Math.max(worst, (i - t0) / 30);
        } else since.delete(p.id);
      }
    }
    expect(worst).toBeLessThan(60);
  });
});

describe('M1 · event attendance stays true', () => {
  const attendance = (w: ReturnType<typeof world>) => {
    const ps = w.sim.pedestrians!;
    return w.ev.events.map((e) => [e.attendees, ps.peds.filter((p) => p.event === e.id).length]);
  };

  it('matches the people there after the clock is wound back during a concert', () => {
    const w = world('miniature', 8, 1, 18, 4, 'clear');
    for (let i = 0; i < 30 * 200; i++) w.sim.step();
    const concert = w.ev.events.find((e) => e.kind === 'concert')!;
    expect(concert.phase).toBe('active');
    expect(concert.attendees).toBeGreaterThan(10);
    w.sim.setHour(12); // before the concert's set-up: it goes back to scheduled
    for (const [have, real] of attendance(w)) expect(have).toBe(real);
    for (let i = 0; i < MIN; i++) {
      w.sim.step();
      if (i % 300 === 0) for (const [have, real] of attendance(w)) expect(have).toBe(real);
    }
    expect(check(w)).toEqual([]);
  });

  it('starts from zero when a new population is attached mid-event', () => {
    const w = world('miniature', 8, 1, 18, 4, 'clear');
    for (let i = 0; i < 30 * 200; i++) w.sim.step();
    expect(w.ev.events.find((e) => e.kind === 'concert')!.attendees).toBeGreaterThan(10);
    w.attach(0.5);
    for (const [have, real] of attendance(w)) expect(have).toBe(real);
    for (let i = 0; i < 30 * 120; i++) w.sim.step();
    expect(check(w)).toEqual([]);
  });
});

describe('M2 · views release their instance buffers', () => {
  const instances = (g: THREE.Object3D) => {
    const out: THREE.InstancedMesh[] = [];
    g.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) out.push(o as THREE.InstancedMesh);
    });
    return out;
  };

  it('disposeInstances fires dispose on every InstancedMesh in a group', () => {
    const g = new THREE.Group();
    const a = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 4);
    const inner = new THREE.Group();
    const b = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 4);
    inner.add(b);
    g.add(a, inner);
    let fired = 0;
    for (const m of [a, b]) m.addEventListener('dispose', () => fired++);
    disposeInstances(g);
    expect(fired).toBe(2);
  });

  it('traffic, pedestrian and weather views dispose all their InstancedMeshes', () => {
    const w = world('harbor', 4, 0.3, 12, 1, 'rain');
    const mats = new Materials();
    const views = [new TrafficView(w.tr, mats), new PedestrianView(w.ps, mats), new WeatherView(w.city, w.tr)];
    for (const v of views) {
      const list = instances(v.group);
      expect(list.length).toBeGreaterThan(0);
      let fired = 0;
      for (const m of list) m.addEventListener('dispose', () => fired++);
      v.dispose();
      expect(fired).toBe(list.length);
    }
  });
});

describe('L1 · emergency vehicles pass pulled-over cars cleanly', () => {
  it('no two vehicle bodies intersect on a lane with sirens about (240× clock)', () => {
    const w = world('alpha', 8, 1, 6, 5, 'clear');
    w.sim.time.timeScale = 240;
    const bad: string[] = [];
    for (let i = 0; i < 30 * 60 * 3; i++) {
      w.sim.step();
      if (i % 30 === 0) bad.push(...check(w).filter((s) => s.startsWith('overlap')));
    }
    expect(bad).toEqual([]);
  });
});

describe('N1 · a turning car is not starved by a stream of walkers', () => {
  it('people at the curb let a car through once it has waited 40 s on a green', () => {
    const w = world('miniature', 8, 1, 12, 1, 'clear');
    for (let i = 0; i < 30 * 60; i++) w.sim.step();
    const tr = w.tr as any;
    const ps = w.ps as any;
    // a car at the head of a signalised approach whose turn passes a crossing
    let found: { v: any; lane: any; cr: any; sc: any } | null = null;
    for (const v of w.tr.vehicles) {
      if (v.state !== 'driving' || v.granted >= 0 || v.edge < 0) continue;
      const lane = tr.net.edge(v.edge);
      if (lane.kind !== 'lane' || (tr.occ[v.edge] as number[])[0] !== v.id || lane.stopS - v.s > 3) continue;
      const sc = tr.signals[lane.node];
      const nx = tr.nextEdge(v);
      if (!sc || nx < 0) continue;
      const t = tr.net.edge(nx);
      const ids = [...(ps.net.crossingByInLane.get(t.inLane) ?? []), ...(ps.net.crossingByOutLane.get(t.outLane) ?? [])];
      const cr = ids.map((id: number) => ps.net.crossings[id]).find((c: any) => c.junction === lane.node && c.walkAxis === lane.axis);
      if (cr) {
        found = { v, lane, cr, sc };
        break;
      }
    }
    expect(found).not.toBeNull();
    const { v, lane, cr, sc } = found!;
    // the car's axis is green and the parallel walk is open
    sc.phase = lane.axis;
    sc.stage = 'green';
    sc.t = 1;
    sc.preempt = -1;
    ps.sirenNode[lane.node] = 0;
    v.wait = 10;
    expect(tr.starvedAt(lane.node, cr.inLanes, cr.outLanes)).toBe(false);
    v.wait = 45;
    expect(tr.starvedAt(lane.node, cr.inLanes, cr.outLanes)).toBe(true);
    expect(ps.canStart(cr)).toBe(2);
    // on red the car could not use the gap, so people are not held back
    sc.phase = lane.axis === 0 ? 1 : 0;
    expect(tr.starvedAt(lane.node, cr.inLanes, cr.outLanes)).toBe(false);
  });
});

describe('L2 · the holiday checkbox', () => {
  it('can declare an ordinary day over a seeded holiday', () => {
    const cal = new Calendar(7);
    const day = Array.from({ length: 200 }, (_, d) => d).find((d) => holidayOn(7, d, d % 7)) as number;
    expect(cal.kind(day, day % 7)).toBe('holiday');
    cal.declare(day, false);
    expect(cal.holiday(day, day % 7)).toBeNull();
    expect(cal.kind(day, day % 7)).toBe('weekday');
    expect(cal.isDeclared(day)).toBe(false);
    cal.declare(day, true, 'Back on');
    expect(cal.holiday(day, day % 7)).toBe('Back on');
    // the choice survives a new city (new calendar seed)
    const sim = new Simulation({ ...cloneConfig().sim, startHour: 9, startDayOfWeek: 0 });
    sim.calendar.declare(sim.time.day, false);
    sim.reseedEnvironment('another');
    expect(sim.holiday).toBeNull();
  });

  it('calling off a holiday packs up its festival but not a street festival', () => {
    const w = world('miniature', 8, 0.3, 10, 1, 'clear');
    const hol = w.ev.startNow('festival', w.sim.absHour)!;
    hol.holiday = true;
    for (let i = 0; i < MIN; i++) w.sim.step();
    expect(hol.phase).toBe('active');
    w.ev.callOffHoliday(w.sim.time.day, w.sim.absHour);
    expect(hol.phase).toBe('teardown');
    expect(hol.note).toBe('holiday called off');
    const street = w.ev.startNow('festival', w.sim.absHour)!;
    w.ev.callOffHoliday(w.sim.time.day, w.sim.absHour);
    expect(street.phase).toBe('scheduled');
  });
});

describe('5A · weather does not depend on speed or pause', () => {
  it('1× and 8× reach the same state; pause runs no steps', () => {
    const mk = () => {
      const s = new Simulation({ ...cloneConfig().sim, startHour: 6, startDayOfWeek: 1 });
      s.reseedEnvironment('miniature');
      return s;
    };
    const a = mk();
    const b = mk();
    const ca = new FixedStepClock(30, 16);
    const cb = new FixedStepClock(30, 16);
    let na = 0;
    let nb = 0;
    while (na < 20 * MIN) {
      const k = ca.advance(1 / 60, 1);
      for (let i = 0; i < k; i++) a.step();
      na += k;
    }
    while (nb < na) {
      const k = Math.min(cb.advance(1 / 60, 8), na - nb);
      for (let i = 0; i < k; i++) b.step();
      nb += k;
    }
    expect(b.environment.state).toEqual(a.environment.state);
    expect(ca.advance(5, 0)).toBe(0);
  });
});

describe('cross-system invariants', () => {
  it('hold over a busy day with incidents, events and buses (12 h, two cities)', () => {
    for (const [seed, n, pop] of [['miniature', 8, 1], ['harbor', 6, 2]] as const) {
      const w = world(seed, n, pop, 6, 4);
      const issues: string[] = [];
      for (let i = 0; i < 12 * MIN; i++) {
        w.sim.step();
        if (i % 600 === 0) issues.push(...check(w));
      }
      expect(issues).toEqual([]);
      expect(w.ps.stats.rescues).toBe(0);
      expect(w.tr.stats.rescues).toBe(0);
    }
  });
});
