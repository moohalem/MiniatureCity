/** What everybody does at 03:00: they plan their day, with work or school, the small children on the way there, and an outing. */
import type { RegisterContext } from '@cityscape/contracts';
import { DAY, MINUTE } from '@cityscape/kernel';
import { choose } from './choice.js';
import { DRAWS, planDay } from './day.js';
import { isFree, outingStart } from './leisure.js';
import type { People } from './people.js';

/** Nobody goes to an event that takes longer to reach, and people come to it over so many ms before it begins. */
const [FARTHEST, COMES] = [30 * MINUTE, 20 * MINUTE];

/** Returns what plans the day of one citizen. */
export function createPlan({ clock }: Pick<RegisterContext, 'clock'>, people: People): (citizen: number) => void {
  const {
    names, leisure, weights, templates, rushHour, citizens, outings, economy, mobility, facilities, cityevents, get, homeOf, randomOf, stageOf, isAdult, leaderOf, familyOf, schoolOf, dutyToday, today,
    travelTime, placesNear, outing, dropOuting, friendsOf,
  } = people;

  const planOuting = (c: number): void => {
    const { day, dayKind } = clock;
    const isPlanned = (p: number): boolean => get(p, 'out') > 0 && outing(p, 'start') >= day * DAY;
    // Somebody has asked them already.
    if (isPlanned(c)) return;
    dropOuting(c);
    if (stageOf(c) === 'child') return;
    if (100 * randomOf(c, DRAWS.outing) >= leisure.chance[dayKind]) return;
    const home = homeOf(c);
    const [wish, when, where] = [randomOf(c, DRAWS.outingActivity), randomOf(c, DRAWS.outingStart), randomOf(c, DRAWS.outingPlace)];
    // Some choose an event in the city, if it is not too far away.
    const events = cityevents.read.invitations();
    const chance = leisure.event[dayKind] / 100;
    const event = wish < chance ? events.filter(({ facility }) => travelTime(c, home, facility) <= FARTHEST)[Math.floor((wish / chance) * events.length)] : undefined;
    const start = event?.begins ?? outingStart(leisure, day, dayKind, when);
    // They leave an event over a few minutes, and come over a longer time.
    const end = event === undefined ? start + leisure.minutes * MINUTE : event.ends + Math.floor(where * event.leaves);
    const early = event === undefined ? 0 : Math.floor(when * COMES);
    const hasTime = (p: number): boolean => {
      const duty = dutyToday(p);
      return duty === undefined || isFree(start, end, today(duty.hours[0]), today(duty.hours[1]));
    };
    const canCome = (p: number): boolean => !isPlanned(p) && hasTime(p);
    if (!canCome(c)) return;
    const activity = leisure.activities.find((a) => event !== undefined && facilities.read.placesFor(a).includes(event.facility)) ?? leisure.activities[Math.floor(wish * leisure.activities.length)]!;
    const canPay = (p: number, people: number): boolean => economy.read.discretionaryBudget(get(p, 'household')) >= people * economy.read.price(activity);
    if (!canPay(c, 1)) return;
    const choice = event === undefined ? choose(placesNear(home, activity).map((place) => ({ place, walk: 2 * mobility.read.walkTime(home, place), cost: 0 })), weights, where) : { place: event.facility };
    if (choice === undefined) return;

    /** Is `p` back before the other parent leaves for work, however early that is? Nobody waits at home when it is time for work. */
    const isBackFor = (p: number, other: number): boolean => {
      const duty = dutyToday(other);
      if (duty === undefined || today(duty.hours[0]) < start) return true;
      return end + mobility.read.walkTime(choice.place, homeOf(p)) <= today(duty.hours[0]) - mobility.read.walkTime(homeOf(p), duty.place) - templates.early * MINUTE;
    };
    /** The other parent stays with the children, so it depends on their day too. */
    const canLeaveFamily = (p: number): boolean => {
      const { parents } = familyOf(p);
      return !parents.includes(p) || parents.every((o) => o === p || (hasTime(o) && isBackFor(p, o) && (!isPlanned(o) || isFree(start, end, outing(o, 'start'), outing(o, 'end')))));
    };

    const family = familyOf(c).members.filter((m) => m === c || canCome(m));
    const party = family.some(isAdult) ? family : family.filter((m) => stageOf(m) !== 'child');
    /** `way` is the time from home to the place. */
    const join = (p: number, way = travelTime(p, homeOf(p), choice.place)): void => {
      outings.col('place')[p] = choice.place;
      outings.col('activity')[p] = names.indexOf(activity);
      outings.col('start')[p] = start;
      outings.col('end')[p] = end;
      outings.col('host')[p] = c;
      citizens.col('out')[p] = start - way - early;
    };
    if (dayKind === 'weekend' && 100 * randomOf(c, DRAWS.company) < leisure.family && party.length > 1 && canPay(c, party.length)) {
      // The whole family goes as the one who takes the others along.
      const way = travelTime(leaderOf(party), home, choice.place);
      return party.forEach((p) => join(p, way));
    }
    if (!canLeaveFamily(c)) return;
    join(c);
    // One after the other, because of two parents who are both asked, only one can come.
    friendsOf(c).forEach((f, i) => {
      if (100 * randomOf(c, DRAWS.friend + i) < leisure.friend && canCome(f) && canLeaveFamily(f) && canPay(f, 1)) join(f);
    });
    // If two of a household come, only one of them drives. Both go at the earlier one of their times, so they go together.
    const out = citizens.col('out');
    for (const f of friendsOf(c)) for (const m of familyOf(f).members) if ([f, m].every((p) => isPlanned(p) && outing(p, 'host') === c)) out[f] = Math.min(out[f]!, out[m]!);
  };

  /** The parent whose work starts latest takes the children to school, and the one whose work ends earliest fetches them. */
  const planSchool = (c: number): void => {
    const { parents, children } = familyOf(c);
    const [getUp, take, fetch] = [citizens.col('getUp'), citizens.col('take'), citizens.col('fetch')];
    take[c] = fetch[c] = 0;
    if (clock.dayKind !== 'weekday' || ![...parents, ...children].includes(c)) return;
    const [home, school] = [homeOf(c), schoolOf(c)];
    // Hours compare as text. Of two shifts that end together, the one that started first counts as the earlier.
    const [startOf, endOf] = [(p: number) => dutyToday(p)?.hours[0] ?? '24:00', (p: number) => dutyToday(p)?.hours.toReversed().join() ?? ''];
    const taker = parents.reduce((a, b) => (startOf(b) > startOf(a) ? b : a));
    const fetcher = parents.reduce((a, b) => (endOf(b) < endOf(a) ? b : a));
    const leaves = today(templates.study[0]) - travelTime(taker, home, school) - rushHour.school * MINUTE - Math.floor(randomOf(taker, DRAWS.escort) * (60 * templates.early + 1)) * 1000;
    if (c === taker) {
      take[c] = leaves;
      // Work comes after school, even if it starts too soon for that.
      const leave = citizens.col('leave');
      if (leave[c]! > 0) leave[c] = Math.max(leave[c]!, leaves);
    }
    if (c === taker || children.includes(c)) getUp[c] = Math.min(getUp[c]!, leaves - templates.morning * MINUTE);
    if (c !== fetcher) return;
    const [ends, duty] = [today(templates.study[1]), dutyToday(c)];
    const { walkTime, carOf } = mobility.read;
    /** Do they drive this way, if the car stands where it begins? */
    const drives = (from: number, to: number): boolean => travelTime(c, from, to, from) < walkTime(from, to);
    /** The car is at work if they come with it, whether from home or from school. */
    const isAtWork = duty !== undefined && carOf(c) === home && (c === taker ? drives(home, school) && drives(school, duty.place) : drives(home, duty.place));
    const fromWork = duty === undefined ? Infinity : ends - (isAtWork ? travelTime(c, duty.place, school, duty.place) : walkTime(duty.place, school));
    fetch[c] = duty && today(duty.hours[0]) <= fromWork && fromWork < today(duty.hours[1]) ? fromWork : ends - travelTime(c, home, school);
  };

  return (c) => {
    // Children leave when their parent does.
    const duty = stageOf(c) === 'child' ? undefined : dutyToday(c);
    const times = planDay(templates, clock.day, stageOf(c), duty && { starts: duty.hours[0], way: travelTime(c, homeOf(c), duty.place) }, (slot) => randomOf(c, slot));
    for (const column of ['getUp', 'leave', 'bedtime'] as const) citizens.col(column)[c] = times[column];
    planSchool(c);
    planOuting(c);
  };
}
