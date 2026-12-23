const test = require('node:test');
const assert = require('node:assert/strict');

const {
  FOOT_PADDING_PX,
  computeWalkKinematics,
  computeTrackBounds,
  computeGroundOffsetFromWindowY,
  WalkController,
} = require('../src/main/walkController');

test('computeWalkKinematics matches stride speed to scale and locks animTimeScale', () => {
  const rec = computeWalkKinematics(0.75, 1.0);
  assert.equal(rec.naturalSpeed, 63);
  assert.equal(rec.speedPxPerSec, 63);
  assert.equal(rec.animTimeScale, 1.0);

  const fast = computeWalkKinematics(0.75, 1.5);
  assert.equal(fast.speedPxPerSec, 95);
  assert.equal(fast.animTimeScale, 1.51);

  const bigger = computeWalkKinematics(1.0, 1.0);
  assert.equal(bigger.naturalSpeed, 84);
  assert.equal(bigger.animTimeScale, 1.0);
});

test('computeTrackBounds aligns feet flush with taskbar at groundOffsetPx=0 and respects patrol range', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1032 };
  const full = computeTrackBounds(workArea, { groundOffsetPx: 0, minXRatio: 0, maxXRatio: 1 }, 360, 420);
  // Operator feet sit at windowY + (420 - 24) == 1032 (taskbar top edge)
  assert.equal(full.groundWinY + (420 - FOOT_PADDING_PX), workArea.height);
  assert.equal(computeGroundOffsetFromWindowY(workArea, full.groundWinY, 420), 0);

  const raised = computeTrackBounds(workArea, { groundOffsetPx: 200, minXRatio: 0.3, maxXRatio: 0.7 }, 360, 420);
  assert.equal(raised.groundWinY, full.groundWinY - 200);
  assert.equal(computeGroundOffsetFromWindowY(workArea, raised.groundWinY, 420), 200);
  assert.ok(raised.minWinX > full.minWinX);
  assert.ok(raised.maxWinX < full.maxWinX);
});

test('WalkController walks along ground line, flips facing, turns at edges in patrol mode, and pauses during interaction', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1032 };
  const win = { x: 400, y: 636 };
  const visuals = [];

  const ctrl = new WalkController({
    winW: 360,
    winH: 420,
    scale: 0.75,
    walkCfg: { enabled: true, walkWhileWorking: true, snapToGround: true, groundOffsetPx: 0, minXRatio: 0.2, maxXRatio: 0.5, speedMultiplier: 1.0 },
    getWorkArea: () => workArea,
    getWindowPos: () => ({ x: win.x, y: win.y }),
    setWindowBounds: (x, y) => {
      win.x = x;
      win.y = y;
    },
    onVisualState: (st) => visuals.push(st),
    random: () => 0.9,
  });

  ctrl.snapToTrack(false);
  const track = computeTrackBounds(workArea, ctrl.walkCfg, 360, 420);
  assert.equal(win.y, track.groundWinY);

  // Advance past idle wait to trigger walk toward right side of [0.2, 0.5]
  ctrl.idleRemainingSec = 0.01;
  ctrl.step(0.05);
  assert.equal(ctrl.mode, 'walking');
  const startX = win.x;
  ctrl.step(0.2);
  assert.notEqual(win.x, startX);
  assert.equal(win.y, track.groundWinY);
  assert.equal(visuals.at(-1).moving, true);
  assert.equal(visuals.at(-1).animTimeScale, 1.0);

  // Pause when chat opens -> must freeze position
  ctrl.setPauseReason('chat', true);
  const frozenX = win.x;
  ctrl.step(0.2);
  assert.equal(win.x, frozenX);
  assert.equal(visuals.at(-1).moving, false);

  // Resume and test working patrol boundary bounce
  ctrl.setPauseReason('chat', false);
  ctrl.setWorking(true);
  win.x = track.maxWinX - 2;
  ctrl.posX = win.x;
  ctrl.facing = 1;
  ctrl.step(0.1);
  assert.equal(win.x, track.maxWinX);
  assert.equal(ctrl.facing, -1);
});

test('WalkController emits sub-pixel position updates and zero velocity on pause/snap for GPU glide', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1032 };
  const win = { x: 500, y: 636 };
  const updates = [];

  const ctrl = new WalkController({
    winW: 360,
    winH: 420,
    scale: 0.75,
    walkCfg: { enabled: true, walkWhileWorking: true, snapToGround: true, groundOffsetPx: 0, minXRatio: 0, maxXRatio: 1, speedMultiplier: 1.0 },
    getWorkArea: () => workArea,
    getWindowPos: () => ({ x: win.x, y: win.y }),
    setWindowBounds: (x, y) => {
      win.x = x;
      win.y = y;
    },
    onPositionUpdate: (pos) => updates.push(pos),
    random: () => 0.8,
  });

  ctrl.snapToTrack(false);
  assert.equal(updates.at(-1).immediate, true);
  assert.equal(updates.at(-1).vx, 0);

  ctrl.setWorking(true);
  ctrl.step(0.033);
  const movingUpdate = updates.at(-1);
  assert.equal(movingUpdate.moving, true);
  assert.equal(movingUpdate.immediate, false);
  assert.ok(movingUpdate.vx > 0 && movingUpdate.vx < 63);
  assert.equal(movingUpdate.vx, 63 * movingUpdate.animTimeScale);
  ctrl.step(.15);
  assert.equal(updates.at(-1).vx, 63);
  assert.notEqual(movingUpdate.x, Math.round(movingUpdate.x)); // sub-pixel precision preserved

  ctrl.setPauseReason('chat', true);
  assert.equal(updates.at(-1).moving, false);
  assert.equal(updates.at(-1).vx, 0);
});
function dragFixture(walk = {}) {
  const area = { x: -1920, y: 0, width: 1920, height: 1032 };
  const walkCfg = { minXRatio: 0.25, maxXRatio: 0.75, ...walk };
  const track = computeTrackBounds(area, walkCfg);
  const win = { x: -1100, y: track.groundWinY };
  const bounds = [], updates = [], visuals = [], saved = [], landed = [];
  const ctrl = new WalkController({
    walkCfg,
    getWorkArea: () => area,
    getWindowPos: () => win,
    setWindowBounds: (x, y) => {
      bounds.push({ x, y });
      Object.assign(win, { x, y });
    },
    onPositionUpdate: (p) => {
      updates.push(p);
      win.x = p.x;
    },
    onVisualState: (s) => visuals.push(s),
    onPositionPersist: (x, y) => saved.push({ x, y }),
    onLanded: (info) => landed.push(info),
  });
  function drag(x, y) {
    ctrl.setPauseReason('drag', true);
    Object.assign(win, { x, y });
    ctrl.releaseFromDrag();
    assert.equal(ctrl.pauseReasons.has('drag'), false);
  }
  function advance(mode, dt = 0.016) {
    let frames = 0;
    while (ctrl.mode === mode && frames < 500) {
      ctrl.step(dt);
      frames++;
    }
    assert.notEqual(ctrl.mode, mode);
    assert.ok(frames > 1);
  }
  return { ctrl, track, win, bounds, updates, visuals, saved, landed, drag, advance };
}

test('high drop accelerates over multiple frames, caps impact and persists only on landing', () => {
  const { ctrl, track, win, saved, landed, drag, advance } = dragFixture();
  const start = track.groundWinY - 800;
  drag(win.x, start);
  assert.equal(ctrl.mode, 'falling');
  assert.equal(ctrl.velY, 80);
  assert.equal(ctrl.posY, start);
  ctrl.step(0.016);
  const firstY = ctrl.posY;
  assert.ok(firstY > start && firstY < start + 3);
  ctrl.step(0.016);
  assert.ok(ctrl.posY - firstY > firstY - start);
  assert.deepEqual(saved, []);
  assert.deepEqual(landed, []);
  advance('falling');
  assert.equal(win.y, track.groundWinY);
  assert.equal(ctrl.velY, 0);
  assert.equal(ctrl.mode, 'idle');
  assert.deepEqual(landed, [{ impactSpeed: 1450 }]);
  assert.deepEqual(saved, [win]);
});

test('below-ground drop rises with damping and lands without impact even with walking disabled', () => {
  const { ctrl, win, track, landed, saved, drag, advance } = dragFixture({ enabled: false });
  drag(track.minWinX - 90, track.groundWinY + 60);
  ctrl.step(0.016);
  assert.ok(Math.abs(ctrl.posY - track.groundWinY - 60 * Math.exp(-14 * 0.016)) < 1e-8);
  advance('falling');
  assert.equal(win.y, track.groundWinY);
  assert.equal(ctrl.mode, 'idle');
  assert.deepEqual(landed, [{ impactSpeed: 0 }]);
  assert.deepEqual(saved, [win]);
});

for (const facing of [1, -1]) {
  test('horizontal return from ' + (facing === 1 ? 'left' : 'right') + ' keeps glide bounds and stride in sync', () => {
    const { ctrl, win, track, updates, visuals, bounds, saved, drag, advance } = dragFixture();
    const edge = facing === 1 ? track.minWinX : track.maxWinX;
    const x = edge - facing * 120;
    drag(x, win.y);
    assert.equal(ctrl.mode, 'returning');
    assert.equal(ctrl.posX, x);
    assert.equal(ctrl.facing, facing);
    assert.equal(ctrl.returnTargetX, edge + facing * 24);
    const first = updates.at(-1);
    assert.equal(first.immediate, false);
    assert.equal(first.vx, facing * 63 * 1.35);
    assert.equal(first.animTimeScale, 1.35);
    assert.deepEqual(visuals.at(-1), { moving: true, facing, animTimeScale: 1.35 });
    ctrl.step(0.033);
    assert.equal(ctrl.posX, x + first.vx * 0.033);
    assert.deepEqual(saved, []);
    advance('returning', 0.033);
    for (const p of updates) {
      assert.equal(p.minX, track.minWinX);
      assert.equal(p.maxX, track.maxWinX);
      assert.equal(p.glideMinX, Math.min(p.minX, p.x));
      assert.equal(p.glideMaxX, Math.max(p.maxX, p.x));
    }
    assert.deepEqual(bounds, []);
    assert.equal(ctrl.mode, 'idle');
    assert.equal(win.x, edge + facing * 24);
    assert.deepEqual(saved, [win]);
  });
}

test('combined drop lands before running back, then continues working patrol', () => {
  const { ctrl, track, win, bounds, updates, saved, landed, drag, advance } = dragFixture();
  ctrl.setWorking(true);
  drag(track.maxWinX + 80, track.groundWinY - 250);
  advance('falling');
  assert.equal(landed.length, 1);
  assert.equal(win.x, track.maxWinX + 80);
  assert.equal(win.y, track.groundWinY);
  assert.equal(ctrl.mode, 'returning');
  assert.deepEqual(saved, []);
  const calls = bounds.length;
  advance('returning');
  assert.equal(bounds.length, calls);
  assert.equal(ctrl.mode, 'patrol');
  assert.equal(updates.at(-1).vx, -63);
  assert.deepEqual(saved, [win]);
});

for (const mode of ['falling', 'returning']) {
  test('re-grabbing immediately interrupts ' + mode + ' and replaces the old destination', () => {
    const { ctrl, win, track, saved, landed, drag, updates } = dragFixture();
    drag(track.minWinX - 80, track.groundWinY - (mode === 'falling' ? 200 : 0));
    ctrl.step(0.016);
    assert.equal(ctrl.mode, mode);
    const frozen = { ...win };
    ctrl.setPauseReason('drag', true);
    assert.equal(ctrl.mode, 'idle');
    assert.equal(ctrl.velY, 0);
    assert.equal(ctrl.returnTargetX, null);
    assert.equal(updates.at(-1).vx, 0);
    ctrl.step(0.2);
    assert.deepEqual(win, frozen);
    assert.deepEqual(saved, []);
    assert.deepEqual(landed, []);
    drag(track.maxWinX - 40, track.groundWinY);
    assert.deepEqual(saved, [win]);
  });
}

test('snap disabled retains dragged height throughout horizontal return', () => {
  const { ctrl, win, track, landed, drag, advance, bounds, saved } = dragFixture({ snapToGround: false });
  drag(track.maxWinX + 100, 122);
  assert.equal(ctrl.mode, 'returning');
  advance('returning');
  assert.equal(win.y, 122);
  assert.deepEqual(saved, [win]);
  assert.deepEqual(landed, []);
  assert.deepEqual(bounds, []);
});

test('shrinking the range starts a smooth return and explicit snap still overrides it', () => {
  const { ctrl, win, updates, saved } = dragFixture();
  ctrl.snapToTrack();
  const x = win.x;
  ctrl.updateConfig({ walk: { minXRatio: 0.6 } });
  assert.equal(ctrl.mode, 'returning');
  assert.equal(ctrl.posX, x);
  assert.equal(updates.at(-1).immediate, false);
  ctrl.snapToTrack(true);
  assert.equal(ctrl.mode, 'idle');
  assert.equal(updates.at(-1).immediate, true);
  assert.equal(win.x, updates.at(-1).minX);
  assert.deepEqual(saved, [win]);
});

test('timer runs at 16ms only while falling and restores normal ticks on grab and landing', (t) => {
  const { ctrl, win, track, drag, advance } = dragFixture();
  const intervals = new Set();
  t.mock.method(global, 'setInterval', (_, ms) => {
    intervals.add(ms);
    return ms;
  });
  t.mock.method(global, 'clearInterval', (ms) => intervals.delete(ms));
  ctrl.start();
  assert.deepEqual([...intervals], [33]);
  drag(win.x, 30);
  assert.deepEqual([...intervals], [16]);
  ctrl.setPauseReason('drag', true);
  assert.deepEqual([...intervals], [33]);
  ctrl.releaseFromDrag();
  advance('falling');
  assert.deepEqual([...intervals], [33]);
  ctrl.stop();
  assert.equal(intervals.size, 0);
});

test('a paused drop waits for chat to close and saves once after recovery', () => {
  const { ctrl, win, saved, drag, advance, track } = dragFixture();
  ctrl.setPauseReason('chat', true);
  drag(track.maxWinX + 70, 100);
  ctrl.step(0.1);
  assert.equal(ctrl.posY, 100);
  assert.deepEqual(saved, []);
  ctrl.setPauseReason('chat', false);
  advance('falling');
  advance('returning');
  assert.deepEqual(saved, [win]);
});

test('release limits only the screen edge and a click alone never snaps or saves', () => {
  const { ctrl, win, track, saved, bounds, drag } = dragFixture();
  ctrl.setPauseReason('drag', true);
  ctrl.setPauseReason('drag', false);
  assert.deepEqual(bounds, []);
  assert.deepEqual(saved, []);
  drag(-4000, win.y);
  assert.equal(ctrl.posX, -1920 - 126);
  assert.ok(ctrl.posX < track.minWinX);
  assert.equal(ctrl.mode, 'returning');
  assert.deepEqual(bounds, []);
});

test('locked range changes wait until unlock and return without saving config-only motion', () => {
  const { ctrl, win, saved, advance } = dragFixture();
  ctrl.snapToTrack();
  const x = win.x;
  ctrl.updateConfig({ lockPosition: true, walk: { minXRatio: 0.6 } });
  ctrl.step(0.2);
  assert.equal(ctrl.posX, x);
  ctrl.updateConfig({ lockPosition: false });
  assert.equal(ctrl.mode, 'returning');
  advance('returning');
  assert.deepEqual(saved, []);
});

test('locked menu walk returns after an interrupted outing, even with automatic walking disabled', () => {
  const { ctrl, win, saved, track } = dragFixture({ enabled: false });
  ctrl.updateConfig({ lockPosition: true });
  ctrl.setWorking(true);
  const home = { ...win };
  ctrl.random = () => .95;
  ctrl.requestManualWalk(true);
  assert.ok(ctrl.trip.target <= track.maxWinX);
  ctrl.step(.15);
  assert.ok(win.x > home.x);
  ctrl.setPauseReason('behavior', true);
  ctrl.requestManualWalk(false);
  ctrl.setPauseReason('rest', true);
  ctrl.setPauseReason('behavior', false);
  const paused = win.x;
  ctrl.step(.2);
  assert.equal(win.x, paused);
  ctrl.setPauseReason('interact', true);
  ctrl.setPauseReason('rest', false);
  ctrl.step(.2);
  assert.equal(win.x, paused);
  ctrl.setPauseReason('interact', false);
  for (let i = 0; i < 100; i++) ctrl.step(.05);
  assert.deepEqual(win, home);
  assert.equal(ctrl.trip, null);
  assert.equal(ctrl.lockPosition, true);
  assert.equal(ctrl.walkCfg.enabled, false);
  assert.deepEqual(saved, []);
});

for (const locked of [true, false]) {
  test('manual walk completes with auto walking off, locked=' + locked, () => {
    const { ctrl, win, saved } = dragFixture({ enabled: false });
    ctrl.snapToTrack(false);
    ctrl.updateConfig({ lockPosition: locked });
    const home = win.x;
    ctrl.requestManualWalk(true);
    const goal = ctrl.trip.target;
    let reached = false;
    for (let i = 0; i < 600; i++) {
      ctrl.step(.05);
      if (win.x === goal) reached = true;
    }
    assert.ok(reached);
    assert.equal(win.x, locked ? home : goal);
    assert.equal(saved.length, locked ? 0 : 1);
    assert.equal(ctrl.trip, null);
  });
}

test('a planned stop slows both position and stride before arriving', () => {
  const { ctrl, track, updates } = dragFixture();
  ctrl.snapToTrack(false);
  ctrl.mode = 'walking';
  ctrl.posX = track.minWinX + 30;
  ctrl.targetX = ctrl.posX + 40;
  const target = ctrl.targetX;
  for (let i = 0; i < 100 && ctrl.mode === 'walking'; i++) ctrl.step(.033);
  assert.equal(ctrl.posX, target);
  assert.equal(ctrl.mode, 'idle');
  const speeds = updates.filter(p => p.moving);
  assert.ok(speeds.length > 5);
  assert.ok(speeds.at(-1).vx < 63);
  for (const p of speeds) assert.equal(p.vx, 63 * p.animTimeScale);
});
