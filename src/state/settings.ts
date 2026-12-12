import { isTauri } from '@tauri-apps/api/core';
import { LazyStore } from '@tauri-apps/plugin-store';
import { defaultGraphKeys, normalizeGraphKeys } from './graphKeys';
import type { GraphKeys } from './graphKeys';

export const panels = {
  library: { reset: 240, min: 160, max: 420 },
  inspector: { reset: 340, min: 280, max: 600 },
  preview: { reset: 380, min: 200, max: 620 },
} as const;
export type Panel = keyof typeof panels;

export interface Settings {
  library: number;
  inspector: number;
  preview: number;
  lastProjectDir: string;
  lastImportDir: string;
  lastSaveDir: string;
  defaultSaveDir: string;
  lastCopyDir: string;
  skipOverwrite: boolean;
  graphKeys: GraphKeys;
}

export const defaultSettings: Settings = {
  library: panels.library.reset, inspector: panels.inspector.reset, preview: panels.preview.reset,
  lastProjectDir: '', lastImportDir: '', lastSaveDir: '', defaultSaveDir: '', lastCopyDir: '', skipOverwrite: false,
  graphKeys: defaultGraphKeys,
};

const nativeStore = new LazyStore('settings.json', { autoSave: false });
let changes: Partial<Settings> = {};
let saveQueue = Promise.resolve();

export function isSaveFolder(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(value);
}

export async function readSettings(): Promise<Settings> {
  let saved: Partial<Settings> = {};
  if (isTauri()) saved = await nativeStore.get<Partial<Settings>>('settings') ?? {};
  const result = { ...defaultSettings, ...saved, ...changes };
  for (const key of Object.keys(panels) as Panel[]) {
    const { reset, min, max } = panels[key];
    result[key] = Number.isFinite(result[key]) ? Math.min(max, Math.max(min, result[key])) : reset;
  }
  result.graphKeys = normalizeGraphKeys(result.graphKeys);
  if (!isSaveFolder(result.defaultSaveDir)) result.defaultSaveDir = '';
  return result;
}

export function saveSettings(patch: Partial<Settings>): Promise<void> {
  changes = { ...changes, ...patch };
  if (!isTauri()) return Promise.resolve();
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    const value = await readSettings();
    await nativeStore.set('settings', value);
    await nativeStore.save();
  });
  return saveQueue;
}
