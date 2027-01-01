const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { FurnitureLibrary, inspect } = require('../src/main/furnitureLibrary');
const catalog = require('../src/main/furnitureCatalog.json');
const { build } = require('../package.json');

const directory = path.join(__dirname, '..', 'assets', 'furniture');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
const annotations = [
  ...require('../scripts/furniture-chairs.json'),
  ...require('../scripts/furniture-lounges.json'),
];

test('the bundled furniture manifest, annotations and WebP files cover the same catalog', () => {
  assert.equal(manifest.version, 1);
  const ids = catalog.map(row => row.id).sort();
  assert.deepEqual(manifest.items.map(row => row.id).sort(), ids);
  assert.deepEqual(annotations.map(row => row.id).sort(), ids);
  assert.equal(manifest.items.find(row => row.id === 'furni_s1_sofa_01')?.front, true,
    'The low sofa needs a foreground for its armrests');
  const marks = new Map(annotations.map(row => [row.id, row]));
  const extraForegrounds = new Set(['furni_higashiYard_seat_01', 'furni_tradeLounge_chair_01']);
  const files = new Set(fs.readdirSync(directory).filter(file => /\.(?:png|webp)$/i.test(file)));
  for (const { id, seat, bed, pillow, center, front } of manifest.items) {
    const mark = marks.get(id);
    assert.ok(Number.isFinite(seat) && seat > 0 && seat < 1, id + ' seat');
    assert.ok(Number.isFinite(bed) && bed > 0 && bed < 1, id + ' bed');
    assert.ok(Number.isFinite(pillow) && pillow >= .1 && pillow <= .9, id + ' pillow');
    if (mark.center != null || center != null) {
      assert.ok(Number.isFinite(center) && center >= .1 && center <= .9, id + ' center');
    }
    // The old catalog polygons and the new 3D views have different occlusions.
    assert.equal(front, Boolean(mark.front?.length) || extraForegrounds.has(id), id + ' foreground annotation');
    assert.equal(front, files.has(id + '.front.webp'), id + ' front');
    assert.ok(files.delete(id + '.back.webp'), id + ' missing back');
    if (front) assert.ok(files.delete(id + '.front.webp'), id + ' missing front');
  }
  assert.deepEqual([...files], [], 'Unexpected furniture images');
});

test('electron-builder copies the furniture pack to the external assets directory', () => {
  const assets = build.extraResources.find(entry => entry.from === 'assets' && entry.to === 'assets');
  assert.ok(assets);
  for (const pattern of ['manifest.json', 'NOTICE.md', '*.back.webp', '*.front.webp']) {
    assert.ok(assets.filter.includes('furniture/' + pattern), pattern);
  }
  assert.ok(!assets.filter.some(pattern => /^furniture\/.*\.png$/.test(pattern)));
  assert.ok(fs.readFileSync(path.join(directory, 'NOTICE.md'), 'utf8').trim(), 'Empty furniture notice');
});

function readLayer(id, layer) {
  const name = id + '.' + layer + '.webp';
  const bytes = fs.readFileSync(path.join(directory, name));
  assert.equal(bytes.toString('latin1', 8, 16), 'WEBPVP8L', name + ' must be lossless WebP');
  return bytes;
}

test('HD furniture uses the target canvas width or scales down at the height limit', () => {
  const library = new FurnitureLibrary(path.join(directory, 'no-user-library'), null, null, directory);
  for (const { id, kind, ratio } of library.items()) {
    const { w: width, h: height } = inspect(readLayer(id, 'back'));
    const target = kind === 'chair' ? 640 : 1024;
    assert.ok(width > 0 && height > 0 && width <= target && height <= 1200, id);
    assert.ok(width === target || height === 1200, id + ' undersized ' + width + '×' + height);
    assert.equal(ratio, width / height, id + ' displayed aspect ratio');
  }
});

test('every furniture sprite has a clear border and each front copies a proper subset of its back', async () => {
  const { decode: decodeWebP } = await import('@jsquash/webp');
  async function decode(id, layer) {
    const { width, height, data } = await decodeWebP(readLayer(id, layer));
    assert.equal(data.byteLength, width * height * 4, id + ' ' + layer + ' RGBA');
    return { width, height, data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) };
  }
  for (const { id, front } of manifest.items) {
    const { width, height, data } = await decode(id, 'back');
    let visible = 0, translucent = 0;
    for (let i = 0; i < width * height; i++) {
      const alpha = data[4 * i + 3];
      if (!alpha) continue;
      visible++;
      if (alpha < 255) translucent++;
      if (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1) {
        assert.fail(id + ' touches the edge at pixel ' + i);
      }
    }
    assert.ok(visible, id + ' empty back');
    assert.ok(translucent, id + ' missing semi-transparent pixels');
    if (!front) continue;
    const overlay = await decode(id, 'front');
    assert.equal(overlay.width, width, id);
    assert.equal(overlay.height, height, id);
    let covered = 0;
    for (let offset = 0; offset < data.length; offset += 4) {
      if (!overlay.data[offset + 3]) continue;
      covered++;
      if (overlay.data.readUInt32BE(offset) !== data.readUInt32BE(offset)) {
        assert.fail(id + ' mismatched RGBA at pixel ' + offset / 4);
      }
    }
    assert.ok(covered > 0 && covered < visible, id + ' empty or full front');
  }
});

test('a fresh library serves every built-in layer and its calibrated contact points', async () => {
  const library = new FurnitureLibrary(path.join(directory, 'no-user-library'), null, null, directory);
  const items = library.items();
  assert.deepEqual(items.map(row => row.id), catalog.map(row => row.id));
  const entries = new Map(manifest.items.map(row => [row.id, row]));
  for (const item of items) {
    const { id } = item;
    const entry = entries.get(id);
    assert.equal(item.source, 'builtin', id);
    assert.equal(item.hasBuiltin, true, id);
    for (const key of ['seat', 'bed', 'pillow']) {
      assert.equal(item[key], entry[key], id + ' ' + key);
    }
    if (entry.center != null) assert.equal(item.center, entry.center, id + ' center');
    assert.equal(Boolean(item.front), entry.front, id);
    for (const layer of entry.front ? ['back', 'front'] : ['back']) {
      const name = id + '.' + layer + '.webp';
      const url = new URL(item[layer]);
      assert.equal(url.protocol, 'arkpet:', name);
      assert.equal(url.hostname, 'furniture', name);
      assert.equal(url.pathname, '/' + id + '/' + layer, name);
      const response = await library.response(url);
      assert.equal(response.status, 200, name);
      assert.equal(response.headers.get('content-type'), 'image/webp', name);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.ok(bytes.equals(fs.readFileSync(path.join(directory, name))), name);
    }
  }
});
