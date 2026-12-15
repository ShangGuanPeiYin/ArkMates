const test = require('node:test');
const assert = require('node:assert/strict');
const { bufferExtent, petBufferExtent } = require('../src/renderer/petStage');

const full = { width: 360, height: 420 };
const pose = { right: 247, y: 260, width: 141, height: 136 };
const buffer = (rect, prev, dpr = 1.5, resolution = 3) =>
  bufferExtent(rect, prev, 360, 420, dpr, resolution);

test('trim only transparent margins and grow before drawing a wider or taller pose', () => {
  const first = buffer(pose);
  assert.deepEqual(first, { width: 264, height: 176 });
  assert.deepEqual(buffer({ ...pose, right: 200, y: 310 }, first), first);
  const expanded = buffer({ ...pose, right: 286, y: 212 }, first);
  assert.deepEqual(expanded, { width: 304, height: 224 });
  assert.deepEqual(buffer({ ...pose, right: 408, y: -3 }, expanded), full);
  assert.deepEqual(buffer(pose, full), full);
  assert.deepEqual(buffer(pose, null), first);
});

test('physical pixel alignment and full canvas fallback for unsupported or empty bounds', () => {
  for (const ratio of [1, 1.25, 1.5, 1.75, 2]) {
    const { width, height } = buffer(pose, null, ratio, ratio * 2);
    assert.ok(Number.isInteger(width * ratio));
    assert.ok(Number.isInteger((420 - height) * ratio));
    assert.ok(width > pose.right && height > 420 - pose.y);
  }
  assert.deepEqual(buffer(pose, null, 1.33, 2.66), full);
  assert.deepEqual(buffer({ ...pose, width: 0 }), full);
  assert.deepEqual(buffer({ ...pose, y: Infinity }), full);
  assert.deepEqual(buffer(null), full);
});

const { advanceHiddenPose } = require('../src/renderer/pet');

test('shrink to the largest recent pose after sustained savings, never across a pause or mask', t => {
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const history = {};
  let bounds = pose;
  const model = { getBounds: () => bounds };
  let extent = { width: 352, height: 352 };
  function frame(clipping = false) {
    extent = petBufferExtent(model, extent, clipping, 360, 420, 1.5, 3, history);
    time += 250;
  }
  frame();
  time += 10000;
  for (let i = 0; i < 24; i++) {
    bounds = i === 4 ? { ...pose, right: 270 } : pose;
    frame();
    assert.equal(extent.width, 352);
  }
  frame();
  assert.deepEqual(extent, { width: 288, height: 176 });
  bounds = { ...pose, right: 310 };
  frame();
  assert.equal(extent.width, 328);
  frame(true);
  for (let i = 0; i < 32; i++) frame();
  assert.deepEqual(extent, full);
});

for (const version of ['3.8', '4.1']) {
  test('Spine ' + version + ' resumes queued idle before first visible frame', () => {
    const { SkeletonData, Skeleton, AnimationStateData, AnimationState, Animation } =
      require('@pixi-spine/runtime-' + version);
    const data = new SkeletonData();
    data.animations.push(new Animation('Interact', [], 1), new Animation('Relax', [], 3));
    const skeleton = new Skeleton(data);
    const state = new AnimationState(new AnimationStateData(data));
    const actor = {
      state, lastTime: 1000,
      update(seconds) {
        state.update(seconds);
        state.apply(skeleton);
        skeleton.updateWorldTransform();
      },
    };
    state.setAnimation(0, 'Interact', false);
    state.addAnimation(0, 'Relax', true, 0);
    actor.update(0);
    advanceHiddenPose(actor, 1200);
    assert.equal(state.tracks[0].animation.name, 'Interact');
    advanceHiddenPose(actor, 12200);
    assert.equal(state.tracks[0].animation.name, 'Relax');
    assert.ok(Math.abs(state.tracks[0].trackTime - 10.2) < 1e-5);
    assert.equal(actor.lastTime, 12200);
  });
}
