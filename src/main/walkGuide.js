const { computeTrackGuideGeometry, applyTrackGuideDrag, normalizeWalkConfig } = require('./walkController');

function createWalkGuide({ controller, mouse, getArea, getWalk, persist, send }) {
  let mode = 'off';
  let timeout;
  let patch = {};
  let origin = null; // Fixed pointerdown snapshot for cumulative screen deltas.

  function snapshot() {
    const walk = normalizeWalkConfig({ ...getWalk(), ...patch });
    const geometry = computeTrackGuideGeometry(getArea(), walk);
    walk.groundOffsetPx = geometry.groundOffsetPx;
    return { mode, geometry, walk };
  }

  function publish(fade = false) {
    send({ ...snapshot(), fade });
  }

  function flush() {
    if (!Object.keys(patch).length) return;
    const pending = patch;
    patch = {};
    persist(pending);
  }

  function stop(fade = false) {
    if (mode === 'off') return;
    clearTimeout(timeout);
    const editing = mode === 'edit';
    mode = 'off';
    origin = null;
    mouse.setGuideEnabled(false);
    try {
      flush();
    } finally {
      if (editing) controller.setPauseReason('track-edit', false);
      publish(fade);
    }
  }

  function setMode(next) {
    if (next === 'off') return stop();
    if (next === 'edit' && mode !== 'edit') {
      clearTimeout(timeout);
      mode = 'edit';
      controller.setPauseReason('track-edit', true);
      controller.alignGuideHeight(snapshot().geometry.groundWinY);
      mouse.setGuideEnabled(true);
    } else if (next === 'preview' && mode !== 'edit') {
      mode = 'preview';
      clearTimeout(timeout);
      timeout = setTimeout(() => stop(true), 1600);
    }
    publish();
  }

  function dragging(active) {
    if (mode !== 'edit') return;
    origin = active ? snapshot().walk : null;
    mouse.setGuideDragging(active);
    if (!active) flush();
  }

  function update(action, commit, desktop) {
    if (desktop && (!origin || mode !== 'edit')) return;
    if (!desktop && origin) return;
    if (action) {
      const start = origin || snapshot().walk;
      const area = getArea();
      const walk = applyTrackGuideDrag(start, area, action);
      // Pointer moves can outnumber distinct percentage steps by a factor of 20+.
      if (desktop && !commit && Object.keys(patch).length &&
          Object.entries(patch).every(([key, value]) => walk[key] === value)) return;
      if (action.type === 'height') {
        patch.groundOffsetPx = walk.groundOffsetPx;
        patch.snapToGround = true;
        controller.alignGuideHeight(computeTrackGuideGeometry(area, walk).groundWinY);
        if (!desktop) controller.updateConfig({ walk: patch });
      } else if (['left', 'right', 'pan'].includes(action.type)) {
        patch.minXRatio = walk.minXRatio;
        patch.maxXRatio = walk.maxXRatio;
      } else if (!desktop && action.type === 'preset') {
        const cfg = normalizeWalkConfig(action);
        patch.minXRatio = cfg.minXRatio;
        patch.maxXRatio = cfg.maxXRatio;
      }
    }
    if (commit) flush();
    if (desktop) publish();
    else setMode('preview');
  }

  return { setMode, update, dragging, stop, publish, snapshot };
}

module.exports = { createWalkGuide };
