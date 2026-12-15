const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  WalkController, computeTrackBounds, computeTrackGuideGeometry, applyTrackGuideDrag,
} = require('../src/main/walkController');
const { createWalkGuide } = require('../src/main/walkGuide');
const { createPetMouse } = require('../src/main/petMouse');

const area = { x: 0, y: 0, width: 2560, height: 1392 };
const range = { minXRatio: 0.73, maxXRatio: 1 };

test('guide centers and feet coincide with the rounded track on primary and negative-origin monitors', () => {
  for (const a of [area, { ...area, x: -2560, y: -380 }, { ...area, width: 1366, height: 728 }]) {
    for (const walk of [range, { minXRatio: 0.88, maxXRatio: 0.9 }, { groundOffsetPx: 1200 }]) {
      const g = computeTrackGuideGeometry(a, walk);
      const track = computeTrackBounds(a, walk);
      assert.equal(g.leftX, track.minWinX - a.x + 180);
      assert.equal(g.rightX, track.maxWinX - a.x + 180);
      assert.equal(g.groundWinY + 420 - g.baselineBottomPx, a.y + a.height - g.groundOffsetPx);
      assert.equal(g.groundWinY, track.groundWinY);
      assert.equal(g.maxGroundOffsetPx, Math.min(1200, a.height - 207));
      assert.equal(g.spanPx, g.rightX - g.leftX);
      assert.ok(g.maxPct - g.minPct >= 5);
    }
  }
  assert.deepEqual(computeTrackGuideGeometry(area, range), {
    usableLeftX: 56, usableRightX: 2504, leftX: 1843, rightX: 2504, baselineBottomPx: 24,
    minPct: 73, maxPct: 100, spanPx: 661, groundOffsetPx: 0, groundWinY: 996, maxGroundOffsetPx: 1185,
  });
});

test('boundary handles clamp to the opposite endpoint minus the minimum span', () => {
  const initial = { minXRatio: 0.3, maxXRatio: 0.7 };
  for (const [type, dx, min, max] of [
    ['left', -9999, 0, 0.7], ['left', 9999, 0.65, 0.7],
    ['right', -9999, 0.3, 0.35], ['right', 9999, 0.3, 1],
  ]) {
    const walk = applyTrackGuideDrag(initial, area, { type, dx });
    assert.deepEqual([walk.minXRatio, walk.maxXRatio], [min, max]);
  }
});

test('the minimum interval slides to either edge and preserves all existing ranges', () => {
  for (const width of [5, 12, 45, 100]) {
    for (let min = 0; min <= 100 - width; min++) {
      const walk = { minXRatio: min / 100, maxXRatio: (min + width) / 100 };
      const g = computeTrackGuideGeometry(area, walk);
      assert.deepEqual([g.minPct, g.maxPct], [min, min + width]);
      for (const ratio of [0, 1]) {
        const next = applyTrackGuideDrag(walk, area, { type: 'pan', ratio });
        assert.deepEqual([next.minXRatio, next.maxXRatio], ratio ? [(100 - width) / 100, 1] : [0, width / 100]);
      }
    }
  }
});

test('pan preserves width, clamps at either edge and uses usable pixels', () => {
  for (const [dx, min, max] of [[-9999, 0, 0.27], [9999, 0.73, 1], [-244.8, 0.63, 0.9]]) {
    const walk = applyTrackGuideDrag(range, area, { type: 'pan', dx });
    assert.deepEqual([walk.minXRatio, walk.maxXRatio], [min, max]);
  }
});

test('height uses upward screen displacement, enables snapping and clamps to actual work area', () => {
  const start = { groundOffsetPx: 40, snapToGround: false };
  for (const [dy, expected] of [[-50, 90], [80, 0], [-2000, 1185]]) {
    const walk = applyTrackGuideDrag(start, area, { type: 'height', dy });
    assert.equal(walk.groundOffsetPx, expected);
    assert.equal(walk.snapToGround, true);
  }
});

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const pos = { x: 100, y: 700 };
  const cursor = { x: 200, y: 360 };
  const calls = [], writes = [], states = [];
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isVisible: () => true,
    getContentBounds: () => ({ ...area, height: 420 }),
    webContents: Object.assign(new EventEmitter(), { getZoomFactor: () => 1 }),
    setIgnoreMouseEvents: value => calls.push(value),
  });
  const mouse = createPetMouse(win, { getCursorScreenPoint: () => cursor });
  const controller = new WalkController({
    getWorkArea: () => area, getWindowPos: () => pos,
    setWindowBounds: (x, y) => Object.assign(pos, { x, y }),
  });
  const config = {};
  const guide = createWalkGuide({
    controller, mouse, getArea: () => area, getWalk: () => config, send: s => states.push(s),
    persist: patch => {
      writes.push(patch);
      Object.assign(config, patch);
      controller.updateConfig({ walk: config });
    },
  });
  t.after(() => { guide.stop(); win.emit('closed'); });
  return { guide, mouse, controller, calls, cursor, states, writes, pos };
}

test('preview ignores handle rectangles and resets fade deadline without writing on every input', t => {
  const { guide, mouse, calls, states, writes } = fixture(t);
  guide.update({ type: 'left', ratio: 0.4 }, false, false);
  mouse.update([], [[180, 340, 220, 380]]);
  t.mock.timers.tick(1500);
  guide.update({ type: 'left', ratio: 0.5 }, false, false);
  t.mock.timers.tick(1500);
  assert.equal(states.at(-1).mode, 'preview');
  assert.deepEqual(calls, []);
  assert.equal(writes.length, 0);
  t.mock.timers.tick(101);
  assert.equal(states.at(-1).mode, 'off');
  assert.equal(states.at(-1).fade, true);
  assert.equal(writes.length, 1);
});

test('edit registers handles, holds capture outside, drops stale hits and resumes smoothly on exit', t => {
  const { guide, mouse, controller, calls, cursor, states, writes, pos } = fixture(t);
  guide.setMode('edit');
  assert.equal(controller.isPaused(), true);
  assert.equal(pos.y, 996);
  const handles = [[180, 340, 220, 380]];
  mouse.update([], handles);
  guide.dragging(true);
  cursor.x = -200;
  t.mock.timers.tick(50);
  assert.deepEqual(calls, [false]);
  for (const dx of [200, 500, 1224]) guide.update({ type: 'left', dx }, false, true);
  assert.equal(writes.length, 0);
  assert.equal(states.at(-1).geometry.minPct, 50);
  guide.update({ type: 'left', dx: 1224 }, true, true);
  guide.dragging(false);
  assert.deepEqual(calls, [false, true]);
  assert.equal(writes.length, 1);
  cursor.x = 200;
  mouse.update([], handles);
  guide.stop();
  mouse.update([], handles);
  assert.deepEqual(calls, [false, true, false, true]);
  assert.equal(controller.isPaused(), false);
  assert.equal(controller.mode, 'returning');
  assert.equal(pos.x, 100);
  assert.equal(states.at(-1).mode, 'off');
});

test('edit survives slider previews and cleans up an interrupted height drag, preserving other pauses', t => {
  const { guide, controller, mouse, states, writes, calls, pos } = fixture(t);
  controller.setPauseReason('chat', true);
  guide.setMode('preview');
  guide.setMode('edit');
  guide.update({ type: 'preset', ...range }, true, false);
  t.mock.timers.tick(2000);
  assert.equal(states.at(-1).mode, 'edit');
  guide.dragging(true);
  guide.update({ type: 'height', dy: -100 }, false, true);
  assert.equal(pos.y, 896);
  guide.stop();
  guide.update({ type: 'height', dy: -200 }, true, true);
  guide.dragging(true);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], { groundOffsetPx: 100, snapToGround: true });
  assert.deepEqual(calls, [false, true]);
  assert.deepEqual([...controller.pauseReasons], ['chat']);
  mouse.update([[180, 340, 220, 380]]);
  assert.equal(calls.at(-1), false);
});

test('diagram pan accepts an absolute left percentage and does not accumulate rounding errors', () => {
  const start = { minXRatio: 0.22, maxXRatio: 0.64 };
  for (const [ratio, min, max] of [[0.49, 0.49, 0.91], [1, 0.58, 1], [-1, 0, 0.42]]) {
    const result = applyTrackGuideDrag(start, area, { type: 'pan', ratio });
    assert.deepEqual([result.minXRatio, result.maxXRatio], [min, max]);
  }
});

test('keyboard steps accumulate from the latest guide state and preserve the active mode', t => {
  const { guide, states, writes } = fixture(t);
  guide.update({ type: 'left', stepPct: 1 }, true, false);
  guide.update({ type: 'left', stepPct: 5 }, true, false);
  assert.equal(states.at(-1).geometry.minPct, 6);
  assert.equal(states.at(-1).mode, 'preview');
  guide.setMode('edit');
  guide.update({ type: 'right', stepPct: -5 }, true, false);
  guide.update({ type: 'pan', stepPct: -1 }, true, false);
  assert.deepEqual(writes.at(-1), { minXRatio: 0.05, maxXRatio: 0.94 });
  guide.update({ type: 'right', ratio: 0 }, true, false);
  assert.equal(states.at(-1).geometry.maxPct, 10);
  assert.equal(states.at(-1).mode, 'edit');
});
