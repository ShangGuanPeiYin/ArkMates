const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const { FurnitureLibrary } = require('../src/main/furnitureLibrary');
const catalog = require('../src/main/furnitureCatalog.json');
const { build } = require('../package.json');

const directory = path.join(__dirname, '..', 'assets', 'furniture');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
const annotations = [
  ...require('../scripts/furniture-chairs.json'),
  ...require('../scripts/furniture-lounges.json'),
];

test('the bundled furniture manifest, annotations and PNG files cover the same catalog', () => {
  assert.equal(manifest.version, 1);
  const ids = catalog.map(row => row.id).sort();
  assert.deepEqual(manifest.items.map(row => row.id).sort(), ids);
  assert.deepEqual(annotations.map(row => row.id).sort(), ids);
  const marks = new Map(annotations.map(row => [row.id, row]));
  const files = new Set(fs.readdirSync(directory).filter(file => /\.png$/i.test(file)));
  for (const { id, seat, bed, pillow, center, front } of manifest.items) {
    const mark = marks.get(id);
    assert.ok(Number.isFinite(seat) && seat > 0 && seat < 1, id + ' seat');
    assert.ok(Number.isFinite(bed) && bed > 0 && bed < 1, id + ' bed');
    assert.ok(Number.isFinite(pillow) && pillow >= .1 && pillow <= .9, id + ' pillow');
    if (mark.center != null || center != null) {
      assert.ok(Number.isFinite(center) && center >= .1 && center <= .9, id + ' center');
    }
    assert.equal(front, Boolean(mark.front?.length), id + ' front');
    assert.ok(files.delete(id + '.back.png'), id + ' missing back');
    if (front) assert.ok(files.delete(id + '.front.png'), id + ' missing front');
  }
  assert.deepEqual([...files], [], 'Unexpected furniture images');
});

test('electron-builder copies the furniture pack to the external assets directory', () => {
  const assets = build.extraResources.find(entry => entry.from === 'assets' && entry.to === 'assets');
  assert.ok(assets);
  for (const pattern of ['manifest.json', 'NOTICE.md', '*.back.png', '*.front.png']) {
    assert.ok(assets.filter.includes('furniture/' + pattern), pattern);
  }
  assert.ok(fs.readFileSync(path.join(directory, 'NOTICE.md'), 'utf8').trim(), 'Empty furniture notice');
});

function decode(id, layer) {
  return PNG.sync.read(fs.readFileSync(path.join(directory, id + '.' + layer + '.png')));
}

test('every furniture sprite has a clear border and each front copies a proper subset of its back', () => {
  for (const { id, front } of manifest.items) {
    const { width, height, data } = decode(id, 'back');
    let visible = 0;
    for (let i = 0; i < width * height; i++) {
      if (!data[4 * i + 3]) continue;
      visible++;
      if (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1) {
        assert.fail(id + ' touches the edge at pixel ' + i);
      }
    }
    assert.ok(visible, id + ' empty back');
    if (!front) continue;
    const overlay = decode(id, 'front');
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
      const name = id + '.' + layer + '.png';
      const url = new URL(item[layer]);
      assert.equal(url.protocol, 'arkpet:', name);
      assert.equal(url.hostname, 'furniture', name);
      assert.equal(url.pathname, '/' + id + '/' + layer, name);
      const response = await library.response(url);
      assert.equal(response.status, 200, name);
      assert.equal(response.headers.get('content-type'), 'image/png', name);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.ok(bytes.equals(fs.readFileSync(path.join(directory, name))), name);
    }
  }
});
