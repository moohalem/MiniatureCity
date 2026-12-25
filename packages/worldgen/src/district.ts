/**
 * The hand-written district (ADR-031): the `district` section of the `core` data pack, and the
 * builder that turns it into a `WorldView`. The section uses names; the world uses positions in the
 * section's lists, in file order.
 */
import { jsonPath } from '@cityscape/data';
import { DetMap, err, type Result } from '@cityscape/kernel';
import { createWorld, type CapacityRole, type WorldIssue, type WorldParts, type WorldView } from '@cityscape/world';
import { z } from 'zod';

const name = z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case letters, digits and "-", starting with a letter');
/** `[x, y]` in metres. */
const point = z.tuple([z.number(), z.number()]);

export const districtSchema = z.strictObject({
  /** Places on the pedestrian network. */
  nodes: z.array(z.strictObject({ id: name, x: z.number(), y: z.number() })),
  /** Straight paths between two nodes, walkable both ways. */
  edges: z.array(z.tuple([name, name])),
  facilities: z.array(z.strictObject({ id: name, type: name, footprint: z.array(point), entrances: z.array(name) })),
  /**
   * The bus route: stops at nodes, and points in between. The way back to the first item is
   * added. An empty list means that there is no bus.
   */
  route: z.array(z.union([z.strictObject({ stop: name }), point])),
});
export type District = z.output<typeof districtSchema>;

/** What the builder needs to know about a facility type. The host passes the pack's `facilityTypes`. */
export interface FacilityTypeCapacity {
  readonly id: string;
  readonly capacity: Readonly<Record<CapacityRole, number>>;
}

/** Builds the world, or returns every problem found. Issue paths point into the pack (`$.sections.district…`). */
export function buildDistrict(district: District, types: readonly FacilityTypeCapacity[]): Result<WorldView, readonly WorldIssue[]> {
  const issues: WorldIssue[] = [];
  const report = (message: string, ...path: (string | number)[]): void => {
    issues.push({ path: jsonPath(['sections', 'district', ...path]), message });
  };
  /** Position of each name in `rows`. */
  const positions = (rows: readonly { readonly id: string }[], list?: string): DetMap<string, number> => {
    const out = new DetMap<string, number>();
    rows.forEach(({ id }, i) => {
      if (!out.has(id)) out.set(id, i);
      else if (list !== undefined) report(`repeats the name '${id}'`, list, i, 'id');
    });
    return out;
  };
  const nodes = positions(district.nodes, 'nodes');
  const typeIds = positions(types);
  positions(district.facilities, 'facilities');
  const node = (id: string, ...path: (string | number)[]): number => {
    const i = nodes.get(id);
    if (i === undefined) report(`no node '${id}'`, ...path);
    return i ?? 0;
  };

  const edges = district.edges.map(([a, b], i) => ({ a: node(a, 'edges', i, 0), b: node(b, 'edges', i, 1) }));
  const facilities = district.facilities.map((f, i) => {
    const type = typeIds.get(f.type);
    if (type === undefined) report(`no facility type '${f.type}'`, 'facilities', i, 'type');
    return {
      type: type ?? 0,
      footprint: f.footprint.map(([x, y]) => ({ x, y })),
      entrances: f.entrances.map((id, k) => node(id, 'facilities', i, 'entrances', k)),
      capacity: types[type ?? 0]?.capacity ?? { staff: 0, visitor: 0, resident: 0, student: 0 },
    };
  });
  const stops: { at: number; node: number }[] = [];
  const path = district.route.map((item, i) => {
    if (Array.isArray(item)) return { x: item[0], y: item[1] };
    const at = node(item.stop, 'route', i, 'stop');
    stops.push({ at: i, node: at });
    return district.nodes[at] ?? { x: 0, y: 0 };
  });
  if (issues.length > 0) return err(issues);

  const parts: WorldParts = { nodes: district.nodes, edges, facilities, ...(path.length === 0 ? {} : { lines: [{ kind: 'bus', path: [...path, path[0]!], stops }] }) };
  const world = createWorld(parts);
  if (world.ok) return world;
  // The parts have the section's layout except for the bus line, which is one list in the pack. The
  // point after its last item is the way back, so a problem there belongs to the whole route.
  return err(
    world.error.map((issue) => {
      const inPack = issue.path.replace(/^lines\[0\]\.(?:path|stops)/, 'route').replace(`route[${district.route.length}]`, 'route');
      return { path: `$.sections.district.${inPack}`, message: issue.message };
    }),
  );
}
