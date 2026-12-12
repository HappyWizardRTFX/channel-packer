import { beforeEach, describe, expect, it } from 'vitest';
import { defaultTransform, defaultViewport, edgeKey, editFormat, extentFor, pathKey, projectFrom, warnsJpeg } from './model';
import type { ImageNode, OutputNode, MathNode, PosterizeNode, ShapeNode, UvNode } from './model';
import { previewPlan } from '../gl/renderer';
import { edgesAtPin } from '../graph/wirePins';
import { useEditor } from './store';
import { scrubNumber } from '../components/useNumericScrub';

const position = { x: 40, y: 80 };
const image: ImageNode = { id: 'my-source', kind: 'image', path: 'D:/Textures/Mask.png', position,
  info: { width: 1200, height: 800, bitDepth: 8, layout: 'RGBA', format: 'PNG' } };
const store = useEditor.getState;
const output = () => store().graph.nodes.find((node): node is OutputNode => node.kind === 'output')!;
const math = (op: MathNode['op']) => store().graph.nodes.find((node): node is MathNode => node.kind === 'math' && node.op === op)!;

describe('graph editing', () => {
  beforeEach(() => {
    store().replace({ version: 1, nodes: [image], outputs: [], view: defaultViewport }, null);
    store().addOutput(position);
  });

  it('reloads a returning source instead of retaining the proxy after undo or relink', () => {
    const path = 'D:/Textures/Sparkles.DDS';
    const asset = { info: { ...image.info, width: 128, height: 128, format: 'DDS' } };
    const original = { info: image.info };
    store().putAsset(image.path, original);
    store().relink(image.id, path, asset);
    expect(store().assets[pathKey(path)]).toBe(asset);
    expect(store().assets[pathKey(image.path)]).toBeUndefined();
    store().undo();
    store().putAsset(path, asset); // In-flight watcher update for a path no longer in the project.
    expect(store().graph.library).toContain(image.path);
    expect(store().assets[pathKey(path)]).toBeUndefined();
    expect(store().assets[pathKey(image.path)]).toBeUndefined();
    store().redo();
    expect(store().graph.library).toContain(path);
    expect(store().assets[pathKey(path)]).toBeUndefined();
  });

  it('connects, replaces and detaches one wire per port', () => {
    expect(store().connect(image.id, 'G', output().id, 'r')).toBe(true);
    store().patchInput(output().id, 'r', { invert: true });
    store().connect(image.id, 'A', output().id, 'r');
    expect(output().inputs.r).toEqual({ source: { nodeId: image.id, channel: 'A' }, invert: true, fill: 0 });
    expect(output().export.saveDir).toBe('D:/Textures/Packed');
    store().remove([], [edgeKey(output().id, 'r')]);
    expect(output().inputs.r).toEqual({ source: null, invert: false, fill: 0 });
    store().undo();
    expect(output().inputs.r.source?.channel).toBe('A');
    store().redo();
    expect(output().inputs.r.source).toBeNull();
  });

  it('fans RGB out only across output color ports as one undo step', () => {
    expect(store().connect(image.id, 'RGB', output().id, 'a')).toBe(false);
    expect(store().connect(image.id, 'RGB', output().id, 'rgba')).toBe(true);
    expect(Object.values(output().inputs).map((input) => input.source?.channel)).toEqual(['R', 'G', 'B', undefined]);
    store().undo();
    expect(Object.values(output().inputs).every((input) => !input.source)).toBe(true);
    store().redo();
    expect(output().inputs.b.source?.channel).toBe('B');
  });

  it('connects a bundle dropped on G to G only and preserves existing inputs', () => {
    store().connect(image.id, 'A', output().id, 'a');
    store().connect(image.id, 'B', output().id, 'r');
    expect(store().connect(image.id, 'RGBA', output().id, 'g')).toBe(true);
    expect(Object.values(output().inputs).map((input) => input.source?.channel)).toEqual(['B', 'G', undefined, 'A']);
    expect(store().connect(image.id, 'RGBA', output().id, 'rgba')).toBe(true);
    expect(Object.values(output().inputs).map((input) => input.source?.channel)).toEqual(['R', 'G', 'B', 'A']);
    store().undo();
    expect(Object.values(output().inputs).map((input) => input.source?.channel)).toEqual(['B', 'G', undefined, 'A']);
  });

  it('undoes an export edit and retains graph selection', () => {
    store().patchOutput(output().id, (node) => ({ ...node, export: editFormat(node.export, 'exr') }));
    expect(output().export.bitDepth).toBe(16);
    store().undo();
    expect(output().export.format).toBe('png');
    expect(store().active).toBe(output().id);
    store().redo();
    expect(output().export.format).toBe('exr');
  });

  it('warns for JPG only when an alpha input would be lost', () => {
    store().patchOutput(output().id, (node) => ({ ...node, export: editFormat(node.export, 'jpg') }));
    expect(warnsJpeg(output())).toBe(false);
    store().connect(image.id, 'A', output().id, 'a');
    expect(warnsJpeg(output())).toBe(true);
    store().remove([], [edgeKey(output().id, 'a')]);
    store().patchInput(output().id, 'a', { fill: 0.5 });
    expect(warnsJpeg(output())).toBe(true);
    store().patchOutput(output().id, (node) => ({ ...node, export: editFormat(node.export, 'png') }));
    expect(warnsJpeg(output())).toBe(false);
  });

  it('chains math nodes with signed constants, rejects cycles and tracks upstream sizes', () => {
    store().addMath('power', position);
    store().addMath('lerp', position);
    store().connect(image.id, 'R', math('power').id, 'a');
    store().connect(math('power').id, 'Value', math('lerp').id, 'b');
    expect(store().connect(math('lerp').id, 'Value', math('power').id, 'b')).toBe(false);
    expect(store().connect(image.id, 'RGB', math('lerp').id, 'a')).toBe(true);
    expect(math('lerp').inputs.a.source?.channel).toBe('R');
    expect(store().connect(image.id, 'RGBA', math('power').id, 'b')).toBe(true);
    expect(math('power').inputs.b.source?.channel).toBe('R');
    store().patchInput(math('lerp').id, 'alpha', { fill: -2 });
    expect(math('lerp').inputs.alpha?.fill).toBe(-2);
    store().connect(math('lerp').id, 'Value', output().id, 'r');
    expect(extentFor(output(), store().graph.nodes, {})).toEqual([1200, 800]);
    expect(output().export.saveDir).toBe('D:/Textures/Packed');
    const saved = projectFrom(store().graph, defaultViewport);
    expect(saved.nodes.map((node) => node.kind)).toEqual(['image', 'math', 'math']);
    store().remove([math('power').id], []);
    expect(math('lerp').inputs.b.source).toBeNull();
    store().undo();
    expect(math('lerp').inputs.b.source?.nodeId).toBe(math('power').id);
  });
});

it('changes numbers with incremental Shift acceleration and undoes one drag at a time', () => {
  store().newProject();
  store().addMath('power', position);
  const target = math('power').id;
  const gesture = Symbol();
  const options = { speed: 0.01, digits: 2 };
  const fine = scrubNumber(2, 12, false, options);
  const coarse = scrubNumber(fine.raw, 4, true, options);
  const fineAgain = scrubNumber(coarse.raw, -2, false, options);
  expect([fine.value, coarse.value, fineAgain.value]).toEqual([2.12, 2.52, 2.5]);
  expect(scrubNumber(0.95, 10, true, { ...options, min: 0, max: 1 })).toEqual({ raw: 1, value: 1 });
  for (const fill of [fine.value, coarse.value, fineAgain.value]) store().patchInput(target, 'b', { fill }, gesture);
  expect(math('power').inputs.b.fill).toBe(2.5);
  store().undo();
  expect(math('power').inputs.b.fill).toBe(2);
  store().redo();
  expect(math('power').inputs.b.fill).toBe(2.5);
});

describe('new projects and preview', () => {
  const openImageProject = () => store().replace(
    { version: 1, nodes: [image], outputs: [], view: defaultViewport }, 'D:/Textures/Old.cpk',
  );

  it('starts with one selected Output and resets to a fresh saved state for New Project', () => {
    const initial = useEditor.getInitialState();
    expect(initial.graph.nodes.map((node) => node.kind)).toEqual(['output']);
    expect(initial.graph).toBe(initial.saved);
    expect(initial.active).toBe(initial.graph.nodes[0].id);
    expect(initial.previewId).toBe(initial.active);

    openImageProject();
    expect(store().graph.nodes.map((node) => node.kind)).toEqual(['image']);
    store().addMath('add', position);
    store().togglePreviewPin();
    store().setMode('A');
    const generation = store().generation;
    store().newProject();
    expect(store().graph.nodes.map((node) => node.kind)).toEqual(['output']);
    expect(store().active).toBe(output().id);
    expect(store().previewId).toBe(output().id);
    expect(store().graph).toBe(store().saved);
    expect(store().generation).toBe(generation + 1);
    expect(store().path).toBeNull();
    expect(store().pinned).toBeNull();
    expect(store().past).toEqual([]);
    expect(store().mode).toBe('RGBA');
  });

  it('shows the Multiply texture output in A and keeps a pinned Output live', () => {
    openImageProject();
    store().addOutput(position);
    const target = output();
    store().addShape(position);
    const circle = store().graph.nodes.find((node) => node.kind === 'shape')!;
    store().addMath('multiply', position);
    const multiply = math('multiply');
    store().connect(image.id, 'R', multiply.id, 'a');
    store().connect(circle.id, 'Value', multiply.id, 'b');
    store().connect(multiply.id, 'Value', target.id, 'a');

    store().setMode('A');
    store().select([multiply.id], []);
    expect(store().previewId).toBe(multiply.id);
    expect(store().mode).toBe('A');
    const plan = () => {
      const current = store().graph.nodes.find((node) => node.id === (store().pinned ?? store().previewId))!;
      return previewPlan(current, store().graph.nodes);
    };
    expect(plan().result.every((input) => input.source?.nodeId === multiply.id && input.source.channel === 'Value')).toBe(true);
    expect(plan().order.map((step) => JSON.parse(step.key)[0])).toEqual([circle.id, multiply.id]);
    expect(extentFor(math('multiply'), store().graph.nodes, {})).toEqual([1200, 800]);

    store().select([target.id], []);
    store().togglePreviewPin();
    store().select([multiply.id], []);
    store().patchInput(multiply.id, 'b', { source: null, fill: 0.5 });
    expect(store().pinned).toBe(target.id);
    expect(plan().order[0].inputs[1].fill).toBe(0.5);
    store().undo();
    expect(plan().order[0].key).toBe(JSON.stringify([circle.id, 'Value']));
    store().togglePreviewPin();
    expect(store().previewId).toBe(multiply.id);
  });

  it('pins a node directly without changing selection and unpins when clicked again', () => {
    openImageProject();
    store().addOutput(position);
    const target = output();
    store().togglePreviewPin(image.id);
    expect(store().active).toBe(target.id);
    expect(store().pinned).toBe(image.id);
    store().addMath('multiply', position);
    expect(store().pinned).toBe(image.id);
    store().togglePreviewPin(image.id);
    expect(store().pinned).toBeNull();
    expect(store().previewId).toBe(math('multiply').id);
  });

  it('pins the displayed texture and falls back when it is deleted', () => {
    openImageProject();
    store().addOutput(position);
    const target = output();
    store().addMath('multiply', position);
    store().select([target.id], []);
    store().togglePreviewPin();
    store().select([image.id], []);
    expect(store().pinned).toBe(target.id);
    expect(store().previewId).toBe(image.id);
    store().togglePreviewPin();
    expect(store().pinned).toBeNull();
    expect(store().previewId).toBe(image.id);

    store().select([target.id], []);
    store().togglePreviewPin();
    store().select([image.id], []);
    store().select([math('multiply').id], []);
    store().togglePreviewPin();
    expect(store().previewId).toBe(math('multiply').id);

    store().select([target.id], []);
    store().togglePreviewPin();
    store().remove([target.id], []);
    expect(store().pinned).toBeNull();
    expect(store().previewId).toBe(image.id);
    store().undo();
    expect(store().previewId).toBe(image.id);
    store().redo();
    expect(store().previewId).toBe(image.id);
  });
});

describe('channel routing', () => {
  const split = () => store().graph.nodes.find((node) => node.kind === 'split')!;
  const combine = () => store().graph.nodes.find((node) => node.kind === 'combine')!;
  beforeEach(() => {
    store().replace({ version: 1, nodes: [image], outputs: [], view: defaultViewport }, null);
    store().addOutput(position);
    store().addSplit(position);
    store().addCombine(position);
    expect(store().connect(image.id, 'RGBA', split().id, 'texture')).toBe(true);
  });

  it('can pack only two channels, swap them, invert, preview and reopen the same graph', () => {
    store().setChannels(split().id, ['A', 'R', 'R']);
    store().setChannels(combine().id, ['R', 'G']);
    expect(split().channels).toEqual(['R', 'A']);
    expect(store().connect(split().id, 'G', combine().id, 'r')).toBe(false);
    expect(store().connect(split().id, 'A', combine().id, 'r')).toBe(true);
    expect(store().connect(split().id, 'R', combine().id, 'g')).toBe(true);
    store().patchInput(combine().id, 'r', { invert: true });
    expect(store().connect(combine().id, 'RGBA', output().id, 'rgba')).toBe(true);
    expect(store().connect(combine().id, 'RGBA', split().id, 'texture')).toBe(false);
    expect(store().connect(combine().id, 'R', output().id, 'a')).toBe(false);
    const saved = projectFrom(store().graph, store().view);
    store().newProject();
    store().replace(JSON.parse(JSON.stringify(saved)), null);
    expect(combine().channels).toEqual(['R', 'G']);
    const order = previewPlan(output(), store().graph.nodes).order;
    expect(order.map((step) => step.inputs[0].source?.channel)).toEqual(['A', 'A', 'R', 'R', undefined, undefined]);
    expect(order[1].inputs[0].invert).toBe(true);
    expect(order.slice(-2).map((step) => step.inputs[0].fill)).toEqual([0, 1]);
    expect(edgesAtPin(store().graph.nodes, { nodeId: combine().id, socket: 'RGBA', direction: 'source' })).toHaveLength(4);
    expect(edgesAtPin(store().graph.nodes, { nodeId: combine().id, socket: 'rgba', direction: 'target' })).toHaveLength(2);
  });

  it('disconnects only hidden pins, undoes all affected wires together and previews a single mask', () => {
    store().connect(split().id, 'A', combine().id, 'g');
    store().connect(split().id, 'A', output().id, 'r');
    store().connect(split().id, 'B', output().id, 'a');
    store().patchInput(combine().id, 'g', { invert: true });
    store().setChannels(split().id, ['B']);
    expect(combine().inputs.g).toMatchObject({ source: null, invert: false });
    expect(output().inputs.r.source).toBeNull();
    expect(output().inputs.a.source?.channel).toBe('B');
    store().setChannels(split().id, []);
    expect(split().channels).toEqual(['B']);
    const plan = previewPlan(split(), store().graph.nodes);
    expect(plan.order).toHaveLength(1);
    expect(plan.result.map((input) => input.source?.channel)).toEqual(['B', 'B', 'B', 'B']);
    store().undo();
    expect(combine().inputs.g).toMatchObject({ source: { channel: 'A' }, invert: true });
    expect(output().inputs.r.source?.channel).toBe('A');
  });

  it('matches bundle pins by channel and resets hidden inputs to their neutral fills', () => {
    store().setChannels(combine().id, ['G', 'A']);
    expect(store().connect(image.id, 'RGBA', combine().id, 'rgba')).toBe(true);
    expect(Object.values(combine().inputs).map((input) => input.source?.channel)).toEqual([undefined, 'G', undefined, 'A']);
    store().setChannels(combine().id, ['A']);
    expect(store().connect(image.id, 'RGB', combine().id, 'rgba')).toBe(false);
    expect(store().connect(image.id, 'R', combine().id, 'g')).toBe(false);
    store().setChannels(combine().id, ['G']);
    expect(combine().inputs.a).toEqual({ fill: 1, source: null, invert: false });
    store().patchInput(combine().id, 'g', { fill: 0.6 });
    store().patchInput(combine().id, 'g', { fill: 1.6 });
    expect(combine().inputs.g.fill).toBe(0.6);
    expect(store().connect(image.id, 'RGB', split().id, 'texture')).toBe(true);
    expect(previewPlan(split(), store().graph.nodes).order[3].inputs[0]).toMatchObject({ fill: 1, source: null });
  });

  it('does not use a larger source bound to a different channel when sizing a texture chain', () => {
    const large = { ...image, id: 'large', path: 'large.png', info: { ...image.info, width: 4096, height: 4096 } };
    const doc = projectFrom(store().graph, store().view);
    store().replace({ ...doc, nodes: [...doc.nodes, large] }, null);
    store().connect(image.id, 'A', combine().id, 'g');
    store().connect(large.id, 'B', combine().id, 'b');
    store().addUv('transform', position);
    const uv = store().active!;
    store().connect(combine().id, 'RGBA', uv, 'texture');
    store().connect(uv, 'RGBA', split().id, 'texture');
    store().setChannels(split().id, ['G']);
    store().connect(split().id, 'G', output().id, 'a');
    expect(extentFor(output(), store().graph.nodes, {})).toEqual([1200, 800]);
    expect(extentFor(split(), store().graph.nodes, {})).toEqual([1200, 800]);
    expect(extentFor(combine(), store().graph.nodes, {})).toEqual([4096, 4096]);
    expect(previewPlan(output(), store().graph.nodes).order.map((step) => step.inputs[0].source?.nodeId)).not.toContain('large');
    const wrap = () => previewPlan(output(), store().graph.nodes).repeat;
    expect(wrap().get(pathKey(image.path))).toEqual([true, true]);
    expect(wrap().has(pathKey(large.path))).toBe(false);
    store().patchUv(uv, { op: 'transform', clamp: true });
    expect(wrap().size).toBe(0);
  });
});

describe('spatial nodes', () => {
  beforeEach(() => {
    store().replace({ version: 1, nodes: [image], outputs: [], view: defaultViewport }, null);
    store().addOutput(position);
  });

  it('passes RGBA through a UV node and prepares each channel on the preview grid', () => {
    store().addUv('transform', position);
    const uv = store().graph.nodes.find((node): node is UvNode => node.kind === 'uv')!;
    expect(store().connect(image.id, 'RGBA', uv.id, 'texture')).toBe(true);
    expect(store().connect(uv.id, 'RGBA', output().id, 'rgba')).toBe(true);
    expect(Object.values(output().inputs).map((input) => input.source?.channel)).toEqual(['R', 'G', 'B', 'A']);
    expect(output().export.saveDir).toBe('D:/Textures/Packed');
    expect(extentFor(output(), store().graph.nodes, {})).toEqual([1200, 800]);
    const plan = previewPlan(output(), store().graph.nodes);
    expect(plan.order).toHaveLength(8);
    expect(plan.order[0].inputs[0].source?.nodeId).toBe(image.id);
    expect(plan.order[1].inputs[0].grid).toBe(true);
    expect(plan.order[1].parameter).toBe(1);
    expect(plan.order[1].seamless).toBe(true);

    store().patchUv(uv.id, { ...defaultTransform, percent: 50, rotation: 90, offsetX: 25, offsetY: -10, clamp: false });
    expect(previewPlan(output(), store().graph.nodes).order[1]).toMatchObject({ parameter: 0.5, toggle: false, transform: [0, 1, 0.25, -0.1] });
    store().undo();
    expect(previewPlan(output(), store().graph.nodes).order[1]).toMatchObject({ parameter: 1, toggle: false, transform: [1, 0, 0, 0] });
    store().patchUv(uv.id, { ...defaultTransform, offsetX: 100, offsetY: -100 });
    expect(previewPlan(output(), store().graph.nodes).order[1]).toMatchObject({ toggle: false, transform: [1, 0, 0, 0] });
    store().patchUv(uv.id, { ...defaultTransform, offsetX: 100, offsetY: -100, clamp: true });
    expect(previewPlan(output(), store().graph.nodes).order[1]).toMatchObject({ toggle: true, seamless: false, transform: [1, 0, 1, -1] });
    store().patchUv(uv.id, { op: 'transform', clamp: false, seamless: false });
    expect(previewPlan(output(), store().graph.nodes).order[1]).toMatchObject({ toggle: false, seamless: false, transform: [1, 0, 0, 0] });
  });

  it('accepts a scalar mask and rejects a cycle through UV and Multiply', () => {
    store().addShape(position);
    const circle = store().graph.nodes.find((node) => node.kind === 'shape')!;
    store().addUv('radial', position);
    const uv = store().graph.nodes.find((node) => node.kind === 'uv')!;
    store().addMath('multiply', position);
    const multiply = math('multiply');
    expect(store().connect(circle.id, 'Value', uv.id, 'texture')).toBe(true);
    expect(store().connect(uv.id, 'A', multiply.id, 'a')).toBe(true);
    expect(store().connect(multiply.id, 'Value', uv.id, 'texture')).toBe(false);
    expect(store().connect(uv.id, 'RGBA', multiply.id, 'b')).toBe(true);
    expect(math('multiply').inputs.b.source?.channel).toBe('R');
    expect(store().connect(multiply.id, 'Value', output().id, 'a')).toBe(true);
    const plan = previewPlan(output(), store().graph.nodes);
    expect(plan.order.map((step) => JSON.parse(step.key)[0])).toEqual([circle.id, uv.id, uv.id, multiply.id]);
    expect(plan.refs.get(JSON.stringify([circle.id, 'Value']))).toBe(2);
  });

  it('wraps just the angular axis when resampling a strip for radial coordinates', () => {
    store().addUv('radial', position);
    const uv = store().active!;
    store().connect(image.id, 'RGBA', uv, 'texture');
    store().connect(uv, 'RGBA', output().id, 'rgba');
    const wrap = () => previewPlan(output(), store().graph.nodes).repeat.get(pathKey(image.path));
    expect(wrap()).toEqual([true, false]);
    store().patchUv(uv, { op: 'radial', vertical: true });
    expect(wrap()).toEqual([false, true]);
  });

  it('records a softness drag as one edit and preserves the Boolean invert setting', () => {
    store().addShape(position);
    const circle = () => store().graph.nodes.find((node): node is ShapeNode => node.kind === 'shape')!;
    const gesture = Symbol();
    store().patchShape(circle().id, { softness: 10 }, gesture);
    store().patchShape(circle().id, { softness: 40 }, gesture);
    store().patchShape(circle().id, { softness: 75 }, gesture);
    expect(circle().softness).toBe(75);
    store().undo();
    expect(circle().softness).toBe(0);
    store().redo();
    expect(circle().softness).toBe(75);
    store().patchShape(circle().id, { invert: true });
    const project = projectFrom(store().graph, defaultViewport);
    expect(project.nodes.find((node) => node.kind === 'shape')).toMatchObject({ softness: 75, invert: true });
    expect(previewPlan(circle(), store().graph.nodes).order).toHaveLength(1);
  });

  it('keeps form-specific settings and wires while Shapes changes form', () => {
    store().addShape(position);
    const shape = () => store().graph.nodes.find((node): node is ShapeNode => node.kind === 'shape')!;
    const id = shape().id;
    store().connect(id, 'Value', output().id, 'a');
    store().patchShape(id, { sizeX: 50, sizeY: 125, corners: 36 });
    const circle = previewPlan(shape(), store().graph.nodes).order[0];
    expect(circle.mask).toEqual([0.5, 1.25, 0.75, expect.closeTo(2 * Math.PI / 36)]);
    expect(circle.maskBox).toBe(false);

    store().patchShape(id, { form: 'line', vertical: true, thickness: 20 });
    const line = previewPlan(shape(), store().graph.nodes).order[0];
    expect(line.mask).toEqual([0.1, 1.25, 0.75, circle.mask?.[3]]);
    expect(line.maskBox).toBe(true);
    store().patchShape(id, { sizeY: -10, corners: 2 });
    expect(shape().sizeY).toBe(125);
    expect(shape().corners).toBe(36);
    expect(output().inputs.a.source).toEqual({ nodeId: id, channel: 'Value' });
    store().undo();
    expect(shape()).toMatchObject({ form: 'circle', sizeX: 50, sizeY: 125, corners: 36 });
    store().redo();
    expect(shape()).toMatchObject({ form: 'line', vertical: true, thickness: 20 });
  });
});

describe('One Minus', () => {
  beforeEach(() => {
    store().replace({ version: 1, nodes: [image], outputs: [], view: defaultViewport }, null);
    store().addOutput(position);
    store().addOneMinus(position);
  });
  const invert = () => store().graph.nodes.find((node) => node.kind === 'oneMinus')!;
  const inputs = () => previewPlan(invert(), store().graph.nodes).order.map((step) => {
    const input = step.inputs[0];
    return [input.source?.channel ?? input.fill, input.invert];
  });

  it('keeps color components, preserves alpha by default, and persists the alpha switch', () => {
    expect(store().connect(image.id, 'RGBA', invert().id, 'texture')).toBe(true);
    expect(inputs()).toEqual([['R', true], ['G', true], ['B', true], ['A', false]]);
    store().setOneMinusAlpha(invert().id, true);
    expect(inputs()[3]).toEqual(['A', true]);
    store().undo();
    expect(invert().invertAlpha).toBe(false);
    store().redo();
    expect(store().connect(invert().id, 'RGBA', output().id, 'rgba')).toBe(true);
    const graph = JSON.parse(JSON.stringify(projectFrom(store().graph, defaultViewport)));
    store().replace(graph, 'Inverted.cpk');
    expect(invert().invertAlpha).toBe(true);
    expect(output().inputs.a.source).toEqual({ nodeId: invert().id, channel: 'A' });
    expect(extentFor(output(), store().graph.nodes, {})).toEqual([1200, 800]);
  });

  it('wires RGB from the original pin and inverts a single mask on every output socket', () => {
    expect(store().connect(image.id, 'RGB', invert().id, 'texture')).toBe(true);
    expect(invert().inputs.texture.source?.channel).toBe('RGB');
    expect(inputs()).toEqual([['R', true], ['G', true], ['B', true], [1, false]]);
    expect(store().connect(image.id, 'A', invert().id, 'texture')).toBe(true);
    expect(inputs()).toEqual(Array(4).fill(['A', true]));
    store().addMath('power', position);
    expect(store().connect(invert().id, 'R', math('power').id, 'a')).toBe(true);
    expect(store().connect(math('power').id, 'Value', invert().id, 'texture')).toBe(false);
    store().remove([], [edgeKey(math('power').id, 'a')]);
    expect(store().connect(math('power').id, 'Value', invert().id, 'texture')).toBe(true);
    expect(previewPlan(invert(), store().graph.nodes).order.at(-1)?.inputs[0]).toMatchObject({
      source: { channel: 'Value' }, invert: true,
    });
  });
});

describe('Posterize', () => {
  beforeEach(() => {
    store().replace({ version: 1, nodes: [image], outputs: [], view: defaultViewport }, null);
    store().addOutput(position);
    store().addPosterize(position);
  });

  it('quantizes each linked RGBA channel and supports a single alpha mask', () => {
    const node = store().graph.nodes.find((node) => node.kind === 'posterize')!;
    expect(store().previewId).toBe(node.id);
    expect(store().connect(image.id, 'RGBA', node.id, 'texture')).toBe(true);
    expect(store().connect(node.id, 'RGBA', output().id, 'rgba')).toBe(true);
    const plan = () => previewPlan(output(), store().graph.nodes);
    expect(plan().order.map((step) => step.inputs[0].source?.channel)).toEqual(['R', 'G', 'B', 'A']);
    expect(plan().order.every((step) => step.parameter === 6 && !step.inputs[0].grid)).toBe(true);
    expect(extentFor(output(), store().graph.nodes, {})).toEqual([1200, 800]);
    expect(output().export.saveDir).toBe('D:/Textures/Packed');
    expect(store().connect(image.id, 'A', node.id, 'texture')).toBe(true);
    expect(plan().order.map((step) => step.inputs[0].source?.channel)).toEqual(['A', 'A', 'A', 'A']);
  });

  it('records one undo for the Levels drag and rejects invalid settings', () => {
    const poster = () => store().graph.nodes.find((node): node is PosterizeNode => node.kind === 'posterize')!;
    const gesture = Symbol();
    const before = store().past.length;
    for (const levels of [5, 4, 3]) store().patchPosterize(poster().id, levels, gesture);
    expect(store().past).toHaveLength(before + 1);
    expect(poster().levels).toBe(3);
    store().patchPosterize(poster().id, 1);
    store().patchPosterize(poster().id, 3.5);
    expect(poster().levels).toBe(3);
    store().undo();
    expect(poster().levels).toBe(6);
    store().redo();
    expect(projectFrom(store().graph, defaultViewport).nodes).toContainEqual(poster());
  });
});


