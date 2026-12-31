import { readFileSync } from 'node:fs';
import { createSimulation, HOUR, loadCity, MINUTE, simTime, type CityCitizen, type CityMap, type CityNow } from '@cityscape/sim-host';
import { describe, expect, it } from 'vitest';
import { readChoice } from '../src/choice.js';
import { describeCity, describeEvent, describeSelection, peopleAround } from '../src/inspector.js';
import { drawMap, fitMap, pick, toCanvas, type Selection } from '../src/map.js';

/** A district of 100 × 50 m: a school on the left, a house on the right, and a street below them. */
const box = (x: number, y: number, size: number) => [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
const map: CityMap = {
  footways: [[{ x: 0, y: 0 }, { x: 100, y: 0 }]],
  facilities: [{ type: 'school', people: 9, footprint: box(0, 20, 30) }, { type: 'house', people: 4, footprint: box(80, 20, 10) }],
  lines: [{ kind: 'bus', path: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 0 }], stops: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }],
  lots: [],
  streets: [],
  crossings: [],
  busStops: [],
};
/** Person 1 walks, 2 and 3 ride a bus, and 4 drives and takes 6 along. */
const now: CityNow = {
  now: 0,
  holiday: false,
  raining: false,
  facilities: [{ open: false, inside: 0, awake: 0, waiting: 0, cars: 0 }, { open: true, inside: 5, awake: 0, waiting: 2, cars: 0 }],
  travellers: [{ citizen: 1, x: 40, y: 0 }, { citizen: 2, x: 60, y: 0 }, { citizen: 3, x: 60, y: 0 }, { citizen: 4, x: 20, y: 0 }, { citizen: 6, x: 20, y: 0 }, { citizen: 7, x: 80, y: 0 }],
  vehicles: [{ line: 0, start: 7 * HOUR, x: 60, y: 0, late: 0, riders: [2, 3] }, { line: 0, start: 8 * HOUR, x: 100, y: 0, late: 239_999, riders: [] }],
  waiting: [[0, 3]],
  events: [],
  rescue: [],
  lights: [],
  cars: [{ x: 20, y: 0, waits: true, people: [4, 6] }, { x: 80, y: 0, waits: false, people: [7] }],
};
/** 10 pixels per metre, with the margin of 16 pixels. */
const view = fitMap(map, 1032);

describe('fitMap', () => {
  it('has the whole width of the canvas, a margin, and north at the top', () => {
    expect(view).toMatchObject({ scale: 10, width: 1032, height: 532 });
    const rounded = (x: number, y: number): number[] => Object.values(toCanvas(view, { x, y })).map(Math.round);
    expect(rounded(0, 50)).toEqual([16, 16]);
    expect(rounded(100, 0)).toEqual([1016, 516]);
  });

  it('shows every point of the real district, on a small and a large canvas', () => {
    const { config, modules, simulation, queries } = loadCity(readFileSync(new URL('../../../packs/core/pack.json', import.meta.url), 'utf8'), 1);
    const sim = createSimulation(config, modules(), simulation);
    const district = queries['city.map'](sim, {}) as CityMap;
    const points = [...district.footways.flat(), ...district.facilities.flatMap((f) => f.footprint), ...district.lines.flatMap(({ path, stops }) => [...path, ...stops])];
    for (const width of [320, 2560]) {
      const v = fitMap(district, width);
      const outside = points.map((p) => toCanvas(v, p)).filter(({ x, y }) => x < 0 || y < 0 || x > v.width || y > v.height);
      expect(outside).toEqual([]);
    }
    // Everybody who is on the way in the morning can be clicked.
    sim.advanceTo(simTime(8 * HOUR));
    const morning = queries['city.now'](sim, {}) as CityNow;
    expect(morning.travellers.length).toBeGreaterThan(5);
    const v = fitMap(district, 1280);
    for (const t of morning.travellers) expect(pick(v, district, morning, toCanvas(v, t))?.kind).toMatch(/person|vehicle/);
  });
});

describe('pick', () => {
  const at = (x: number, y: number): Selection | undefined => pick(view, map, now, toCanvas(view, { x, y }));

  it('finds the nearest person or bus close to the point; riders are found by their bus', () => {
    expect(at(40.9, 0)).toEqual({ kind: 'person', citizen: 1 });
    expect(at(60, 0.5)).toEqual({ kind: 'vehicle', line: 0, start: 7 * HOUR });
    expect(at(41.1, 0)).toBeUndefined();
    // A car is found as its driver.
    expect(at(20.5, 0)).toEqual({ kind: 'person', citizen: 4 });
    const crowd: CityNow = { ...now, cars: [], travellers: [{ citizen: 1, x: 40, y: 0 }, { citizen: 4, x: 41, y: 0 }] };
    expect(pick(view, map, crowd, toCanvas(view, { x: 40.6, y: 0 }))).toEqual({ kind: 'person', citizen: 4 });
  });

  it('finds the building around the point, but first a person in front of it', () => {
    expect(at(1, 49)).toEqual({ kind: 'building', facility: 0 });
    expect(at(85, 25)).toEqual({ kind: 'building', facility: 1 });
    expect(at(31, 25)).toBeUndefined();
    expect(at(15, 19)).toBeUndefined();
    const inFront: CityNow = { ...now, travellers: [{ citizen: 9, x: 85, y: 25 }] };
    expect(pick(view, map, inFront, toCanvas(view, { x: 85, y: 25 }))).toEqual({ kind: 'person', citizen: 9 });
  });
});

describe('drawMap', () => {
  /** What was drawn: the numbers, and the colour of each filled shape, dot, box and outline. */
  function draw(selection?: Selection, person?: CityCitizen, shown = map, lights: CityNow['lights'] = [], at = now) {
    const drawn: string[] = [];
    const ctx: Record<string, unknown> = { globalAlpha: 1 };
    for (const name of ['clearRect', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'arc']) ctx[name] = () => undefined;
    ctx['fill'] = () => drawn.push(`fill ${ctx['fillStyle']} ${ctx['globalAlpha']}`);
    ctx['fillRect'] = () => drawn.push(`box ${ctx['fillStyle']}`);
    ctx['stroke'] = () => drawn.push(`line ${ctx['strokeStyle']}`);
    ctx['fillText'] = (text: string) => drawn.push(`text ${text}`);
    drawMap(ctx as unknown as CanvasRenderingContext2D, view, shown, { ...at, lights, waiting: shown.lines.map(() => [0, 3]) }, selection, person);
    return drawn;
  }
  const mark = '#d6006c';
  const marks = (...args: Parameters<typeof draw>): string[] => draw(...args).filter((d) => d.includes(mark));

  it('shows the people inside each building and the riders of each bus, and closed places paler', () => {
    const drawn = draw();
    expect(drawn.filter((d) => d.startsWith('text'))).toEqual(['text 0', 'text 5', 'text 3', 'text 2', 'text 0', 'text +3']);
    expect(drawn.filter((d) => d.endsWith('0.35'))).toHaveLength(1);
    // One dot: riders have none.
    expect(drawn.filter((d) => d === 'fill #1f4e9e 1')).toHaveLength(1);
    // Red where it waits.
    expect(drawn.filter((d) => d.startsWith('box')).slice(0, 2)).toEqual(['box #e02424', 'box #4a5160']);
    expect(marks()).toEqual([]);
  });

  it('draws bus lines under the streets, each in its colour, and a train above them', () => {
    const [bus] = map.lines;
    const drawn = draw(undefined, undefined, { ...map, lines: [{ ...bus!, kind: 'train' }, bus!, bus!] });
    expect(drawn.slice(0, 4)).toEqual(['line #f3c4b8', 'line #a9d3f0', 'line #cdd3db', 'line #7a4fb5']);
    // Three lines with two stops each.
    expect(drawn.slice(4, 16).filter((d) => d === 'fill #fff 1')).toHaveLength(6);
  });

  it('draws roads on their pavements, bus lines on the roads, and a light at each zebra crossing', () => {
    const [bus] = map.lines;
    const path = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    const zebra = [{ x: 50, y: 5 }, { x: 50, y: -5 }] as const;
    const shown = { ...map, lines: [bus!], streets: [{ path, main: true }], widths: { mainRoad: 13, otherRoad: 7, pavement: 3 }, crossings: [{ streets: [{ zebra, direction: 0 }, { zebra, direction: 1 }] }] } as const;
    expect(draw(undefined, undefined, shown, ['walk']).slice(0, 5)).toEqual(['line #e3dccb', 'line #cdd3db', 'line #f3c4b8', 'line #ffffff', 'line #ffffff']);
    // Green for the cars of one direction, of the other one, or of none.
    const colours = ([0, 1, 'walk', 'nobody'] as const).map((light) => draw(undefined, undefined, shown, [light]).filter((d) => /#17a34a|fill #e02424/.test(d)).map((d) => (d.includes('#17a34a') ? 'green' : 'red')));
    expect(colours).toEqual([['green', 'red'], ['red', 'green'], ['red', 'red'], ['red', 'red']]);
  });

  it('in the rain, it is darker, and who has an umbrella is under it', () => {
    const [first, ...others] = now.travellers;
    const drawn = draw(undefined, undefined, map, [], { ...now, raining: true, travellers: [first!, { citizen: 8, x: 50, y: 0, umbrella: true }, { ...others[0]!, umbrella: true }] });
    expect(drawn.filter((d) => d === 'box rgb(52 84 122 / 0.25)')).toHaveLength(1);
    // Nobody needs one in a bus.
    expect(drawn.filter((d) => /fill #(f08a24|1f4e9e) 1/.test(d))).toEqual(['fill #1f4e9e 1', 'fill #f08a24 1']);
    expect(draw().join()).not.toMatch(/rgb|#f08a24/);
  });

  it('draws all lots under the streets, as one shape', () => {
    const drawn = draw(undefined, undefined, { ...map, lots: [box(0, 0, 20), box(20, 0, 20)] });
    expect(drawn.slice(0, 2)).toEqual(['fill #eff4e9 1', 'line #d3dec6']);
    expect(drawn.slice(2)).toEqual(draw());
  });

  it('marks what is selected: a dot, a building, a bus, and the bus or the building of a person', () => {
    expect(marks({ kind: 'person', citizen: 1 })).toEqual([`fill ${mark} 1`]);
    expect(marks({ kind: 'person', citizen: 3 })).toEqual([`box ${mark}`]);
    expect(marks({ kind: 'person', citizen: 6 })).toEqual([`box ${mark}`]);
    expect(marks({ kind: 'person', citizen: 5 }, { place: 1 } as CityCitizen)).toEqual([`line ${mark}`]);
    expect(marks({ kind: 'building', facility: 0 })).toEqual([`line ${mark}`]);
    expect(marks({ kind: 'vehicle', line: 0, start: 8 * HOUR })).toEqual([`box ${mark}`]);
  });
});

it('describeCity gives the measurements of a generated city', () => {
  expect(describeCity(map)).toBe('');
  const measurements = { width: 757.3, height: 744.2, streets: 13352, blocks: 62, junctions: 64, fourWayJunctions: 26, lots: 486, blockArea: 8478, buildings: 184, beds: 1403, apartmentBeds: 848, businesses: 19, mainStreetBusinesses: 7 };
  expect(describeCity({ ...map, measurements })).toBe('757 × 744 m · 13.4 km of streets · 62 blocks of 0.8 hectares on average · 486 lots · 41% of the junctions are four-way · 184 buildings · 60% of the beds are in apartments · 37% of the businesses are on the main street');
});

it('readChoice reads the address, and is the district with seed 1 without one', () => {
  expect(readChoice('')).toEqual({ character: '', size: 'town', seed: 1, events: 'on' });
  expect(readChoice('?character=old-town&size=city&seed=7&events=off')).toEqual({ character: 'old-town', size: 'city', seed: 7, events: 'off' });
});

it('describeEvent says when something happens, what it is, and whether it is over', () => {
  const event = { type: 'bus-breakdown', x: 0, y: 0, from: 8.5 * 3_600_000, until: 8.5 * 3_600_000 + 20 * 60_000 };
  expect(describeEvent(event, event.from)).toBe('08:30 A bus broke down (until 08:50)');
  expect(describeEvent(event, event.until)).toBe('08:30 A bus broke down (over)');
});

describe('describeSelection', () => {
  const text = (selection: Selection | undefined, person?: CityCitizen): string[] => describeSelection(selection, map, now, person).split('\n');
  const nothing = { savings: 0, funding: 0, wage: 0, purchase: 0, pension: 0, childBenefit: 0, costs: 0, surplus: 0, support: 0, profit: 0, rent: 0, car: 0, holiday: 0, line: 0, grant: 0, fare: 0, outing: 0, unpaid: 0 };
  const student: CityCitizen = { stage: 'student', activity: 'walk', goal: 'study', hunger: 63.6, home: 1, duty: 0, portions: 7, money: 1234500, week: { ...nothing, wage: 27000, rent: -9450, purchase: -5000, outing: -1200, fare: -450, unpaid: 150 }, family: [2, 5], friends: [], company: [2] };

  it('describes a person on foot, in a bus and inside', () => {
    expect(text({ kind: 'person', citizen: 1 }, student)).toEqual([
      'Person 1: student',
      'Now: on the way to study',
      'Full: 64% (100% means not hungry)',
      'Home: building 1 (house)',
      'School: building 0 (school)',
      'Household: 7 meals and 12,345.00 in money',
      'Last week: wages 270.00, rent -94.50, shopping -50.00, cafés and outings -12.00, tickets -4.50, not paid, and forgiven, 1.50',
      'Outing today: none',
    ]);
    const outing = { activity: 'swim', place: 0, start: 14.5 * HOUR, end: 16 * HOUR, with: [5] };
    expect(text({ kind: 'person', citizen: 1 }, { ...student, outing }).at(-1)).toBe('Outing today: swimming in building 0 (school), from 14:30 to 16:00');
    expect(peopleAround({ ...student, outing })).toEqual([{ title: 'Family', people: [2, 5] }, { title: 'On the way with', people: [2] }, { title: 'Outing with', people: [5] }]);
    expect(text({ kind: 'person', citizen: 3 }, { ...student, line: 0 })[1]).toBe('Now: on the way to study, in bus 1');
    expect(text({ kind: 'person', citizen: 1 }, { ...student, line: 0 })[1]).toBe('Now: on the way to study, will take bus 1');
    expect(text({ kind: 'person', citizen: 6 }, student)[1]).toBe('Now: on the way to study, in a car that waits at a crossing');
    expect(text({ kind: 'person', citizen: 7 }, { ...student, car: 'road' }).filter((line) => line.includes('car') || line.includes('Car'))).toEqual(['Now: on the way to study, in a car', 'Car: on the road']);
    expect([1, 0].map((car) => text({ kind: 'person', citizen: 5 }, { ...student, car })[5])).toEqual(['Car: at home', 'Car: at building 0 (school)']);
    expect(text({ kind: 'person', citizen: 5 }, { ...student, activity: 'queue', goal: 'eat', waitsAt: 0 })[1]).toBe('Now: waiting to eat, in front of building 0 (school)');
    const { goal: _, ...inside } = student;
    expect(text({ kind: 'person', citizen: 5 }, { ...inside, activity: 'study', place: 0 })[1]).toBe('Now: studying in building 0 (school)');
    expect(text({ kind: 'person', citizen: 5 }, { ...inside, activity: 'sleep', place: 1 })[1]).toBe('Now: sleeping at home');
  });

  it('says when somebody should arrive, or has arrived, and from ten minutes on how late they are', () => {
    const at = (time: number, times: Partial<CityCitizen>): string => describeSelection({ kind: 'person', citizen: 1 }, map, { ...now, now: time }, { ...student, ...times }).split('\n')[2]!;
    const plannedArrival = 8 * HOUR + 5 * MINUTE;
    expect(at(8 * HOUR, { plannedArrival })).toBe('Should arrive at 08:05');
    expect(at(plannedArrival + 10 * MINUTE - 1, { plannedArrival })).toBe('Should arrive at 08:05');
    expect(at(plannedArrival + 12 * MINUTE, { plannedArrival })).toBe('Should arrive at 08:05, 12 minutes late');
    expect(at(9 * HOUR, { plannedArrival, actualArrival: plannedArrival - MINUTE })).toBe('Arrived at 08:04');
    expect(at(9 * HOUR, { plannedArrival, actualArrival: plannedArrival + 12 * MINUTE })).toBe('Arrived at 08:17, 12 minutes late');
  });

  it('describes somebody without work, and nobody', () => {
    expect(text({ kind: 'person', citizen: 5 }, { stage: 'retiree', activity: 'relax', hunger: 100, home: 1, place: 1, portions: 0, money: 0, week: nothing, family: [], friends: [], company: [] })[4]).toBe('Work: none');
    expect(text({ kind: 'person', citizen: 100 })).toEqual(['There is no person 100.']);
    expect(text(undefined)).toEqual(['Click on a person, a building, a bus stop, a bus, a train or a car.']);
  });

  it('says what a business and the city got and paid last week', () => {
    const last = (selection: Selection | undefined, week: Partial<CityCitizen['week']>): string[] => describeSelection(selection, map, now, undefined, undefined, undefined, { money: 5_000_000, week: { ...nothing, ...week } }).split('\n').slice(-2);
    expect(last({ kind: 'building', facility: 0 }, { purchase: 200000, costs: -80000, wage: -100000, surplus: -20000 })).toEqual(['Money: 50,000.00', 'Last week: sales 2,000.00, running costs -800.00, wages -1,000.00, left over, for its company -200.00']);
    expect(last({ kind: 'building', facility: 0 }, { funding: 100000, wage: -100000 })).toEqual(['Money: 50,000.00', 'Last week: from the city or from outside 1,000.00, wages -1,000.00']);
    expect(last({ kind: 'building', facility: 0 }, {})).toEqual(['Money: 50,000.00', 'Last week: no payday yet']);
    expect(last(undefined, { fare: 90000, grant: 10000, pension: -100000 })).toEqual(['The city has 50,000.00 in money', 'Last week: tickets 900.00, grant from outside 100.00, pensions -1,000.00']);
  });

  it('describes a bus stop with its lines, their directions, the next buses and who waits', () => {
    const back = { kind: 'bus' as const, path: [{ x: 100, y: 0 }, { x: 0, y: 0 }], stops: [{ x: 100, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 0 }] };
    const city: CityMap = { ...map, lines: [...map.lines, back], busStops: [{ x: 10, y: -5, angle: 0, calls: [{ line: 0, stop: 0 }, { line: 1, stop: 2 }] }, { x: 90, y: 5, angle: 0, calls: [{ line: 1, stop: 0 }] }, { x: 95, y: 5, angle: 0, calls: [{ line: 0, stop: 1 }] }] };
    const later: CityNow = { ...now, now: 22 * HOUR, waiting: [[3, 0], [1, 0, 0]] };
    const at = (stop: number, next?: number[]): string[] => describeSelection({ kind: 'stop', stop }, city, later, undefined, undefined, next).split('\n');
    const title = 'Bus stop, with the next buses by the timetable';
    // Line 2 ends there.
    expect(at(0, [22.25 * HOUR, 23 * HOUR])).toEqual([title, 'Bus 1 to the east: 22:15, 3 people wait']);
    expect(at(1, [30 * HOUR])).toEqual([title, 'Bus 2 to the north-west: 06:00 tomorrow, 1 person waits']);
    expect(at(1)).toEqual([title, 'Bus 2 to the north-west, 1 person waits']);
    expect(at(2, [23 * HOUR])).toEqual([title, 'The bus ends here']);
    // All who wait share the point of the stop, so a click there selects the stop.
    const crowd = { ...now, travellers: [{ citizen: 1, x: 10, y: -5 }] };
    expect(pick(view, city, crowd, toCanvas(view, { x: 10.2, y: -5 }))).toEqual({ kind: 'stop', stop: 0 });
    expect(pick(view, city, crowd, toCanvas(view, { x: 40, y: -5 }))).toBeUndefined();
  });

  it('describes a building and a bus', () => {
    expect(text({ kind: 'building', facility: 0 })).toEqual(['Building 0: school', 'Closed', 'People inside: 0']);
    expect(text({ kind: 'building', facility: 1 })).toEqual(['Building 1: house', 'Open', 'People inside: 5', 'Waiting outside: 2']);
    expect(text({ kind: 'vehicle', line: 0, start: 7 * HOUR })).toEqual(['Bus 1, the trip of 07:00', 'On time', 'Riders: person 2, person 3']);
    expect(text({ kind: 'vehicle', line: 0, start: 8 * HOUR })).toEqual(['Bus 1, the trip of 08:00', '3 min late', 'Riders: none']);
    expect(text({ kind: 'vehicle', line: 0, start: 9 * HOUR })).toEqual(['Bus 1, the trip of 09:00', 'Not on the road']);
  });
});
