import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { crc32, inflateSync } from 'node:zlib';

const asset = name => new URL('../public/' + name, import.meta.url);
const master = (await readFile(asset('it-notifier-mark.svg'), 'utf8')).replaceAll('\r\n', '\n');
const favicon = master.replace('<rect ', '<rect rx="28" ');
const icons = new Map([
  ['apple-touch-icon.png', 180],
  ['pwa-192x192.png', 192],
  ['pwa-512x512.png', 512],
  ['pwa-maskable-512x512.png', 512],
  ['it-notifier-1024.png', 1024],
]);
const brands = (await readdir(asset('brands'))).filter(name => name.endsWith('.svg'));
const notificationIcon = (name, dark = false) =>
  asset('notifications/' + (dark ? 'dark/' : '') + name.replace(/\.svg$/, '.png'));

// Match the app surfaces. Lift low-contrast strokes without changing the source marks.
const darkFills = new Map([
  ['#4479A1', '#83C5F0'], ['#4169E1', '#8BABFF'], ['#0078D4', '#48ACF5'],
  ['#a91d22', '#EE4D50'], ['#ee352c', '#FF6A60'],
]);
const sizes = [16, 32, 48];

// Chromium emits non-interlaced 8-bit RGB, or RGBA for the rounded favicon.
function checkPng(bytes, size, alpha = false) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const data = [];
  let offset = 8;
  let ended = false;
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const end = offset + 8 + length;
    assert(end + 4 <= bytes.length, 'Truncated ' + type);
    assert.equal(crc32(bytes.subarray(offset + 4, end)), bytes.readUInt32BE(end), type + ' checksum');
    if (offset === 8) assert.equal(type, 'IHDR');
    if (type === 'IHDR') {
      assert.equal(offset, 8);
      assert.equal(length, 13);
      assert.equal(bytes.readUInt32BE(16), size);
      assert.equal(bytes.readUInt32BE(20), size);
      assert.deepEqual([...bytes.subarray(24, 29)], [8, alpha ? 6 : 2, 0, 0, 0]);
    }
    assert.notEqual(type, 'tRNS');
    if (type === 'IDAT') data.push(bytes.subarray(offset + 8, end));
    offset = end + 4;
    if (type === 'IEND') {
      assert.equal(length, 0);
      ended = true;
      break;
    }
  }
  assert(ended && offset === bytes.length, 'Invalid PNG end');
  const stride = size * (alpha ? 4 : 3) + 1;
  const rows = inflateSync(Buffer.concat(data), { maxOutputLength: size * stride });
  assert.equal(rows.length, size * stride);
  for (let i = 0; i < rows.length; i += stride) assert(rows[i] <= 4, 'Invalid PNG row filter');
}

// ICO directory followed by one PNG frame per size.
function icoDirectory(frames) {
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  frames.forEach((frame, i) => {
    const entry = 6 + i * 16;
    header[entry] = header[entry + 1] = sizes[i];
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(frame.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  });
  return header;
}

async function generate() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1, offline: true });
    await page.setContent('<style>body{margin:0}img{display:block;width:100vw;height:100vh}</style><img>');
    async function render(svg, size, alpha = false) {
      await page.setViewportSize({ width: size, height: size });
      await page.locator('img').evaluate(async (image, source) => {
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source);
        await image.decode();
      }, svg);
      const png = await page.screenshot({ omitBackground: alpha });
      checkPng(png, size, alpha);
      return png;
    }

    if (process.argv.includes('--notifications')) {
      await mkdir(asset('notifications/dark'), { recursive: true });
      await page.addStyleTag({ content: 'body{padding:8vw}img{width:84vw;height:84vh}' });
      for (const dark of [false, true]) {
        await page.evaluate(bg => { document.body.style.background = bg; }, dark ? '#111C24' : '#FFFFFF');
        for (const name of brands) {
          const svg = await readFile(asset('brands/' + name), 'utf8');
          const mark = dark ? svg.replace(/#[0-9a-f]{6}/gi, fill => darkFills.get(fill) ?? fill) : svg;
          await writeFile(notificationIcon(name, dark), await render(mark, 192));
        }
      }
      return;
    }

    const files = new Map([['favicon.svg', favicon]]);
    for (const [name, size] of icons) {
      // Pulse already fits the safe circle. Retain a separate manifest resource.
      files.set(name, await render(master, size));
    }
    const frames = [];
    for (const size of sizes) frames.push(await render(favicon, size, true));
    files.set('favicon.ico', Buffer.concat([icoDirectory(frames), ...frames]));
    for (const [name, content] of files) await writeFile(asset(name), content);
  } finally {
    await browser.close();
  }
}

if (process.argv.includes('--generate') || process.argv.includes('--notifications')) await generate();
for (const name of brands) {
  const light = await readFile(notificationIcon(name));
  const dark = await readFile(notificationIcon(name, true));
  checkPng(light, 192);
  checkPng(dark, 192);
  assert(!light.equals(dark), 'Identical light and dark icons for ' + name);
}
assert.equal((await readFile(asset('favicon.svg'), 'utf8')).replaceAll('\r\n', '\n'), favicon,
  'The master has changed. Run npm run icons:generate.');
for (const [name, size] of icons) {
  try {
    checkPng(await readFile(asset(name)), size);
  } catch (cause) {
    throw new Error('Invalid icon ' + name, { cause });
  }
}
const ico = await readFile(asset('favicon.ico'));
const frames = sizes.map((size, i) => {
  const offset = ico.readUInt32LE(18 + 16 * i);
  const frame = ico.subarray(offset, offset + ico.readUInt32LE(14 + 16 * i));
  checkPng(frame, size, true);
  return frame;
});
assert(ico.equals(Buffer.concat([icoDirectory(frames), ...frames])), 'Invalid ICO directory');
console.log('Verified Pulse SVG pair, five opaque PNGs and three ICO frames. Verified ' + brands.length + ' pairs of notification icons.');
