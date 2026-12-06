import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const source = new URL('../examples/Rock_01/T_Rock_Albedo.png', import.meta.url);
const destination = new URL('../src/assets/alpha-guide/', import.meta.url);
const size = 128;
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const compare = process.argv.includes('--check');

function readDemoTexture() {
  const png = readFileSync(source);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (!png.subarray(0, 8).equals(signature) || png[24] !== 8 || png[25] !== 6) {
    throw new Error('The Rock_01 sample must be an 8-bit RGBA PNG.');
  }
  const chunks = [];
  for (let at = 8; at + 12 <= png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString('ascii', at + 4, at + 8) === 'IDAT') chunks.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const pixels = inflateSync(Buffer.concat(chunks));
  const stride = 1 + width * 4;
  if (pixels.length !== stride * height) throw new Error('Unexpected sample texture dimensions.');
  for (let y = 0; y < height; y++) {
    if (pixels[y * stride] !== 0) throw new Error('Regenerate Rock_01 with the supplied demo script before generating the alpha guide.');
  }
  return { width, height, pixels, stride };
}

function chunk(tag, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(tag, 4, 'ascii');
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, bytes.length - 4)), bytes.length - 4);
  return bytes;
}

function writeImage(name, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++) pixels.copy(rows, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  const contents = Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const path = new URL(name + '.png', destination);
  if (compare) {
    if (!readFileSync(path).equals(contents)) throw new Error('Outdated image in alpha guide: ' + name);
  } else writeFileSync(path, contents);
}

const sample = readDemoTexture();
const names = ['straight-rgb', 'premultiplied-rgb', 'alpha', 'straight-view', 'premultiplied-view', 'double-alpha'];
const [straight, premultiplied, alpha, straightView, premultipliedView, doubleAlpha] =
  names.map(() => Buffer.alloc(size * size * 3));
const byte = (value) => Math.round(Math.max(0, Math.min(255, value)));
let edgeSamples = 0;
let maxCorrectDifference = 0;
let maxDoubleDifference = 0;
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const dst = (y * size + x) * 3;
    const sourceX = Math.floor(sample.width * (0.12 + x / size * 0.76));
    const sourceY = Math.floor(sample.height * (0.12 + y / size * 0.76));
    const src = sourceY * sample.stride + 1 + sourceX * 4;
    const dx = (x + .5 - size / 2) / 51;
    const dy = (y + .5 - size / 2) / 56;
    const angle = Math.atan2(dy, dx);
    const radius = Math.hypot(dx, dy) + .05 * Math.sin(angle * 5) + .025 * Math.cos(angle * 8);
    const t = Math.max(0, Math.min(1, (1 - radius) / .42));
    const alphaByte = byte(255 * t * t * (3 - 2 * t));
    const opacity = alphaByte / 255;
    const background = ((x >>> 3) + (y >>> 3)) % 2 ? 214 : 237;
    if (alphaByte > 0 && alphaByte < 255) edgeSamples++;
    for (let ch = 0; ch < 3; ch++) {
      const color = byte(14 + sample.pixels[src + ch] * 1.36);
      const stored = byte(color * opacity);
      const behind = background * (1 - opacity);
      straight[dst + ch] = color;
      premultiplied[dst + ch] = stored;
      alpha[dst + ch] = alphaByte;
      straightView[dst + ch] = byte(color * opacity + behind);
      premultipliedView[dst + ch] = byte(stored + behind);
      doubleAlpha[dst + ch] = byte(stored * opacity + behind);
      maxCorrectDifference = Math.max(maxCorrectDifference, Math.abs(premultipliedView[dst + ch] - straightView[dst + ch]));
      maxDoubleDifference = Math.max(maxDoubleDifference, straightView[dst + ch] - doubleAlpha[dst + ch]);
    }
  }
}

if (edgeSamples < 1500 || maxCorrectDifference > 1 || maxDoubleDifference < 25) {
  throw new Error('The alpha guide does not show a clear, correctly composited transition.');
}
if (!compare) mkdirSync(destination, { recursive: true });
[straight, premultiplied, alpha, straightView, premultipliedView, doubleAlpha]
  .forEach((pixels, i) => writeImage(names[i], pixels));
console.log('Verified ' + edgeSamples + ' feathered pixels. Correct composites differ by up to ' +
  maxCorrectDifference + ' intensity step. Double alpha darkens the edge by up to ' + maxDoubleDifference + '.');
