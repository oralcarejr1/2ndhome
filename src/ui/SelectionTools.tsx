import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  Copy, EyeOff, Focus, Grid2X2, Layers, Lock, Maximize, Move, RotateCw, Scan, SlidersHorizontal,
  Trash2, Undo2, Unlock, type LucideIcon,
} from 'lucide-react';
import { clamp } from '../lib/geometry';
import { requestCamera, useScene } from '../scene/sceneState';
import { focusSelection, linkedIds } from '../scene/selection';
import { activeVersion, useStore } from '../store/store';
import type { Pose } from '../types';
import { Presence, useDismiss } from './Chrome';

type Action = {
  label: string;
  icon: LucideIcon;
  run: () => void;
  key?: string;
  reason?: string;
  pressed?: boolean;
  danger?: boolean;
};

function useAnchor(ref: RefObject<HTMLDivElement>, show: boolean) {
  useLayoutEffect(() => {
    const bar = ref.current;
    const canvas = document.querySelector('.drawing');
    if (!show || !bar || !canvas) return;
    const place = () => {
      const a = useScene.getState().anchor;
      bar.style.visibility = a ? 'visible' : 'hidden';
      if (!a) return;
      const rect = canvas.getBoundingClientRect();
      const head = document.querySelector('.studio-header')!.getBoundingClientRect();
      const plan = document.querySelector('.plan-tools-wrap')?.getBoundingClientRect();
      bar.style.maxWidth = Math.max(0, rect.width - 16) + 'px';
      const w = bar.offsetWidth;
      const h = bar.offsetHeight;
      const left = clamp((a.left + a.right - w) / 2, rect.left + 8, rect.right - w - 8);
      const min = Math.max(head.bottom, plan?.bottom ?? 0) + 8;
      const max = rect.bottom - h - 68;
      const above = a.top - h - 14;
      const below = a.bottom + (plan ? 36 : 14);
      const top = clamp(above < min && below <= max ? below : above, min, max);
      bar.style.left = Math.round(left) + 'px';
      bar.style.top = Math.round(top) + 'px';
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(bar);
    ro.observe(canvas);
    const unsubscribe = useScene.subscribe((s, prev) => { if (s.anchor !== prev.anchor) place(); });
    return () => { ro.disconnect(); unsubscribe(); };
  }, [ref, show]);
}

interface Props {
  visible: boolean;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  nudgeOpen: boolean;
  onToggleNudge: () => void;
}

export function SelectionTools({ visible, inspectorOpen, onToggleInspector, nudgeOpen, onToggleNudge }: Props) {
  const project = useStore((s) => s.project)!;
  const selection = useStore((s) => s.selection);
  const show = useStore((s) => s.show);
  const canUndo = useStore((s) => s.past.length > 0);
  const view = useStore((s) => s.view);
  const menu = useScene((s) => s.menu);
  const box = useScene((s) => s.box);
  const barRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const v = activeVersion(project)!;
  const items = v.items.filter((i) => selection.includes(i.id) && !i.hidden);
  const people = v.people.filter((h) => selection.includes(h.id));
  const person = people.length === 1 && !items.length ? people[0] : null;
  const allLocked = items.length > 0 && items.every((it) => it.locked);
  const reason = allLocked && !people.length ? '먼저 고정을 해제하세요' : undefined;
  const selected = !!(items.length || people.length);
  const bar = visible && selected && !menu;
  const close = () => useScene.getState().set({ menu: null });
  useAnchor(barRef, bar);
  useDismiss(!!menu, menuRef, close);
  useEffect(() => {
    if (!menu) return;
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [menu]);
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !menu) return;
    el.style.left = clamp(menu.x, 6, innerWidth - el.offsetWidth - 6) + 'px';
    el.style.top = clamp(menu.y, 6, innerHeight - el.offsetHeight - 6) + 'px';
    el.focus({ preventScroll: true });
  }, [menu]);
  const s = useStore.getState();
  const controls: Action[] = [
    { label: '90도 회전', icon: RotateCw, key: 'R', run: () => s.rotateSelected(-90), reason },
    { label: '복제', icon: Copy, key: '⌘/Ctrl D', run: s.duplicateSelected },
  ];
  if (items.length) controls.push(
    { label: allLocked ? '고정 해제' : '고정', icon: allLocked ? Unlock : Lock, key: 'L', run: s.toggleLock, pressed: allLocked },
    { label: '숨기기', icon: EyeOff, key: 'H', run: s.hideSelected },
  );
  const remove: Action = { label: '삭제', icon: Trash2, key: 'Delete', reason, run: s.removeSelected, danger: true };
  const inspector: Action = { label: inspectorOpen ? '속성 접기' : '속성 열기', icon: SlidersHorizontal, run: onToggleInspector, pressed: inspectorOpen };
  const nudge: Action = { label: '미세 이동', icon: Move, reason, run: onToggleNudge, pressed: nudgeOpen };
  const visibleIds = v.items.filter((it) => !it.hidden).map((it) => it.id);
  const actions: Action[] = selected && menu?.hits.length ? [
    { label: '선택에 초점', icon: Focus, run: () => focusSelection(), key: 'F' },
    ...controls, nudge, inspector, remove,
  ] : [
    { label: '전체 보기', icon: Maximize, run: () => requestCamera('iso'), key: '0' },
    { label: '가구 모두 선택', icon: Scan, key: '⌘/Ctrl A', run: () => s.select(visibleIds), reason: !visibleIds.length ? '배치한 가구가 없습니다' : undefined },
    { label: '실행 취소', icon: Undo2, key: '⌘/Ctrl Z', run: s.undo, reason: !canUndo ? '되돌릴 작업이 없습니다' : undefined },
    inspector,
  ];
  if (!menu?.hits.length && view !== '2d') actions.splice(2, 0, { label: show.grid ? '격자 숨기기' : '격자 표시', icon: Grid2X2, run: () => s.setShow({ grid: !show.grid }) });
  if (menu && menu.hits.length > 1) actions.splice(1, 0, {
    label: '겹친 가구 순환', icon: Layers, run: () => {
      const index = menu.hits.findIndex((id) => selection.includes(id));
      s.select(linkedIds(menu.hits[(index + 1) % menu.hits.length]));
    },
  });
  const pose = (next: Pose) => person && s.updateItems([person.id], (it) =>
    Object.assign(it, { pose: next, y: next === 'sit' ? person.y || 45 : next === 'lie' ? person.y || 42 : 0 }));
  return (
    <>
      <Presence>{bar && (
        <div className="selection-bar" ref={barRef} role="toolbar" aria-label="선택 도구">
          <div className="selection-bar-scroll">
            {person && ([['stand', '서기'], ['sit', '앉기'], ['lie', '눕기']] as const).map(([mode, label]) =>
              <button key={mode} className={'sel-bar-btn' + (person.pose === mode ? ' on' : '')} onClick={() => pose(mode)}>{label}</button>)}
            {[...controls, nudge, inspector, remove].map(({ label, icon: Icon, key, reason, pressed, danger, run }) => (
              <button key={label} className={'sel-bar-btn' + (danger ? ' danger' : '') + (pressed ? ' on' : '')}
                aria-label={label} aria-pressed={pressed} disabled={!!reason} data-reason={reason}
                data-tip={label + (key ? ' (' + key + ')' : '')} onClick={run}><Icon /></button>
            ))}
          </div>
        </div>
      )}</Presence>
      <Presence>{menu && (
        <div ref={menuRef} role="menu" tabIndex={-1} className="context-menu" aria-label={menu.hits.length ? '가구 메뉴' : '공간 메뉴'}
          onContextMenu={(e) => e.preventDefault()} onKeyDown={(e) => {
            if (e.key === 'Tab') { close(); return; }
            if (!['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
            const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : e.key === 'ArrowDown' ? (current + 1) % buttons.length : current <= 0 ? buttons.length - 1 : current - 1;
            buttons[next]?.focus();
          }}>
          {actions.map(({ label, icon: Icon, key, reason, danger, run }) => (
            <button key={label} role="menuitem" className={'popover-item' + (danger ? ' danger' : '')}
              disabled={!!reason} data-reason={reason} onClick={() => { close(); run(); }}>
              <Icon />{label}{key && <kbd>{key}</kbd>}
            </button>
          ))}
        </div>
      )}</Presence>
      {box && <div className="marquee" style={{ left:box.left, top:box.top, width:box.right-box.left, height:box.bottom-box.top }} />}
    </>
  );
}
