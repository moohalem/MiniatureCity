/** The meshes of a city (PHASE_6_PLAN.md §2). In the scene, one unit is a metre, `y` goes up, and the north is at `-z`. */
import { BoxGeometry, BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, ShapeUtils, Vector2, type Material } from 'three';
import type { Point } from './geometry.js';
import { chance, PATH_WIDTH, type Block, type House, type Layout } from './layout.js';
import { KERB, roofOf, wallsOf } from './pick.js';

const [GRASS, LAND, ROAD, PAVEMENT, PATH, MARK] = ['#8fbf6a', '#86b364', '#5d6068', '#c9c6bf', '#d8cba8', '#d6006c'];
/** The colours of walls, by facility type. Homes have several. */
const WALLS: Readonly<Record<string, readonly string[]>> = {
  apartments: ['#e4d3b8', '#d9b99b', '#cfd8dc', '#c98f73', '#efe3cd'],
  house: ['#f2e6d0', '#e7c9a9', '#dfe5e0', '#f0d5c8'],
  office: ['#9fb8cc', '#8aa5bd', '#b3c3cf'],
  school: ['#f0c75e'],
  grocery: ['#8ccb9b'],
  'general-store': ['#74c2bd'],
  cafe: ['#eda57c'],
  park: ['#6fae52'],
  'swimming-pool': ['#6db9e8'],
};
const ROOFS = ['#a9543c', '#8c4a3a', '#7a5a4c', '#b5674a'];
/** How far the land goes on around the city, in metres. */
const AROUND = 6000;

/** Three numbers for each corner, and three corners for each triangle. */
type Triangles = number[];

const corner = (out: Triangles, { x, y }: Point, up: number): void => void out.push(x, up, -y);

/** Fills a polygon, seen from above. */
function fill(out: Triangles, outline: readonly Point[], up: number, hole: readonly Point[] = []): void {
  const [vectors, inner] = [outline, hole].map((points) => points.map(({ x, y }) => new Vector2(x, y)));
  const points = [...outline, ...hole];
  for (const [a, b, c] of ShapeUtils.triangulateShape(vectors!, hole.length > 0 ? [inner!] : []) as [number, number, number][]) {
    const [p, q, r] = [points[a]!, points[b]!, points[c]!];
    const left = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) > 0;
    for (const at of left ? [p, q, r] : [p, r, q]) corner(out, at, up);
  }
}

/** The pavement along the streets of a block, and the side of its kerb. */
function pave(out: Triangles, { kerb, ground }: Block): void {
  kerb.forEach((a, i) => {
    const next = (i + 1) % kerb.length;
    const [b, c, d] = [kerb[next]!, ground[next]!, ground[i]!];
    for (const at of [a, b, c, a, c, d]) corner(out, at, KERB);
    for (const [at, up] of [[a, 0], [b, 0], [b, KERB], [a, 0], [b, KERB], [a, KERB]] as const) corner(out, at, up);
  });
}

function meshOf(triangles: Triangles, colour: string): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(triangles, 3));
  geometry.computeVertexNormals();
  return new Mesh(geometry, new MeshLambertMaterial({ color: colour }));
}

/** A roof with its ridge from left to right, one metre long, wide and high. */
function roofShape(): BufferGeometry {
  const [w, h] = [0.5, 0.5];
  const [a, b, c, d, e, f] = [[-w, 0, h], [w, 0, h], [w, 0, -h], [-w, 0, -h], [-w, 1, 0], [w, 1, 0]] as const;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([a, b, f, a, f, e, c, d, e, c, e, f, b, c, f, d, a, e].flat(), 3));
  geometry.computeVertexNormals();
  return geometry;
}

export class CityScene {
  readonly group = new Group();
  readonly #houses: readonly House[];
  readonly #walls: InstancedMesh;
  #marked: number | undefined;

  constructor(layout: Layout) {
    const { west, east, south, north, blocks, outside, paths, houses } = layout;
    this.#houses = houses;
    const box = (room: number): Point[] => [{ x: west - room, y: south - room }, { x: east + room, y: south - room }, { x: east + room, y: north + room }, { x: west - room, y: north + room }];
    const [road, pavement, grass, land, path]: Triangles[] = [[], [], [], [], []];
    fill(road!, box(10), 0);
    for (const block of blocks) {
      pave(pavement!, block);
      fill(grass!, block.ground, KERB);
    }
    if (outside !== undefined) pave(pavement!, outside);
    fill(land!, box(AROUND), KERB, outside?.ground);
    for (const [a, b] of paths) {
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const [x, y] = [((a.y - b.y) / length) * (PATH_WIDTH / 2), ((b.x - a.x) / length) * (PATH_WIDTH / 2)];
      fill(path!, [{ x: a.x - x, y: a.y - y }, { x: b.x - x, y: b.y - y }, { x: b.x + x, y: b.y + y }, { x: a.x + x, y: a.y + y }], KERB + 0.05);
    }
    for (const [triangles, colour] of [[road!, ROAD], [pavement!, PAVEMENT], [grass!, GRASS], [land!, LAND], [path!, PATH]] as const) if (triangles.length > 0) this.group.add(meshOf(triangles, colour!));

    this.#walls = this.#standing(new BoxGeometry().translate(0, 0.5, 0), houses, () => KERB, wallsOf, 0);
    houses.forEach((_, i) => this.#paint(i));
    // The ridge goes along the longer side of a house.
    const pitched = houses.filter((h) => h.pitched).map((h) => (h.width >= h.depth ? h : { ...h, angle: h.angle + Math.PI / 2, width: h.depth, depth: h.width }));
    const roofs = this.#standing(roofShape(), pitched, (h) => KERB + wallsOf(h), roofOf, 0.8);
    pitched.forEach((h, i) => roofs.setColorAt(i, new Color(ROOFS[Math.floor(chance(h.facility + 77) * ROOFS.length)])));
  }

  /** One shape, once for each house: from `from` metres above the road, `height` metres high, and `wider` than the house. */
  #standing(shape: BufferGeometry, houses: readonly House[], from: (house: House) => number, height: (house: House) => number, wider: number): InstancedMesh {
    const mesh = new InstancedMesh(shape, new MeshLambertMaterial(), houses.length);
    const scale = new Matrix4();
    houses.forEach((h, i) => mesh.setMatrixAt(i, new Matrix4().makeRotationY(h.angle).multiply(scale.makeScale(h.width + wider, height(h), h.depth + wider)).setPosition(h.x, from(h), -h.y)));
    this.group.add(mesh);
    return mesh;
  }

  #paint(facility: number): void {
    const colours = WALLS[this.#houses[facility]!.type] ?? ['#dddddd'];
    this.#walls.setColorAt(facility, new Color(facility === this.#marked ? MARK : colours[Math.floor(chance(facility + 5) * colours.length)]));
  }

  /** Marks a building, and no other one. */
  mark(facility: number | undefined): void {
    const before = this.#marked;
    this.#marked = facility;
    for (const f of [before, facility]) if (f !== undefined) this.#paint(f);
    this.#walls.instanceColor!.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of this.group.children as (Mesh | InstancedMesh)[]) {
      mesh.geometry.dispose();
      (mesh.material as Material).dispose();
      if (mesh instanceof InstancedMesh) mesh.dispose();
    }
  }
}
