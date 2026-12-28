import { describe, expect, it } from 'vitest';
import { facilityTypesSchema } from '../src/index.js';

const none = { staff: 0, visitor: 0, resident: 0, student: 0 };
const cafe = { id: 'cafe', hours: { weekday: ['07:00', '21:00'], weekend: null }, activities: { eat: 'visitor', work: 'staff' }, capacity: { ...none, staff: 4, visitor: 20 } };

/** `path: message` of every problem. */
const problems = (types: unknown): string[] => {
  const r = facilityTypesSchema.safeParse(types);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('facilityTypesSchema', () => {
  it('accepts types in the order given', () => {
    const house = { id: 'house', hours: 'always', activities: { sleep: 'resident' }, capacity: { ...none, resident: 5 } };
    expect(facilityTypesSchema.parse([house, cafe])).toEqual([house, cafe]);
  });

  it('refuses a repeated id, a type with room for nobody, and a wrong shape', () => {
    expect(problems([cafe, { ...cafe }])).toEqual(["1.id: repeats the type 'cafe'"]);
    expect(problems([{ ...cafe, activities: {}, capacity: none }])).toEqual(['0.capacity: needs room for at least 1 person']);
    expect(problems([{ ...cafe, id: 'Café' }])[0]).toMatch(/^0\.id: must be lower-case/);
    expect(problems([{ ...cafe, capacity: { ...none, staff: 1.5 } }])[0]).toMatch(/^0\.capacity\.staff: /);
    expect(problems([{ ...cafe, price: 3 }])[0]).toMatch(/^0: /);
    expect(problems({ cafe })[0]).toMatch(/^: /);
  });

  it('gives a car park no room for people', () => {
    const park = { id: 'car-park', hours: 'always', cars: 'park', activities: {}, capacity: none };
    expect(facilityTypesSchema.parse([park])).toEqual([park]);
    expect(problems([{ ...cafe, cars: 'park' }])).toEqual(['0.capacity: a car park has no room for people']);
  });

  it('refuses an activity whose role has no room, or that names no role', () => {
    expect(problems([{ ...cafe, activities: { study: 'student' } }])).toEqual(["0.activities.study: there is no room for the role 'student'"]);
    expect(problems([{ ...cafe, activities: { eat: 'guest' } }])[0]).toMatch(/^0\.activities\.eat: /);
    expect(problems([{ ...cafe, hours: { weekday: null, weekend: null } }])).toEqual(['0.hours: never opens']);
  });
});
