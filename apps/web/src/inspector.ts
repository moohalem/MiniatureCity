/** The texts about the city, and about what is selected on the map. */
import type { Mover } from '@cityscape/presentation';
import type { CityCitizen, CityMap, CityMoney, CityNow, CityStop } from '@cityscape/sim-host';
import { formatClock } from './clock-view.js';
import { minutesLate, type Selection } from './map.js';

const DOING: Readonly<Record<string, string>> = { sleep: 'sleeping', relax: 'relaxing', eat: 'eating', work: 'working', study: 'studying', shop: 'shopping', walk: 'on the way', queue: 'waiting', stroll: 'strolling', swim: 'swimming' };

/** The numbers that show the character of a generated city. Nothing for the authored district. */
export function describeCity({ measurements }: CityMap): string {
  if (measurements === undefined) return '';
  const { width, height, streets, blocks, junctions, fourWayJunctions, lots, blockArea, buildings, beds, apartmentBeds, businesses, mainStreetBusinesses } = measurements;
  const percent = (part: number, all: number): string => `${Math.round((100 * part) / all)}%`;
  const share = junctions === 0 ? '' : ` · ${percent(fourWayJunctions, junctions)} of the junctions are four-way`;
  return `${Math.round(width)} × ${Math.round(height)} m · ${(streets / 1000).toFixed(1)} km of streets · ${blocks} blocks of ${(blockArea / 10_000).toFixed(1)} hectares on average · ${lots} lots${share} · ${buildings} buildings · ${percent(apartmentBeds, beds)} of the beds are in apartments · ${percent(mainStreetBusinesses, businesses)} of the businesses are on the main street`;
}

/** `Bus 2`, or `Train 4`: the lines of a city have numbers that count from 1. */
const nameOf = ({ lines }: CityMap, line: number): string => `${lines[line]!.kind === 'train' ? 'Train' : 'Bus'} ${line + 1}`;

const COMPASS = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];

/** `Bus 2 to the north-east: 14:35, 4 people wait`: the direction is that of the next stop. A line that ends here has nobody who gets on. */
function describeStop(selected: number, map: CityMap, now: CityNow, next: CityStop['next'] | undefined): string {
  const DAY = 24 * 3_600_000;
  const rows = map.busStops[selected]!.calls.flatMap(({ line, stop }, i) => {
    const { stops } = map.lines[line]!;
    const [here, to] = [stops[stop]!, stops[stop + 1]];
    if (to === undefined) return [];
    const way = COMPASS[(Math.round(Math.atan2(to.y - here.y, to.x - here.x) / (Math.PI / 4)) + 8) % 8]!;
    const [at, waiting] = [next?.[i], now.waiting[line]![stop]!];
    const time = at === undefined ? '' : `: ${formatClock(at).slice(-8, -3)}${Math.floor(at / DAY) > Math.floor(now.now / DAY) ? ' tomorrow' : ''}`;
    return [`${nameOf(map, line)} to the ${way}${time}, ${waiting === 1 ? '1 person waits' : `${waiting === 0 ? 'nobody waits' : `${waiting} people wait`}`}`];
  });
  return ['Bus stop, with the next buses by the timetable', ...(rows.length === 0 ? ['The bus ends here'] : rows)].join('\n');
}

type Week = CityMoney['week'];
/** `1,234.50` */
const amount = (cents: number): string => (cents / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** `Last week: wages 270.00, rent -94.50`, without what is 0. Before the first payday, there is no last week. */
function describeWeek(week: Week, names: Partial<Record<keyof Week, string>>): string {
  if (Object.values(week).every((cents) => cents === 0)) return 'Last week: no payday yet';
  const items = (Object.entries(names) as [keyof Week, string][]).flatMap(([reason, name]) => (week[reason] === 0 ? [] : [`${name} ${amount(week[reason])}`]));
  return `Last week: ${items.length === 0 ? 'nothing' : items.join(', ')}`;
}
const HOUSEHOLD = { wage: 'wages', pension: 'pension', childBenefit: 'child benefit', rent: 'rent', car: 'car', purchase: 'shopping', outing: 'cafés and outings', fare: 'tickets', holiday: 'holiday outside the city', unpaid: 'not paid, and forgiven,' };
const BUSINESS = { purchase: 'sales', outing: 'sales', funding: 'from the city or from outside', costs: 'running costs', wage: 'wages', surplus: 'left over, for its company', support: 'help from its company' };
const CITY = { fare: 'tickets', grant: 'grant from outside', funding: 'school', pension: 'pensions', childBenefit: 'child benefit', line: 'buses and trains' };

/** `person` is the answer about the selected person; it is missing if there is nobody with that number. `money` is that of the selected business, or of the city if nothing is selected. `hidden` says why their car is not in the picture, and `next` when the next buses come to the selected stop. */
export function describeSelection(selection: Selection | undefined, map: CityMap, now: CityNow, person?: CityCitizen, hidden?: Mover['hidden'], next?: CityStop['next'], money?: CityMoney): string {
  if (selection === undefined) return ['Click on a person, a building, a bus stop, a bus, a train or a car.', ...(money === undefined ? [] : [`The city has ${amount(money.money)} in money`, describeWeek(money.week, CITY)])].join('\n');
  const building = (f: number): string => `building ${f} (${map.facilities[f]!.type})`;

  if (selection.kind === 'building') {
    const { open, inside, waiting, cars, parked } = now.facilities[selection.facility]!;
    const { type, spaces } = map.facilities[selection.facility]!;
    const owners = (parked ?? []).filter(({ comes }) => comes !== true).map(({ citizen }) => `person ${citizen}`);
    if (spaces !== undefined) return [`Building ${selection.facility}: ${type}`, `Cars: ${cars} in ${spaces} spaces`, ...(owners.length === 0 ? [] : [`Of: ${owners.join(', ')}`])].join('\n');
    return [`Building ${selection.facility}: ${type}`, open ? 'Open' : 'Closed', `People inside: ${inside}`, ...(waiting > 0 ? [`Waiting outside: ${waiting}`] : []), ...(money === undefined ? [] : [`Money: ${amount(money.money)}`, describeWeek(money.week, BUSINESS)])].join('\n');
  }
  if (selection.kind === 'stop') return describeStop(selection.stop, map, now, next);
  /** `14:30` */
  const time = (t: number): string => formatClock(t).slice(-8, -3);
  if (selection.kind === 'vehicle') {
    const { line, start } = selection;
    const title = `${nameOf(map, line)}, the trip of ${time(start)}`;
    const vehicle = now.vehicles.find((v) => v.line === line && v.start === start);
    if (vehicle === undefined) return `${title}\nNot on the road`;
    const { late, riders, broken } = vehicle;
    return [title, broken ? 'Broken down' : minutesLate(late) < 1 ? 'On time' : `${minutesLate(late)} min late`, `Riders: ${riders.length === 0 ? 'none' : riders.map((c) => `person ${c}`).join(', ')}`].join('\n');
  }

  if (person === undefined) return `There is no person ${selection.citizen}.`;
  const { stage, activity, goal, hunger, home, duty, place, waitsAt, portions, money: has, week, outing, car, line } = person;
  const where = waitsAt !== undefined ? `, in front of ${building(waitsAt)}` : place === undefined ? '' : place === home ? ' at home' : ` in ${building(place)}`;
  const heading = goal === undefined ? '' : ` to ${goal}`;
  const inCar = now.cars.find((c) => c.people.includes(selection.citizen));
  const vehicle = now.vehicles.find((v) => v.riders.includes(selection.citizen));
  const name = (l: number): string => nameOf(map, l).toLowerCase();
  const riding = vehicle !== undefined ? `, in ${name(vehicle.line)}` : line !== undefined ? `, will take ${name(line)}` : inCar === undefined ? '' : hidden === 'behind a full street' ? ', in a car that waits behind a full street' : inCar.waits ? ', in a car that waits at a crossing' : ', in a car';
  return [
    `Person ${selection.citizen}: ${stage}`,
    `Now: ${DOING[activity] ?? activity}${heading}${where}${riding}`,
    ...describeJourney(person, now.now),
    `Full: ${Math.round(hunger)}% (100% means not hungry)`,
    `Home: ${building(home)}`,
    `${stage === 'student' || stage === 'child' ? 'School' : 'Work'}: ${duty === undefined ? 'none' : building(duty)}`,
    ...(car === undefined ? [] : [`Car: ${car === 'road' ? 'on the road' : car === home ? 'at home' : `at ${building(car)}`}`]),
    `Household: ${portions} meals and ${amount(has)} in money`,
    describeWeek(week, HOUSEHOLD),
    `Outing today: ${outing === undefined ? 'none' : `${DOING[outing.activity] ?? outing.activity} in ${building(outing.place)}, from ${time(outing.start)} to ${time(outing.end)}`}`,
  ].join('\n');
}

/** From this delay on, in ms, the page says that somebody is late. Nothing in the simulation knows this number. */
const LATE = 10 * 60_000;
/** `Should arrive at 08:05, 12 minutes late`, and `Arrived at 08:17, 12 minutes late` as soon as they are there. */
function describeJourney({ plannedArrival: planned, actualArrival: arrived }: CityCitizen, now: number): string[] {
  if (planned === undefined) return [];
  const late = (arrived ?? now) - planned;
  const text = arrived === undefined ? `Should arrive at ${formatClock(planned).slice(-8, -3)}` : `Arrived at ${formatClock(arrived).slice(-8, -3)}`;
  return [`${text}${late < LATE ? '' : `, ${minutesLate(late)} minutes late`}`];
}

const EVENTS: Readonly<Record<string, string>> = { 'bus-breakdown': 'A bus broke down', 'fire-alarm': 'Fire alarm in a building', 'park-concert': 'Concert in a park' };

/** `17:20 A bus broke down (until 17:40)`. */
export function describeEvent({ type, from, until }: CityNow['events'][number], now: number): string {
  const time = (t: number): string => formatClock(t).slice(-8, -3);
  return `${time(from)} ${EVENTS[type] ?? type} (${now < until ? `until ${time(until)}` : 'over'})`;
}

/** The people around a person, for the links below the text. Without the groups that are empty. */
export function peopleAround({ family, friends, company, outing }: CityCitizen): { readonly title: string; readonly people: readonly number[] }[] {
  return [
    { title: 'Family', people: family },
    { title: 'Friends', people: friends },
    { title: 'On the way with', people: company },
    { title: 'Outing with', people: outing?.with ?? [] },
  ].filter(({ people }) => people.length > 0);
}
