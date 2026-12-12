const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore, DEFAULT_CONFIG } = require('../src/main/configStore');
const { syncChatShortcut, chatMenuLabel } = require('../src/main/chatShortcut');

test('legacy AI settings inherit the enabled shortcut and preserve an explicit opt-out', (t) => {
  assert.equal(DEFAULT_CONFIG.ai.shortcutEnabled, true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-shortcut-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ ai: { enabled: false, model: 'custom' } }));
  const store = new ConfigStore(file);
  assert.equal(store.getAll().ai.shortcutEnabled, true);
  assert.equal(store.update({ ai: { shortcutEnabled: false } }).ai.model, 'custom');
  store.update({ ai: { enabled: true } });
  assert.equal(new ConfigStore(file).getAll().ai.shortcutEnabled, false);
});

test('chat shortcut registers once, releases the key and registers again', () => {
  const calls = [];
  const bindings = new Map();
  const shortcut = {
    isRegistered: (key) => bindings.has(key),
    register(key, callback) {
      calls.push(['register', key]);
      bindings.set(key, callback);
      return true;
    },
    unregister(key) {
      calls.push(['unregister', key]);
      bindings.delete(key);
    },
  };
  const key = 'Alt+Shift+Space';
  const toggle = () => {};
  for (const enabled of [true, true, false, true]) {
    syncChatShortcut(shortcut, enabled, toggle);
    assert.equal(bindings.get(key), enabled ? toggle : undefined);
    assert.equal(chatMenuLabel(enabled), enabled ? '💬 打开快捷对话 (Alt+Shift+Space)' : '💬 打开快捷对话');
  }
  assert.deepEqual(calls, [['register', key], ['unregister', key], ['register', key]]);
});

test('disabled startup never registers a shortcut', () => {
  syncChatShortcut({ register: assert.fail, unregister: (key) => assert.equal(key, 'Alt+Shift+Space') }, false, assert.fail);
});

test('registration conflicts and exceptions warn without crashing', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const shortcut = { isRegistered: () => false, register: () => false };
  syncChatShortcut(shortcut, true, () => {});
  shortcut.register = () => { throw new Error('registration failed'); };
  syncChatShortcut(shortcut, true, () => {});
  assert.equal(warn.mock.callCount(), 2);
  for (const call of warn.mock.calls) assert.ok(call.arguments[0].includes('Alt+Shift+Space'));
});
