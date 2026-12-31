// Furniture lives outside the cropped Spine atlas. One pair of pointer-transparent
// layers serves the whole window, including seats shared by more than one actor.
const FurnitureView = (() => {
  function clipHalf({ half, width, flip }, left, pixelRatio = globalThis.devicePixelRatio || 1) {
    if (!half) return '';
    // A fractional device pixel shared by two independent transparent
    // windows leaves a hairline. Snap both cuts to the same physical pixel.
    const center = Math.round((left + width / 2) * pixelRatio) / pixelRatio - left;
    const cut = flip ? width - center : center;
    return half === 'left' ? `inset(0 ${width - cut}px 0 0)` : `inset(0 0 0 ${cut}px)`;
  }

  function createLayers(back, front) {
    const placed = new Map(), portable = new Map(), hints = new Map();

    function image(layer, url) {
      const img = layer.ownerDocument.createElement('img');
      img.alt = '';
      img.draggable = false;
      img.onload = () => { img.style.visibility = 'visible'; };
      img.onerror = () => img.remove();
      img.src = url;
      layer.append(img);
      return img;
    }
    function remove(rows, key) {
      const row = rows.get(key);
      if (!row) return;
      rows.delete(key);
      for (const img of row.images) img.remove();
    }
    function move(row, x, y) {
      if (x === row.x && y === row.y) return;
      row.x = x;
      row.y = y;
      for (const img of row.images) {
        img.style.transform = `translate3d(${x}px, ${y}px, 0) scaleX(${row.flip ? -1 : 1})`;
      }
    }
    function show(rows, key, owner, plan, left, top) {
      const { item, width, height, flip, opacity } = plan;
      let row = rows.get(key);
      if (!row || row.back !== item.back || row.front !== item.front) {
        remove(rows, key);
        const images = [image(back, item.back)];
        if (item.front) images.push(image(front, item.front));
        row = { images, back: item.back, front: item.front };
        rows.set(key, row);
        images[0].onerror = () => {
          if (rows.get(key) === row) remove(rows, key);
        };
      }
      if (row.flip !== flip) row.x = null;
      Object.assign(row, { owner, flip });
      const clipPath = clipHalf(plan, left);
      for (const img of row.images) {
        Object.assign(img.style, { width: width + 'px', height: height + 'px', opacity, clipPath });
      }
      move(row, left, top);
    }
    function layout(owner, items) {
      const keys = new Set();
      for (const plan of items) {
        if (!plan.item.back) continue;
        keys.add(plan.key);
        show(placed, plan.key, owner, plan, plan.left, plan.docTop);
      }
      // A new owner may have already published the very same placement.
      for (const [key, row] of placed) if (row.owner === owner && !keys.has(key)) remove(placed, key);
    }
    function follow(owner, plan, x, y) {
      if (!plan || plan.fixed) return remove(portable, owner);
      show(portable, owner, owner, plan, x + plan.dx - plan.width / 2, y + plan.dy - plan.height);
    }
    function hint(owner, point) {
      let marker = hints.get(owner);
      if (!point) {
        marker?.remove();
        hints.delete(owner);
        return;
      }
      if (!marker) {
        marker = front.ownerDocument.createElement('span');
        marker.className = 'furniture-drop';
        hints.set(owner, marker);
        front.append(marker);
      }
      marker.textContent = point.phase === 'sleep' ? '松手躺下' : '松手坐下';
      marker.style.left = point.x + 'px';
      marker.style.top = point.y + 'px';
    }
    return { layout, follow, hint, clear(owner) { layout(owner, []); remove(portable, owner); hint(owner, null); } };
  }

  function readable(url) {
    if (!url) return false;
    const img = new Image();
    img.src = url;
    return img.decode().then(() => true, () => false);
  }

  // The main process owns reservations. A late arrival or slow image decode
  // must neither seat this actor nor cancel a newer reservation for the same id.
  function requests(send, check = readable) {
    let version = 0, reserved = false, pending = false;
    function cancel() {
      version++;
      if (!reserved) return;
      reserved = pending = false;
      send({ phase: 'active' }).catch(() => {});
    }
    async function start(payload, arrive) {
      const current = ++version;
      pending = reserved = true;
      let plan, valid = false;
      try {
        plan = await send({ ...payload, version: current });
        if (current !== version) return;
        valid = !plan || await check(plan.item.back);
      } catch {
        // A missing file or a closed IPC channel falls back to normal rest.
      }
      if (current !== version) return;
      if (!valid) {
        cancel();
        return arrive(null, 'invalid');
      }
      pending = false;
      reserved = Boolean(plan);
      arrive(plan || null, plan ? 'arrived' : 'rest');
    }
    return { start, cancel, isCurrent: token => token === version, get pending() { return pending; } };
  }

  function requestFor(phase, available, night, facing, choice) {
    if (choice === 'none') return null;
    const sit = available.includes('sit'), sleep = available.includes('sleep');
    if (phase === 'sleep' && !sleep) phase = 'sit';
    if ((phase === 'sit' && !sit) || (phase === 'drop' && !sit && !sleep)) return null;
    return { phase, sit, sleep, move: available.includes('move'), night, facing };
  }

  // Measure an independent copy of the patched animation. Sampling a cycle
  // avoids following each breath or accessory swing with the mattress.
  function measure(model, name, findHead, prepare, Point = PIXI.Point) {
    const pose = new model.skeleton.constructor(model.skeleton.data);
    const state = new model.state.constructor(model.state.data);
    prepare?.({ skeleton: pose, state });
    const entry = state.setAnimation(0, name, true);
    const origin = new Point(), size = new Point(), vertices = [];
    const sleep = name.toLowerCase() === 'sleep';
    const frame = sleep && (typeof module !== 'undefined' ? require('./restPose').sleepFrame : sleepFrame);
    const samples = sleep ? 24 : 8;
    const contacts = [], roles = new Map();
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, head = 0, count = 0;
    for (let i = 0; i < samples; i++) {
      if (i) state.update(entry.animation.duration / samples);
      state.apply(pose);
      pose.updateWorldTransform();
      // Some Pixi region sprites never populate Spine's vertex offsets.
      // Initialize a private copy, since another actor may share this outfit.
      for (const slot of pose.slots) {
        const part = slot.getAttachment();
        if (part?.type !== 0 || !part.region || part.offset.some(Boolean) || !part.copy) continue;
        const copy = part.copy();
        if (copy.updateOffset) copy.updateOffset();
        else copy.updateRegion();
        slot.setAttachment(copy);
      }
      if (sleep) {
        const box = frame(pose, vertices, roles);
        if (!box) continue;
        if (Number.isFinite(box.support)) contacts.push(box.support);
        const face = findHead?.(pose, vertices, box.parts);
        if (Number.isFinite(face?.x)) { head += face.x; count++; }
        left = Math.min(left, box.left);
        right = Math.max(right, box.right);
        top = Math.min(top, box.top);
        bottom = Math.max(bottom, box.bottom);
        continue;
      }
      // Outfits can leave an unused weapon or back view far outside the
      // visible pose. Never use those to shrink the actor or move its feet.
      const order = pose.drawOrder;
      pose.drawOrder = order.filter(slot => slot.color.a > 0 && slot.getAttachment()?.color?.a !== 0);
      pose.getBounds(origin, size, vertices);
      pose.drawOrder = order;
      if (!(size.x > 0 && size.y > 0)) continue;
      left = Math.min(left, origin.x);
      right = Math.max(right, origin.x + size.x);
      top = Math.min(top, origin.y);
      bottom = Math.max(bottom, origin.y + size.y);
    }
    if (!(right > left && bottom > top)) return null;
    const bounds = { left, right, top, bottom, head: count ? head / count : null };
    if (sleep) {
      // Use the 75th percentile in downward-positive Y. Ignore transient
      // extremes and require a majority of the cycle to agree on anatomy.
      contacts.sort((a, b) => a - b);
      bounds.support = contacts.length > samples / 2
        ? Math.min(bottom, contacts[Math.floor(contacts.length * .75)]) : bottom;
    }
    return bounds;
  }

  // All values here are in actor-local CSS pixels, with (0,0) on the foot line.
  // The seat is the rig origin. Decorations may overhang the mattress.
  function fit(plan, bounds, dir, scale, left, right, above, below) {
    const { item, width, height, dx, dy, flip, slot } = plan;
    const sleep = plan.phase === 'sleep';
    const lift = (1 - (sleep ? item.bed : item.seat)) * height - dy;
    const anchor = fraction => dx + (flip ? -1 : 1) * (fraction - .5) * width;
    if (!bounds) return { x: anchor(slot), lift, scale, dir };
    const base = sleep ? bounds.support ?? bounds.bottom : 0;
    if (sleep) {
      left = Math.max(left, dx - width / 2);
      right = Math.min(right, dx + width / 2);
    } else if (plan.fixed && item.seats === 2) {
      // A neighbouring seat can be rendered in another native window.
      // Keep this actor on its side of the seam, even after a mirror.
      if (anchor(slot) < dx) right = Math.min(right, dx);
      else left = Math.max(left, dx);
    }
    if (right > left) scale = Math.min(scale, (right - left) / (bounds.right - bounds.left));
    if (above > lift && base > bounds.top) scale = Math.min(scale, (above - lift) / (base - bounds.top));
    let raised = lift;
    if (sleep) {
      // Fit to the furniture bottom on both surfaces. A taskbar below a
      // desktop actor must not change its scale or pillow alignment.
      const floor = Math.min(dy, below);
      const overhang = bounds.bottom - base;
      if (overhang > 0) {
        // At bed = 1 exact contact would require zero scale. Limit the
        // fallback to the last eighth of the image so long accessories
        // can still clear shallow mattresses without raising the body.
        const available = Math.max(0, lift + floor);
        const minimum = Math.min(scale / 2, height / 8 / overhang);
        scale = Math.min(scale, Math.max(minimum, available / overhang));
        if (above + floor > 0) scale = Math.min(scale, (above + floor) / (bounds.bottom - bounds.top));
      }
      raised = Math.max(lift + base * scale, bounds.bottom * scale - floor);
    } else if (below + lift > 0 && bounds.bottom > 0) {
      scale = Math.min(scale, (below + lift) / bounds.bottom);
    }
    const alignHead = sleep && bounds.head != null;
    const target = alignHead ? anchor(item.pillow) : anchor(slot);
    // A moving ear can extend a fraction of a pixel beyond two samples.
    // Use spare horizontal space for antialiasing, never reduce the scale.
    const spare = right - left - (bounds.right - bounds.left) * scale;
    const inset = sleep ? Math.max(0, Math.min(.5, spare / 2)) : 0;
    function align(direction) {
      const a = direction < 0 ? -bounds.right : bounds.left;
      const b = direction < 0 ? -bounds.left : bounds.right;
      const desired = target - (alignHead ? bounds.head * direction * scale : 0);
      const x = Math.max(left + inset - a * scale, Math.min(right - inset - b * scale, desired));
      return { x, error: Math.abs(x - desired) };
    }
    let result = align(dir);
    // Approaching a fixed bed from the other side must not put the head at
    // its foot. Keep the original facing on ties and for portable furniture.
    if (plan.fixed && alignHead && result.error > 1) {
      const other = align(-dir);
      if (other.error < result.error) {
        dir = -dir;
        result = other;
      }
    }
    return { x: result.x, lift: raised, scale, dir };
  }

  return { createLayers, requests, requestFor, measure, fit, clipHalf };
})();
if (typeof module !== 'undefined') module.exports = FurnitureView;
