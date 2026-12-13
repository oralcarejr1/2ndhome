import type { Wall } from '../types';
import { clamp, raySeg } from './geometry';
import type { PlanViewBox } from '../scene/sceneState';

type Wheel = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'timeStamp'>;

/** Pixel deltas arrive from both trackpads and mouse wheels. Retain a gesture's kind through inertia. */
export function wheelGesture() {
  let previous = -Infinity;
  let panning = false;
  return (e: Wheel) => {
    const pinch = e.ctrlKey || e.metaKey;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const dx = e.deltaX * unit;
    const dy = e.deltaY * unit;
    if (pinch || e.deltaMode) panning = false;
    else if (e.deltaX || e.shiftKey) panning = true;
    else if (e.timeStamp - previous > 140 || Math.abs(dy) >= 100 && dy % 10 === 0)
      panning = Math.abs(dy) < 48 || !Number.isInteger(dy);
    previous = e.timeStamp;
    if (panning) return { dx: e.shiftKey && !dx ? dy : dx, dy: e.shiftKey && !dx ? 0 : dy, factor: 1 };
    return { dx: 0, dy: 0, factor: Math.exp(clamp(dy * (pinch ? .009 : .0016), -.65, .65)) };
  };
}

export function zoomPlan(box: PlanViewBox, factor: number, u = .5, v = .5, aspect = box.h / box.w) {
  const w = clamp(box.w * factor, 80, 5000);
  const h = box.h * w / box.w;
  // The SVG displays a vertically centered slice of the viewBox at the canvas aspect ratio.
  return {
    x: box.x + u * (box.w - w),
    y: box.y + (box.h - h) / 2 + (v - .5) * (box.w - w) * aspect,
    w, h,
  };
}

export function centerPlan(box: PlanViewBox, x: number, z: number, width: number) {
  const { w, h } = zoomPlan(box, width / box.w);
  return { x: x - w / 2, y: z - h / 2, w, h };
}

export function fitPlan(bounds: { minX: number; minY: number; maxX: number; maxY: number }, width: number, height: number) {
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minY + bounds.maxY) / 2;
  const h = bounds.maxY - bounds.minY + 160;
  const w = Math.max(bounds.maxX - bounds.minX + 160, h * Math.max(1, width) / Math.max(1, height));
  return { x: cx - w / 2, y: cz - h / 2, w, h };
}

/** Session-only link between the perspective target in metres and the plan in centimetres. */
export interface Framing { source: '2d' | '3d'; x: number; z: number; scale: number }
export const framing = new Map<string, Framing>();

type Point3 = { x: number; y: number; z: number };

/** Camera and target are both expressed in plan space. Test vertical bounds as well as the wall segment. */
export function wallOccludes(wall: Wall, height: number, eye: Point3, target: Point3) {
  const t = raySeg([eye.x, eye.z], [target.x - eye.x, target.z - eye.z], wall.a, wall.b);
  if (t <= 0 || t >= 1) return false;
  const y = eye.y + t * (target.y - eye.y);
  return y >= 0 && y <= height;
}
