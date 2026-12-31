// Rebuild the bundled sprites from the exact, unmodified 226 × 169 catalog
// exports used for annotation. This is an offline maintainer tool, not the
// in-app importer. Different exports require their own registration points.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const catalog = require('../src/main/furnitureCatalog.json');
const { profile } = require('../src/furniture');

const W = 226, H = 169;
const count = W * H;
const sourceDigest = 'e2cb7519fc62e935686b00e0094411efaf97d96dbbb0008d2e6974af308686e4';

// The gray gradient is shared across the catalog. Sample the same scanline
// across the pack, so a wide item or its shadow can't bias its own background.
function background(images) {
  return Array.from({ length: H }, (_, y) => {
    const samples = images.map(({ data }) => data[4 * (y * W + 2)]);
    return samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
  });
}

function regions(mask, visit) {
  const remaining = mask.slice();
  const queue = new Uint32Array(count);
  let n;
  const add = i => {
    if (remaining[i]) {
      remaining[i] = 0;
      queue[n++] = i;
    }
  };
  for (let i = 0; i < count; i++) {
    if (!remaining[i]) continue;
    n = 0;
    add(i);
    for (let j = 0; j < n; j++) {
      const p = queue[j];
      if (p % W) add(p - 1);
      if (p % W !== W - 1) add(p + 1);
      if (p >= W) add(p - W);
      if (p < count - W) add(p + W);
    }
    visit(queue.subarray(0, n));
  }
}

function silhouette({ data }, bg, { cutoff = .425, ground, gaps = [] }) {
  const gray = new Uint8Array(count);
  // Some previews have the blue UNIQUE tag in the lower left corner.
  const sample = 4 * (160 * W + 4);
  const badge = data[sample + 2] - data[sample] > 90;
  for (let i = 0; i < count; i++) {
    const x = i % W, y = Math.floor(i / W);
    const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
    const low = Math.min(r, g, b), high = Math.max(r, g, b);
    const threshold = ground && y >= ground[0] ? ground[1] : cutoff;
    if (badge && ((x < 46 && y >= 154) || y - x >= 135)) {
      gray[i] = 1;
      data.fill(255, 4 * i, 4 * i + 4);
    } else if (high - low <= 9 && low >= bg[y] * threshold && high <= bg[y] + 16) {
      gray[i] = 1;
    }
  }

  // Flood through cast shadows, but keep bright upholstery enclosed by a
  // dark outline. Explicit seed points identify openings inside frames.
  const solid = new Uint8Array(count).fill(1);
  regions(gray, region => {
    const edge = region.some(i => i < W || i >= count - W || i % W === 0 || i % W === W - 1);
    if (edge || gaps.some(([x, y]) => region.includes(y * W + x))) {
      for (const i of region) solid[i] = 0;
    }
  });
  regions(solid, region => {
    if (region.length < 9) for (const i of region) solid[i] = 0;
  });

  // Reconstruct coverage at ink edges from the neutral matte. Never tint
  // the interior. The back sprite stays complete for the front-layer toggle.
  let left = W, top = H, right = 0, bottom = 0;
  for (let i = 0; i < count; i++) {
    const x = i % W, y = Math.floor(i / W);
    if (!solid[i]) {
      const adjacent = solid[i - W] || solid[i + W] || (x && solid[i - 1]) || (x < W - 1 && solid[i + 1]);
      const alpha = adjacent ? Math.max(0, 1 - data[4 * i + 1] / (bg[y] * .88)) : 0;
      data.fill(0, 4 * i, 4 * i + 4);
      data[4 * i + 3] = Math.round(alpha * 255);
      continue;
    }
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { left: left - 2, top: top - 2, width: right - left + 5, height: bottom - top + 5 };
}

function inside(x, y, polygon) {
  let hit = false;
  let [px, py] = polygon.at(-1);
  for (const [qx, qy] of polygon) {
    if ((py > y) !== (qy > y) && x < px + (qx - px) * (y - py) / (qy - py)) hit = !hit;
    px = qx;
    py = qy;
  }
  return hit;
}

function sprite(source, { left, top, width, height }, polygons) {
  const out = new PNG({ width, height });
  out.data.fill(0);
  let visible = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x + left, v = y + top;
    if (u < 0 || u >= W || v < 0 || v >= H) continue;
    const i = 4 * (v * W + u);
    if (!source.data[i + 3]) continue;
    if (polygons && (source.data[i + 3] < 255 || !polygons.some(p => inside(u + .5, v + .5, p)))) continue;
    source.data.copy(out.data, 4 * (y * width + x), i, i + 4);
    visible++;
  }
  assert(visible, 'Empty furniture layer');
  return PNG.sync.write(out);
}

function build(input, output, annotations) {
  const bytes = catalog.map(({ id }) => fs.readFileSync(path.join(input, id + '.png')));
  const hash = createHash('sha256');
  for (const buffer of bytes) hash.update(buffer);
  assert.equal(hash.digest('hex'), sourceDigest, 'Unrecognized catalog or image exports');
  const images = bytes.map(b => PNG.sync.read(b));
  const bg = background(images);
  const points = new Map(annotations.map(r => [r.id, r]));
  assert.equal(points.size, catalog.length);
  assert.equal(annotations.length, catalog.length);
  const fraction = n => Number(n.toFixed(4));
  const files = new Map();
  const items = catalog.map((row, i) => {
    const { id } = row;
    const a = points.get(id);
    assert(a, 'Missing registration for ' + id);
    const defaults = profile(row);
    const rect = silhouette(images[i], bg, a);
    const { left, top, width, height } = rect;
    const seat = fraction((a.seat - top) / height);
    const center = a.center == null ? undefined : fraction((a.center - left) / width);
    const bed = a.bed == null ? defaults.bed : fraction((a.bed - top) / height);
    const pillow = a.pillow == null ? defaults.pillow :
      fraction(Math.max(.1, Math.min(.9, (a.pillow - left) / width)));
    assert(seat > 0 && seat < 1 && bed > 0 && bed < 1, 'Invalid contact for ' + id);
    assert(center == null || (center >= .1 && center <= .9), 'Invalid center for ' + id);
    const front = Boolean(a.front?.length);
    files.set(id + '.back.png', sprite(images[i], rect));
    if (front) files.set(id + '.front.png', sprite(images[i], rect, a.front));
    return { id, seat, bed, pillow, center, front };
  });
  fs.mkdirSync(output, { recursive: true });
  assert.equal(fs.readdirSync(output).length, 0, 'Use a fresh output directory to avoid mixing packs');
  for (const [name, buffer] of files) fs.writeFileSync(path.join(output, name), buffer, { flag: 'wx' });
  const entries = items.map(item => '    ' + JSON.stringify(item)).join(',\n');
  fs.writeFileSync(path.join(output, 'manifest.json'), '{\n  "version": 1,\n  "items": [\n' + entries + '\n  ]\n}\n', { flag: 'wx' });
  console.log(items.length, 'furnishings,', files.size - items.length, 'front layers');
}

if (require.main === module) {
  const [, , input, output] = process.argv;
  assert(input && output, 'Usage: node scripts/buildFurniture.js <originals> <output>');
  build(input, output, [...require('./furniture-chairs.json'), ...require('./furniture-lounges.json')]);
}
