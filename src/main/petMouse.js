const { createInputRepair } = require('./petInputWin');

function hitsRegion(point, bounds, zoom, regions) {
  // Electron screen and content bounds are both DIP. DOM rects are CSS pixels.
  const dx = point.x - bounds.x;
  const dy = point.y - bounds.y;
  if (dx < 0 || dy < 0 || dx >= bounds.width || dy >= bounds.height) return false;
  const x = dx / zoom;
  const y = dy / zoom;
  return regions.some(([left, top, right, bottom]) =>
    x >= left && x < right && y >= top && y < bottom);
}

// One native cursor query per polling interval, regardless of pet count.
// Region/drag updates still sample immediately, even between timer ticks.
const pointerPolls = new WeakMap();
const pointerIntervals = new WeakMap();

function setPointerInterval(screen, ms) {
  if (![20, 32, 50].includes(ms) || (pointerIntervals.get(screen) ?? 20) === ms) return;
  pointerIntervals.set(screen, ms);
  const poll = pointerPolls.get(screen);
  if (!poll) return;
  clearInterval(poll.timer);
  poll.timer = setInterval(poll.tick, ms);
}

function subscribePointer(screen, refresh) {
  let poll = pointerPolls.get(screen);
  if (!poll) {
    const listeners = new Set();
    const tick = () => {
      let point;
      const sample = () => point ??= screen.getCursorScreenPoint();
      for (const update of listeners) update(sample);
    };
    poll = { listeners, tick, timer: setInterval(tick, pointerIntervals.get(screen) ?? 20) };
    pointerPolls.set(screen, poll);
  }
  poll.listeners.add(refresh);
  return () => {
    poll.listeners.delete(refresh);
    if (!poll.listeners.size) {
      clearInterval(poll.timer);
      pointerPolls.delete(screen);
    }
  };
}

function createPetMouse(win, screen, repairInput = createInputRepair(win)) {
  let regions = [];
  let dragging = false;
  let guideEnabled = false;
  let guideDragging = false;
  let guideRegions = [];
  let ignoring = true; // createPetBandWindow starts in passthrough mode.

  function refresh(sample) {
    if (win.isDestroyed()) return;
    let hit = dragging || guideDragging;
    if (!hit && (regions.length || guideRegions.length) && win.isVisible(sample)) {
      const point = sample ? sample() : screen.getCursorScreenPoint();
      const bounds = win.getContentBounds(sample);
      const zoom = win.webContents.getZoomFactor(sample);
      hit = hitsRegion(point, bounds, zoom, regions) || hitsRegion(point, bounds, zoom, guideRegions);
    }
    // Occlusion can change with the pointer still over the same pet.
    if (hit) repairInput?.(sample);
    if (ignoring === !hit) return;
    win.setIgnoreMouseEvents(!hit);
    ignoring = !hit;
  }

  function reset() {
    regions = [];
    guideRegions = [];
    guideDragging = false;
    dragging = false;
    refresh();
  }

  let unsubscribe;
  function setPolling(enabled) {
    if (enabled) unsubscribe ??= subscribePointer(screen, refresh);
    else {
      unsubscribe?.();
      unsubscribe = null;
    }
  }
  setPolling(true);
  win.on('hide', () => {
    setPolling(false);
    dragging = guideDragging = false;
    // Leave the last rectangles available for the first poll after a show.
    if (!ignoring && !win.isDestroyed()) win.setIgnoreMouseEvents(true);
    ignoring = true;
  });
  win.on('show', () => setPolling(true));
  win.once('closed', () => setPolling(false));
  win.webContents.on('did-start-loading', reset);
  win.webContents.on('render-process-gone', reset);

  return {
    setGuideEnabled(enabled) {
      guideEnabled = enabled;
      guideDragging = false;
      guideRegions = [];
      refresh();
    },
    setGuideDragging(active) {
      guideDragging = guideEnabled && active;
      refresh();
    },
    update(next, handles = [], sample) {
      const valid = list => Array.isArray(list) && list.every(r =>
        Array.isArray(r) && r.length === 4 && r.every(Number.isFinite));
      if (!valid(next) || !valid(handles)) return;
      regions = next;
      guideRegions = guideEnabled ? handles : [];
      refresh(sample);
    },
    setDragging(active) {
      dragging = active;
      refresh();
    },
  };
}

module.exports = { createPetMouse, hitsRegion, setPointerInterval };
