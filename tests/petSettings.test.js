const test = require('node:test');
const assert = require('node:assert/strict');
const petSettings = require('../src/renderer/petSettings');
const skinSelection = require('../src/renderer/skinSelection');

function bridge() {
  const calls = [];
  return {
    calls,
    addPet: patch => calls.push(['add', patch]),
    updatePet: (id, patch) => calls.push(['edit', id, patch]),
    updateConfig: patch => calls.push(['config', patch]),
  };
}

test('squad numbers match the preview for duplicate and hidden pets, then close gaps on removal', () => {
  const pets = Array.from({ length: 5 }, (_, i) => ({
    id: String(i), operatorId: '128_plosis', visible: i !== 1,
  }));
  const cfg = { pets, activePetId: pets[4].id };
  const squad = petSettings(cfg, bridge());
  assert.deepEqual(pets.map(squad.slotNumber), ['01', '02', '03', '04', '05']);
  assert.equal(squad.slotNumber(squad.selected), '05');
  const next = petSettings({ ...cfg, pets: pets.slice(1) }, bridge());
  assert.equal(next.slotNumber(next.selected), '04');
});

test('a new preload with a single-pet main never invokes pets:*', async () => {
  const api = bridge();
  const cfg = { operatorId: '128_plosis', audio: { perOperator: { '128_plosis': { voiceLang: 'jp' } } } };
  const controls = petSettings(cfg, api);
  assert.ok(!controls.selected);
  assert.equal(controls.canAdd, false);
  await assert.rejects(controls.add({}), /无法添加/);
  assert.equal(controls.clickOverride('128_plosis').voiceLang, 'jp');
  controls.saveClick('128_plosis', { clickVoiceEnabled: false });
  controls.saveClick('128_plosis', null);
  await skinSelection.deploy({ id: '002_amiya', downloaded: true }, { updateConfig: controls.replace });
  assert.deepEqual(api.calls, [
    ['config', { audio: { perOperator: { '128_plosis': { clickVoiceEnabled: false } } } }],
    ['config', { audio: { perOperator: { '128_plosis': null } } }],
    ['config', { operatorId: '002_amiya' }],
  ]);
});

test('multi-pet settings keep deployment, additions and audio routed to the intended slot', async () => {
  const api = bridge();
  const cfg = { pets: [{ id: 'a' }, { id: 'b', audio: { followGlobal: true } }], activePetId: 'b' };
  const controls = petSettings(cfg, api);
  assert.equal(controls.selected.id, 'b');
  assert.equal(controls.canAdd, true);
  assert.equal(controls.clickOverride('128_plosis'), null);
  controls.saveClick('128_plosis', { voiceLang: 'cn' });
  controls.saveClick('128_plosis', null);
  const skin = { id: '002_amiya', downloaded: true };
  await skinSelection.deploy(skin, { updateConfig: controls.replace });
  await skinSelection.deploy(skin, { updateConfig: controls.add });
  assert.deepEqual(api.calls, [
    ['edit', 'b', { audio: { voiceLang: 'cn' } }],
    ['edit', 'b', { audio: { followGlobal: true } }],
    ['edit', 'b', { operatorId: '002_amiya' }],
    ['add', { operatorId: '002_amiya' }],
  ]);
  const pets = [...cfg.pets, ...Array.from({ length: 10 }, (_, i) => ({ id: String(i) }))];
  assert.equal(petSettings({ ...cfg, pets: pets.slice(0, 11) }, api).canAdd, true);
  const full = petSettings({ ...cfg, pets }, api);
  assert.equal(full.slotNumber(pets[11]), '12');
  assert.equal(full.canAdd, false);
  await assert.rejects(full.add({}), /12/);
  assert.equal(api.calls.length, 4);
});
