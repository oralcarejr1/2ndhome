import { snap } from '../lib/geometry';
import { effectiveItemDims, snapFloorItem, type SnapGuide } from '../lib/snap';
import { hostBodies, pickSupport, stackDragContext, type StackDrag } from '../lib/stack';
import { activeVersion, getProduct, useStore } from '../store/store';
import type { Vec2 } from '../types';
import { useScene } from './sceneState';
import { linkedIds } from './selection';

export const held = { free: false, pan: false };

export interface Translation {
  id: string;
  ids: string[];
  origin: { x: number; z: number; y: number; rot: number };
  starts: Map<string, { x: number; z: number }>;
  stack: StackDrag | null;
  axis?: 'x' | 'z';
}

/** Called only after crossing the drag threshold, within the caller's undo session. */
export function startTranslation(primary: string, duplicate: boolean): Translation | null {
  const s = useStore.getState();
  const v = activeVersion(s.project)!;
  const group = linkedIds(primary);
  const selected = s.selection.includes(primary) ? [...new Set([...s.selection, ...group])] : group;
  const things = [...v.items.filter((i) => !i.hidden && !i.locked), ...v.people];
  const movable = selected.filter((id) => things.some((it) => it.id === id));
  const origin = things.find((it) => it.id === primary);
  if (!origin || !movable.length) return null;
  const ids = duplicate ? s.duplicateItems(movable, 0) : movable;
  if (!duplicate) s.select(selected);
  const id = ids[movable.indexOf(primary)];
  const starts = new Map(ids.map((key, i) => {
    const it = things.find((it) => it.id === movable[i])!;
    return [key, { x: it.x, z: it.z }];
  }));
  const items = activeVersion(useStore.getState().project)!.items;
  const stack = ids.length === 1 && items.some((it) => it.id === id)
    ? stackDragContext(items, ids, id, (pid) => getProduct(pid, s.project)) : null;
  useScene.getState().set({ moveOrigin: { id, ids, x: origin.x, z: origin.z } });
  return { id, ids, starts, origin, stack };
}

/** Keep the same dominant axis until Shift is released, including after snapping. */
export function constrain(move: Translation, x: number, z: number, shift: boolean): Vec2 {
  if (!shift) move.axis = undefined;
  else move.axis ??= Math.abs(x - move.origin.x) >= Math.abs(z - move.origin.z) ? 'x' : 'z';
  return [move.axis === 'z' ? move.origin.x : x, move.axis === 'x' ? move.origin.z : z];
}

/** World-space movement shared by SVG and WebGL. The latter supplies a ray at each possible support height. */
export function translate(move: Translation, at: (y: number) => Vec2 | null, shift: boolean, floor = true) {
  const s = useStore.getState();
  const project = s.project!;
  const v = activeVersion(project)!;
  const { id, ids, origin, starts, stack } = move;
  const item = v.items.find((it) => it.id === id);
  const prod = item && getProduct(item.productId, project);
  const dims = item && prod && effectiveItemDims(item, prod);
  const gravity = floor && stack?.gravity && !held.free && !shift;
  let guides: SnapGuide[] = [];
  if (gravity && stack.stackable && prod && dims) {
    const hosts = hostBodies(v.items, (pid) => getProduct(pid, project), stack.exclude);
    const hit = pickSupport(hosts, at, { prod, ...dims }, origin.rot, project.plan.ceiling);
    if (hit) {
      useScene.getState().set({ guides, stackOn: hit.host.it.label || hit.host.prod.name });
      s.updateItems(ids, (it) => { it.x = hit.x; it.z = hit.z; it.y = hit.y; it.rot = hit.rot; }, false);
      return guides;
    }
  }
  const point = at(gravity ? 0 : origin.y);
  if (!point) return guides;
  let [x, z] = constrain(move, point[0], point[1], shift);
  let rot = origin.rot;
  if (ids.length === 1 && !held.free && dims) {
    const others = v.items.filter((it) => it.id !== id && !it.hidden && !stack?.riders.includes(it.id));
    const sn = snapFloorItem(project, dims, x, z, origin.rot, others, s.snap, { autoOrient: shift ? 'none' : 'nearest90' });
    [x, z] = constrain(move, sn.x, sn.z, shift);
    rot = sn.rot;
    guides = sn.guides.filter((g) => {
      if (!move.axis) return true;
      const alongX = g.a[1] === g.b[1];
      const snapAxis = (g.kind === 'gap' ? alongX : !alongX) ? 'x' : 'z';
      return snapAxis === move.axis;
    });
  } else if (!held.free && s.snap.grid) {
    [x, z] = constrain(move, snap(x, s.snap.grid), snap(z, s.snap.grid), shift);
  }
  useScene.getState().set({ guides, stackOn: null });
  s.updateItems(ids, (it) => {
    const start = starts.get(it.id)!;
    it.x = start.x + (x - origin.x);
    it.z = start.z + (z - origin.z);
    if (it.id === id && ids.length === 1) {
      it.rot = rot;
      it.y = gravity ? 0 : origin.y;
    }
  }, false);
  return guides;
}
