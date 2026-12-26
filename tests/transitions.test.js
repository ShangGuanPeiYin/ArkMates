const test = require('node:test');
const assert = require('node:assert/strict');
const { mixSeconds } = require('../src/renderer/pet');
const { Animation, AnimationState, AnimationStateData, SkeletonData, Skeleton } = require('@pixi-spine/runtime-3.8');

const pairs = [
  ['idle', 'move', .15], ['move', 'idle', .20],
  ['idle', 'sit', .40], ['sit', 'idle', .35],
  ['sit', 'sleep', .60], ['sleep', 'idle', .50],
  ['idle', 'interact', .10], ['interact', 'idle', .25],
  ['idle', 'special', .25],
];

test('Spine mixes use real seconds independently of playback speed', () => {
  for (const [from, to, duration] of pairs) {
    const data = new SkeletonData();
    data.animations.push(new Animation(from, [], 1), new Animation(to, [], 1));
    const skeleton = new Skeleton(data);
    const state = new AnimationState(new AnimationStateData(data));
    state.data.setMix(from, to, mixSeconds(from, to));
    const previous = state.setAnimation(0, from, true);
    state.apply(skeleton);
    previous.timeScale = from === 'move' ? 0 : 1;
    const entry = state.setAnimation(0, to, true);
    entry.timeScale = to === 'move' ? 2.2 : 1;
    state.update(duration / 2);
    state.apply(skeleton);
    assert.equal(entry.mixDuration, duration);
    assert.equal(entry.mixTime, duration / 2);
    assert.equal(entry.mixingFrom, previous);
  }
  assert.equal(mixSeconds(null, 'idle'), 0);
  assert.equal(mixSeconds('move', 'move'), 0);
});

test('seat fit reads the current frame, including a delayed frame', () => {
  const { advancePetFrame, seatedOffset, seatLift } = require('../src/renderer/pet');
  let drop = 0;
  const model = {
    lastTime: 1000,
    update(dt) { drop += 500 * dt; },
    skeleton: { getBounds(origin, size) { origin.y = -80; size.y = 80 + drop; } },
  };
  for (const now of [1033, 1066, 1100, 1200]) {
    let lift;
    advancePetFrame(model, () => {
      lift = seatLift(1.24, seatedOffset(model, 'Sit', class {}), 48);
    }, now);
    assert.ok(1.24 * drop - lift <= 47.00001);
  }
  assert.equal(drop, 100);
});

test('keep face orientation through sleep and wake without changing shared clips', () => {
  const { prepareSleepPose } = require('../src/renderer/pet');
  const { BoneData, RotateTimeline, ScaleTimeline, ShearTimeline } = require('@pixi-spine/runtime-3.8');
  for (const [Type, x, y] of [[ScaleTimeline, 1, -1], [ScaleTimeline, -1, 1],
    [ShearTimeline, 180, 0], [ShearTimeline, 0, -180], [ScaleTimeline, 1, 1]]) {
    const data = new SkeletonData();
    const root = new BoneData(0, 'root', null);
    const hip = new BoneData(1, 'F_Hip', root);
    const face = new BoneData(2, 'F_Head', hip);
    face.y = 100;
    data.bones.push(root, hip, face);
    const timeline = new Type(1);
    timeline.boneIndex = 1;
    timeline.setFrame(0, 0, x, y);
    const tilt = new RotateTimeline(1);
    tilt.boneIndex = 1;
    tilt.setFrame(0, 0, -85);
    data.animations.push(new Animation('Relax', [], 1), new Animation('Sleep', [timeline, tilt], 1));
    const skeleton = new Skeleton(data);
    const state = new AnimationState(new AnimationStateData(data));
    const original = state.apply;
    prepareSleepPose({ skeleton, state }, 'Relax', 'Sit');
    assert.equal(state.apply, original);
    prepareSleepPose({ skeleton, state }, 'Relax', 'Sleep');
    if (x === 1 && y === 1) assert.equal(state.apply, original);
    for (const name of ['Relax', 'Sleep', 'Relax']) {
      const entry = state.setAnimation(0, name, true);
      entry.mixDuration = .5;
      for (let frame = 0; frame <= 33; frame++) {
        state.update(1 / 60);
        state.apply(skeleton);
        skeleton.updateWorldTransform();
        const m = skeleton.bones[2].matrix;
        assert.ok(m.a * m.d - m.b * m.c < -.99);
      }
    }
    state.setAnimation(0, 'Sleep', true).mixDuration = .6;
    state.update(.12);
    state.apply(skeleton);
    skeleton.updateWorldTransform();
    const before = skeleton.bones[2].worldX;
    state.setAnimation(0, 'Relax', true).mixDuration = .5;
    state.update(.001);
    state.apply(skeleton);
    skeleton.updateWorldTransform();
    assert.ok(Math.abs(skeleton.bones[2].worldX - before) < 1);
    assert.deepEqual(Array.from(timeline.frames), [0, x, y]);
  }
});
