import { mkdirSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const dir = new URL('../examples/Rock_01/', import.meta.url);
mkdirSync(dir, { recursive: true });
const save = (name, data) => writeFileSync(new URL(name, dir), data);
const size = 1024;
const area = size * size;
const albedo = Buffer.alloc(area * 4);
const rough = Buffer.alloc(area);
const ao = Buffer.alloc(area);
const height = Buffer.alloc(area * 2);

const clamp = (v, max) => Math.round(Math.max(0, Math.min(max, v)));
const ring = (x, y, tile, cx, cy) => Math.hypot((x % tile) / tile - cx, (y % tile) / tile - cy);

for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const p = y * size + x;
    const pattern = (Math.sin(x * 0.035) * Math.cos(y * 0.05) + 1) * 0.5;
    const grain = ((Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263)) >>> 24) / 255;
    const warm = 16 * pattern + 9 * grain
      + (ring(x, y, 37, 0.3, 0.3) < 0.18 ? 37 : 0)
      - (ring(x, y, 53, 0.7, 0.6) < 0.22 ? 13 : 0);
    const ellipse = Math.hypot((x / size - 0.5) / 0.38, (y / size - 0.5) / 0.46);
    albedo[p * 4] = clamp(90 + warm, 255);
    albedo[p * 4 + 1] = clamp(69 + warm * 0.8, 255);
    albedo[p * 4 + 2] = clamp(48 + warm * 0.7, 255);
    albedo[p * 4 + 3] = clamp((1 - ellipse) / 0.03 * 255, 255);
    rough[p] = clamp(142 + 43 * pattern + 12 * grain + (ring(x, y, 51, 0.34, 0.31) < 0.23 ? 28 : 0), 255);
    ao[p] = clamp(237 - 170 * Math.min(1, ring(x, y, 68, 0.5, 0.5) ** 2 * 2.8) + 9 * grain, 255);
    height.writeUInt16BE(clamp(6500 + 42000 * pattern + 5000 * grain, 65535), p * 2);
  }
}

function chunk(tag, data) {
  const name = Buffer.from(tag);
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  name.copy(bytes, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, bytes.length - 4)), bytes.length - 4);
  return bytes;
}

function png(name, data, bytesPerPixel, depth, color) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = depth;
  header[9] = color;
  const row = size * bytesPerPixel;
  const scanlines = Buffer.alloc((row + 1) * size);
  for (let y = 0; y < size; y++) data.copy(scanlines, y * (row + 1) + 1, y * row, (y + 1) * row);
  save(name, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0)),
  ]));
}

png('T_Rock_Albedo.png', albedo, 4, 8, 6);
png('T_Rock_Height.png', height, 2, 16, 0);

const tga = Buffer.alloc(18);
tga[2] = 3;
tga.writeUInt16LE(size, 12);
tga.writeUInt16LE(size, 14);
tga[16] = 8;
tga[17] = 0x20;
save('T_Rock_Rough.tga', Buffer.concat([tga, rough]));

const tags = [[256, 4, size], [257, 4, size], [258, 3, 8], [259, 3, 1], [262, 3, 1],
  [273, 4, 0], [277, 3, 1], [278, 4, size], [279, 4, area]];
const tiff = Buffer.alloc(14 + tags.length * 12);
tiff.write('II', 0);
tiff.writeUInt16LE(42, 2);
tiff.writeUInt32LE(8, 4);
tiff.writeUInt16LE(tags.length, 8);
tags.forEach(([tag, type, value], i) => {
  const offset = 10 + i * 12;
  tiff.writeUInt16LE(tag, offset);
  tiff.writeUInt16LE(type, offset + 2);
  tiff.writeUInt32LE(1, offset + 4);
  tiff.writeUInt32LE(tag === 273 ? tiff.length : value, offset + 8);
});
save('T_Rock_AO.tif', Buffer.concat([tiff, ao]));

const nodes = [
  ['albedo', 'T_Rock_Albedo.png', 'RGBA', 'PNG', 30],
  ['rough', 'T_Rock_Rough.tga', 'GRAY', 'TGA', 210],
  ['ao', 'T_Rock_AO.tif', 'GRAY', 'TIFF', 390],
].map(([id, path, layout, format, y]) => ({
  id, kind: 'image', path, position: { x: 40, y },
  info: { width: size, height: size, bitDepth: 8, layout, format },
}));
const connection = (nodeId, channel, invert = false) => ({ source: { nodeId, channel }, invert, fill: channel === 'A' ? 1 : 0 });
const project = {
  version: 1, nodes,
  outputs: [{
    id: 'mra', kind: 'output', name: 'T_Rock_MRA', position: { x: 540, y: 150 },
    inputs: { r: connection('ao', 'R'), g: connection('rough', 'R', true),
      b: { source: null, invert: false, fill: 0 }, a: connection('albedo', 'A') },
    export: { format: 'png', size: 'source', bitDepth: 8, jpgQuality: 95,
      straightAlpha: true, saveDir: 'Packed', alsoCopy: false, copyDir: '' },
  }],
  view: { x: 0, y: 0, zoom: 1 },
  library: [...nodes.map(({ path }) => path), 'T_Rock_Height.png'],
};
save('Rock_01.cpk', JSON.stringify(project, null, 2) + '\n');
