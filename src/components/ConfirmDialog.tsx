import { useLayoutEffect, useRef, useState } from 'react';

export interface Confirmation {
  title: string;
  body?: string;
  confirm: string;
  remember?: boolean;
  onClose: (approved: boolean, remember: boolean) => void;
}

export function ConfirmDialog({ options }: { options: Confirmation }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [remember, setRemember] = useState(false);
  useLayoutEffect(() => { ref.current?.showModal(); }, []);

  return <dialog ref={ref} className="confirm-dialog" aria-labelledby="confirm-title"
    onCancel={(event) => { event.preventDefault(); options.onClose(false, false); }}>
    <form onSubmit={(event) => { event.preventDefault(); options.onClose(true, remember); }}>
      <h2 id="confirm-title">{options.title}</h2>
      {options.body && <p>{options.body}</p>}
      {options.remember && <label className="check-field">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.currentTarget.checked)} />
        Don’t ask again
      </label>}
      <div className="confirm-actions">
        <button type="button" className="btn" autoFocus onClick={() => options.onClose(false, false)}>Cancel</button>
        <button type="submit" className="btn primary">{options.confirm}</button>
      </div>
    </form>
  </dialog>;
}
