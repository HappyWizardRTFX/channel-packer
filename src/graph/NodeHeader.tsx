import { Icon } from '../components/Icon';
import type { NodeAction } from '../state/nodeCatalog';
import { useEditor } from '../state/store';
import { NodeIcon } from './NodeIcon';

export function NodeHeader({ id, title, action, hint, description, flash }: {
  id: string; title: string; action: NodeAction; hint?: string; description?: string; flash?: boolean;
}) {
  const pinned = useEditor((state) => state.pinned === id);
  const label = pinned ? 'Unpin preview' : 'Pin preview';
  return <div className="node-header" data-previewing={pinned || undefined}>
    <button type="button" className="node-title" title={hint ?? title} aria-describedby={description} onClick={(event) => {
      if (!event.shiftKey && !event.ctrlKey && !event.metaKey) useEditor.getState().select([id], []);
    }}>
      <NodeIcon id={action} flash={flash} />
      <span className="ellipsis">{title}</span>
    </button>
    <button type="button" className="btn node-preview-toggle nodrag nopan" title={label}
      aria-label={label + ' for ' + title} aria-pressed={pinned}
      onClick={(event) => { event.stopPropagation(); useEditor.getState().togglePreviewPin(id); }}>
      <Icon name={pinned ? 'stop' : 'play'} size={12} />
    </button>
  </div>;
}
