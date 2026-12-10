import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, cloneConfig } from '../src/core/Config';
import { rectContains, rectHas, rectsOverlap } from '../src/world/City';
import { cityFingerprint, generateCity } from '../src/world/CityGenerator';
import { streetSides } from '../src/world/Blocks';
import { primitiveFootprint } from '../src/world/LotFrame';
import { RoadNetwork } from '../src/world/RoadNetwork';

const cfg = (seed: string, extra: Partial<typeof DEFAULT_CONFIG.city> = {}) => ({ ...cloneConfig().city, seed, ...extra });

describe('road network', () => {
  const net = RoadNetwork.grid(cfg('roads'));
  it('has a node per grid crossing and two lanes per segment', () => {
    expect(net.nodes.length).toBe(9 * 9);
    expect(net.segments.length).toBe(2 * 9 * 8);
    expect(net.lanes.length).toBe(net.segments.length * 2);
  });
  it('is strongly connected without U-turns', () => {
    expect(net.isStronglyConnected()).toBe(true);
    for (const l of net.lanes) for (const o of net.laneNext[l.id] ?? []) expect(net.lanes[o]?.to).not.toBe(l.from);
  });
  it('keeps traffic on the right-hand side', () => {
    for (const l of net.lanes) {
      const seg = net.segments[l.segment]!;
      const a = net.nodes[seg.a]!;
      const dx = Math.sign(l.x1 - l.x0);
      const dz = Math.sign(l.z1 - l.z0);
      // lateral offset of the lane from the centre line, measured to the right of travel (−dz, dx)
      const lat = seg.axis === 'x' ? (l.z0 - a.z) * dx : -(l.x0 - a.x) * dz;
      expect(lat).toBeCloseTo(net.laneWidth / 2);
      expect(l.length).toBeCloseTo(48);
    }
  });
});

describe('city generation', () => {
  const city = generateCity(cfg('alpha'));

  it('is deterministic for a seed and differs between seeds', () => {
    expect(cityFingerprint(generateCity(cfg('alpha')))).toBe(cityFingerprint(city));
    expect(cityFingerprint(generateCity(cfg('beta')))).not.toBe(cityFingerprint(city));
  });

  it('builds an 8×8 block city', () => {
    expect(city.blocks.length).toBe(64);
  });

  it('has at least three districts and a park', () => {
    for (const seed of ['alpha', 'beta', 'gamma', 'delta', 'x1', 'x2', 'x3', 'x4']) {
      const c = generateCity(cfg(seed));
      expect(new Set(c.blocks.map((b) => b.district)).size).toBeGreaterThanOrEqual(3);
      expect(c.blocks.some((b) => b.kind === 'park')).toBe(true);
      expect(new Set(c.buildings.map((b) => b.category)).size).toBeGreaterThanOrEqual(8);
    }
  });

  it('includes every service building', () => {
    const cats = new Set(city.buildings.map((b) => b.category));
    for (const c of ['school', 'hospital', 'police', 'fire', 'civic', 'highrise', 'detached', 'industrial'] as const) expect(cats).toContain(c);
  });

  it('keeps lots inside their block and with street access', () => {
    for (const lot of city.lots) {
      const block = city.blocks[lot.blockId]!;
      expect(rectContains(block.inner, lot.rect)).toBe(true);
      expect(streetSides(lot.rect, block.inner)).toContain(lot.front);
    }
    for (const block of city.blocks) {
      const lots = block.lots.map((id) => city.lots[id]!);
      for (let a = 0; a < lots.length; a++) for (let b = a + 1; b < lots.length; b++) expect(rectsOverlap(lots[a]!.rect, lots[b]!.rect)).toBe(false);
    }
  });

  it('keeps every building part inside its lot', () => {
    for (const b of city.buildings) {
      const lot = city.lots[b.lotId]!;
      for (const p of b.parts) {
        const fp = primitiveFootprint(p);
        if (!rectContains(lot.rect, fp, 1e-3)) throw new Error(`${b.category} #${b.id} part ${p.shape} escapes its lot`);
      }
    }
  });

  it('does not put trees inside buildings', () => {
    for (const t of city.trees) {
      for (const b of city.buildings) {
        const shrunk = { x0: b.footprint.x0 + 0.5, z0: b.footprint.z0 + 0.5, x1: b.footprint.x1 - 0.5, z1: b.footprint.z1 - 0.5 };
        if (rectHas(shrunk, t.x, t.z) && b.parts.some((p) => p.sy > 2 && rectHas(primitiveFootprint(p), t.x, t.z))) {
          throw new Error(`tree at ${t.x.toFixed(1)},${t.z.toFixed(1)} inside ${b.category} #${b.id}`);
        }
      }
    }
  });

  it('scales to other sizes', () => {
    for (const n of [3, 5, 12]) {
      const c = generateCity(cfg('size', { blocksX: n, blocksZ: n }));
      expect(c.blocks.length).toBe(n * n);
      expect(c.roads.isStronglyConnected()).toBe(true);
    }
  });
});
