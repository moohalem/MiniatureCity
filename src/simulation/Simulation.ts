import type { SimConfig } from '../core/Config';
import { EventBus } from '../core/EventBus';
import { SimTime } from './SimTime';
import type { TrafficSystem } from './traffic/TrafficSystem';
import type { PedestrianSystem } from './pedestrians/PedestrianSystem';
import type { WeatherMode } from './Weather';
import { Environment } from './Environment';
import { drivingConditions } from './traffic/TrafficSystem';
import { Calendar } from './Calendar';
import type { ScheduleDay } from './Calendar';
import { hashString } from '../core/Random';
import type { EventSystem } from './events/CityEvents';

export interface SimEvents {
  /** Fired once each time the game clock crosses a whole hour. */
  hour: { hour: number; day: number };
  /** Fired when a new game day starts. */
  day: { day: number; dayOfWeek: number };
}

/**
 * Root of the simulation. Holds no rendering state; advanced only in fixed
 * steps by the application loop. Traffic, pedestrians, schedules and events
 * plug in here as sub-systems in later phases.
 */
export class Simulation {
  readonly time: SimTime;
  readonly events = new EventBus<SimEvents>();
  readonly stepDt: number;
  tick = 0;
  /** Vehicle traffic for the current city (replaced when the city is regenerated). */
  traffic: TrafficSystem | null = null;
  /** Pedestrians for the current city. */
  pedestrians: PedestrianSystem | null = null;
  /** Weather, surface water and light conditions (seeded per city). */
  environment: Environment;
  /** Wall-clock ms spent in pedestrian steps since the caller last reset it (profiling only). */
  pedestrianMs = 0;
  trafficMs = 0;
  environmentMs = 0;
  eventsMs = 0;
  /** Weekdays, weekends and holidays. */
  calendar = new Calendar(hashString('miniature'));
  /** City events and incidents for the current city. */
  cityEvents: EventSystem | null = null;

  constructor(cfg: SimConfig) {
    this.time = new SimTime(cfg.startHour, cfg.startDayOfWeek, cfg.timeScale);
    this.stepDt = 1 / cfg.hz;
    this.environment = new Environment('miniature', this.time.hour);
  }

  /** Absolute game hours since day 0. */
  get absHour(): number {
    return this.time.seconds / 3600;
  }

  /** New weather schedule for a city seed, keeping the current mode. */
  reseedEnvironment(seed: string): void {
    const mode = this.environment.mode;
    this.environment = new Environment(`weather:${seed}`, this.time.hour, mode, this.time.day);
    const cal = new Calendar(hashString(`calendar:${seed}`));
    // keep the holidays the user declared or cleared
    this.calendar.copyChoices(cal, this.time.day - 1, this.time.day + 7);
    this.calendar = cal;
  }

  /** Today's timetable: weekday, weekend or holiday. */
  get dayKind(): ScheduleDay {
    return this.calendar.kind(this.time.day, this.time.dayOfWeek);
  }

  /** Name of today's holiday, or null. */
  get holiday(): string | null {
    return this.calendar.holiday(this.time.day, this.time.dayOfWeek);
  }

  /** Make sure today's and tomorrow's events are planned. */
  planEvents(): void {
    const ev = this.cityEvents;
    if (!ev) return;
    for (const d of [this.time.day, this.time.day + 1]) {
      const dow = (this.time.startDayOfWeek + d) % 7;
      ev.planDay(d, dow, this.calendar.kind(d, dow), this.calendar.holiday(d, dow));
    }
  }

  setWeatherMode(mode: WeatherMode): void {
    this.environment.mode = mode;
  }

  /** Move the clock to an hour; the weather jumps to what that time brings. */
  setHour(hour: number): void {
    const before = this.absHour;
    this.time.setHour(hour);
    this.environment.settle(this.absHour);
    if (this.absHour < before) this.cityEvents?.rewind(this.absHour);
    this.planEvents();
  }

  step(): void {
    const prevHour = Math.floor(this.time.seconds / 3600);
    const prevDay = this.time.day;
    this.time.advance(this.stepDt);
    this.tick++;
    const hourIdx = Math.floor(this.time.seconds / 3600);
    if (hourIdx !== prevHour) this.events.emit('hour', { hour: Math.floor(this.time.hour), day: this.time.day });
    if (this.time.day !== prevDay) this.events.emit('day', { day: this.time.day, dayOfWeek: this.time.dayOfWeek });
    // vehicles move in simulation seconds; demand follows the game clock
    // holidays run on the weekend timetable
    const weekend = this.dayKind !== 'weekday';
    const t0 = performance.now();
    this.environment.step(this.stepDt * this.time.timeScale, this.absHour);
    const env = this.environment.state;
    const t1 = performance.now();
    this.environmentMs += t1 - t0;
    if (this.traffic) {
      this.traffic.conditions = drivingConditions(env.wetness, env.rain, env.visibility);
      this.traffic.step(this.stepDt, this.time.hour, weekend);
      this.trafficMs += performance.now() - t1;
    }
    if (this.cityEvents) {
      const t0 = performance.now();
      if (this.time.day !== prevDay || this.tick === 1) this.planEvents();
      this.cityEvents.step(this.absHour, env);
      this.eventsMs += performance.now() - t0;
    }
    if (this.pedestrians) {
      const t0 = performance.now();
      this.pedestrians.step(this.stepDt, this.time.hour, weekend, env.rain);
      this.pedestrianMs += performance.now() - t0;
    }
  }

  /** Game hour, interpolated a fraction `alpha` of a step ahead for smooth rendering. */
  renderHour(alpha: number): number {
    const s = this.time.seconds + alpha * this.stepDt * this.time.timeScale;
    return (((s % 86400) + 86400) % 86400) / 3600;
  }
}
