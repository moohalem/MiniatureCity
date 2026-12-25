/** What everybody does at 03:00: they plan their day, with work or school, the small children on the way there, and an outing. */
import type { RegisterContext } from '@cityscape/contracts';
import { DAY, MINUTE } from '@cityscape/kernel';
import { choose } from './choice.js';
import { DRAWS, planDay } from './day.js';
import { isFree, outingStart } from './leisure.js';
import type { People } from './people.js';

/** Returns what plans the day of one citizen. */
export function createPlan({ clock }: Pick<RegisterContext, 'clock'>, people: People): (citizen: number) => void {
  const { names, leisure, weights, templates, citizens, outings, economy, mobility, get, homeOf, randomOf, stageOf, isAdult, familyOf, schoolOf, dutyToday, today, placesNear, outing, dropOuting, friendsOf } = people;

  const planOuting = (c: number): void => {
    const { day, dayKind } = clock;
    const isPlanned = (p: number): boolean => get(p, 'out') > 0 && outing(p, 'start') >= day * DAY;
    // Somebody has asked them already.
    if (isPlanned(c)) return;
    dropOuting(c);
    if (stageOf(c) === 'child') return;
    if (100 * randomOf(c, DRAWS.outing) >= leisure.chance[dayKind]) return;
    const start = outingStart(leisure, day, dayKind, randomOf(c, DRAWS.outingStart));
    const end = start + leisure.minutes * MINUTE;
    const hasTime = (p: number): boolean => {
      const duty = dutyToday(p);
      return duty === undefined || isFree(start, end, today(duty.hours[0]), today(duty.hours[1]));
    };
    const canCome = (p: number): boolean => !isPlanned(p) && hasTime(p);
    if (!canCome(c)) return;
    const activity = leisure.activities[Math.floor(randomOf(c, DRAWS.outingActivity) * leisure.activities.length)]!;
    const canPay = (p: number, people: number): boolean => economy.read.discretionaryBudget(get(p, 'household')) >= people * economy.read.price(activity);
    if (!canPay(c, 1)) return;
    const home = homeOf(c);
    const choice = choose(placesNear(home, activity).map((place) => ({ place, walk: 2 * mobility.read.walkTime(home, place), cost: 0 })), weights, randomOf(c, DRAWS.outingPlace));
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
    const join = (p: number): void => {
      outings.col('place')[p] = choice.place;
      outings.col('activity')[p] = names.indexOf(activity);
      outings.col('start')[p] = start;
      outings.col('end')[p] = end;
      outings.col('host')[p] = c;
      citizens.col('out')[p] = start - mobility.read.walkTime(homeOf(p), choice.place);
    };
    if (dayKind === 'weekend' && 100 * randomOf(c, DRAWS.company) < leisure.family && party.length > 1 && canPay(c, party.length)) return party.forEach(join);
    if (!canLeaveFamily(c)) return;
    join(c);
    // One after the other, because of two parents who are both asked, only one can come.
    friendsOf(c).forEach((f, i) => {
      if (100 * randomOf(c, DRAWS.friend + i) < leisure.friend && canCome(f) && canLeaveFamily(f) && canPay(f, 1)) join(f);
    });
  };

  /** The parent whose work starts latest takes the children to school, and the one whose work ends earliest fetches them. */
  const planSchool = (c: number): void => {
    const { parents, children } = familyOf(c);
    const [getUp, take, fetch] = [citizens.col('getUp'), citizens.col('take'), citizens.col('fetch')];
    take[c] = fetch[c] = 0;
    if (clock.dayKind !== 'weekday' || ![...parents, ...children].includes(c)) return;
    const [home, school] = [homeOf(c), schoolOf(c)];
    const { walkTime } = mobility.read;
    // Hours compare as text. Of two shifts that end together, the one that started first counts as the earlier.
    const [startOf, endOf] = [(p: number) => dutyToday(p)?.hours[0] ?? '24:00', (p: number) => dutyToday(p)?.hours.toReversed().join() ?? ''];
    const taker = parents.reduce((a, b) => (startOf(b) > startOf(a) ? b : a));
    const fetcher = parents.reduce((a, b) => (endOf(b) < endOf(a) ? b : a));
    const leaves = today(templates.study[0]) - walkTime(home, school) - Math.floor(randomOf(taker, DRAWS.escort) * (60 * templates.early + 1)) * 1000;
    if (c === taker) {
      take[c] = leaves;
      // Work comes after school, even if it starts too soon for that.
      const leave = citizens.col('leave');
      if (leave[c]! > 0) leave[c] = Math.max(leave[c]!, leaves);
    }
    if (c === taker || children.includes(c)) getUp[c] = Math.min(getUp[c]!, leaves - templates.morning * MINUTE);
    if (c !== fetcher) return;
    const [ends, duty] = [today(templates.study[1]), dutyToday(c)];
    const fromWork = duty === undefined ? Infinity : ends - walkTime(duty.place, school);
    fetch[c] = duty && today(duty.hours[0]) <= fromWork && fromWork < today(duty.hours[1]) ? fromWork : ends - walkTime(home, school);
  };

  return (c) => {
    // Children leave when their parent does.
    const duty = stageOf(c) === 'child' ? undefined : dutyToday(c);
    const times = planDay(templates, clock.day, stageOf(c), duty && { starts: duty.hours[0], walk: mobility.read.walkTime(homeOf(c), duty.place) }, (slot) => randomOf(c, slot));
    for (const column of ['getUp', 'leave', 'bedtime'] as const) citizens.col(column)[c] = times[column];
    planSchool(c);
    planOuting(c);
  };
}
