import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { centerPlan, fitPlan, framing, wheelGesture, zoomPlan } from '../lib/camera';
import { prefersReducedMotion } from '../lib/preferences';
import { camForward, useScene, type PlanViewBox } from '../scene/sceneState';

type Box = PlanViewBox;
type Bounds = Parameters<typeof fitPlan>[0];

export function usePlanCamera(projectId: string, bounds: Bounds, svg: RefObject<SVGSVGElement>) {
  const req = useScene((s) => s.camReq);
  const currentBounds = useRef(bounds);
  currentBounds.current = bounds;
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [vb, render] = useState(() => fitPlan(bounds, size.w, size.h));
  const live = useRef(vb);
  const animation = useRef<{ id: number; from: Box; to: Box; wheel: boolean }>();
  const fit = () => fitPlan(currentBounds.current, svg.current?.clientWidth ?? size.w, svg.current?.clientHeight ?? size.h);
  const cancel = () => {
    if (animation.current) cancelAnimationFrame(animation.current.id);
    animation.current = undefined;
  };
  const show = (next: Box) => {
    live.current = next;
    render(next);
    framing.set(projectId, { source: '2d', x: next.x + next.w / 2, z: next.y + next.h / 2, scale: next.w / fit().w });
  };
  const setVb = (next: Box) => { cancel(); show(next); };
  const fly = (to: Box, duration = 350, wheel = false) => {
    cancel();
    if (prefersReducedMotion()) return show(to);
    const from = live.current;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const k = 1 - (1 - t) ** 3;
      const mix = (a: number, b: number) => a + (b - a) * k;
      show({ x: mix(from.x, to.x), y: mix(from.y, to.y), w: mix(from.w, to.w), h: mix(from.h, to.h) });
      animation.current = t < 1 ? { id: requestAnimationFrame(step), from, to, wheel } : undefined;
    };
    animation.current = { id: requestAnimationFrame(step), from, to, wheel };
  };

  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return;
    const sc = useScene.getState();
    const frame = framing.get(projectId);
    const base = fit();
    live.current = frame?.source === '3d'
      ? centerPlan(base, frame.x, frame.z, base.w * frame.scale)
      : sc.planVb[projectId] ?? base;
    render(live.current);
    camForward.x = 0;
    camForward.z = -1;
    document.querySelector<HTMLElement>('.camera-bar .compass')?.style.removeProperty('transform');
    const captureView = () => ({ view: '2d' as const, box: { ...live.current } });
    sc.set({ captureView });
    const resize = () => {
      setSize({ w: el.clientWidth, h: el.clientHeight });
      if (!framing.has(projectId) && !animation.current) {
        live.current = fit();
        render(live.current);
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    const gesture = wheelGesture();
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (useScene.getState().dragging) return;
      const { dx, dy, factor } = gesture(e);
      const r = el.getBoundingClientRect();
      const b = animation.current?.wheel ? animation.current.to : live.current;
      const next = zoomPlan(b, factor, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, r.height / r.width);
      next.x += dx * b.w / r.width;
      next.y += dy * b.w / r.width;
      fly(next, 105, true);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !animation.current) return;
      e.preventDefault();
      e.stopPropagation();
      setVb(animation.current.from);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', cancel, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      cancel();
      observer.disconnect();
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('keydown', escape, true);
      const state = useScene.getState();
      state.set({
        planVb: { ...state.planVb, [projectId]: live.current },
        ...(state.captureView === captureView && { captureView: null }),
      });
    };
  }, [projectId]);

  useLayoutEffect(() => {
    if (!req || (req.pose && req.pose.view !== '2d')) return;
    const base = fit();
    if (req.preset === 'iso') fly(base);
    else if (req.preset === 'focus' && req.x != null && req.z != null)
      fly(centerPlan(base, req.x, req.z, (req.span ?? 180) * 1.65 * Math.max(1, size.w / size.h)));
    else if (req.preset === 'zoom') fly(zoomPlan(animation.current?.to ?? live.current, req.f ?? 1), 145);
    else if (req.pose?.view === '2d') fly(req.pose.box);
    else return;
    useScene.getState().set({ camReq: null });
  }, [req]);
  return { vb, setVb, size };
}
