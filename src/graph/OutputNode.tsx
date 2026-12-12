import { Handle, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { useState } from 'react';
import { NodeHeader } from './NodeHeader';
import { NumberField } from '../components/NumberField';
import { Resettable } from '../components/Resettable';
import { useNumericScrub } from '../components/useNumericScrub';
import { TextureCanvas } from '../components/TextureCanvas';
import { channelPorts, extentFor, formatExtent, formatOptions, outputFill, sourceLabel, upstream } from '../state/model';
import type { CombineNode, OutputNode as PackedOutput } from '../state/model';
import { useEditor } from '../state/store';
import type { OutputFlow } from './types';

const presets = [0, 0.5, 1];

function FillControl({ channel, value, initial, onAdjust }: {
  channel: string; value: number; initial: number; onAdjust: (value: number, gesture?: symbol) => void;
}) {
  const [editing, setEditing] = useState(false);
  const { bind } = useNumericScrub<HTMLButtonElement>({
    value, speed: 0.005, digits: 2, min: 0, max: 1, onAdjust,
    onTap: (button) => button.focus(),
  });
  return <Resettable label={channel + ' fill'} changed={value !== initial} onReset={() => {
    onAdjust(initial);
    setEditing(false);
  }}>
    {editing ? <NumberField className="chip-editor mono" value={value} label={channel + ' fill'}
      min={0} max={1} speed={0.005} autofocus onAdjust={onAdjust} onFinish={() => setEditing(false)} />
      : <button type="button" className="btn chip fill-chip nodrag nopan" aria-label={'Fill value for ' + channel}
        title="Drag to adjust. Shift is faster. Ctrl-click resets. Click to cycle. Right-click or Shift+Enter to type."
        {...bind} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setEditing(true); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); setEditing(true); }
        }}
        onClick={() => onAdjust(presets[(presets.indexOf(value) + 1) % presets.length])}>
        {value.toFixed(2)}
      </button>}
  </Resettable>;
}

export function OutputNode({ id, data, selected }: NodeProps<OutputFlow>) {
  const { node } = data;
  const graph = useEditor((state) => state.graph);
  const assets = useEditor((state) => state.assets);
  const [width, height] = extentFor(node, graph.nodes, assets);
  const format = formatOptions[node.export.format].label;
  const depth = node.export.format === 'jpg' ? 'Quality ' + node.export.jpgQuality :
    node.export.bitDepth + ' bit' + (node.export.format === 'exr' ? node.export.bitDepth === 16 ? ' half' : ' float' : '');
  return <article data-node-tone="output" className={'graph-node output-node' + (selected ? ' selected' : '')}>
    <NodeHeader id={id} title={'Output · ' + node.name} action="output" />
    <div className="output-summary">
      <div className="output-thumb checker"><TextureCanvas node={node} compact /></div>
      <div className="node-meta mono">{format}<br />{formatExtent([width, height])}<br />{depth}<br />
        {node.export.format === 'jpg' ? 'RGB' : 'RGBA'}</div>
    </div>
    <ChannelInputs node={node} />
  </article>;
}

export function ChannelInputs({ node }: { node: PackedOutput | CombineNode }) {
  const { id } = node;
  const nodes = useEditor((state) => state.graph.nodes);
  const assets = useEditor((state) => state.assets);
  const patch = useEditor((state) => state.patchInput);
  const [width, height] = extentFor(node, nodes, assets);
  return <>
    <div className="input-row bundle-input">
      <Handle id="rgba" type="target" position={Position.Left} title="Connect an RGB or RGBA bundle" className="socket channel-RGBA" />
      <span className="mono">RGBA</span><span className="muted">Match channels</span>
    </div>
    {channelPorts(node).map((port) => {
      const input = node.inputs[port];
      const channel = port.toUpperCase();
      const label = input.source ? sourceLabel(nodes, input.source) + (input.invert ? ' · inverted' : '') : 'Fill';
      const resized = input.source && upstream(nodes, [input]).some((image) => {
        const [w, h] = extentFor(image, nodes, assets);
        return w !== width || h !== height;
      });
      return <div key={port} className={'input-row channel-' + channel}>
        <Handle id={port} type="target" position={Position.Left} title={channel + ' input'}
          className={'socket' + (input.source ? '' : ' empty')} />
        <span className="input-channel mono">{channel}</span>
        <span className="input-label ellipsis" title={label}>{label}</span>
        {resized && <span className="resized" title={'Resampled to ' + width + ' × ' + height}>resized</span>}
        {input.source ? <Resettable label={channel + ' invert'} changed={input.invert}
          onReset={() => patch(id, port, { invert: false })}>
          <button type="button" className={'btn chip nodrag nopan' + (input.invert ? ' accent' : '')}
            aria-pressed={input.invert} aria-label={'Invert channel ' + channel}
            onClick={() => patch(id, port, { invert: !input.invert })}>INV</button>
        </Resettable> : <FillControl channel={channel} value={input.fill} initial={outputFill(port)}
          onAdjust={(fill, gesture) => patch(id, port, { fill }, gesture)} />}
      </div>;
    })}
  </>;
}
