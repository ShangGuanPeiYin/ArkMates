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

function createPetMouse(win, screen) {
  let regions = [];
  let dragging = false;
  let ignoring = true; // createPetBandWindow starts in passthrough mode.

  function refresh() {
    if (win.isDestroyed()) return;
    const hit = dragging || (regions.length > 0 && win.isVisible() &&
      hitsRegion(screen.getCursorScreenPoint(), win.getContentBounds(), win.webContents.getZoomFactor(), regions));
    if (ignoring === !hit) return;
    win.setIgnoreMouseEvents(!hit);
    ignoring = !hit;
  }

  function reset() {
    regions = [];
    dragging = false;
    refresh();
  }

  const timer = setInterval(refresh, 20);
  win.once('closed', () => clearInterval(timer));
  win.webContents.on('did-start-loading', reset);
  win.webContents.on('render-process-gone', reset);

  return {
    update(next) {
      if (!Array.isArray(next) || !next.every(r =>
        Array.isArray(r) && r.length === 4 && r.every(Number.isFinite))) return;
      regions = next;
      refresh();
    },
    setDragging(active) {
      dragging = active;
      refresh();
    },
  };
}

module.exports = { createPetMouse, hitsRegion };
