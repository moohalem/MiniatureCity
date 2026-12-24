/** What the real citizens do, read from their tables and the ports of the other domains. */
import { ACTIVITIES, LIFE_STAGES, type Activity, type LifeStage } from '@cityscape/citizens';
import { HOUR, MINUTE, simTime } from '@cityscape/kernel';
import { CAPACITY_ROLES } from '@cityscape/world';
import { walkTimes, type City, type CorePack } from './city-support.js';

export const PEOPLE = Array.from({ length: 100 }, (_, i) => i);
export const msOfDay = (hhmm: string): number => Number(hhmm.split(':')[0]) * HOUR + Number(hhmm.split(':')[1]) * MINUTE;

export const cell = ({ stores }: City, citizen: number, column: string): number => stores.table('citizen').col(column as never).get(citizen);
export const activityOf = (city: City, citizen: number): Activity => ACTIVITIES[cell(city, citizen, 'activity')]!;
export const goalOf = (city: City, citizen: number): Activity => ACTIVITIES[cell(city, citizen, 'goal')]!;
export const stageOf = (city: City, citizen: number): LifeStage => LIFE_STAGES[cell(city, citizen, 'stage')]!;
export const homeOf = (city: City, citizen: number): number => city.stores.table('household').col('home' as never).get(cell(city, citizen, 'household'));
/** The part of a journey that a citizen is on: 1 on foot, 3 waiting for a bus, 4 aboard. 0 in a facility. */
export const legOf = (city: City, citizen: number): number => (city.facilities.read.placeOf(citizen) === undefined ? city.stores.table('journey').col('leg' as never).get(citizen) : 0);
/** Work or school: the walk to it, and when it starts. */
export function dutyOf(pack: CorePack, city: City, citizen: number): { place: number; walk: number; starts: number } | undefined {
  const work = city.economy.read.positionOf(citizen)?.facility;
  const place = work ?? cell(city, citizen, 'school') - 1;
  if (place < 0) return undefined;
  const { dayTemplates, district } = pack.sections;
  return { place, walk: walkTimes(pack)[homeOf(city, citizen)]![place]!, starts: msOfDay(work === undefined ? dayTemplates.study[0] : dayTemplates.work[district.facilities[place]!.type]![0]) };
}

/** Something that a citizen did, from `since` to the next step. */
export interface Step {
  readonly since: number;
  readonly activity: Activity;
  /** The facility; `undefined` on the way. */
  readonly place: number | undefined;
  /** At a café or shop as a customer, not at work or at home. */
  readonly visitor: boolean;
}

/** Runs until `minute`, and returns what each citizen did, in order. It looks once a minute, so a walk of less than a minute can be missed. */
export function follow(city: City, minute: number, everyMinute: (minute: number) => void = () => undefined): Step[][] {
  const done = PEOPLE.map((): Step[] => []);
  for (let m = Math.ceil(city.sim.now / MINUTE); m <= minute; m++) {
    city.sim.advanceTo(simTime(m * MINUTE));
    everyMinute(m);
    for (const c of PEOPLE) {
      const [since, activity] = [cell(city, c, 'since'), activityOf(city, c)];
      const last = done[c]!.at(-1);
      if (last?.since === since && last.activity === activity) continue;
      const place = city.facilities.read.placeOf(c);
      const role = CAPACITY_ROLES[city.stores.table('occupant').col('role' as never).get(c)];
      done[c]!.push({ since, activity, place, visitor: place !== undefined && role === 'visitor' });
    }
  }
  return done;
}
