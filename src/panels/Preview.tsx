import { useEffect, useRef, useState } from 'react';
import { TextureCanvas } from '../components/TextureCanvas';
import { viewModes } from '../gl/renderer';
import { nodeTitle } from '../state/model';
import { useEditor } from '../state/store';

export function Preview({ height }: { height: number }) {
  const target = useEditor((state) => state.pinned ?? state.previewId);
  const pinned = useEditor((state) => state.pinned);
  const node = useEditor((state) => state.graph.nodes.find((item) => item.id === target));
  const mode = useEditor((state) => state.mode);
  const square = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [tiled, setTiled] = useState(false);
  useEffect(() => { setZoom(1); }, [target]);
  useEffect(() => {
    const element = square.current;
    if (!element || !node) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoom((value) => Math.max(0.25, Math.min(16, value * Math.exp(-event.deltaY * 0.002))));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [Boolean(node)]);

  return <section className="preview" style={{ height }}>
    <div className="preview-header">
      <h2 className="section-title ellipsis" title={node && nodeTitle(node)}>Preview{node ? ' · ' + nodeTitle(node) : ''}</h2>
      <button className={'btn preview-pin' + (tiled ? ' accent' : '')} disabled={!node}
        title="Repeat the preview in a 3 × 3 grid to check seams" aria-label="Tile preview"
        aria-pressed={tiled} onClick={() => { setTiled(!tiled); setZoom(1); }}>3×3</button>
      <button className={'btn preview-pin' + (pinned ? ' accent' : '')} disabled={!node}
        title={pinned ? 'Unpin preview' : 'Pin this texture'}
        aria-pressed={!!pinned} onClick={() => useEditor.getState().togglePreviewPin()}>
        {pinned ? 'Pinned' : 'Pin'}
      </button>
    </div>
    <div className="preview-space">
      <div className="preview-square checker" ref={square} title={node ? 'Scroll to zoom · Double-click to reset' : undefined}
        onDoubleClick={() => setZoom(1)}>
        {node && <TextureCanvas node={node} mode={mode} zoom={zoom} tiled={tiled} />}
      </div>
    </div>
    <div className="view-buttons">
      {viewModes.map((view) => <button key={view} disabled={!node} aria-pressed={mode === view}
        title={view === 'A' && node?.kind === 'output' && node.export.format === 'jpg' ? 'Graph alpha. JPEG saves RGB only.' : undefined}
        className={'btn view-btn channel-' + view + (mode === view ? ' accent' : '')}
        onClick={() => useEditor.getState().setMode(view)}>{view}</button>)}
    </div>
  </section>;
}
