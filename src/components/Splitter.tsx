import { useRef, useState } from 'react';

interface Props {
  axis: 'x' | 'y';
  label: string;
  value: number;
  min: number;
  max: number;
  reset: number;
  sign?: number;
  onChange: (value: number) => void;
  onCommit: (value: number) => void;
}

export function Splitter({ axis, label, value, min, max, reset, sign = 1, onChange, onCommit }: Props) {
  const [active, setActive] = useState(false);
  const drag = useRef<{ pointer: number; coord: number; start: number; current: number } | null>(null);
  const clamp = (number: number) => Math.round(Math.min(max, Math.max(min, number)));
  const finish = (pointer: number) => {
    if (drag.current?.pointer !== pointer) return;
    const { current } = drag.current;
    drag.current = null;
    setActive(false);
    onCommit(current);
  };

  return (
    <button type="button" role="separator" aria-label={label} aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
      className={`splitter ${axis === 'x' ? 'vertical' : 'horizontal'}${active ? ' active' : ''}`}
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { pointer: e.pointerId, coord: axis === 'x' ? e.clientX : e.clientY, start: value, current: value };
        setActive(true);
      }}
      onPointerMove={(e) => {
        const state = drag.current;
        if (state?.pointer !== e.pointerId) return;
        state.current = clamp(state.start + sign * ((axis === 'x' ? e.clientX : e.clientY) - state.coord));
        onChange(state.current);
      }}
      onPointerUp={(e) => finish(e.pointerId)} onPointerCancel={(e) => finish(e.pointerId)}
      onLostPointerCapture={(e) => finish(e.pointerId)}
      onDoubleClick={() => { onChange(reset); onCommit(reset); }}
      onKeyDown={(e) => {
        const negative = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
        const positive = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
        let next: number;
        if (e.key === negative) next = value - 10 * sign;
        else if (e.key === positive) next = value + 10 * sign;
        else if (e.key === 'Home') next = min;
        else if (e.key === 'End') next = max;
        else return;
        e.preventDefault();
        onChange(clamp(next));
        onCommit(clamp(next));
      }}
    />
  );
}
