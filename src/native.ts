import { invoke } from '@tauri-apps/api/core';
import type { Asset, Extent, Info, Project } from './state/model';

import importFormats from './assets/import-formats.json';

export const imageFilter = { name: 'Images', extensions: importFormats.flatMap((format) => format.extensions) };
export const importFormatLabel = importFormats.map((format) => format.label).join(' · ');
export const projectFilter = { name: 'Channel Packer project', extensions: ['cpk'] };

export const scanImages = (paths: string[]) => invoke<{ paths: string[]; errors: string[] }>('scan_images', { paths });

function readImageProxy(buffer: ArrayBuffer): { path: string; asset: Asset } {
  const start = 4;
  const size = new DataView(buffer).getUint32(0, true);
  const text = new TextDecoder().decode(new Uint8Array(buffer, start, size));
  const header = JSON.parse(text) as { path: string; info: Info; preview: Extent; thumbnail: Extent; range: [number, number][] };
  const previewStart = start + size;
  const previewSize = header.preview[0] * header.preview[1] * 4;
  const thumbSize = header.thumbnail[0] * header.thumbnail[1] * 4;
  if (previewStart + previewSize + thumbSize !== buffer.byteLength) throw Error('Invalid image proxy length');
  return {
    path: header.path,
    asset: {
      info: header.info,
      preview: { size: header.preview, range: header.range, pixels: new Uint8Array(buffer, previewStart, previewSize) },
      thumbnail: { size: header.thumbnail, pixels: new Uint8Array(buffer, previewStart + previewSize, thumbSize) },
    },
  };
}

export async function inspectImage(path: string): Promise<Asset> {
  return readImageProxy(await invoke<ArrayBuffer>('image_proxy', { path })).asset;
}

export async function importClipboardImage(file: File) {
  if (!file.size || file.size > 256 * 1024 * 1024) throw Error('Clipboard images must contain image data and be at most 256 MiB.');
  const extension = file.name.match(/\.([a-z0-9]{1,10})$/i)?.[1].toLowerCase() ?? (file.type === 'image/svg+xml' ? 'svg' : '');
  const buffer = await invoke<ArrayBuffer>('paste_image', await file.arrayBuffer(), { headers: { 'x-image-extension': extension } });
  return readImageProxy(buffer);
}

export const readProject = (path: string) => invoke<Project>('load_project', { path });
export const projectExists = (path: string) => invoke<boolean>('project_exists', { path });
export const writeProject = (path: string, project: Project, overwrite: boolean) =>
  invoke<void>('save_project', { path, project, overwrite });
export const copyProject = (parent: string, name: string, project: Project) =>
  invoke<string>('copy_project', { parent, name, project });
export const demoProject = () => invoke<string>('demo_project_path');
export const watchSources = (paths: string[]) => invoke<void>('watch_sources', { paths });
export const openFolder = (path: string) => invoke<void>('open_output_folder', { path });

export interface ExportReport { path: string; error?: string; }
export const exportPlan = (project: Project, ids: string[]) =>
  invoke<{ existing: string[]; overwritesSource: boolean }>('plan_exports', { project, ids });
export const exportFiles = (project: Project, ids: string[], approved: string[]) =>
  invoke<ExportReport[]>('export_outputs', { project, ids, approved });

export const message = (err: unknown) => err instanceof Error ? err.message : String(err);
