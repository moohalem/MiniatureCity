/** Everything that stands in a city (PHASE_6_PLAN.md §2). In the scene, one unit is a metre, `y` goes up, and the north is at `-z`. */
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Scene, ShapeUtils, Vector2, Vector3, type Frustum, type Mesh } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Batch, flatShape, meshOf, type Colour } from './batch.js';
import type { Vector } from './camera.js';
import { chance, cornersOf, type Point } from './geometry.js';
import type { Materials } from './materials.js';
import { KERB, roofOf, wallsOf } from './pick.js';
import { Life } from './life.js';
import { HOUSES, LOOK } from './shaders.js';
import { Squares, type Square } from './squares.js';
import { stationShapes } from './station-shape.js';
import { PATH_WIDTH } from './style.js';
import { speciesShapes } from './trees.js';
import type { Block, House, Layout, Marking, Surface, Thing } from './types.js';

const TOWERS: readonly Colour[] = [[0.74, 0.74, 0.72], [0.52, 0.6, 0.7], [0.8, 0.77, 0.7], [0.44, 0.5, 0.56], [0.66, 0.6, 0.54], [0.6, 0.7, 0.74], [0.86, 0.84, 0.8], [0.5, 0.46, 0.44], [0.38, 0.44, 0.52]];
const BRICKS: readonly Colour[] = [[0.62, 0.36, 0.28], [0.72, 0.52, 0.4], [0.56, 0.5, 0.45], [0.8, 0.72, 0.6], [0.52, 0.4, 0.34], [0.68, 0.62, 0.52], [0.74, 0.66, 0.5]];
const PASTELS: readonly Colour[] = [[0.94, 0.9, 0.8], [0.86, 0.78, 0.66], [0.78, 0.86, 0.88], [0.92, 0.82, 0.72], [0.82, 0.88, 0.76], [0.96, 0.94, 0.9], [0.88, 0.74, 0.7]];
const ROOFS: readonly Colour[] = [[0.55, 0.24, 0.2], [0.42, 0.3, 0.25], [0.35, 0.37, 0.42], [0.25, 0.36, 0.5], [0.55, 0.38, 0.24], [0.3, 0.3, 0.32]];
const RED_ROOFS: readonly Colour[] = [[0.56, 0.27, 0.18], [0.5, 0.25, 0.18], [0.6, 0.33, 0.21], [0.45, 0.27, 0.2]];
const AWNINGS: readonly Colour[] = [[0.75, 0.16, 0.12], [0.13, 0.3, 0.6], [0.1, 0.45, 0.28], [0.85, 0.6, 0.15]];
const DOORS: readonly Colour[] = [[0.35, 0.2, 0.13], [0.16, 0.3, 0.26], [0.5, 0.13, 0.1], [0.17, 0.22, 0.36]];
const TOYS: readonly Colour[] = [[0.85, 0.2, 0.15], [0.95, 0.72, 0.12], [0.15, 0.45, 0.8]];
const [MARK, SCHOOL, POST, SHOPS]: [Colour, Colour, Colour, readonly string[]] = [[0.85, 0, 0.42], [0.86, 0.66, 0.34], [0.2, 0.21, 0.22], ['grocery', 'general-store', 'cafe']];

const GROUND: Readonly<Record<Surface | 'lawn' | 'kerb', readonly [Colour, number]>> = {
  grass: [[0.33, 0.43, 0.23], LOOK.grass],
  lawn: [[0.3, 0.41, 0.2], LOOK.grass],
  paving: [[0.56, 0.55, 0.53], LOOK.paving],
  asphalt: [[0.2, 0.2, 0.22], LOOK.asphalt],
  gravel: [[0.6, 0.54, 0.43], LOOK.soil],
  sand: [[0.78, 0.69, 0.5], LOOK.concrete],
  soil: [[0.32, 0.23, 0.16], LOOK.soil],
  water: [[0.18, 0.42, 0.55], LOOK.water],
  kerb: [[0.58, 0.58, 0.56], LOOK.concrete],
};
const THINGS: Readonly<Record<Thing['kind'], readonly [readonly Colour[], number]>> = {
  hedge: [[[0.2, 0.33, 0.12], [0.24, 0.38, 0.14]], LOOK.grass],
  wood: [[[0.5, 0.36, 0.24]], LOOK.wood],
  metal: [[[0.42, 0.44, 0.47]], LOOK.plain],
  stone: [[[0.62, 0.6, 0.56]], LOOK.concrete],
  toy: [TOYS, LOOK.plain],
  sign: [[[0.1, 0.32, 0.66]], LOOK.plain],
};
const PAINT: Readonly<Record<Marking['pattern'], readonly [Colour, number]>> = {
  line: [[0.84, 0.84, 0.82], LOOK.marking],
  dashes: [[0.84, 0.84, 0.82], LOOK.dashes],
  middle: [[0.88, 0.68, 0.24], LOOK.dashes],
  zebra: [[0.84, 0.84, 0.82], LOOK.zebra],
};

/** How far the land goes on around the city, in metres. */
const AROUND = 9000;
const LAMP_HEIGHT = 6.6;
/** Trees up to these distances have more leaves, in metres. */
const LEVELS = [90, 170, 330, 800] as const;
/** From here on, doors, lamps and what stands in gardens are too small to be missed. Everything else of a house stays. */
const SMALL = 700;
/** Shadows of a wider part of the city have fewer leaves, from two sizes on, and no small things. In metres from its middle. */
const SHADOW_LEVELS = [100, 600] as const;
const WIDE = 250;
/** The first level of detail where the leaves are solid and not cut out. */
const SOLID = 2;
/** The picture is drawn in this order: what has holes comes last, so that nothing behind houses is drawn. The camera can also see one of these alone. */
export const LAYER = { ground: 1, houses: 2, trees: 3, life: 4 } as const;
/** In every square, the kinds of things. After them come the trees, by species. */
const KIND = { box: 0, small: 1, roof: 2, gable: 3, tree: 4 } as const;
/** The size of the mark above somebody, in metres. */
const MARKER = 0.4;
/** V1's trees are made in units of 3 m. */
const TREE = 3;

const pick = <T>(list: readonly T[], n: number): T => list[Math.floor(chance(n) * list.length)]!;

/** Flat ground, as triangles with a colour and a look for each corner. */
class Ground {
  readonly #position: number[] = [];
  readonly #colour: number[] = [];
  readonly #look: number[] = [];
  readonly #at: number[] = [];

  corner({ x, y }: Point, up: number, [colour, look]: readonly [Colour, number], at: readonly [number, number] = [0, 0]): void {
    this.#position.push(x, up, -y);
    this.#colour.push(...colour);
    this.#look.push(look);
    this.#at.push(...at);
  }

  /** Fills a polygon, seen from above. */
  fill(outline: readonly Point[], up: number, kind: readonly [Colour, number], hole: readonly Point[] = []): void {
    const [vectors, inner] = [outline, hole].map((points) => points.map(({ x, y }) => new Vector2(x, y)));
    const points = [...outline, ...hole];
    for (const [a, b, c] of ShapeUtils.triangulateShape(vectors!, hole.length > 0 ? [inner!] : []) as [number, number, number][]) {
      const [p, q, r] = [points[a]!, points[b]!, points[c]!];
      const left = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) > 0;
      for (const at of left ? [p, q, r] : [p, r, q]) this.corner(at, up, kind);
    }
  }

  /** The pavement along the streets of a block, and the side of its kerb. */
  pave({ kerb, ground }: Block): void {
    kerb.forEach((a, i) => {
      const next = (i + 1) % kerb.length;
      const [b, c, d] = [kerb[next]!, ground[next]!, ground[i]!];
      for (const at of [a, b, c, a, c, d]) this.corner(at, KERB, GROUND.paving);
      for (const [at, up] of [[a, 0], [b, 0], [b, KERB], [a, 0], [b, KERB], [a, KERB]] as const) this.corner(at, up, GROUND.kerb);
    });
  }

  mark(marking: Marking, up: number): void {
    const [w, d] = [marking.width, marking.depth];
    const [a, b, c, e] = cornersOf(marking).map((p, i) => [p, [[0, 0], [w, 0], [w, d], [0, d]][i]] as [Point, [number, number]]) as [[Point, [number, number]], [Point, [number, number]], [Point, [number, number]], [Point, [number, number]]];
    for (const [p, at] of [a, b, c, a, c, e]) this.corner(p, up, PAINT[marking.pattern], at);
  }

  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    for (const [name, numbers, size] of [['position', this.#position, 3], ['iCol', this.#colour, 3], ['iMat', this.#look, 1], ['aAt', this.#at, 2]] as const) geometry.setAttribute(name, new Float32BufferAttribute(numbers, size));
    geometry.computeVertexNormals();
    return geometry;
  }
}

/** A roof with its ridge from left to right, one metre long, wide and high, and the walls below its two ends. */
function roofShapes(): readonly [BufferGeometry, BufferGeometry] {
  const [w, h] = [0.5, 0.5];
  const [a, b, c, d, e, f] = [[-w, 0, h], [w, 0, h], [w, 0, -h], [-w, 0, -h], [-w, 1, 0], [w, 1, 0]] as const;
  return [flatShape([a, b, f, a, f, e, c, d, e, c, e, f]), flatShape([b, c, f, d, a, e])];
}

interface Drawn {
  readonly boxes: Batch;
  readonly roofs: Batch;
  readonly gables: Batch;
  readonly trees: readonly (readonly Batch[])[];
}

export class CityScene {
  /** What the camera sees, what throws shadows, and the light of the lamps from above. */
  readonly picture = new Scene();
  readonly shadows = new Scene();
  readonly lamps = new Scene();
  readonly #stageLights: Batch;
  /** What a wet street shows upside down: the same things that throw shadows, because they stand around the same place. */
  readonly mirror = new Scene();
  readonly #layout: Layout;
  readonly squares: readonly Square[];
  /** For the picture and for the shadows: boxes, roofs, gables, and the trees by species and level of detail. */
  readonly #drawn: Readonly<Record<'picture' | 'shadows', Drawn>>;
  /** People, cars, buses and trains. */
  readonly life: Life;
  readonly #mark: Mesh;
  readonly #marked = new Batch(new BoxGeometry().translate(0, 0.5, 0));

  /** `lines` is how many lines of buses and trains the city has. */
  constructor(layout: Layout, lines: number, materials: Materials) {
    this.#layout = layout;
    const [grounds, markings] = [this.#ground(), this.#paint()];
    const cube = new BoxGeometry().translate(0, 0.5, 0);
    const [slopes, ends] = roofShapes();
    const species = speciesShapes();
    const squares = new Squares(KIND.tree + species.length);
    const circle = flatShape([[-0.5, 0, -0.5], [-0.5, 0, 0.5], [0.5, 0, 0.5], [-0.5, 0, -0.5], [0.5, 0, 0.5], [0.5, 0, -0.5]]);
    const lights = new Batch(circle);
    this.#stageLights = new Batch(circle);
    this.#stageLights.finish();
    for (const house of layout.houses) if (house.floors > 0) build(house, layout.old, squares);
    layout.things.forEach((t, i) => {
      const [colours, look] = THINGS[t.kind];
      squares.add(t.isLarge === true ? KIND.box : KIND.small, t.x, KERB + (t.from ?? 0), -t.y, t.width, t.height, t.depth, t.angle, pick(colours, i), look + chance(i) * 0.9);
    });
    for (const { x, y, angle } of layout.lamps) {
      // The arm goes to the left of the lamp, over the road.
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const over = (far: number): readonly [number, number] => [x - s * far, -(y + c * far)];
      squares.add(KIND.small, x, KERB, -y, 0.2, LAMP_HEIGHT, 0.2, angle, POST, LOOK.plain);
      const [arm, head, spot] = [over(0.9), over(1.7), over(2.6)];
      squares.add(KIND.small, arm[0], KERB + LAMP_HEIGHT, arm[1], 0.14, 0.12, 2, angle, POST, LOOK.plain);
      squares.add(KIND.small, head[0], KERB + LAMP_HEIGHT - 0.16, head[1], 0.7, 0.18, 0.7, angle, [0.95, 0.85, 0.64], LOOK.shining);
      lights.add(spot[0], KERB, spot[1], 1, 1, 1, 0, POST, 0);
    }
    layout.trees.forEach((tree, i) => {
      const [size, wide] = [tree.size * TREE, 0.9 + chance(i + 50) * 0.2];
      squares.add(KIND.tree + tree.species, tree.x, KERB, -tree.y, size * wide, size, size * wide, chance(i) * 6.28, pick(species[tree.species]!.colours, i + 9), chance(i + 20) * 0.98);
    });
    this.squares = squares.finish();
    const stations = stationShapes(layout.stations);
    for (const { x, y } of stations.lights) lights.add(x, KERB, -y, 0.8, 1, 0.8, 0, POST, 0);
    lights.finish();
    if (layout.stations.length > 0) {
      const [solid, shadow, mirrored] = [materials.station, materials.stationShadow, materials.station].map((material) => meshOf(stations.solid, material)) as [Mesh, Mesh, Mesh];
      solid.layers.set(LAYER.houses);
      this.picture.add(solid);
      this.shadows.add(shadow);
      this.mirror.add(mirrored);
      if (stations.glass !== undefined) {
        const glass = meshOf(stations.glass, materials.glass);
        glass.renderOrder = 4;
        glass.layers.set(LAYER.life);
        this.picture.add(glass);
      }
    }

    const shapes = species.map(({ levels }) =>
      levels.map((level) => {
        const geometry = new BufferGeometry();
        for (const [name, numbers, size] of [['position', level.position, 3], ['normal', level.normal, 3], ['aUV', level.texture, 3], ['aPart', level.part, 1]] as const) geometry.setAttribute(name, new Float32BufferAttribute(numbers, size));
        // Corners that are the same are kept once, so the graphics chip has less to do.
        return mergeVertices(geometry);
      }),
    );
    const batches = (first: number): Drawn => ({ boxes: new Batch(cube), roofs: new Batch(slopes), gables: new Batch(ends), trees: shapes.map((levels) => levels.slice(first).map((shape) => new Batch(shape))) });
    // Nobody sees the shape of a leaf in a shadow.
    this.#drawn = { picture: batches(0), shadows: batches(SOLID) };
    this.life = new Life(layout.parking, lines, materials, this);
    for (const mesh of this.life.meshes) mesh.layers.set(LAYER.life);
    this.#mark = this.#marked.mesh(materials.city);
    this.#mark.visible = false;
    const ground = grounds.map((geometry, i) => meshOf(geometry, materials.ground[i]!));
    const paint = meshOf(markings, materials.ground[2]);
    paint.renderOrder = 1;
    this.picture.add(...ground, paint, this.#mark);
    for (const mesh of [...ground, paint]) mesh.layers.set(LAYER.ground);
    this.lamps.add(lights.mesh(materials.lamp), this.#stageLights.mesh(materials.lamp));
    for (const [scene, { boxes, roofs, gables, trees }, city, tree, farTree, first] of [[this.picture, this.#drawn.picture, materials.city, materials.tree, materials.farTree, 0], [this.shadows, this.#drawn.shadows, materials.shadow, materials.treeShadow, materials.treeShadow, SOLID], [this.mirror, this.#drawn.shadows, materials.city, materials.farTree, materials.farTree, SOLID]] as const) {
      const houses = [boxes, roofs, gables].map((batch) => batch.mesh(city));
      const all = trees.flatMap((levels) => levels.map((batch, i) => {
        const solid = first + i >= SOLID;
        const mesh = batch.mesh(solid ? farTree : tree);
        mesh.renderOrder = solid ? 0 : 2;
        return mesh;
      }));
      scene.add(...houses, ...all);
      if (scene !== this.picture) continue;
      for (const mesh of houses) mesh.layers.set(LAYER.houses);
      for (const mesh of all) mesh.layers.set(LAYER.trees);
    }
  }

  /** The ground itself, and what lies on it. */
  #ground(): readonly BufferGeometry[] {
    const { west, east, south, north, blocks, outside, paths, patches, ground: between } = this.#layout;
    const box = (room: number): Point[] => [{ x: west - room, y: south - room }, { x: east + room, y: south - room }, { x: east + room, y: north + room }, { x: west - room, y: north + room }];
    const [ground, cover] = [new Ground(), new Ground()];
    ground.fill(box(10), 0, GROUND.asphalt);
    for (const block of blocks) {
      ground.pave(block);
      ground.fill(block.ground, KERB, GROUND[between]);
    }
    if (outside !== undefined) ground.pave(outside);
    ground.fill(box(AROUND), KERB, GROUND.grass, outside?.ground);
    for (const [a, b] of paths) {
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      cover.fill(cornersOf({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle: Math.atan2(b.y - a.y, b.x - a.x), width: length, depth: PATH_WIDTH }), KERB + 0.04, GROUND.gravel);
    }
    patches.forEach(({ outline, surface, over }, i) => cover.fill(outline, KERB + (over === true ? 0.05 : 0.02), surface === 'grass' && chance(i) < 0.5 ? GROUND.lawn : GROUND[surface]));
    return [ground.geometry(), cover.geometry()];
  }

  #paint(): BufferGeometry {
    const paint = new Ground();
    for (const marking of this.#layout.markings) paint.mark(marking, marking.raised === true ? KERB + 0.06 : 0.03);
    return paint.geometry();
  }

  /** Chooses what is drawn: for the picture what the camera sees from `eye`, with fewer leaves far away. `times` moves these distances. */
  pictureFor(sight: Frustum, eye: Vector, times = 1): void {
    const from = new Vector3(eye.x, eye.up, -eye.y);
    const all = this.squares.filter(({ box }) => sight.intersectsBox(box)).map((square) => {
      const far = square.middle.distanceTo(from);
      return { square, far, level: LEVELS.filter((end) => far >= end * times).length, small: far < SMALL * times };
    });
    // The nearest first, because they hide others.
    this.#choose('picture', all.sort((a, b) => a.far - b.far));
  }

  /** Chooses what throws shadows: everything that the light sees in a box of `half` metres to each side. */
  shadowsFor(sight: Frustum, half: number): void {
    const how = { level: SHADOW_LEVELS.filter((end) => half >= end).length, small: half < WIDE };
    this.#choose('shadows', this.squares.filter(({ box }) => sight.intersectsBox(box)).map((square) => ({ square, ...how })));
  }

  #choose(which: 'picture' | 'shadows', chosen: readonly { readonly square: Square; readonly level: number; readonly small: boolean }[]): void {
    const { boxes, roofs, gables, trees } = this.#drawn[which];
    const all = [boxes, roofs, gables, ...trees.flat()];
    for (const batch of all) batch.clear();
    for (const { square: { things }, level, small } of chosen) {
      boxes.copy(things[KIND.box]!);
      if (small) boxes.copy(things[KIND.small]!);
      roofs.copy(things[KIND.roof]!);
      gables.copy(things[KIND.gable]!);
      trees.forEach((levels, species) => levels[level]!.copy(things[KIND.tree + species]!));
    }
    for (const batch of all) batch.finish();
  }

  /** While a concert is on, these places are lit like those below a lamp. */
  lightStages(places: readonly Point[]): void {
    this.#stageLights.clear();
    for (const { x, y } of places) this.#stageLights.add(x, KERB, -y, 1, 1, 1, 0, POST, 0);
    this.#stageLights.finish();
  }

  /** Marks a building, or a point above somebody or something, or nothing. */
  mark(what: number | Vector | undefined): void {
    const house = typeof what === 'number' ? this.#layout.houses[what] : undefined;
    this.#mark.visible = what !== undefined;
    this.#marked.clear();
    if (typeof what === 'object') this.#marked.add(what.x, what.up, -what.y, MARKER, MARKER * 1.6, MARKER, Math.PI / 4, MARK, LOOK.shining);
    if (house === undefined) return void this.#marked.finish();
    this.#marked.add(house.x, KERB, -house.y, house.width + 0.3, wallsOf(house) + 0.35, house.depth + 0.3, house.angle, MARK, LOOK.shining);
    this.#marked.finish();
  }

  /** How many bytes all shapes and things need on the graphics chip. */
  get bytes(): number {
    const arrays = new Set<ArrayLike<number> & { readonly byteLength: number }>();
    for (const scene of [this.picture, this.shadows, this.lamps]) {
      for (const { geometry } of scene.children as Mesh[]) for (const attribute of Object.values(geometry.attributes)) arrays.add(('data' in attribute ? attribute.data.array : attribute.array) as Float32Array);
    }
    return [...arrays].reduce((sum, { byteLength }) => sum + byteLength, 0);
  }
}

/** One house with everything on it. */
function build(house: House, old: boolean, squares: Squares): void {
  const { x, y, angle, width, depth, facility: i, type, floors, pitched } = house;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  // The shader finds the light in the windows with this number.
  const [seed, height] = [(i + 0.5) / HOUSES, wallsOf(house)];
  /** A box from the middle of the house to the right and to the back, `up` metres above the ground. */
  const put = (right: number, back: number, up: number, [w, h, d]: Colour, colour: Colour, look: number, turn = 0, kind: number = KIND.box): void => squares.add(kind, x + right * c - back * s, KERB + up, -(y + right * s + back * c), w, h, d, angle + turn, colour, look);
  const tower = type === 'office' && floors > 4;
  const wood = pitched && !old && type === 'house' && chance(i + 31) < 0.6;
  const wall = type === 'school' ? SCHOOL : pick(tower ? TOWERS : pitched ? PASTELS : BRICKS, i + 5);
  put(0, 0, 0, [width, height, depth], wall, (tower ? LOOK.glassHouse : wood ? LOOK.woodHouse : old && pitched ? LOOK.plasterHouse : LOOK.brickHouse) + seed);
  const front = -depth / 2;
  put(0, front - 0.04, 0, [tower ? 3 : 1.5, 2.3, 0.16], pick(DOORS, i + 3), LOOK.wood, 0, KIND.small);
  put(0, front - 0.5, 0, [tower ? 4 : 2, 0.12, 1], [0.6, 0.6, 0.58], LOOK.concrete, 0, KIND.small);
  if (SHOPS.includes(type)) {
    const colour = AWNINGS[i % AWNINGS.length]!;
    put(0, front - 0.7, 2.65, [width * 0.92, 0.16, 1.4], colour, LOOK.plain);
    put(0, front - 0.08, 2.95, [Math.min(8, width * 0.6), 0.7, 0.18], colour.map((v) => Math.min(1, v * 1.2)) as unknown as Colour, LOOK.shining);
  }
  if (pitched) {
    // The ridge goes along the longer side.
    const [turn, long, wide] = width >= depth ? [angle, width, depth] : [angle + Math.PI / 2, depth, width];
    const up = roofOf(house);
    squares.add(KIND.roof, x, KERB + height, -y, long + 0.6, up, wide + 0.9, turn, pick(old ? RED_ROOFS : ROOFS, i + 77), LOOK.shingle);
    squares.add(KIND.gable, x, KERB + height, -y, long, up * 0.96, wide, turn, wall, wood ? LOOK.siding : old ? LOOK.concrete : LOOK.brick);
    if (chance(i + 3) < 0.6) put(width * 0.24, depth * 0.12, height, [0.8, up * 1.15, 0.8], [0.5, 0.35, 0.3], LOOK.brick);
    return;
  }
  const edge = wall.map((v) => v * 0.74) as unknown as Colour;
  // An edge around the flat roof, and what stands on it.
  for (const side of [-1, 1]) {
    put(0, side * (depth / 2 - 0.1), height, [width + 0.4, 0.7, 0.4], edge, LOOK.concrete);
    put(side * (width / 2 - 0.1), 0, height, [0.4, 0.7, depth], edge, LOOK.concrete);
  }
  for (let k = 0; k < 3; k++) put((chance(i * 7 + k) - 0.5) * width * 0.6, (chance(i * 11 + k) - 0.5) * depth * 0.55, height, [1.4 + chance(i + k) * 1.6, 1.1, 1.6], [0.55, 0.56, 0.58], LOOK.concrete);
  if (tower) put(0, 0, height, [width * 0.45, 3, depth * 0.45], edge, LOOK.concrete);
  else if (chance(i) < 0.3 && floors > 3) {
    // A water tank.
    const [right, back] = [width * 0.2, depth * 0.15];
    put(right, back, height, [1.4, 1.2, 1.4], [0.3, 0.28, 0.26], LOOK.wood, 0.4);
    put(right, back, height + 1.2, [2.2, 2.2, 2.2], [0.5, 0.38, 0.28], LOOK.wood, 0.4);
  }
}
