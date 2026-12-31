// Shared by the live desktop surface and the independent furniture preview.
function prepareSleepPose(model, idle, sleep) {
  if (!idle || sleep?.toLowerCase() !== 'sleep') return;
  const { skeleton, state } = model;
  function sample(name) {
    const pose = new skeleton.constructor(skeleton.data);
    const player = new state.constructor(state.data);
    const entry = player.setAnimation(0, name, true);
    player.apply(pose);
    pose.updateWorldTransform();
    return { bones: pose.bones, player, pose, entry };
  }
  const rest = sample(idle).bones;
  const target = sample(sleep);
  const face = rest.find(b => /^F_(Mouth|Zui)$/i.test(b.data.name))
    || rest.find(b => /^F_(Head|Face|Tou)(_|$)/i.test(b.data.name));

  // Only compensate a reflection inherited by the head. Lying to the left
  // or right by itself says nothing about which way the character faces.
  const parity = ({ matrix: m }) => Math.sign(m.a * m.d - m.b * m.c);
  const mirrored = new Set(rest.filter((b, i) => parity(b) * parity(target.bones[i]) < 0));
  const upper = face ? null : rest.slice().sort((a, b) => a.worldY - b.worldY).slice(0, Math.ceil(rest.length / 3));
  const reverse = face ? mirrored.has(face) : upper.filter(b => mirrored.has(b)).length > upper.length / 2;
  if (!reverse) {
    // Two nested reflections can cancel at the head but still throw the
    // parent joint across the body as the animation changes.
    let ancestor = face?.parent;
    while (ancestor && !mirrored.has(ancestor)) ancestor = ancestor.parent;
    if (!ancestor) return;
  }
  const vertical = new Set(rest.filter(b => Math.abs(b.matrix.b) > Math.abs(b.matrix.a)));
  // Precompute the reflection axes once. A nearly vertical bone needs
  // its local Y axis reflected to mirror horizontal screen coordinates.
  const axes = rest.map(base => {
    const parent = reverse !== mirrored.has(base.parent);
    const child = reverse !== mirrored.has(base);
    // OnlyTranslation, NoRotationOrReflection and NoScaleOrReflection.
    const world = [1, 2, 4].includes(base.data.transformMode);
    const rotate = world ? reverse : parent;
    const parentX = rotate && (world || !vertical.has(base.parent));
    const childX = child && !vertical.has(base);
    return { parent, child, rotate, invert: parentX !== childX,
      y: vertical.has(base.parent), hand: /hand|shou/i.test(base.data.name) };
  });
  let lastTrack, start = 0, weight = 0;
  const apply = state.apply.bind(state);
  state.apply = sk => {
    const result = apply(sk);
    const track = state.tracks[0];
    const entering = track?.animation.name === sleep;
    const source = entering ? track : track?.mixingFrom;
    if (source?.animation.name !== sleep) {
      weight = 0;
      lastTrack = null;
      return result;
    }
    // A click can interrupt Sleep at any frame. Continue from the displayed
    // weight, including when the same transition is reversed repeatedly.
    if (track !== lastTrack) {
      start = weight;
      lastTrack = track;
    }
    const mix = track.mixingFrom && track.mixDuration ? Math.min(1, track.mixTime / track.mixDuration) : 1;
    weight = start + ((entering ? 1 : 0) - start) * mix;
    target.entry.trackTime = source.trackTime;
    target.player.apply(target.pose);
    for (let i = 0; i < rest.length; i++) {
      const base = rest[i], b = sk.bones[i], t = target.bones[i];
      const { parent, child, rotate, invert, y } = axes[i];
      // An unused hand variant can be parked far offscreen in Sleep.
      // Its attachment becomes visible immediately on waking, before its
      // translation timeline has mixed back into place.
      if (!entering && axes[i].hand && Math.hypot(t.x - base.x, t.y - base.y) > 120 &&
          !target.pose.slots.some(slot => slot.bone === t && slot.getAttachment()) &&
          sk.slots.some(slot => slot.bone === b && slot.getAttachment())) {
        b.x = base.x;
        b.y = base.y;
      }
      if (!parent && !child && !rotate) continue;
      // A 180 degree shear reverses an axis just like a negative scale.
      const xTurns = Math.round((t.shearX - base.shearX) / 180);
      const yTurns = Math.round((t.shearY - base.shearY) / 180);
      const flipX = (t.scaleX * base.scaleX < 0) !== (Math.abs(xTurns) % 2 === 1);
      const angle = (rotate ? -t.rotation : t.rotation) + (invert !== flipX ? 180 : 0);
      const delta = angle - base.rotation;
      b.rotation = base.rotation + weight * (delta - 360 * Math.round(delta / 360));
      if (parent) {
        if (y) b.y = base.y - weight * (t.y + base.y);
        else b.x = base.x - weight * (t.x + base.x);
      }
      const sign = rotate ? -1 : 1;
      b.shearX = base.shearX + weight * (sign * (t.shearX - 180 * xTurns) - base.shearX);
      b.shearY = base.shearY + weight * (sign * (t.shearY - 180 * yTurns) - base.shearY);
      if (t.scaleX * base.scaleX < 0) b.scaleX = Math.sign(base.scaleX) * Math.abs(b.scaleX);
      if (t.scaleY * base.scaleY < 0) b.scaleY = Math.sign(base.scaleY) * Math.abs(b.scaleY);
    }
    return result;
  };
}

// Measure in skeleton space so the same anchor works with either facing.
// Use the visible attachments: some outfits switch to a separate back view.
function sleepingHead(skeleton, vertices) {
  let center, best = 0;
  const edges = [];
  for (const slot of skeleton.slots) {
    const part = slot.getAttachment();
    if (!part || slot.color.a <= 0 || part.color?.a <= 0 || slot.bone.active === false) continue;
    const name = part.name;
    const primary = /^(?:[FB]_)?(?:head|face|lian|tou)(?:_?(?:\d+|[IVX]+))?$/i.test(name);
    const face = /(?:^|_)(?:head|face|lian|tou(?!fa))/i.test(name);
    const eyes = /eye|mouth|zui/i.test(name);
    if (!face && !eyes && !/hair|bangs|ahoge|toufa|hat|hood|(?:^|_)ear|horn|helmet|cap(?:_|$)/i.test(name)) continue;
    let count;
    if (part.type === 2) {
      count = part.worldVerticesLength;
      part.computeWorldVertices(slot, 0, count, vertices, 0, 2);
    } else if (part.type === 0) {
      count = 8;
      // Pixi draws sprites without initializing Spine's region offsets.
      if (!part.offset.some(Boolean)) {
        if (part.updateOffset) part.updateOffset();
        else part.updateRegion();
      }
      part.computeWorldVertices(slot, vertices, 0, 2);
    } else continue;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let i = 0; i < count; i += 2) {
      left = Math.min(left, vertices[i]);
      right = Math.max(right, vertices[i]);
      top = Math.min(top, vertices[i + 1]);
      bottom = Math.max(bottom, vertices[i + 1]);
    }
    if (!(right > left && bottom > top)) continue;
    const area = (right - left) * (bottom - top);
    const score = (primary ? 4 : face ? 3 : eyes ? 2 : 1) + area / (area + 10000);
    if (score > best) {
      best = score;
      center = (left + right) / 2;
    }
    edges.push({ left, right, top });
  }
  if (!best) return null;
  let y = Infinity;
  for (const edge of edges) {
    if (center >= edge.left - 25 && center <= edge.right + 25) y = Math.min(y, edge.top);
  }
  return { x: center, y };
}

if (typeof module !== 'undefined') module.exports = { prepareSleepPose, sleepingHead };
