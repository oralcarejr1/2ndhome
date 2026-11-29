import type { PlanViewBox } from '../scene/sceneState';
import type { Vec2 } from '../types';

/** Touch tap movement allowance (px) before treating gesture as a drag. */
export function tapThreshold(pointerType?: string): number {
  return pointerType === 'touch' ? 12 : 5;
}

/** Drag deadzone (px) before moving an already-selected item. */
export function dragThreshold(pointerType?: string): number {
  return pointerType === 'touch' ? 8 : 4;
}

/** True on primary touch devices without hover capability. */
export function isTouchOnlyDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(hover: none) and (pointer: coarse)').matches || window.matchMedia('(hover: none)').matches;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Compute updated 2D SVG PlanViewBox for a two-finger pinch-zoom + pan gesture.
 * Keeps the floorplan point under the initial midpoint anchored under the current midpoint.
 */
export function computePinchViewBox(
  origVb: PlanViewBox,
  aspect: number,
  rect: RectLike,
  p1Start: Vec2,
  p2Start: Vec2,
  p1Cur: Vec2,
  p2Cur: Vec2,
  minW = 80,
  maxW = 5000,
): PlanViewBox {
  const rw = Math.max(1, rect.width);
  const rh = Math.max(1, rect.height);
  const startDist = Math.max(1, Math.hypot(p2Start[0] - p1Start[0], p2Start[1] - p1Start[1]));
  const curDist = Math.max(1, Math.hypot(p2Cur[0] - p1Cur[0], p2Cur[1] - p1Cur[1]));

  const scale = startDist / curDist;
  const nw = Math.min(maxW, Math.max(minW, origVb.w * scale));
  const ff = nw / origVb.w;
  const nh = origVb.h * ff;

  const startVbh = origVb.w * aspect;
  const startVby = origVb.y + (origVb.h - startVbh) / 2;
  const u0 = ((p1Start[0] + p2Start[0]) / 2 - rect.left) / rw;
  const v0 = ((p1Start[1] + p2Start[1]) / 2 - rect.top) / rh;
  const anchorX = origVb.x + u0 * origVb.w;
  const anchorY = startVby + v0 * startVbh;

  const newVbh = nw * aspect;
  const u1 = ((p1Cur[0] + p2Cur[0]) / 2 - rect.left) / rw;
  const v1 = ((p1Cur[1] + p2Cur[1]) / 2 - rect.top) / rh;

  const nx = anchorX - u1 * nw;
  const newVby = anchorY - v1 * newVbh;
  const ny = newVby - (nh - newVbh) / 2;

  return { x: nx, y: ny, w: nw, h: nh };
}

export interface JoystickOutput {
  /** Strafe axis (-1 left .. +1 right). */
  fx: number;
  /** Forward/back axis (-1 forward .. +1 backward). */
  fz: number;
  /** Clamped visual knob offset in px. */
  knobX: number;
  knobY: number;
}

/**
 * Convert raw pointer delta from joystick center into normalized walk axes and clamped knob coordinates.
 */
export function computeJoystickInput(dx: number, dy: number, radius: number, deadzone = 0.14): JoystickOutput {
  const r = Math.max(1, radius);
  const len = Math.hypot(dx, dy);
  if (len === 0) return { fx: 0, fz: 0, knobX: 0, knobY: 0 };
  const clamped = Math.min(len, r);
  const ux = dx / len;
  const uy = dy / len;
  const knobX = len <= r ? dx : ux * r;
  const knobY = len <= r ? dy : uy * r;
  const normMag = clamped / r;
  if (normMag <= deadzone) {
    return { fx: 0, fz: 0, knobX, knobY };
  }
  const scaled = (normMag - deadzone) / (1 - deadzone);
  return { fx: ux * scaled, fz: uy * scaled, knobX, knobY };
}

export interface CardinalAxes {
  up: Vec2;
  down: Vec2;
  left: Vec2;
  right: Vec2;
}

const cleanZero = (n: number) => (n === 0 ? 0 : n);

/**
 * Snap a camera's horizontal forward direction (XZ plane) to the nearest room-aligned cardinal axes.
 * Ensures D-pad / nudge buttons always move furniture visually Up/Down/Left/Right on screen.
 */
export function cardinalScreenAxes(forwardX: number, forwardZ: number): CardinalAxes {
  let ux: number;
  let uz: number;
  if (Math.abs(forwardX) > Math.abs(forwardZ)) {
    ux = forwardX >= 0 ? 1 : -1;
    uz = 0;
  } else {
    ux = 0;
    uz = forwardZ > 0 ? 1 : -1;
  }
  // In XZ plane with +Y up, screen-right = forward × up = (-uz, ux)
  const rx = cleanZero(-uz);
  const rz = cleanZero(ux);
  return {
    up: [cleanZero(ux), cleanZero(uz)],
    down: [cleanZero(-ux), cleanZero(-uz)],
    right: [rx, rz],
    left: [cleanZero(-rx), cleanZero(-rz)],
  };
}

export type SheetDetent = 'closed' | 'half' | 'full';

/** Resolve the next bottom-sheet detent after a vertical swipe gesture. */
export function resolveSheetSwipe(current: 'half' | 'full', deltaY: number, threshold = 52): SheetDetent {
  if (deltaY > threshold) {
    return current === 'full' ? 'half' : 'closed';
  }
  if (deltaY < -threshold) {
    return 'full';
  }
  return current;
}
