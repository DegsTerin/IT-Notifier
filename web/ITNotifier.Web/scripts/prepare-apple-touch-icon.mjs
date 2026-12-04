import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const encodedIcon = (await readFile(
  resolve(scriptDirectory, 'assets/apple-touch-icon.png.base64'),
  'utf8',
)).replace(/\s+/g, '');

if (!encodedIcon || !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedIcon)) {
  throw new Error('The Apple touch icon source is not valid Base64.');
}

const icon = Buffer.from(encodedIcon, 'base64');
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

if (icon.length < 33 || !icon.subarray(0, 8).equals(pngSignature)) {
  throw new Error('The Apple touch icon source is not a valid PNG.');
}

const width = icon.readUInt32BE(16);
const height = icon.readUInt32BE(20);
if (width !== 180 || height !== 180) {
  throw new Error(`Expected a 180x180 Apple touch icon, received ${width}x${height}.`);
}

let offset = 8;
let hasTransparency = false;
let foundEnd = false;
while (offset + 12 <= icon.length) {
  const chunkLength = icon.readUInt32BE(offset);
  const chunkType = icon.toString('ascii', offset + 4, offset + 8);
  if (chunkType === 'tRNS') hasTransparency = true;
  offset += chunkLength + 12;
  if (offset > icon.length) {
    throw new Error(`The Apple touch icon contains a truncated PNG chunk: ${chunkType}.`);
  }
  if (chunkType === 'IEND') {
    foundEnd = true;
    break;
  }
}

if (!foundEnd || hasTransparency || icon[25] !== 2) {
  throw new Error('The Apple touch icon must be a complete RGB PNG without transparency.');
}

const outputPath = resolve(scriptDirectory, '../public/apple-touch-icon.png');
await writeFile(outputPath, icon);
console.log(`Prepared opaque Apple touch icon: ${width}x${height}, ${icon.length} bytes.`);
