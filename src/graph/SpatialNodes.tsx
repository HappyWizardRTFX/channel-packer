import { Handle, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { useRef } from 'react';
import { NumberField } from '../components/NumberField';
import { Resettable } from '../components/Resettable';
import {
  channels, defaultRadial, defaultShape, defaultTransform, polygonCorners, posterizeLevels,
  radialTwistMax, shapeAxisMax, shapeForms, sourceLabel, uvOperations,
} from '../state/model';
import type { Input, ShapeForm } from '../state/model';
import { nodeCatalog } from '../state/nodeCatalog';
import { useEditor } from '../state/store';
import { NodeHeader } from './NodeHeader';
import type { OneMinusFlow, PosterizeFlow, ShapeFlow, UvFlow } from './types';

export function TextureInput({ source }: { source: Input['source'] }) {
  const nodes = useEditor((state) => state.graph.nodes);
  const label = source ? sourceLabel(nodes, source) : 'RGB, RGBA or a channel';
  return <div className="input-row">
    <Handle id="texture" type="target" position={Position.Left} title="Texture or mask"
      className={'socket channel-RGBA' + (source ? '' : ' empty')} />
    <span className="mono">Texture</span>
    <span className="input-label ellipsis" title={label}>{label}</span>
  </div>;
}

function TexturePorts({ source }: { source: Input['source'] }) {
  return <>
    <TextureInput source={source} />
    <div className="spatial-sockets">
      {(['RGBA', ...channels] as const).map((socket) => <div key={socket} className="image-socket">
        {socket}<Handle id={socket} type="source" position={Position.Right} title={socket}
          className={'socket channel-' + socket} />
      </div>)}
    </div>
  </>;
}

type SliderProps = {
  label: string;
  value: number;
  initial: number;
  min: number;
  max: number;
  valueMin?: number;
  valueMax?: number;
  suffix?: string;
  integer?: boolean;
  onAdjust: (value: number, gesture?: symbol) => void;
  corners?: boolean;
};

function SliderField({
  label, value, initial, min, max, valueMin, valueMax, suffix, integer, onAdjust, corners,
}: SliderProps) {
  const gesture = useRef<symbol>();
  const endGesture = () => { gesture.current = undefined; };
  const displayValue = corners && value === 0 ? min : value;
  const smooth = corners && value === 0;
  const reset = () => onAdjust(initial);
  return <Resettable label={label} changed={value !== initial} onReset={reset} className="spatial-setting">
    <div className="spatial-field slider-field">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={1} value={Math.max(min, Math.min(max, displayValue))}
        aria-label={label + ' slider'} aria-valuetext={smooth ? 'Smooth' : String(value) + (suffix ?? '')}
        onPointerDown={() => { gesture.current = Symbol(); }}
        onPointerUp={endGesture} onPointerCancel={endGesture} onLostPointerCapture={endGesture} onBlur={endGesture}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber;
          onAdjust(corners && next === min ? 0 : next, gesture.current);
        }} />
      <div className="range-value">
        <NumberField className="mono" label={corners ? 'Corners (0 for smooth)' : label + ' value'}
          value={value} min={valueMin} max={valueMax} speed={0.25} digits={integer ? 0 : 1}
          integer={integer} onAdjust={onAdjust}
          normalize={corners ? (next) => next < polygonCorners.min ? 0 : next : undefined} />
        {suffix && <span className="mono" aria-hidden="true">{suffix}</span>}
      </div>
    </div>
  </Resettable>;
}

function ToggleField({ label, checked, initial, onToggle, hint }: {
  label: string; checked: boolean; initial: boolean; onToggle: (value: boolean) => void; hint?: string;
}) {
  return <Resettable label={label} changed={checked !== initial} onReset={() => onToggle(initial)} className="spatial-setting">
    <label className="spatial-toggle" title={hint}>
      <input type="checkbox" checked={checked} onChange={(event) => onToggle(event.currentTarget.checked)} />
      {label}
    </label>
  </Resettable>;
}

const transformFields = [
  { key: 'percent', name: 'Size', suffix: '%', bounds: [1, 1000], slider: [1, 200] },
  { key: 'rotation', name: 'Rotation', suffix: '°', bounds: [], slider: [-180, 180] },
  { key: 'offsetX', name: 'Offset X', suffix: '%', bounds: [-1000, 1000], slider: [-100, 100] },
  { key: 'offsetY', name: 'Offset Y', suffix: '%', bounds: [-1000, 1000], slider: [-100, 100] },
] as const;

export function UvNode({ id, data: { node }, selected }: NodeProps<UvFlow>) {
  const patch = useEditor((state) => state.patchUv);
  const { settings } = node;
  return <article data-node-tone={nodeCatalog[settings.op].tone}
    className={'graph-node spatial-node' + (settings.op === 'transform' ? ' transform-node' : '') + (selected ? ' selected' : '')}>
    <NodeHeader id={id} title={uvOperations[settings.op]} action={settings.op} />
    <TexturePorts source={node.inputs.texture.source} />
    {settings.op === 'transform' ? <>
      {transformFields.map(({ key, name, suffix, bounds, slider }) => <SliderField key={key} label={name} suffix={suffix}
        value={settings[key]} initial={defaultTransform[key]} min={slider[0]} max={slider[1]}
        valueMin={bounds[0]} valueMax={bounds[1]}
        onAdjust={(value, gesture) => patch(id, { op: 'transform', [key]: value }, gesture)} />)}
      <Resettable label="Edge mode" changed={settings.clamp || !settings.seamless}
        onReset={() => patch(id, { op: 'transform', clamp: false, seamless: true })} className="spatial-setting">
        <div className="spatial-field edge-mode" role="group" aria-label="Transform edges">
          <span>Edges</span>
          <button className="btn segment" aria-pressed={!settings.clamp && settings.seamless}
            title="Repeat and blend opposite edges only when the size or rotation breaks the tile. Offsets alone stay exact."
            onClick={() => patch(id, { op: 'transform', clamp: false, seamless: true })}>Seamless</button>
          <button className="btn segment" aria-pressed={!settings.clamp && !settings.seamless}
            title="Wrap the source on both axes with no extra edge blending."
            onClick={() => patch(id, { op: 'transform', clamp: false, seamless: false })}>Repeat</button>
          <button className="btn segment" aria-pressed={settings.clamp} title="Clear pixels outside the texture bounds."
            onClick={() => patch(id, { op: 'transform', clamp: true, seamless: false })}>Clamp</button>
        </div>
      </Resettable>
    </> : <>
      <SliderField label="Twist" value={settings.twist} initial={defaultRadial.twist}
        min={defaultRadial.twist} max={radialTwistMax} valueMin={defaultRadial.twist} valueMax={radialTwistMax} suffix="%"
        onAdjust={(twist, gesture) => patch(id, { op: 'radial', twist }, gesture)} />
      <ToggleField label="Vertical strip" checked={settings.vertical} initial={defaultRadial.vertical}
        hint="Use the vertical axis of the source as the angle."
        onToggle={(vertical) => patch(id, { op: 'radial', vertical })} />
    </>}
  </article>;
}

export function OneMinusNode({ id, data: { node }, selected }: NodeProps<OneMinusFlow>) {
  const changeAlpha = useEditor((state) => state.setOneMinusAlpha);
  const source = node.inputs.texture.source;
  return <article data-node-tone={nodeCatalog.oneMinus.tone} className={'graph-node spatial-node' + (selected ? ' selected' : '')}>
    <NodeHeader id={id} title="One Minus" action="oneMinus"
      hint="Subtract each input from 1. Black turns white, white turns black, and 0.25 becomes 0.75." />
    <TexturePorts source={source} />
    {(!source || source.channel === 'RGBA') && <ToggleField label="Invert alpha" checked={node.invertAlpha} initial={false}
      hint="Also invert transparency when the RGBA input is connected."
      onToggle={(value) => changeAlpha(id, value)} />}
  </article>;
}

export function PosterizeNode({ id, data: { node }, selected }: NodeProps<PosterizeFlow>) {
  const patch = useEditor((state) => state.patchPosterize);
  return <article data-node-tone={nodeCatalog.posterize.tone} className={'graph-node spatial-node' + (selected ? ' selected' : '')}>
    <NodeHeader id={id} title="Posterize" action="posterize" />
    <TexturePorts source={node.inputs.texture.source} />
    <SliderField label="Levels" value={node.levels} initial={posterizeLevels.initial}
      min={posterizeLevels.min} max={posterizeLevels.max} valueMin={posterizeLevels.min} valueMax={posterizeLevels.max} integer
      onAdjust={(levels, gesture) => patch(id, levels, gesture)} />
  </article>;
}

const shapeSizes = [
  { key: 'size', label: 'Size', max: 100 },
  { key: 'sizeX', label: 'Size X', max: shapeAxisMax },
  { key: 'sizeY', label: 'Size Y', max: shapeAxisMax },
] as const;

export function ShapesNode({ id, data: { node }, selected }: NodeProps<ShapeFlow>) {
  const patch = useEditor((state) => state.patchShape);
  return <article data-node-tone={nodeCatalog.shape.tone} className={'graph-node spatial-node shape-node' + (selected ? ' selected' : '')}>
    <NodeHeader id={id} title="Shapes" action="shape" />
    <div className="math-result mono">Mask<Handle id="Value" type="source" position={Position.Right}
      title="Mask value" className="socket channel-Value" /></div>
    <Resettable label="Shape" changed={node.form !== defaultShape.form}
      onReset={() => patch(id, { form: defaultShape.form })} className="spatial-setting">
      <label className="spatial-field shape-select">
        <span>Shape</span>
        <select className="field-select" value={node.form}
          onChange={(event) => patch(id, { form: event.currentTarget.value as ShapeForm })}>
          {Object.entries(shapeForms).map(([form, label]) => <option key={form} value={form}>{label}</option>)}
        </select>
      </label>
    </Resettable>
    {shapeSizes.map(({ key, label, max }) => <SliderField key={key} label={label}
      value={node[key]} initial={defaultShape[key]} min={0} max={max} valueMin={0} valueMax={max} suffix="%"
      onAdjust={(value, gesture) => patch(id, { [key]: value }, gesture)} />)}
    {node.form === 'circle' && <SliderField label="Corners" value={node.corners} initial={defaultShape.corners}
      min={polygonCorners.min - 1} max={polygonCorners.max} valueMin={0} valueMax={polygonCorners.max} integer corners
      onAdjust={(corners, gesture) => patch(id, { corners }, gesture)} />}
    {node.form === 'line' && <>
      <ToggleField label="Vertical line" checked={node.vertical} initial={defaultShape.vertical}
        hint="Off makes a horizontal line. On makes a vertical line."
        onToggle={(vertical) => patch(id, { vertical })} />
      <SliderField label="Thickness" value={node.thickness} initial={defaultShape.thickness}
        min={0} max={100} valueMin={0} valueMax={100} suffix="%"
        onAdjust={(thickness, gesture) => patch(id, { thickness }, gesture)} />
    </>}
    <SliderField label="Softness" value={node.softness} initial={defaultShape.softness}
      min={0} max={100} valueMin={0} valueMax={100} suffix="%"
      onAdjust={(softness, gesture) => patch(id, { softness }, gesture)} />
    <ToggleField label="Invert" checked={node.invert} initial={defaultShape.invert}
      onToggle={(invert) => patch(id, { invert })} />
  </article>;
}
