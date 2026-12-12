import { channels, edgeKey, hasInputs, inputPorts, portInput } from '../state/model';
import type { Node } from '../state/model';

export interface WirePin {
  nodeId: string;
  socket: string;
  direction: 'source' | 'target';
}

export function edgesAtPin(nodes: Node[], pin: WirePin): string[] {
  return nodes.flatMap((node) => {
    if (!hasInputs(node) || (pin.direction === 'target' && node.id !== pin.nodeId)) return [];
    return inputPorts(node).flatMap((port) => {
      const source = portInput(node, port).source;
      if (!source) return [];
      if (pin.direction === 'target') {
        return pin.socket === port || (pin.socket === 'rgba' && (node.kind === 'output' || node.kind === 'combine'))
          ? [edgeKey(node.id, port)] : [];
      }
      if (source.nodeId !== pin.nodeId) return [];
      const grouped = pin.socket === 'RGBA' ? channels.some((channel) => channel === source.channel) :
        pin.socket === 'RGB' && channels.slice(0, 3).some((channel) => channel === source.channel);
      return source.channel === pin.socket || grouped ? [edgeKey(node.id, port)] : [];
    });
  });
}
