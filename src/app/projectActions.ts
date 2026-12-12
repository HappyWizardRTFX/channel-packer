import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import { useEffect, useRef } from 'react';
import { copyProject, demoProject, inspectImage, message, projectExists, projectFilter, readProject, watchSources, writeProject } from '../native';
import { basename, directory, join, pathKey, projectFrom, stem } from '../state/model';
import type { Asset } from '../state/model';
import { readSettings, saveSettings } from '../state/settings';
import { useEditor } from '../state/store';
import type { Confirmation } from '../components/ConfirmDialog';
import type { PasteQueue } from '../graph/clipboard';

export type Confirm = (options: Omit<Confirmation, 'onClose'>) => Promise<{ approved: boolean; remember: boolean }>;

function commitFocusedField() {
  const field = document.activeElement;
  if (field instanceof HTMLElement && field.matches('input, textarea, select, [contenteditable=true]')) field.blur();
}

function projectSnapshot(store: ReturnType<typeof useEditor.getState>) {
  const { graph, view, assets } = store;
  const project = projectFrom(graph, view);
  project.nodes = project.nodes.map((node) => {
    if (node.kind !== 'image') return node;
    const asset = assets[pathKey(node.path)];
    return { ...node, info: asset?.info ?? node.info, missing: undefined };
  });
  return project;
}

export function useProjectActions(
  pastes: PasteQueue, confirm: Confirm, onError: (message: string) => void, onSaved: (result: { path: string; copy: boolean }) => void,
) {
  const running = useRef<Promise<void>>();
  const closing = useRef(false);
  const actions = useRef({ confirm, onError });
  actions.current = { confirm, onError };

  const discard = async () => {
    const { graph, saved } = useEditor.getState();
    if (graph === saved) return true;
    return (await actions.current.confirm({
      title: 'Discard unsaved changes?', body: 'Save the project with Ctrl+S to keep your edits.', confirm: 'Discard',
    })).approved;
  };
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const window = getCurrentWindow();
    void window.onCloseRequested((event) => {
      commitFocusedField();
      const { graph, saved } = useEditor.getState();
      if (graph === saved && !pastes.pending && !running.current) return;
      event.preventDefault();
      if (closing.current) return;
      closing.current = true;
      void (async () => {
        await running.current;
        await pastes.wait();
        if (await discard()) await window.destroy();
      })().catch((err) => actions.current.onError(message(err))).finally(() => { closing.current = false; });
    }).then((clean) => { if (cancelled) clean(); else unlisten = clean; })
      .catch((err) => actions.current.onError(message(err)));
    return () => { cancelled = true; unlisten?.(); };
  }, [pastes]);

  const run = async (action: () => Promise<void>) => {
    if (running.current || closing.current) return;
    commitFocusedField();
    const job = pastes.wait().then(action);
    running.current = job;
    try { await job; } catch (err) { onError(message(err)); }
    finally { running.current = undefined; }
  };

  const load = async (path: string, demo = false) => {
    const project = await readProject(path);
    if (!await discard()) return;
    useEditor.getState().replace(project, demo ? null : path);
    if (!demo) await saveSettings({ lastProjectDir: directory(path) });
  };

  return {
    newFile: () => run(async () => {
      if (await discard()) useEditor.getState().newProject();
    }),
    openFile: () => run(async () => {
      const { lastProjectDir } = await readSettings();
      const path = await open({ filters: [projectFilter], defaultPath: lastProjectDir || undefined });
      if (path) await load(path);
    }),
    openDemo: () => run(async () => { await load(await demoProject(), true); }),
    saveFile: () => run(async () => {
      let path = useEditor.getState().path;
      let overwrite = true;
      if (!path) {
        const { lastProjectDir } = await readSettings();
        path = await save({ filters: [projectFilter], defaultPath: lastProjectDir ? join(lastProjectDir, 'Untitled.cpk') : 'Untitled.cpk' });
        if (!path) return;
        if (!path.toLowerCase().endsWith('.cpk')) {
          path += '.cpk';
          overwrite = await projectExists(path);
          if (overwrite) {
            const answer = await confirm({ title: 'Replace ' + basename(path) + '?', body: path, confirm: 'Replace project' });
            if (!answer.approved) return;
          }
        }
      }
      const snapshot = useEditor.getState();
      await writeProject(path, projectSnapshot(snapshot), overwrite);
      if (useEditor.getState().generation === snapshot.generation) useEditor.getState().markSaved(snapshot.graph, path);
      onSaved({ path, copy: false });
      await saveSettings({ lastProjectDir: directory(path) });
    }),
    saveCopy: () => run(async () => {
      const { lastProjectDir } = await readSettings();
      const parent = await open({ directory: true, title: 'Choose a folder for the project copy', defaultPath: lastProjectDir || undefined });
      if (!parent) return;
      const snapshot = useEditor.getState();
      const path = await copyProject(parent, snapshot.path ? stem(snapshot.path) : 'Untitled', projectSnapshot(snapshot));
      onSaved({ path, copy: true });
    }),
  };
}

export function useSourceUpdates(onError: (message: string) => void) {
  const graph = useEditor((state) => state.graph);
  const generation = useEditor((state) => state.generation);
  const watched = JSON.stringify([...new Map([
    ...graph.library, ...graph.nodes.flatMap((node) => node.kind === 'image' ? [node.path] : []),
  ].map((path) => [pathKey(path), path])).values()]);
  const report = useRef(onError);
  report.current = onError;
  const queue = useRef(Promise.resolve());
  const dirtyPaths = useRef(new Set<string>());

  useEffect(() => {
    if (!isTauri()) return;
    const paths = JSON.parse(watched) as string[];
    const pathByKey = new Map(paths.map((path) => [pathKey(path), path]));
    for (const key of dirtyPaths.current) if (!pathByKey.has(key)) dirtyPaths.current.delete(key);
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const serial = new Map<string, number>();
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const refresh = async (path: string, flash: boolean) => {
      const key = pathKey(path);
      const request = (serial.get(key) ?? 0) + 1;
      serial.set(key, request);
      let result: Asset;
      try { result = await inspectImage(path); }
      catch (err) { result = { error: message(err) }; }
      if (cancelled || serial.get(key) !== request || useEditor.getState().generation !== generation) return;
      dirtyPaths.current.delete(key);
      useEditor.getState().putAsset(path, { ...result, flash: flash && !result.error });
      if (flash && !result.error) {
        const timer = setTimeout(() => {
          if (!cancelled && serial.get(key) === request) useEditor.getState().putAsset(path, result);
        }, 330);
        timers.set(key, timer);
      }
    };
    void listen<string>('source-changed', ({ payload }) => {
      const key = pathKey(payload);
      const path = pathByKey.get(key);
      if (!path || cancelled) return;
      dirtyPaths.current.add(key);
      serial.set(key, (serial.get(key) ?? 0) + 1);
      clearTimeout(timers.get(key));
      timers.set(key, setTimeout(() => { void refresh(path, true); }, 160));
    }).then(async (clean) => {
      if (cancelled) { clean(); return; }
      unlisten = clean;
      queue.current = queue.current.catch(() => {}).then(() => watchSources(paths));
      await queue.current.catch((err) => report.current(message(err)));
      const { assets } = useEditor.getState();
      const pending = paths.filter((path) => dirtyPaths.current.has(pathKey(path)) || !assets[pathKey(path)]);
      for (let i = 0; i < pending.length && !cancelled; i += 4) {
        await Promise.all(pending.slice(i, i + 4).map((path) => refresh(path, false)));
      }
    }).catch((err) => report.current(message(err)));
    return () => {
      cancelled = true;
      unlisten?.();
      for (const timeout of timers.values()) clearTimeout(timeout);
      const store = useEditor.getState();
      if (store.generation !== generation) return;
      for (const path of paths) {
        const asset = store.assets[pathKey(path)];
        if (asset?.flash) store.putAsset(path, { ...asset, flash: false });
      }
    };
  }, [watched, generation]);
}

