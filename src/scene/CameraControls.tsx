import { OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { framing, wheelGesture } from '../lib/camera';
import { bboxOf, clamp, deg2rad } from '../lib/geometry';
import { prefersReducedMotion } from '../lib/preferences';
import { getProduct, useStore } from '../store/store';
import type { Project, Version } from '../types';
import { held } from './drag';
import { camForward, useScene, type SavedCamera } from './sceneState';

const S = .01;

export function planBounds(p: Project) {
  const pts = p.plan.rooms.flatMap((r) => r.points).concat(p.plan.walls.flatMap((w) => [w.a, w.b]));
  return pts.length ? bboxOf(pts) : { minX: 0, minY: 0, maxX: 500, maxY: 400 };
}

/** Fit the plan inside the space between the panels, including on portrait displays. */
function overview(project: Project, width: number, height: number) {
  const b = planBounds(project);
  const center = new THREE.Vector3((b.minX + b.maxX) * S / 2, project.plan.ceiling * S * .4, (b.minY + b.maxY) * S / 2);
  const back = new THREE.Vector3(.35, 1.05, .95).normalize();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), back).normalize();
  const up = new THREE.Vector3().crossVectors(back, right);
  const slope = Math.tan(Math.PI / 8); // half of 45° vertical field of view
  const horizontal = slope * Math.max(1, width) / Math.max(1, height) * .93;
  const vertical = slope * Math.max(.4, 1 - 152 / Math.max(1, height));
  let distance = 1;
  for (const x of [b.minX, b.maxX]) for (const z of [b.minY, b.maxY]) for (const y of [0, project.plan.ceiling]) {
    const corner = new THREE.Vector3(x * S, y * S, z * S).sub(center);
    const required = Math.max(Math.abs(corner.dot(right)) / horizontal, Math.abs(corner.dot(up)) / vertical);
    distance = Math.max(distance, required + corner.dot(back));
  }
  return { pos: center.clone().addScaledVector(back, distance).toArray(), target: center.toArray() };
}

function restoreView(projectId: string, base: SavedCamera): SavedCamera {
  const saved = useScene.getState().camSaved[projectId] ?? base;
  const frame = framing.get(projectId);
  if (frame?.source !== '2d') return saved;
  const distance = new THREE.Vector3(...base.pos).distanceTo(new THREE.Vector3(...base.target));
  const target = new THREE.Vector3(frame.x * S, saved.target[1], frame.z * S);
  const offset = new THREE.Vector3(...saved.pos).sub(new THREE.Vector3(...saved.target));
  offset.setLength(clamp(distance * frame.scale, .8, 40));
  return { pos: offset.add(target).toArray(), target: target.toArray() };
}

const topViews = new Map<string, SavedCamera & { zoom: number }>();

interface Flight {
  t0: number;
  duration: number;
  p0: THREE.Vector3;
  p1: THREE.Vector3;
  tgt0: THREE.Vector3;
  tgt1: THREE.Vector3;
  zoom: boolean;
  z0: number;
  z1: number;
}

type Controls = {
  object: THREE.Camera;
  target: THREE.Vector3;
  mouseButtons: Partial<Record<'LEFT' | 'RIGHT' | 'MIDDLE', THREE.MOUSE>>;
  enabled: boolean;
  enableDamping: boolean;
  update: () => void;
  addEventListener: (event: string, listener: () => void) => void;
  removeEventListener: (event: string, listener: () => void) => void;
};

/** Bind controls only after the correct camera has mounted. Do not replay an old request on remount. */
export function StudioCamera({ project, version, top }: { project: Project; version: Version; top: boolean }) {
  const { size } = useThree();
  const dragging = useScene((s) => s.dragging);
  const [camera, setCamera] = useState<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const base = useMemo(() => overview(project, size.width, size.height), [project.id, size.width, size.height]);
  // Keep user-adjusted views stable through panel animations. Auto-fit only untouched views.
  const adjusted = useRef<SavedCamera | null>(null);
  const initial = useMemo(() => adjusted.current ?? restoreView(project.id, base), [project.id, base]);
  const topView = useMemo(() => topViews.get(project.id), [project.id]);
  const b = useMemo(() => planBounds(project), [project.id, project.plan]);
  const target = useMemo<[number, number, number]>(() => top ? topView?.target ?? [initial.target[0], 0, initial.target[2]] : initial.target, [top, initial, topView]);
  const topPos = useMemo<[number, number, number]>(() => topView?.pos ?? [target[0], 20, target[2]], [target, topView]);
  const zoom = Math.min(size.width / ((b.maxX - b.minX) * S * 1.15), size.height / ((b.maxY - b.minY) * S * 1.4 + .5));
  return <>
    {top
      ? <OrthographicCamera ref={setCamera} makeDefault position={topPos} zoom={topView?.zoom ?? zoom} near={.1} far={100} up={[0, 0, -1]} />
      : <PerspectiveCamera ref={setCamera} makeDefault position={initial.pos} fov={45} near={.05} far={200} />}
    {camera && <>
      <OrbitControls makeDefault camera={camera} target={target} enabled={!dragging}
        maxPolarAngle={top ? Math.PI : Math.PI / 2 - .03} minDistance={.8} maxDistance={40}
        enableRotate={!top} screenSpacePanning zoomToCursor enableDamping={!prefersReducedMotion()} dampingFactor={.16}
        mouseButtons={{ LEFT: top ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }}
        touches={{ ONE: top ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }} />
      <Motion camera={camera} base={base} project={project} version={version} adjusted={adjusted} topZoom={zoom} />
    </>}
  </>;
}

function Motion({ camera, base, project, version, adjusted, topZoom }: {
  adjusted: { current: SavedCamera | null };
  topZoom: number;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  base: SavedCamera;
  project: Project;
  version: Version;
}) {
  const { gl, size, invalidate } = useThree();
  const controls = useThree((st) => st.controls) as unknown as Controls | null;
  const req = useScene((s) => s.camReq);
  const flight = useRef<Flight | null>(null);
  const baseDistance = useRef(1);
  baseDistance.current = new THREE.Vector3(...base.pos).distanceTo(new THREE.Vector3(...base.target));
  const fly = (pos: THREE.Vector3, target: THREE.Vector3, duration: number, zoom = false, endZoom = camera.zoom) => {
    if (!controls) return;
    flight.current = {
      p0: camera.position.clone(), tgt0: controls.target.clone(), p1: pos, tgt1: target, zoom, z0: camera.zoom, z1: endZoom,
      t0: performance.now(), duration: prefersReducedMotion() ? 1 : duration,
    };
    invalidate();
  };

  useEffect(() => {
    if (!controls || controls.object !== camera) return;
    const canvas = gl.domElement;
    const top = camera instanceof THREE.OrthographicCamera;
    const forward = new THREE.Vector3();
    const captureView = () => ({
      view: top ? 'top' as const : '3d' as const, pos: camera.position.toArray(), target: controls.target.toArray(), zoom: camera.zoom,
    });
    const changed = () => {
      camera.getWorldDirection(forward);
      camForward.x = top ? 0 : forward.x;
      camForward.z = top ? -1 : forward.z;
      const compass = document.querySelector<HTMLElement>('.camera-bar .compass');
      if (compass) compass.style.transform = 'rotate(' + Math.atan2(-camForward.x, -camForward.z) + 'rad)';
      if (top) return;
      if (origin || flight.current) adjusted.current = captureView();
      const t = controls.target;
      framing.set(project.id, { source: '3d', x: t.x / S, z: t.z / S, scale: camera.position.distanceTo(t) / baseDistance.current });
    };
    const save = () => {
      if (top) { topViews.set(project.id, captureView()); return; }
      const sc = useScene.getState();
      sc.set({ camSaved: { ...sc.camSaved, [project.id]: captureView() } });
    };
    let origin: ReturnType<typeof captureView> | null = null;
    useScene.getState().set({ captureView });
    changed();
    let cancelled = false;
    const down = (e: PointerEvent) => {
      flight.current = null;
      if (e.button === 0 && held.pan) controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
      origin = captureView();
    };
    const up = () => {
      controls.mouseButtons.LEFT = top ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
      if (cancelled) controls.enabled = true;
      cancelled = false;
      origin = null;
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || useScene.getState().dragging || !controls.enabled) return;
      const a = flight.current;
      if (!a && (!origin || camera.position.distanceToSquared(new THREE.Vector3(...origin.pos)) < 1e-10)) return;
      e.preventDefault();
      e.stopPropagation();
      flight.current = null;
      const damping = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      camera.position.copy(a ? a.p0 : new THREE.Vector3(...origin!.pos));
      controls.target.copy(a ? a.tgt0 : new THREE.Vector3(...origin!.target));
      camera.zoom = a ? a.z0 : origin!.zoom;
      camera.updateProjectionMatrix();
      controls.update();
      controls.enableDamping = damping;
      if (origin) { cancelled = true; controls.enabled = false; }
      invalidate();
    };

    const gesture = wheelGesture();
    const wheel = (e: WheelEvent) => {
      if (!controls.enabled) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const r = canvas.getBoundingClientRect();
      const { dx, dy, factor } = gesture(e);
      const u = (e.clientX - r.left) / r.width - .5;
      const v = .5 - (e.clientY - r.top) / r.height;
      const a = flight.current;
      const p = a?.zoom ? a.p1.clone() : camera.position.clone();
      const t = a?.zoom ? a.tgt1.clone() : controls.target.clone();
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      if (camera instanceof THREE.OrthographicCamera) {
        const before = 1 / camera.zoom;
        camera.zoom = clamp(camera.zoom / factor, 15, 650);
        const delta = before - 1 / camera.zoom;
        const offset = right.multiplyScalar(dx * before + u * r.width * delta).addScaledVector(up, -dy * before + v * r.height * delta);
        camera.position.add(offset);
        controls.target.add(offset);
        camera.updateProjectionMatrix();
        controls.update();
        invalidate();
        return;
      }
      // Translate the camera and the target together, scaling their offsets around the point under the cursor.
      const distance = p.distanceTo(t);
      const pixel = 2 * distance * Math.tan(deg2rad(camera.fov) / 2) / r.height;
      const shift = right.clone().multiplyScalar(dx * pixel).addScaledVector(up, -dy * pixel);
      if (factor !== 1) {
        const ray = t.clone().sub(p).addScaledVector(right, u * r.width * pixel).addScaledVector(up, v * r.height * pixel);
        const k = -p.y / ray.y;
        const anchor = p.clone().addScaledVector(ray, k > 0 && k < 3 ? k : 1);
        const scale = clamp(distance * factor, .8, 40) / distance;
        p.sub(anchor).multiplyScalar(scale).add(anchor);
        t.sub(anchor).multiplyScalar(scale).add(anchor);
      }
      fly(p.add(shift), t.add(shift), 105, true);
    };
    controls.addEventListener('change', changed);
    controls.addEventListener('end', save);
    canvas.addEventListener('wheel', wheel, { passive: false, capture: true });
    canvas.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
    window.addEventListener('keydown', escape, true);
    return () => {
      save();
      flight.current = null;
      controls.removeEventListener('change', changed);
      controls.removeEventListener('end', save);
      canvas.removeEventListener('wheel', wheel, true);
      canvas.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      window.removeEventListener('keydown', escape, true);
      const sc = useScene.getState();
      if (sc.captureView === captureView) sc.set({ captureView: null });
    };
  }, [camera, controls, gl, project.id]);

  useEffect(() => {
    if (!req || !controls || controls.object !== camera || req.pose?.view === '2d') return;
    if (camera instanceof THREE.OrthographicCamera) {
      if (req.pose?.view === '3d' || ['entry', 'desk', 'window'].includes(req.preset)) return;
      const target = controls.target.clone();
      let zoom = camera.zoom;
      if (req.preset === 'zoom') zoom = clamp((flight.current?.z1 ?? zoom) / (req.f ?? 1), 15, 650);
      else if (req.pose?.view === 'top') {
        zoom = req.pose.zoom;
        target.fromArray(req.pose.target);
      } else if (req.preset === 'focus' && req.x != null && req.z != null) {
        target.set(req.x * S, 0, req.z * S);
        zoom = clamp(Math.min(size.width, size.height) / ((req.span ?? 180) * S * 1.5), 15, 650);
      } else if (req.preset === 'iso') {
        target.set(base.target[0], 0, base.target[2]);
        zoom = topZoom;
      }
      const pos = req.pose?.view === 'top' ? new THREE.Vector3(...req.pose.pos) : camera.position.clone().sub(controls.target).add(target);
      fly(pos, target, req.preset === 'zoom' ? 145 : 350, req.preset === 'zoom', zoom);
      useScene.getState().set({ camReq: null });
      return;
    }
    if (req.pose?.view === 'top') return;
    useScene.getState().set({ camReq: null });
    const b = planBounds(project);
    const cx = ((b.minX + b.maxX) / 2) * S;
    const cz = ((b.minY + b.maxY) / 2) * S;
    const plan = project.plan;
    const openingFrame = (pred: (o: (typeof plan.openings)[number]) => boolean) => {
      const o = plan.openings.find(pred);
      const w = o && plan.walls.find((x) => x.id === o.wallId);
      if (!o || !w) return null;
      const dx = w.b[0] - w.a[0];
      const dz = w.b[1] - w.a[1];
      const L = Math.hypot(dx, dz) || 1;
      const px = w.a[0] + (dx / L) * o.pos;
      const pz = w.a[1] + (dz / L) * o.pos;
      let nx = -dz / L;
      let nz = dx / L;
      if ((cx / S - px) * nx + (cz / S - pz) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
      return { px: px * S, pz: pz * S, nx, nz };
    };

    let pos: THREE.Vector3 | null = null;
    let tgt: THREE.Vector3 | null = null;
    if (req.pose?.view === '3d') {
      pos = new THREE.Vector3(...req.pose.pos);
      tgt = new THREE.Vector3(...req.pose.target);
    } else if (req.preset === 'iso') {
      const frame = overview(project, size.width, size.height);
      pos = new THREE.Vector3(...frame.pos);
      tgt = new THREE.Vector3(...frame.target);
    } else if (req.preset === 'window') {
      const f = openingFrame((o) => o.type === 'window' || o.type === 'balcony');
      if (f) {
        pos = new THREE.Vector3(f.px + f.nx * 3.4, 1.55, f.pz + f.nz * 3.4);
        tgt = new THREE.Vector3(f.px, 1.0, f.pz);
      }
    } else if (req.preset === 'entry') {
      const f = openingFrame((o) => !!o.isEntry);
      if (f) {
        pos = new THREE.Vector3(f.px + f.nx * 0.5, 1.6, f.pz + f.nz * 0.5);
        tgt = new THREE.Vector3(f.px + f.nx * 4, 0.9, f.pz + f.nz * 4 + 0.001);
      }
    } else if (req.preset === 'desk') {
      const deskOf = (builtin: boolean) =>
        version.items.find((i) => {
          const pr = getProduct(i.productId, project);
          return !i.hidden && pr?.ergo === 'desk' && !!pr.builtin === builtin;
        });
      const desk = deskOf(true) ?? deskOf(false);
      if (desk) {
        const r = deg2rad(desk.rot);
        const fx = Math.sin(r);
        const fz = Math.cos(r);
        pos = new THREE.Vector3((desk.x + fx * 230) * S, 1.5, (desk.z + fz * 230) * S);
        tgt = new THREE.Vector3((desk.x + 60) * S, 0.85, desk.z * S);
      }
    } else if (req.preset === 'focus' && req.x != null && req.z != null) {
      const off = camera.position.clone().sub(controls.target);
      const distance = (req.span ?? 200) * S * 2.15 * Math.max(1, size.height / size.width);
      off.setLength(clamp(distance, 1.6, 40));
      tgt = new THREE.Vector3(req.x * S, (req.y ?? 50) * S, req.z * S);
      pos = tgt.clone().add(off);
    } else if (req.preset === 'zoom') {
      const previous = flight.current;
      const off = previous?.zoom ? previous.p1.clone().sub(previous.tgt1) : camera.position.clone().sub(controls.target);
      off.multiplyScalar(req.f ?? 1);
      off.setLength(Math.max(0.8, Math.min(40, off.length())));
      pos = controls.target.clone().add(off);
      tgt = controls.target.clone();
    }

    if (pos && tgt) fly(pos, tgt, req.preset === 'zoom' ? 145 : 350, req.preset === 'zoom');
  }, [req, camera, controls]);

  useFrame(() => {
    const a = flight.current;
    if (!a || !controls) return;
    const t = clamp((performance.now() - a.t0) / a.duration, 0, 1);
    const u = 1 - (1 - t) ** 3;
    if (a.z0 !== a.z1) {
      camera.zoom = a.z0 + (a.z1 - a.z0) * u;
      camera.updateProjectionMatrix();
    }
    camera.position.lerpVectors(a.p0, a.p1, u);
    controls.target.lerpVectors(a.tgt0, a.tgt1, u);
    controls.update();
    if (t < 1) invalidate();
    else flight.current = null;
  });
  return null;
}
