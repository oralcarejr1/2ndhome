import { deg2rad } from './geometry';

export type Axis = 'x' | 'z';
export type Alignment = 'left' | 'right' | 'top' | 'bottom' | 'cx' | 'cz';
export interface Footprint { x: number; z: number; halfX: number; halfZ: number }
type Piece = Footprint & { id: string; locked?: boolean };
export interface Arrangement {
  axis: Axis;
  positions: Map<string, number>;
  reason?: string;
}

/** Bounds projected onto the room axes, including arbitrary rotations. */
export function footprint(x: number, z: number, rot: number, dims: { w: number; d: number }): Footprint {
  const a = deg2rad(rot);
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { x, z, halfX: (c * dims.w + s * dims.d) / 2, halfZ: (s * dims.w + c * dims.d) / 2 };
}

export const half = (f: Footprint, axis: Axis) => axis === 'x' ? f.halfX : f.halfZ;

export function alignPieces(pieces: Piece[], mode: Alignment): Arrangement {
  const axis = mode === 'left' || mode === 'right' || mode === 'cx' ? 'x' : 'z';
  const sign = mode === 'left' || mode === 'top' ? -1 : mode === 'right' || mode === 'bottom' ? 1 : 0;
  const positions = new Map<string, number>();
  if (pieces.length < 2) return { axis, positions, reason: '가구를 2개 이상 선택하세요' };
  const locked = pieces.filter((p) => p.locked);
  if (locked.length === pieces.length) return { axis, positions, reason: '선택한 가구가 모두 고정되어 있어요' };
  const start = Math.min(...pieces.map((p) => p[axis] - half(p, axis)));
  const end = Math.max(...pieces.map((p) => p[axis] + half(p, axis)));
  const edge = (p: Piece) => p[axis] + sign * half(p, axis);
  const target = locked.length ? edge(locked[0]) : sign === -1 ? start : sign === 1 ? end : (start + end) / 2;
  if (locked.some((p) => Math.abs(edge(p) - target) > .01))
    return { axis, positions, reason: '정렬 기준이 다른 고정 가구가 있어요' };
  for (const p of pieces) if (!p.locked) positions.set(p.id, target - sign * half(p, axis));
  return { axis, positions };
}

/** Keep both end pieces stationary while equalizing the clear space between edges. */
export function distributePieces(pieces: Piece[], axis: Axis): Arrangement {
  const positions = new Map<string, number>();
  if (pieces.length < 3) return { axis, positions, reason: '가구를 3개 이상 선택하세요' };
  const sorted = [...pieces].sort((a, b) => a[axis] - b[axis]);
  const first = sorted[0], last = sorted[sorted.length - 1];
  let edge = first[axis] + half(first, axis);
  const inside = sorted.slice(1, -1);
  const space = last[axis] - half(last, axis) - edge - inside.reduce((sum, p) => sum + 2 * half(p, axis), 0);
  if (space < -.01) return { axis, positions, reason: '양 끝 가구 사이에 공간이 부족해요' };
  const gap = Math.max(0, space / (pieces.length - 1));
  for (const p of inside) {
    const center = edge + gap + half(p, axis);
    if (p.locked && Math.abs(p[axis] - center) > .01)
      return { axis, positions: new Map(), reason: '가운데 고정된 가구를 먼저 풀어주세요' };
    if (!p.locked) positions.set(p.id, center);
    edge = center + half(p, axis);
  }
  return { axis, positions, reason: positions.size ? undefined : '가운데 가구가 고정되어 있어요' };
}
