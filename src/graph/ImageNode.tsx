import { Handle, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { useContext } from 'react';
import { Thumbnail } from '../components/Thumbnail';
import { basename, channels, pathKey } from '../state/model';
import { useEditor } from '../state/store';
import { NodeActions } from './types';
import { NodeHeader } from './NodeHeader';
import type { ImageFlow } from './types';

export function ImageNode({ id, data, selected }: NodeProps<ImageFlow>) {
  const { node } = data;
  const { relink } = useContext(NodeActions);
  const asset = useEditor((state) => state.assets[pathKey(node.path)]);
  const info = asset?.info ?? node.info;
  const missing = asset?.error || (!asset && node.missing);
  return <article data-node-tone="image" className={'graph-node image-node' + (selected ? ' selected' : '') + (missing ? ' missing' : '')}>
    <NodeHeader id={id} title={basename(node.path)} action="image" hint={node.path} flash={asset?.flash} />
    <div className="image-body">
      <div className="image-info">
        <Thumbnail className="image-thumb" image={asset?.thumbnail} />
        <span className="node-meta mono">{info.layout} {info.bitDepth}</span>
      </div>
      <div className="image-sockets">
        {(['RGBA', 'RGB', ...channels] as const).map((socket) => <div className="image-socket" key={socket}>
          {socket}
          <Thumbnail className="mini-thumb" image={asset?.thumbnail} channel={socket === 'RGB' || socket === 'RGBA' ? undefined : socket} />
          <Handle id={socket} type="source" position={Position.Right} title={socket} className={'socket channel-' + socket} />
        </div>)}
      </div>
    </div>
    {missing && <button className="btn relink nodrag" title={typeof missing === 'string' ? missing : 'Missing source'}
      onClick={() => relink(id)}>Relink…</button>}
  </article>;
}
