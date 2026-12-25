import { unwrap } from '@cityscape/kernel';
import { CAPACITY_ROLES } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { buildDistrict, districtSchema, type District, type FacilityTypeCapacity } from '../src/index.js';

const TYPES: FacilityTypeCapacity[] = [
  { id: 'home', capacity: { staff: 0, visitor: 2, resident: 4, student: 0 } },
  { id: 'shop', capacity: { staff: 3, visitor: 20, resident: 0, student: 0 } },
];

/** A triangle of paths with a shop, a home, and a bus that turns at a point without a stop. */
function triangle(): District {
  return {
    nodes: [{ id: 'west', x: 0, y: 0 }, { id: 'east', x: 40, y: 0 }, { id: 'north', x: 0, y: 30 }],
    edges: [['west', 'east'], ['east', 'north'], ['north', 'west']],
    facilities: [
      { id: 'corner-shop', type: 'shop', footprint: [[42, 0], [50, 0], [50, 8]], entrances: ['east'] },
      { id: 'cottage', type: 'home', footprint: [[0, 32], [8, 32], [8, 40]], entrances: ['north', 'west'] },
    ],
    route: [{ stop: 'west' }, { stop: 'east' }, [40, 30], { stop: 'north' }],
  };
}

function edited(edit: (d: District) => void): District {
  const d = triangle();
  edit(d);
  return d;
}

/** `path: message` of every problem. */
const problems = (district: District): string[] => {
  const r = buildDistrict(district, TYPES);
  return r.ok ? [] : r.error.map((i) => `${i.path}: ${i.message}`);
};

describe('districtSchema', () => {
  it('accepts a district and refuses a wrong shape', () => {
    expect(districtSchema.parse(triangle())).toEqual(triangle());
    const refused = (d: unknown): boolean => !districtSchema.safeParse(d).success;
    expect(refused({ ...triangle(), edges: [['west']] })).toBe(true);
    expect(refused({ ...triangle(), route: [{ stop: 'west', wait: 3 }] })).toBe(true);
    expect(refused({ ...triangle(), nodes: [{ id: 'West Side', x: 0, y: 0 }] })).toBe(true);
    expect(refused({ ...triangle(), trees: [] })).toBe(true);
  });
});

describe('buildDistrict', () => {
  it('turns names into positions and takes capacity from the type', () => {
    const w = unwrap(buildDistrict(triangle(), TYPES));
    expect([w.nodeCount, w.facilityCount, w.stopCount]).toEqual([3, 2, 3]);
    expect([w.facilityType(0), w.facilityType(1)]).toEqual([1, 0]);
    expect(CAPACITY_ROLES.map((role) => w.capacity(0, role))).toEqual([3, 20, 0, 0]);
    expect([w.entrance(0, 0), w.entrance(1, 0), w.entrance(1, 1)]).toEqual([1, 2, 0]);
  });

  it('has no bus if the route is empty', () => {
    const w = unwrap(buildDistrict(edited((d) => (d.route = [])), TYPES));
    expect([w.facilityCount, w.routePointCount, w.stopCount]).toEqual([2, 0, 0]);
  });

  it('closes the bus route', () => {
    const w = unwrap(buildDistrict(triangle(), TYPES));
    expect(w.routePointCount).toBe(5);
    expect([w.routeX(4), w.routeY(4)]).toEqual([0, 0]);
    expect(w.routeLength).toBe(140);
    expect([0, 1, 2].map((s) => [w.stopNode(s), w.stopDistance(s)])).toEqual([[0, 0], [1, 40], [2, 110]]);
  });

  it('gives the same hash for the same district', () => {
    const hash = (d: District): number => unwrap(buildDistrict(d, TYPES)).hash;
    expect(hash(triangle())).toBe(hash(triangle()));
    expect(hash(edited((d) => (d.nodes[2]!.x = 1)))).not.toBe(hash(triangle()));
  });

  it('reports every unknown and repeated name with its path in the pack', () => {
    const d = edited((d) => {
      d.nodes.push({ id: 'west', x: 9, y: 9 });
      d.edges[1] = ['east', 'nroth'];
      d.facilities[0]!.type = 'bank';
      d.facilities[1]!.entrances[1] = 'south';
      d.facilities[1]!.id = 'corner-shop';
      d.route[3] = { stop: 'middle' };
    });
    expect(problems(d).sort()).toEqual([
      "$.sections.district.edges[1][1]: no node 'nroth'",
      "$.sections.district.facilities[0].type: no facility type 'bank'",
      "$.sections.district.facilities[1].entrances[1]: no node 'south'",
      "$.sections.district.facilities[1].id: repeats the name 'corner-shop'",
      "$.sections.district.nodes[3].id: repeats the name 'west'",
      "$.sections.district.route[3].stop: no node 'middle'",
    ]);
  });

  it("gives the world's own problems their path in the pack", () => {
    const at = (edit: (d: District) => void): string[] => problems(edited(edit)).map((p) => p.split(': ')[0]!);
    expect(at((d) => (d.facilities[1]!.footprint = [[0, 0], [1, 1], [2, 2]]))).toEqual(['$.sections.district.facilities[1].footprint']);
    expect(at((d) => (d.route[2] = [40, 0]))).toEqual(['$.sections.district.route[2]']);
    // The way back is not in the pack, so a problem there names the route.
    expect(at((d) => d.route.push([0, 0]))).toEqual(['$.sections.district.route']);
  });
});
