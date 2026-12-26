/** Many things of one shape, drawn in one go. */
import { BufferGeometry, Float32BufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh, type Material } from 'three';

export type Colour = readonly [number, number, number];

/** Numbers for each thing: where it is, how large, its turn, its colour and its look (shaders.ts). */
const SIZE = 11;
const PARTS = [['iPos', 3, 0], ['iScl', 3, 3], ['iRot', 1, 6], ['iCol', 3, 7], ['iMat', 1, 10]] as const;

/** The numbers of one thing. In the metres of the scene: `x` to the east, `up`, and `z` to the south. */
export const thing = (x: number, up: number, z: number, width: number, height: number, depth: number, angle: number, colour: Colour, look: number): readonly number[] => [x, up, z, width, height, depth, angle, ...colour, look];

export class Batch {
  readonly geometry = new InstancedBufferGeometry();
  #numbers = new Float32Array(SIZE * 16);
  #count = 0;
  /** How many things the buffer on the graphics chip can hold. */
  #room = 0;

  constructor(shape: BufferGeometry) {
    // Its own copy: when a batch grows, Three.js deletes the buffers of its shape, and another batch may still need them.
    for (const [name, attribute] of Object.entries(shape.attributes)) this.geometry.setAttribute(name, attribute.clone());
    this.geometry.setIndex(shape.index?.clone() ?? null);
    this.geometry.instanceCount = 0;
  }

  get count(): number {
    return this.#count;
  }

  add(...of: Parameters<typeof thing>): void {
    this.copy(thing(...of));
  }

  /** Adds the numbers of any number of things. */
  copy(numbers: ArrayLike<number>): void {
    const at = this.#count * SIZE;
    if (at + numbers.length > this.#numbers.length) {
      const more = new Float32Array(Math.max(this.#numbers.length * 2, at + numbers.length));
      more.set(this.#numbers);
      this.#numbers = more;
    }
    this.#numbers.set(numbers, at);
    this.#count += numbers.length / SIZE;
  }

  clear(): void {
    this.#count = 0;
  }

  /** Sends all things to the graphics chip. */
  finish(): void {
    const old = this.geometry.getAttribute('iPos') as InterleavedBufferAttribute | undefined;
    if (old === undefined || this.#room * SIZE < this.#numbers.length) {
      // A buffer cannot grow, so there is a new one.
      if (old !== undefined) this.geometry.dispose();
      const buffer = new InstancedInterleavedBuffer(this.#numbers, SIZE, 1);
      this.#room = this.#numbers.length / SIZE;
      for (const [name, size, offset] of PARTS) this.geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, size, offset));
    } else {
      const buffer = old.data as InstancedInterleavedBuffer;
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, this.#count * SIZE);
      buffer.needsUpdate = true;
    }
    this.geometry.instanceCount = this.#count;
  }

  mesh(material: Material): Mesh {
    return meshOf(this.geometry, material);
  }
}

/** The shaders find the places by themselves, so Three.js cannot know what is outside of the picture. */
export function meshOf(geometry: BufferGeometry, material: Material): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** A shape with flat sides, from its triangles. */
export function flatShape(corners: readonly (readonly [number, number, number])[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(corners.flat(), 3));
  geometry.computeVertexNormals();
  return geometry;
}
