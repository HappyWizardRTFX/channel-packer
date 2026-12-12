import { useId, useLayoutEffect, useRef, useState } from 'react';
import { defaultGraphKeys, graphKeyLabel, graphKeyOptions, nodeKeyOptions } from '../state/graphKeys';
import type { GraphKeys } from '../state/graphKeys';
import { nodeChoices } from '../state/nodeCatalog';
import { NodeIcon } from '../graph/NodeIcon';

const actions = [
  { id: 'disconnect', label: 'Disconnect pin', gesture: '+ left click', other: 'cut' },
  { id: 'cut', label: 'Cut wires', gesture: '+ left drag', other: 'disconnect' },
] as const;

export function ShortcutSettings({ initial, skipOverwrite, onSave, onCancel }: {
  initial: GraphKeys; skipOverwrite: boolean; onSave: (keys: GraphKeys, skipOverwrite: boolean) => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [draft, setDraft] = useState(initial);
  const [askBeforeOverwrite, setAskBeforeOverwrite] = useState(!skipOverwrite);
  useLayoutEffect(() => { ref.current?.showModal(); }, []);

  return <dialog ref={ref} className="confirm-dialog shortcuts-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); onCancel(); }}>
    <form onSubmit={(event) => { event.preventDefault(); onSave(draft, !askBeforeOverwrite); }}>
      <h2 id={title}>Graph shortcuts</h2>
      <div className="shortcut-list">
        {actions.map(({ id, label, gesture, other }) => <label key={id} className="shortcut-row">
          <span>{label}</span>
          <select className="field-select" aria-label={label} value={draft[id]}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDraft((previous) => ({ ...previous, [id]: value }));
            }}>
            {graphKeyOptions.map((key) => <option key={key} value={key} disabled={key === draft[other]}>{graphKeyLabel(key)}</option>)}
          </select>
          <span className="muted">{gesture}</span>
        </label>)}
        <h3>Create nodes with left click</h3>
        {nodeChoices.map(({ id, label }) => <label key={id} className="shortcut-row create-shortcut">
          <span className="node-choice-label"><NodeIcon id={id} />{label}</span>
          <select className="field-select" aria-label={'Create ' + label} value={draft.create[id]}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDraft((previous) => ({ ...previous, create: { ...previous.create, [id]: value } }));
            }}>
            <option value="">Off</option>
            {nodeKeyOptions.map((key) => <option key={key} value={key}
              disabled={nodeChoices.some(({ id: other }) => other !== id && draft.create[other] === key)}>{graphKeyLabel(key)}</option>)}
          </select>
        </label>)}
      </div>
      <label className="check-field" title="Replacing an imported source always requires confirmation.">
        <input type="checkbox" checked={askBeforeOverwrite} onChange={(event) => setAskBeforeOverwrite(event.currentTarget.checked)} />
        Ask before replacing exported files
      </label>
      <div className="confirm-actions shortcut-actions">
        <button type="button" className="btn" onClick={() => { setDraft(defaultGraphKeys); setAskBeforeOverwrite(true); }}>Defaults</button>
        <span className="fill-space" />
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn primary">Save</button>
      </div>
    </form>
  </dialog>;
}
