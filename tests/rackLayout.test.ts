import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { parseOptionLabels } from '../src/lib/productOptions';
import { classifyShape, rackLayoutFrom } from '../src/lib/productShape';
import { rackArmDepth, rackDef } from '../src/models/storage';
import { finalizeProduct } from '../server/productFinalize';
import { sanitizeAiProduct } from '../server/productAi';

// garment fabrics use canvas textures, which need a browser
vi.mock('../src/lib/materials', () => ({ getMaterial: () => new THREE.MeshBasicMaterial() }));

const mat = new THREE.MeshBasicMaterial();
const build = (params: Record<string, string | number | boolean>, dims: { w: number; d: number; h: number }) => {
  const g = rackDef.build({ ...dims, p: params, mat: () => mat });
  g.updateMatrixWorld(true);
  return g;
};
const boxOf = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o);

/** World-space boxes of every mesh in the model. */
function meshBoxes(o: THREE.Object3D) {
  const out: THREE.Box3[] = [];
  o.traverse((m) => {
    if ((m as THREE.Mesh).isMesh) out.push(new THREE.Box3().setFromObject(m));
  });
  return out;
}
/** Whether any mesh reaches into the given floor-plan rectangle (cm). */
const occupied = (o: THREE.Object3D, x0: number, x1: number, z0: number, z1: number) =>
  meshBoxes(o).some((b) => b.max.x > x0 && b.min.x < x1 && b.max.z > z0 && b.min.z < z1);

describe('rack layout words', () => {
  it.each([
    ['그로잉 드레스룸 코너 행거 ㄱ자 시스템행거', 'cornerR'],
    ['W2250×800 ㄷ자 행거 _CO', 'U'],
    ['L자 코너 행거', 'cornerR'],
    ['ㄴ자 행거', 'cornerL'],
    ['스탠드 일자형 행거', 'straight'],
    ['W1200 2단 행거', undefined],
    ['XL형 행거', undefined],
  ])('%s', (text, layout) => {
    expect(rackLayoutFrom(text)).toBe(layout);
  });
});

describe('hanger shape from the store record', () => {
  it('builds an L hanger from the product name even when options also list a U one', () => {
    const s = classifyShape({
      name: '그로잉 드레스룸 코너 행거 ㄱ자 시스템행거',
      extra: 'W1350×1350 ㄱ자 행거 _CO W2250×800 ㄷ자 행거 _CO',
    })!;
    expect(s).toMatchObject({ model: 'rack', sub: 'ㄱ자 행거', params: { layout: 'cornerR' } });
  });

  it('uses the layout AI saw in the photos when the name has none', () => {
    expect(classifyShape({ name: '시스템 행거', features: { layout: 'U' } })!.params.layout).toBe('U');
    expect(classifyShape({ name: '시스템 행거', features: { layout: 'L' } })!.params.layout).toBe('cornerR');
    expect(classifyShape({ name: '스탠드 행거' })!.params.layout).toBe('straight');
  });

  it('reads the layout of each size option', () => {
    const shape = classifyShape({ name: '드레스룸 시스템 행거' });
    const opts = parseOptionLabels(['W1900×1350 ㄱ자 행거 _CO', 'W2250×800 ㄷ자 행거 _CO'], shape);
    expect(opts).toEqual([
      expect.objectContaining({ dims: { w: 190, d: 135 }, params: { layout: 'cornerR' } }),
      expect.objectContaining({ dims: { w: 225, d: 80 }, params: { layout: 'U' } }),
    ]);
  });

  it('keeps the layout on every option so switching back and forth restores it', () => {
    const p = finalizeProduct({
      name: '그로잉 드레스룸 코너 행거 ㄱ자 시스템행거',
      dims: { w: 115, d: 115 },
      options: [
        { label: 'W1150×1150 ㄱ자 행거 _CO', dims: { w: 115, d: 115 } },
        { label: 'W2250×800 ㄷ자 행거 _CO', dims: { w: 225, d: 80 } },
      ],
    });
    expect(p.params?.layout).toBe('cornerR');
    expect(p.options?.map((o) => o.params?.layout)).toEqual(['cornerR', 'U']);
  });

  it('accepts a layout from the AI reply', () => {
    const p = sanitizeAiProduct({ name: '행거', features: { layout: 'L', legs: 'metal' } });
    expect(p.features).toEqual({ layout: 'L', legs: 'metal' });
    expect(sanitizeAiProduct({ name: '행거', features: { layout: 'Z' } }).features).toBeUndefined();
  });
});

describe('rack 3D model', () => {
  const dims = { w: 190, d: 135, h: 170 };

  it('fits every layout inside the stated size', () => {
    for (const layout of ['straight', 'cornerR', 'cornerL', 'U']) {
      const b = boxOf(build({ layout, style: 'double' }, dims));
      expect(b.min.x, layout).toBeGreaterThanOrEqual(-dims.w / 2 - 0.01);
      expect(b.max.x, layout).toBeLessThanOrEqual(dims.w / 2 + 0.01);
      expect(b.min.z, layout).toBeGreaterThanOrEqual(-dims.d / 2 - 0.01);
      expect(b.max.z, layout).toBeLessThanOrEqual(dims.d / 2 + 0.01);
      expect(b.min.y, layout).toBeCloseTo(0);
      expect(b.max.y, layout).toBeLessThanOrEqual(dims.h + 0.01);
    }
  });

  it('leaves the open side of an L or U rack empty', () => {
    const a = rackArmDepth('cornerR', dims.w, dims.d, 50);
    // ㄱ자 (right): back run along the wall, side run forward on the right, front-left empty
    const right = build({ layout: 'cornerR' }, dims);
    expect(occupied(right, -dims.w / 2, -dims.w / 2 + 40, -dims.d / 2 + a + 5, dims.d / 2)).toBe(false);
    expect(occupied(right, dims.w / 2 - a, dims.w / 2, dims.d / 2 - 30, dims.d / 2)).toBe(true);
    // ㄱ자 (left) is the mirror image
    const left = build({ layout: 'cornerL' }, dims);
    expect(occupied(left, dims.w / 2 - 40, dims.w / 2, -dims.d / 2 + a + 5, dims.d / 2)).toBe(false);
    expect(occupied(left, -dims.w / 2, -dims.w / 2 + a, dims.d / 2 - 30, dims.d / 2)).toBe(true);
    // ㄷ자: both sides come forward, the middle front stays open
    const u = build({ layout: 'U' }, { w: 225, d: 120, h: 170 });
    expect(occupied(u, -40, 40, -60 + rackArmDepth('U', 225, 120, 50) + 5, 60)).toBe(false);
    expect(occupied(u, -112.5, -80, 30, 60)).toBe(true);
    expect(occupied(u, 80, 112.5, 30, 60)).toBe(true);
  });

  it('keeps the straight rack as before for items saved without a layout', () => {
    const before = boxOf(build({ style: 'shelf' }, { w: 120, d: 45, h: 170 }));
    const straight = boxOf(build({ layout: 'straight', style: 'shelf' }, { w: 120, d: 45, h: 170 }));
    expect(straight.equals(before)).toBe(true);
    expect(before.max.x).toBeGreaterThan(58);
    expect(before.max.x).toBeLessThanOrEqual(60);
  });
});
