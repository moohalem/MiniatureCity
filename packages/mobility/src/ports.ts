/** What other domains may use of `mobility`: its ports and its messages (ARCHITECTURE.md §5 rule 2). */
import type { EntryResult } from '@cityscape/facilities/ports';
import type { Duration } from '@cityscape/kernel';
import type { Moves } from './moves.js';

type Position = { readonly x: number; readonly y: number };

/** Who has green at a crossing: the cars of one of its two directions, everybody on foot, or nobody for a moment. */
export type Light = 0 | 1 | 'walk' | 'nobody';

/** Facilities are world indexes. A traveller is a citizen's row index, as in `facilities`. */
export type MobilityPorts = {
  read: {
    /** How long the walk between two facilities takes, in ms. 0 from a place to itself. */
    walkTime(from: number, to: number): Duration;
    /**
     * The ways to `to` from where the traveller is now, in ms. `ride` is the best way with one or two lines of public transport, from now to the
     * entrance, with walking and waiting. It is missing if it does not save enough time compared with walking, or nothing comes any more today. It is
     * the time by the timetable: a late or a full bus makes it longer. `drive` is the walk to their car, getting in, the way with an average wait at
     * the lights, and parking; it is missing without a car, and if it stands at `to`. Throws where `start` would.
     */
    options(traveller: number, to: number): { readonly walk: Duration; readonly ride?: Duration; readonly drive?: Duration };
    /** How long a drive between two facilities takes for a car that stands at the first one, in ms, with getting in, an average wait at the lights, and parking, and at both ends with the walk to the nearest car park. 0 from a place to itself. */
    driveTime(from: number, to: number): Duration;
    /** The facility for which their car is parked, whether it stands there or in a car park near it, or `'road'` from getting in until it is parked; `undefined` if they have none. */
    carOf(traveller: number): number | 'road' | undefined;
    /** Where the car itself stands: in a space of a car park, or at the building for which it is parked. `undefined` if they have none, or it is on the road. */
    carStands(traveller: number): { readonly facility: number; readonly space?: number } | undefined;
    /** The space to which the car is on its way, from getting in until it is parked. `undefined` without one. */
    carComesTo(traveller: number): { readonly facility: number; readonly space: number } | undefined;
    /** Every car on the road, in metres, and the people in it, the driver first. `waits`: it stands at a crossing. */
    cars(): readonly { readonly x: number; readonly y: number; readonly waits: boolean; readonly people: readonly number[] }[];
    /** The question `city.moves` of the view: what everybody and everything outside of the buildings has begun since the `now` of the last answer. With 0, it is everybody and everything. */
    moves(since: number): Moves;
    /** Where a traveller on a journey is now, in metres; `undefined` if they are on none. */
    positionOf(traveller: number): { readonly x: number; readonly y: number } | undefined;
    /** The facility at whose entrance the traveller has arrived, if they have not gone in. */
    standsAt(traveller: number): number | undefined;
    /**
     * The times of their journey, or of the last one: when they left the place, when they thought then that they would arrive, as `options` said when they left the place, and when they stood at the entrance.
     * Whoever has no `actualArrival` yet and should be there by now is late. `undefined` before their first journey.
     */
    journeyTimes(traveller: number): { readonly began: number; readonly plannedArrival: number; readonly actualArrival?: number } | undefined;
    /** With whom they travel, if somebody took them along with `start`. Until they arrive. */
    leaderOf(traveller: number): number | undefined;
    /**
     * Every bus and train on the road, in metres, and the travellers aboard. `line` is that of the world, and `start` when the trip started: no two are the same in
     * both. `late` is how late it opened its doors the last time, in ms. `broken`: its trip ends at the stop where it is, or to which it is on its way.
     */
    vehicles(): readonly { readonly line: number; readonly start: number; readonly x: number; readonly y: number; readonly late: number; readonly broken?: true; readonly riders: readonly number[] }[];
    /** Every fire engine on its way to a building, in front of it, or on its way back, in metres. */
    rescue(): readonly { readonly building: number; readonly x: number; readonly y: number; readonly isThere: boolean }[];
    /** The line that the traveller rides on, waits for or walks to; `undefined` for everybody else. */
    lineOf(traveller: number): number | undefined;
    /** How many people wait at each stop of each line. */
    waiting(): readonly (readonly number[])[];
    /** The crossings with traffic lights, and for each of their streets the two ends of the zebra crossing, in metres, and to which direction it belongs. It never changes during a run. */
    crossings(): readonly { readonly streets: readonly { readonly zebra: readonly [Position, Position]; readonly direction: 0 | 1 }[] }[];
    /** Every place where buses stop: the middle of the pavement where people wait, the direction in which the buses drive on, and which lines stop here at which of their stops. Empty in a world without streets. It never changes during a run. */
    busStops(): readonly { readonly x: number; readonly y: number; readonly angle: number; readonly calls: readonly { readonly line: number; readonly stop: number }[] }[];
    /** When the next bus or train of the line should come to its stop by the timetable, in game time in ms. After the last one of a day, it is the first one of the next day. */
    nextAt(line: number, stop: number): number;
    isRaining(): boolean;
    /** Half of the people have an umbrella, and those who come along are under that of the one who leads. Whoever has none hurries. */
    isUnderUmbrella(traveller: number): boolean;
    /** Who has green now at each of them. */
    lights(): readonly Light[];
  };
  request: {
    /** Leaves the facility and stands at its first entrance, as if they had just arrived there. Throws if they are inside none. */
    goOutside(traveller: number): void;
    /**
     * Sets off from where the traveller is: the facility they are in, the entrance they stand at, or the
     * stop where they wait. Throws for `'ride'` if nothing comes any more today, and for `'drive'` if `options` has none. A driver walks to
     * their car first, if it stands elsewhere. Whoever gets off a bus or a train looks again, and takes the next line if it is sooner than walking.
     *
     * The companions come along: they are in the same place, or stand in front of it. Until they arrive, they are always
     * where the traveller is, also in the car, and get into a bus or a train together or not at all. At a stop, those who wait with the traveller go on
     * with them, and nobody can join.
     */
    start(traveller: number, to: number, by: 'walk' | 'ride' | 'drive', companions?: readonly number[]): void;
    /** Gives somebody without a car one that stands at the facility. For the start of a run; throws in a world without streets. */
    giveCar(traveller: number, facility: number): void;
    /** Goes in where the traveller has arrived, with companions who stand there too: everybody or nobody. Unless admitted, they stay at the entrance. */
    enter(traveller: number, activity: string, companions?: readonly number[]): EntryResult;
  };
};

export type MobilityMessages = {
  /**
   * The traveller stands at an entrance of the facility. They go in with `enter`, or set off again. Companions hear it
   * one after the other, and whoever took them along comes last. The times are those of `journeyTimes`.
   */
  journeyArrived: { readonly traveller: number; readonly facility: number; readonly began: number; readonly plannedArrival: number; readonly actualArrival: number };
  /**
   * The bus or train was full, or none comes any more today because the rain made them late or the last one broke down. The traveller on the way to `facility` still waits at the stop. They keep their
   * place in the queue, or set off again with `start`. After the last one of the day, they must set off.
   */
  boardingDenied: { readonly traveller: number; readonly facility: number };
  /** The traveller gets into a bus or a train for the first time on this journey. Companions hear it too, each for themselves. */
  boarded: { readonly traveller: number; readonly line: number };
};
