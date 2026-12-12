import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditor } from '../state/store';
import { defaultSettings, isSaveFolder, readSettings, saveSettings } from '../state/settings';
import { projectFrom } from '../state/model';
import { pickFolder, quickExport, rememberFolder } from './exportActions';

const api = vi.hoisted(() => ({
  open: vi.fn(), exportPlan: vi.fn(), exportFiles: vi.fn(), confirm: vi.fn(),
  write: vi.fn(), save: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: api.open }));
vi.mock('../native', () => ({ exportPlan: api.exportPlan, exportFiles: api.exportFiles }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));
vi.mock('@tauri-apps/plugin-store', () => ({
  LazyStore: class {
    get() { return { library: 220 }; }
    set = api.write;
    save = api.save;
  },
}));

const state = useEditor.getState;
const position = { x: 10, y: 20 };
const outputs = () => state().graph.nodes.filter((node) => node.kind === 'output');

describe('quick export', () => {
  beforeEach(async () => {
    await saveSettings({ ...defaultSettings, library: 220 });
    vi.resetAllMocks();
    api.exportPlan.mockResolvedValue({ existing: [] });
    api.exportFiles.mockResolvedValue([{ path: 'C:/Export/Packed.png' }]);
    api.open.mockResolvedValue('C:/Export');
    state().setDefaultSaveDir('');
    state().newProject();
  });

  it('remembers a chosen folder for new projects and outputs without replacing existing destinations', async () => {
    expect(await pickFolder(outputs(), false)).toBe(true);
    await rememberFolder(outputs()[0].export.saveDir);
    expect(api.write).toHaveBeenLastCalledWith('settings', expect.objectContaining({ defaultSaveDir: 'C:/Export', library: 220 }));
    expect(api.save).toHaveBeenCalledTimes(2);
    state().addOutput(position);
    expect(outputs()[1].export.saveDir).toBe('C:/Export');
    api.open.mockResolvedValueOnce('C:/Other');
    await pickFolder([outputs()[1]], false);
    const saved = projectFrom(state().graph, state().view);
    state().setDefaultSaveDir((await readSettings()).defaultSaveDir);
    state().newProject();
    expect(outputs()[0].export.saveDir).toBe('C:/Export');
    expect(state().graph).toBe(state().saved);
    state().replace(saved, 'C:/demo.cpk');
    expect(outputs()[1].export.saveDir).toBe('C:/Other');
    await rememberFolder('');
    expect(outputs()[0].export.saveDir).toBe('C:/Export');
    state().newProject();
    expect(outputs()[0].export.saveDir).toBe('');
    expect(isSaveFolder('C:\\')).toBe(true);
    expect(isSaveFolder('\\\\server\\art')).toBe(true);
    await expect(rememberFolder('relative/folder')).rejects.toThrow('absolute');
  });

  it('exports the last chosen Output while editing other nodes, with a fallback after removal', async () => {
    const first = outputs()[0].id;
    state().addOutput(position);
    const second = outputs()[1].id;
    state().addMath('multiply', position);
    const math = state().active;
    state().togglePreviewPin();
    await quickExport(false, api.confirm);
    expect(api.open).toHaveBeenCalledOnce();
    expect(api.exportFiles).toHaveBeenCalledWith(expect.objectContaining({ outputs: outputs() }), [second], []);
    expect(state().active).toBe(math);
    expect(state().pinned).toBe(math);
    state().select([], []);
    await quickExport(false, api.confirm);
    expect(api.open).toHaveBeenCalledOnce();
    state().remove([second], []);
    expect(state().exportId).toBe(first);
    state().remove([first], []);
    await expect(quickExport(false, api.confirm)).rejects.toThrow('Add an Output');
    expect(api.exportFiles).toHaveBeenCalledTimes(2);
  });

  it('asks once for missing destinations and respects the second folder and overwrite confirmation', async () => {
    state().addOutput(position);
    state().patchOutput(outputs()[0].id, (node) => ({ ...node, export: { ...node.export, alsoCopy: true } }));
    api.open.mockResolvedValueOnce('C:/Main').mockResolvedValueOnce('C:/Copy');
    const existing = ['C:/Main/Packed.png'];
    api.exportPlan.mockResolvedValue({ existing });
    api.confirm.mockResolvedValueOnce({ approved: false }).mockResolvedValueOnce({ approved: true, remember: true });
    await quickExport(true, api.confirm);
    expect(api.exportFiles).not.toHaveBeenCalled();
    expect(outputs().map((node) => node.export.saveDir)).toEqual(['C:/Main', 'C:/Main']);
    expect(outputs()[0].export.copyDir).toBe('C:/Copy');
    await quickExport(true, api.confirm);
    expect(api.open).toHaveBeenCalledTimes(2);
    const ids = outputs().map((node) => node.id);
    expect(api.exportFiles).toHaveBeenLastCalledWith(expect.anything(), ids, existing);
    await quickExport(true, api.confirm);
    expect(api.confirm).toHaveBeenCalledTimes(2);
    expect(api.exportFiles).toHaveBeenLastCalledWith(expect.anything(), ids, existing);
  });

  it('still prompts before replacing an imported image when ordinary overwrites are automatic', async () => {
    await saveSettings({ skipOverwrite: true });
    api.exportPlan.mockResolvedValue({ existing: ['C:/Export/Packed.png'], overwritesSource: true });
    api.confirm.mockResolvedValue({ approved: false });
    await quickExport(false, api.confirm);
    expect(api.confirm).toHaveBeenCalledWith(expect.objectContaining({ remember: false, title: 'Overwrite a source texture?' }));
    expect(api.exportFiles).not.toHaveBeenCalled();
  });

  it('does not export on folder cancellation or after switching projects mid-dialog', async () => {
    api.open.mockResolvedValueOnce(null);
    await quickExport(false, api.confirm);
    expect(api.exportPlan).not.toHaveBeenCalled();
    api.open.mockImplementationOnce(async () => { state().newProject(); return 'C:/Old'; });
    await quickExport(false, api.confirm);
    expect(outputs()[0].export.saveDir).toBe('');
    api.exportPlan.mockImplementationOnce(async () => { state().newProject(); return { existing: [] }; });
    await quickExport(false, api.confirm);
    expect(api.exportFiles).not.toHaveBeenCalled();
  });
});
