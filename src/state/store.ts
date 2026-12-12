import { create } from 'zustand';
import {
  channelInputs, channelPorts, channels, defaultRadial, defaultShape, defaultTransform, defaultViewport, directory, edgeKey,
  freshInput, hasInputs, inputPorts, isBundle, join, mathFill, outputFill, outputPorts, pathKey, polygonCorners, portInput,
  posterizeLevels, radialTwistMax, shapeAxisMax, shapeForms, takesTexture, upstream,
} from './model';
import type {
  Asset, Channel, Graph, ImageNode, Input, InputNode, MathNode, MathOp, Node, OutputNode, OutputPort, Port, Position, Project,
  ShapeSettings, SourceSocket, TargetPort, UvEdit, UvNode, UvOp, UvSettings, ViewMode, Viewport,
} from './model';

interface History { past: Graph[]; future: Graph[] }

interface Editor extends History {
  graph: Graph;
  saved: Graph;
  assets: Record<string, Asset>;
  path: string | null;
  generation: number;
  view: Viewport;
  selected: string[];
  edges: string[];
  active: string | null;
  exportId: string | null;
  defaultSaveDir: string;
  previewId: string | null;
  pinned: string | null;
  mode: ViewMode;
  newProject: () => void;
  replace: (project: Project, path: string | null) => void;
  markSaved: (graph: Graph, path: string) => void;
  setView: (view: Viewport) => void;
  select: (nodes: string[], edges?: string[]) => void;
  togglePreviewPin: (id?: string) => void;
  setMode: (mode: ViewMode) => void;
  setDefaultSaveDir: (folder: string) => void;
  putAsset: (path: string, asset: Asset) => void;
  addImages: (paths: { path: string; asset: Asset }[], position?: Position) => void;
  addLibraryNode: (path: string, position: Position) => void;
  addOutput: (position: Position) => void;
  addMath: (op: MathOp, position: Position) => void;
  addUv: (op: UvOp, position: Position) => void;
  addShape: (position: Position) => void;
  addPosterize: (position: Position) => void;
  addOneMinus: (position: Position) => void;
  addSplit: (position: Position) => void;
  addCombine: (position: Position) => void;
  setChannels: (id: string, enabled: readonly Channel[]) => void;
  setOneMinusAlpha: (id: string, value: boolean) => void;
  patchPosterize: (id: string, levels: number, gesture?: symbol) => void;
  patchUv: (id: string, change: UvEdit, gesture?: symbol) => void;
  patchShape: (id: string, patch: Partial<ShapeSettings>, gesture?: symbol) => void;
  move: (positions: Map<string, Position>) => void;
  connect: (source: string, socket: SourceSocket, target: string, port: TargetPort) => boolean;
  patchInput: (target: string, port: Port, patch: Partial<Input>, gesture?: symbol) => void;
  patchOutput: (id: string, change: (previous: OutputNode) => OutputNode) => void;
  relink: (id: string, path: string, asset: Asset) => void;
  remove: (nodes: string[], edges: string[]) => void;
  undo: () => void;
  redo: () => void;
}

const LIMIT = 150;

function makeOutput(position: Position, name: string, saveDir: string): OutputNode {
  return {
    id: crypto.randomUUID(), kind: 'output', name, position,
    inputs: channelInputs(),
    export: { format: 'png', size: 'source', bitDepth: 8, jpgQuality: 95, straightAlpha: true,
      saveDir, alsoCopy: false, copyDir: '' },
  };
}

function starterGraph(saveDir: string): Graph {
  return { nodes: [makeOutput({ x: 240, y: 120 }, 'Packed', saveDir)], library: [] };
}

function exportTarget(nodes: Node[], active: string | null, retained?: string | null) {
  const outputs = nodes.filter((node) => node.kind === 'output');
  return outputs.find((node) => node.id === active)?.id
    ?? outputs.find((node) => node.id === retained)?.id
    ?? outputs[0]?.id ?? null;
}

function previewTarget(nodes: Node[], active: string | null, retained: string | null = null) {
  if (nodes.some((node) => node.id === active)) return active;
  if (nodes.some((node) => node.id === retained)) return retained;
  return nodes.find((node) => node.kind === 'output')?.id ?? nodes[0]?.id ?? null;
}

function projectState(graph: Graph, path: string | null, view: Viewport, generation: number) {
  const active = graph.nodes.find((node) => node.kind === 'output')?.id ?? graph.nodes[0]?.id ?? null;
  return {
    graph, saved: graph, path, generation, view, past: [], future: [], assets: {},
    selected: active ? [active] : [], active, edges: [], previewId: previewTarget(graph.nodes, active),
    exportId: exportTarget(graph.nodes, active), pinned: null, mode: 'RGBA' as const,
  };
}

function withInput(node: InputNode, port: Port, input: Input): InputNode {
  return { ...node, inputs: { ...node.inputs, [port]: input } } as InputNode;
}

function disconnectInputs(node: InputNode, matches: (port: Port, source: NonNullable<Input['source']>) => boolean) {
  return inputPorts(node).reduce((next, port) => {
    const input = portInput(next, port);
    return input.source && matches(port, input.source)
      ? withInput(next, port, { ...input, source: null, invert: false }) : next;
  }, node);
}

function withDefaultFolders(graph: Graph): Graph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (node.kind !== 'output' || node.export.saveDir) return node;
    const source = upstream(graph.nodes, outputPorts.map((port) => node.inputs[port]))[0];
    if (!source) return node;
    changed = true;
    return { ...node, export: { ...node.export, saveDir: join(directory(source.path), 'Packed') } };
  });
  return changed ? { ...graph, nodes } : graph;
}

export function canConnect(nodes: Node[], sourceId: string, socket: SourceSocket, targetId: string, port: TargetPort) {
  const source = nodes.find((node) => node.id === sourceId);
  const target = nodes.find((node) => node.id === targetId);
  if (!source || !target || !hasInputs(target) || source.kind === 'output' || source === target) return false;
  const packed = target.kind === 'output' || target.kind === 'combine';
  if (port === 'rgba') {
    if (!packed || !isBundle(socket)) return false;
    if (socket === 'RGB' && channelPorts(target).every((input) => input === 'a')) return false;
  } else if (!inputPorts(target).includes(port)) return false;
  if (socket === 'RGB' && (source.kind !== 'image' || (packed && port === 'a'))) return false;
  if (source.kind === 'combine') {
    if (socket !== 'RGBA') return false;
  } else if (source.kind === 'split') {
    if (!source.channels.some((channel) => channel === socket)) return false;
  } else if (source.kind === 'image' || takesTexture(source)) {
    if (!isBundle(socket) && !channels.some((channel) => channel === socket)) return false;
  } else if (socket !== 'Value') return false;
  if (!hasInputs(source)) return true;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const stack = [sourceId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === targetId) return false;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (!node || !hasInputs(node)) continue;
    for (const input of inputPorts(node)) {
      const parent = portInput(node, input).source?.nodeId;
      if (parent) stack.push(parent);
    }
  }
  return true;
}

function keptSelection(state: Editor, graph: Graph, select?: string) {
  const ids = new Set(graph.nodes.map((node) => node.id));
  const selected = select ? [select] : state.selected.filter((id) => ids.has(id));
  const active = state.active && selected.includes(state.active) ? state.active : selected.at(-1) ?? null;
  const liveEdges = new Set(graph.nodes.flatMap((node) => !hasInputs(node) ? [] :
    inputPorts(node).filter((port) => portInput(node, port).source).map((port) => edgeKey(node.id, port))));
  return {
    selected, active, previewId: previewTarget(graph.nodes, active, state.previewId),
    exportId: exportTarget(graph.nodes, active, state.exportId),
    pinned: state.pinned && ids.has(state.pinned) ? state.pinned : null,
    edges: select ? [] : state.edges.filter((edge) => liveEdges.has(edge)),
  };
}

function keptAssets(state: Editor, graph: Graph, assets = state.assets) {
  if (state.graph.library === graph.library) return assets;
  const paths = new Set(graph.library.map(pathKey));
  const entries = Object.entries(assets);
  const kept = entries.filter(([key]) => paths.has(key));
  return kept.length === entries.length ? assets : Object.fromEntries(kept);
}

export const useEditor = create<Editor>((set, get) => {
  let lastGesture: { token: symbol; graph: Graph } | undefined;
  const commit = (graph: Graph, select?: string, assets?: Editor['assets'], gesture?: symbol) => {
    const state = get();
    if (graph === state.graph) return;
    const continuing = gesture !== undefined && gesture === lastGesture?.token && state.graph === lastGesture.graph;
    lastGesture = gesture === undefined ? undefined : { token: gesture, graph };
    const past = continuing ? state.past : [...state.past, state.graph].slice(-LIMIT);
    set({ graph, assets: keptAssets(state, graph, assets), past, future: [], ...keptSelection(state, graph, select) });
  };
  const id = () => crypto.randomUUID();
  const addNode = (node: Node) => {
    const { graph } = get();
    commit({ ...graph, nodes: [...graph.nodes, node] }, node.id);
  };

  return {
    ...projectState(starterGraph(''), null, defaultViewport, 0),
    defaultSaveDir: '',
    setDefaultSaveDir: (defaultSaveDir) => set({ defaultSaveDir }),
    newProject: () => set(projectState(starterGraph(get().defaultSaveDir), null, defaultViewport, get().generation + 1)),
    replace: (project, path) => {
      const nodes = [...project.nodes, ...project.outputs];
      const library = [...new Map([...(project.library ?? []), ...project.nodes.filter((n) => n.kind === 'image').map((n) => n.path)]
        .map((path) => [pathKey(path), path])).values()];
      set(projectState({ nodes, library }, path, project.view, get().generation + 1));
    },
    markSaved: (graph, path) => set({ saved: graph, path }),
    setView: (view) => set({ view }),
    select: (selected, edges) => set((state) => {
      const active = selected.at(-1) ?? null;
      return { selected, edges: edges ?? state.edges, active, previewId: previewTarget(state.graph.nodes, active, state.previewId),
        exportId: exportTarget(state.graph.nodes, active, state.exportId) };
    }),
    togglePreviewPin: (id) => set((state) => {
      const target = id ?? state.pinned ?? state.previewId;
      if (!target || !state.graph.nodes.some((node) => node.id === target)) return state;
      return target === state.pinned
        ? { pinned: null, previewId: previewTarget(state.graph.nodes, state.active, state.previewId ?? target) }
        : { pinned: target };
    }),
    setMode: (mode) => set({ mode }),
    putAsset: (path, asset) => set((state) => {
      const key = pathKey(path);
      if (!state.graph.library.some((item) => pathKey(item) === key)) return state;
      return { assets: { ...state.assets, [key]: asset } };
    }),
    addImages: (paths, position) => {
      const { graph, assets } = get();
      const library = new Map(graph.library.map((path) => [pathKey(path), path]));
      const additions: ImageNode[] = [];
      const next = { ...assets };
      for (const { path, asset } of paths) {
        if (!asset.info) continue;
        const key = pathKey(path);
        if (!library.has(key)) library.set(key, path);
        next[key] = asset;
        if (!position) continue;
        const offset = additions.length * 24;
        additions.push({ id: id(), kind: 'image', path, info: asset.info,
          position: { x: position.x + offset, y: position.y + offset } });
      }
      if (additions.length || library.size !== graph.library.length) {
        commit({ library: [...library.values()], nodes: [...graph.nodes, ...additions] }, additions.at(-1)?.id, next);
      } else {
        set({ assets: next });
      }
    },
    addLibraryNode: (path, position) => {
      const asset = get().assets[pathKey(path)];
      const { graph } = get();
      const previous = graph.nodes.find((node) => node.kind === 'image' && pathKey(path) === pathKey(node.path));
      const info = asset?.info ?? (previous?.kind === 'image' ? previous.info : undefined);
      if (!info) return;
      const image: ImageNode = { id: id(), kind: 'image', path, position, info };
      commit({ ...graph, nodes: [...graph.nodes, image] }, image.id);
    },
    addOutput: (position) => {
      const { graph } = get();
      const base = 'Packed';
      const names = new Set(graph.nodes.flatMap((node) => node.kind === 'output' ? [node.name.toLowerCase()] : []));
      let name = base;
      let suffix = 2;
      while (names.has(name.toLowerCase())) name = base + '_' + suffix++;
      const output = makeOutput(position, name, get().defaultSaveDir);
      commit({ ...graph, nodes: [...graph.nodes, output] }, output.id);
    },
    addMath: (op, position) => {
      const node: MathNode = { id: id(), kind: 'math', op, position,
        inputs: { a: freshInput(mathFill(op, 'a')), b: freshInput(mathFill(op, 'b')), ...(op === 'lerp' ? { alpha: freshInput(mathFill(op, 'alpha')) } : {}) } };
      addNode(node);
    },
    addUv: (op, position) => {
      const settings: UvSettings = op === 'radial' ? { ...defaultRadial } : { ...defaultTransform };
      const node: UvNode = { id: id(), kind: 'uv', position, settings, inputs: { texture: freshInput(0) } };
      addNode(node);
    },
    addShape: (position) => addNode({ id: id(), kind: 'shape', position, ...defaultShape }),
    addPosterize: (position) => addNode({
      id: id(), kind: 'posterize', position, levels: posterizeLevels.initial, inputs: { texture: freshInput(0) },
    }),
    addOneMinus: (position) => addNode({
      id: id(), kind: 'oneMinus', position, invertAlpha: false, inputs: { texture: freshInput(0) },
    }),
    addSplit: (position) => addNode({
      id: id(), kind: 'split', position, inputs: { texture: freshInput(0) }, channels: [...channels],
    }),
    addCombine: (position) => addNode({
      id: id(), kind: 'combine', position, inputs: channelInputs(), channels: [...channels],
    }),
    setChannels: (id, enabled) => {
      const { graph } = get();
      const target = graph.nodes.find((node) => node.id === id);
      if (target?.kind !== 'split' && target?.kind !== 'combine') return;
      const selected = channels.filter((channel) => enabled.includes(channel));
      if (!selected.length || selected.join('') === target.channels.join('')) return;
      const nodes = graph.nodes.map((node): Node => {
        if (node.id === id && (node.kind === 'split' || node.kind === 'combine')) {
          if (node.kind === 'split') return { ...node, channels: selected };
          const inputs = { ...node.inputs };
          outputPorts.forEach((port, index) => {
            if (!selected.includes(channels[index])) inputs[port] = freshInput(outputFill(port));
          });
          return { ...node, channels: selected, inputs };
        }
        if (target.kind !== 'split' || !hasInputs(node)) return node;
        // All links on a hidden pin leave and return with the same undo step.
        return disconnectInputs(node, (_port, source) =>
          source.nodeId === id && !selected.some((channel) => channel === source.channel));
      });
      commit({ ...graph, nodes });
    },
    setOneMinusAlpha: (id, value) => {
      const { graph } = get();
      const nodes = graph.nodes.map((node) => node.id === id && node.kind === 'oneMinus' && node.invertAlpha !== value
        ? { ...node, invertAlpha: value } : node);
      if (nodes.some((node, i) => node !== graph.nodes[i])) commit({ ...graph, nodes });
    },
    patchPosterize: (id, levels, gesture) => {
      if (!Number.isInteger(levels) || levels < posterizeLevels.min || levels > posterizeLevels.max) return;
      const { graph } = get();
      const nodes = graph.nodes.map((node) =>
        node.id === id && node.kind === 'posterize' && node.levels !== levels ? { ...node, levels } : node);
      if (nodes.some((node, i) => node !== graph.nodes[i])) commit({ ...graph, nodes }, undefined, undefined, gesture);
    },
    patchUv: (id, change, gesture) => {
      const { graph } = get();
      const nodes = graph.nodes.map((node) => {
        if (node.id !== id || node.kind !== 'uv' || node.settings.op !== change.op) return node;
        if (Object.entries(change).every(([key, value]) => Reflect.get(node.settings, key) === value)) return node;
        const settings = { ...node.settings, ...change } as UvSettings;
        if (settings.op === 'radial' && !(settings.twist >= defaultRadial.twist && settings.twist <= radialTwistMax)) return node;
        if (settings.op === 'transform' && (
          !(settings.percent >= 1 && settings.percent <= 1000) || !Number.isFinite(Math.fround(settings.rotation)) ||
          !(Math.abs(settings.offsetX) <= 1000 && Math.abs(settings.offsetY) <= 1000)
        )) return node;
        return { ...node, settings };
      });
      if (nodes.some((node, i) => node !== graph.nodes[i])) commit({ ...graph, nodes }, undefined, undefined, gesture);
    },
    patchShape: (id, patch, gesture) => {
      const { graph } = get();
      const nodes = graph.nodes.map((node) => {
        if (node.id !== id || node.kind !== 'shape') return node;
        if (Object.entries(patch).every(([key, value]) => node[key as keyof ShapeSettings] === value)) return node;
        const next = { ...node, ...patch };
        const { corners, form, size, sizeX, sizeY, softness, thickness } = next;
        const validCorners = corners === 0 ||
          (Number.isInteger(corners) && corners >= polygonCorners.min && corners <= polygonCorners.max);
        const percentages = [size, softness, thickness].every((value) => value >= 0 && value <= 100);
        const axes = [sizeX, sizeY].every((value) => value >= 0 && value <= shapeAxisMax);
        return Object.hasOwn(shapeForms, form) && percentages && axes && validCorners ? next : node;
      });
      if (nodes.some((node, i) => node !== graph.nodes[i])) commit({ ...graph, nodes }, undefined, undefined, gesture);
    },
    move: (positions) => {
      const { graph } = get();
      let changed = false;
      const nodes = graph.nodes.map((node) => {
        const position = positions.get(node.id);
        if (!position || (position.x === node.position.x && position.y === node.position.y)) return node;
        changed = true;
        return { ...node, position };
      });
      if (changed) commit({ ...graph, nodes });
    },
    connect: (source, socket, target, port) => {
      const { graph } = get();
      if (!canConnect(graph.nodes, source, socket, target, port)) return false;
      const nodes = graph.nodes.map((node) => {
        if (node.id !== target || !hasInputs(node)) return node;
        if ((node.kind === 'output' || node.kind === 'combine') && port === 'rgba') {
          return channelPorts(node).reduce<InputNode>((next, input) => {
            if (socket === 'RGB' && input === 'a') return next;
            const previous = portInput(next, input);
            const channel = channels[outputPorts.indexOf(input)];
            if (previous.source?.nodeId === source && previous.source.channel === channel) return next;
            return withInput(next, input, { ...previous, source: { nodeId: source, channel } });
          }, node);
        }
        if (port === 'rgba') return node;
        const bundled = isBundle(socket);
        const channel = bundled && node.kind === 'math' ? 'R' :
          bundled && (node.kind === 'output' || node.kind === 'combine') ? channels[outputPorts.indexOf(port as OutputPort)] : socket;
        const previous = portInput(node, port);
        if (previous.source?.nodeId === source && previous.source.channel === channel) return node;
        return withInput(node, port, { ...previous, source: { nodeId: source, channel } });
      });
      if (nodes.some((node, i) => node !== graph.nodes[i])) commit(withDefaultFolders({ ...graph, nodes }));
      return true;
    },
    patchInput: (target, port, patch, gesture) => {
      const { graph } = get();
      const nodes = graph.nodes.map((node) => {
        if (node.id !== target || !hasInputs(node) || takesTexture(node) || !inputPorts(node).includes(port)) return node;
        const previous = portInput(node, port);
        const next = { ...previous, ...patch };
        if (!Number.isFinite(next.fill) || Math.abs(next.fill) > 3.402823466e38 ||
          ((node.kind === 'output' || node.kind === 'combine') && (next.fill < 0 || next.fill > 1))) return node;
        if (next.fill === previous.fill && next.invert === previous.invert && next.source === previous.source) return node;
        return withInput(node, port, next);
      });
      if (nodes.some((node, i) => node !== graph.nodes[i])) commit({ ...graph, nodes }, undefined, undefined, gesture);
    },
    patchOutput: (id, change) => {
      const { graph } = get();
      const nodes = graph.nodes.map((node) => node.id === id && node.kind === 'output' ? change(node) : node);
      if (nodes.some((node, i) => node !== graph.nodes[i])) commit({ ...graph, nodes });
    },
    relink: (id, path, asset) => {
      if (!asset.info) return;
      const { graph, assets } = get();
      const previous = graph.nodes.find((node) => node.id === id && node.kind === 'image');
      if (!previous || previous.kind !== 'image') return;
      const old = pathKey(previous.path);
      const nodes = graph.nodes.map((node) => node.kind === 'image' && pathKey(node.path) === old ?
        { ...node, path, info: asset.info!, missing: false } : node);
      const library = [...new Map(graph.library.map((item) => pathKey(item) === old ? path : item)
        .concat(path).map((item) => [pathKey(item), item])).values()];
      commit(withDefaultFolders({ nodes, library }), undefined, { ...assets, [pathKey(path)]: asset });
    },
    remove: (ids, edges) => {
      if (!ids.length && !edges.length) return;
      const { graph } = get();
      const doomed = new Set(ids);
      const cut = new Set(edges);
      const nodes = graph.nodes.filter((node) => !doomed.has(node.id)).map((node) => {
        if (!hasInputs(node)) return node;
        return disconnectInputs(node, (port, source) => doomed.has(source.nodeId) || cut.has(edgeKey(node.id, port)));
      });
      if (nodes.length !== graph.nodes.length || nodes.some((node, i) => node !== graph.nodes[i])) commit({ ...graph, nodes });
    },
    undo: () => {
      const state = get();
      const graph = state.past.at(-1);
      if (graph) set({ graph, assets: keptAssets(state, graph), past: state.past.slice(0, -1), future: [state.graph, ...state.future], ...keptSelection(state, graph) });
    },
    redo: () => {
      const state = get();
      const graph = state.future[0];
      if (graph) set({ graph, assets: keptAssets(state, graph), past: [...state.past, state.graph], future: state.future.slice(1), ...keptSelection(state, graph) });
    },
  };
});
