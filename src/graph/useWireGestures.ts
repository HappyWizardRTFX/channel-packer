import { useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { heldGraphKey, heldNodeKey } from '../state/graphKeys';
import type { GraphKeys } from '../state/graphKeys';
import type { Position } from '../state/model';
import type { NodeAction } from '../state/nodeCatalog';
import { useEditor } from '../state/store';
import { collectCuts, visibleWire } from './wireGeometry';
import type { Curve, VisibleWire } from './wireGeometry';
import { edgesAtPin } from './wirePins';
import type { WirePin } from './wirePins';

const editors = 'input, textarea, select, [contenteditable=true], .node-search, .resettable, button.nodrag';
const point = (event: Pick<PointerEvent, 'clientX' | 'clientY'>): Position => ({ x: event.clientX, y: event.clientY });
const distance = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y);

function getPin(target: Element): WirePin | null {
  const selector = '.react-flow__handle.socket';
  const handle = target.closest<HTMLElement>(selector) ??
    target.closest('.input-row, .image-socket, .math-result')?.querySelector<HTMLElement>(selector);
  const nodeId = handle?.dataset.nodeid, socket = handle?.dataset.handleid;
  if (!nodeId || !socket) return null;
  return { nodeId, socket, direction: handle.classList.contains('source') ? 'source' : 'target' };
}

function renderedWires(pane: HTMLElement, rect: DOMRect): VisibleWire[] {
  return Array.from(pane.querySelectorAll<SVGPathElement>('path[data-wire-curve]')).flatMap((path) => {
    const id = path.dataset.wireId;
    const values = path.dataset.wireCurve?.split(' ').map(Number);
    const matrix = path.getScreenCTM();
    if (!id || !matrix || values?.length !== 8 || values.some((value) => !Number.isFinite(value))) return [];
    const screen = (x: number, y: number) => ({
      x: matrix.a * x + matrix.c * y + matrix.e,
      y: matrix.b * x + matrix.d * y + matrix.f,
    });
    const curve: Curve = [
      screen(values[0], values[1]), screen(values[2], values[3]),
      screen(values[4], values[5]), screen(values[6], values[7]),
    ];
    const wire = visibleWire(id, curve, rect);
    return wire ? [wire] : [];
  });
}

type Cut = { rect: DOMRect; wires: VisibleWire[]; cuts: Set<string>; previous: Position; trail: Position[] };
type Gesture = { id: number; start: Position; dragged: boolean } & ({
  type: 'pin'; pin: WirePin;
} | {
  type: 'graph'; create: NodeAction | undefined; cut: Cut | undefined;
});

export function dragCommand(dragged: boolean, cutEnabled: boolean, node: NodeAction | undefined) {
  if (dragged) return cutEnabled ? 'cut' : undefined;
  return node;
}

const consume = (event: { preventDefault(): void; stopPropagation(): void }) => {
  event.preventDefault();
  event.stopPropagation();
};

export function useWireGestures(
  pane: RefObject<HTMLDivElement>, keys: GraphKeys, blocked: boolean, createNode: (id: NodeAction, at: Position) => void,
) {
  const [stroke, setStroke] = useState('');
  const held = useRef(new Set<string>());
  const active = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);

  const cancel = () => {
    const gesture = active.current;
    active.current = null;
    if (!gesture) return;
    if (pane.current?.hasPointerCapture(gesture.id)) pane.current.releasePointerCapture(gesture.id);
    if (gesture.type === 'graph' && gesture.cut) setStroke('');
  };

  useEffect(() => {
    const element = pane.current;
    if (!element) return;
    const disarm = () => { held.current.clear(); cancel(); };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && active.current) {
        consume(event);
        disarm();
        return;
      }
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
          document.querySelector('dialog[open]') ||
          (event.target instanceof Element && event.target.closest(editors))) return;
      held.current.add(event.code);
    };
    const keyup = (event: KeyboardEvent) => { held.current.delete(event.code); };
    const wheel = (event: WheelEvent) => {
      if (active.current?.type === 'graph' && active.current.cut) consume(event);
    };
    const unsubscribe = useEditor.subscribe((state, last) => {
      const { x, y, zoom } = state.view;
      const viewMoved = x !== last.view.x || y !== last.view.y || zoom !== last.view.zoom;
      if (state.generation !== last.generation ||
          (active.current && (state.graph !== last.graph || viewMoved))) cancel();
    });
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('keyup', keyup, true);
    window.addEventListener('blur', disarm);
    window.addEventListener('resize', cancel);
    element.addEventListener('wheel', wheel, { capture: true, passive: false });
    return () => {
      disarm();
      unsubscribe();
      window.removeEventListener('keydown', keydown, true);
      window.removeEventListener('keyup', keyup, true);
      window.removeEventListener('blur', disarm);
      window.removeEventListener('resize', cancel);
      element.removeEventListener('wheel', wheel, true);
    };
  }, [pane]);

  // React's parent capture runs before Pane's own capture. Taking the pointer
  // in a later native listener lets Pane start a selection it cannot finish.
  const onPointerDownCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || active.current) return;
    suppressClick.current = false;
    const target = event.target;
    if (blocked || !(target instanceof Element) || target.closest(editors) || !target.closest('.react-flow')) return;
    const start = point(event);
    const pin = heldGraphKey(keys.disconnect, held.current, event) ? getPin(target) : null;
    const common = { id: event.pointerId, start, dragged: false };
    if (pin) {
      active.current = { ...common, type: 'pin', pin };
    } else {
      const create = target.closest('.react-flow__node, .react-flow__edge, .react-flow__handle') ? undefined :
        heldNodeKey(keys, held.current, event);
      const shouldCut = heldGraphKey(keys.cut, held.current, event);
      if (!create && !shouldCut) return;
      let cut: Cut | undefined;
      if (shouldCut) {
        const rect = event.currentTarget.getBoundingClientRect();
        cut = { rect, wires: renderedWires(event.currentTarget, rect), cuts: new Set(), previous: start, trail: [start] };
      }
      active.current = { ...common, type: 'graph', create, cut };
    }
    consume(event);
    suppressClick.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>, gesture: Gesture) => {
    const current = point(event);
    gesture.dragged ||= distance(gesture.start, current) >= (gesture.type === 'pin' ? 6 : 3);
    if (!gesture.dragged || gesture.type !== 'graph' || !gesture.cut) return;
    const cut = gesture.cut;
    collectCuts(cut.cuts, cut.wires, cut.previous, current, cut.rect);
    cut.previous = current;
    cut.trail.push(current);
    if (cut.trail.length > 512) cut.trail.shift();
    setStroke(cut.trail.map(({ x, y }) => (x - cut.rect.left) + ',' + (y - cut.rect.top)).join(' '));
  };

  const onPointerMoveCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = active.current;
    if (gesture?.id !== event.pointerId) return;
    consume(event);
    if (event.buttons & 1) move(event, gesture); else cancel();
  };

  const onPointerUpCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = active.current;
    if (gesture?.id !== event.pointerId || event.button !== 0) return;
    consume(event);
    move(event, gesture);
    cancel();
    const editor = useEditor.getState();
    if (gesture.type === 'pin') {
      if (!gesture.dragged) editor.remove([], edgesAtPin(editor.graph.nodes, gesture.pin));
      return;
    }
    const command = dragCommand(gesture.dragged, !!gesture.cut, gesture.create);
    if (command === 'cut' && gesture.cut) editor.remove([], [...gesture.cut.cuts]);
    else if (command && command !== 'cut') createNode(command, gesture.start);
  };

  const endCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (active.current?.id === event.pointerId) cancel();
  };
  return {
    stroke,
    capture: {
      onPointerDownCapture, onPointerMoveCapture, onPointerUpCapture,
      onPointerCancelCapture: endCapture, onLostPointerCapture: endCapture,
      onMouseDownCapture: (event: ReactMouseEvent) => { if (active.current && event.button === 0) consume(event); },
      onClickCapture: (event: ReactMouseEvent) => {
        if (suppressClick.current && event.detail > 0) {
          suppressClick.current = false;
          consume(event);
        }
      },
    },
  };
}
