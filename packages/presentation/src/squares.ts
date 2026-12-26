/** Everything that stands in the city, sorted into squares, so that only the squares in sight are drawn (PHASE_6_PLAN.md §2, `scene`). */
import { Box3, Vector3 } from 'three';
import { thing, type Colour } from './batch.js';

/** In metres. All trees of a square have the same level of detail, so it is smaller than the 200 m of the plan. */
const SIDE = 40;
/** A thing belongs to the square of its middle, and can be this much wider. */
const OVER = 20;

export interface Square {
  readonly middle: Vector3;
  readonly box: Box3;
  /** The numbers of its things, by kind. */
  readonly things: readonly Float32Array[];
}

export class Squares {
  readonly #kinds: number;
  readonly #lists = new Map<string, { readonly x: number; readonly z: number; top: number; readonly things: number[][] }>();

  /** `kinds` is how many different shapes there are. */
  constructor(kinds: number) {
    this.#kinds = kinds;
  }

  add(kind: number, x: number, up: number, z: number, width: number, height: number, depth: number, angle: number, colour: Colour, look: number): void {
    const [i, j] = [Math.floor(x / SIDE), Math.floor(z / SIDE)];
    let square = this.#lists.get(`${i} ${j}`);
    if (square === undefined) this.#lists.set(`${i} ${j}`, (square = { x: i * SIDE, z: j * SIDE, top: 0, things: Array.from({ length: this.#kinds }, () => []) }));
    square.things[kind]!.push(...thing(x, up, z, width, height, depth, angle, colour, look));
    // A tree is up to 2.5 times as high as its size.
    square.top = Math.max(square.top, up + height * 2.5);
  }

  finish(): readonly Square[] {
    return [...this.#lists.values()].map(({ x, z, top, things }) => ({
      middle: new Vector3(x + SIDE / 2, 0, z + SIDE / 2),
      box: new Box3(new Vector3(x - OVER, 0, z - OVER), new Vector3(x + SIDE + OVER, top, z + SIDE + OVER)),
      things: things.map((numbers) => new Float32Array(numbers)),
    }));
  }
}
