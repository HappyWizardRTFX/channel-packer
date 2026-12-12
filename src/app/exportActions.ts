import { open } from '@tauri-apps/plugin-dialog';
import { exportFiles, exportPlan } from '../native';
import { basename, projectFrom } from '../state/model';
import type { OutputNode } from '../state/model';
import { isSaveFolder, readSettings, saveSettings } from '../state/settings';
import { useEditor } from '../state/store';
import type { Confirm } from './projectActions';

export async function rememberFolder(folder: string) {
  if (folder && !isSaveFolder(folder)) throw Error('Choose an absolute folder first.');
  useEditor.getState().setDefaultSaveDir(folder);
  await saveSettings({ defaultSaveDir: folder });
}

export async function pickFolder(outputs: OutputNode[], copy: boolean) {
  const { generation, defaultSaveDir } = useEditor.getState();
  const key = copy ? 'copyDir' : 'saveDir';
  const last = copy ? 'lastCopyDir' : 'lastSaveDir';
  const settings = await readSettings();
  if (generation !== useEditor.getState().generation) return false;
  const folder = await open({
    directory: true,
    title: (copy ? 'Choose copy folder for ' : 'Choose export folder for ') +
      (outputs.length === 1 ? outputs[0].name : outputs.length + ' outputs'),
    defaultPath: outputs[0].export[key] || settings[last] || defaultSaveDir || undefined,
  });
  const state = useEditor.getState();
  if (!folder || state.generation !== generation || outputs.some((node) => !state.graph.nodes.includes(node))) return false;
  for (const output of outputs) {
    state.patchOutput(output.id, (current) => ({ ...current, export: { ...current.export, [key]: folder } }));
  }
  await saveSettings({ [last]: folder });
  return true;
}

export async function quickExport(all: boolean, confirm: Confirm) {
  const { graph, exportId, generation } = useEditor.getState();
  const ids = graph.nodes.filter((node) => node.kind === 'output' && (all || node.id === exportId)).map((node) => node.id);
  if (!ids.length) throw Error('Add an Output node to export a texture.');
  const current = () => generation === useEditor.getState().generation;
  for (const copy of [false, true]) {
    const missing = useEditor.getState().graph.nodes.filter((node): node is OutputNode =>
      node.kind === 'output' && ids.includes(node.id) &&
      (copy ? node.export.alsoCopy && !node.export.copyDir.trim() : !node.export.saveDir.trim()));
    if (missing.length && (!await pickFolder(missing, copy) || !current())) return [];
  }
  const state = useEditor.getState();
  const project = projectFrom(state.graph, state.view);
  const [plan, settings] = await Promise.all([exportPlan(project, ids), readSettings()]);
  if (!current()) return [];
  if (plan.existing.length && (plan.overwritesSource || !settings.skipOverwrite)) {
    const target = plan.existing.length === 1 ? basename(plan.existing[0]) : plan.existing.length + ' files';
    const answer = await confirm({
      title: plan.overwritesSource ? 'Overwrite a source texture?' : 'Overwrite ' + target + '?',
      body: (plan.overwritesSource ? 'This export replaces an image in your project.\n\n' : '') + plan.existing.join('\n'),
      confirm: 'Overwrite', remember: !plan.overwritesSource,
    });
    if (!answer.approved || !current()) return [];
    if (answer.remember && !plan.overwritesSource) await saveSettings({ skipOverwrite: true });
  }
  if (!current()) return [];
  return exportFiles(project, ids, plan.existing);
}
