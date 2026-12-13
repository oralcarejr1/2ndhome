import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { clamp } from '../lib/geometry';
import { useStore } from '../store/store';
import { prefersReducedMotion as reducedMotion } from '../lib/preferences';

/** Keep a departing surface visible briefly, but release pointer and keyboard control immediately. */
export function Presence({ children }: { children: ReactElement | false | null }) {
  const last = useRef<ReactElement | null>(null);
  const [keep, setKeep] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (children) last.current = children;
  });
  const open = !!children;
  useLayoutEffect(() => {
    wrap.current?.toggleAttribute('inert', !open);
    if (open) return setKeep(true);
    if (!last.current || reducedMotion()) return setKeep(false);
    const timer = setTimeout(() => { setKeep(false); last.current = null; }, 160);
    return () => clearTimeout(timer);
  }, [open]);
  return open || keep ? (
    <div ref={wrap} className={open ? 'presence' : 'presence leaving'}>{children || last.current}</div>
  ) : null;
}

export function useDismiss(open: boolean, ref: React.RefObject<HTMLElement>, close: () => void) {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) fn.current();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        fn.current();
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, ref]);
}

export function useDialog(close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  latest.current = close;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'button:enabled, a[href], input:enabled:not([type=hidden]), select:enabled, textarea:enabled, [tabindex="0"]',
    )).filter((el) => el.getClientRects().length > 0);
    if (!dialog.contains(previous)) (controls()[0] ?? dialog).focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || dialog.closest('[inert]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        latest.current();
      } else if (e.key === 'Tab') {
        const list = controls();
        const i = list.indexOf(document.activeElement as HTMLElement);
        if (i < 0 || (e.shiftKey ? i === 0 : i === list.length - 1)) {
          e.preventDefault();
          (list[e.shiftKey ? list.length - 1 : 0] ?? dialog).focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      if (previous instanceof HTMLElement && (dialog.contains(document.activeElement) || document.activeElement === document.body))
        previous.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}

type Side = 'left' | 'right';
const minWidth = 248;
const maxWidth = 436;
function readWidth(side: Side) {
  try {
    const width = Number(localStorage.getItem('2ndhome:width:' + side));
    if (Number.isFinite(width) && width) return clamp(width, minWidth, maxWidth);
  } catch { /* storage unavailable */ }
  return side === 'left' ? 264 : 260;
}

export function usePanelLayout(mobile: boolean) {
  const left = useStore((s) => s.leftOpen);
  const right = useStore((s) => s.rightOpen);
  const view = useStore((s) => s.view);
  const [widths, setWidths] = useState(() => ({ left: readWidth('left'), right: readWidth('right') }));
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    if (mobile || view === 'walk') return;
    try {
      localStorage.setItem('2ndhome:panels', JSON.stringify({ left, right }));
    } catch { /* storage unavailable */ }
  }, [left, right, mobile, view]);
  const limit = (side: Side) => {
    const both = side === 'left' ? right : left;
    return clamp((windowWidth - 328) / (both ? 2 : 1), minWidth, maxWidth);
  };
  const width = (side: Side) => Math.min(widths[side], limit(side));
  const handle = (side: Side) => mobile ? null : (
    <ResizeHandle side={side} width={width(side)} limit={limit(side)}
      change={(next) => setWidths((w) => ({ ...w, [side]: next }))} />
  );
  const style = {
    '--left-width': width('left') + 'px', '--right-width': width('right') + 'px',
    '--left-inset': !mobile && left ? width('left') + 12 + 'px' : '0px',
    '--right-inset': !mobile && right ? width('right') + 12 + 'px' : '0px',
  } as React.CSSProperties;
  return { style, handle };
}

function ResizeHandle({ side, width, limit, change }: { side: Side; width: number; limit: number; change: (n: number) => void }) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const sign = side === 'left' ? 1 : -1;
  const changeRef = useRef(change);
  changeRef.current = change;
  useEffect(() => {
    const cancel = () => {
      if (drag.current) changeRef.current(drag.current.width);
      drag.current = null;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !drag.current) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', cancel);
    };
  }, []);
  const label = side === 'left' ? '왼쪽 패널 너비' : '오른쪽 패널 너비';
  const save = (w: number) => {
    try { localStorage.setItem('2ndhome:width:' + side, String(w)); } catch { /* storage unavailable */ }
  };
  return <div className="panel-resizer" role="separator" aria-label={label} aria-orientation="vertical"
    aria-valuemin={minWidth} aria-valuemax={limit} aria-valuenow={width} tabIndex={0} data-tip={label + ' (← →)'}
    onPointerDown={(e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      drag.current = { x: e.clientX, width };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={(e) => {
      const start = drag.current;
      if (start) change(clamp(start.width + sign * (e.clientX - start.x), minWidth, limit));
    }}
    onPointerCancel={() => { if (drag.current) change(drag.current.width); drag.current = null; }}
    onLostPointerCapture={() => { if (drag.current) save(width); drag.current = null; }}
    onKeyDown={(e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      e.stopPropagation();
      const next = clamp(width + sign * (e.key === 'ArrowRight' ? 10 : -10), minWidth, limit);
      change(next);
      save(next);
    }}
  />;
}

/** One delayed tooltip for the entire studio, including disabled native buttons. */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; rect: DOMRect } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    const { rect } = tip;
    el.style.left = clamp(rect.left + (rect.width - el.offsetWidth) / 2, 6, innerWidth - el.offsetWidth - 6) + 'px';
    el.style.top = (rect.top > el.offsetHeight + 10 ? rect.top - el.offsetHeight - 7 : rect.bottom + 7) + 'px';
  }, [tip]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let active: HTMLElement | null = null;
    const hide = () => { clearTimeout(timer); active = null; setTip(null); };
    const show = (e: Event) => {
      if (e instanceof PointerEvent && e.pointerType === 'touch') return;
      const el = (e.target as Element)?.closest<HTMLElement>('button, [data-tip], a[aria-label]');
      if (el === active) return;
      hide();
      if (!el || (e.type === 'focusin' && !el.matches(':focus-visible'))) return;
      const disabled = el.matches(':disabled');
      const name = el.dataset.tip || el.getAttribute('aria-label') || (disabled ? el.innerText : '');
      if (!name) return;
      const reason = disabled ? el.dataset.reason : '';
      const text = reason ? name + ' · ' + reason : name === '닫기' ? '닫기 (Esc)' : name;
      active = el;
      timer = setTimeout(() => {
        if (el.isConnected && el.offsetWidth && !el.closest('[inert]')) setTip({ text, rect: el.getBoundingClientRect() });
      }, 400);
    };
    const leave = (e: Event) => {
      if (active && !active.contains((e as MouseEvent).relatedTarget as Node | null)) hide();
    };
    document.addEventListener('pointerover', show, true);
    document.addEventListener('focusin', show);
    document.addEventListener('pointerout', leave, true);
    document.addEventListener('focusout', hide);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('keydown', hide, true);
    document.addEventListener('scroll', hide, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerover', show, true);
      document.removeEventListener('focusin', show);
      document.removeEventListener('pointerout', leave, true);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', hide, true);
      document.removeEventListener('scroll', hide, true);
    };
  }, []);
  return <Presence>{tip && <div ref={box} className="studio-tip" role="tooltip">{tip.text}</div>}</Presence>;
}
