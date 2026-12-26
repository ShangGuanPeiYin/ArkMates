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

test('sleep follows facing without mirroring upright poses or fallback clips', () => {
  const { sleepDirection, poseFacing } = require('../src/renderer/pet');
  class Rig {
    constructor(data) { this.data = data; }
    updateWorldTransform() {}
  }
  class State {
    setAnimation(track, name) {
      this.name = name;
      return { animation: { duration: 1 } };
    }
    update() {}
    apply(skeleton) {
      if (Array.isArray(skeleton.data)) {
        skeleton.bones = skeleton.data;
        return;
      }
      skeleton.bones = Array.from({ length: 8 }, (_, i) => ({
        worldY: -140 + 20 * i,
        worldX: this.name === 'Sleep' && i < 4 ? skeleton.data : 0,
      }));
    }
  }
  const sign = (x, clip = 'Sleep') =>
    sleepDirection({ skeleton: new Rig(x), state: new State() }, 'Relax', clip);
  const bone = (name, worldX, worldY) => ({ data: { name }, worldX, worldY });
  assert.equal(sign([bone('F_Hip', -8, -23), bone('F_Head', 468, -92),
    bone('F_Mouth', -84, -60)]), -1);
  assert.equal(sign([bone('F_Hip', -3, -37), bone('F_Face', -34, -121)]), -1);
  assert.equal(sign([bone('F_Hip', 0, 0), bone('F_Face', 5, -100)]), 1);
  assert.equal(sign([bone('F_Hip', 2, -40), bone('F_Face', 74, -93),
    bone('F_L_Foot', 115, -28), bone('F_R_Foot', 132, -33)]), -1);
  assert.equal(sign([bone('F_Hip', 218, -41), bone('F_Waist', -5, -34),
    bone('F_L_Foot', 109, -23), bone('F_R_Foot', 140, -28)]), -1);
  assert.equal(sign(-90), -1);
  assert.equal(sign(90), 1);
  assert.equal(sign(-4), 1);
  assert.equal(sign(-90, 'Sit'), 1);
  for (const dir of [-1, 1]) {
    assert.deepEqual([0, .3, .7, 1, .6, .2, 0].map(w => poseFacing(dir, -1, w)),
      [dir, -dir, -dir, -dir, -dir, -dir, dir]);
    assert.equal(poseFacing(dir, 1, 1), dir);
  }
});
