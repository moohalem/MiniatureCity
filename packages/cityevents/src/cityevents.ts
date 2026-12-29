/**
 * The city events domain (ADR-043, EVENT_SYSTEM.md §2 and §3): what happens in the city today, by dice or by command.
 *
 * It only knows the events. Other domains read which effects are active now, and each of them decides what an effect means for its own state.
 * So nothing has to be undone when an event is over.
 */
import { commandKinds, CORE_PACK_ID, DOMAIN_ORDER, eventKinds, streamIds, type DomainModule } from '@cityscape/contracts';
import { DAY, dailyCounter, defineSchema, HOUR, KernelError, MINUTE, rand, simTime, type SimTime, type Table } from '@cityscape/kernel';
import { eventTypesSchema, type EventType } from './event-types.js';
import type { CityEvent, CityEventsPorts } from './ports.js';

const NAME = 'cityevents';

/**
 * One row for each event. `type` is the number of its type, and `place` that of a stop, counted over all lines. It is planned until `begins`, and over from `ends` on.
 * `comes` is 0 until its vehicle is known, and then when it is there.
 */
const CITY_EVENT = defineSchema({ name: 'cityEvent', version: 1, columns: { type: 'u8', place: 'u32', begins: 'f64', comes: 'f64', ends: 'f64' } } as const);

/** On a street of so many metres, two buses have room one behind the other, and the second one can drive out past the first one. */
const STREET = 60;

/** Every day at 03:00, before people plan their day. */
const EVENTS = eventKinds(NAME, { dice: 1001 });
const DICE_TIME = 3 * HOUR;
const STREAMS = streamIds(NAME, { dice: 1001 });
/** What is drawn for a type on a day. */
const [HAPPENS, WHEN, WHERE] = [0, 1, 2];

/** Starts an event of this type now, at a bus stop. */
export type StartEvent = { readonly k: 'startEvent'; readonly type: string; readonly line: number; readonly stop: number };
const COMMANDS = commandKinds(NAME, ['startEvent']);

/** The switch: this feature of a run's configuration lets events happen by dice. Commands always work. */
export const RANDOM_EVENTS = 'randomEvents';

const msOfDay = (hhmm: string): number => Number(hhmm.slice(0, 2)) * HOUR + Number(hhmm.slice(3)) * MINUTE;

export function createCityEvents(): DomainModule {
  let events!: Table<typeof CITY_EVENT, string>;
  let start!: () => void;
  let types!: readonly EventType[];
  const get = (event: number, column: keyof (typeof CITY_EVENT)['columns']): number => events.view().col(column).get(event);
  const typeOf = (event: number): EventType => types.find(({ number }) => number === get(event, 'type'))!;

  return {
    name: NAME,
    order: DOMAIN_ORDER.cityevents,
    register(ctx) {
      const { world, clock, scheduler, config } = ctx;
      types = eventTypesSchema.parse(ctx.packs.get(CORE_PACK_ID)?.sections['events']);
      events = ctx.createTable(CITY_EVENT);
      ctx.streams(STREAMS);
      const isCrossing: boolean[] = [];
      for (let s = 0; s < world.streetCount; s++) isCrossing[world.streetNode(s, 0)] = isCrossing[world.streetNode(s, world.streetNodeCount(s) - 1)] = true;
      /** Along its line, how far it is from a stop to the next crossing of streets, in metres. */
      const streetAfter = (line: number, stop: number): number => {
        let far = 0;
        for (let i = world.stopAt(line, stop); i + 1 < world.linePointCount(line); i++) {
          const [x, y] = [world.lineX(line, i + 1) - world.lineX(line, i), world.lineY(line, i + 1) - world.lineY(line, i)];
          far += Math.sqrt(x * x + y * y);
          if (isCrossing[world.lineNode(line, i + 1) ?? -1]) return far;
        }
        return Infinity;
      };
      /** All stops of all lines. A bus can break down between its first and its last stop, where the street is long enough for the next one behind it. */
      const stops = Array.from({ length: world.lineCount }, (_, line) => Array.from({ length: world.stopCount(line) }, (_, stop) => ({ line, stop }))).flat();
      const places = stops.flatMap(({ line, stop }, place) => (world.lineKind(line) === 'bus' && stop > 0 && stop < world.stopCount(line) - 1 && streetAfter(line, stop) >= STREET ? [place] : []));

      const begin = ({ number, limit }: EventType, place: number, at: number): void => {
        const event = events.index(events.alloc());
        events.col('type')[event] = number;
        events.col('place')[event] = place;
        events.col('begins')[event] = at;
        events.col('ends')[event] = at + limit * MINUTE;
      };
      /** An event that has been over for a day is forgotten. */
      const forget = (): void => {
        const old: ReturnType<typeof events.alloc>[] = [];
        events.forEachLive((event, handle) => {
          if (get(event, 'ends') <= clock.now - DAY) old.push(handle);
        });
        for (const handle of old) events.free(handle);
      };
      start = () => {
        if (config.features[RANDOM_EVENTS] === true) scheduler.schedule(simTime(DICE_TIME), EVENTS.ids.dice, 0);
      };
      ctx.events(EVENTS, () => {
        forget();
        for (const type of types) {
          const draw = (slot: number): number => rand(config.seed, STREAMS.ids.dice, type.number, dailyCounter(clock.day, slot));
          if (100 * draw(HAPPENS) >= type.chance || places.length === 0) continue;
          const [from, to] = [msOfDay(type.between[0]), msOfDay(type.between[1])];
          begin(type, places[Math.floor(draw(WHERE) * places.length)]!, clock.day * DAY + from + Math.floor(draw(WHEN) * (to - from)));
        }
        scheduler.schedule(simTime(clock.now + DAY), EVENTS.ids.dice, 0);
      });
      ctx.commands<StartEvent>(COMMANDS, ({ type: id, line, stop }) => {
        // Commands come from a client, so a bad one is ignored.
        const type = types.find((t) => t.id === id);
        const place = places.find((p) => stops[p]!.line === line && stops[p]!.stop === stop);
        if (type === undefined || place === undefined) return;
        forget();
        begin(type, place, clock.now);
      });

      const read: CityEventsPorts['read'] = {
        waitingAt: (effect, line, stop, comes) => {
          let first: number | undefined;
          events.view().forEachLive((event) => {
            const at = stops[get(event, 'place')]!;
            if (at.line !== line || at.stop !== stop || get(event, 'comes') !== 0 || typeOf(event).effect !== effect) return;
            if (get(event, 'begins') > clock.now || comes + typeOf(event).stays * MINUTE > get(event, 'ends')) return;
            if (first === undefined || get(event, 'begins') < get(first, 'begins')) first = event;
          });
          return first;
        },
        list: () => {
          const list: CityEvent[] = [];
          events.view().forEachLive((event) => {
            const { line, stop } = stops[get(event, 'place')]!;
            const comes = get(event, 'comes');
            list.push({ type: typeOf(event).id, at: { line, stop }, begins: get(event, 'begins'), ...(comes === 0 ? {} : { comes }), ends: get(event, 'ends') });
          });
          return list.sort((a, b) => a.begins - b.begins);
        },
      };
      const request: CityEventsPorts['request'] = {
        vehicleComes: (event, comes): SimTime => {
          if (get(event, 'comes') !== 0) throw new KernelError('state', `the vehicle of event ${event} is known already`);
          const ends = simTime(comes + typeOf(event).stays * MINUTE);
          events.col('comes')[event] = comes;
          events.col('ends')[event] = ends;
          return ends;
        },
      };
      ctx.exposePorts<CityEventsPorts['read'], CityEventsPorts['request']>({ read, request });
    },
    init: () => start(),
    checkInvariants() {
      const problems: string[] = [];
      events.view().forEachLive((event) => {
        const [begins, comes, ends] = [get(event, 'begins'), get(event, 'comes'), get(event, 'ends')];
        if (ends > begins + typeOf(event).limit * MINUTE) problems.push(`event ${event} ends after its time limit`);
        if (comes !== 0 && (comes < begins || comes >= ends)) problems.push(`the vehicle of event ${event} comes at ${comes}, not between ${begins} and ${ends}`);
      });
      return problems;
    },
  };
}
