import { useEffect, useRef } from 'react';
import { dragThreshold } from '../lib/touch';
import { useScene, requestCamera, type ScreenRect } from './sceneState';
import { activeVersion, getProduct, useStore } from '../store/store';
import type { Vec2 } from '../types';

export type Projected = Map<string, ScreenRect>;

export function screenBounds(points: Vec2[]): ScreenRect {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

/** Update only when a selected object's position changes by a visible amount. */
export function updateAnchor(projected: Projected) {
  const s = useScene.getState();
  const points: Vec2[] = [];
  for (const id of useStore.getState().selection) {
    const bounds = projected.get(id);
    if (bounds) points.push([bounds.left, bounds.top], [bounds.right, bounds.bottom]);
  }
  if (!points.length) {
    if (s.anchor) s.set({ anchor: null });
    return;
  }
  const anchor = screenBounds(points);
  const prev = s.anchor;
  if (!prev || (Object.keys(anchor) as (keyof ScreenRect)[]).some((k) => Math.abs(anchor[k] - prev[k]) >= 0.5)) s.set({ anchor });
}

export function linkedIds(id: string) {
  const items = activeVersion(useStore.getState().project)?.items ?? [];
  const group = items.find((it) => it.id === id)?.groupId;
  return group ? items.filter((it) => !it.hidden && it.groupId === group).map((it) => it.id) : [id];
}

export function focusSelection(ids = useStore.getState().selection) {
  const v = activeVersion(useStore.getState().project);
  if (!v) return;
  const selected = [...v.items, ...v.people].filter((it) => ids.includes(it.id));
  if (!selected.length) return;
  const project = useStore.getState().project;
  const bounds = selected.map((it) => {
    const d = 'productId' in it ? it.dims ?? getProduct(it.productId, project)?.dims : undefined;
    const rad = it.rot * Math.PI / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const dx = d ? (cos * d.w + sin * d.d) / 2 : 25;
    const dz = d ? (sin * d.w + cos * d.d) / 2 : 25;
    return { x0: it.x - dx, x1: it.x + dx, z0: it.z - dz, z1: it.z + dz, y0: it.y, y1: it.y + (d?.h ?? 160) };
  });
  const mid = (low: 'x0' | 'z0' | 'y0', high: 'x1' | 'z1' | 'y1') => {
    const a = Math.min(...bounds.map((b) => b[low]));
    const b = Math.max(...bounds.map((b) => b[high]));
    return [(a + b) / 2, b - a];
  };
  const [x, w] = mid('x0', 'x1');
  const [z, d] = mid('z0', 'z1');
  const [y, h] = mid('y0', 'y1');
  requestCamera('focus', { x, z, y, span: Math.max(w, d, h) });
}

type CanvasElement = HTMLCanvasElement | SVGSVGElement;
type Handlers = { hits: (e: MouseEvent) => string[]; bounds: () => Projected };

/** Both canvases use the same right-click, box selection and overlapping-object rules. */
export function useCanvasSelection(el: CanvasElement | null, handlers: Handlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!el) return;
    let start: PointerEvent | null = null;
    let pressed: PointerEvent | null = null;
    let right: PointerEvent | null = null;
    let lastClick: { x: number; y: number; time: number; id: string } | null = null;
    const ready = () => {
      const s = useStore.getState();
      return s.view !== 'walk' && s.view !== 'mood' && !s.placing && !s.placingPerson && !s.measure;
    };
    const cancel = () => {
      if (start) {
        if (el.hasPointerCapture(start.pointerId)) el.releasePointerCapture(start.pointerId);
        el.style.cursor = '';
        useScene.getState().set({ box: null, dragging: false });
      }
      start = right = null;
    };
    const menu = (e: MouseEvent) => {
      e.preventDefault();
      if (!ready() || useStore.getState().focusMode) return;
      if (right && Math.hypot(e.clientX - right.clientX, e.clientY - right.clientY) > 4) return;
      const hits = latest.current.hits(e);
      const s = useStore.getState();
      if (!hits.length || !s.selection.includes(hits[0])) s.select(hits.length ? linkedIds(hits[0]) : []);
      useScene.getState().set({ menu: { x: e.clientX, y: e.clientY, hits } });
    };
    const down = (e: PointerEvent) => {
      pressed = null;
      if (!ready()) return;
      if (e.button === 0) pressed = e;
      right = e.button === 2 ? e : null;
      if (e.button !== 0 || !e.shiftKey || latest.current.hits(e).length || (e.target as Element).closest('[data-k]')) return;
      start = e;
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const move = (e: PointerEvent) => {
      if (right && Math.hypot(e.clientX - right.clientX, e.clientY - right.clientY) > 4 && useScene.getState().menu)
        useScene.getState().set({ menu: null });
      if (!start || e.pointerId !== start.pointerId) return;
      e.stopImmediatePropagation();
      if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < dragThreshold(e.pointerType) && !useScene.getState().box) return;
      el.style.cursor = 'crosshair';
      const box = screenBounds([[start.clientX, start.clientY], [e.clientX, e.clientY]]);
      useScene.getState().set({ box, dragging: true });
    };
    const up = (e: PointerEvent) => {
      if (!start || start.pointerId !== e.pointerId) return;
      e.stopImmediatePropagation();
      const box = useScene.getState().box;
      if (box) {
        const ids = new Set(useStore.getState().selection);
        for (const [id, r] of latest.current.bounds()) {
          if (r.right >= box.left && r.left <= box.right && r.bottom >= box.top && r.top <= box.bottom)
            linkedIds(id).forEach((key) => ids.add(key));
        }
        useStore.getState().select([...ids]);
      }
      cancel();
    };
    const key = (e: KeyboardEvent) => {
      if (!start || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    const wasTap = (e: MouseEvent) => pressed && Math.hypot(e.clientX - pressed.clientX, e.clientY - pressed.clientY) < dragThreshold(pressed.pointerType);
    const click = (e: MouseEvent) => {
      if (!wasTap(e) || !ready() || e.button || e.shiftKey || e.altKey || e.detail === 2 || (e.target as Element).closest('[data-k="frot"]')) return;
      const ids = latest.current.hits(e);
      if (ids.length < 2) { lastClick = null; return; }
      const now = performance.now();
      const again = lastClick && now - lastClick.time < 4000 && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 5;
      const next = again && lastClick ? (ids.indexOf(lastClick.id) + 1) % ids.length : 0;
      if (again) useStore.getState().select(linkedIds(ids[next]));
      lastClick = { x: e.clientX, y: e.clientY, time: now, id: ids[next] };
    };
    const dbl = (e: MouseEvent) => {
      if (!wasTap(e) || !ready() || e.button || e.shiftKey || e.altKey || (e.target as Element).closest('[data-k="frot"]')) return;
      const [id] = latest.current.hits(e);
      if (id) {
        useStore.getState().select(linkedIds(id));
        focusSelection([id]);
      } else requestCamera('iso');
    };
    el.addEventListener('contextmenu', menu as EventListener);
    el.addEventListener('pointerdown', down as EventListener, true);
    el.addEventListener('pointermove', move as EventListener, true);
    el.addEventListener('pointerup', up as EventListener, true);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('click', click as EventListener);
    el.addEventListener('dblclick', dbl as EventListener);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', cancel);
    return () => {
      cancel();
      el.removeEventListener('contextmenu', menu as EventListener);
      el.removeEventListener('pointerdown', down as EventListener, true);
      el.removeEventListener('pointermove', move as EventListener, true);
      el.removeEventListener('pointerup', up as EventListener, true);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('click', click as EventListener);
      el.removeEventListener('dblclick', dbl as EventListener);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', cancel);
      useScene.getState().set({ menu: null });
    };
  }, [el]);
}
