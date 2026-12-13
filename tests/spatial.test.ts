import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/catalog/seed';
import { layoutAnalysis, sideGaps } from '../src/lib/analysis';
import { alignPieces, distributePieces, footprint } from '../src/lib/arrange';
import { intersectConvex, polyArea } from '../src/lib/geometry';
import { snapAxis } from '../src/lib/snap';
import type { PlacedItem, Vec2 } from '../src/types';

const piece = (x: number, w: number, rot = 0) => ({ id: String(x), ...footprint(x, 0, rot, { w, d: 20 }) });
const row = [piece(0, 20), piece(33, 30), piece(85, 16), piece(148, 40)];

describe('aligning and distributing furniture', () => {
  it('uses rotated extents even for oblique edges', () => {
    const f = piece(60, 40, 45);
    expect(f.halfX).toBeCloseTo(30 / Math.SQRT2);
    expect(alignPieces([row[0], f], 'left').positions.get(f.id)).toBeCloseTo(f.halfX - 10);
    expect(alignPieces([row[0], f], 'bottom').positions.get(row[0].id)).toBeCloseTo(f.halfZ - 10);
    expect(alignPieces(row, 'cx').positions.get('33')).toBeCloseTo(79);
  });

  it('keeps endpoints fixed and spaces edges equally regardless of width or input order', () => {
    const { positions } = distributePieces([...row].reverse(), 'x');
    expect(positions.size).toBe(2);
    const centers = row.map((p) => positions.get(p.id) ?? p.x);
    const gaps = row.slice(1).map((p, i) => centers[i + 1] - p.halfX - centers[i] - row[i].halfX);
    expect(gaps[1]).toBeCloseTo(gaps[0]);
    expect(gaps[2]).toBeCloseTo(gaps[0]);
    const vertical = row.map((p) => ({ ...p, z: p.x, halfZ: p.halfX }));
    expect(distributePieces(vertical, 'z').positions).toEqual(positions);
  });

  it('honors fixed anchors and explains impossible spacing', () => {
    const locked = row.map((p, i) => ({ ...p, locked: i === 1 }));
    expect(alignPieces(locked, 'right').positions.get('0')).toBeCloseTo(38);
    expect(alignPieces(locked, 'right').positions.has('33')).toBe(false);
    expect(distributePieces(locked, 'x').reason).toContain('고정');
    expect(distributePieces(row.slice(0, 2), 'x').reason).toBeTruthy();
    expect(distributePieces(row, 'z').reason).toContain('부족');
  });

  it.each([[-23, -25, 0, 25], [26, 25, 0, 50], [48, 50, 0, 25]])(
    'matches the same edge gap before, between, or after neighbors at %d',
    (at, target, a, b) => {
      const snapped = snapAxis(piece(at, 20), [piece(a, 20), piece(b, 20)], 'x');
      expect(snapped.delta + at).toBe(target);
      expect(snapped.guides.map((g) => g.distance)).toEqual([5, 5]);
    },
  );

  it('does not infer gaps between unrelated rows', () => {
    const result = snapAxis(piece(24, 20), [piece(0, 20), { ...piece(50, 20), z: 70 }], 'x');
    expect(result.guides.some((g) => g.kind === 'gap')).toBe(false);
  });
});

describe('intersection and clearance overlays', () => {
  const square: Vec2[] = [[0, 0], [2, 0], [2, 2], [0, 2]];
  it('clips rotated polygons, handles reversed winding and omits touching-only edges', () => {
    const diamond: Vec2[] = [[1, -1], [2, 0], [1, 1], [0, 0]];
    expect(polyArea(intersectConvex(square, diamond))).toBeCloseTo(1);
    expect(polyArea(intersectConvex(diamond, [...square].reverse()))).toBeCloseTo(1);
    expect(intersectConvex(square, square.map(([x, y]) => [x + 2, y]))).toEqual([]);
  });
  const p = sampleProject();
  const item = (id: string, x: number, z: number, w = 40, d = 40): PlacedItem => ({
    id, x, z, y: 0, rot: 0, productId: 'gen-dining-chair', dims: { w, d, h: 50 },
  });
  const version = (...items: PlacedItem[]) => ({ ...p.versions[0], items });
  it('restricts the red area to the overlapping volume and ignores vertical separation', () => {
    const a = item('a', 180, 200);
    const b = { ...item('b', 210, 200), y: 20 };
    const result = layoutAnalysis(p, version(a, b));
    expect(result.collisions).toHaveLength(1);
    expect(polyArea(result.collisions[0].poly)).toBeCloseTo(400);
    expect(result.collisions[0]).toMatchObject({ y0: 20, y1: 50 });
    expect(result.issues.get('a')?.some((i) => i.other === 'b')).toBe(true);
    expect(layoutAnalysis(p, version(a, { ...b, y: 50 })).collisions).toEqual([]);
    expect(layoutAnalysis(p, version(a, { ...b, hidden: true })).collisions).toEqual([]);
  });
  it('detects narrow neighbors between sample points and skips co-moving pieces', () => {
    const v = version(item('a', 150, 140), item('slim', 158, 190, 2, 10));
    const gaps = sideGaps(p, v, 'a', [], true);
    expect(gaps.find((g) => g.kind === 'item')?.dist).toBeCloseTo(25);
    expect(gaps.some((g) => g.kind === 'wall')).toBe(true);
    expect(sideGaps(p, v, 'a', ['slim']).some((g) => g.kind === 'item')).toBe(false);
  });
});
