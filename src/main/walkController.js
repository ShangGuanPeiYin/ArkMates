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
const MAX_GROUND_OFFSET_PX = 1200;
const FOOT_PADDING_PX = 24;
const EDGE_MARGIN_PX = 56;
const MIN_RANGE_SPAN_RATIO = 0.05;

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
    groundOffsetPx: clamp(Math.round(Number(merged.groundOffsetPx) || 0), 0, MAX_GROUND_OFFSET_PX),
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

function trackLimits(workArea, winH) {
  const usableLeftX = EDGE_MARGIN_PX;
  const usableRightX = Math.max(usableLeftX + 40, workArea.width - EDGE_MARGIN_PX);
  const baseGroundWinY = workArea.y + workArea.height - (winH - FOOT_PADDING_PX);
  const minWinY = workArea.y - Math.round(winH * 0.45);
  const maxGroundOffsetPx = clamp(baseGroundWinY - minWinY, 0, MAX_GROUND_OFFSET_PX);
  return { usableLeftX, usableRightX, baseGroundWinY, maxGroundOffsetPx };
}

/**
 * Compute valid window X range and taskbar-aligned ground Y inside workArea.
 */
function computeTrackBounds(workArea, walkCfg, winW = 360, winH = 420) {
  const cfg = normalizeWalkConfig(walkCfg);
  const { usableLeftX, usableRightX, baseGroundWinY, maxGroundOffsetPx } = trackLimits(workArea, winH);
  const usableLeft = workArea.x + usableLeftX;
  const span = usableRightX - usableLeftX;

  const minCenterX = usableLeft + span * cfg.minXRatio;
  const maxCenterX = usableLeft + span * cfg.maxXRatio;

  const minWinX = Math.round(minCenterX - winW / 2);
  const maxWinX = Math.round(maxCenterX - winW / 2);

  const groundWinY = Math.round(baseGroundWinY - Math.min(cfg.groundOffsetPx, maxGroundOffsetPx));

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

function computeTrackGuideGeometry(workArea, walkCfg, winW = 360, winH = 420) {
  const cfg = normalizeWalkConfig(walkCfg);
  const bounds = computeTrackBounds(workArea, cfg, winW, winH);
  const { usableLeftX, usableRightX, maxGroundOffsetPx } = trackLimits(workArea, winH);
  const leftX = bounds.minWinX - workArea.x + winW / 2;
  const rightX = bounds.maxWinX - workArea.x + winW / 2;
  return {
    usableLeftX, usableRightX,
    leftX, rightX, baselineBottomPx: FOOT_PADDING_PX,
    minPct: Math.round(cfg.minXRatio * 100),
    maxPct: Math.round(cfg.maxXRatio * 100),
    spanPx: Math.round(rightX - leftX),
    groundOffsetPx: bounds.baseGroundWinY - bounds.groundWinY,
    groundWinY: bounds.groundWinY,
    maxGroundOffsetPx,
  };
}

// Deltas are screen DIP from pointerdown, never relative to the moving band.
function applyTrackGuideDrag(walkCfg, workArea, action) {
  const walk = normalizeWalkConfig(walkCfg);
  const g = computeTrackGuideGeometry(workArea, walk);
  const delta = Number.isFinite(action.stepPct)
    ? action.stepPct / 100
    : (Number.isFinite(action.dx) ? action.dx : 0) / (g.usableRightX - g.usableLeftX);
  const ratio = (start) => Number.isFinite(action.ratio) ? action.ratio : start + delta;
  switch (action.type) {
    case 'left':
      walk.minXRatio = clamp(ratio(walk.minXRatio), 0, walk.maxXRatio - MIN_RANGE_SPAN_RATIO);
      break;
    case 'right':
      walk.maxXRatio = clamp(ratio(walk.maxXRatio), walk.minXRatio + MIN_RANGE_SPAN_RATIO, 1);
      break;
    case 'pan': {
      const shift = clamp(Math.round((ratio(walk.minXRatio) - walk.minXRatio) * 100) / 100, -walk.minXRatio, 1 - walk.maxXRatio);
      walk.minXRatio += shift;
      walk.maxXRatio += shift;
      break;
    }
    case 'height': {
      const dy = Number.isFinite(action.dy) ? action.dy : 0;
      const offset = Number.isFinite(action.groundOffsetPx) ? action.groundOffsetPx : g.groundOffsetPx - dy;
      walk.groundOffsetPx = clamp(Math.round(offset), 0, g.maxGroundOffsetPx);
      walk.snapToGround = true;
      break;
    }
  }
  return normalizeWalkConfig(walk);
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
    this.onConversationEnd = options.onConversationEnd;
    this.random = typeof options.random === 'function' ? options.random : Math.random;

    this.walkCfg = normalizeWalkConfig(options.walkCfg);
    this.scale = Number(options.scale) || 0.75;
    this.lockPosition = Boolean(options.lockPosition);
    this.isWorking = false;
    this.pauseReasons = new Set();
    this.started = false;

    this.posX = 0;
    this.posY = 0;
    this.initialized = false;
    this.mode = 'idle'; // 'idle' | 'walking' | 'patrol' | 'falling' | 'returning'
    this.velY = 0;
    this.returnTargetX = null;
    // null means no recovery, otherwise retain the persist flag across temporary pauses.
    this.pendingReturn = null;
    this.trip = null;
    this.targetX = null;
    this.facing = 1; // +1 right, -1 left
    this.idleRemainingSec = 3.5;
    this.stride = 0;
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
    if (this.mode !== 'returning') {
      const factor = this.stride ?? 0;
      return { ...normal, speedPxPerSec: normal.speedPxPerSec * factor,
        animTimeScale: normal.animTimeScale * factor };
    }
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
    if (!moving) this.stride = 0;
    const { animTimeScale } = this._kinematics();
    const ts = moving ? animTimeScale : 1.0;
    const key = `${moving ? 1 : 0}:${this.facing}:${ts}:${!!this.trip}`;
    if (key !== this.lastVisualKey) {
      this.lastVisualKey = key;
      this.onVisualState({ moving, facing: this.facing, animTimeScale: ts, ...(this.trip && { manual: true }) });
    }
  }

  cancelTripForDisplayChange() {
    if (!this.trip) return;
    if (this.trip.finish) return this.cancelFurnitureWalk();
    this.trip = null;
    this._resetMotion();
    this._emitVisual(false);
  }

  // A furniture journey uses the normal stride, braking and facing logic, but
  // must never bypass a locked position or a disabled/out-of-bounds patrol.
  walkToFurniture(target, finish) {
    if (!this.initialized) this._syncPositionFromWindow();
    const track = this._getTrack();
    if (!this.initialized || this.trip || this.pendingReturn !== null || this.lockPosition ||
        !this.walkCfg.enabled || !Number.isFinite(target) ||
        target < track.minWinX || target > track.maxWinX ||
        this.pauseReasons.has('drag') || this.pauseReasons.has('hidden')) return false;
    this.trip = { target, finish };
    this._resetMotion();
    this._emitVisual(false);
    this._emitPosition(false);
    return true;
  }

  cancelFurnitureWalk() {
    const finish = this.trip?.finish;
    if (!finish) return;
    this.trip = null;
    this._resetMotion();
    this._emitVisual(false);
    this._emitPosition(false);
    finish(false);
  }

  // An explicit drop can interrupt the fall started by releaseFromDrag. Keep
  // the ordinary position persistence path, but land exactly on the anchor.
  dropOnFurniture(x, y, realign = false) {
    if (this.lockPosition || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const track = this._getTrack();
    if (x < track.minWinX || x > track.maxWinX) return false;
    this._resetMotion();
    this.pendingReturn = null;
    this.posX = x;
    this.posY = y;
    this.initialized = true;
    this.setWindowBounds(x, y, this.winW, this.winH);
    this._emitVisual(false);
    // The same sofa can change from one cushion to a full-length bed. Let
    // the renderer glide to its centre while blending the two poses.
    this._emitPosition(false, track, !realign);
    if (!realign) this.onPositionPersist(x, y);
    return true;
  }

  // A menu trip bypasses only the automatic walk and position switches.
  // Preserve the original anchor even across repeated commands and rests.
  requestManualWalk(start) {
    this.cancelFurnitureWalk();
    if (!this.initialized) this._syncPositionFromWindow();
    if (!this.initialized) return;
    const home = this.trip?.home ?? (this.lockPosition ? this.posX : null);
    const target = start ? this._pickNextTarget(this._getTrack()) : home;
    this.trip = target == null || (!start && target === this.posX)
      ? null : { home, target };
    this._resetMotion();
    this.idleRemainingSec = 3.5;
    this._emitVisual(false);
    this._emitPosition(false);
  }

  isPaused() {
    return (this.lockPosition && !this.trip) || this.pauseReasons.size > 0;
  }

  _resetMotion() {
    if (this.mode === 'falling' && this.timer) this._schedule(this.tickMs);
    this.mode = 'idle';
    this.targetX = null;
    this.velY = 0;
    this.returnTargetX = null;
  }

  setPauseReason(reason, active) {
    if (active && ['hidden', 'drag', 'track-edit'].includes(reason)) this.cancelFurnitureWalk();
    const ending = !active && (reason === 'chat' || reason === 'alert') && this.pauseReasons.has(reason);
    const wasPaused = this.isPaused();
    const wasHidden = this.pauseReasons.has('hidden');
    if (active) {
      this.pauseReasons.add(reason);
    } else {
      this.pauseReasons.delete(reason);
    }
    const nowPaused = this.isPaused();
    if (reason === 'hidden' && wasHidden !== Boolean(active) && this.started) {
      if (active) this.stopTimer();
      else this._schedule(this.tickMs);
    }
    if (nowPaused && !wasPaused) {
      this._resetMotion();
      this._emitVisual(false);
      if (this.initialized) this._emitPosition(false);
    } else if (!nowPaused && wasPaused) {
      this._syncPositionFromWindow();
      if (this.pendingReturn !== null) this.returnToTrack(this.pendingReturn);
    }
    if (ending && !this.conversationOpen()) this.onConversationEnd?.();
  }

  conversationOpen() {
    return this.pauseReasons.has('chat') || this.pauseReasons.has('alert');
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

    if (trackChanged || wasLocked !== this.lockPosition) this.cancelFurnitureWalk();
    if (wasLocked !== this.lockPosition) this.trip = null;
    if (this.trip && !trackChanged) return;
    if (this.lockPosition) {
      if (!wasLocked) this._syncPositionFromWindow();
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
    this.cancelFurnitureWalk();
    if (!this.lockPosition) this.trip = null;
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
    if (patrol && this.mode === 'returning') this.stride = 1;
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

  // Align the band without snapping X or losing a pending horizontal return.
  alignGuideHeight(y) {
    this._syncPositionFromWindow();
    if (!this.initialized || this.posY === y) return;
    this.posY = y;
    this.setWindowBounds(this.posX, y, this.winW, this.winH);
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
    if (this.trip) {
      this.mode = 'walking';
      this.targetX = this.trip.target;
    } else if (!this.walkCfg.enabled) return;
    // Share a velocity envelope between displacement, prediction and Spine.
    if (this.mode === 'walking' || (this.isWorking && this.walkCfg.walkWhileWorking && this.mode !== 'returning')) {
      const speed = computeWalkKinematics(this.scale, this.walkCfg.speedMultiplier).speedPxPerSec;
      const remaining = this.isWorking && !this.trip ? Infinity : Math.abs((this.targetX ?? this.posX) - this.posX);
      const brake = Math.sqrt(2 * remaining / (speed * .20));
      this.stride = Math.min(1, (this.stride ?? 0) + dt / .15, brake);
    }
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
    if (this.isWorking && !this.trip) {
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
    const target = this.trip?.target ?? clamp(this.targetX ?? this.posX, track.minWinX, track.maxWinX);
    const diff = target - this.posX;
    const nextY = !this.trip && this.walkCfg.snapToGround ? track.groundWinY : this.posY;

    if (Math.abs(diff) <= maxStep) {
      this.posX = target;
      this.posY = nextY;
      this.setWindowBounds(Math.round(this.posX), Math.round(this.posY), this.winW, this.winH);
      this.mode = 'idle';
      this.targetX = null;
      this.idleRemainingSec = 4 + this.random() * 6;
      const finish = this.trip?.finish;
      this._emitPosition(false, track, !!finish);
      this._emitVisual(false);
      if (finish) {
        this.trip = null;
        finish(true);
        return;
      }
      const home = this.trip?.home;
      this.trip = home != null && home !== target ? { home, target: home } : null;
      if (home == null) this.onPositionPersist(Math.round(this.posX), Math.round(this.posY));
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
    if (this.walkCfg.snapToGround && this.walkCfg.enabled && !this.lockPosition) {
      this.snapToTrack(false);
    }
    this._schedule(this.tickMs);
  }

  _schedule(interval) {
    this.stopTimer();
    this.started = true;
    if (this.pauseReasons.has('hidden')) return;
    this.lastTickAt = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      const dtSec = (now - this.lastTickAt) / 1000;
      this.lastTickAt = now;
      this.step(dtSec);
    }, interval);
  }

  stop() {
    this.cancelFurnitureWalk();
    this.started = false;
    this.stopTimer();
  }

  stopTimer() {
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
  computeTrackGuideGeometry,
  applyTrackGuideDrag,
  computeGroundOffsetFromWindowY,
  WalkController,
};
