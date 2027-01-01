// Keep the full projection. A left inset must translate the viewport and
// the output by opposite whole pixel amounts at both resolutions.
function petPixelStep(dpr, resolution) {
  // At 135% the two grids meet every 20 CSS pixels, or every 40 for 1.5×.
  // Fractional DPR can be a float32 value when Chromium reports it.
  const aligned = px => Math.abs(px - Math.round(px)) < 1e-5;
  for (let step = 8; step <= 64; step++) {
    if (aligned(dpr * step) && aligned(resolution * step)) return step;
  }
  return 0;
}

function bufferExtent(bounds, previous, width, height, dpr, resolution) {
  const step = petPixelStep(dpr, resolution);
  const pad = 16;
  if (!step ||
      !Number.isFinite(bounds?.right) || !Number.isFinite(bounds?.y) ||
      !Number.isFinite(bounds.x ?? 0) || (bounds.x ?? 0) >= bounds.right ||
      !(bounds.width > 0 && bounds.height > 0)) {
    return { width, height };
  }
  const expand = (edge, old, limit) => {
    if (old && edge <= old - 4) return old;
    const next = Math.ceil((edge + pad) / step) * step;
    return Math.min(limit, Math.max(old || step, next));
  };
  const oldLeft = previous?.left || 0;
  const x = bounds.x ?? 0;
  const left = previous && x >= oldLeft + 4 ? oldLeft :
    Math.max(0, Math.min(previous ? oldLeft : width - step, Math.floor((x - pad) / step) * step));
  const right = expand(bounds.right, previous && oldLeft + previous.width, width);
  const extent = { width: right - left, height: expand(height - bounds.y, previous?.height, height) };
  if (left) extent.left = left;
  return extent;
}

// A Spine mask can first appear mid-animation, even when the visible bounds
// haven't changed. Keep its stencil and color passes on a full-size surface
// (or atlas cell) until the next model, scale or display reset.
function petBufferExtent(model, previous, clipping, width, height, dpr, resolution, history) {
  if (previous?.width === width && previous.height === height) return previous;
  if (clipping) return { width, height };
  const b = model.getBounds(true);
  const left = previous?.left || 0;
  const right = left + (previous?.width || 0);
  if (previous && b.width > 0 && b.height > 0 &&
      (!left || b.x >= left + 4) && (right === width || b.right <= right - 4) &&
      (previous.height === height || height - b.y <= previous.height - 4)) {
    if (!history) return previous;
    // Measure a whole interval of poses. A single small pose between two
    // swings must not repeatedly shrink and regrow the shared atlas.
    const now = performance.now();
    if (!history.until || now - history.last > 500) {
      history.until = now + 6000;
      history.x = b.x ?? 0;
      history.right = b.right;
      history.y = b.y;
    }
    history.last = now;
    history.x = Math.min(history.x, b.x ?? 0);
    history.right = Math.max(history.right, b.right);
    history.y = Math.min(history.y, b.y);
    if (now < history.until) return previous;
    history.until = 0;
    const smaller = bufferExtent({ x: history.x, right: history.right, y: history.y, width: b.width, height: b.height },
      null, width, height, dpr, resolution);
    const nextLeft = Math.max(left, smaller.left || 0);
    smaller.width = Math.min(right, (smaller.left || 0) + smaller.width) - nextLeft;
    if (nextLeft) smaller.left = nextLeft;
    smaller.height = Math.min(smaller.height, previous.height);
    return smaller.width * smaller.height <= previous.width * previous.height * 0.75 ? smaller : previous;
  }
  if (history) history.until = 0;
  return bufferExtent(b, previous, width, height, dpr, resolution);
}

if (typeof module !== 'undefined') module.exports = { bufferExtent, petBufferExtent };
