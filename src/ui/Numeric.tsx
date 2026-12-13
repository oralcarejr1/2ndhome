import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { RotateCcw } from 'lucide-react';
import { parseNumber, type NumericOptions } from '../lib/numeric';
import { useStore } from '../store/store';

interface Props extends NumericOptions {
  value: number;
  onChange: (value: number) => void;
  step?: number;
  title?: string;
  label?: string;
  disabled?: boolean;
  reset?: number;
  hideUnit?: boolean;
}
type Finish = (cancel?: boolean) => void;
const format = (n: number) => Number.isFinite(n) ? String(Number(n.toFixed(3))) : '';

export function Num(props: Props) {
  const { value, label, title, unit, step = 1, disabled, reset, onChange, hideUnit } = props;
  const [raw, setRaw] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const error = raw == null ? undefined : parseNumber(raw, props).error;
  const edit = useRef<{ original: number; finish: Finish; local: boolean } | null>(null);
  const drag = useRef<{ x: number; value: number; moved: boolean } | null>(null);
  const preview = (text: string) => {
    setRaw(text);
    const result = parseNumber(text, props);
    if (result.value === undefined || result.value === value) return;
    const s = useStore.getState();
    const session = edit.current ??= { original: value, finish: s.beginEdit(), local: true };
    onChange(result.value);
    // Product dialogs and array settings use component state instead of the project store.
    if (useStore.getState().project !== s.project) session.local = false;
  };
  const finish = (cancel = false) => {
    const session = edit.current;
    drag.current = null;
    edit.current = null;
    session?.finish(cancel);
    if (cancel && session?.local) onChange(session.original);
    setRaw(null);
  };
  const adjust = (n: number) => preview(format(Math.min(props.max ?? Infinity, Math.max(props.min ?? -Infinity, n))));
  const actions = useRef({ value, step, finish, adjust });
  actions.current = { value, step, finish, adjust };

  useLayoutEffect(() => {
    const el = input.current!;
    const handle = el.closest('.numeric-field,label')?.querySelector<HTMLElement>(':scope > .numeric-label, :scope > span:first-child');
    if (!handle || disabled) return;
    handle.classList.add('scrub-label');
    handle.dataset.tip = '좌우로 드래그 · Shift로 10배';
    let suppressClick = false;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      suppressClick = false;
      drag.current = { x: e.clientX, value: actions.current.value, moved: false };
      handle.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const start = drag.current;
      if (!start || !handle.hasPointerCapture(e.pointerId)) return;
      const delta = e.clientX - start.x;
      if (!start.moved && Math.abs(delta) < 4) return;
      suppressClick = start.moved = true;
      actions.current.adjust(start.value + Math.round(delta / 4) * actions.current.step * (e.shiftKey ? 10 : 1));
    };
    const up = () => { if (drag.current) actions.current.finish(); };
    const cancel = () => { if (drag.current) actions.current.finish(true); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !drag.current) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClick = true;
      cancel();
    };
    const click = (e: MouseEvent) => { if (suppressClick) e.preventDefault(); };
    handle.addEventListener('pointerdown', down);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', cancel);
    handle.addEventListener('lostpointercapture', cancel);
    handle.addEventListener('click', click);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
    return () => {
      handle.classList.remove('scrub-label');
      delete handle.dataset.tip;
      handle.removeEventListener('pointerdown', down);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', cancel);
      handle.removeEventListener('lostpointercapture', cancel);
      handle.removeEventListener('click', click);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
    };
  }, [disabled]);

  useEffect(() => () => { edit.current?.finish(!!drag.current); }, []);
  const field = (
    <div className="number-group">
      <div className={'numwrap' + (error ? ' invalid' : '')} data-tip={title}>
        <input id={id} ref={input} type="text" inputMode="decimal" autoComplete="off" disabled={disabled}
          aria-label={label || title} aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
          value={raw ?? format(value)} onChange={(e) => preview(e.target.value)}
          onBlur={() => finish(!!error)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.stopPropagation();
              e.preventDefault();
              if (e.key === 'Enter' && error) return;
              if (e.key === 'Escape') finish(true);
              e.currentTarget.blur();
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.stopPropagation();
              e.preventDefault();
              const base = raw == null ? value : parseNumber(raw, props).value ?? value;
              adjust(base + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
            }
          }}
        />
        {unit && !hideUnit && <em>{unit}</em>}
      </div>
      {error && <small id={id + '-error'} role="alert" className="number-error">{error}</small>}
    </div>
  );
  if (!label) return field;
  return (
    <div className="numeric-field" data-tip={disabled ? '먼저 고정을 해제하세요' : undefined}>
      <label htmlFor={id} className="numeric-label">{label}</label>
      {reset != null && value !== reset && !disabled && (
        <button type="button" className="value-reset" aria-label={label + ' 초기화'}
          data-tip={label + ' 초기화 · ' + format(reset) + (unit ?? '')} onClick={() => onChange(reset)}>
          <RotateCcw />
        </button>
      )}
      {field}
    </div>
  );
}

/** One range drag or held arrow key = one undo. */
export function EditRange(props: InputHTMLAttributes<HTMLInputElement>) {
  const end = useRef<Finish | null>(null);
  const begin = () => { end.current ??= useStore.getState().beginEdit(); };
  const stop = (cancel = false) => { end.current?.(cancel); end.current = null; };
  useEffect(() => () => stop(true), []);
  return <input {...props} type="range"
    onPointerDown={(e) => { if (!e.button) { begin(); e.currentTarget.setPointerCapture(e.pointerId); } }}
    onPointerUp={() => stop()} onPointerCancel={() => stop(true)} onLostPointerCapture={() => stop()}
    onKeyDown={(e) => {
      if (/^(Arrow|Page|Home|End)/.test(e.key)) begin();
      if (e.key === 'Escape' && end.current) {
        e.preventDefault();
        e.stopPropagation();
        stop(true);
      }
    }}
    onKeyUp={() => stop()} onBlur={() => stop()} />;
}
