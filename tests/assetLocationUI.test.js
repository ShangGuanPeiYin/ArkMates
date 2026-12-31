const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { bindAssetLocation } = require('../src/renderer/settings');

const read = file => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
const html = read('renderer/settings.html');
const previous = '\\\\server\\干员 素材\\' + 'ArkPets #'.repeat(24);
const target = 'D:\\ArkMates\\ark-models';

function setup(reply = assert.fail) {
  const nodes = new Map();
  const get = id => {
    if (nodes.has(id)) return nodes.get(id);
    const tag = html.match(new RegExp('<[^>]*id="' + id + '"[^>]*>'))?.[0];
    assert.ok(tag, id);
    const classes = new Set(tag.match(/class="([^"]+)"/)?.[1].split(' '));
    const node = {
      classList: { toggle: (key, enabled) => enabled ? classes.add(key) : classes.delete(key) },
      get visible() { return !classes.has('hidden'); },
      set innerHTML(value) { assert.fail('Unexpected markup: ' + value); },
      addEventListener(event, callback) { this[event] = callback; },
    };
    nodes.set(id, node);
    return node;
  };
  const calls = [], updates = [], messages = [];
  const context = {};
  const electron = {
    contextBridge: { exposeInMainWorld(name, value) { context[name] = value; } },
    ipcRenderer: { on() {}, invoke(...args) { calls.push(args); return reply(); } },
  };
  vm.runInNewContext(read('main/preload.js'), { require: () => electron });
  const render = bindAssetLocation({ getElementById: get }, context.arkPet, meta => {
    updates.push(meta);
    render(meta);
  }, text => messages.push(text));
  return { render, get, calls, messages, updates, retry: get('btn-retry-folder') };
}

test('first-run setup displays the actual download destination as text and stays hidden for usable catalogs', () => {
  const { render, get, calls, retry } = setup();
  const path = '/home/doctor/素材 <b> #1/ark-models';
  render({ hasIndex: false, root: previous, defaultCacheRoot: target, downloadRoot: path });
  assert.ok(get('asset-onboarding').visible);
  assert.ok(get('btn-onboard-sync').visible);
  assert.equal(get('asset-target-label').textContent, '默认下载位置');
  assert.equal(get('asset-target-path').textContent, path);
  assert.equal(get('asset-target-path').title, path);
  assert.ok(!retry.visible);
  render({ hasIndex: false, root: previous, defaultCacheRoot: target });
  assert.equal(get('asset-target-path').textContent, target);
  render({ hasIndex: true, root: previous, downloadedCount: 0 });
  assert.ok(!get('asset-onboarding').visible);
  assert.equal(get('asset-root-path').textContent, previous);
  assert.deepEqual(calls, []);
});

test('a working temporary catalog still offers retry, sends no path, and refreshes only once on success', async () => {
  const pending = Promise.withResolvers();
  const { render, get, calls, updates, messages, retry } = setup(() => pending.promise);
  render({ hasIndex: true, root: target, pendingRoot: previous });
  assert.ok(get('asset-onboarding').visible && retry.visible);
  assert.ok(!get('btn-onboard-sync').visible);
  assert.equal(get('asset-previous-path').textContent, previous);
  assert.equal(get('asset-target-label').textContent, '暂用目录');
  assert.equal(get('asset-target-path').textContent, target);
  const first = retry.click();
  assert.ok(retry.disabled);
  await retry.click();
  assert.deepEqual(calls, [['catalog:retry-folder']]);
  const meta = { hasIndex: true, root: previous, pendingRoot: '' };
  pending.resolve({ ok: true, meta });
  await first;
  assert.deepEqual(updates, [meta]);
  assert.equal(get('asset-root-path').title, previous);
  assert.ok(!get('asset-onboarding').visible);
  assert.match(messages[0], /已重新读取/);
});

test('a failed retry keeps the old path and download option visible without replacing the operator list', async () => {
  const { render, get, retry, updates } = setup(() => ({ ok: false, error: '找不到 <models_data.json>' }));
  render({ hasIndex: false, pendingRoot: previous, downloadRoot: target });
  await retry.click();
  assert.equal(get('asset-previous-path').title, previous);
  assert.equal(get('asset-target-path').textContent, target);
  assert.ok(get('btn-onboard-sync').visible && retry.visible && !retry.disabled);
  assert.equal(get('asset-retry-error').textContent, '找不到 <models_data.json>');
  assert.deepEqual(updates, []);
});

test('a late retry cannot override a newer catalog selected in settings', async () => {
  const pending = Promise.withResolvers();
  const { render, get, messages, retry, updates } = setup(() => pending.promise);
  render({ hasIndex: false, pendingRoot: previous, downloadRoot: target });
  const first = retry.click();
  render({ hasIndex: true, root: target });
  pending.resolve({ ok: true, meta: { hasIndex: true, root: previous } });
  await first;
  assert.equal(get('asset-root-path').textContent, target);
  assert.deepEqual(updates, []);
  assert.deepEqual(messages, []);
});

test('when both paths coincide, a single path remains visible even if the retry IPC rejects', async () => {
  const { render, get, retry, updates } = setup(async () => { throw new Error('读取失败'); });
  render({ hasIndex: false, root: target, pendingRoot: target, downloadRoot: target });
  assert.ok(get('asset-previous').visible && !get('asset-target').visible);
  assert.equal(get('asset-previous-path').textContent, target);
  assert.match(get('asset-location-hint').textContent, /在线获取默认使用原目录/);
  await retry.click();
  assert.equal(get('asset-retry-error').textContent, '读取失败');
  assert.ok(!retry.disabled);
  assert.deepEqual(updates, []);
});
