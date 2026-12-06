import { useRef } from 'react';
import { Icon } from '../components/Icon';
import { importFormatLabel } from '../native';
import { Thumbnail } from '../components/Thumbnail';
import { basename, pathKey } from '../state/model';
import type { Position } from '../state/model';
import { useEditor } from '../state/store';

export function Library({ width, hovering, importing, onDrop, onAdd }: {
  width: number; hovering: boolean; importing: boolean;
  onDrop: (path: string, point: Position) => void; onAdd: () => void;
}) {
  const paths = useEditor((state) => state.graph.library);
  const assets = useEditor((state) => state.assets);
  const drag = useRef<{ pointer: number; point: Position } | null>(null);

  return <aside className="library" style={{ width }} data-library>
    <h2 className="section-title">Library</h2>
    <button className={'drop-zone' + (hovering ? ' active' : '')} onClick={onAdd} title={'Paste a copied image into the graph with Ctrl+V. Import formats: ' + importFormatLabel}>
      <Icon name="upload" size={22} stroke={1.8} />
      <span>{importing ? 'Importing images…' : 'Drop images or a folder'}</span>
      <small>PNG · JPEG · DDS · more<br />Ctrl+V to paste into the graph</small>
    </button>
    {paths.map((path) => {
      const key = pathKey(path);
      const asset = assets[key];
      const info = asset?.info;
      return <button key={key} className="library-item" title={asset?.error ?? path}
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointer: event.pointerId, point: { x: event.clientX, y: event.clientY } };
        }}
        onPointerUp={(event) => {
          if (drag.current?.pointer !== event.pointerId) return;
          const { point } = drag.current;
          drag.current = null;
          if (Math.hypot(event.clientX - point.x, event.clientY - point.y) >= 5) {
            onDrop(path, { x: event.clientX, y: event.clientY });
          }
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onClick={(event) => { if (event.detail === 0) onDrop(path, { x: -1, y: -1 }); }}>
        <Thumbnail className="library-thumb" image={asset?.thumbnail} />
        <span className="library-filename ellipsis">{basename(path)}</span>
        <span className={'library-layout mono' + (asset?.error ? ' unavailable' : '')}>
          {asset?.error ? 'Missing' : (info?.layout ?? '') + (info && info.bitDepth !== 8 ? info.bitDepth : '')}
        </span>
      </button>;
    })}
  </aside>;
}
