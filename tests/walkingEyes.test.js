const test = require('node:test');
const assert = require('node:assert/strict');
const { ScaleTimeline, AttachmentTimeline } = require('@pixi-spine/runtime-3.8');
const { createModelCache } = require('../src/renderer/modelCache');

function outfit() {
  const bones = [], slots = [];
  const clips = { Default: { timelines: [] }, Move: { timelines: [] } };
  for (const side of ['F_L_', 'F_R_']) {
    const lash = side + 'Eyelash';
    const bone = bones.push({ name: lash }) - 1;
    for (const [name, clip] of Object.entries(clips)) {
      const scale = new ScaleTimeline(1);
      scale.boneIndex = bone;
      scale.setFrame(0, 0, 1, name === 'Move' ? 0 : 1);
      clip.timelines.push(scale);
      for (const suffix of ['', '_2', '_3', '_4']) {
        const slot = lash + suffix;
        if (name === 'Default') slots.push({ name: slot });
        const key = new AttachmentTimeline(1);
        key.slotIndex = slots.findIndex(s => s.name === slot);
        key.setFrame(0, 0, name === 'Default' ? slot : suffix ? null : side + 'Eyeclose_2');
        clip.timelines.push(key);
      }
    }
  }
  return { bones, slots, findAnimation: name => clips[name] };
}

test('both eyes open only for the affected Move pose and remain stable on reuse', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spineData = outfit();
  const acquire = createModelCache({ load: async () => ({ spineData }) });
  const url = 'arkpet://model/1/outfit/build_char_4102_threye_epoque%2342.skel';
  const move = spineData.findAnimation('Move');
  const idle = spineData.findAnimation('Default').timelines.slice();
  const body = { boneIndex: 99 };
  move.timelines.push(body);
  const original = move.timelines.slice();
  (await acquire(url.replace('4102_threye_epoque%2342', '4226_veen'))).release();
  assert.deepEqual(move.timelines, original);
  const last = original[9];
  last.attachmentNames[0] = 'custom';
  (await acquire(url)).release();
  assert.deepEqual(move.timelines, original);
  last.attachmentNames[0] = null;
  for (let i = 0; i < 2; i++) {
    (await acquire(url)).release();
    assert.deepEqual(move.timelines, [...idle, body]);
    assert.deepEqual(spineData.findAnimation('Default').timelines, idle);
  }
});
