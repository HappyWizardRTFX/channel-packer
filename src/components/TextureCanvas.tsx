import { useLayoutEffect, useRef, useState } from 'react';
import { renderTexture } from '../gl/renderer';
import { message } from '../native';
import type { Node, ViewMode } from '../state/model';
import { useEditor } from '../state/store';
import { Icon } from './Icon';

export function TextureCanvas({ node, mode = 'RGBA', zoom = 1, compact = false, tiled = false }: {
  node: Node; mode?: ViewMode; zoom?: number; compact?: boolean; tiled?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const nodes = useEditor((state) => state.graph.nodes);
  const assets = useEditor((state) => state.assets);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const target = canvas.current;
    if (!target) return;
    let frame = 0;
    const draw = () => {
      if (!target.clientWidth) return;
      try {
        renderTexture(target, node, nodes, assets, mode, zoom, tiled);
        setError('');
      } catch (err) {
        target.getContext('2d')?.clearRect(0, 0, target.width, target.height);
        setError(message(err));
      }
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); };
    const resize = new ResizeObserver(schedule);
    resize.observe(target);
    window.addEventListener('channel-preview-reset', schedule);
    schedule();
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('channel-preview-reset', schedule);
    };
  }, [node, nodes, assets, mode, zoom, tiled]);
  return <>
    <canvas className="texture-canvas" ref={canvas} aria-label={mode + ' texture preview'} />
    {error && <span className="preview-error" title={error} role={compact ? undefined : 'status'}>
      <Icon name="warning" />{!compact && error}
    </span>}
  </>;
}
