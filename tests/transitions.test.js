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
