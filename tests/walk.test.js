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
  assert.equal(movingUpdate.vx, 63);
  assert.notEqual(movingUpdate.x, Math.round(movingUpdate.x)); // sub-pixel precision preserved

  ctrl.setPauseReason('chat', true);
  assert.equal(updates.at(-1).moving, false);
  assert.equal(updates.at(-1).vx, 0);
});
