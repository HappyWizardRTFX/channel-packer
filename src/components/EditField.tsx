import { useEffect, useRef, useState } from 'react';

interface Props {
  value: string;
  onCommit: (value: string) => void;
  className?: string;
  label?: string;
  type?: 'text' | 'number';
  step?: string;
  min?: number;
  max?: number;
  autofocus?: boolean;
  onFinish?: () => void;
  id?: string;
}

export function EditField({ value, onCommit, className = '', label, type = 'text', step, min, max, autofocus, onFinish, id }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const cancel = useRef(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  useEffect(() => { if (autofocus) { ref.current?.focus(); ref.current?.select(); } }, [autofocus]);
  return <input ref={ref} id={id} type={type} className={'edit-field ' + className} aria-label={label}
    value={draft} min={min} max={max} step={step} onChange={(event) => setDraft(event.currentTarget.value)}
    onBlur={() => {
      if (!cancel.current && draft !== value) onCommit(draft);
      cancel.current = false;
      setDraft(value);
      onFinish?.();
    }}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel.current = e.key === 'Escape';
        e.currentTarget.blur();
      }
    }} />;
}
