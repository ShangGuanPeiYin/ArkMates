const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { defaultAssetRoot, resolveAssetRoot, confirmAssetRoot, targetCatalog } = require('../src/main/assetRoot');
const { AssetCatalog } = require('../src/main/assetCatalog');
const { downloadCatalogIndex, downloadOperatorBatch } = require('../src/main/assetDownloader');
const selection = require('../src/renderer/skinSelection');

const index = JSON.stringify({ data: { '002_amiya': {
  name: '阿米娅', assetList: { '.atlas': 'a.atlas', '.skel': 'a.skel', '.png': 'a.png' },
} } });
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-root-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, '安装 目录');
  const userData = path.join(dir, 'profile');
  const options = { userData, packaged: true, appPath: path.join(app, 'resources', 'app.asar'),
    exe: path.join(app, 'ArkMates.exe'), platform: 'win32' };
  return { dir, app, userData, options, current: defaultAssetRoot(options) };
}

function prompt(current, responses, folder) {
  const messages = [];
  const controller = new AbortController();
  const dialog = {
    showMessageBox: async (_, opts) => {
      messages.push(opts);
      assert.ok(responses.length, 'unexpected confirmation');
      return { response: responses.shift() };
    },
    showOpenDialog: async (_, opts) => {
      assert.ok(opts.properties.includes('openDirectory') && opts.properties.includes('createDirectory'));
      return { canceled: !folder, filePaths: folder ? [folder] : [] };
    },
  };
  const run = () => confirmAssetRoot({ current, dialog, signal: controller.signal,
    parent: { isDestroyed: () => false }, action: '下载全部模型素材' });
  return { messages, controller, run };
}

test('first run proposes the Windows executable directory without touching disk, handles source and packaged platforms', t => {
  const { options, app, userData, current } = fixture(t);
  assert.equal(current, path.join(app, 'ark-models'));
  assert.equal(resolveAssetRoot('', current, userData), current);
  assert.equal(fs.existsSync(app), false);
  assert.equal(defaultAssetRoot({ ...options, packaged: false, appPath: app }), current);
  assert.equal(defaultAssetRoot({ ...options, platform: 'linux', appImage: path.join(app, 'pet.AppImage') }), current);
  for (const platform of ['linux', 'darwin']) {
    assert.equal(defaultAssetRoot({ ...options, platform }), path.join(userData, 'ark-models'));
  }
});

test('existing selection takes priority and a legacy index remains usable without copying files', t => {
  const { dir, current, userData } = fixture(t);
  const legacy = path.join(userData, 'ark-models');
  const custom = path.join(dir, 'ArkPets');
  for (const root of [legacy, current, custom]) {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'models_data.json'), index);
    assert.equal(resolveAssetRoot(custom, current, userData), root);
  }
  assert.equal(resolveAssetRoot(legacy, current, userData), legacy);
});

test('cancel, picker cancel, cancel after change and abort create no files or deployment', async t => {
  const { dir, current } = fixture(t);
  for (const p of [prompt(current, [2]), prompt(current, [1]), prompt(current, [1, 2], path.join(dir, 'other'))]) {
    assert.equal(await p.run(), null);
    assert.equal(p.messages[0].cancelId, 2);
    assert.ok(p.messages[0].detail.includes(current));
  }
  const p = prompt(current, [0]);
  const pending = p.run();
  p.controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(await selection.deploy({ id: 'cloud' }, {
    downloadOperator: async () => ({ ok: false, canceled: true }), updateConfig: assert.fail,
  }), null);
});

test('unwritable destination requires explicit re-selection and a second confirmation, no silent fallback', async t => {
  const { dir, app, current, userData } = fixture(t);
  fs.writeFileSync(app, 'not a directory');
  const other = path.join(dir, '素材');
  const p = prompt(current, [0, 0, 0], other);
  assert.equal(await p.run(), other);
  assert.equal(p.messages[1].type, 'warning');
  assert.ok(p.messages[2].detail.includes(other));
  assert.deepEqual(fs.readdirSync(other), []);
  assert.equal(fs.existsSync(userData), false);
});

test('confirmed index and changed model folder work offline, reuse cache and preserve existing indexes', async t => {
  const { dir, current } = fixture(t);
  const root = await prompt(current, [0]).run();
  assert.equal(root, current);
  await downloadCatalogIndex(root, { fetchImpl: async () => new Response(index) });
  const original = new AssetCatalog(root);
  assert.equal(targetCatalog(original, root), original);
  const other = path.join(dir, '素材');
  const p = prompt(root, [1, 0], other);
  const chosen = await p.run();
  assert.equal(p.messages.length, 2);
  assert.ok(p.messages[1].detail.includes(other));
  const target = targetCatalog(original, chosen);
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    return new Response(url.endsWith('.png') ? fs.readFileSync(path.join(__dirname, '../assets/icon.png')) : 'model data');
  };
  const download = () => downloadOperatorBatch(target.getAllEntries(), chosen, { fetchImpl });
  assert.equal((await download()).succeeded, 1);
  assert.equal((await download()).skipped, 1);
  assert.equal(calls.length, 3);
  assert.equal(new AssetCatalog(chosen).getCatalogMeta().downloadedCount, 1);
  assert.deepEqual(fs.readdirSync(root), ['models_data.json']);
  const existing = path.join(other, 'models_data.json');
  fs.writeFileSync(existing, 'invalid');
  assert.throws(() => targetCatalog(original, chosen), /索引不可用/);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'invalid');
});
