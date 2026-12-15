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
function petBufferExtent(model, previous, clipping, width, height, dpr, resolution) {
  if (previous?.width === width && previous.height === height) return previous;
  if (clipping) return { width, height };
  const b = model.getBounds(true);
  if (previous && b.width > 0 && b.height > 0 &&
      (previous.width === width || b.right <= previous.width - 4) &&
      (previous.height === height || height - b.y <= previous.height - 4)) return previous;
  return bufferExtent(b, previous, width, height, dpr, resolution);
}

if (typeof module !== 'undefined') module.exports = { bufferExtent, petBufferExtent };
