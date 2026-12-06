import { useEffect, useRef, useState } from 'react';
import { useNumericScrub } from './useNumericScrub';

const scrubHint = 'Drag left or right to adjust. Hold Shift to change faster. Ctrl-click resets the value.';

interface Props {
  value: number;
  label: string;
  onAdjust: (value: number, gesture?: symbol) => void;
  className?: string;
  min?: number;
  max?: number;
  speed?: number;
  digits?: number;
  integer?: boolean;
  normalize?: (value: number) => number;
  autofocus?: boolean;
  onFinish?: () => void;
}

export function NumberField({
  value, label, onAdjust, className = '', min, max, speed = 0.01, digits = 2,
  integer, normalize, autofocus, onFinish,
}: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const cancel = useRef(false);
  const blurringForDrag = useRef(false);
  const [draft, setDraft] = useState(() => String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);
  useEffect(() => { if (autofocus) { ref.current?.focus(); ref.current?.select(); } }, [autofocus]);

  const parse = () => {
    const number = Number(draft);
    if (!draft.trim() || !Number.isFinite(number) || (integer && !Number.isInteger(number)) ||
      (min !== undefined && number < min) || (max !== undefined && number > max)) return undefined;
    return normalize?.(number) ?? number;
  };
  const { bind, dragging } = useNumericScrub<HTMLInputElement>({
    value, speed, digits, min, max,
    onAdjust: (next, gesture) => onAdjust(normalize?.(next) ?? next, gesture),
    onStart: () => {
      const field = ref.current;
      const editing = document.activeElement === field;
      const start = editing ? parse() ?? value : value;
      if (editing) blurringForDrag.current = true;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      return start;
    },
    onEnd: onFinish,
    onTap: (target) => {
      if (document.activeElement !== target) { target.focus(); ref.current?.select(); }
    },
  });

  return <input ref={ref} type="text" inputMode={integer ? 'numeric' : 'decimal'} aria-label={label}
    className={'edit-field number-field nodrag nopan ' + className} data-scrubbing={dragging || undefined}
    title={scrubHint} value={draft} {...bind} onDragStart={(event) => event.preventDefault()}
    onChange={(event) => setDraft(event.currentTarget.value)}
    onBlur={() => {
      if (blurringForDrag.current) {
        blurringForDrag.current = false;
        setDraft(String(value));
        return;
      }
      const next = cancel.current || draft === String(value) ? undefined : parse();
      cancel.current = false;
      setDraft(String(value));
      if (next !== undefined && next !== value) onAdjust(next);
      onFinish?.();
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel.current = event.key === 'Escape';
        event.currentTarget.blur();
      }
    }} />;
}
