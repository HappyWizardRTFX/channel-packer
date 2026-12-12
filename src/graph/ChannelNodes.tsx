import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { useLayoutEffect } from 'react';
import { Resettable } from '../components/Resettable';
import { channels, nodeTitle } from '../state/model';
import type { CombineNode as Combine, SplitNode as Split } from '../state/model';
import { useEditor } from '../state/store';
import { NodeHeader } from './NodeHeader';
import { ChannelInputs } from './OutputNode';
import { TextureInput } from './SpatialNodes';
import type { CombineFlow, SplitFlow } from './types';

const names = { R: 'Red', G: 'Green', B: 'Blue', A: 'Alpha' };

function ChannelSelection({ node }: { node: Split | Combine }) {
  const updateHandles = useUpdateNodeInternals();
  const setChannels = useEditor((state) => state.setChannels);
  const label = node.kind === 'split' ? 'Outputs' : 'Inputs';
  useLayoutEffect(() => { updateHandles(node.id); }, [node.id, node.channels, updateHandles]);
  return <Resettable label={label} changed={node.channels.length < 4}
    onReset={() => setChannels(node.id, channels)} className="channel-selection">
    <div role="group" aria-label={label}>
      <span>{label}</span>
      {channels.map((channel) => {
        const enabled = node.channels.includes(channel);
        const only = enabled && node.channels.length === 1;
        const hint = only ? 'Keep at least one channel' : enabled
          ? 'Hide ' + names[channel] + ' and disconnect its wires' : 'Show ' + names[channel];
        return <button key={channel} type="button" className={'btn mono channel-' + channel}
          aria-pressed={enabled} aria-label={names[channel] + ' ' + label.toLowerCase()} aria-disabled={only}
          title={hint} onClick={() => {
            if (only) return;
            setChannels(node.id, enabled ? node.channels.filter((item) => item !== channel) : [...node.channels, channel]);
          }}>{channel}</button>;
      })}
    </div>
  </Resettable>;
}

export function SplitNode({ id, data: { node }, selected }: NodeProps<SplitFlow>) {
  return <article data-node-tone="channels" className={'graph-node channels-node' + (selected ? ' selected' : '')}>
    <NodeHeader id={id} title={nodeTitle(node)} action="split" hint="Pick the channels to extract as separate masks." />
    <TextureInput source={node.inputs.texture.source} />
    <ChannelSelection node={node} />
    {node.channels.map((channel) => <div key={channel} className={'image-socket split-channel channel-' + channel}>
      <span>{names[channel]}</span><strong>{channel}</strong>
      <Handle id={channel} type="source" position={Position.Right} title={names[channel] + ' channel'} className="socket" />
    </div>)}
  </article>;
}

export function CombineNode({ id, data: { node }, selected }: NodeProps<CombineFlow>) {
  return <article data-node-tone="channels" className={'graph-node channels-node' + (selected ? ' selected' : '')}>
    <NodeHeader id={id} title={nodeTitle(node)} action="combine"
      hint="Pack masks into one texture. Hidden colors use 0 and hidden alpha uses 1." />
    <div className="math-result mono">RGBA
      <Handle id="RGBA" type="source" position={Position.Right} title="Combined RGBA texture" className="socket channel-RGBA" />
    </div>
    <ChannelSelection node={node} />
    <ChannelInputs node={node} />
  </article>;
}
