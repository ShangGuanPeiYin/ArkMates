const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {
  defaultAssetRoot, resolveAssetRoot, loadAssetLibrary, openAssetLibrary, pickerDefaultPath,
  confirmAssetRoot, targetCatalog,
} = require('../src/main/assetRoot');
const { AssetCatalog } = require('../src/main/assetCatalog');
const { validateIndex } = require('../src/main/assetValidation');
const { ConfigStore } = require('../src/main/configStore');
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

function writeIndex(root, content = index) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'models_data.json'), content);
}

function prompt(current, responses, folder, options = {}) {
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
  const run = () => confirmAssetRoot({ ...options, current, dialog, signal: controller.signal,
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
    writeIndex(root);
    assert.equal(resolveAssetRoot(custom, current, userData), root);
  }
  assert.equal(resolveAssetRoot(legacy, current, userData), legacy);
});

test('an update preserves the selected library across a changed install path, offline drive and reconnect', t => {
  const { dir, current, userData, options } = fixture(t);
  const file = path.join(userData, 'config.json');
  const upgraded = defaultAssetRoot({ ...options, exe: path.join(dir, '新版', 'ArkMates.exe') });
  const custom = path.join(dir, '自选 素材');
  const offline = custom + '.offline';
  const legacy = path.join(userData, 'ark-models');
  const start = proposed => {
    const store = new ConfigStore(file);
    const { catalog, remember } = loadAssetLibrary({ configured: store.getAll().arkPetsRoot, proposed, userData });
    if (remember) store.update({ arkPetsRoot: remember });
    return catalog.arkPetsRoot;
  };
  writeIndex(current);
  assert.equal(start(current), current);
  writeIndex(upgraded);
  assert.equal(start(upgraded), current);
  writeIndex(custom);
  new ConfigStore(file).update({ arkPetsRoot: openAssetLibrary(custom).arkPetsRoot });
  assert.equal(start(upgraded), custom);
  const saved = fs.readFileSync(file, 'utf8');
  fs.renameSync(custom, offline);
  assert.equal(start(upgraded), upgraded);
  writeIndex(legacy);
  writeIndex(upgraded, '{}');
  assert.equal(start(upgraded), legacy);
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
  fs.renameSync(offline, custom);
  assert.equal(openAssetLibrary(custom).getCatalogMeta().totalCount, 1);
  assert.equal(start(upgraded), custom);
});

test('startup skips invalid indexes and remembers a discovered library only without a saved path', t => {
  const { dir, current: proposed, userData } = fixture(t);
  const legacy = path.join(userData, 'ark-models');
  const chosen = path.join(dir, '自选');
  const start = configured => loadAssetLibrary({ configured, proposed, userData });
  writeIndex(chosen, '{');
  writeIndex(proposed, '{"data":{}}');
  writeIndex(legacy);
  const fallback = start(chosen);
  assert.equal(fallback.catalog.arkPetsRoot, legacy);
  assert.equal(fallback.remember, '');
  assert.equal(start('').remember, '');
  const model = path.join(legacy, 'models', '002_amiya');
  fs.mkdirSync(model, { recursive: true });
  fs.writeFileSync(path.join(model, 'a.atlas'), 'a.png');
  fs.writeFileSync(path.join(model, 'a.skel'), 'test');
  fs.copyFileSync(path.join(__dirname, '../assets/icon.png'), path.join(model, 'a.png'));
  for (const invalid of ['', null, undefined, 123, {}, []]) {
    assert.equal(start(invalid).remember, legacy);
  }
  writeIndex(legacy, '{}');
  const empty = start(chosen);
  assert.equal(empty.catalog.arkPetsRoot, proposed);
  assert.equal(empty.catalog.hasIndex, false);
  assert.equal(empty.remember, '');
  writeIndex(proposed);
  empty.catalog.load();
  assert.ok(empty.catalog.getEntry('002_amiya'));
});

test('the same broken index is read once when configured, installation and legacy paths coincide', t => {
  const { userData } = fixture(t);
  const proposed = path.join(userData, 'ark-models');
  writeIndex(proposed, '{}');
  const read = t.mock.method(fs, 'readFileSync');
  const { catalog } = loadAssetLibrary({ configured: proposed + path.sep, proposed, userData });
  assert.equal(catalog.hasIndex, false);
  assert.equal(read.mock.calls.filter(call => call.arguments[0] === path.join(proposed, 'models_data.json')).length, 1);
});

test('picking or reconnecting requires a usable index but no previously downloaded files', t => {
  const { dir, app, current } = fixture(t);
  const custom = path.join(dir, '自选素材');
  assert.equal(pickerDefaultPath(custom, current, current), app);
  assert.throws(() => openAssetLibrary(custom), /未找到 models_data\.json.*重试/);
  writeIndex(current);
  assert.equal(pickerDefaultPath(custom, current, current), current);
  assert.equal(pickerDefaultPath(path.join(current, 'models_data.json'), current, current), current);
  for (const invalid of ['', '{', '{}', '{"data":{"missing":{"type":"Enemy"}}}']) {
    writeIndex(custom, invalid);
    assert.throws(() => openAssetLibrary(custom), /索引不可用.*重试/);
  }
  writeIndex(custom, '\uFEFF' + index);
  assert.equal(pickerDefaultPath(custom, current, current), custom);
  const catalog = openAssetLibrary(custom);
  assert.ok(catalog.hasIndex);
  assert.equal(catalog.getCatalogMeta().downloadedCount, 0);
  assert.ok(catalog.getEntry('002_amiya'));
});

test('local and downloaded indexes both reject arrays instead of treating offsets as model IDs', t => {
  const { current } = fixture(t);
  const array = JSON.stringify({ data: Object.values(JSON.parse(index).data) });
  writeIndex(current, array);
  assert.throws(() => validateIndex(Buffer.from(array)), /索引结构无效/);
  assert.equal(new AssetCatalog(current).hasIndex, false);
  assert.throws(() => openAssetLibrary(current), /索引不可用/);
});

test('unexpected optional labels in an otherwise usable library cannot break either search', t => {
  const { current } = fixture(t);
  const library = JSON.parse(index);
  Object.assign(library.data['002_amiya'], {
    name: 123, appellation: [], skinGroupId: {}, skinGroupName: false, sortTags: ['Skinned', 123],
  });
  writeIndex(current, JSON.stringify(library));
  const catalog = openAssetLibrary(current);
  assert.equal(catalog.search('amiya')[0].name, '002_amiya');
  assert.deepEqual(catalog.searchGroups('默认服装')[0].sortTags, ['Skinned']);
});

test('Windows suggests changing the C drive target only until a folder is chosen', async t => {
  const { dir } = fixture(t);
  const options = { platform: 'win32', preferOtherDrive: true };
  const other = path.join(dir, '素材');
  for (const current of ['C:\\ArkMates\\ark-models', 'c:/ArkMates/ark-models']) {
    const p = prompt(current, [1, 0], other, options);
    assert.equal(await p.run(), other);
    const [first, second] = p.messages;
    assert.equal(first.buttons[first.defaultId], '更改目录…');
    assert.match(first.detail, /C 盘/);
    assert.match(first.buttons[0], /C 盘/);
    assert.equal(second.buttons[second.defaultId], '确认下载');
    assert.doesNotMatch(second.detail, /建议/);
  }
  const keepC = prompt('C:/ArkMates', [1, 2], 'C:/自选', options);
  assert.equal(await keepC.run(), null);
  assert.equal(keepC.messages[1].defaultId, 0);
  for (const [root, flags] of [
    ['D:/ArkMates', options],
    ['C:/ArkMates', { platform: 'win32' }],
    ['C:/ArkMates', { platform: 'linux', preferOtherDrive: true }],
  ]) {
    const p = prompt(root, [2], null, flags);
    assert.equal(await p.run(), null);
    assert.equal(p.messages[0].defaultId, 0);
  }
});

test('an explicit choice to keep C still checks write access and skips the folder picker', async t => {
  const root = 'C:\\ArkMates\\ark-models';
  const create = t.mock.method(fs, 'mkdirSync', () => {});
  const probe = t.mock.method(fs, 'writeFileSync', () => {});
  const cleanup = t.mock.method(fs, 'unlinkSync', () => {});
  const p = prompt(root, [0], null, { platform: 'win32', preferOtherDrive: true });
  assert.equal(await p.run(), root);
  assert.equal(create.mock.calls[0].arguments[0], root);
  const name = probe.mock.calls[0].arguments[0];
  assert.equal(path.dirname(name), root);
  assert.equal(cleanup.mock.calls[0].arguments[0], name);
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
