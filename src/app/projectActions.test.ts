import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useProjectActions } from './projectActions';
import { PasteQueue } from '../graph/clipboard';
import { defaultViewport } from '../state/model';
import { useEditor } from '../state/store';
import { writeProject } from '../native';

const close = vi.hoisted(() => ({ onCloseRequested: vi.fn(), destroy: vi.fn() }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (value: unknown) => ({ current: value }),
  useEffect: (register: () => void) => register(),
}));
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...await original<typeof import('@tauri-apps/api/core')>(), isTauri: () => true,
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => close }));
vi.mock('../native', async (original) => ({
  ...await original<typeof import('../native')>(), writeProject: vi.fn(),
}));
vi.mock('../state/settings', () => ({ saveSettings: vi.fn().mockResolvedValue(undefined) }));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

const info = { width: 1, height: 1, layout: 'RGBA', bitDepth: 8, format: 'PNG' } as const;
const state = useEditor.getState;
function pasteAfter(queue: PasteQueue, delay: Promise<void>) {
  return queue.add(async () => {
    await delay;
    state().addImages([{ path: 'Pasted.png', asset: { info } }], { x: 10, y: 20 });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('HTMLElement', class {});
  close.onCloseRequested.mockResolvedValue(() => {});
  state().replace({ version: 1, nodes: [], outputs: [], view: defaultViewport }, 'Saved.cpk');
});
afterEach(() => { vi.unstubAllGlobals(); });

it('takes the save snapshot after a paste and keeps the project open until the write succeeds', async () => {
  const pasted = deferred(), writing = deferred(), written = deferred(), destroyed = deferred();
  const confirm = vi.fn();
  vi.mocked(writeProject).mockImplementation(async () => { writing.resolve(); await written.promise; });
  close.destroy.mockImplementation(() => { destroyed.resolve(); return Promise.resolve(); });
  const queue = new PasteQueue();
  const projects = useProjectActions(queue, confirm, vi.fn(), vi.fn());
  void pasteAfter(queue, pasted.promise);
  const saving = projects.saveFile();
  const preventDefault = vi.fn();
  close.onCloseRequested.mock.calls[0][0]({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(writeProject).not.toHaveBeenCalled();
  pasted.resolve();
  await writing.promise;
  expect(vi.mocked(writeProject).mock.calls[0][1].nodes).toMatchObject([{ kind: 'image', path: 'Pasted.png' }]);
  expect(close.destroy).not.toHaveBeenCalled();
  written.resolve();
  await Promise.all([saving, destroyed.promise]);
  expect(confirm).not.toHaveBeenCalled();
  expect(state().saved).toBe(state().graph);
});

it('offers to keep a pending paste before switching away from a formerly clean graph', async () => {
  const pasted = deferred();
  const confirm = vi.fn().mockResolvedValue({ approved: false, remember: false });
  const queue = new PasteQueue();
  const projects = useProjectActions(queue, confirm, vi.fn(), vi.fn());
  void pasteAfter(queue, pasted.promise);
  const change = projects.newFile();
  expect(confirm).not.toHaveBeenCalled();
  pasted.resolve();
  await change;
  expect(confirm).toHaveBeenCalledOnce();
  expect(state().graph.nodes).toMatchObject([{ kind: 'image', path: 'Pasted.png' }]);
  expect(state().path).toBe('Saved.cpk');
});
