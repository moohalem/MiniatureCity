/** The texts about the city, and about what is selected on the map. */
import type { CityCitizen, CityMap, CityNow } from '@cityscape/sim-host';
import { formatClock } from './clock-view.js';
import type { Selection } from './map.js';

const DOING: Readonly<Record<string, string>> = { sleep: 'sleeping', relax: 'relaxing', eat: 'eating', work: 'working', study: 'studying', shop: 'shopping', walk: 'on the way', queue: 'waiting', stroll: 'strolling', swim: 'swimming' };

/** The numbers that show the character of a generated city. Nothing for the authored district. */
export function describeCity({ measurements }: CityMap): string {
  if (measurements === undefined) return '';
  const { width, height, streets, blocks, junctions, fourWayJunctions, lots, blockArea, buildings, beds, apartmentBeds, businesses, mainStreetBusinesses } = measurements;
  const percent = (part: number, all: number): string => `${Math.round((100 * part) / all)}%`;
  const share = junctions === 0 ? '' : ` · ${percent(fourWayJunctions, junctions)} of the junctions are four-way`;
  return `${Math.round(width)} × ${Math.round(height)} m · ${(streets / 1000).toFixed(1)} km of streets · ${blocks} blocks of ${(blockArea / 10_000).toFixed(1)} hectares on average · ${lots} lots${share} · ${buildings} buildings · ${percent(apartmentBeds, beds)} of the beds are in apartments · ${percent(mainStreetBusinesses, businesses)} of the businesses are on the main street`;
}

/** `person` is the answer about the selected person; it is missing if there is nobody with that number. */
export function describeSelection(selection: Selection | undefined, map: CityMap, now: CityNow, person?: CityCitizen): string {
  if (selection === undefined) return 'Click on a person, a building, a bus or a car.';
  const building = (f: number): string => `building ${f} (${map.facilities[f]!.type})`;

  if (selection.kind === 'building') {
    const { open, inside, waiting } = now.facilities[selection.facility]!;
    return [`Building ${selection.facility}: ${map.facilities[selection.facility]!.type}`, open ? 'Open' : 'Closed', `People inside: ${inside}`, ...(waiting > 0 ? [`Waiting outside: ${waiting}`] : [])].join('\n');
  }
  if (selection.kind === 'bus') {
    const bus = now.buses.find((b) => b.trip === selection.trip);
    if (bus === undefined) return `Bus, trip ${selection.trip}\nNot on the road`;
    return `Bus, trip ${selection.trip}\nRiders: ${bus.riders.length === 0 ? 'none' : bus.riders.map((c) => `person ${c}`).join(', ')}`;
  }

  /** `14:30` */
  const time = (t: number): string => formatClock(t).slice(-8, -3);
  if (person === undefined) return `There is no person ${selection.citizen}.`;
  const { stage, activity, goal, hunger, home, duty, place, waitsAt, portions, money, outing, car } = person;
  const where = waitsAt !== undefined ? `, in front of ${building(waitsAt)}` : place === undefined ? '' : place === home ? ' at home' : ` in ${building(place)}`;
  const heading = goal === undefined ? '' : ` to ${goal}`;
  const inCar = now.cars.find((c) => c.people.includes(selection.citizen));
  const riding = now.buses.some((b) => b.riders.includes(selection.citizen)) ? ', in a bus' : inCar === undefined ? '' : inCar.waits ? ', in a car that waits at a crossing' : ', in a car';
  return [
    `Person ${selection.citizen}: ${stage}`,
    `Now: ${DOING[activity] ?? activity}${heading}${where}${riding}`,
    `Full: ${Math.round(hunger)}% (100% means not hungry)`,
    `Home: ${building(home)}`,
    `${stage === 'student' || stage === 'child' ? 'School' : 'Work'}: ${duty === undefined ? 'none' : building(duty)}`,
    ...(car === undefined ? [] : [`Car: ${car === 'road' ? 'on the road' : car === home ? 'at home' : `at ${building(car)}`}`]),
    `Household: ${portions} meals and ${(money / 100).toFixed(2)} in money`,
    `Outing today: ${outing === undefined ? 'none' : `${DOING[outing.activity] ?? outing.activity} in ${building(outing.place)}, from ${time(outing.start)} to ${time(outing.end)}`}`,
  ].join('\n');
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
