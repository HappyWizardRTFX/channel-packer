import importFormats from '../assets/import-formats.json';

const extensions = new Set(importFormats.flatMap((format) => format.extensions));

function isImage(file: File) {
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  return file.type.startsWith('image/') || extensions.has(extension);
}

export class PasteQueue {
  private tail?: Promise<void>;

  get pending() { return this.tail !== undefined; }

  add(importImage: () => Promise<void>): Promise<void> {
    const imported = (this.tail ?? Promise.resolve()).then(importImage);
    const finish = () => { if (this.tail === settled) this.tail = undefined; };
    const settled = imported.then(finish, finish);
    this.tail = settled;
    return imported;
  }

  async wait() {
    while (this.tail) await this.tail;
  }
}

// Capture the File during the paste event while the data store is readable.
export function clipboardImage(data: Pick<DataTransfer, 'items' | 'files'>): File | null {
  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file && isImage(file)) return file;
  }
  return Array.from(data.files).find(isImage) ?? null;
}
