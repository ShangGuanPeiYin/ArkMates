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

function createPetMouse(win, screen, repairInput = createInputRepair(win)) {
  let regions = [];
  let dragging = false;
  let guideEnabled = false;
  let guideDragging = false;
  let guideRegions = [];
  let ignoring = true; // createPetBandWindow starts in passthrough mode.

  function refresh() {
    if (win.isDestroyed()) return;
    let hit = dragging || guideDragging;
    if (!hit && (regions.length || guideRegions.length) && win.isVisible()) {
      const point = screen.getCursorScreenPoint();
      const bounds = win.getContentBounds();
      const zoom = win.webContents.getZoomFactor();
      hit = hitsRegion(point, bounds, zoom, regions) || hitsRegion(point, bounds, zoom, guideRegions);
    }
    // Occlusion can change with the pointer still over the same pet.
    if (hit) repairInput?.();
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

  const timer = setInterval(refresh, 20);
  win.once('closed', () => clearInterval(timer));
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
    update(next, handles = []) {
      const valid = list => Array.isArray(list) && list.every(r =>
        Array.isArray(r) && r.length === 4 && r.every(Number.isFinite));
      if (!valid(next) || !valid(handles)) return;
      regions = next;
      guideRegions = guideEnabled ? handles : [];
      refresh();
    },
    setDragging(active) {
      dragging = active;
      refresh();
    },
  };
}

module.exports = { createPetMouse, hitsRegion };
