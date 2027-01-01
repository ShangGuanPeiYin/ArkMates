const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bindUpdateUI, updateProgress, updateText } = require('../src/renderer/updateUI');

const state = {
  current: '1.7.1', phase: 'available', installed: true,
  preferences: { startup: true, periodic: true, intervalHours: 24, quiet: true, autoDownload: false },
  release: { version: '1.8.0', changes: '<b>文本</b>', size: 1024 ** 2 },
};
const settle = () => new Promise(resolve => setImmediate(resolve));

function setup(dialog) {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer', dialog ? 'update.html' : 'settings.html'), 'utf8');
  const nodes = new Map(), events = {}, calls = [];
  let send;
  const preferences = Array.from(html.matchAll(/data-preference="(\w+)"/g), ([, preference]) => ({
    dataset: { preference }, type: preference === 'intervalHours' ? 'select-one' : 'checkbox',
  }));
  function querySelector(selector) {
    if (selector.startsWith('#')) assert.ok(html.includes('id="' + selector.slice(1) + '"'), selector);
    if (selector.startsWith('[')) assert.ok(html.includes(selector.slice(1, -1)), selector);
    const classes = new Set();
    if (!nodes.has(selector)) nodes.set(selector, {
      id: selector.slice(1), dataset: { update: selector.split('"')[1] },
      classList: {
        toggle: (key, flag) => flag ? classes.add(key) : classes.delete(key),
        contains: key => classes.has(key),
      },
      querySelector, closest() { return this; },
    });
    return nodes.get(selector);
  }
  const button = name => querySelector('[data-update="' + name + '"]');
  const addEventListener = (type, cb) => { events[type] = cb; };
  const root = {
    id: dialog ? 'update-dialog' : 'update-panel', dataset: {}, querySelector, querySelectorAll: () => preferences,
    addEventListener, ownerDocument: { addEventListener },
  };
  const api = {
    getUpdateState: async () => state,
    onUpdateState(cb) { send = cb; return () => { send = null; }; },
    async updateAction(name, value) { calls.push([name, value]); return state; },
  };
  const activate = bindUpdateUI(root, api);
  activate(true);
  return { activate, button, events, calls, preferences, querySelector, push: patch => send?.({ ...state, ...patch }) };
}

test('update status distinguishes manual downloads, source builds and installer progress', () => {
  assert.equal(updateText(state).download, '下载更新');
  assert.match(updateText({ ...state, installed: false, portable: true }).download, /下载新版本/);
  assert.match(updateText({ ...state, installed: false }).download, /发布页/);
  const progress = { transferred: 512 * 1024, bytesPerSecond: 128 * 1024 };
  assert.deepEqual(updateProgress({ ...state, progress }), {
    bytes: '512.0 KiB / 1.0 MiB', speed: '128.0 KiB/s · 预计剩余 4 秒', percent: 50,
  });
  assert.equal(updateProgress({ progress: { percent: 120 } }).percent, 100);
  assert.equal(updateProgress({}).speed, '');
});

test('software tab subscribes only while visible and limits automatic downloads to installed copies', async () => {
  const ui = setup(false);
  await settle();
  const frequency = ui.preferences.find(f => f.dataset.preference === 'intervalHours');
  frequency.value = '72';
  ui.events.change({ target: frequency });
  await settle();
  assert.deepEqual(ui.calls, [['preferences', { intervalHours: 72 }]]);
  ui.push({ installed: false, preferences: { ...state.preferences, periodic: false }, ignoredVersion: '1.8.0' });
  assert.ok(ui.querySelector('#update-auto').classList.contains('hidden'));
  assert.ok(frequency.disabled);
  assert.match(ui.querySelector('#update-ignored-label').textContent, /1\.8\.0/);
  ui.activate(false);
  ui.push({ phase: 'checking' });
  assert.equal(ui.button('check').disabled, false);
});

test('dialog preserves pushed state over delayed replies and prevents repeated installation', async () => {
  const ui = setup(true);
  await settle();
  assert.equal(ui.querySelector('#update-changes').textContent, state.release.changes);
  const target = ui.querySelector('#update-snooze');
  target.value = 'startup';
  ui.events.change({ target });
  ui.push({ phase: 'downloading', cancelling: true });
  await settle();
  assert.deepEqual(ui.calls[0], ['snooze', 'startup']);
  assert.ok(ui.button('cancel').disabled);
  ui.push({ phase: 'ready', risks: ['番茄钟'], installOnQuit: true });
  assert.match(ui.querySelector('#update-risks').textContent, /番茄钟/);
  assert.equal(ui.querySelector('input').checked, true);
  ui.events.click({ target: ui.button('install') });
  ui.events.click({ target: ui.button('install') });
  ui.push({ phase: 'ready', installing: true });
  await settle();
  assert.equal(ui.calls.filter(([name]) => name === 'install').length, 1);
  assert.ok(ui.button('install').classList.contains('hidden'));
  ui.events.keydown({ key: 'Escape' });
  assert.equal(ui.calls.at(-1)[0], 'close');
});

test('incremental errors display both sizes and offer explicit full-package fallback', async () => {
  const ui = setup(true);
  await settle();
  const release = { ...state.release, incremental: true, fullSize: 120 * 1024 ** 2 };
  ui.push({ phase: 'error', canRetryDownload: true, release });
  assert.match(ui.querySelector('#update-meta').textContent, /增量包 1\.0 MiB/);
  assert.match(ui.querySelector('#update-hint').textContent, /完整包.*120\.0 MiB/);
  assert.equal(ui.button('full').classList.contains('hidden'), false);
  ui.events.click({ target: ui.button('full') });
  ui.push({ phase: 'downloading', release: { ...state.release, size: release.fullSize } });
  await settle();
  assert.deepEqual(ui.calls, [['full', undefined]]);
  assert.match(ui.querySelector('#update-meta').textContent, /完整包 120\.0 MiB/);
  assert.equal(ui.button('full').classList.contains('hidden'), true);
  ui.push({ phase: 'available', installed: false, portable: true, canIncremental: true });
  assert.equal(ui.button('download').textContent, '下载完整包 ↗');
});
