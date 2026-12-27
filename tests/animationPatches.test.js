const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readAnimationPatch } = require('../src/main/animationPatches');
const { apply } = require('../src/renderer/animationPatches');

test('load only a matching data file from the patch directory inside resources', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'arkmates-patches-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'assets', 'animation-patches');
  await fs.mkdir(dir, { recursive: true });
  const id = '2027_example#1';
  const file = path.join(dir, id + '.json');
  const patch = { version: 1, operatorId: id, skeletonHash: 'rig', animations: { Sit: { rotationOffsets: { arm: 15 } } } };
  assert.equal(await readAnimationPatch(id, root), null);
  await fs.writeFile(file, '\uFEFF' + JSON.stringify(patch));
  assert.deepEqual(await readAnimationPatch(id, root), patch);
  assert.equal(await readAnimationPatch('../animation-patches/' + id, root), null);
  for (const invalid of ['{', { version: 2 }, { operatorId: 'other' },
    { animations: { Sleep: { fit: { rootShiftX: 0 } } } },
    { animations: { Sit: { rotationOffsets: { arm: '15' } } } },
    { animations: { Sit: { attachments: { eye: false } } } }]) {
    await fs.writeFile(file, typeof invalid === 'string' ? invalid : JSON.stringify({ ...patch, ...invalid }));
    assert.equal(await readAnimationPatch(id, root), null);
  }
});

test('a different model can change Sit independently without fitting or changing shared data', () => {
  const tilt = { boneIndex: 0, frames: new Float32Array([0, 20]), getPropertyId: () => 0 };
  const sit = { name: 'Sit', timelines: [tilt, { slotIndex: 0, attachmentNames: ['hat'] }] };
  const data = { version: '3.8.99', hash: 'rig', animations: [sit], bones: [{ name: 'arm' }], slots: [{ name: 'head' }] };
  const patch = { operatorId: 'example', skeletonHash: 'rig', animations: {
    Sit: { rotationOffsets: { arm: 15 }, attachments: { head: null } },
  } };
  const result = apply(data, 'example', patch);
  assert.equal(result.fit, undefined);
  assert.equal(result.data.animations[0].timelines[0].frames[1], 35);
  assert.equal(result.data.animations[0].timelines[1].attachmentNames[0], null);
  assert.equal(tilt.frames[1], 20);
  assert.deepEqual(sit.timelines[1].attachmentNames, ['hat']);
  assert.equal(apply(data, 'example', { ...patch, animations: { Move: {} } }).data, data);
  patch.animations.Sit.attachments.head = 'missing';
  data.defaultSkin = { getAttachment: () => null };
  assert.equal(apply(data, 'example', patch).data.animations[0].timelines[1], sit.timelines[1]);
  data.version = '4.1';
  assert.equal(apply(data, 'example', patch).data, data);
});
