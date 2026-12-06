import { Handle, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { NumberField } from '../components/NumberField';
import { Resettable } from '../components/Resettable';
import { DelayedHelp } from '../components/DelayedHelp';
import { NodeHeader } from './NodeHeader';
import { mathFill, operations, inputPorts, portInput, sourceLabel } from '../state/model';
import { useEditor } from '../state/store';
import type { MathFlow } from './types';

export function MathNode({ id, data, selected }: NodeProps<MathFlow>) {
  const { node } = data;
  const nodes = useEditor((state) => state.graph.nodes);
  const patch = useEditor((state) => state.patchInput);
  const title = operations[node.op].title;
  const header = (description?: string) => <NodeHeader id={id} action={node.op} title={title} description={description} />;
  return <article data-node-tone="math" className={'graph-node math-node' + (selected ? ' selected' : '')}>
    {node.op === 'multiply' ? <DelayedHelp heading="Multiply"
      text="Multiplies A by B for each pixel. To fade a mask, set B to 0.5. A value of 1 keeps the original strength, and 0 makes the mask black.">{header}</DelayedHelp> : header()}
    <div className="math-result mono">Value<Handle id="Value" type="source" position={Position.Right} title="Value"
      className="socket channel-Value" /></div>
    {inputPorts(node).map((port) => {
      const input = portInput(node, port);
      const label = node.op === 'power' ? port === 'a' ? 'Base' : 'Exponent' : port === 'alpha' ? 'Alpha' : port.toUpperCase();
      const source = input.source ? sourceLabel(nodes, input.source) : '';
      return <div className="input-row math-input channel-Value" key={port}>
        <Handle id={port} type="target" position={Position.Left} title={label}
          className={'socket' + (input.source ? '' : ' empty')} />
        <span className="mono">{label}</span>
        {input.source ? <span className="input-label ellipsis" title={source}>{source}</span> :
          <Resettable label={label} changed={input.fill !== mathFill(node.op, port)} className="math-constant"
            onReset={() => patch(id, port, { fill: mathFill(node.op, port) })}>
            <NumberField value={input.fill} label={title + ' ' + label} className="math-value mono"
              onAdjust={(fill, gesture) => patch(id, port, { fill }, gesture)} />
          </Resettable>}
      </div>;
    })}
  </article>;
}
