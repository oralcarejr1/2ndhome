import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/catalog/seed';
import { centerPlan, fitPlan, wallOccludes, wheelGesture, zoomPlan } from '../src/lib/camera';
import { merge3, sameSyncContent } from '../src/store/merge';
import type { Wall } from '../src/types';

describe('studio camera', () => {
  it('keeps an off-center point fixed when the displayed slice is taller than the plan', () => {
    const box = { x: -1, y: 2, w: 500, h: 200 };
    const point = (b: typeof box) => [b.x + .2 * b.w, b.y + b.h / 2 + .3 * b.w * 1.5];
    expect(point(zoomPlan(box, .75, .2, .8, 1.5))).toEqual(point(box));
    expect(zoomPlan(box, .01).w).toBe(80);
  });

  it('fits the full plan and restores its center at a different zoom', () => {
    const b = fitPlan({ minX: -10, maxX: 25, minY: 10, maxY: 50 }, 900, 300);
    expect(b.w / 3).toBeGreaterThanOrEqual(b.h);
    const c = centerPlan(b, 22, 10, b.w * .5);
    expect(c.x + c.w / 2).toBeCloseTo(22);
    expect(c.y + c.h / 2).toBeCloseTo(10);
  });

  it('distinguishes scroll wheels, trackpad pan, and pinch', () => {
    const gesture = wheelGesture();
    const event = { deltaX: 0, deltaY: -120, deltaMode: 0, ctrlKey: false, metaKey: false, shiftKey: false, timeStamp: 1 };
    expect(gesture(event).factor).toBeLessThan(1);
    expect(gesture({ ...event, deltaX: 8, deltaY: 7 })).toEqual({ dx: 8, dy: 7, factor: 1 });
    expect(gesture({ ...event, deltaY: 4, ctrlKey: true }).factor).toBeGreaterThan(1);
    expect(gesture({ ...event, deltaY: 3, deltaMode: 1 }).factor).toBeGreaterThan(1);
  });

  it('fades only walls intersecting the sight line before the target', () => {
    const wall: Wall = { id: 'test', a: [0, -1], b: [0, 1], thickness: 1 };
    const eye = { x: -1, y: 2, z: 0 };
    const target = { x: 1, y: 1, z: 0 };
    expect(wallOccludes(wall, 2, eye, target)).toBe(true);
    expect(wallOccludes(wall, 1, eye, target)).toBe(false);
    expect(wallOccludes(wall, 2, eye, { ...target, x: -.5 })).toBe(false);
    expect(wallOccludes(wall, 2, eye, { ...target, z: 4 })).toBe(false);
  });

  it('preserves independently bookmarked viewpoints across devices', () => {
    const base = sampleProject();
    const local = structuredClone(base);
    const other = structuredClone(base);
    local.cameraViews = [{ id: 'a', name: 'plan', view: '2d', box: { x: 0, y: 0, w: 1, h: 1 } }];
    other.cameraViews = [{ id: 'b', name: 'perspective', view: '3d', pos: [1, 1, 1], target: [0, 0, 0] }];
    expect(sameSyncContent(local, base)).toBe(false);
    expect(merge3(base, local, other).merged.cameraViews?.map((v) => v.id).sort()).toEqual(['a', 'b']);
  });
});
