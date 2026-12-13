import { useLayoutEffect, useRef } from 'react';
import { defaultElev, defaultMount } from '../catalog/products';
import { computeIssues, nearestWall } from '../lib/analysis';
import { normDeg, rad2deg } from '../lib/geometry';
import { snapFloorItem, type SnapGuide } from '../lib/snap';
import { canStack, hostBodies, pickSupport } from '../lib/stack';
import { activeVersion, getProduct, useStore } from '../store/store';
import type { PlacedItem, Vec2 } from '../types';
import { held } from './drag';
import { useScene, type Ghost } from './sceneState';

type Pointer = Pick<MouseEvent, 'clientX' | 'clientY'>;
type Location = Pick<Ghost, 'x' | 'y' | 'z' | 'rot'>;
interface Surface {
  at: (height: number) => Vec2 | null;
  wall?: (dims: Required<PlacedItem>['dims']) => Location | null;
  support?: () => { x: number; z: number; y: number; id?: string | null } | null;
}

type ProjectPointer = (event: Pointer) => Surface;
let projectPointer: ProjectPointer | null = null;
let last: { pointer: Pointer; placement: ReturnType<typeof useStore.getState>['placing'] } | null = null;

/** Catalog drags retain pointer capture on the tile. Both views expose their current inverse transform here. */
export function usePlacementSurface(active: boolean, project: ProjectPointer) {
  const latest = useRef(project);
  latest.current = project;
  useLayoutEffect(() => {
    if (!active) return;
    const read: ProjectPointer = (e) => latest.current(e);
    projectPointer = read;
    return () => {
      if (projectPointer === read) projectPointer = null;
      last = null;
    };
  }, [active]);
}

export function clearPreview() {
  last = null;
  useScene.getState().set({ ghost: null, stackOn: null, guides: [] });
}

export function previewPlacement({ clientX, clientY }: Pointer) {
  const s = useStore.getState();
  const { placing, project } = s;
  const version = activeVersion(project);
  if (!project || !version || !projectPointer || !placing) return;
  const prod = getProduct(placing.productId, project);
  if (!prod) return;
  const pointer = { clientX, clientY };
  const surface = projectPointer(pointer);
  const sc = useScene.getState();
  const dims = placing.dims ?? prod.dims;
  const mount = defaultMount(prod);
  const rot = sc.ghost?.rot ?? 0;
  const manual = sc.ghostManualRot;
  const show = (loc: Location, stackOn: string | null = null, guides: SnapGuide[] = []) => {
    const it: PlacedItem = { ...placing, ...loc, id: '__preview' };
    const issues = computeIssues(project, { ...version, items: [...version.items, it] }, it.id).get(it.id);
    const error = issues?.find((i) => i.level === 'bad');
    last = { pointer, placement: placing };
    sc.set({ ghost: { ...loc, valid: !error, reason: error?.msg ?? issues?.[0]?.msg }, stackOn, guides });
  };
  if (!held.free && mount === 'wall' && !manual) {
    const loc = surface.wall?.(dims);
    if (loc) return show(loc);
    const at = surface.at(0);
    const w = at && nearestWall(project.plan, at);
    if (w) {
      const offset = w.wall.thickness / 2 + dims.d / 2 + 0.2;
      return show({
        x: w.pt[0] + w.n[0] * offset, z: w.pt[1] + w.n[1] * offset,
        rot: normDeg(rad2deg(Math.atan2(w.n[0], w.n[1]))), y: defaultElev(prod, project.plan.ceiling),
      });
    }
  }
  if (!held.free && canStack(prod, dims.h)) {
    if (mount === 'surface') {
      const hit = surface.support?.();
      const host = hit && version.items.find((it) => it.id === hit.id);
      if (host && hit) return show({ x: hit.x, z: hit.z, y: hit.y, rot }, host.label || getProduct(host.productId, project)?.name || null);
    }
    const hosts = hostBodies(version.items, (id) => getProduct(id, project));
    const hit = pickSupport(hosts, surface.at, { prod, ...dims }, rot, project.plan.ceiling, { faceHost: !manual });
    if (hit) return show({ x: hit.x, z: hit.z, y: hit.y, rot: hit.rot }, hit.host.it.label || hit.host.prod.name);
  }
  const p = surface.at(0);
  if (!p) return clearPreview();
  const sn = held.free
    ? { x: p[0], z: p[1], rot, guides: [] }
    : snapFloorItem(project, dims, p[0], p[1], rot, version.items.filter((it) => !it.hidden), s.snap, { autoOrient: manual ? 'none' : 'faceRoom' });
  const y = mount === 'ceiling' ? project.plan.ceiling - dims.h : defaultElev(prod, project.plan.ceiling);
  show({ x: sn.x, z: sn.z, rot: sn.rot, y }, null, sn.guides);
}

export function refreshPlacement(turn = 0) {
  const { ghost, set } = useScene.getState();
  if (!last || last.placement !== useStore.getState().placing || !ghost) return;
  if (turn) set({ ghost: { ...ghost, rot: normDeg(ghost.rot + turn) }, ghostManualRot: true });
  previewPlacement(last.pointer);
}

export function commitPlacement(e: Pointer, repeat = false) {
  previewPlacement(e);
  const s = useStore.getState();
  const g = useScene.getState().ghost;
  if (!s.placing || !g || last?.placement !== s.placing) return false;
  if (!g.valid) {
    s.notify(g.reason ?? '다른 위치를 선택하세요');
    return false;
  }
  const { productId, dims, params } = s.placing;
  s.addItem(productId, g.x, g.z, { rot: g.rot, y: g.y, dims, params });
  if (repeat) previewPlacement(e);
  else s.cancelPlacing();
  return true;
}
