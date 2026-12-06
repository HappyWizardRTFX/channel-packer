import { BaseEdge } from '@xyflow/react';
import type { Edge, EdgeProps } from '@xyflow/react';
import { channelCurve } from './wireGeometry';

export type Wire = Edge<{ channel: string }, 'channel'>;

export function ChannelEdge({ id, sourceX, sourceY, targetX, targetY, data, selected }: EdgeProps<Wire>) {
  const [start, first, second, end] = channelCurve({ x: sourceX, y: sourceY }, { x: targetX, y: targetY });
  const point = ({ x, y }: { x: number; y: number }) => x + ' ' + y;
  const path = 'M ' + point(start) + ' C ' + [first, second, end].map(point).join(', ');
  return <BaseEdge id={id} path={path} interactionWidth={16}
    data-wire-id={id} data-wire-curve={[start, first, second, end].map(point).join(' ')}
    className={'channel-edge channel-' + (data?.channel ?? 'Value') + (selected ? ' selected-edge' : '')} />;
}
