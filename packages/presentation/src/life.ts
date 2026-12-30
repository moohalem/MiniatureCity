/** Draws people, cars, buses and trains where `motion` puts them, and the cars that stand beside the buildings. */
import { Vector3, type BufferGeometry, type Frustum, type Material, type Mesh, type Scene } from 'three';
import { Batch, type Colour } from './batch.js';
import type { Vector } from './camera.js';
import { chance } from './geometry.js';
import type { LightBox } from './light.js';
import type { Materials } from './materials.js';
import { makeModels, WAGON, WHEELS } from './models.js';
import { LENGTH, MOST_STEER, type Mover } from './motion.js';
import { KERB, ON_LOT } from './pick.js';
import { HAIRS, HOLDS, SKINS, TROUSERS } from './shaders.js';
import { TRACK_HEIGHT } from './track.js';
import type { Kind, Parking, Place } from './types.js';

const SHIRTS: readonly Colour[] = [[0.75, 0.18, 0.15], [0.16, 0.32, 0.62], [0.88, 0.87, 0.82], [0.2, 0.21, 0.24], [0.2, 0.48, 0.36], [0.9, 0.62, 0.16], [0.5, 0.25, 0.5], [0.35, 0.58, 0.72], [0.86, 0.5, 0.5], [0.45, 0.42, 0.36], [0.62, 0.66, 0.7], [0.28, 0.36, 0.2]];
const CARS: readonly Colour[] = [[0.8, 0.12, 0.1], [0.15, 0.3, 0.7], [0.92, 0.92, 0.9], [0.12, 0.12, 0.13], [0.66, 0.68, 0.7], [0.18, 0.5, 0.3], [0.95, 0.5, 0.1], [0.2, 0.6, 0.65], [0.55, 0.15, 0.4], [0.85, 0.75, 0.55]];
const BUSES: readonly Colour[] = [[0.85, 0.3, 0.2], [0.2, 0.45, 0.75], [0.92, 0.72, 0.2], [0.3, 0.6, 0.35]];
const UMBRELLAS: readonly Colour[] = [[0.72, 0.1, 0.12], [0.12, 0.2, 0.42], [0.09, 0.09, 0.1], [0.88, 0.7, 0.14], [0.16, 0.42, 0.34], [0.78, 0.78, 0.76], [0.45, 0.16, 0.36]];
const TRAIN: Colour = [0.86, 0.87, 0.88];
const FIRE_ENGINE: Colour = [0.78, 0.07, 0.06];
const STAGE_COLOUR: Colour = [0.32, 0.12, 0.2];
const SMOKE: Colour = [0.3, 0.3, 0.31];
/** So many clouds rise from a building, each for so many ms and so many metres, from this height on. */
const [PUFFS, RISES, HIGH, WINDOW] = [10, 7000, 14, 4.5];
/** Times the usual size of 1.72 m: small children, and all others from the first to the first and second number together. */
const [CHILD, SMALLEST, MORE] = [0.64, 0.93, 0.14];
/** One step of somebody with the size 1, in metres. */
const PACE = 0.78;
/** Up to these distances, people and cars have all of their parts, in metres. */
const NEAR: Readonly<Record<'person' | 'car', number>> = { person: 45, car: 70 };
/** Further away than this, somebody is smaller than a pixel. */
const GONE: Readonly<Record<Kind, number>> = { person: 900, car: 3000, bus: Infinity, train: Infinity, rescue: Infinity };

/** What is needed to draw something: `Mover` has all of it. */
export type Drawn = Pick<Mover, 'kind' | 'id' | 'x' | 'y' | 'angle' | 'way' | 'steer' | 'pace' | 'umbrella'> & { readonly up?: number };

/** How large somebody is. */
export const sizeOf = (id: number, isChild: boolean): number => (isChild ? CHILD : SMALLEST) + chance(id + 5) * (isChild ? 0.08 : MORE);
const MIDDLES: Readonly<Record<Kind, number>> = { person: 1, car: 0.8, bus: 1.6, train: TRACK_HEIGHT + 1.7, rescue: 1.6 };
/** The height of the middle of something above the ground of the city. */
export const middleUp = (kind: Kind): number => MIDDLES[kind];

/** The same things for the picture and for the shadows. */
interface Batches {
  readonly people: readonly Batch[];
  readonly farPeople: Batch;
  readonly umbrellas: Batch;
  readonly cars: readonly Batch[];
  readonly farCars: Batch;
  readonly buses: Batch;
  readonly wagons: Batch;
  readonly engines: Batch;
  readonly puffs: Batch;
  readonly stages: Batch;
}

export class Life {
  readonly meshes: readonly Mesh[];
  readonly #picture: Batches;
  readonly #shadows: Batches;
  readonly #parking: Parking;
  readonly #lines: number;
  /** The cars that stand beside the buildings, and those in the car parks by their drivers. */
  #parked: readonly (readonly [Place, number])[] = [];
  #inSpaces: ReadonlyMap<number, Place> = new Map();
  /** Small children. */
  readonly #children = new Set<number>();
  /** From 0 to 1: the later somebody opens their umbrella, the more it must rain. */
  rain = 0;
  /** The doors above which smoke rises, and the time in the city in ms. */
  smoke: readonly Pick<Place, 'x' | 'y'>[] = [];
  time = 0;
  /** The stages of today, and everybody who stands on and in front of them. */
  stages: readonly Place[] = [];
  audience: readonly Drawn[] = [];

  constructor(parking: Parking, lines: number, materials: Materials, scenes: { readonly picture: Scene; readonly shadows: Scene; readonly mirror: Scene }) {
    [this.#parking, this.#lines] = [parking, Math.max(1, lines)];
    const { people, cars, farPerson, farCar, bus, wagon, umbrella, engine, puff, stage } = makeModels();
    const batches = (near: boolean): Batches => {
      const of = (shapes: readonly BufferGeometry[]): Batch[] => shapes.map((shape) => new Batch(shape));
      return { people: near ? of(people) : [], farPeople: new Batch(farPerson), umbrellas: new Batch(umbrella), cars: near ? of(cars) : [], farCars: new Batch(farCar), buses: new Batch(bus), wagons: new Batch(wagon), engines: new Batch(engine), puffs: new Batch(puff), stages: new Batch(stage) };
    };
    // Nobody sees a nose in a shadow.
    [this.#picture, this.#shadows] = [batches(true), batches(false)];
    const add = (to: Batches, scene: Scene, material: Material): Mesh[] => {
      const meshes = listOf(to).map((batch) => batch.mesh(material));
      scene.add(...meshes);
      return meshes;
    };
    this.meshes = add(this.#picture, scenes.picture, materials.moving);
    add(this.#shadows, scenes.shadows, materials.movingShadow);
    add(this.#shadows, scenes.mirror, materials.moving);
  }

  /** How many cars stand at each building now, and which ones in the spaces of the car parks. */
  park(cars: readonly number[], inSpaces: ReadonlyMap<number, Place> = this.#inSpaces): void {
    // Chosen here and not in every picture, because most buildings have no car.
    this.#parked = cars.flatMap((count, facility) => {
      const places = this.#parking[facility] ?? [];
      return count === 0 || places[0]?.lane !== undefined ? [] : places.slice(0, count).map((place, i) => [place, facility * 17 + i] as const);
    });
    this.#inSpaces = inSpaces;
  }

  isChild(citizen: number): boolean {
    return this.#children.has(citizen);
  }

  /** These citizens are small children. */
  addChildren(citizens: Iterable<number>): void {
    for (const citizen of citizens) this.#children.add(citizen);
  }

  /** Chooses what the camera sees from `eye`. */
  pictureOf(movers: Iterable<Drawn>, sight: Frustum, eye: Vector, far = 1): void {
    const at = new Vector3();
    const { people, farPeople, umbrellas, cars, farCars, buses, wagons, engines } = this.#picture;
    for (const batch of listOf(this.#picture)) batch.clear();
    const distance = (x: number, y: number, up: number): number => Math.hypot(x - eye.x, y - eye.y, eye.up - up);
    const isSeen = ({ kind, x, y, up = 0 }: Pick<Drawn, 'kind' | 'x' | 'y' | 'up'>): boolean => {
      at.set(x, middleUp(kind) + up, -y);
      const room = -(LENGTH[kind] / 2 + 1);
      for (const plane of sight.planes) if (plane.distanceToPoint(at) <= room) return false;
      return distance(x, y, middleUp(kind) + up) < GONE[kind];
    };
    const draw = (thing: Drawn): void => {
      if (!isSeen(thing)) return;
      const { kind, id, x, y, up = 0 } = thing;
      if (kind === 'person') this.#person(distance(x, y, 1 + up) < NEAR.person * far ? people[chance(id + 31) < 0.45 ? 1 : 0]! : farPeople, umbrellas, thing);
      else if (kind === 'car') car(distance(x, y, 1) < NEAR.car * far ? cars[modelOf(id)]! : farCars, thing, id, 0.01 + up);
      else if (kind === 'bus') this.#bus(buses, thing);
      else if (kind === 'rescue') fireEngine(engines, thing);
      else train(wagons, thing);
    };
    for (const thing of movers) draw(thing);
    this.audience.forEach(draw);
    for (const place of this.stages) stageAt(this.#picture.stages, place);
    this.#eachParked((place, id) => {
      if (isSeen({ kind: 'car', ...place })) car(distance(place.x, place.y, 1) < NEAR.car * far ? cars[modelOf(id)]! : farCars, { ...place, way: 0, steer: 0 }, id, 0.01 + ON_LOT);
    });
    for (const door of this.smoke) smoke(this.#picture.puffs, door, this.time);
    for (const batch of listOf(this.#picture)) batch.finish();
  }

  /** Chooses what throws shadows in the box of the light. In a wide box, nothing that moves does. */
  shadowsOf(movers: Iterable<Drawn>, { middle, half }: LightBox, isWide: boolean): void {
    const { farPeople, umbrellas, farCars, buses, wagons, engines } = this.#shadows;
    for (const batch of listOf(this.#shadows)) batch.clear();
    const isNear = (x: number, y: number): boolean => Math.hypot(x - middle.x, y - middle.y) < half * 1.5 + LENGTH.train / 2;
    if (!isWide) {
      const draw = (thing: Drawn): void => {
        if (!isNear(thing.x, thing.y)) return;
        if (thing.kind === 'person') this.#person(farPeople, umbrellas, thing);
        else if (thing.kind === 'car') car(farCars, thing, thing.id, 0.01 + (thing.up ?? 0));
        else if (thing.kind === 'bus') this.#bus(buses, thing);
        else if (thing.kind === 'rescue') fireEngine(engines, thing);
        else train(wagons, thing);
      };
      for (const thing of movers) draw(thing);
      this.audience.forEach(draw);
      for (const place of this.stages) if (isNear(place.x, place.y)) stageAt(this.#shadows.stages, place);
      this.#eachParked((place, id) => void (isNear(place.x, place.y) && car(farCars, { ...place, way: 0, steer: 0 }, id, 0.01 + ON_LOT)));
    }
    for (const batch of listOf(this.#shadows)) batch.finish();
  }

  #eachParked(see: (place: Place, id: number) => void): void {
    this.#inSpaces.forEach(see);
    for (const [place, id] of this.#parked) see(place, id);
  }

  #person(batch: Batch, umbrellas: Batch, { id, x, y, angle, way, pace, umbrella, up = 0 }: Drawn): void {
    const size = sizeOf(id, this.#children.has(id));
    const colours = Math.floor(chance(id + 1) * TROUSERS) + TROUSERS * (Math.floor(chance(id + 2) * SKINS) + SKINS * Math.floor(chance(id + 3) * HAIRS));
    const step = ((way * Math.PI) / (PACE * size)) % (2 * Math.PI);
    // Stairs and platforms have a roof.
    const isOpen = umbrella && up === 0 && this.rain > 0.1 + 0.8 * chance(id + 6);
    batch.add(x, KERB + 0.03 + up, -y, size, step, colours + (isOpen ? HOLDS : 0), angle, SHIRTS[Math.floor(chance(id + 4) * SHIRTS.length)]!, pace);
    if (isOpen) umbrellas.add(x, KERB + 0.03, -y, size, step, 0, angle, UMBRELLAS[Math.floor(chance(id + 7) * UMBRELLAS.length)]!, pace);
  }

  #bus(batch: Batch, { id, x, y, angle, way, steer }: Drawn): void {
    batch.add(x, 0.01, -y, 1, (way / WHEELS.bus) % (2 * Math.PI), wheelsOf(steer), angle, BUSES[(id % this.#lines) % BUSES.length]!, 0);
  }
}

const listOf = ({ people, farPeople, umbrellas, cars, farCars, buses, wagons, engines, puffs, stages }: Batches): Batch[] => [...people, farPeople, umbrellas, ...cars, farCars, buses, wagons, engines, puffs, stages];
const modelOf = (id: number): number => Math.floor(chance(id + 11) * 3);

const wheelsOf = (steer: number): number => Math.max(-MOST_STEER, Math.min(MOST_STEER, steer));

function car(batch: Batch, { x, y, angle, way, steer }: Pick<Drawn, 'x' | 'y' | 'angle' | 'way' | 'steer'>, id: number, up: number): void {
  batch.add(x, up, -y, 1, (way / WHEELS.cars[modelOf(id)]!) % (2 * Math.PI), wheelsOf(steer), angle, CARS[Math.floor(chance(id + 12) * CARS.length)]!, 0);
}

function fireEngine(batch: Batch, { x, y, angle, way, steer }: Drawn): void {
  batch.add(x, 0.01, -y, 1, (way / WHEELS.bus) % (2 * Math.PI), wheelsOf(steer), angle, FIRE_ENGINE, 0);
}

const stageAt = (batch: Batch, { x, y, angle }: Place): void => batch.add(x, KERB, -y, 1, 0, 0, angle, STAGE_COLOUR, 0);

function smoke(batch: Batch, { x, y }: Pick<Place, 'x' | 'y'>, time: number): void {
  for (let i = 0; i < PUFFS; i++) {
    const t = (time / RISES + i / PUFFS) % 1;
    // The wind comes from the west. At the end, a cloud gets small and is gone.
    const size = (0.7 + 2.4 * t) * Math.min(1, 5 * (1 - t)) * (0.85 + 0.3 * chance(i));
    const light = 1 + 1.2 * t;
    batch.add(x + 6 * t * t + (chance(i + 20) - 0.5) * 2, WINDOW + HIGH * t, -(y + (chance(i + 40) - 0.5) * 2), size, 0, 0, i, SMOKE.map((c) => c * light) as unknown as Colour, 0);
  }
}

function train(batch: Batch, { x, y, angle }: Drawn): void {
  for (let far = (WAGON - LENGTH.train) / 2; far < LENGTH.train / 2; far += WAGON) batch.add(x + Math.cos(angle) * far, TRACK_HEIGHT, -(y + Math.sin(angle) * far), 1, 0, 0, angle, TRAIN, 0);
}
