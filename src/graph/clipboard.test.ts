import { describe, expect, it, vi } from 'vitest';
import { clipboardImage, PasteQueue } from './clipboard';
import { defaultViewport } from '../state/model';
import { useEditor } from '../state/store';
import { importClipboardImage } from '../native';
import { invoke } from '@tauri-apps/api/core';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

function data(items: unknown[], files: File[] = []) {
  return { items, files } as unknown as Pick<DataTransfer, 'items' | 'files'>;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('clipboard images', () => {
  it('takes one image from a browser clipboard with text, HTML and a duplicate Files entry', () => {
    const image = new File(['image'], 'image.png', { type: 'image/png' });
    const text = { kind: 'string', type: 'text/html', getAsFile: () => null };
    expect(clipboardImage(data([text, { kind: 'file', getAsFile: () => image }], [image]))).toBe(image);
    expect(clipboardImage(data([text]))).toBeNull();
    expect(clipboardImage(data([], [new File(['address'], 'link.url')]))).toBeNull();
    expect(clipboardImage(data([], [image]))).toBe(image);
  });

  it('sends original bytes using raw IPC and inserts a single ready Image node with undo and redo', async () => {
    const source = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const file = new File([source], 'texture.png', { type: 'image/png' });
    const path = 'C:/Pictures/Channel Packer/Clipboard/Pasted-1234.png';
    const info = { width: 1, height: 1, layout: 'RGBA', bitDepth: 8, format: 'PNG' };
    const header = new TextEncoder().encode(JSON.stringify({
      path, info, preview: [1,1], thumbnail: [1,1], range: Array(4).fill([0,1]),
    }));
    const response = new Uint8Array(4 + header.length + 8);
    new DataView(response.buffer).setUint32(0, header.length, true);
    response.set(header, 4);
    response.set([128, 22, 200, 0, 128, 22, 200, 0], 4 + header.length);
    vi.mocked(invoke).mockResolvedValue(response.buffer);
    const loaded = await importClipboardImage(file);
    expect(invoke).toHaveBeenCalledWith('paste_image', source.buffer, { headers: { 'x-image-extension': 'png' } });
    expect(loaded.asset.preview?.pixels).toEqual(new Uint8Array([128,22,200,0]));
    const state = useEditor.getState;
    state().replace({ nodes: [], outputs: [], version: 1, view: defaultViewport }, null);
    const position = { x: 17, y: 29 };
    state().addImages([loaded], position);
    expect(state().graph.library).toEqual([path]);
    expect(state().graph.nodes).toMatchObject([{ kind: 'image', position, path, info }]);
    expect(state().previewId).toBe(state().graph.nodes[0].id);
    state().undo();
    expect(state().graph.nodes).toHaveLength(0);
    state().redo();
    expect(state().graph.nodes).toHaveLength(1);
  });

  it('finishes queued pastes before a save snapshot and recovers after an unreadable image', async () => {
    const queue = new PasteQueue();
    const first = deferred(), last = deferred();
    const nodes: string[] = [];
    const paste = queue.add(async () => { await first.promise; nodes.push('first'); });
    const failed = queue.add(async () => { throw Error('unreadable'); });
    const checkFailure = expect(failed).rejects.toThrow('unreadable');
    const final = queue.add(async () => { await last.promise; nodes.push('last'); });
    const snapshot = queue.wait().then(() => [...nodes]);
    expect(queue.pending).toBe(true);
    first.resolve();
    await Promise.all([paste, checkFailure]);
    expect(nodes).toEqual(['first']);
    expect(queue.pending).toBe(true);
    last.resolve();
    await final;
    expect(await snapshot).toEqual(['first', 'last']);
    expect(queue.pending).toBe(false);
  });
});
