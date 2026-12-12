import { beforeEach, describe, expect, it } from 'vitest';
import { defaultViewport, edgeKey } from '../state/model';
import type { ImageNode, OutputNode } from '../state/model';
import { defaultGraphKeys, heldGraphKey, heldNodeKey, normalizeGraphKeys } from '../state/graphKeys';
import { useEditor } from '../state/store';
import { channelCurve, collectCuts, visibleWire } from './wireGeometry';
import { dragCommand } from './useWireGestures';
import { edgesAtPin } from './wirePins';

const graphView = { left: -250, top: -80, right: 250, bottom: 160 };
const position = { x: 40, y: 80 };
const image: ImageNode = {
  id: 'source', kind: 'image', path: 'example.png', position,
  info: { width: 16, height: 16, bitDepth: 8, layout: 'RGBA', format: 'PNG' },
};
const editor = useEditor.getState;
const output = () => editor().graph.nodes.find((node): node is OutputNode => node.kind === 'output')!;

describe('wire cutting', () => {
  it('cuts the backtracking part of a reverse-facing cubic at different zooms and counts it once', () => {
    const curve = channelCurve({ x: 0, y: 0 }, { x: -100, y: 0 });
    for (const zoom of [0.25, 1, 2]) {
      const rendered = curve.map(({ x, y }) => ({ x: x * zoom + 12, y: y * zoom + 12 }));
      const wire = visibleWire('backtracking', [rendered[0], rendered[1], rendered[2], rendered[3]])!;
      const above = { x: 5 * zoom + 12, y: 9 };
      const below = { x: above.x, y: 15 };
      const hits = new Set<string>();
      collectCuts(hits, [wire], above, below, graphView);
      collectCuts(hits, [wire], below, above, graphView);
      expect([...hits]).toEqual(['backtracking']);
    }
  });

  it('clips the stroke to the canvas and keeps nearby untouched wires', () => {
    const view = { left: 0, top: 0, right: 200, bottom: 100 };
    const crossed = visibleWire('inside', channelCurve({ x: 10, y: 20 }, { x: 180, y: 20 }))!;
    const outside = visibleWire('outside', channelCurve({ x: 10, y: -15 }, { x: 180, y: -15 }))!;
    const nearby = visibleWire('nearby', channelCurve({ x: 10, y: 32 }, { x: 180, y: 32 }))!;
    const hits = new Set<string>();
    collectCuts(hits, [crossed, outside, nearby], { x: 80, y: -20 }, { x: 80, y: 28 }, view);
    expect([...hits]).toEqual(['inside']);
  });
});

describe('pin edits and cut undo', () => {
  beforeEach(() => {
    editor().replace({ version: 1, nodes: [image], outputs: [], view: defaultViewport }, null);
    editor().addOutput(position);
    editor().connect(image.id, 'RGBA', output().id, 'rgba');
  });

  it('detaches an input or all wires from a precise output pin', () => {
    editor().addMath('multiply', position);
    const math = editor().graph.nodes.find((node) => node.kind === 'math')!;
    editor().connect(image.id, 'R', math.id, 'a');
    const ids = edgesAtPin(editor().graph.nodes, { nodeId: image.id, socket: 'R', direction: 'source' });
    expect(ids).toEqual([edgeKey(output().id, 'r'), edgeKey(math.id, 'a')]);
    editor().remove([], ids);
    expect(output().inputs.r.source).toBeNull();
    expect(output().inputs.g.source?.channel).toBe('G');
    editor().undo();
    expect(output().inputs.r.source?.channel).toBe('R');
    const green = edgesAtPin(editor().graph.nodes, { nodeId: output().id, socket: 'g', direction: 'target' });
    expect(green).toEqual([edgeKey(output().id, 'g')]);
  });

  it('commits two crossed wires as one reversible cut', () => {
    const target = output();
    const wires = (['r', 'g'] as const).map((port, i) => visibleWire(edgeKey(target.id, port),
      channelCurve({ x: 0, y: 20 + i * 15 }, { x: 100, y: 20 + i * 15 }))!);
    const hits = new Set<string>();
    collectCuts(hits, wires, { x: 50, y: 8 }, { x: 50, y: 45 }, graphView);
    expect(hits.size).toBe(2);
    const history = editor().past.length;
    expect(output().inputs.r.source).not.toBeNull();
    editor().remove([], [...hits]);
    expect(editor().past).toHaveLength(history + 1);
    expect(output().inputs.r.source).toBeNull();
    expect(output().inputs.g.source).toBeNull();
    expect(output().inputs.b.source?.channel).toBe('B');
    editor().undo();
    expect(output().inputs.r.source?.channel).toBe('R');
    expect(output().inputs.g.source?.channel).toBe('G');
  });
});

it('uses defaults for old settings, keeps distinct custom keys, and respects modifiers', () => {
  const clean = { altKey: false, shiftKey: false, ctrlKey: false, metaKey: false };
  expect(normalizeGraphKeys(undefined)).toEqual(defaultGraphKeys);
  expect(normalizeGraphKeys({ disconnect: 'Shift', cut: 'KeyC' })).toMatchObject({ disconnect: 'Shift', cut: 'KeyC' });
  expect(normalizeGraphKeys({ disconnect: 'KeyT', cut: 'KeyT' })).toMatchObject({ disconnect: 'KeyT', cut: 'Alt' });
  expect(normalizeGraphKeys({ disconnect: 'KeyF', cut: 'Space' })).toEqual(defaultGraphKeys);
  expect(heldGraphKey('KeyT', new Set(['KeyT']), clean)).toBe(true);
  expect(heldGraphKey('KeyT', new Set(['KeyT']), { ...clean, ctrlKey: true })).toBe(false);
  expect(heldGraphKey('Alt', new Set(), { ...clean, altKey: true })).toBe(true);
  expect(heldGraphKey('Alt', new Set(), { ...clean, altKey: true, ctrlKey: true })).toBe(false);
});

it('allows a shared T shortcut while a drag can only commit the knife', () => {
  const clean = { altKey: false, shiftKey: false, ctrlKey: false, metaKey: false };
  const expected = { multiply: 'KeyG', add: 'KeyA', power: 'KeyE', lerp: 'KeyX', subtract: 'KeyR',
    divide: 'KeyD', shape: 'KeyQ', transform: 'KeyT', output: 'KeyW', image: 'KeyZ', posterize: 'KeyS', radial: 'KeyC', oneMinus: 'KeyO',
    split: 'KeyB', combine: 'KeyV' };
  expect(defaultGraphKeys.create).toEqual(expected);
  for (const [command, key] of Object.entries(expected)) {
    expect(heldNodeKey(defaultGraphKeys, new Set([key]), clean)).toBe(command);
  }
  expect(dragCommand(false, true, 'transform')).toBe('transform');
  expect(dragCommand(true, true, 'transform')).toBe('cut');
  expect(dragCommand(true, false, 'multiply')).toBeUndefined();
  expect(dragCommand(false, true, undefined)).toBeUndefined();
  const custom = normalizeGraphKeys({ cut: 'KeyT', create: { multiply: 'KeyV', circle: '' } });
  expect(custom.create.combine).toBe('');
  expect(normalizeGraphKeys({ create: { oneMinus: 'KeyB' } }).create).toMatchObject({ split: '', oneMinus: 'KeyB' });
  expect(heldNodeKey(custom, new Set(['KeyV']), clean)).toBe('multiply');
  expect(heldNodeKey(custom, new Set(['KeyQ']), clean)).toBeUndefined();
  expect(heldNodeKey(custom, new Set(['KeyV']), { ...clean, ctrlKey: true })).toBeUndefined();
  expect(normalizeGraphKeys({ create: { circle: 'KeyH' } }).create.shape).toBe('KeyH');
  expect(normalizeGraphKeys({ create: { circle: 'KeyH', shape: '' } }).create.shape).toBe('');
});
