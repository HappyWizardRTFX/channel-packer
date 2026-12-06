import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

const delay = 3000;

export function DelayedHelp({ heading, text, illustration, children }: {
  heading: string; text: string; illustration?: ReactNode; children: (description: string | undefined) => ReactNode;
}) {
  const id = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const [shown, setShown] = useState(false);
  const stop = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setShown(false);
  };
  const start = () => {
    if (timer.current !== undefined || shown) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setShown(true);
    }, delay);
  };
  useLayoutEffect(() => {
    const rect = anchor.current?.getBoundingClientRect();
    const popup = tip.current;
    if (!rect || !popup) return;
    const { width, height } = popup.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const below = rect.bottom + 8;
    const above = rect.top - height - 8;
    const y = below + height <= window.innerHeight - 8 || above < 8 ? below : above;
    popup.style.left = left + 'px';
    popup.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + 'px';
  }, [shown]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') stop(); };
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', stop);
    window.addEventListener('resize', stop);
    window.addEventListener('scroll', stop, true);
    window.addEventListener('wheel', stop, { capture: true, passive: true });
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', stop);
      window.removeEventListener('resize', stop);
      window.removeEventListener('scroll', stop, true);
      window.removeEventListener('wheel', stop, true);
    };
  }, []);
  return <div ref={anchor} className="help-anchor"
    onPointerEnter={start} onPointerLeave={stop} onPointerDown={stop} onFocus={start} onBlur={stop}>
    {children(shown ? id : undefined)}
    {shown && createPortal(<div ref={tip} id={id} role="tooltip" className={'delayed-help' + (illustration ? ' illustrated' : '')}>
      <strong>{heading}</strong><p>{text}</p>{illustration}
    </div>, document.body)}
  </div>;
}
