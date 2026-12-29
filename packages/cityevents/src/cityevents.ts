/**
 * The city events domain (ADR-043, EVENT_SYSTEM.md §2 and §3): what happens in the city today, by dice or by command.
 *
 * It only knows the events. Other domains read which effects are active now, and each of them decides what an effect means for its own state.
 * So nothing has to be undone when an event is over.
 */
import { commandKinds, CORE_PACK_ID, DOMAIN_ORDER, eventKinds, messageKinds, streamIds, type DomainModule } from '@cityscape/contracts';
import { DAY, dailyCounter, defineSchema, HOUR, KernelError, MINUTE, rand, simTime, type SimTime, type Table } from '@cityscape/kernel';
import { z } from 'zod';
import { eventTypesSchema, type EventType } from './event-types.js';
import type { CityEvent, CityEventsMessages, CityEventsPorts, Invitation } from './ports.js';

const NAME = 'cityevents';

/**
 * One row for each event. `type` is the number of its type, and `place` that of a building, or of a stop, counted over all lines. It is planned until `begins`, and over from `ends` on.
 * `comes` is 0 until its vehicle is known, and then when it is there.
 */
const CITY_EVENT = defineSchema({ name: 'cityEvent', version: 1, columns: { type: 'u8', place: 'u32', begins: 'f64', comes: 'f64', ends: 'f64' } } as const);

/** On a street of so many metres, two buses have room one behind the other, and the second one can drive out past the first one. */
const STREET = 60;

/** The larger room of an invitation is there so long before it begins. */
const EARLY = HOUR;

/** `dice`: every day at 03:00, before people plan their day. `begins` and `ends`: the row `target` of an event that closes a building. An invitation has only `begins`, when there is more room. */
const EVENTS = eventKinds(NAME, { dice: 1001, begins: 1002, ends: 1003 });
const MESSAGES = messageKinds<CityEventsMessages>()(NAME, ['buildingCloses', 'buildingOpens', 'moreRoom']);
const DICE_TIME = 3 * HOUR;
const STREAMS = streamIds(NAME, { dice: 1001 });
/** What is drawn for a type on a day. */
const [HAPPENS, WHEN, WHERE] = [0, 1, 2];

/** Starts an event of this type now, at a bus stop or in a building. An invitation is for the next evening that people have not planned yet. */
export type StartEvent = { readonly k: 'startEvent'; readonly type: string } & ({ readonly line: number; readonly stop: number } | { readonly facility: number });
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

  /** How long the vehicle of an event stays. */
  const staysOf = (event: number): number => {
    const type = typeOf(event);
    if (type.effect === 'invitation') throw new KernelError('state', `event ${event} has no vehicle`);
    return type.stays;
  };
  /** After so many minutes, an event is over in any case. */
  const lastsOf = (type: EventType): number => (type.effect === 'invitation' ? type.minutes : type.limit);
  const eachInvitation = (see: (event: number, type: EventType & { effect: 'invitation' }) => void): void =>
    events.view().forEachLive((event) => {
      const type = typeOf(event);
      if (type.effect === 'invitation') see(event, type);
    });
  /** Is this already known? One park has one concert in an evening. */
  const isInvited = (type: EventType, place: number, begins: number): boolean => {
    let is = false;
    if (type.effect === 'invitation') eachInvitation((event) => void (is ||= get(event, 'place') === place && get(event, 'begins') === begins));
    return is;
  };

  return {
    name: NAME,
    order: DOMAIN_ORDER.cityevents,
    register(ctx) {
      const { world, clock, scheduler, config } = ctx;
      const messages = ctx.messages(MESSAGES);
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

      const buildingTypes = z.array(z.looseObject({ id: z.string() })).parse(ctx.packs.get(CORE_PACK_ID)?.sections['facilityTypes']).map(({ id }) => id);
      const buildings = Array.from({ length: world.facilityCount }, (_, facility) => facility);
      /** Where it can happen, on a day of this kind or on any day. */
      const placesOf = (type: EventType, dayKind?: 'weekday' | 'weekend'): readonly number[] => {
        if (type.effect === 'busOutOfService') return places;
        const at = dayKind === undefined ? [...type.at.weekday, ...type.at.weekend] : type.at[dayKind];
        return buildings.filter((facility) => at.includes(buildingTypes[world.facilityType(facility)]!));
      };
      /** The events that close this building now. */
      const closing = (facility: number): number[] => {
        const out: number[] = [];
        events.view().forEachLive((event) => {
          if (get(event, 'place') === facility && typeOf(event).effect === 'closed' && get(event, 'begins') <= clock.now && clock.now < get(event, 'ends')) out.push(event);
        });
        return out;
      };
      const closes = (event: number): void => {
        messages.send('buildingCloses', { event, facility: get(event, 'place'), latest: get(event, 'ends') - staysOf(event) * MINUTE });
        scheduler.schedule(simTime(get(event, 'ends')), EVENTS.ids.ends, event);
      };

      const begin = (type: EventType, place: number, at: number): void => {
        const { number, effect } = type;
        const event = events.index(events.alloc());
        events.col('type')[event] = number;
        events.col('place')[event] = place;
        events.col('begins')[event] = at;
        events.col('comes')[event] = 0;
        events.col('ends')[event] = at + lastsOf(type) * MINUTE;
        if (effect === 'invitation') scheduler.schedule(simTime(at - EARLY), EVENTS.ids.begins, event);
        if (effect !== 'closed') return;
        if (at === clock.now) closes(event);
        else scheduler.schedule(simTime(at), EVENTS.ids.begins, event);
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
      ctx.events(EVENTS, ({ kind, target }) => {
        if (kind === EVENTS.ids.begins) return typeOf(target).effect === 'closed' ? closes(target) : messages.send('moreRoom', { facility: get(target, 'place') });
        if (kind === EVENTS.ids.ends) {
          // Its end can have changed since this was planned.
          if (get(target, 'ends') === clock.now && closing(get(target, 'place')).length === 0) messages.send('buildingOpens', { facility: get(target, 'place') });
          return;
        }
        forget();
        for (const type of types) {
          const draw = (slot: number): number => rand(config.seed, STREAMS.ids.dice, type.number, dailyCounter(clock.day, slot));
          const at = placesOf(type, clock.dayKind);
          if (100 * draw(HAPPENS) >= type.chance || at.length === 0) continue;
          const [from, to] = (type.effect === 'invitation' ? [type.starts, type.starts] : type.between).map(msOfDay) as [number, number];
          const [place, begins] = [at[Math.floor(draw(WHERE) * at.length)]!, clock.day * DAY + from + Math.floor(draw(WHEN) * (to - from))];
          if (!isInvited(type, place, begins)) begin(type, place, begins);
        }
        scheduler.schedule(simTime(clock.now + DAY), EVENTS.ids.dice, 0);
      });
      ctx.commands<StartEvent>(COMMANDS, (command) => {
        // Commands come from a client, so a bad one is ignored.
        const type = types.find(({ id }) => id === command.type);
        if (type === undefined) return;
        const isThere = (place: number): boolean => ('facility' in command ? type.effect !== 'busOutOfService' && place === command.facility : type.effect === 'busOutOfService' && stops[place]!.line === command.line && stops[place]!.stop === command.stop);
        const place = placesOf(type).find(isThere);
        if (place === undefined) return;
        forget();
        if (type.effect !== 'invitation') return begin(type, place, clock.now);
        const begins = (clock.timeOfDay < DICE_TIME ? clock.day : clock.day + 1) * DAY + msOfDay(type.starts);
        if (!isInvited(type, place, begins)) begin(type, place, begins);
      });

      const read: CityEventsPorts['read'] = {
        waitingAt: (effect, line, stop, comes) => {
          let first: number | undefined;
          events.view().forEachLive((event) => {
            if (typeOf(event).effect !== effect || get(event, 'comes') !== 0) return;
            const at = stops[get(event, 'place')]!;
            if (at.line !== line || at.stop !== stop) return;
            if (get(event, 'begins') > clock.now || comes + staysOf(event) * MINUTE > get(event, 'ends')) return;
            if (first === undefined || get(event, 'begins') < get(first, 'begins')) first = event;
          });
          return first;
        },
        closedSince: (facility) => {
          const begins = closing(facility).map((event) => get(event, 'begins'));
          return begins.length === 0 ? undefined : Math.min(...begins);
        },
        invitations: () => {
          const out: Invitation[] = [];
          eachInvitation((event, { leaves }) => {
            const [begins, ends] = [get(event, 'begins'), get(event, 'ends')];
            if (begins > clock.now && begins < (clock.day + 1) * DAY) out.push({ facility: get(event, 'place'), begins, ends, leaves: leaves * MINUTE });
          });
          return out;
        },
        roomIn: (facility, isLeaving = false) => {
          let most: number | undefined;
          eachInvitation((event, { room }) => {
            if (get(event, 'place') === facility && get(event, 'begins') - EARLY <= clock.now && (isLeaving || clock.now < get(event, 'ends'))) most = Math.max(most ?? 0, room);
          });
          return most;
        },
        list: () => {
          const list: CityEvent[] = [];
          events.view().forEachLive((event) => {
            const [type, place] = [typeOf(event), get(event, 'place')];
            const comes = get(event, 'comes');
            list.push({ type: type.id, at: type.effect === 'busOutOfService' ? stops[place]! : { facility: place }, begins: get(event, 'begins'), ...(comes === 0 ? {} : { comes }), ends: get(event, 'ends') });
          });
          return list.sort((a, b) => a.begins - b.begins);
        },
      };
      const request: CityEventsPorts['request'] = {
        vehicleComes: (event, comes): SimTime => {
          if (get(event, 'comes') !== 0) throw new KernelError('state', `the vehicle of event ${event} is known already`);
          const ends = simTime(comes + staysOf(event) * MINUTE);
          events.col('comes')[event] = comes;
          events.col('ends')[event] = ends;
          if (typeOf(event).effect === 'closed') scheduler.schedule(ends, EVENTS.ids.ends, event);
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
        if (ends > begins + lastsOf(typeOf(event)) * MINUTE) problems.push(`event ${event} ends after its time limit`);
        if (comes !== 0 && (comes < begins || comes >= ends)) problems.push(`the vehicle of event ${event} comes at ${comes}, not between ${begins} and ${ends}`);
      });
      return problems;
    },
  };
}
