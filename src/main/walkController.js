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
const FOOT_PADDING_PX = 24;
const EDGE_MARGIN_PX = 56;
const MIN_RANGE_SPAN_RATIO = 0.12;

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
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
    this.random = typeof options.random === 'function' ? options.random : Math.random;

    this.walkCfg = normalizeWalkConfig(options.walkCfg);
    this.scale = Number(options.scale) || 0.75;
    this.lockPosition = Boolean(options.lockPosition);
    this.isWorking = false;
    this.pauseReasons = new Set();

    this.posX = 0;
    this.posY = 0;
    this.initialized = false;
    this.mode = 'idle'; // 'idle' | 'walking' | 'patrol'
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

  _emitPosition(moving, track, immediate = false) {
    if (!this.onPositionUpdate) return;
    const activeTrack = track || this._getTrack();
    const { speedPxPerSec, animTimeScale } = computeWalkKinematics(this.scale, this.walkCfg.speedMultiplier);
    const vx = moving ? this.facing * speedPxPerSec : 0;
    this.onPositionUpdate({
      x: this.posX,
      y: this.posY,
      vx,
      minX: activeTrack.minWinX,
      maxX: activeTrack.maxWinX,
      moving: Boolean(moving),
      facing: this.facing,
      animTimeScale: moving ? animTimeScale : 1.0,
      immediate: Boolean(immediate),
    });
  }

  _emitVisual(moving) {
    const { animTimeScale } = computeWalkKinematics(this.scale, this.walkCfg.speedMultiplier);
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

  setPauseReason(reason, active) {
    const wasPaused = this.isPaused();
    if (active) {
      this.pauseReasons.add(reason);
    } else {
      this.pauseReasons.delete(reason);
    }
    const nowPaused = this.isPaused();
    if (nowPaused && !wasPaused) {
      this.mode = 'idle';
      this.targetX = null;
      this._emitVisual(false);
      if (this.initialized) {
        this._emitPosition(false, null, false);
      }
    } else if (!nowPaused && wasPaused) {
      this._syncPositionFromWindow();
      if (reason === 'drag' && this.walkCfg.snapToGround) {
        this.snapToTrack(true);
      }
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
    const prevCfg = this.walkCfg;
    this.walkCfg = normalizeWalkConfig(mergedWalk);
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
      (!prevCfg.snapToGround && this.walkCfg.snapToGround);

    if (this.initialized && trackChanged) {
      this.snapToTrack(false);
    }

    if (!this.walkCfg.enabled || this.lockPosition) {
      this.mode = 'idle';
      this.targetX = null;
      this._emitVisual(false);
      if (this.initialized) {
        this._emitPosition(false, null, false);
      }
    } else if (this.mode === 'walking' || this.mode === 'patrol') {
      // Refresh timeScale immediately when user adjusts speed or scale while moving
      this._emitVisual(true);
      if (this.initialized) {
        this._emitPosition(true, null, false);
      }
    }
  }

  snapToTrack(persist = false) {
    this._syncPositionFromWindow();
    if (!this.initialized) return;
    const track = this._getTrack();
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

    if (!this.walkCfg.enabled || this.isPaused()) {
      if (this.mode !== 'idle') {
        this.mode = 'idle';
        this.targetX = null;
        this._emitVisual(false);
      }
      return;
    }

    const track = this._getTrack();
    const span = track.maxWinX - track.minWinX;
    if (span < 10) {
      this._emitVisual(false);
      return;
    }

    const { speedPxPerSec } = computeWalkKinematics(this.scale, this.walkCfg.speedMultiplier);
    const maxStep = speedPxPerSec * clamp(dtSec, 0.001, 0.2);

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
    this.lastTickAt = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      const dtSec = (now - this.lastTickAt) / 1000;
      this.lastTickAt = now;
      this.step(dtSec);
    }, this.tickMs);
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
