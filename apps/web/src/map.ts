/**
 * The map on a canvas (ADR-036): how the district fits on it, how it is drawn, and what is at a
 * point of it. What never moves is drawn once, into a picture that lies under every drawing.
 * North, the larger `y` in the world, is at the top.
 */
import type { CityCitizen, CityMap, CityNow, MapPoint } from '@cityscape/sim-host';

export type Selection =
  | { readonly kind: 'person'; readonly citizen: number }
  | { readonly kind: 'building'; readonly facility: number }
  | { readonly kind: 'vehicle'; readonly line: number; readonly start: number }
  /** A place in the `busStops` of the map. */
  | { readonly kind: 'stop'; readonly stop: number };

/** Where the district is on a canvas, in CSS pixels. */
export interface MapView {
  /** Pixels per metre. */
  readonly scale: number;
  /** The world's coordinates at the top left corner. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const MARGIN = 16;
/** A bus or a train that is later than this shows by how many minutes, in ms. */
const LATE = 3 * 60_000;
export const minutesLate = (late: number): number => Math.floor(late / 60_000);
/** The size of a traffic light, in metres. */
const LIGHT = 2.5;
/** How close to a person, a bus or a car a click must be. */
const REACH = 10;

/** The view in which the whole district is just as wide as the canvas. */
export function fitMap({ footways, facilities, lines }: CityMap, width: number): MapView {
  const points = [...footways.flat(), ...facilities.flatMap((f) => f.footprint), ...lines.flatMap((line) => line.path)];
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.max(1, width - 2 * MARGIN) / (right - left);
  return { scale, left: left - MARGIN / scale, top: top + MARGIN / scale, width, height: (top - bottom) * scale + 2 * MARGIN };
}

export const toCanvas = ({ scale, left, top }: MapView, { x, y }: MapPoint): MapPoint => ({ x: (x - left) * scale, y: (top - y) * scale });

/** People on foot or at a stop. Those in a bus, a train or a car are shown by it. */
function walkers({ travellers, vehicles, cars }: CityNow): CityNow['travellers'] {
  const riding = new Set([...vehicles.flatMap((v) => v.riders), ...cars.flatMap((c) => c.people)]);
  return travellers.filter((t) => !riding.has(t.citizen));
}

/** What is at a point of the canvas: the nearest bus stop, person, bus or car close to it, otherwise the building around it. A car stands for its driver, and a bus stop for those who wait there, because all of them share its point. */
export function pick(view: MapView, map: CityMap, now: CityNow, at: MapPoint): Selection | undefined {
  const near: { distance: number; what: Selection }[] = [
    ...map.busStops.map((point, stop) => ({ point, what: { kind: 'stop', stop } as const })),
    ...walkers(now).map((t) => ({ point: t, what: { kind: 'person', citizen: t.citizen } as const })),
    ...now.vehicles.map((v) => ({ point: v, what: { kind: 'vehicle', line: v.line, start: v.start } as const })),
    ...now.cars.map((c) => ({ point: c, what: { kind: 'person', citizen: c.people[0]! } as const })),
  ].map(({ point, what }) => {
    const p = toCanvas(view, point);
    return { distance: Math.hypot(p.x - at.x, p.y - at.y), what };
  });
  const nearest = near.filter(({ distance }) => distance <= REACH).sort((a, b) => a.distance - b.distance)[0];
  if (nearest !== undefined) return nearest.what;
  const facility = map.facilities.findIndex(({ footprint }) => contains(footprint.map((p) => toCanvas(view, p)), at));
  return facility < 0 ? undefined : { kind: 'building', facility };
}

/** Is `p` inside the polygon? A line from it to the right then crosses an odd number of sides. */
function contains(polygon: readonly MapPoint[], p: MapPoint): boolean {
  return (
    polygon.filter((a, i) => {
      const b = polygon[(i + 1) % polygon.length]!;
      return a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
    }).length %
      2 ===
    1
  );
}

const COLOURS: Readonly<Record<string, string>> = {
  apartments: '#9db7d9',
  house: '#c3b1e1',
  school: '#f0c75e',
  office: '#b4bcc6',
  grocery: '#8ccb9b',
  'general-store': '#74c2bd',
  cafe: '#eda57c',
  park: '#a9d18e',
  'swimming-pool': '#6db9e8',
  'rescue-station': '#e08a86',
  'car-park': '#8d95a3',
};
/** One for each bus line. The first one drives along the main street. */
const BUS_LINES = ['#f3c4b8', '#a9d3f0', '#f0d98a'];
const [LOT, LOT_EDGE, FOOTWAY, TRAIN, PERSON, BUS, CAR, WAITING_CAR, FIRE_ENGINE, TEXT, MARK] = ['#eff4e9', '#d3dec6', '#cdd3db', '#7a4fb5', '#1f4e9e', '#b83a1b', '#4a5160', '#e02424', '#c01010', '#1d2430', '#d6006c'];

/** The city in the rain, and umbrellas. */
const [RAIN, UMBRELLA] = ['rgb(52 84 122 / 0.25)', '#f08a24'];
const [PAVEMENT, ZEBRA, GREEN, RED] = ['#e3dccb', '#ffffff', '#17a34a', '#e02424'];

/** The basic shapes, with points in metres. */
function pen(ctx: CanvasRenderingContext2D, view: MapView) {
  const trace = (points: readonly MapPoint[]): void => {
    ctx.beginPath();
    for (const point of points) {
      const { x, y } = toCanvas(view, point);
      ctx.lineTo(x, y);
    }
  };
  const dot = (point: MapPoint, radius: number, colour: string): void => {
    const { x, y } = toCanvas(view, point);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fillStyle = colour;
    ctx.fill();
  };
  return { trace, dot };
}

/** Draws what never moves: the lots, the streets, the lines and their stops. */
export function drawGround(ctx: CanvasRenderingContext2D, view: MapView, map: CityMap): void {
  const { trace, dot } = pen(ctx, view);
  const line = (points: readonly MapPoint[], colour: string, width: number): void => {
    trace(points);
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  ctx.lineJoin = 'round';
  drawLots(ctx, view, map.lots);
  const buses = map.lines.filter(({ kind }) => kind === 'bus');
  const { widths } = map;
  if (widths === undefined) {
    buses.forEach(({ path }, i) => line(path, BUS_LINES[i % BUS_LINES.length]!, 9));
    for (const ends of map.footways) line(ends, FOOTWAY, 3);
  } else {
    const roads = map.streets.map(({ path, main }) => ({ path, metres: main ? widths.mainRoad : widths.otherRoad }));
    // Without the round ends, the pavement would have a gap where streets meet.
    ctx.lineCap = 'round';
    for (const { path, metres } of roads) line(path, PAVEMENT, (metres + 2 * widths.pavement) * view.scale);
    for (const { path, metres } of roads) line(path, FOOTWAY, metres * view.scale);
    buses.forEach(({ path }, i) => line(path, BUS_LINES[i % BUS_LINES.length]!, widths.otherRoad * view.scale * 0.6));
    ctx.lineCap = 'butt';
    for (const { streets } of map.crossings) for (const { zebra } of streets) line(zebra, ZEBRA, widths.pavement * view.scale);
  }
  // Above the streets.
  const trains = map.lines.filter(({ kind }) => kind === 'train');
  for (const { path } of trains) line(path, TRAIN, 5);
  const atStops = (stops: readonly MapPoint[], size: number, colour: string): void => {
    for (const stop of stops) {
      dot(stop, size, colour);
      dot(stop, size === 9 ? 6 : 4, '#fff');
    }
  };
  atStops(map.busStops.length > 0 ? map.busStops : buses.flatMap(({ stops }) => stops), 6, BUS);
  atStops(trains.flatMap(({ stops }) => stops), 9, TRAIN);
}

/**
 * Draws everything. `person` is the answer about the selected person, if there is one. `ground` is a picture
 * from `drawGround` with the same view and as many pixels as the canvas. Without it, the ground is drawn anew.
 */
export function drawMap(ctx: CanvasRenderingContext2D, view: MapView, map: CityMap, now: CityNow, selection?: Selection, person?: CityCitizen, ground?: CanvasImageSource): void {
  const { trace, dot } = pen(ctx, view);
  const text = (value: number | string, { x, y }: MapPoint, colour: string): void => {
    ctx.fillStyle = colour;
    ctx.fillText(String(value), x, y);
  };
  const isSelected = (citizen: number): boolean => selection?.kind === 'person' && selection.citizen === citizen;

  ctx.clearRect(0, 0, view.width, view.height);
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  if (ground === undefined) drawGround(ctx, view, map);
  else {
    // Pixel by pixel.
    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(ground, 0, 0);
    ctx.restore();
  }

  if (now.raining) {
    ctx.fillStyle = RAIN;
    ctx.fillRect(0, 0, view.width, view.height);
  }

  map.facilities.forEach(({ type, footprint }, f) => {
    const { open, inside, cars } = now.facilities[f]!;
    trace(footprint);
    ctx.closePath();
    ctx.globalAlpha = open ? 1 : 0.35;
    ctx.fillStyle = COLOURS[type] ?? '#ddd';
    ctx.fill();
    ctx.globalAlpha = 1;
    if ((selection?.kind === 'building' && selection.facility === f) || person?.place === f) {
      ctx.strokeStyle = MARK;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    const corners = footprint.map((p) => toCanvas(view, p));
    const middle = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
    text(map.facilities[f]!.spaces === undefined ? inside : cars, { x: middle(corners.map((p) => p.x)), y: middle(corners.map((p) => p.y)) }, TEXT);
  });

  // Beside each zebra crossing, the light for the cars that come there.
  now.lights.forEach((light, c) => {
    for (const { zebra: [left], direction } of map.crossings[c]!.streets) dot(left, LIGHT * view.scale, light === direction ? GREEN : RED);
  });

  for (const t of walkers(now)) if (!isSelected(t.citizen)) dot(t, t.umbrella ? 5 : t.child ? 2.25 : 3.5, t.umbrella ? UMBRELLA : PERSON);
  // On top, because people at a stop share one point.
  for (const t of walkers(now)) if (isSelected(t.citizen)) dot(t, t.child ? 4 : 6, MARK);

  const square = (point: MapPoint, size: number, colour: string): void => {
    const { x, y } = toCanvas(view, point);
    ctx.fillStyle = colour;
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
  };
  const isMarked = (car: CityNow['cars'][number]): boolean => car.people.some(isSelected);
  for (const car of now.cars) if (!isMarked(car)) square(car, 6, car.waits ? WAITING_CAR : CAR);
  // On top, because the end of a long line shares one point.
  for (const car of now.cars) if (isMarked(car)) square(car, 11, MARK);

  for (const engine of now.rescue) {
    square(engine, 18, '#fff');
    square(engine, 13, FIRE_ENGINE);
  }

  // The way there and the way back of a train have a stop at the same place, and so do several lines.
  const atStops = new Map<string, { stop: MapPoint; people: number }>();
  const beside = new Map(map.busStops.flatMap((stop) => stop.calls.map((call) => [`${call.line},${call.stop}`, stop] as const)));
  map.lines.forEach(({ stops }, l) =>
    stops.forEach((node, s) => {
      const stop = beside.get(`${l},${s}`) ?? node;
      const key = `${stop.x},${stop.y}`;
      atStops.set(key, { stop, people: (atStops.get(key)?.people ?? 0) + now.waiting[l]![s]! });
    }),
  );
  if (selection?.kind === 'stop') dot(map.busStops[selection.stop]!, 6, MARK);
  for (const { stop, people } of atStops.values()) {
    const { x, y } = toCanvas(view, stop);
    if (people > 0) text(people, { x: x + 12, y: y - 12 }, BUS);
  }

  for (const { line, start, late, broken, riders, ...point } of now.vehicles) {
    const { x, y } = toCanvas(view, point);
    const marked = (selection?.kind === 'vehicle' && selection.line === line && selection.start === start) || riders.some(isSelected);
    const isTrain = map.lines[line]!.kind === 'train';
    const half = isTrain ? 16 : 11;
    ctx.fillStyle = marked ? MARK : isTrain ? TRAIN : BUS;
    ctx.fillRect(x - half, y - 8, 2 * half, 16);
    text(riders.length, { x, y }, '#fff');
    if (broken || late > LATE) text(broken ? 'broken down' : `+${minutesLate(late)}`, { x: x + half + 12, y }, MARK);
  }
}

function drawLots(ctx: CanvasRenderingContext2D, view: MapView, lots: CityMap['lots']): void {
  if (lots.length === 0) return;
  // All in one path, because a large city has thousands.
  ctx.beginPath();
  for (const outline of lots) {
    outline.forEach((point, i) => {
      const { x, y } = toCanvas(view, point);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
  ctx.fillStyle = LOT;
  ctx.fill();
  ctx.strokeStyle = LOT_EDGE;
  ctx.lineWidth = 1;
  ctx.stroke();
}
