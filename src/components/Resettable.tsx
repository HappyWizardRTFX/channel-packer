import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './Icon';

export function Resettable({ label, changed, onReset, children, className = '' }: {
  label: string; changed: boolean; onReset: () => void; children: ReactNode; className?: string;
}) {
  const [revision, setRevision] = useState(0);
  const ignoreClick = useRef(false);
  const reset = () => {
    onReset();
    setRevision((value) => value + 1);
  };

  return <div className={'resettable nodrag nopan ' + className}
    onPointerDownCapture={(event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      ignoreClick.current = event.ctrlKey;
      if (!event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      reset();
    }}
    onClickCapture={(event) => {
      if (!ignoreClick.current || event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
      ignoreClick.current = false;
    }}>
    <div key={revision} className="parameter-content">{children}</div>
    {changed ? <button type="button" className="btn parameter-reset nodrag nopan"
      title={'Reset ' + label + ' to default'} aria-label={'Reset ' + label + ' to default'}
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => { event.stopPropagation(); reset(); }}>
      <Icon name="reset" size={13} />
    </button> : <span aria-hidden="true" />}
  </div>;
}
