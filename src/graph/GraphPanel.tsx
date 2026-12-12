import { ReactFlow, SelectionMode, useReactFlow } from '@xyflow/react';
import type { Connection, EdgeChange, NodeChange, OnConnectEnd } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { basename, edgeKey, hasInputs, inputPorts, portInput, takesTexture } from '../state/model';
import type { Position, SourceSocket, TargetPort } from '../state/model';
import { graphKeyLabel } from '../state/graphKeys';
import type { GraphKeys } from '../state/graphKeys';
import { nodeChoices } from '../state/nodeCatalog';
import type { NodeAction } from '../state/nodeCatalog';
import { NodeIcon } from './NodeIcon';
import { Icon } from '../components/Icon';
import { canConnect, useEditor } from '../state/store';
import { ChannelEdge } from './ChannelEdge';
import type { Wire } from './ChannelEdge';
import { ImageNode } from './ImageNode';
import { MathNode } from './MathNode';
import { OutputNode } from './OutputNode';
import { CombineNode, SplitNode } from './ChannelNodes';
import { OneMinusNode, PosterizeNode, ShapesNode, UvNode } from './SpatialNodes';
import { NodeActions } from './types';
import type { GraphFlowNode } from './types';
import { useWireGestures } from './useWireGestures';
import { edgesAtPin } from './wirePins';
import { clipboardImage } from './clipboard';

// React Flow reserves the type "output" for its built-in card styling.
const nodeTypes = {
  image: ImageNode, 'packed-output': OutputNode, split: SplitNode, combine: CombineNode,
  math: MathNode, uv: UvNode, shape: ShapesNode, posterize: PosterizeNode, oneMinus: OneMinusNode,
};
const edgeTypes = { channel: ChannelEdge };
const asConnection = (connection: Connection) => ({
  source: connection.source, socket: connection.sourceHandle as SourceSocket,
  target: connection.target, port: connection.targetHandle as TargetPort,
});

export function GraphPanel({ externalDrag, graphKeys, onSettings, onImport, onPasteImage, onRelink, onNew, onOpen, onSave, onSaveCopy, onDemo }: {
  externalDrag: boolean; onImport: (position: Position) => void; onRelink: (id: string) => void;
  onNew: () => void; onOpen: () => void; onSave: () => void; onSaveCopy: () => void; onDemo?: () => void;
  graphKeys: GraphKeys; onSettings: () => void;
  onPasteImage: (file: File | null, position: Position) => void;
}) {
  const flow = useReactFlow<GraphFlowNode, Wire>();
  const graph = useEditor((state) => state.graph);
  const title = useEditor((state) => state.path);
  const generation = useEditor((state) => state.generation);
  const dirty = useEditor((state) => state.graph !== state.saved);
  const viewport = useEditor((state) => state.view);
  const selected = useEditor((state) => state.selected);
  const selectedEdges = useEditor((state) => state.edges);
  const [live, setLive] = useState<Map<string, Position>>(new Map());
  const livePositions = useRef(new Map<string, Position>());
  const [menu, setMenu] = useState<Position | null>(null);
  const [query, setQuery] = useState('');
  const [choice, setChoice] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  const cursor = useRef<Position | null>(null);
  const freshProject = !title && !dirty && !graph.library.length && graph.nodes.length === 1 && graph.nodes[0].kind === 'output';
  const search = query.trim().toLowerCase();
  const matches = nodeChoices.filter((node) =>
    node.label.toLowerCase().includes(search) || ('keywords' in node && node.keywords.includes(search)));

  const nodes = useMemo(() => graph.nodes.map((node) => ({
    id: node.id, type: node.kind === 'output' ? 'packed-output' : node.kind, position: live.get(node.id) ?? node.position,
    data: { node }, selected: selected.includes(node.id),
  })) as GraphFlowNode[], [graph.nodes, live, selected]);
  const edges = useMemo(() => {
    const combined = new Set(graph.nodes.filter((node) => node.kind === 'combine').map((node) => node.id));
    return graph.nodes.flatMap((node): Wire[] => {
      if (!hasInputs(node)) return [];
      return inputPorts(node).flatMap((port) => {
        const source = portInput(node, port).source;
        if (!source) return [];
        const id = edgeKey(node.id, port);
        const packed = node.kind === 'output' || node.kind === 'combine';
        return [{
          id, type: 'channel', source: source.nodeId, sourceHandle: combined.has(source.nodeId) ? 'RGBA' : source.channel,
          target: node.id, targetHandle: port, selected: selectedEdges.includes(id),
          data: { channel: packed ? port.toUpperCase() : takesTexture(node) ? source.channel : 'Value' },
        }];
      });
    });
  }, [graph.nodes, selectedEdges]);

  const openMenu = (point: Position) => {
    setMenu(point);
    setQuery('');
    setChoice(0);
  };
  const middle = () => {
    const rect = pane.current?.getBoundingClientRect();
    return rect ? { x: rect.x + rect.width * 0.4, y: rect.y + rect.height * 0.38 } : { x: 0, y: 0 };
  };
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const target = event.target;
      if (!event.isTrusted || event.defaultPrevented || !event.clipboardData || menu || document.querySelector('dialog[open]')) return;
      const editors = 'input, textarea, select, [contenteditable]:not([contenteditable=false])';
      if (document.activeElement?.closest(editors)) return;
      if (target instanceof Element) {
        if (target.closest(editors)) return;
        if (target !== document.body && target !== document.documentElement && !pane.current?.contains(target) && !cursor.current) return;
      }
      const file = clipboardImage(event.clipboardData);
      if (file) event.preventDefault();
      onPasteImage(file, flow.screenToFlowPosition(cursor.current ?? middle()));
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [flow, menu, onPasteImage]);

  const pick = (id: NodeAction, at = menu ?? middle()) => {
    const position = flow.screenToFlowPosition(at);
    setMenu(null);
    const store = useEditor.getState();
    if (id === 'image') onImport(position);
    else if (id === 'output') store.addOutput(position);
    else if (id === 'split') store.addSplit(position);
    else if (id === 'combine') store.addCombine(position);
    else if (id === 'shape') store.addShape(position);
    else if (id === 'posterize') store.addPosterize(position);
    else if (id === 'oneMinus') store.addOneMinus(position);
    else if (id === 'radial' || id === 'transform') store.addUv(id, position);
    else store.addMath(id, position);
  };
  const { stroke, capture } = useWireGestures(pane, graphKeys, menu !== null, pick);

  useEffect(() => { setMenu(null); }, [generation]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.node-search, [data-node-menu-toggle]')) {
        setMenu(null);
      }
    };
    document.addEventListener('pointerdown', dismiss, true);
    return () => document.removeEventListener('pointerdown', dismiss, true);
  }, [menu]);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && menu) {
        e.preventDefault();
        setMenu(null);
        return;
      }
      if ((e.target as HTMLElement | null)?.closest('button, input, select, textarea, [contenteditable=true]')) return;
      if (e.key === 'Tab' && !e.shiftKey && !menu) {
        e.preventDefault();
        openMenu(cursor.current ?? middle());
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void flow.fitView({ padding: 0.12 });
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [flow, menu]);

  const changeNodes = (changes: NodeChange<GraphFlowNode>[]) => {
    const store = useEditor.getState();
    let selectionChanged = false;
    const selection = new Set(store.selected);
    const positions = new Map(livePositions.current);
    const moves = changes.filter((change) => change.type === 'position');
    for (const change of changes) {
      if (change.type === 'select') {
        selectionChanged = true;
        if (change.selected) selection.add(change.id); else selection.delete(change.id);
      }
    }
    if (selectionChanged) store.select([...selection]);
    if (!moves.length) return;
    for (const move of moves) { if (move.position) positions.set(move.id, move.position); }
    if (moves.some((move) => move.dragging)) {
      livePositions.current = positions;
      setLive(positions);
    } else {
      store.move(positions);
      livePositions.current = new Map();
      setLive(new Map());
    }
  };

  const changeEdges = (changes: EdgeChange<Wire>[]) => {
    const store = useEditor.getState();
    const selection = new Set(store.edges);
    let changed = false;
    for (const change of changes) {
      if (change.type !== 'select') continue;
      changed = true;
      if (change.selected) selection.add(change.id); else selection.delete(change.id);
    }
    if (changed) store.select(store.selected, [...selection]);
  };

  const connectEnd: OnConnectEnd = (event, state) => {
    if (state.fromHandle?.type !== 'target' || state.isValid || state.toHandle) return;
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (!point || !document.elementFromPoint(point.clientX, point.clientY)?.matches('.react-flow__pane')) return;
    const store = useEditor.getState();
    const edges = edgesAtPin(store.graph.nodes, {
      nodeId: state.fromHandle.nodeId, socket: state.fromHandle.id ?? '', direction: 'target',
    });
    if (edges.length) store.remove([], edges);
  };
  const local = pane.current?.getBoundingClientRect();
  const menuHeight = 46 + nodeChoices.length * 32;
  const menuLeft = menu && local ? Math.max(8, Math.min(local.width - 218, menu.x - local.left)) : 8;
  const menuTop = menu && local ? Math.max(8, Math.min(local.height - menuHeight - 8, menu.y - local.top)) : 8;

  return <main className="graph">
    <div className="graph-toolbar">
      <strong>Graph</strong><span>·</span>
      <span className="ellipsis project-name" title={title ?? 'Ctrl+O to open a project · Ctrl+S to save'}>
        {title ? basename(title) : 'Untitled'}{dirty && <span className="unsaved"> *</span>}
      </span>
      <span className="fill-space" />
      <div className="project-buttons">
        <button className="btn toolbar-btn" title="New project (Ctrl+N)" onClick={onNew}>New</button>
        <button className="btn toolbar-btn" title="Open project (Ctrl+O)" onClick={onOpen}>Open</button>
        <button className="btn toolbar-btn" title="Save project (Ctrl+S)" onClick={onSave}>Save</button>
        <button className="btn toolbar-btn copy-project-btn" title="Save a Copy with Textures…"
          aria-label="Save a Copy with Textures" onClick={onSaveCopy}><Icon name="copy" size={14} /></button>
      </div>
      <button className="btn toolbar-btn" data-node-menu-toggle aria-expanded={!!menu}
        onClick={() => menu ? setMenu(null) : openMenu(middle())}>+ Node <span className="muted">Tab</span></button>
      <button className="btn toolbar-btn zoom-btn" onClick={() => void flow.zoomOut()} aria-label="Zoom out">−</button>
      <span className="zoom-label mono">{Math.round(viewport.zoom * 100)}%</span>
      <button className="btn toolbar-btn zoom-btn" onClick={() => void flow.zoomIn()} aria-label="Zoom in">+</button>
      <button className="btn toolbar-btn" onClick={() => void flow.fitView({ padding: 0.12 })}>Fit <span className="muted">F</span></button>
      <button className="btn toolbar-btn" onClick={onSettings}>Settings</button>
    </div>
    <div className={'graph-canvas' + (stroke ? ' wire-cutting' : '')} ref={pane} {...capture} onPointerMove={(e) => { cursor.current = { x: e.clientX, y: e.clientY }; }}
      onPointerLeave={() => { cursor.current = null; }}
      onContextMenu={(event) => {
        if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable=true], .node-search')) return;
        openMenu({ x: event.clientX, y: event.clientY });
      }}>
      <NodeActions.Provider value={{ relink: onRelink }}>
        <ReactFlow<GraphFlowNode, Wire> nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          viewport={viewport} onViewportChange={useEditor.getState().setView}
          onNodesChange={changeNodes} onEdgesChange={changeEdges}
          onPaneClick={() => { setMenu(null); useEditor.getState().select([], []); }}
          isValidConnection={(candidate) => {
            const { source, socket, target, port } = asConnection(candidate as Connection);
            return canConnect(useEditor.getState().graph.nodes, source, socket, target, port);
          }}
          onConnect={(connection) => {
            const { source, socket, target, port } = asConnection(connection);
            useEditor.getState().connect(source, socket, target, port);
          }}
          onConnectEnd={connectEnd}
          minZoom={0.25} maxZoom={2} panOnDrag={[1]} panActivationKeyCode="Space"
          selectionOnDrag selectionMode={SelectionMode.Partial}
          zoomOnDoubleClick={false} deleteKeyCode={null} edgesReconnectable={false}
          proOptions={{ hideAttribution: true }} />
      </NodeActions.Provider>
      {stroke && <svg className="wire-cut-overlay" aria-hidden="true">
        <polyline points={stroke} />
      </svg>}
      {externalDrag && <div className="ghost-drop">Drop a texture here<br />→ new Image node</div>}
      {(freshProject || !nodes.length) && !externalDrag && !menu && onDemo &&
        <button className="btn open-demo" onClick={onDemo}>Open Rock_01 demo</button>}
      {menu && <div className="node-search" style={{ left: menuLeft, top: menuTop }}>
        <input autoFocus className="edit-field" placeholder="Search nodes…" aria-label="Search nodes" value={query}
          onChange={(e) => { setQuery(e.currentTarget.value); setChoice(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const delta = e.key === 'ArrowDown' ? 1 : -1;
              setChoice(Math.min(Math.max(0, matches.length - 1), Math.max(0, choice + delta)));
            }
            if (e.key === 'Enter' && matches[choice]) pick(matches[choice].id);
          }} />
        {matches.map(({ id, label }, index) => <button key={id} className={'btn' + (choice === index ? ' search-current' : '')}
          onMouseEnter={() => setChoice(index)} onClick={() => pick(id)}>
          <NodeIcon id={id} /><span>{label}</span>
          {graphKeys.create[id] && <kbd>{graphKeyLabel(graphKeys.create[id])}</kbd>}
        </button>)}
        {!matches.length && <span className="muted">No matching nodes</span>}
      </div>}
    </div>
  </main>;
}
