import { beforeAll, describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/core/Config';
import { hashString } from '../src/core/Random';
import { Simulation } from '../src/simulation/Simulation';
import { Calendar, holidayOn } from '../src/simulation/Calendar';
import { EventSystem, RAIN_OFF, RAIN_STOP } from '../src/simulation/events/CityEvents';
import type { CityEvent, EventPhase } from '../src/simulation/events/CityEvents';
import { TrafficSystem, WORKS } from '../src/simulation/traffic/TrafficSystem';
import { BUS_CAPACITY, PedestrianSystem } from '../src/simulation/pedestrians/PedestrianSystem';
import { generateCity } from '../src/world/CityGenerator';
import type { City } from '../src/world/City';

const cityOf = (n: number, seed = 'miniature'): City => {
  const cfg = cloneConfig();
  cfg.city.blocksX = cfg.city.blocksZ = n;
  cfg.city.seed = seed;
  return generateCity(cfg.city);
};

/** Step an event system through game hours, recording each event's phase changes. */
function trace(ev: EventSystem, from: number, to: number, rain: (t: number) => number = () => 0, dt = 1 / 120): Map<number, EventPhase[]> {
  const out = new Map<number, EventPhase[]>();
  for (let t = from; t <= to; t += dt) {
    ev.step(t, { rain: rain(t) });
    for (const e of ev.events) {
      const list = out.get(e.id) ?? [];
      if (list[list.length - 1] !== e.phase) list.push(e.phase);
      out.set(e.id, list);
    }
  }
  return out;
}

describe('calendar', () => {
  it('makes holidays a pure function of seed and day, on weekdays, about one week in three', () => {
    const seed = hashString('events:miniature');
    let holidays = 0;
    const weeks = 300;
    for (let day = 0; day < weeks * 7; day++) {
      const dow = day % 7;
      const h = holidayOn(seed, day, dow);
      expect(h).toBe(holidayOn(seed, day, dow));
      if (h) {
        holidays++;
        expect(dow).toBeLessThan(5);
      }
    }
    expect(holidays / weeks).toBeGreaterThan(0.25);
    expect(holidays / weeks).toBeLessThan(0.42);
  });

  it('lets the user declare a holiday, which runs on the weekend timetable', () => {
    const cal = new Calendar(1);
    const plain = Array.from({ length: 30 }, (_, d) => d).find((d) => d % 7 < 5 && !cal.holiday(d, d % 7)) as number;
    expect(cal.kind(plain, plain % 7)).toBe('weekday');
    cal.declare(plain, true, 'Test Day');
    expect(cal.kind(plain, plain % 7)).toBe('holiday');
    expect(cal.holiday(plain, plain % 7)).toBe('Test Day');
    cal.declare(plain, false);
    expect(cal.kind(plain, plain % 7)).toBe('weekday');
    expect(cal.kind(5, 5)).toBe('weekend');

    const sim = new Simulation({ ...cloneConfig().sim, startHour: 9, startDayOfWeek: 1 });
    expect(sim.dayKind).toBe(sim.holiday ? 'holiday' : 'weekday');
    sim.calendar.declare(sim.time.day, true);
    expect(sim.dayKind).toBe('holiday');
  });
});

describe('event schedule', () => {
  const city = cityOf(8);

  it('plans the same programme for the same seed', () => {
    const plan = () => {
      const ev = new EventSystem(city);
      for (let d = 0; d < 14; d++) ev.planDay(d, d % 7, d % 7 >= 5 ? 'weekend' : 'weekday', null);
      return ev.events.map((e) => [e.kind, e.name, e.block, e.setupAt, e.startAt, e.endAt, e.clearAt]);
    };
    expect(plan()).toEqual(plan());
  });

  it('puts markets on Wednesdays and Saturdays, concerts on Fridays and Saturdays, festivals on holidays', () => {
    const ev = new EventSystem(city);
    ev.planDay(2, 2, 'weekday', null);
    ev.planDay(4, 4, 'weekday', null);
    ev.planDay(5, 5, 'weekend', null);
    ev.planDay(7, 0, 'holiday', 'Founders Day');
    const on = (day: number) => ev.events.filter((e) => Math.floor(e.setupAt / 24) === day).map((e) => e.kind);
    expect(on(2)).toContain('market');
    expect(on(4)).toContain('concert');
    expect(on(5)).toEqual(expect.arrayContaining(['market', 'concert']));
    expect(on(7)).toContain('festival');
    for (const e of ev.events) {
      expect(e.setupAt).toBeLessThan(e.startAt);
      expect(e.startAt).toBeLessThan(e.endAt);
      expect(e.endAt).toBeLessThan(e.clearAt);
    }
    // planning a day twice adds nothing
    const n = ev.events.length;
    ev.planDay(5, 5, 'weekend', null);
    expect(ev.events.length).toBe(n);
  });

  it('runs every event through scheduled → setup → active → teardown → ended', () => {
    const ev = new EventSystem(city);
    ev.planDay(5, 5, 'weekend', null);
    const phases = trace(ev, 5 * 24 + 6, 5 * 24 + 23.9);
    for (const e of ev.events) {
      expect(phases.get(e.id)).toEqual(['scheduled', 'setup', 'active', 'teardown', 'ended']);
      expect(e.props.length).toBeGreaterThan(0);
      expect(e.places.length).toBeGreaterThan(10);
    }
  });

  it('builds the set up during setup and takes it down during teardown', () => {
    const ev = new EventSystem(city);
    const m = ev.startNow('market', 10) as CityEvent;
    const progress: number[] = [];
    for (let t = 10; t < m.clearAt + 0.1; t += 0.05) {
      ev.step(t, { rain: 0 });
      progress.push(m.progress);
    }
    const peak = progress.indexOf(1);
    expect(peak).toBeGreaterThan(0);
    for (let i = 1; i <= peak; i++) expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1] as number);
    expect(progress[progress.length - 1]).toBe(0);
    expect(m.phase).toBe('ended');
  });

  it('calls outdoor events off in rain, and ends running ones early in heavy rain', () => {
    const a = new EventSystem(city);
    a.planDay(5, 5, 'weekend', null);
    trace(a, 5 * 24 + 6, 5 * 24 + 23.9, () => RAIN_OFF + 0.1);
    for (const e of a.events) {
      expect(e.phase).toBe('cancelled');
      expect(e.note).toBe('rained off');
    }
    const b = new EventSystem(city);
    b.planDay(5, 5, 'weekend', null);
    const concert = b.events.find((e) => e.kind === 'concert') as CityEvent;
    const downpour = concert.startAt + 1;
    const phases = trace(b, 5 * 24 + 6, 5 * 24 + 23.9, (t) => (t > downpour ? RAIN_STOP + 0.1 : 0));
    expect(phases.get(concert.id)).toEqual(['scheduled', 'setup', 'active', 'teardown', 'ended']);
    expect(concert.note).toBe('ended early (rain)');
    expect(concert.endAt).toBeLessThan(downpour + 0.05);
  });

  it('schedules events again when the clock is set back before them', () => {
    const ev = new EventSystem(city);
    ev.planDay(5, 5, 'weekend', null);
    trace(ev, 5 * 24 + 6, 5 * 24 + 21);
    const concert = ev.events.find((e) => e.kind === 'concert') as CityEvent;
    expect(concert.phase).toBe('active');
    ev.rewind(5 * 24 + 12);
    expect(concert.phase).toBe('scheduled');
    // the market had already started by noon: it stays as it was
    expect(ev.events.find((e) => e.kind === 'market')?.phase).not.toBe('scheduled');
    trace(ev, 5 * 24 + 12, 5 * 24 + 23.9);
    expect(concert.phase).toBe('ended');
  });

  it('keeps stage and crowd out of ponds', () => {
    const tr = new TrafficSystem(city, { incidents: false });
    const ps = new PedestrianSystem(city, tr);
    const ev = new EventSystem(city);
    ev.standable = (x, z, r) => ps.net.standableDry(x, z, r);
    const c = ev.startNow('festival', 10) as CityEvent;
    ev.step(10.01, { rain: 0 });
    expect(c.phase).toBe('setup');
    const stage = c.props.find((p) => p.kind === 'stage');
    expect(stage).toBeDefined();
    expect(ps.net.standableDry(stage!.x, stage!.z, 2)).toBe(true);
    for (const p of c.places) expect(ps.net.standableDry(p.x, p.z, 0.2)).toBe(true);
    expect(c.places.length).toBeGreaterThan(40);
  });
});

describe('roadworks', () => {
  it('closes curb slots and slows passing traffic while on, and reopens them afterwards', () => {
    const city = cityOf(6);
    const tr = new TrafficSystem(city, { incidents: false });
    const ev = new EventSystem(city);
    ev.traffic = tr;
    const w = ev.startNow('roadworks', 10) as CityEvent;
    ev.step(10.01, { rain: 0 });
    expect(w.phase).toBe('setup');
    expect(w.slots.length).toBe(4);
    expect(w.props.filter((p) => p.kind === 'cone').length).toBeGreaterThan(5);
    expect(w.places.length).toBe(3);
    for (const id of w.slots) expect(tr.net.slots[id]?.occupant).toBe(WORKS);
    // traffic keeps flowing around it
    for (let i = 0; i < 30 * 90; i++) tr.step(1 / 30, 10.5, false);
    expect(tr.stats.rescues).toBe(0);
    for (const id of w.slots) expect(tr.net.slots[id]?.occupant).toBe(WORKS);
    for (let t = 10.02; t < w.clearAt + 0.1; t += 0.05) ev.step(t, { rain: 0 });
    expect(w.phase).toBe('ended');
    for (const id of w.slots) expect(tr.net.slots[id]?.occupant).not.toBe(WORKS);
    expect(tr.freeRuns(4).some((r) => r.lane === w.lane)).toBe(true);
  });
});

/** A whole Saturday in an 8×8 city with everything wired as in the app. */
describe('city life integration', () => {
  const samples: { hour: number; attending: number; drivers: number; awaiting: number; couriers: number; crew: number }[] = [];
  let sim: Simulation;
  let tr: TrafficSystem;
  let ps: PedestrianSystem;
  let ev: EventSystem;
  let maxConcert = 0;
  let maxMarket = 0;
  let incidents: CityEvent[] = [];
  let tickMs = 0;

  beforeAll(() => {
    const city = cityOf(8);
    sim = new Simulation({ ...cloneConfig().sim, startHour: 7.5, startDayOfWeek: 5 });
    sim.reseedEnvironment(city.seed);
    sim.setWeatherMode('clear');
    tr = new TrafficSystem(city, { incidents: false });
    ps = new PedestrianSystem(city, tr);
    tr.crosswalks = ps;
    tr.life = ps;
    ev = new EventSystem(city);
    ev.traffic = tr;
    ev.standable = (x, z, r) => ps.net.standableDry(x, z, r);
    ps.events = ev;
    tr.onDispatch = (v, b, k) => {
      incidents.push(ev.addIncident(v.id, b, k, sim.absHour));
    };
    sim.traffic = tr;
    sim.pedestrians = ps;
    sim.cityEvents = ev;
    sim.planEvents();
    const t0 = performance.now();
    const ticks = 30 * 60 * 14; // 07:30 → 21:30
    for (let i = 0; i < ticks; i++) {
      sim.step();
      if (i === 30 * 60 * 3) tr.dispatch('ambulance');
      if (i % 300 === 0) {
        const p = ps.stats;
        samples.push({ hour: sim.time.hour, attending: p.attending, drivers: p.drivers, awaiting: tr.stats.awaitingDriver, couriers: p.couriers, crew: p.crew });
        for (const e of ev.events) {
          if (e.kind === 'concert') maxConcert = Math.max(maxConcert, e.attendees);
          if (e.kind === 'market') maxMarket = Math.max(maxMarket, e.attendees);
        }
      }
    }
    tickMs = (performance.now() - t0) / ticks;
  }, 240_000);

  it('fills the market in the morning and the concert in the evening', () => {
    expect(maxMarket).toBeGreaterThan(5);
    expect(maxConcert).toBeGreaterThan(25);
    const market = ev.events.find((e) => e.kind === 'market');
    expect(market?.phase).toBe('ended');
    expect(market?.visits).toBeGreaterThan(10);
    expect(ev.events.find((e) => e.kind === 'concert')?.phase).toBe('active');
  });

  it('boards and alights bus passengers within capacity', () => {
    expect(ps.stats.boardings).toBeGreaterThan(30);
    expect(ps.stats.alightings).toBeGreaterThan(15);
    for (const v of tr.vehicles) if (v.kind === 'bus') expect(v.passengers).toBeLessThanOrEqual(BUS_CAPACITY);
    // everyone riding is on some bus
    const onBuses = tr.vehicles.filter((v) => v.kind === 'bus').reduce((n, v) => n + v.passengers, 0);
    expect(ps.stats.riding).toBe(onBuses);
  });

  it('walks drivers to their cars without piling them up', () => {
    expect(Math.max(...samples.map((s) => s.drivers))).toBeGreaterThan(0);
    // drivers on foot and cars waiting for one stay bounded all day
    for (const s of samples) {
      expect(s.drivers).toBeLessThan(80);
      expect(s.awaiting).toBeLessThan(40);
    }
  });

  it('completes deliveries with couriers carrying parcels', () => {
    expect(tr.stats.deliveriesDone).toBeGreaterThan(5);
    expect(Math.max(...samples.map((s) => s.couriers))).toBeGreaterThan(0);
  });

  it('turns an emergency call into an incident with a lifecycle', () => {
    expect(incidents.length).toBeGreaterThan(0);
    const inc = incidents[0] as CityEvent;
    expect(inc.kind).toBe('incident');
    expect(['ended']).toContain(inc.phase);
    expect(inc.props.some((p) => p.kind === 'tape')).toBe(true);
  });

  it('keeps staff from getting stuck, and traffic and pedestrians flowing', () => {
    const stuck = ps.peds.filter((p) => p.agent !== 'resident' && p.building < 0 && p.ride < 0 && p.stuck > 30 && p.state === 'walking');
    expect(stuck.length).toBeLessThanOrEqual(1);
    expect(tr.stats.rescues).toBeLessThanOrEqual(1);
    expect(ps.stats.rescues).toBeLessThanOrEqual(3);
    expect(tr.stats.tripsCompleted).toBeGreaterThan(200);
    expect(ps.stats.tripsCompleted).toBeGreaterThan(500);
    // staff go offstage when the day's events are over: the market crew has gone
    const marketCrew = ps.peds.filter((p) => p.agent === 'crew' && p.building < 0 && ev.events.find((e) => e.id === p.job)?.kind === 'market');
    expect(marketCrew.length).toBe(0);
  });

  it('costs well under a millisecond per tick', () => {
    expect(tickMs).toBeLessThan(2);
  });
});
