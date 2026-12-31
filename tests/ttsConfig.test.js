const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore, DEFAULT_CONFIG, normalizeConfig } = require('../src/main/configStore');

test('existing installations keep speech disabled with inheriting pet preferences', () => {
  const config = normalizeConfig({ operatorId: '002_amiya', ai: { enabled: true } });
  assert.deepEqual(config.tts, {
    enabled: false, apiBase: '', apiKey: '', model: '', voice: '',
    autoRead: true, volume: 0.65, timeoutSeconds: 600,
  });
  assert.deepEqual(config.pets[0].ttsOverride, { voice: '', autoRead: null });
  assert.equal(config.ttsOverride, undefined);
  config.tts.voice = 'changed';
  assert.equal(DEFAULT_CONFIG.tts.voice, '');
});

test('speech settings normalize persisted input without requiring a secret or service discovery', () => {
  const config = normalizeConfig({
    tts: { enabled: 'yes', autoRead: 0, apiBase: 42, apiKey: '', model: ' custom-model ',
      voice: ' custom-voice ', volume: -2, timeoutSeconds: 3600.6, unknown: true },
    pets: [{ id: 'one', ttsOverride: { voice: ' speaker-one ', autoRead: false, unknown: true } },
      { id: 'two', ttsOverride: { voice: 12, autoRead: 'false' } }],
  });
  assert.deepEqual(config.tts, { enabled: false, autoRead: true, apiBase: '', apiKey: '',
    model: 'custom-model', voice: 'custom-voice', volume: 0, timeoutSeconds: 3600 });
  assert.deepEqual(config.pets.map(pet => pet.ttsOverride), [
    { voice: 'speaker-one', autoRead: false }, { voice: '', autoRead: null },
  ]);
  assert.equal(normalizeConfig({ tts: { volume: 5, timeoutSeconds: -10 } }).tts.volume, 1);
  assert.equal(normalizeConfig({ tts: { timeoutSeconds: -10 } }).tts.timeoutSeconds, 10);
  assert.deepEqual(normalizeConfig({ tts: null }).tts, DEFAULT_CONFIG.tts);
  assert.deepEqual(normalizeConfig({ tts: { volume: NaN, timeoutSeconds: Infinity } }).tts, DEFAULT_CONFIG.tts);
});

test('global connection and per-pet speech choices survive independent patches and reload', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-tts-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const store = new ConfigStore(file);
  const connection = { enabled: true, apiBase: ' http://localhost:1234/v1 ', apiKey: '',
    model: 'custom-model', voice: 'default', autoRead: true, volume: 0.4, timeoutSeconds: 120 };
  store.update({ tts: connection, pets: [
    { id: 'one', operatorId: '002_amiya', ttsOverride: { voice: 'speaker-one', autoRead: false } },
    { id: 'two', operatorId: '002_amiya', ttsOverride: { voice: 'speaker-two', autoRead: true } },
  ], activePetId: 'one' });
  store.updatePet('one', { ttsOverride: { voice: 'changed-speaker' } });
  store.update({ tts: { volume: 0.8 } });
  let config = store.getAll('two');
  assert.equal(config.activePetId, 'one');
  assert.deepEqual(config.tts, { ...connection, apiBase: 'http://localhost:1234/v1', volume: 0.8 });
  assert.deepEqual(config.pets.map(pet => pet.ttsOverride), [
    { voice: 'changed-speaker', autoRead: false }, { voice: 'speaker-two', autoRead: true },
  ]);
  config.tts.voice = 'mutated-copy';
  config.pets[1].ttsOverride.voice = 'mutated-copy';
  assert.equal(store.getAll().tts.voice, 'default');
  assert.equal(store.getAll().pets[1].ttsOverride.voice, 'speaker-two');
  store.updatePet('one', { ttsOverride: { voice: '', autoRead: null } });
  store.update({ activePetId: 'two', tts: { voice: 'new-default' } });
  config = new ConfigStore(file).getAll();
  assert.equal(config.activePetId, 'two');
  assert.equal(config.tts.voice, 'new-default');
  assert.equal(config.tts.apiKey, '');
  assert.deepEqual(config.pets.map(pet => pet.ttsOverride), [
    { voice: '', autoRead: null }, { voice: 'speaker-two', autoRead: true },
  ]);
});
