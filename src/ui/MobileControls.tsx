import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Magnet,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { nearestWall } from '../lib/analysis';
import { normDeg } from '../lib/geometry';
import { effectiveItemDims } from '../lib/snap';
import { cardinalScreenAxes, computeJoystickInput, resolveSheetSwipe, type SheetDetent } from '../lib/touch';
import { camForward, walkJoy } from '../scene/sceneState';
import { activeVersion, getProduct, useStore } from '../store/store';

// ------------------------------------------------------------------ Draggable Bottom-Sheet Grabber
export function SheetGrabber({
  size,
  label,
  onChangeSize,
  onDragOffset,
}: {
  size: 'half' | 'full';
  label: string;
  onChangeSize: (next: SheetDetent) => void;
  onDragOffset: (offsetPx: number) => void;
}) {
  const dragRef = useRef<{ pointerId: number; startY: number; moved: boolean } | null>(null);

  const finish = (dy: number, moved: boolean) => {
    dragRef.current = null;
    onDragOffset(0);
    if (!moved) return;
    onChangeSize(resolveSheetSwipe(size, dy));
  };

  return (
    <div
      className="sheet-grabber"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        dragRef.current = { pointerId: e.pointerId, startY: e.clientY, moved: false };
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        const dy = e.clientY - d.startY;
        if (!d.moved && Math.abs(dy) >= 6) d.moved = true;
        if (d.moved) {
          const clamped = size === 'full' ? Math.max(-24, dy) : Math.max(-240, dy);
          onDragOffset(clamped);
        }
      }}
      onPointerUp={(e) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        finish(e.clientY - d.startY, d.moved);
      }}
      onPointerCancel={(e) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        dragRef.current = null;
        onDragOffset(0);
      }}
    >
      <span className="sheet-grabber-label">{label}</span>
      <span className="sheet-grabber-pill" aria-hidden="true" />
      <div className="sheet-grabber-acts">
        <button
          type="button"
          className="sheet-grabber-btn"
          onClick={() => onChangeSize(size === 'full' ? 'half' : 'full')}
          data-tip={size === 'full' ? '절반 크기로' : '전체 크기로'}
          aria-label={size === 'full' ? '시트 줄이기' : '시트 펼치기'}
        >
          {size === 'full' ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button
          type="button"
          className="sheet-grabber-btn"
          onClick={() => onChangeSize('closed')}
          data-tip="패널 닫기"
          aria-label="패널 닫기"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Precision Nudge Pad (touch-friendly 1/5/10cm, ±15°, ±5cm Y)
const STEPS = [1, 5, 10] as const;

export function NudgePad({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)!;
  const view = useStore((s) => s.view);
  const selection = useStore((s) => s.selection);
  const snap = useStore((s) => s.snap);
  const setSnap = useStore((s) => s.setSnap);
  const updateItems = useStore((s) => s.updateItems);
  const notify = useStore((s) => s.notify);
  const [step, setStep] = useState<(typeof STEPS)[number]>(5);
  const holdRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; interval: ReturnType<typeof setInterval> | null }>({ timer: null, interval: null });

  const v = activeVersion(project)!;
  const items = v.items.filter((i) => selection.includes(i.id));
  const people = v.people.filter((h) => selection.includes(h.id));
  const movableIds = [
    ...items.filter((i) => !i.locked).map((i) => i.id),
    ...people.map((h) => h.id),
  ];

  const endEdit = useRef<((cancel?: boolean) => void) | null>(null);
  const stopHold = () => {
    endEdit.current?.();
    endEdit.current = null;
    if (holdRef.current.timer) {
      clearTimeout(holdRef.current.timer);
      holdRef.current.timer = null;
    }
    if (holdRef.current.interval) {
      clearInterval(holdRef.current.interval);
      holdRef.current.interval = null;
    }
  };

  const cancelHold = () => { endEdit.current?.(true); stopHold(); };
  useEffect(() => {
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !endEdit.current) return;
      e.preventDefault();
      e.stopPropagation();
      cancelHold();
    };
    window.addEventListener('blur', cancelHold);
    window.addEventListener('keydown', cancel, true);
    return () => {
      stopHold();
      window.removeEventListener('blur', cancelHold);
      window.removeEventListener('keydown', cancel, true);
    };
  }, []);

  if (!movableIds.length) return null;

  const singleItem = items.length === 1 && !items[0].locked && !people.length ? items[0] : null;
  const singleProd = singleItem ? getProduct(singleItem.productId, project) : null;
  const snapOn = snap.walls || snap.objects || snap.grid > 0;

  const moveDir = (dir: 'up' | 'down' | 'left' | 'right', history: boolean) => {
    const axes = view === '3d' ? cardinalScreenAxes(camForward.x, camForward.z) : cardinalScreenAxes(0, -1);
    const [dx, dz] = axes[dir];
    updateItems(
      movableIds,
      (it) => {
        it.x += dx * step;
        it.z += dz * step;
      },
      history,
    );
  };

  const startHold = (action: (history: boolean) => void) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stopHold();
    endEdit.current = useStore.getState().beginEdit();
    action(false);
    holdRef.current.timer = setTimeout(() => {
      holdRef.current.interval = setInterval(() => action(false), 90);
    }, 280);
  };

  const rotateBy = (delta: number, _history: boolean) => useStore.getState().rotateSelected(delta);

  const elevateBy = (delta: number, history: boolean) => {
    const maxCeil = project.plan.ceiling;
    updateItems(
      movableIds,
      (it) => {
        const prod = getProduct(it.productId, project);
        const h = prod ? effectiveItemDims(it, prod).h : 0;
        const maxY = Math.max(0, maxCeil - h);
        it.y = Math.max(0, Math.min(maxY, Math.round((it.y + delta) * 10) / 10));
      },
      history,
    );
  };

  const snapToNearestWall = () => {
    if (!singleItem || !singleProd) return;
    const w = nearestWall(project.plan, [singleItem.x, singleItem.z], 600);
    if (!w) return notify('가까운 벽이 없어요');
    const dims = effectiveItemDims(singleItem, singleProd);
    const rot = normDeg((Math.atan2(w.n[0], w.n[1]) * 180) / Math.PI);
    const off = w.wall.thickness / 2 + dims.d / 2 + 0.2;
    updateItems([singleItem.id], (x) => {
      x.rot = rot;
      x.x = w.pt[0] + w.n[0] * off;
      x.z = w.pt[1] + w.n[1] * off;
    });
  };

  const toggleSnap = () => {
    if (snapOn) setSnap({ walls: false, objects: false, grid: 0, angle: 0 });
    else setSnap({ walls: true, objects: true, grid: 1, angle: 15 });
  };

  const elevLabel = singleItem ? (singleItem.y <= 0.5 ? '바닥' : `+${Math.round(singleItem.y)}cm`) : '';

  return (
    <div className="nudge-pad" role="region" aria-label="미세 위치 조절">
      <div className="nudge-head">
        <div className="nudge-steps" role="group" aria-label="이동 단위">
          {STEPS.map((s) => (
            <button key={s} type="button" className={'mono' + (step === s ? ' on' : '')} onClick={() => setStep(s)}>
              {s}cm
            </button>
          ))}
        </div>
        <button type="button" className="nudge-close" onClick={onClose} data-tip="미세 이동 닫기" aria-label="미세 이동 닫기">
          <X size={14} />
        </button>
      </div>

      <div className="nudge-body">
        <div className="nudge-dpad">
          <span />
          <button
            type="button"
            className="nudge-key"
            onPointerDown={startHold((h) => moveDir('up', h))}
            onPointerUp={stopHold}
            onPointerCancel={cancelHold}
            onPointerLeave={stopHold}
            aria-label={`위로 ${step}cm 이동`}
            data-tip={`위로 ${step}cm 이동` + (step === 1 || step === 10 ? ' (' + (step === 10 ? 'Shift ' : '') + '↑)' : '')}
          >
            <ArrowUp size={16} />
          </button>
          <span />
          <button
            type="button"
            className="nudge-key"
            onPointerDown={startHold((h) => moveDir('left', h))}
            onPointerUp={stopHold}
            onPointerCancel={cancelHold}
            onPointerLeave={stopHold}
            aria-label={`왼쪽으로 ${step}cm 이동`}
            data-tip={`왼쪽으로 ${step}cm 이동` + (step === 1 || step === 10 ? ' (' + (step === 10 ? 'Shift ' : '') + '←)' : '')}
          >
            <ArrowLeft size={16} />
          </button>
          <span className="nudge-center mono">{step}</span>
          <button
            type="button"
            className="nudge-key"
            onPointerDown={startHold((h) => moveDir('right', h))}
            onPointerUp={stopHold}
            onPointerCancel={cancelHold}
            onPointerLeave={stopHold}
            aria-label={`오른쪽으로 ${step}cm 이동`}
            data-tip={`오른쪽으로 ${step}cm 이동` + (step === 1 || step === 10 ? ' (' + (step === 10 ? 'Shift ' : '') + '→)' : '')}
          >
            <ArrowRight size={16} />
          </button>
          <span />
          <button
            type="button"
            className="nudge-key"
            onPointerDown={startHold((h) => moveDir('down', h))}
            onPointerUp={stopHold}
            onPointerCancel={cancelHold}
            onPointerLeave={stopHold}
            aria-label={`아래로 ${step}cm 이동`}
            data-tip={`아래로 ${step}cm 이동` + (step === 1 || step === 10 ? ' (' + (step === 10 ? 'Shift ' : '') + '↓)' : '')}
          >
            <ArrowDown size={16} />
          </button>
          <span />
        </div>

        <div className="nudge-side">
          <div className="nudge-mini-row">
            <button
              type="button"
              className="nudge-act"
              onPointerDown={startHold((h) => rotateBy(15, h))}
              onPointerUp={stopHold}
              onPointerCancel={cancelHold}
              onPointerLeave={stopHold}
              aria-label="반시계 15도 회전"
            >
              <RotateCcw size={13} /> 15°
            </button>
            <button
              type="button"
              className="nudge-act"
              onPointerDown={startHold((h) => rotateBy(-15, h))}
              onPointerUp={stopHold}
              onPointerCancel={cancelHold}
              onPointerLeave={stopHold}
              aria-label="시계 15도 회전"
            >
              <RotateCw size={13} /> 15°
            </button>
          </div>

          {items.length > 0 && !people.length && (
            <div className="nudge-mini-row">
              <button
                type="button"
                className="nudge-act"
                onPointerDown={startHold((h) => elevateBy(-5, h))}
                onPointerUp={stopHold}
                onPointerCancel={cancelHold}
                onPointerLeave={stopHold}
                aria-label="높이 5cm 낮추기" data-tip="높이 낮추기 (Page Down)"
              >
                <ChevronDown size={13} /> 5
              </button>
              <button
                type="button"
                className="nudge-act"
                onPointerDown={startHold((h) => elevateBy(5, h))}
                onPointerUp={stopHold}
                onPointerCancel={cancelHold}
                onPointerLeave={stopHold}
                aria-label="높이 5cm 올리기" data-tip="높이 올리기 (Page Up)"
              >
                <ChevronUp size={13} /> 5
              </button>
            </div>
          )}

          <div className="nudge-mini-row">
            {singleItem && (
              <button type="button" className="nudge-act" onClick={snapToNearestWall} data-tip="가장 가까운 벽에 밀착">
                벽 밀착
              </button>
            )}
            <button
              type="button"
              className={'nudge-act' + (snapOn ? ' on' : '')}
              onClick={toggleSnap}
              aria-label={snapOn ? '자석 스냅 끄기' : '자석 스냅 켜기'}
              aria-pressed={snapOn}
            >
              <Magnet size={12} /> {snapOn ? '스냅' : '자유'}
            </button>
          </div>
          {elevLabel && <div className="nudge-elev-cap mono">높이 {elevLabel}</div>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 1st-Person Mobile Virtual Joystick
const JOY_RADIUS = 38;

export function WalkJoystick() {
  const padRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0, active: false });

  useEffect(
    () => () => {
      walkJoy.fx = 0;
      walkJoy.fz = 0;
    },
    [],
  );

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    const out = computeJoystickInput(dx, dy, JOY_RADIUS);
    walkJoy.fx = out.fx;
    walkJoy.fz = out.fz;
    setKnob({ x: out.knobX, y: out.knobY, active: true });
  };

  const reset = () => {
    pointerIdRef.current = null;
    walkJoy.fx = 0;
    walkJoy.fz = 0;
    setKnob({ x: 0, y: 0, active: false });
  };

  return (
    <div
      ref={padRef}
      className={'walk-joystick' + (knob.active ? ' active' : '')}
      role="application"
      aria-label="1인칭 이동 조이스틱"
      onPointerDown={(e) => {
        if (e.button !== 0 || pointerIdRef.current !== null) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        pointerIdRef.current = e.pointerId;
        updateFromClient(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        updateFromClient(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        reset();
      }}
      onPointerCancel={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        e.stopPropagation();
        reset();
      }}
    >
      <span className="joy-arrow joy-n" aria-hidden="true">▲</span>
      <span className="joy-arrow joy-s" aria-hidden="true">▼</span>
      <span className="joy-arrow joy-w" aria-hidden="true">◀</span>
      <span className="joy-arrow joy-e" aria-hidden="true">▶</span>
      <div
        className="walk-joystick-knob"
        style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
      />
    </div>
  );
}
