const DEFAULT_WALK_CONFIG = {
  enabled: true,
  walkWhileWorking: true,
  snapToGround: true,
  groundOffsetPx: 0,
  minXRatio: 0.0,
  maxXRatio: 1.0,
  speedMultiplier: 1.0, // 1.0 = natural stride-matched speed for current scale
};

// Empirically matched stride speed at scale=1.0 for Arknights chibi Move animation (~84 px/s).
// At default scale=0.75, natural speed is ~63 px/s with Spine timeScale=1.0 (zero foot sliding).
const BASE_NATURAL_SPEED_AT_SCALE_1 = 84;
const GRAVITY_PX_PER_SEC2 = 1900;
const FALL_TICK_MS = 16;
const FOOT_PADDING_PX = 24;
const EDGE_MARGIN_PX = 56;
const MIN_RANGE_SPAN_RATIO = 0.12;

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function clampVisibleX(x, area, winW) {
  return clamp(x, area.x - Math.round(winW * 0.35), area.x + area.width - Math.round(winW * 0.65));
}

function normalizeWalkConfig(raw = {}) {
  const merged = { ...DEFAULT_WALK_CONFIG, ...(raw || {}) };
  let minXRatio = clamp(Number(merged.minXRatio) || 0, 0, 1 - MIN_RANGE_SPAN_RATIO);
  let maxXRatio = clamp(Number.isFinite(Number(merged.maxXRatio)) ? Number(merged.maxXRatio) : 1, MIN_RANGE_SPAN_RATIO, 1);
  if (maxXRatio - minXRatio < MIN_RANGE_SPAN_RATIO) {
    maxXRatio = Math.min(1, minXRatio + MIN_RANGE_SPAN_RATIO);
    minXRatio = Math.max(0, maxXRatio - MIN_RANGE_SPAN_RATIO);
  }
  return {
    enabled: merged.enabled !== false,
    walkWhileWorking: merged.walkWhileWorking !== false,
    snapToGround: merged.snapToGround !== false,
    groundOffsetPx: clamp(Math.round(Number(merged.groundOffsetPx) || 0), 0, 1200),
    minXRatio: Math.round(minXRatio * 100) / 100,
    maxXRatio: Math.round(maxXRatio * 100) / 100,
    speedMultiplier: clamp(Math.round((Number(merged.speedMultiplier) || 1) * 100) / 100, 0.4, 2.5),
  };
}

/**
 * Compute natural stride-matched speed (px/s) and Spine animation timeScale so legs never slide.
 */
function computeWalkKinematics(scale = 0.75, speedMultiplier = 1.0) {
  const safeScale = clamp(Number(scale) || 0.75, 0.35, 2.0);
  const mult = clamp(Number(speedMultiplier) || 1.0, 0.4, 2.5);
  const naturalSpeed = Math.round(BASE_NATURAL_SPEED_AT_SCALE_1 * safeScale);
  const speedPxPerSec = Math.max(18, Math.round(naturalSpeed * mult));
  const animTimeScale = clamp(Number((speedPxPerSec / Math.max(1, naturalSpeed)).toFixed(2)), 0.5, 2.2);
  return { naturalSpeed, speedPxPerSec, animTimeScale };
}

/**
 * Compute valid window X range and taskbar-aligned ground Y inside workArea.
 */
function computeTrackBounds(workArea, walkCfg, winW = 360, winH = 420) {
  const cfg = normalizeWalkConfig(walkCfg);
  const usableLeft = workArea.x + EDGE_MARGIN_PX;
  const usableRight = Math.max(usableLeft + 40, workArea.x + workArea.width - EDGE_MARGIN_PX);
  const span = usableRight - usableLeft;

  const minCenterX = usableLeft + span * cfg.minXRatio;
  const maxCenterX = usableLeft + span * cfg.maxXRatio;

  const minWinX = Math.round(minCenterX - winW / 2);
  const maxWinX = Math.round(maxCenterX - winW / 2);

  // At groundOffsetPx = 0, operator's feet (winH - FOOT_PADDING_PX) rest right on taskbar top edge.
  const baseGroundWinY = workArea.y + workArea.height - (winH - FOOT_PADDING_PX);
  const minWinY = workArea.y - Math.round(winH * 0.45);
  const groundWinY = Math.round(clamp(baseGroundWinY - cfg.groundOffsetPx, minWinY, baseGroundWinY));

  return {
    minWinX,
    maxWinX,
    groundWinY,
    baseGroundWinY,
  };
}

/**
 * Convert a current windowY back into groundOffsetPx above the taskbar.
 */
function computeGroundOffsetFromWindowY(workArea, windowY, winH = 420) {
  const baseGroundWinY = workArea.y + workArea.height - (winH - FOOT_PADDING_PX);
  return clamp(Math.round(baseGroundWinY - windowY), 0, Math.max(0, workArea.height - 120));
}

class WalkController {
  /**
   * Horizontal patrol & ground-line physics controller.
   */
  constructor(options = {}) {
    this.winW = options.winW || 360;
    this.winH = options.winH || 420;
    this.tickMs = options.tickMs || 33;
    this.getWorkArea = options.getWorkArea;
    this.getWindowPos = options.getWindowPos;
    this.setWindowBounds = options.setWindowBounds;
    this.onVisualState = typeof options.onVisualState === 'function' ? options.onVisualState : () => {};
    this.onPositionUpdate = typeof options.onPositionUpdate === 'function' ? options.onPositionUpdate : null;
    this.onPositionPersist = typeof options.onPositionPersist === 'function' ? options.onPositionPersist : () => {};
    this.onLanded = typeof options.onLanded === 'function' ? options.onLanded : () => {};
    this.random = typeof options.random === 'function' ? options.random : Math.random;

    this.walkCfg = normalizeWalkConfig(options.walkCfg);
    this.scale = Number(options.scale) || 0.75;
    this.lockPosition = Boolean(options.lockPosition);
    this.isWorking = false;
    this.pauseReasons = new Set();

    this.posX = 0;
    this.posY = 0;
    this.initialized = false;
    this.mode = 'idle'; // 'idle' | 'walking' | 'patrol' | 'falling' | 'returning'
    this.velY = 0;
    this.returnTargetX = null;
    // null means no recovery, otherwise retain the persist flag across temporary pauses.
    this.pendingReturn = null;
    this.targetX = null;
    this.facing = 1; // +1 right, -1 left
    this.idleRemainingSec = 3.5;
    this.lastVisualKey = '';
    this.timer = null;
    this.lastTickAt = 0;
  }

  _syncPositionFromWindow() {
    const pos = this.getWindowPos ? this.getWindowPos() : null;
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      this.posX = pos.x;
      this.posY = pos.y;
      this.initialized = true;
    }
  }

  _getTrack() {
    const workArea = this.getWorkArea();
    return computeTrackBounds(workArea, this.walkCfg, this.winW, this.winH);
  }

  _kinematics() {
    const normal = computeWalkKinematics(this.scale, this.walkCfg.speedMultiplier);
    if (this.mode !== 'returning') return normal;
    const speedPxPerSec = normal.naturalSpeed * 1.35;
    return { speedPxPerSec, animTimeScale: clamp(speedPxPerSec / normal.naturalSpeed, 0.6, 2.2) };
  }

  _emitPosition(moving, track, immediate = false) {
    if (!this.onPositionUpdate) return;
    const activeTrack = track || this._getTrack();
    const { speedPxPerSec, animTimeScale } = this._kinematics();
    const vx = moving ? this.facing * speedPxPerSec : 0;
    this.onPositionUpdate({
      x: this.posX,
      y: this.posY,
      vx,
      minX: activeTrack.minWinX,
      maxX: activeTrack.maxWinX,
      glideMinX: Math.min(activeTrack.minWinX, this.posX),
      glideMaxX: Math.max(activeTrack.maxWinX, this.posX),
      moving: Boolean(moving),
      facing: this.facing,
      animTimeScale: moving ? animTimeScale : 1.0,
      immediate: Boolean(immediate),
    });
  }

  _emitVisual(moving) {
    const { animTimeScale } = this._kinematics();
    const ts = moving ? animTimeScale : 1.0;
    const key = `${moving ? 1 : 0}:${this.facing}:${ts}`;
    if (key !== this.lastVisualKey) {
      this.lastVisualKey = key;
      this.onVisualState({ moving, facing: this.facing, animTimeScale: ts });
    }
  }

  isPaused() {
    return this.lockPosition || this.pauseReasons.size > 0;
  }

  _resetMotion() {
    if (this.mode === 'falling' && this.timer) this._schedule(this.tickMs);
    this.mode = 'idle';
    this.targetX = null;
    this.velY = 0;
    this.returnTargetX = null;
  }

  setPauseReason(reason, active) {
    const wasPaused = this.isPaused();
    if (active) {
      this.pauseReasons.add(reason);
    } else {
      this.pauseReasons.delete(reason);
    }
    const nowPaused = this.isPaused();
    if (nowPaused && !wasPaused) {
      this._resetMotion();
      this._emitVisual(false);
      if (this.initialized) this._emitPosition(false);
    } else if (!nowPaused && wasPaused) {
      this._syncPositionFromWindow();
      if (this.pendingReturn !== null) this.returnToTrack(this.pendingReturn);
    }
  }

  setWorking(working) {
    const next = Boolean(working);
    if (next === this.isWorking) return;
    this.isWorking = next;
    if (!next && this.mode === 'patrol') {
      this.mode = 'idle';
      this.targetX = null;
      this.idleRemainingSec = 3.5 + this.random() * 4;
      this._emitVisual(false);
      if (this.initialized) {
        this._emitPosition(false, null, false);
      }
    }
  }

  updateConfig({ walk, scale, lockPosition, randomWalk } = {}) {
    const mergedWalk = { ...(walk || {}) };
    if (walk === undefined && typeof randomWalk === 'boolean') {
      mergedWalk.enabled = randomWalk;
    }
    const wasLocked = this.lockPosition;
    const prevCfg = this.walkCfg;
    this.walkCfg = normalizeWalkConfig({ ...prevCfg, ...mergedWalk });
    if (Number.isFinite(Number(scale))) {
      this.scale = Number(scale);
    }
    if (typeof lockPosition === 'boolean') {
      this.lockPosition = lockPosition;
    }

    const trackChanged =
      prevCfg.groundOffsetPx !== this.walkCfg.groundOffsetPx ||
      prevCfg.minXRatio !== this.walkCfg.minXRatio ||
      prevCfg.maxXRatio !== this.walkCfg.maxXRatio ||
      prevCfg.snapToGround !== this.walkCfg.snapToGround ||
      prevCfg.enabled !== this.walkCfg.enabled;

    if (this.lockPosition) {
      this._resetMotion();
      this._emitVisual(false);
      if (this.initialized) this._emitPosition(false);
    } else if (this.initialized && (trackChanged || wasLocked)) {
      this.returnToTrack(this.pendingReturn ?? false);
    } else if (['walking', 'patrol', 'returning'].includes(this.mode)) {
      this._emitVisual(true);
      this._emitPosition(true);
    }
  }

  releaseFromDrag(persist = true) {
    this.pauseReasons.delete('drag');
    this._syncPositionFromWindow();
    if (!this.initialized) return;
    this.posX = clampVisibleX(this.posX, this.getWorkArea(), this.winW);
    this.returnToTrack(persist);
  }

  returnToTrack(persist = false) {
    if (!this.initialized) this._syncPositionFromWindow();
    if (!this.initialized) return;
    this._resetMotion();
    this.pendingReturn = persist;
    if (this.isPaused()) return;

    const track = this._getTrack();
    if (this.walkCfg.snapToGround && Math.abs(this.posY - track.groundWinY) > 1) {
      this.mode = 'falling';
      this.velY = this.posY < track.groundWinY ? 80 : 0;
      if (this.timer) this._schedule(FALL_TICK_MS);
      this._emitVisual(false);
      this._emitPosition(false, track);
      return;
    }
    if (this.walkCfg.snapToGround && this.posY !== track.groundWinY) {
      this.posY = track.groundWinY;
      this.setWindowBounds(Math.round(this.posX), this.posY, this.winW, this.winH);
    }
    this._startHorizontalReturn(track);
  }

  _startHorizontalReturn(track) {
    const { minWinX, maxWinX } = track;
    if (this.walkCfg.enabled && (this.posX < minWinX || this.posX > maxWinX)) {
      const inset = Math.min(24, Math.floor((maxWinX - minWinX) / 2));
      this.facing = this.posX < minWinX ? 1 : -1;
      this.returnTargetX = this.facing === 1 ? minWinX + inset : maxWinX - inset;
      this.mode = 'returning';
      this._emitVisual(true);
      this._emitPosition(true, track);
      return;
    }
    this._finishReturn(track);
  }

  _finishReturn(track) {
    const patrol = this.walkCfg.enabled && this.isWorking && this.walkCfg.walkWhileWorking;
    this.returnTargetX = null;
    this.mode = patrol ? 'patrol' : 'idle';
    this.idleRemainingSec = 3.5;
    this._emitPosition(patrol, track);
    this._emitVisual(patrol);
    if (this.pendingReturn) this.onPositionPersist(Math.round(this.posX), Math.round(this.posY));
    this.pendingReturn = null;
  }

  _stepFall(track, dt) {
    const ground = track.groundWinY;
    const lastY = Math.round(this.posY);
    if (this.posY < ground) {
      this.velY = Math.min(1450, this.velY + GRAVITY_PX_PER_SEC2 * dt);
      this.posY = Math.min(ground, this.posY + this.velY * dt);
    } else {
      const rise = Math.max(120 * dt, (this.posY - ground) * (1 - Math.exp(-14 * dt)));
      this.posY -= rise;
      if (this.posY - ground <= 1.5) this.posY = ground;
    }
    if (Math.round(this.posY) !== lastY) {
      this.setWindowBounds(Math.round(this.posX), Math.round(this.posY), this.winW, this.winH);
    }
    if (this.posY !== ground) {
      this._emitPosition(false, track);
      return;
    }
    this.onLanded({ impactSpeed: this.velY });
    this._resetMotion();
    this._startHorizontalReturn(track);
  }

  snapToTrack(persist = false) {
    this._syncPositionFromWindow();
    if (!this.initialized) return;
    const track = this._getTrack();
    if (this.pendingReturn !== null) {
      this.pendingReturn = null;
      this._resetMotion();
      this._emitVisual(false);
    }
    const nextX = clamp(this.posX, track.minWinX, track.maxWinX);
    const nextY = this.walkCfg.snapToGround ? track.groundWinY : this.posY;
    this.posX = nextX;
    this.posY = nextY;
    this.setWindowBounds(Math.round(nextX), Math.round(nextY), this.winW, this.winH);
    this._emitPosition(this.mode === 'walking' || this.mode === 'patrol', track, true);
    if (persist) {
      this.onPositionPersist(Math.round(nextX), Math.round(nextY));
    }
  }

  _pickNextTarget(track) {
    const span = track.maxWinX - track.minWinX;
    if (span < 20) return null;
    const minDelta = Math.min(90, span * 0.35);
    for (let i = 0; i < 6; i++) {
      const candidate = track.minWinX + this.random() * span;
      if (Math.abs(candidate - this.posX) >= minDelta) {
        return Math.round(candidate);
      }
    }
    return this.posX - track.minWinX > track.maxWinX - this.posX ? track.minWinX : track.maxWinX;
  }

  step(dtSec) {
    if (!this.initialized) {
      this._syncPositionFromWindow();
      if (!this.initialized) return;
    }

    if (this.isPaused()) return;
    const track = this._getTrack();
    const dt = clamp(dtSec, 0.001, 0.2);
    if (this.mode === 'falling') {
      this._stepFall(track, dt);
      return;
    }
    if (!this.walkCfg.enabled) return;
    const maxStep = this._kinematics().speedPxPerSec * dt;
    if (this.mode === 'returning') {
      if (Math.abs(this.returnTargetX - this.posX) <= maxStep) {
        this.posX = this.returnTargetX;
        this._finishReturn(track);
      } else {
        this.posX += this.facing * maxStep;
        this._emitPosition(true, track);
      }
      return;
    }
    const span = track.maxWinX - track.minWinX;
    if (span < 10) {
      this._emitVisual(false);
      return;
    }

    // Working patrol mode: walk back and forth across patrol bounds
    if (this.isWorking) {
      if (!this.walkCfg.walkWhileWorking) {
        if (this.mode !== 'idle') {
          this.mode = 'idle';
          this.targetX = null;
          this._emitVisual(false);
        }
        return;
      }
      this.mode = 'patrol';
      let nextX = this.posX + this.facing * maxStep;
      if (nextX >= track.maxWinX) {
        nextX = track.maxWinX;
        this.facing = -1;
      } else if (nextX <= track.minWinX) {
        nextX = track.minWinX;
        this.facing = 1;
      }
      const nextY = this.walkCfg.snapToGround ? track.groundWinY : this.posY;
      this.posX = nextX;
      this.posY = nextY;
      this.setWindowBounds(Math.round(nextX), Math.round(nextY), this.winW, this.winH);
      this._emitPosition(true, track, false);
      this._emitVisual(true);
      return;
    }

    // Idle / random autonomous walk mode
    if (this.mode === 'idle') {
      this.idleRemainingSec -= dtSec;
      if (this.idleRemainingSec <= 0) {
        const target = this._pickNextTarget(track);
        if (target === null) {
          this.idleRemainingSec = 5;
          return;
        }
        this.targetX = target;
        this.facing = target >= this.posX ? 1 : -1;
        this.mode = 'walking';
        this._emitVisual(true);
      }
      return;
    }

    // Actively walking toward targetX
    const target = clamp(this.targetX ?? this.posX, track.minWinX, track.maxWinX);
    const diff = target - this.posX;
    const nextY = this.walkCfg.snapToGround ? track.groundWinY : this.posY;

    if (Math.abs(diff) <= maxStep) {
      this.posX = target;
      this.posY = nextY;
      this.setWindowBounds(Math.round(this.posX), Math.round(this.posY), this.winW, this.winH);
      this.mode = 'idle';
      this.targetX = null;
      this.idleRemainingSec = 4 + this.random() * 6;
      this._emitPosition(false, track, false);
      this._emitVisual(false);
      this.onPositionPersist(Math.round(this.posX), Math.round(this.posY));
      return;
    }

    this.facing = diff >= 0 ? 1 : -1;
    this.posX += this.facing * maxStep;
    this.posY = nextY;
    this.setWindowBounds(Math.round(this.posX), Math.round(this.posY), this.winW, this.winH);
    this._emitPosition(true, track, false);
    this._emitVisual(true);
  }

  start() {
    this.stop();
    this._syncPositionFromWindow();
    if (this.walkCfg.snapToGround) {
      this.snapToTrack(false);
    }
    this._schedule(this.tickMs);
  }

  _schedule(interval) {
    this.stop();
    this.lastTickAt = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      const dtSec = (now - this.lastTickAt) / 1000;
      this.lastTickAt = now;
      this.step(dtSec);
    }, interval);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = {
  DEFAULT_WALK_CONFIG,
  BASE_NATURAL_SPEED_AT_SCALE_1,
  FOOT_PADDING_PX,
  EDGE_MARGIN_PX,
  MIN_RANGE_SPAN_RATIO,
  normalizeWalkConfig,
  computeWalkKinematics,
  computeTrackBounds,
  computeGroundOffsetFromWindowY,
  WalkController,
};
