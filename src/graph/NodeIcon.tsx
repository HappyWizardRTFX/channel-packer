import type { ReactNode } from 'react';
import { nodeCatalog } from '../state/nodeCatalog';
import type { NodeAction } from '../state/nodeCatalog';

const symbols: Record<NodeAction, ReactNode> = {
  image: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="m3 11 3-3 2 2 2-3 3 4" /><circle cx="5" cy="6" r=".7" fill="currentColor" stroke="none" /></>,
  output: <path d="M7 3h6v10H7M2 8h8M7 5l3 3-3 3" />,
  split: <path d="M2 8h3c3 0 2-5 5-5h4M5 8h9M5 8c3 0 2 5 5 5h4" />,
  combine: <path d="M2 3h3c3 0 2 5 5 5h4M2 8h8M2 13h3c3 0 2-5 5-5" />,
  radial: <><circle cx="8" cy="8" r="5.6" /><circle cx="8" cy="8" r="2.6" /><path d="M8 2.4V8l4 4" /></>,
  transform: <><path d="M4.6 4.6a4.8 4.8 0 1 1 .2 6.9M4.6 2v3.2h3.2" /><rect x="6.4" y="6.4" width="3.2" height="3.2" /></>,
  shape: <><circle cx="5" cy="5" r="2.7" /><rect x="8.5" y="8.5" width="5.2" height="5.2" rx=".5" /><path d="M3 13 13 3" /></>,
  posterize: <path d="M2 3v10h12M3 11h3V8h3V5h4" />,
  oneMinus: <><circle cx="8" cy="8" r="5.6" /><path d="M8 2.4a5.6 5.6 0 0 0 0 11.2Z" fill="currentColor" stroke="none" /></>,
  add: <path d="M3 8h10M8 3v10" />,
  power: <path d="m3 7 5 5m0-5-5 5m6-7 1-2 2-1 1 1v1l-4 3h4" />,
  multiply: <path d="m4 4 8 8m0-8-8 8" />,
  lerp: <><path d="M3 8h10" /><circle cx="3" cy="8" r="1.2" fill="currentColor" /><circle cx="8" cy="8" r="1.6" /><circle cx="13" cy="8" r="1.2" fill="currentColor" /></>,
  subtract: <path d="M3 8h10" />,
  divide: <><path d="M3 8h10" /><circle cx="8" cy="4" r="1" fill="currentColor" /><circle cx="8" cy="12" r="1" fill="currentColor" /></>,
};

export function NodeIcon({ id, flash = false }: { id: NodeAction; flash?: boolean }) {
  return <span className={'node-kind-icon' + (flash ? ' flash' : '')} data-node-tone={nodeCatalog[id].tone} aria-hidden="true">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
      {symbols[id]}
    </svg>
  </span>;
}
