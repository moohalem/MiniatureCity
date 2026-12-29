import { DAY, HOUR, MINUTE } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { DRAWS, planDay, type DayTemplates } from '../src/day.js';
import { activitiesSchema, dayTemplatesSchema, needsSchema } from '../src/index.js';

const needs = { hunger: { start: 50, urgent: 30 } };
const activities = { sleep: { hunger: -15 }, relax: { hunger: -32 }, eat: { hunger: 500, minutes: 30 }, work: { hunger: -36 }, study: { hunger: -36 }, shop: { hunger: -36, minutes: 30 }, walk: { hunger: -36 }, queue: { hunger: -36 } };
const templates: DayTemplates = {
  getUp: { adult: '07:30', student: '07:30', retiree: '07:00', child: '07:00' },
  bedtime: { adult: '22:30', student: '22:00', retiree: '22:00', child: '22:00' },
  work: { office: [{ days: 'weekday', hours: ['08:30', '17:00'] }] },
  study: ['08:15', '15:15'],
  morning: 60,
  early: 15,
  spread: 30,
};

/** Where the problems are. */
const problems = (schema: typeof needsSchema | typeof activitiesSchema | typeof dayTemplatesSchema, data: unknown): string[] => {
  const r = schema.safeParse(data);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('the schemas', () => {
  it('accept the data and convert nothing', () => {
    expect([needsSchema.parse(needs), activitiesSchema.parse(activities), dayTemplatesSchema.parse(templates)]).toEqual([needs, activities, templates]);
  });

  it('refuse a missing entry', () => {
    expect(problems(needsSchema, {})).toEqual(['hunger']);
    expect(problems(activitiesSchema, { ...activities, relax: undefined })).toEqual(['relax']);
    expect(problems(activitiesSchema, { ...activities, eat: { hunger: 500 } })).toEqual(['eat.minutes']);
    expect(problems(dayTemplatesSchema, { ...templates, bedtime: { adult: '22:30', student: '22:00' } })).toEqual(['bedtime.retiree', 'bedtime.child']);
    expect(problems(dayTemplatesSchema, { ...templates, study: undefined })).toEqual(['study']);
  });

  it('refuse numbers that are not whole or out of range, and a meal without duration', () => {
    for (const start of [-1, 101, 0.5]) expect(problems(needsSchema, { hunger: { start, urgent: 30 } })).toEqual(['hunger.start']);
    expect(problems(activitiesSchema, { ...activities, sleep: { hunger: -1.5 } })).toEqual(['sleep.hunger']);
    for (const minutes of [0, 1.5]) expect(problems(activitiesSchema, { ...activities, shop: { hunger: -36, minutes } })).toEqual(['shop.minutes']);
    for (const field of ['morning', 'early', 'spread']) expect(problems(dayTemplatesSchema, { ...templates, [field]: -1 })).toEqual([field]);
  });

  it('refuse a wrong time, and hours that do not end after they start', () => {
    expect(problems(dayTemplatesSchema, { ...templates, getUp: { ...templates.getUp, adult: '7:30' } })).toEqual(['getUp.adult']);
    expect(problems(dayTemplatesSchema, { ...templates, study: ['08:15', '08:15'] })).toEqual(['study']);
    expect(problems(dayTemplatesSchema, { ...templates, work: { office: [{ days: 'weekday', hours: ['22:00', '06:00'] }] } })).toEqual(['work.office.0.hours']);
    expect(problems(dayTemplatesSchema, { ...templates, work: { office: [] } })).toEqual(['work.office']);
    expect(problems(dayTemplatesSchema, { ...templates, work: { office: [{ days: 'holiday', hours: ['08:30', '17:00'] }] } })).toEqual(['work.office.0.days']);
  });
});

describe('planDay', () => {
  const [smallest, largest] = [() => 0, () => 1 - 2 ** -32];
  const at = (hour: number, minute: number): number => 2 * DAY + hour * HOUR + minute * MINUTE;
  const duty = { starts: '08:30', way: 10 * MINUTE };

  it('works back from the start of work on a workday', () => {
    expect(planDay(templates, 2, 'adult', duty, smallest)).toEqual({ getUp: at(7, 20), leave: at(8, 20), bedtime: at(22, 30) });
    expect(planDay(templates, 2, 'adult', duty, largest)).toEqual({ getUp: at(7, 5), leave: at(8, 5), bedtime: at(23, 0) });
  });

  it('does not let a late shift change when somebody gets up', () => {
    const late = { starts: '14:00', way: 10 * MINUTE };
    expect(planDay(templates, 2, 'adult', late, smallest)).toEqual({ getUp: at(7, 30), leave: at(13, 50), bedtime: at(22, 30) });
    expect(planDay(templates, 2, 'adult', late, largest)).toEqual({ getUp: at(8, 0), leave: at(13, 35), bedtime: at(23, 0) });
  });

  it('follows the template on a free day', () => {
    expect(planDay(templates, 2, 'retiree', undefined, smallest)).toEqual({ getUp: at(7, 0), leave: 0, bedtime: at(22, 0) });
    expect(planDay(templates, 2, 'retiree', undefined, largest)).toEqual({ getUp: at(7, 30), leave: 0, bedtime: at(22, 30) });
  });

  it('uses another random number for each time, in whole seconds', () => {
    const slots = (slot: number): number => [0.1, 0.2, 0.3][slot]!;
    expect(planDay(templates, 2, 'student', undefined, slots)).toEqual({ getUp: at(7, 30) + 360_000, leave: 0, bedtime: at(22, 0) + 540_000 });
    expect(planDay(templates, 2, 'student', duty, slots).leave).toBe(at(8, 20) - 90_000);
    expect(DRAWS).toEqual({ early: 0, getUp: 1, bedtime: 2, outing: 3, outingStart: 4, outingActivity: 5, outingPlace: 6, escort: 7, company: 8, friend: 9, leave: 13, alarm: 14, place: 16 });
  });
});
