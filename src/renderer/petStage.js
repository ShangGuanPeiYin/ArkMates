// Keep the original projection, pixel density and MSAA. A WebGL drawing
// buffer starts at bottom left, so only the top and right can be removed
// without translating any vertex or changing subpixel edge coverage.
function bufferExtent(bounds, previous, width, height, dpr, resolution) {
  const step = 8;
  const pad = 16;
  if (!Number.isInteger(dpr * step) || !Number.isInteger(resolution * step) ||
      !Number.isFinite(bounds?.right) || !Number.isFinite(bounds?.y) ||
      bounds.width <= 0 || bounds.height <= 0) {
    return { width, height };
  }
  const expand = (edge, old, limit) => {
    if (old && edge <= old - 4) return old;
    const next = Math.ceil((edge + pad) / step) * step;
    return Math.min(limit, Math.max(old || step, next));
  };
  return {
    width: expand(bounds.right, previous?.width, width),
    height: expand(height - bounds.y, previous?.height, height),
  };
}

// A Spine mask can first appear mid-animation, even when the visible bounds
// haven't changed. Keep its stencil and color passes on a full-size surface
// (or atlas cell) until the next model, scale or display reset.
function petBufferExtent(model, previous, clipping, width, height, dpr, resolution, history) {
  if (previous?.width === width && previous.height === height) return previous;
  if (clipping) return { width, height };
  const b = model.getBounds(true);
  if (previous && b.width > 0 && b.height > 0 &&
      (previous.width === width || b.right <= previous.width - 4) &&
      (previous.height === height || height - b.y <= previous.height - 4)) {
    if (!history) return previous;
    // Measure a whole interval of poses. A single small pose between two
    // swings must not repeatedly shrink and regrow the shared atlas.
    const now = performance.now();
    if (!history.until || now - history.last > 500) {
      history.until = now + 6000;
      history.right = b.right;
      history.y = b.y;
    }
    history.last = now;
    history.right = Math.max(history.right, b.right);
    history.y = Math.min(history.y, b.y);
    if (now < history.until) return previous;
    history.until = 0;
    const smaller = bufferExtent({ right: history.right, y: history.y, width: b.width, height: b.height },
      null, width, height, dpr, resolution);
    smaller.width = Math.min(smaller.width, previous.width);
    smaller.height = Math.min(smaller.height, previous.height);
    return smaller.width * smaller.height <= previous.width * previous.height * 0.75 ? smaller : previous;
  }
  if (history) history.until = 0;
  return bufferExtent(b, previous, width, height, dpr, resolution);
}

if (typeof module !== 'undefined') module.exports = { bufferExtent, petBufferExtent };
