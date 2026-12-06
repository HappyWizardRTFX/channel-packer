import { useRef, useState } from 'react';
import type { MouseEvent, PointerEvent } from 'react';

const threshold = 4;
const fastMultiplier = 10;
const maxF32 = 3.402823466e38;

interface ScrubOptions {
  value: number;
  speed: number;
  digits: number;
  min?: number;
  max?: number;
  onAdjust: (value: number, gesture: symbol) => void;
  onStart?: () => number;
  onEnd?: () => void;
  onTap?: (target: HTMLElement) => void;
}

export function scrubNumber(raw: number, dx: number, fast: boolean, options: Pick<ScrubOptions, 'speed' | 'digits' | 'min' | 'max'>) {
  const { speed, digits, min = -maxF32, max = maxF32 } = options;
  const next = Math.max(min, Math.min(max, raw + dx * speed * (fast ? fastMultiplier : 1)));
  const factor = 10 ** digits;
  const rounded = Math.round(next * factor) / factor;
  return { raw: next, value: Math.max(min, Math.min(max, rounded)) };
}

type Drag = {
  pointer: number;
  start: number;
  previous: number;
  raw: number;
  token: symbol;
  moved: boolean;
};

export function useNumericScrub<T extends HTMLElement>(options: ScrubOptions) {
  const [dragging, setDragging] = useState(false);
  const active = useRef<Drag | null>(null);
  const suppressClick = useRef(false);

  const update = (event: PointerEvent<T>, drag: Drag) => {
    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.start) < threshold) return;
      drag.moved = true;
      suppressClick.current = true;
      drag.raw = options.onStart?.() ?? options.value;
      setDragging(true);
    }
    const next = scrubNumber(drag.raw, event.clientX - drag.previous, event.shiftKey, options);
    drag.previous = event.clientX;
    drag.raw = next.raw;
    options.onAdjust(next.value, drag.token);
  };

  const finish = (event: PointerEvent<T>, released: boolean) => {
    const drag = active.current;
    if (drag?.pointer !== event.pointerId) return;
    if (released) update(event, drag);
    active.current = null;
    if (event.currentTarget.hasPointerCapture(drag.pointer)) event.currentTarget.releasePointerCapture(drag.pointer);
    if (drag.moved) {
      event.preventDefault();
      event.stopPropagation();
      setDragging(false);
      options.onEnd?.();
    } else if (released) options.onTap?.(event.currentTarget);
  };

  return {
    dragging,
    bind: {
      onPointerDown: (event: PointerEvent<T>) => {
        if (event.button !== 0 || !event.isPrimary || active.current) return;
        event.stopPropagation();
        // Keep native caret placement when clicking an already focused number.
        if (document.activeElement !== event.currentTarget) event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const x = event.clientX;
        suppressClick.current = false;
        active.current = { pointer: event.pointerId, start: x, previous: x, raw: options.value, token: Symbol(), moved: false };
      },
      onPointerMove: (event: PointerEvent<T>) => {
        const drag = active.current;
        if (drag?.pointer !== event.pointerId) return;
        if (!(event.buttons & 1)) { finish(event, false); return; }
        update(event, drag);
        if (drag.moved) { event.preventDefault(); event.stopPropagation(); }
      },
      onPointerUp: (event: PointerEvent<T>) => { if (event.button === 0) finish(event, true); },
      onPointerCancel: (event: PointerEvent<T>) => finish(event, false),
      onLostPointerCapture: (event: PointerEvent<T>) => finish(event, false),
      onClickCapture: (event: MouseEvent<T>) => {
        if (suppressClick.current && event.detail > 0) {
          event.preventDefault();
          event.stopPropagation();
          suppressClick.current = false;
        }
      },
    },
  };
}
