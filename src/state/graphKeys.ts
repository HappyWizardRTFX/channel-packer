import { nodeChoices } from './nodeCatalog';
import type { NodeAction } from './nodeCatalog';

const letters = 'ABCDEGHIJKLMNOPQRSTUVWXYZ';
export const nodeKeyOptions = [
  ...Array.from(letters, (key) => 'Key' + key),
  ...Array.from('0123456789', (key) => 'Digit' + key),
];
export const graphKeyOptions = ['Alt', 'Shift', 'Control', ...nodeKeyOptions];

export interface GraphKeys {
  disconnect: string;
  cut: string;
  create: Record<NodeAction, string>;
}

export const defaultGraphKeys: GraphKeys = {
  disconnect: 'Alt',
  cut: 'KeyT',
  create: Object.fromEntries(nodeChoices.map(({ id, key }) => [id, key])) as Record<NodeAction, string>,
};

export function graphKeyLabel(key: string) {
  if (!key) return 'Off';
  if (key === 'Control') return 'Ctrl';
  return key.replace(/^(Key|Digit)/, '');
}

export function normalizeGraphKeys(value: unknown): GraphKeys {
  const saved = value && typeof value === 'object' ? value as Partial<GraphKeys> & { create?: { circle?: string } } : {};
  const disconnect = saved.disconnect && graphKeyOptions.includes(saved.disconnect) ? saved.disconnect : defaultGraphKeys.disconnect;
  const preferredCut = saved.cut && graphKeyOptions.includes(saved.cut) ? saved.cut : defaultGraphKeys.cut;
  const cut = preferredCut !== disconnect ? preferredCut :
    preferredCut === defaultGraphKeys.cut ? defaultGraphKeys.disconnect : defaultGraphKeys.cut;
  // Give existing custom bindings priority over defaults introduced by an update.
  const assigned = new Map<NodeAction, string>();
  const used = new Set<string>();
  for (const { id } of nodeChoices) {
    const requested = saved.create?.[id] ?? (id === 'shape' ? saved.create?.circle : undefined);
    if (requested === '' || (requested && nodeKeyOptions.includes(requested) && !used.has(requested))) {
      assigned.set(id, requested);
      if (requested) used.add(requested);
    }
  }
  const entries = nodeChoices.map(({ id, key }) => {
    const available = assigned.get(id) ?? (used.has(key) ? '' : key);
    if (available) used.add(available);
    return [id, available] as const;
  });
  const create = Object.fromEntries(entries) as GraphKeys['create'];
  return { disconnect, cut, create };
}

type Modifiers = Pick<MouseEvent, 'altKey' | 'ctrlKey' | 'shiftKey' | 'metaKey'>;

export function heldGraphKey(binding: string, keys: ReadonlySet<string>, modifiers: Modifiers): boolean {
  const { altKey, ctrlKey, shiftKey, metaKey } = modifiers;
  if (metaKey) return false;
  if (binding === 'Alt') return altKey && !ctrlKey && !shiftKey;
  if (binding === 'Shift') return shiftKey && !altKey && !ctrlKey;
  if (binding === 'Control') return ctrlKey && !altKey && !shiftKey;
  return !altKey && !ctrlKey && !shiftKey && keys.has(binding);
}

export function heldNodeKey(bindings: GraphKeys, held: ReadonlySet<string>, modifiers: Modifiers): NodeAction | undefined {
  return nodeChoices.find(({ id }) => heldGraphKey(bindings.create[id], held, modifiers))?.id;
}
