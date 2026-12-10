/**
 * City events and incidents with explicit lifecycles. Pure simulation code: no
 * Three.js. Every event moves through
 *
 *   scheduled → setup → active → teardown → ended      (or scheduled → cancelled)
 *
 * on the game clock. The day's programme is a pure function of the seed, the
 * day number and the day kind, so it is deterministic and survives time jumps:
 *
 * - Market: Wednesday and Saturday mornings (and holidays) in a park. Stalls go
 *   up, shoppers browse, stalls come down.
 * - Concert: Friday and Saturday evenings on a stage in the biggest park.
 * - Festival: holidays, all day in the biggest park (stage and stalls).
 * - Roadworks: on most weekdays a crew closes a stretch of curb; traffic slows
 *   past it.
 * - Incidents: each emergency call is an event: responding (setup), on scene
 *   (active), clearing up (teardown).
 *
 * Weather matters: an outdoor event whose setup starts in steady rain is rained
 * off, and a downpour ends a running one early.
 */
import { Rng, hashString } from '../../core/Random';
import type { Block, Building, City } from '../../world/City';
import { rectCx, rectCz } from '../../world/City';
import type { ScheduleDay } from '../Calendar';
import type { TrafficSystem } from '../traffic/TrafficSystem';
import type { Slot } from '../traffic/TrafficNetwork';

export type CityEventKind = 'market' | 'concert' | 'festival' | 'roadworks' | 'incident';
export type EventPhase = 'scheduled' | 'setup' | 'active' | 'teardown' | 'ended' | 'cancelled';
export const EVENT_PHASES: readonly EventPhase[] = ['scheduled', 'setup', 'active', 'teardown', 'ended', 'cancelled'];

export const EVENT_LABEL: Record<CityEventKind, string> = {
  market: 'Market',
  concert: 'Concert',
  festival: 'Festival',
  roadworks: 'Roadworks',
  incident: 'Incident',
};

export type EventPropKind = 'stall' | 'stage' | 'speaker' | 'cone' | 'barrier' | 'tape' | 'lightpole';

/** Something put up for an event (world coordinates; rotation about y). */
export interface EventProp {
  kind: EventPropKind;
  x: number;
  z: number;
  rot: number;
  /** Colour variant. */
  variant: number;
}

/** A place where one visitor stands, facing (hx, hz). */
export interface EventPlace {
  x: number;
  z: number;
  hx: number;
  hz: number;
}

export interface CityEvent {
  id: number;
  kind: CityEventKind;
  name: string;
  /** Where, for people. */
  place: string;
  phase: EventPhase;
  /** Absolute game hours (day × 24 + hour). */
  setupAt: number;
  startAt: number;
  endAt: number;
  clearAt: number;
  /** How far the set is built, 0..1 (rises in setup, falls in teardown). */
  progress: number;
  outdoor: boolean;
  /** Visitors drawn to it while active. */
  public: boolean;
  block: number;
  /** Venue centre. */
  x: number;
  z: number;
  props: EventProp[];
  places: EventPlace[];
  /** Visitors there now (kept by the pedestrian system). */
  attendees: number;
  /** Visitors over the event's life. */
  visits: number;
  /** Held because the day is a holiday (wound down if the holiday is called off). */
  holiday?: boolean;
  /** Roadworks: the closed curb. */
  lane: number;
  slots: number[];
  /** Incidents: responding vehicle and building. */
  vehicle: number;
  building: number;
  /** Short status note ("rained off", "ended early"). */
  note: string;
}

export interface EventEnvironment {
  rain: number;
}

/** Rain above which outdoor events are called off at setup. */
export const RAIN_OFF = 0.45;
/** Rain that ends a running outdoor event early. */
export const RAIN_STOP = 0.75;
/** Game hours an incident site stays taped off after the responders leave. */
const CLEAR_UP = 0.35;

type Standable = (x: number, z: number, r: number) => boolean;

export class EventSystem {
  readonly events: CityEvent[] = [];
  /** Lets layouts avoid trees, benches and buildings (set by the pedestrian system). */
  private ok: Standable = () => true;
  /** Where people can stand (set by the pedestrian layer); changing it re-picks the venues. */
  get standable(): Standable {
    return this.ok;
  }
  set standable(f: Standable) {
    this.ok = f;
    this.venues = null;
  }
  private venues: { stage: Block | null; market: Block | null } | null = null;
  /** Traffic, for roadworks curb closures and incident tracking. */
  traffic: TrafficSystem | null = null;
  /** Bumped whenever props change (renderers rebuild). */
  version = 0;
  /** Newest-first log lines. */
  readonly log: string[] = [];

  private nextId = 1;
  private readonly seed: number;
  private readonly planned = new Set<number>();
  private readonly parks: Block[];
  private lastAbs = -1;

  constructor(
    private readonly city: City,
    seed: string = city.seed,
  ) {
    this.seed = hashString(`events:${seed}`);
    // parks by size, biggest first; ties by id for determinism
    this.parks = city.blocks
      .filter((b) => b.kind === 'park')
      .sort((a, b) => area(b) - area(a) || a.id - b.id);
  }

  /** The park a stage fits best in (of the three biggest), and another park for markets. */
  private venue(): { stage: Block | null; market: Block | null } {
    if (this.venues) return this.venues;
    let stage: Block | null = null;
    let best = -1;
    for (const b of this.parks.slice(0, 3)) {
      const site = this.stageSite(b, 0);
      const score = site ? site.score : -1;
      if (score > best) {
        best = score;
        stage = b;
      }
    }
    stage ??= this.parks[0] ?? null;
    const market = this.parks.find((b) => b !== stage) ?? stage;
    this.venues = { stage, market };
    return this.venues;
  }

  /** Plan the programme of a day (idempotent). */
  planDay(day: number, dayOfWeek: number, kind: ScheduleDay, holidayName: string | null): void {
    if (this.planned.has(day)) return;
    this.planned.add(day);
    const rng = new Rng(this.seed ^ Math.imul(day + 1, 0x9e3779b1));
    const at = (h: number) => day * 24 + h;
    const { stage: big, market: other } = this.venue();
    if (kind === 'holiday' && big) {
      this.schedule('festival', `${holidayName ?? 'Holiday'} festival`, big, at(9), at(11), at(19), at(20.5));
      (this.events[this.events.length - 1] as CityEvent).holiday = true;
    } else if ((dayOfWeek === 4 || dayOfWeek === 5) && big) {
      this.schedule('concert', dayOfWeek === 4 ? 'Friday concert' : 'Saturday concert', big, at(16.5), at(19), at(22.5), at(23.5));
    }
    if ((dayOfWeek === 2 || dayOfWeek === 5 || kind === 'holiday') && other) {
      const p = kind === 'holiday' && other === big ? this.parks.find((b) => b !== big && b !== other) ?? null : other;
      if (p) this.schedule('market', dayOfWeek === 5 ? 'Saturday market' : 'Street market', p, at(6.8), at(8), at(13), at(14));
    }
    if (kind === 'weekday' && rng.chance(0.65)) {
      const start = 8 + rng.int(0, 2) * 0.5;
      const ev = this.make('roadworks', 'Roadworks', null, at(start - 0.4), at(start), at(start + 7), at(start + 7.4));
      ev.public = false;
      this.events.push(ev);
    }
  }

  /** An emergency call becomes an incident event. */
  addIncident(vehicle: number, b: Building, kind: 'police' | 'ambulance' | 'fire', absHour: number): CityEvent {
    const what = kind === 'fire' ? 'Fire call' : kind === 'ambulance' ? 'Medical call' : 'Police call';
    const ev = this.make('incident', what, null, absHour, absHour, Infinity, Infinity);
    ev.public = false;
    ev.outdoor = false;
    ev.place = `${b.name}, ${b.address}`;
    ev.vehicle = vehicle;
    ev.building = b.id;
    ev.block = b.blockId;
    ev.x = b.door.x;
    ev.z = b.door.z;
    ev.phase = 'setup';
    this.layoutIncident(ev, b);
    this.events.push(ev);
    this.note(`${what}: ${ev.place}`);
    this.version++;
    return ev;
  }

  /** Start an event of a kind right now (UI); returns null if there is nowhere for it. */
  startNow(kind: 'market' | 'concert' | 'festival' | 'roadworks', absHour: number): CityEvent | null {
    const v = this.venue();
    const venue = kind === 'market' ? v.market : v.stage;
    if (kind !== 'roadworks' && !venue) return null;
    // the same kind of event already running at that venue? end it first (roadworks can run side by side)
    for (const e of this.events) if (kind !== 'roadworks' && e.block === venue?.id && e.kind === kind && (e.phase === 'setup' || e.phase === 'active' || e.phase === 'scheduled') && e.setupAt <= absHour + 0.01) this.toTeardown(e, absHour, 'replaced');
    const len = kind === 'concert' ? 3 : kind === 'roadworks' ? 6 : 4;
    const name = kind === 'market' ? 'Pop-up market' : kind === 'concert' ? 'Open-air concert' : kind === 'festival' ? 'Street festival' : 'Roadworks';
    const ev = kind === 'roadworks' ? this.make('roadworks', name, null, absHour, absHour + 0.4, absHour + 0.4 + len, absHour + 0.8 + len) : this.make(kind, name, venue as Block, absHour, absHour + 0.6, absHour + 0.6 + len, absHour + 1.4 + len);
    ev.public = kind !== 'roadworks';
    this.events.push(ev);
    return ev;
  }

  /** Events visible today and tomorrow, in time order. */
  upcoming(absHour: number): CityEvent[] {
    const day = Math.floor(absHour / 24);
    return this.events
      .filter((e) => e.phase !== 'ended' || absHour - e.clearAt < 3)
      .filter((e) => e.kind === 'incident' || Math.floor(e.setupAt / 24) <= day + 1)
      .sort((a, b) => a.startAt - b.startAt || a.id - b.id);
  }

  /** Events people may walk to now. */
  open(): CityEvent[] {
    return this.events.filter((e) => e.phase === 'active' && e.public && e.places.length > 0);
  }

  get active(): number {
    let n = 0;
    for (const e of this.events) if (e.phase === 'setup' || e.phase === 'active' || e.phase === 'teardown') n++;
    return n;
  }

  /** Advance lifecycles to game time `absHour`. */
  step(absHour: number, env: EventEnvironment): void {
    // a jump backwards (clock set earlier) re-opens nothing; a jump forwards fast-forwards
    this.lastAbs = absHour;
    for (const e of this.events) this.advance(e, absHour, env);
    // forget events long over (keep the log)
    if (this.events.length > 40) {
      for (let k = this.events.length - 1; k >= 0; k--) {
        const e = this.events[k] as CityEvent;
        if ((e.phase === 'ended' || e.phase === 'cancelled') && absHour - Math.min(e.clearAt, e.startAt + 24) > 24) this.events.splice(k, 1);
      }
    }
  }

  /**
   * The clock went back to `absHour`: events that had not started by then are
   * scheduled again (their sets come down, crews leave), so they happen again.
   */
  rewind(absHour: number): void {
    for (const e of this.events) {
      if (e.kind === 'incident' || e.setupAt <= absHour) continue;
      if (e.phase === 'scheduled') continue;
      if (e.kind === 'roadworks') this.traffic?.closeWorks(e.id);
      e.phase = 'scheduled';
      e.progress = 0;
      e.note = '';
      // people still there drift off now the event is no longer open, and are counted out as they leave
    }
    this.version++;
  }

  get time(): number {
    return this.lastAbs;
  }

  // ------------------------------------------------------------------ lifecycle

  private advance(e: CityEvent, t: number, env: EventEnvironment): void {
    if (e.kind === 'incident') return this.advanceIncident(e, t);
    const before = e.phase;
    switch (e.phase) {
      case 'scheduled':
        if (t >= e.endAt) {
          // the whole thing happened while the clock was skipped
          e.phase = t >= e.clearAt ? 'ended' : 'teardown';
          break;
        }
        if (t < e.setupAt) break;
        if (e.outdoor && env.rain > RAIN_OFF) {
          e.phase = 'cancelled';
          e.note = 'rained off';
          this.note(`${e.name} rained off`);
          break;
        }
        if (!this.layout(e)) {
          e.phase = 'cancelled';
          e.note = 'no site';
          break;
        }
        e.phase = 'setup';
        this.note(`${e.name}: setting up at ${e.place}`);
        break;
      case 'setup':
        e.progress = smooth((t - e.setupAt) / Math.max(0.01, e.startAt - e.setupAt));
        if (t >= e.startAt) {
          e.phase = 'active';
          e.progress = 1;
          this.note(`${e.name} open`);
        }
        break;
      case 'active':
        if (e.outdoor && env.rain > RAIN_STOP) {
          this.toTeardown(e, t, 'ended early (rain)');
          break;
        }
        if (t >= e.endAt) this.toTeardown(e, t, '');
        break;
      case 'teardown':
        e.progress = 1 - smooth((t - e.endAt) / Math.max(0.01, e.clearAt - e.endAt));
        if (t >= e.clearAt) {
          e.phase = 'ended';
          e.progress = 0;
          if (e.kind === 'roadworks') this.traffic?.closeWorks(e.id);
        }
        break;
    }
    if (e.phase !== before) this.version++;
  }

  /** The holiday on `day` was called off: its holiday events pack up (or never start). */
  callOffHoliday(day: number, absHour: number): void {
    for (const e of this.events) if (e.holiday && Math.floor(e.setupAt / 24) === day) this.toTeardown(e, absHour, 'holiday called off');
  }

  private toTeardown(e: CityEvent, t: number, note: string): void {
    if (e.phase === 'scheduled') {
      e.phase = 'cancelled';
      e.note = note;
      this.version++;
      return;
    }
    if (e.phase !== 'setup' && e.phase !== 'active') return;
    const len = e.clearAt - e.endAt;
    e.endAt = t;
    e.clearAt = t + (Number.isFinite(len) ? len : 0.5);
    e.phase = 'teardown';
    if (note) {
      e.note = note;
      this.note(`${e.name} ${note}`);
    } else this.note(`${e.name} closing`);
    this.version++;
  }

  private advanceIncident(e: CityEvent, t: number): void {
    const v = this.traffic?.vehicles[e.vehicle];
    const before = e.phase;
    if (e.phase === 'setup') {
      e.progress = 0;
      // the mission is applied when the vehicle pulls away, so a pending respond plan still counts
      const responding = !!v && (v.mission === 'respond' || v.plan?.mission === 'respond');
      if (!v || (!responding && v.state !== 'dwelling')) {
        // the call was dropped (vehicle rescued or rerouted)
        e.phase = 'ended';
        e.note = 'stood down';
      } else if (v.state === 'dwelling') {
        e.phase = 'active';
        e.startAt = t;
        e.progress = 1;
      }
    } else if (e.phase === 'active') {
      if (!v || v.state !== 'dwelling') {
        e.phase = 'teardown';
        e.endAt = t;
        e.clearAt = t + CLEAR_UP;
      }
    } else if (e.phase === 'teardown') {
      e.progress = 1 - smooth((t - e.endAt) / CLEAR_UP);
      if (t >= e.clearAt) {
        e.phase = 'ended';
        e.progress = 0;
      }
    }
    if (before !== e.phase) this.version++;
  }

  // ------------------------------------------------------------------ layout

  private make(kind: CityEventKind, name: string, venue: Block | null, setupAt: number, startAt: number, endAt: number, clearAt: number): CityEvent {
    return {
      id: this.nextId++,
      kind,
      name,
      place: venue ? parkName(venue) : '',
      phase: 'scheduled',
      setupAt,
      startAt,
      endAt,
      clearAt,
      progress: 0,
      outdoor: kind !== 'incident',
      public: true,
      block: venue ? venue.id : -1,
      x: venue ? rectCx(venue.inner) : 0,
      z: venue ? rectCz(venue.inner) : 0,
      props: [],
      places: [],
      attendees: 0,
      visits: 0,
      lane: -1,
      slots: [],
      vehicle: -1,
      building: -1,
      note: '',
    };
  }

  private schedule(kind: CityEventKind, name: string, venue: Block, setupAt: number, startAt: number, endAt: number, clearAt: number): void {
    this.events.push(this.make(kind, name, venue, setupAt, startAt, endAt, clearAt));
  }

  /** Put the set up: stalls, stage, cones. False when there is no room. */
  private layout(e: CityEvent): boolean {
    e.props.length = 0;
    e.places.length = 0;
    if (e.kind === 'roadworks') return this.layoutWorks(e);
    const blk = this.city.blocks[e.block];
    if (!blk) return false;
    if (e.kind === 'concert' || e.kind === 'festival') this.layoutStage(e, blk);
    if (e.kind === 'market' || e.kind === 'festival') this.layoutStalls(e, blk, e.kind === 'festival' ? 8 : 12);
    return e.places.length > 0;
  }

  /** Best stage site in a park: position, facing, audience places and a score; null if none fits. */
  private stageSite(blk: Block, id: number): { x: number; z: number; hx: number; hz: number; places: EventPlace[]; score: number } | null {
    const I = blk.inner;
    const ok = this.standable;
    const cx = rectCx(I);
    const cz = rectCz(I);
    const W = I.x1 - I.x0;
    const D = I.z1 - I.z0;
    // try the stage against each side of the park at a few depths; keep the site with the biggest dry crowd
    let best: { x: number; z: number; hx: number; hz: number; places: EventPlace[]; score: number } | null = null;
    const sites: [number, number][] = [];
    for (const d of [0.34, 0.27, 0.2, 0.4]) sites.push([cx, cz - D * d], [cx, cz + D * d], [cx - W * d, cz], [cx + W * d, cz]);
    // then a coarse grid over the whole park, for parks whose middle is a pond or a grove
    for (let gx = I.x0 + 6; gx <= I.x1 - 6; gx += 5) for (let gz = I.z0 + 6; gz <= I.z1 - 6; gz += 5) sites.push([gx, gz]);
    for (const [x, z] of sites) {
      for (const [hx, hz] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
        if (!inside(I, x, z, 5.5) || !ok(x, z, 3.0)) continue;
        // the whole stage footprint (about 10 × 6 m, plus speakers) must be dry and clear
        let clear = true;
        for (const w of [-5.2, -2.6, 2.6, 5.2]) for (const dd of [-2.6, 0, 2.2]) if (!ok(x + hz * w + hx * dd, z - hx * w + hz * dd, 1.5)) clear = false;
        if (!clear) continue;
        // score: everyone counts, the first rows (the ones that make it a crowd at a stage) count three times over
        const places = this.crowd(I, x, z, hx, hz, id);
        let front = 0;
        for (const q of places) if ((q.x - x) * hx + (q.z - z) * hz < 9.6) front++;
        if (front < 8) continue;
        const score = places.length + 2 * front;
        if (!best || score > best.score) best = { x, z, hx, hz, places, score };
      }
      // the preferred sites come first: stop at a good one
      if (best && best.places.length >= 90 && best.score >= 150) break;
    }
    return best;
  }

  private layoutStage(e: CityEvent, blk: Block): void {
    const I = blk.inner;
    const cx = rectCx(I);
    const cz = rectCz(I);
    const best = this.stageSite(blk, e.id) ?? { x: cx, z: cz, hx: 0, hz: 1, places: this.crowd(I, cx, cz, 0, 1, e.id), score: 0 };
    const rot = Math.atan2(best.hx, best.hz);
    e.x = best.x;
    e.z = best.z;
    e.places.push(...best.places);
    e.props.push({ kind: 'stage', x: best.x, z: best.z, rot, variant: e.kind === 'festival' ? 1 : 0 });
    // speakers either side, light poles behind
    const sx = best.hz;
    const sz = -best.hx;
    for (const s of [-1, 1]) {
      e.props.push({ kind: 'speaker', x: best.x + sx * s * 4.6 + best.hx * 0.6, z: best.z + sz * s * 4.6 + best.hz * 0.6, rot, variant: 0 });
      e.props.push({ kind: 'lightpole', x: best.x + sx * s * 3.6 - best.hx * 1.6, z: best.z + sz * s * 3.6 - best.hz * 1.6, rot, variant: 0 });
    }
  }

  /** Audience places in rows in front of a stage, widening with distance. */
  private crowd(I: Block['inner'], x0: number, z0: number, hx: number, hz: number, id: number): EventPlace[] {
    const ok = this.standable;
    const out: EventPlace[] = [];
    const sx = hz;
    const sz = -hx;
    const rng = new Rng(this.seed ^ id);
    for (let row = 0; row < 12; row++) {
      const dist = 6 + row * 1.15;
      const half = 3.2 + row * 0.55;
      for (let w = -half; w <= half; w += 1.05) {
        const x = x0 + hx * dist + sx * w + rng.range(-0.2, 0.2);
        const z = z0 + hz * dist + sz * w + rng.range(-0.2, 0.2);
        if (!inside(I, x, z, 0.8) || !ok(x, z, 0.32)) continue;
        out.push({ x, z, hx: -hx, hz: -hz });
      }
    }
    return out;
  }

  private layoutStalls(e: CityEvent, blk: Block, n: number): void {
    const I = blk.inner;
    const ok = this.standable;
    // stalls in a ring (or a double row on narrow sites) around the venue centre
    const cx = e.kind === 'festival' ? rectCx(I) : e.x;
    const cz = e.kind === 'festival' ? rectCz(I) : e.z;
    const rings = [9, 12.5, 6.5, 15.5];
    let made = 0;
    for (const r of rings) {
      const per = Math.max(6, Math.round((2 * Math.PI * r) / 5.2));
      for (let k = 0; k < per && made < n; k++) {
        const a = (k / per) * Math.PI * 2 + r;
        const x = cx + Math.cos(a) * r;
        const z = cz + Math.sin(a) * r;
        if (!inside(I, x, z, 2) || !ok(x, z, 1.5)) continue;
        if (e.props.some((p) => Math.hypot(p.x - x, p.z - z) < (p.kind === 'stage' ? 8 : 4.2))) continue;
        // counter faces the centre; shoppers stand in front
        const hx = (cx - x) / r;
        const hz = (cz - z) / r;
        e.props.push({ kind: 'stall', x, z, rot: Math.atan2(hx, hz), variant: made % 5 });
        made++;
        for (const s of [-0.7, 0.7]) {
          const px = x + hx * 1.75 - hz * s;
          const pz = z + hz * 1.75 + hx * s;
          if (ok(px, pz, 0.3)) e.places.push({ x: px, z: pz, hx: -hx, hz: -hz });
        }
      }
    }
  }

  private layoutWorks(e: CityEvent): boolean {
    const tr = this.traffic;
    if (!tr) return false;
    const runs = tr.freeRuns(4);
    if (runs.length === 0) return false;
    const rng = new Rng(this.seed ^ Math.imul(e.id, 0x2545f491));
    const pick = runs[rng.int(0, runs.length - 1)] as { lane: number; slots: number[] };
    if (!tr.openWorks(e.id, pick.lane, pick.slots)) return false;
    const net = tr.net;
    const slots = pick.slots.map((id) => net.slots[id] as Slot);
    const first = slots[0] as Slot;
    const last = slots[slots.length - 1] as Slot;
    e.lane = pick.lane;
    e.slots = pick.slots;
    e.x = (first.x + last.x) / 2;
    e.z = (first.z + last.z) / 2;
    const blk = this.city.blocks[first.block];
    e.block = first.block;
    e.place = blk ? `${streetName(this.city, first.lane)}` : 'the outskirts';
    // cones along the lane side of the closed curb, barriers at the ends
    const p = { x: 0, z: 0, hx: 0, hz: 0 };
    const lane = net.edge(pick.lane);
    const s0 = first.s - 4;
    const s1 = last.s + 4;
    for (let s = s0; s <= s1 + 0.01; s += 2.4) {
      net.pointAt(lane.id, s, p, 0.95);
      e.props.push({ kind: 'cone', x: p.x, z: p.z, rot: 0, variant: 0 });
    }
    for (const [s, k] of [[s0 + 0.6, 0], [s1 - 0.6, 1]] as const) {
      net.pointAt(lane.id, s, p, 2.3);
      e.props.push({ kind: 'barrier', x: p.x, z: p.z, rot: Math.atan2(p.hx, p.hz) + Math.PI / 2, variant: k });
    }
    // where the crew stands (on the closed curb lane)
    for (let k = 0; k < 3; k++) {
      net.pointAt(lane.id, first.s + ((last.s - first.s) * (k + 0.5)) / 3, p, 2.0 + (k % 2) * 0.5);
      e.places.push({ x: p.x, z: p.z, hx: p.hx * (k % 2 ? 1 : -1), hz: p.hz * (k % 2 ? 1 : -1) });
    }
    return true;
  }

  private layoutIncident(e: CityEvent, b: Building): void {
    // tape posts in a half ring in front of the door, onlookers just outside it
    const fx = b.door.x - rectCx(b.footprint);
    const fz = b.door.z - rectCz(b.footprint);
    const fl = Math.hypot(fx, fz) || 1;
    const ox = fx / fl;
    const oz = fz / fl;
    for (let k = 0; k <= 4; k++) {
      const a = (k / 4 - 0.5) * Math.PI;
      const dx = ox * Math.cos(a) - oz * Math.sin(a);
      const dz = oz * Math.cos(a) + ox * Math.sin(a);
      e.props.push({ kind: 'tape', x: b.door.x + dx * 3.2, z: b.door.z + dz * 3.2, rot: a, variant: k });
    }
    for (let k = 0; k < 6; k++) {
      const a = (k / 5 - 0.5) * Math.PI * 0.9;
      const dx = ox * Math.cos(a) - oz * Math.sin(a);
      const dz = oz * Math.cos(a) + ox * Math.sin(a);
      const x = b.door.x + dx * 4.4;
      const z = b.door.z + dz * 4.4;
      if (this.standable(x, z, 0.3)) e.places.push({ x, z, hx: -dx, hz: -dz });
    }
  }

  private note(msg: string): void {
    this.log.unshift(msg);
    if (this.log.length > 8) this.log.pop();
  }
}

function area(b: Block): number {
  return (b.inner.x1 - b.inner.x0) * (b.inner.z1 - b.inner.z0);
}

function inside(r: Block['inner'], x: number, z: number, m: number): boolean {
  return x > r.x0 + m && x < r.x1 - m && z > r.z0 + m && z < r.z1 - m;
}

function smooth(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

const PARK_NAMES = ['Central Park', 'Elm Green', 'Riverside Gardens', 'Mill Common', 'Linden Park', 'Victoria Gardens', 'Oak Green', 'Market Square Gardens'];

/** Stable display name for a park block. */
export function parkName(b: Block): string {
  return PARK_NAMES[(b.i * 7 + b.j * 3) % PARK_NAMES.length] ?? 'the park';
}

function streetName(city: City, lane: number): string {
  const l = city.roads.lanes[lane];
  if (!l) return 'a side street';
  const dx = Math.abs(l.x1 - l.x0);
  const horizontal = dx > Math.abs(l.z1 - l.z0);
  const n = city.roads.nodes[l.from];
  const k = n ? (horizontal ? n.j : n.i) : 0;
  return horizontal ? `${ordinal(k + 1)} Street` : `${ordinal(k + 1)} Avenue`;
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${s}`;
}
