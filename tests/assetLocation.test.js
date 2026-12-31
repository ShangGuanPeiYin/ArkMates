const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore } = require('../src/main/configStore');
const { defaultAssetRoot, loadAssetLibrary, openAssetLibrary } = require('../src/main/assetRoot');
const { createAssetLocation } = require('../src/main/assetLocation');

const index = JSON.stringify({ data: { amiya: {
  name: '阿米娅', assetList: { '.atlas': 'a.atlas', '.skel': 'a.skel', '.png': 'a.png' },
} } });
function write(root, body = index) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'models_data.json'), body);
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-location-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const userData = path.join(dir, 'profile');
  const original = path.join(dir, '原素材盘');
  const exe = path.join(dir, '新版 ArkMates', 'ArkMates.exe');
  const proposed = defaultAssetRoot({ platform: 'win32', packaged: true, exe, userData });
  const config = path.join(userData, 'config.json');
  const dialog = {};
  const requests = [];
  const stored = () => new ConfigStore(config).data.arkPetsRoot;
  function start() {
    const store = new ConfigStore(config);
    let { catalog, remember } = loadAssetLibrary({ configured: store.data.arkPetsRoot, proposed, userData });
    if (remember) store.update({ arkPetsRoot: remember });
    const current = () => catalog;
    const location = createAssetLocation({
      store, current, proposed, dialog, parent: () => ({ isDestroyed: () => false }),
      fetchImpl: async url => { requests.push(url); return new Response(index); },
      onActivated(next) { catalog = next; },
    });
    return { current, location };
  }
  return { start, original, proposed, config, dialog, stored, requests, userData };
}

test('first online sync confirms the install subfolder and writes there only after approval', async t => {
  const { start, proposed, dialog, stored, requests, userData } = fixture(t);
  const { location } = start();
  assert.equal(location.meta().downloadRoot, proposed);
  let response = 2;
  dialog.showMessageBox = async (_, opts) => {
    assert.ok(opts.detail.includes(proposed));
    return { response };
  };
  assert.ok((await location.syncIndex(new AbortController())).canceled);
  assert.equal(requests.length, 0);
  assert.equal(fs.existsSync(proposed), false);
  assert.equal(stored(), '');
  response = 0;
  const { meta } = await location.syncIndex(new AbortController(), { mirror: 'github' });
  assert.equal(meta.root, proposed);
  assert.equal(meta.pendingRoot, '');
  assert.equal(requests.length, 1);
  assert.equal(fs.readFileSync(path.join(proposed, 'models_data.json'), 'utf8'), index);
  assert.equal(fs.existsSync(path.join(userData, 'ark-models')), false);
  assert.equal(stored(), proposed);
  assert.equal(start().location.meta().root, proposed);
});

test('an unselected legacy index is reusable but does not redirect the first download to the profile', async t => {
  const { start, proposed, userData, dialog, stored, config } = fixture(t);
  const legacy = path.join(userData, 'ark-models');
  write(legacy);
  const { location } = start();
  assert.equal(location.meta().root, legacy);
  assert.equal(location.meta().downloadRoot, proposed);
  assert.equal(stored(), '');
  dialog.showMessageBox = async (_, opts) => {
    assert.ok(opts.detail.includes(proposed));
    return { response: 0 };
  };
  await location.syncIndex(new AbortController());
  assert.equal(stored(), proposed);
  new ConfigStore(config).update({ arkPetsRoot: legacy });
  assert.equal(start().location.meta().downloadRoot, legacy);
});

test('syncing a temporary library preserves the preference and retry replaces cached model URLs', async t => {
  const { start, config, original, proposed, stored, dialog } = fixture(t);
  new ConfigStore(config).update({ arkPetsRoot: original });
  const { location: offline } = start();
  assert.equal(offline.meta().pendingRoot, original);
  assert.equal(offline.meta().downloadRoot, proposed);
  write(proposed);
  const { current, location } = start();
  assert.equal(location.meta().root, proposed);
  dialog.showMessageBox = async () => ({ response: 0 });
  await location.syncIndex(new AbortController());
  assert.equal(stored(), original);
  const temporary = current();
  write(original, '{}');
  assert.throws(() => location.retry(new AbortController()), /索引不可用/);
  assert.equal(current(), temporary);
  assert.equal(stored(), original);
  write(original);
  const { meta } = location.retry(new AbortController());
  assert.equal(meta.pendingRoot, '');
  assert.equal(meta.root, original);
  assert.equal(meta.downloadRoot, original);
  assert.equal(current().generation, temporary.generation + 1);
  assert.equal(start().location.meta().root, original);
});

test('the picker starts at the previous folder and rejects broken or aborted changes', async t => {
  const { start, original, proposed, dialog, stored } = fixture(t);
  write(original);
  const { location, current } = start();
  dialog.showOpenDialog = async () => ({ filePaths: [original] });
  await location.pick(new AbortController());
  const previous = current();
  const controller = new AbortController();
  dialog.showOpenDialog = async (_, opts) => {
    assert.equal(opts.defaultPath, original);
    return { filePaths: [proposed] };
  };
  write(proposed, '{}');
  await assert.rejects(location.pick(controller), /索引不可用/);
  write(proposed);
  const task = location.pick(controller);
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  assert.equal(current(), previous);
  assert.equal(stored(), original);
  await location.pick(new AbortController());
  assert.equal(stored(), proposed);
});

test('a partial batch or a lost destination index cannot switch the selected library', t => {
  const { start, original, proposed, stored } = fixture(t);
  write(proposed);
  write(original);
  const { location, current } = start();
  const old = current();
  const target = openAssetLibrary(original);
  location.finishBatch(target, { phase: 'done', failed: 1 });
  location.finishBatch(target, { phase: 'cancelled', cancelled: true });
  assert.equal(current(), old);
  write(original, '{}');
  assert.throws(() => location.finishBatch(target, { phase: 'done' }), /索引不可用/);
  assert.equal(stored(), proposed);
  assert.equal(current(), old);
  write(original);
  location.finishBatch(target, { phase: 'done' });
  assert.equal(stored(), original);
  assert.equal(location.meta().root, original);
});
