import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { useReactFlow } from '@xyflow/react';
import { useEffect, useRef, useState } from 'react';
import { Splitter } from '../components/Splitter';
import { Icon } from '../components/Icon';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ShortcutSettings } from '../components/ShortcutSettings';
import type { Confirmation } from '../components/ConfirmDialog';
import { GraphPanel } from '../graph/GraphPanel';
import { PasteQueue } from '../graph/clipboard';
import { exportFiles, exportPlan, imageFilter, importClipboardImage, inspectImage, message, openFolder, scanImages } from '../native';
import { Library } from '../panels/Library';
import { Preview } from '../panels/Preview';
import { ExportPanel } from '../panels/ExportPanel';
import { basename, directory, projectFrom } from '../state/model';
import type { Asset, OutputNode, Position } from '../state/model';
import { defaultSettings, panels, readSettings, saveSettings } from '../state/settings';
import type { Panel } from '../state/settings';
import type { GraphKeys } from '../state/graphKeys';
import { useEditor } from '../state/store';
import { useProjectActions, useSourceUpdates } from './projectActions';

const within = (selector: string, point: Position) => {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  return box && point.x >= box.left && point.x < box.right && point.y >= box.top && point.y < box.bottom;
};
const graphCenter = () => {
  const box = document.querySelector('.graph-canvas')?.getBoundingClientRect();
  return box ? { x: box.left + box.width * 0.4, y: box.top + box.height * 0.38 } : { x: 0, y: 0 };
};

export default function App() {
  const [sizes, setSizes] = useState(defaultSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [notice, setNotice] = useState('');
  const [exported, setExported] = useState<string[]>([]);
  const [projectSaved, setProjectSaved] = useState<{ path: string; copy: boolean } | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const confirmationPending = useRef(false);
  const [exporting, setExporting] = useState(false);
  const exportPending = useRef(false);
  const [pendingImports, setPendingImports] = useState(0);
  const [pastes] = useState(() => new PasteQueue());
  const [dropTarget, setDropTarget] = useState<'library' | 'graph' | null>(null);
  const flow = useReactFlow();
  function confirm(options: Omit<Confirmation, 'onClose'>) {
    return new Promise<{ approved: boolean; remember: boolean }>((resolve) => {
      if (confirmationPending.current) { resolve({ approved: false, remember: false }); return; }
      confirmationPending.current = true;
      setConfirmation({ ...options, onClose: (approved, remember) => {
        confirmationPending.current = false;
        setConfirmation(null);
        resolve({ approved, remember });
      } });
    });
  }
  const projects = useProjectActions(pastes, confirm, setNotice, (saved) => { setNotice(''); setProjectSaved(saved); });
  useSourceUpdates(setNotice);
  useEffect(() => { void readSettings().then(setSizes).catch((err) => setNotice(message(err))); }, []);

  const saveGraphKeys = (graphKeys: GraphKeys) => {
    setSizes((previous) => ({ ...previous, graphKeys }));
    setShowSettings(false);
    void saveSettings({ graphKeys }).catch((err) => setNotice(message(err)));
  };

  const split = (key: Panel) => ({
    ...panels[key], value: sizes[key],
    onChange: (value: number) => setSizes((previous) => ({ ...previous, [key]: value })),
    onCommit: (value: number) => { void saveSettings({ [key]: value }).catch((err) => setNotice(message(err))); },
  });

  async function importPaths(paths: string[], position?: Position) {
    const generation = useEditor.getState().generation;
    setPendingImports((count) => count + 1);
    try {
      const scan = await scanImages(paths);
      const failures = [...scan.errors];
      const loaded: { path: string; asset: Asset }[] = [];
      for (let i = 0; i < scan.paths.length; i += 4) {
        const batch = await Promise.all(scan.paths.slice(i, i + 4).map(async (path) => {
          try { return { path, asset: await inspectImage(path) }; }
          catch (err) { failures.push(message(err)); return null; }
        }));
        loaded.push(...batch.filter((item) => item !== null));
      }
      if (useEditor.getState().generation !== generation) return;
      useEditor.getState().addImages(loaded, position);
      if (loaded[0]) await saveSettings({ lastImportDir: directory(loaded[0].path) });
      if (failures.length) setNotice(failures.join('\n'));
      else if (!loaded.length) setNotice('No supported images in the selected folders.');
    } catch (err) { setNotice(message(err)); }
    finally { setPendingImports((count) => count - 1); }
  }

  async function pasteImage(file: File | null, position: Position) {
    if (!file) {
      setNotice('Copy the picture using Copy image in your browser, then paste into the graph.');
      return;
    }
    const generation = useEditor.getState().generation;
    setPendingImports((count) => count + 1);
    try {
      await pastes.add(async () => {
        if (useEditor.getState().generation !== generation) return;
        const loaded = await importClipboardImage(file);
        const state = useEditor.getState();
        if (state.generation !== generation) return;
        let at = position;
        while (state.graph.nodes.some(({ position: other }) => other.x === at.x && other.y === at.y)) {
          at = { x: at.x + 24, y: at.y + 24 };
        }
        state.addImages([loaded], at);
        setNotice('');
      });
    } catch (err) {
      if (useEditor.getState().generation === generation) setNotice(message(err));
    } finally { setPendingImports((count) => count - 1); }
  }

  async function browseImages(position?: Position) {
    try {
      const { lastImportDir } = await readSettings();
      const paths = await open({ multiple: true, filters: [imageFilter], defaultPath: lastImportDir || undefined });
      if (paths?.length) await importPaths(paths, position);
    } catch (err) { setNotice(message(err)); }
  }

  async function relink(id: string) {
    try {
      const { generation } = useEditor.getState();
      const node = useEditor.getState().graph.nodes.find((node) => node.id === id);
      if (node?.kind !== 'image') return;
      const path = await open({ filters: [imageFilter], defaultPath: directory(node.path) });
      if (!path) return;
      const asset = await inspectImage(path);
      if (useEditor.getState().generation === generation) useEditor.getState().relink(id, path, asset);
    } catch (err) { setNotice(message(err)); }
  }

  async function pickFolder(node: OutputNode, copy: boolean) {
    try {
      const settings = await readSettings();
      const key = copy ? 'copyDir' : 'saveDir';
      const last = copy ? 'lastCopyDir' : 'lastSaveDir';
      const folder = await open({ directory: true, defaultPath: node.export[key] || settings[last] || undefined });
      if (!folder) return;
      useEditor.getState().patchOutput(node.id, (current) => ({ ...current, export: { ...current.export, [key]: folder } }));
      await saveSettings({ [last]: folder });
    } catch (err) { setNotice(message(err)); }
  }

  async function runExport(id?: string, all = false) {
    if (exportPending.current) return;
    exportPending.current = true;
    setExporting(true);
    setNotice('');
    setExported([]);
    try {
      const { graph, view, active } = useEditor.getState();
      const project = projectFrom(graph, view);
      const ids = all ? project.outputs.map((output) => output.id) : project.outputs.filter((o) => o.id === (id ?? active)).map((o) => o.id);
      const plan = await exportPlan(project, ids);
      const settings = await readSettings();
      if (plan.existing.length && !settings.skipOverwrite) {
        const answer = await confirm({
          title: plan.existing.length === 1 ? 'Overwrite ' + basename(plan.existing[0]) + '?' : 'Overwrite ' + plan.existing.length + ' files?',
          body: plan.existing.join('\n'), confirm: 'Overwrite', remember: true,
        });
        if (!answer.approved) return;
        if (answer.remember) await saveSettings({ skipOverwrite: true });
      }
      const reports = await exportFiles(project, ids, plan.existing, settings.skipOverwrite);
      setExported(reports.filter((report) => !report.error).map((report) => report.path));
      const failures = reports.filter((report) => report.error);
      if (failures.length) setNotice(failures.map((report) => basename(report.path) + ' · ' + report.error).join('\n'));
    } catch (err) { setNotice(message(err)); }
    finally { exportPending.current = false; setExporting(false); }
  }

  const shortcuts = useRef({ projects, runExport });
  shortcuts.current = { projects, runExport };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || confirmationPending.current || document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      const control = event.ctrlKey || event.metaKey;
      const editing = (event.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable=true]');
      if (control && ['n', 's', 'o', 'e'].includes(key)) {
        event.preventDefault();
        if (event.repeat) return;
        if (editing instanceof HTMLElement) editing.blur();
        const { projects, runExport } = shortcuts.current;
        if (key === 'n') void projects.newFile();
        if (key === 's') void projects.saveFile();
        if (key === 'o') void projects.openFile();
        if (key === 'e') void runExport(undefined, event.shiftKey);
      } else if (!editing) {
        const store = useEditor.getState();
        if (control && (key === 'z' || key === 'y')) {
          event.preventDefault();
          if (key === 'y' || event.shiftKey) store.redo(); else store.undo();
        } else if (!control && (key === 'delete' || key === 'backspace')) {
          event.preventDefault();
          store.remove(store.selected, store.edges);
        }
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);

  const dragHandler = useRef((paths: string[], point: Position) => {
    if (within('.graph-canvas', point)) void importPaths(paths, flow.screenToFlowPosition(point));
    else if (within('[data-library]', point)) void importPaths(paths);
  });
  dragHandler.current = (paths, point) => {
    if (within('.graph-canvas', point)) void importPaths(paths, flow.screenToFlowPosition(point));
    else if (within('[data-library]', point)) void importPaths(paths);
  };
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === 'leave') { setDropTarget(null); return; }
      const ratio = window.devicePixelRatio || 1;
      const point = { x: payload.position.x / ratio, y: payload.position.y / ratio };
      if (payload.type === 'drop') { setDropTarget(null); dragHandler.current(payload.paths, point); }
      else setDropTarget(within('.graph-canvas', point) ? 'graph' : within('[data-library]', point) ? 'library' : null);
    }).then((clean) => { if (cancelled) clean(); else unlisten = clean; }).catch((err) => setNotice(message(err)));
    return () => { cancelled = true; unlisten?.(); };
  }, []);

  return <div className="app-shell" onContextMenuCapture={(event) => event.preventDefault()}>
    <Library width={sizes.library} hovering={dropTarget === 'library'} importing={pendingImports > 0}
      onAdd={() => void browseImages()}
      onDrop={(path, point) => {
        if (point.x === -1) point = graphCenter();
        if (within('.graph-canvas', point)) useEditor.getState().addLibraryNode(path, flow.screenToFlowPosition(point));
      }} />
    <Splitter axis="x" label="Resize library panel" {...split('library')} />
    <GraphPanel externalDrag={dropTarget === 'graph'} graphKeys={sizes.graphKeys} onSettings={() => setShowSettings(true)}
      onImport={(pos) => void browseImages(pos)} onPasteImage={pasteImage}
      onRelink={(id) => void relink(id)} onNew={() => void projects.newFile()} onOpen={() => void projects.openFile()}
      onSave={() => void projects.saveFile()} onSaveCopy={() => void projects.saveCopy()}
      onDemo={isTauri() ? () => void projects.openDemo() : undefined} />
    <Splitter axis="x" sign={-1} label="Resize inspector panel" {...split('inspector')} />
    <aside className="inspector" style={{ width: sizes.inspector }}>
      <Preview height={sizes.preview} />
      <Splitter axis="y" label="Resize preview and export" {...split('preview')} />
      <ExportPanel exporting={exporting} onExport={(id) => void runExport(id)} onFolder={(node, copy) => void pickFolder(node, copy)} />
    </aside>
    {(notice || exported.length > 0 || projectSaved) && <div className={'toast' + (notice ? ' warning' : '')} role="status">
      {notice && <Icon name="warning" />}
      <div className="toast-links">
        {notice && <span>{notice}</span>}
        {projectSaved && <button className="toast-link" title={projectSaved.path}
          onClick={() => void openFolder(projectSaved.path).catch((err) => setNotice(message(err)))}>
          {projectSaved.copy ? 'Project copy with textures saved · Open folder' : 'Project saved · ' + basename(projectSaved.path)}
        </button>}
        {exported.map((path) => <button key={path} className="toast-link" title="Open export folder"
          onClick={() => void openFolder(path).catch((err) => setNotice(message(err)))}>Exported → {path}</button>)}
      </div>
      <button className="btn toast-close" aria-label="Dismiss" onClick={() => { setNotice(''); setExported([]); setProjectSaved(null); }}><Icon name="close" /></button>
    </div>}
    {showSettings && <ShortcutSettings initial={sizes.graphKeys} onSave={saveGraphKeys} onCancel={() => setShowSettings(false)} />}
    {confirmation && <ConfirmDialog options={confirmation} />}
  </div>;
}
