const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ConfigStore, normalizeConfig } = require('../src/main/configStore');
const { createPetShortcut, validKey } = require('../src/main/petShortcut');

test('pet shortcut is opt-in on install and upgrade and persists separately from chat', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-key-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const store = new ConfigStore(file);
  assert.equal(store.data.petShortcutEnabled, false);
  assert.equal(normalizeConfig({ ai: { shortcutEnabled: true } }).petShortcutEnabled, false);
  assert.equal(normalizeConfig({ petShortcutEnabled: true, petShortcut: 'A' }).petShortcutEnabled, false);
  store.update({ petShortcut: 'Ctrl+Shift+Left', petShortcutEnabled: true });
  const reload = new ConfigStore(file);
  assert.equal(reload.data.petShortcutEnabled, true);
  assert.equal(reload.data.petShortcut, 'Ctrl+Shift+Left');
  reload.update({ petShortcutEnabled: false });
  assert.equal(new ConfigStore(file).data.petShortcut, 'Ctrl+Shift+Left');
});

test('only supported chords or standalone function keys can be registered', () => {
  for (const key of ['F1', 'F24', 'Ctrl+Alt+H', 'Shift+Super+8', 'Alt+Space']) assert.ok(validKey(key), key);
  for (const key of ['A', 'Shift+X', 'Ctrl+Ctrl+A', 'Alt+Shift+Space', 'F25', 'Ctrl+', null]) assert.ok(!validKey(key));
});

test('conflicts and write errors preserve old binding, disable releases and restores', () => {
  const keys = new Map();
  const manager = { shortcutHidden: false, setSuspended(value, reason) {
    assert.equal(reason, 'shortcut');
    this.shortcutHidden = value;
  } };
  const configure = createPetShortcut({
    register(key, fn) {
      if (key === 'F6') return false;
      if (key === 'F7') throw Error('unsupported');
      keys.set(key, fn);
      return true;
    },
    unregister: key => keys.delete(key),
    isRegistered: key => keys.has(key),
  }, manager);
  assert.ok(configure(false, 'F8'));
  assert.equal(keys.size, 0);
  assert.ok(configure(true, 'F8'));
  assert.equal(configure(true, 'F6', assert.fail), false);
  assert.equal(configure(true, 'F7', assert.fail), false);
  assert.throws(() => configure(true, 'F9', () => { throw Error('disk'); }), /disk/);
  assert.deepEqual([...keys.keys()], ['F8']);
  keys.get('F8')();
  assert.ok(manager.shortcutHidden);
  assert.ok(configure(true, 'Ctrl+Alt+H'));
  assert.deepEqual([...keys.keys()], ['Ctrl+Alt+H']);
  assert.ok(configure(false, 'Ctrl+Alt+H'));
  assert.equal(keys.size, 0);
  assert.equal(manager.shortcutHidden, false);
});
