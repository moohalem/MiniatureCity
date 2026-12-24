/** The text about what is selected on the map. */
import type { CityCitizen, CityMap, CityNow } from '@cityscape/sim-host';
import type { Selection } from './map.js';

const DOING: Readonly<Record<CityCitizen['activity'], string>> = { sleep: 'sleeping', relax: 'relaxing', eat: 'eating', work: 'working', study: 'studying', shop: 'shopping', walk: 'on the way' };

/** `person` is the answer about the selected person; it is missing if there is nobody with that number. */
export function describeSelection(selection: Selection | undefined, map: CityMap, now: CityNow, person?: CityCitizen): string {
  if (selection === undefined) return 'Click on a person, a building or a bus.';
  const building = (f: number): string => `building ${f} (${map.facilities[f]!.type})`;

  if (selection.kind === 'building') {
    const { open, inside } = now.facilities[selection.facility]!;
    return [`Building ${selection.facility}: ${map.facilities[selection.facility]!.type}`, open ? 'Open' : 'Closed', `People inside: ${inside}`].join('\n');
  }
  if (selection.kind === 'bus') {
    const bus = now.buses.find((b) => b.trip === selection.trip);
    if (bus === undefined) return `Bus, trip ${selection.trip}\nNot on the road`;
    return `Bus, trip ${selection.trip}\nRiders: ${bus.riders.length === 0 ? 'none' : bus.riders.map((c) => `person ${c}`).join(', ')}`;
  }

  if (person === undefined) return `There is no person ${selection.citizen}.`;
  const { stage, activity, goal, hunger, home, duty, place, portions, money } = person;
  const where = place === undefined ? '' : place === home ? ' at home' : ` in ${building(place)}`;
  const heading = goal === undefined ? '' : ` to ${goal}`;
  const riding = now.buses.some((b) => b.riders.includes(selection.citizen)) ? ', in a bus' : '';
  return [
    `Person ${selection.citizen}: ${stage}`,
    `Now: ${DOING[activity]}${heading}${where}${riding}`,
    `Full: ${Math.round(hunger)}% (100% means not hungry)`,
    `Home: ${building(home)}`,
    `${stage === 'student' ? 'School' : 'Work'}: ${duty === undefined ? 'none' : building(duty)}`,
    `Household: ${portions} meals and ${(money / 100).toFixed(2)} in money`,
  ].join('\n');
}
