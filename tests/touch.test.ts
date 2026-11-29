import { describe, expect, it } from 'vitest';
import { cardinalScreenAxes, computeJoystickInput, computePinchViewBox, dragThreshold, resolveSheetSwipe, tapThreshold } from '../src/lib/touch';

describe('touch pointer thresholds', () => {
  it('uses wider tap and drag thresholds for touch than mouse/pen', () => {
    expect(tapThreshold('touch')).toBeGreaterThan(tapThreshold('mouse'));
    expect(dragThreshold('touch')).toBeGreaterThan(dragThreshold('mouse'));
    expect(tapThreshold('pen')).toBe(tapThreshold('mouse'));
    expect(dragThreshold(undefined)).toBe(dragThreshold('mouse'));
  });
});

describe('2D pinch-zoom and pan math', () => {
  const rect = { left: 0, top: 0, width: 400, height: 800 };
  const aspect = rect.height / rect.width; // 2
  const orig = { x: 0, y: 0, w: 600, h: 450 };

  const screenToPlan = (vb: { x: number; y: number; w: number; h: number }, sx: number, sy: number) => {
    const vbh = vb.w * aspect;
    const vby = vb.y + (vb.h - vbh) / 2;
    return [vb.x + ((sx - rect.left) / rect.width) * vb.w, vby + ((sy - rect.top) / rect.height) * vbh];
  };

  it('keeps the plan point under the pinch midpoint anchored while zooming in 2x', () => {
    // Midpoint at (150, 300), finger spread doubles from 100px to 200px
    const anchorBefore = screenToPlan(orig, 150, 300);
    const next = computePinchViewBox(orig, aspect, rect, [100, 300], [200, 300], [50, 300], [250, 300]);
    expect(next.w).toBeCloseTo(300, 4);
    const anchorAfter = screenToPlan(next, 150, 300);
    expect(anchorAfter[0]).toBeCloseTo(anchorBefore[0], 4);
    expect(anchorAfter[1]).toBeCloseTo(anchorBefore[1], 4);
  });

  it('pans cleanly when two fingers move together at constant distance', () => {
    const anchorBefore = screenToPlan(orig, 200, 400);
    const next = computePinchViewBox(orig, aspect, rect, [150, 400], [250, 400], [190, 460], [290, 460]);
    expect(next.w).toBeCloseTo(orig.w, 4);
    // Point originally at (200, 400) should now appear at new midpoint (240, 460)
    const anchorAfter = screenToPlan(next, 240, 460);
    expect(anchorAfter[0]).toBeCloseTo(anchorBefore[0], 4);
    expect(anchorAfter[1]).toBeCloseTo(anchorBefore[1], 4);
  });

  it('clamps zoom width within [minW, maxW]', () => {
    const zoomedIn = computePinchViewBox(orig, aspect, rect, [199, 400], [201, 400], [0, 400], [400, 400]);
    expect(zoomedIn.w).toBe(80);

    const zoomedOut = computePinchViewBox(orig, aspect, rect, [0, 400], [400, 400], [199, 400], [201, 400]);
    expect(zoomedOut.w).toBe(5000);
  });
});

describe('1st-person virtual joystick input', () => {
  it('suppresses jitter inside the deadzone while still showing slight knob movement', () => {
    const out = computeJoystickInput(3, -2, 38, 0.14);
    expect(out.fx).toBe(0);
    expect(out.fz).toBe(0);
    expect(out.knobX).toBe(3);
    expect(out.knobY).toBe(-2);
  });

  it('clamps deflection to unit circle and maps up to fz = -1 (forward)', () => {
    const forward = computeJoystickInput(0, -100, 38);
    expect(forward.fx).toBeCloseTo(0, 5);
    expect(forward.fz).toBeCloseTo(-1, 5);
    expect(forward.knobY).toBeCloseTo(-38, 5);

    const diag = computeJoystickInput(80, 80, 38);
    expect(Math.hypot(diag.fx, diag.fz)).toBeCloseTo(1, 5);
    expect(Math.hypot(diag.knobX, diag.knobY)).toBeCloseTo(38, 5);
  });
});

describe('screen-relative cardinal nudge axes', () => {
  it('maps all four horizontal camera quadrants to orthogonal room axes', () => {
    // Facing North (-Z): up = -Z, right = +X
    expect(cardinalScreenAxes(0.1, -0.9)).toEqual({ up: [0, -1], down: [0, 1], right: [1, 0], left: [-1, 0] });
    // Facing East (+X): up = +X, right = +Z
    expect(cardinalScreenAxes(0.8, 0.2)).toEqual({ up: [1, 0], down: [-1, 0], right: [0, 1], left: [0, -1] });
    // Facing South (+Z): up = +Z, right = -X
    expect(cardinalScreenAxes(-0.2, 0.9)).toEqual({ up: [0, 1], down: [0, -1], right: [-1, 0], left: [1, 0] });
    // Facing West (-X): up = -X, right = -Z
    expect(cardinalScreenAxes(-0.9, -0.1)).toEqual({ up: [-1, 0], down: [1, 0], right: [0, -1], left: [0, 1] });
  });
});

describe('mobile bottom-sheet swipe detents', () => {
  it('expands, collapses, or keeps current detent according to swipe delta', () => {
    expect(resolveSheetSwipe('half', -70)).toBe('full');
    expect(resolveSheetSwipe('half', 70)).toBe('closed');
    expect(resolveSheetSwipe('full', 70)).toBe('half');
    expect(resolveSheetSwipe('half', 20)).toBe('half');
    expect(resolveSheetSwipe('full', -80)).toBe('full');
  });
});
