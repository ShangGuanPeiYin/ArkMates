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

function attachmentBox(slot, part, vertices) {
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
  } else return null;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (let i = 0; i < count; i += 2) {
    left = Math.min(left, vertices[i]);
    right = Math.max(right, vertices[i]);
    top = Math.min(top, vertices[i + 1]);
    bottom = Math.max(bottom, vertices[i + 1]);
  }
  if (!(right > left && bottom > top)) return null;
  return { left, right, top, bottom, count };
}

// Match whole anatomy labels. A coat on F_Chest or F_Waist_Belt must
// never acquire the role of its parent bone. Only fall back through
// anonymous texture and slot names.
function bodyPart(slot, part) {
  for (const label of [part.name, slot.data?.name, slot.bone.data?.name]) {
    if (!label || /^(?:slot|region|mesh|texture|attachment|image|sprite)?[_-]*\d*$/i.test(label)) continue;
    if (/^(?:[fb]_)?token_/i.test(label)) return 'companion';
    const name = label.replace(/^(?:(?:[fblrcaudm]|left|right|front|back|slp|sleep|new)[_-])+/i, '')
      .replace(/(?:[_-](?:[a-z]|a[a-z]|[ivx]+|left|right)|[_-]?\d)+$/i, '')
      .replace(/([a-z])[A-Z]$/, '$1').toLowerCase();
    if (/^(waist|torso|body|chest|back|hips?|pelvis|spine|belly|abdomen|shen|shenti|yao|kua|腰|髋|躯干|背)$/.test(name)) return 'trunk';
    if (/^(head|face|tou|lian)$/.test(name)) return 'head';
    if (/^(shoulder|arm|upperarm|uparm|forearmn?|thigh|leg|bigleg|datui|dabi|xiaobi)$/.test(name)) return 'side';
    if (/^(calf|shin|shank|foot|feet|shoes?|smallleg|xiaotui|jiao|xiezi)$/.test(name)) return 'foot';
    if (/^(palm|hand)$/.test(name)) return 'hand';
    return null;
  }
  return null;
}

// A sprite or four-vertex mesh often has transparent corners. Project its
// inscribed ellipse onto Y instead of balancing a calf on a rotated corner.
// The four corner ordinates are center ± a ± b, with variance a² + b².
function contactEdge(box, vertices) {
  if (box.count !== 8) return box.bottom;
  const center = (vertices[1] + vertices[3] + vertices[5] + vertices[7]) / 4;
  let sum = 0;
  for (let i = 1; i < 8; i += 2) sum += (vertices[i] - center) ** 2;
  return Math.min(box.bottom, center + Math.sqrt(sum / 4));
}

// Measure the visible outline and the load-bearing anatomy separately.
// The head marker and the two furniture surfaces reuse the same vertices.
function sleepFrame(pose, vertices, roles) {
  const parts = new Map();
  let face, torso;
  for (const slot of pose.drawOrder) {
    const part = slot.getAttachment();
    if (!part || slot.color.a <= 0 || part.color?.a <= 0 || slot.bone.active === false) continue;
    const box = attachmentBox(slot, part, vertices);
    if (!box) continue;
    if (!roles.has(part)) roles.set(part, bodyPart(slot, part));
    box.role = roles.get(part);
    if (box.role) {
      box.edge = contactEdge(box, vertices);
      box.area = (box.right - box.left) * (box.bottom - box.top);
      if (box.role === 'head' && (!face || box.area > face.area)) face = box;
      if (box.role === 'trunk' && (!torso || box.area > torso.area)) torso = box;
    }
    parts.set(slot, box);
  }
  if (!parts.size) return null;

  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  const edges = { trunk: -Infinity, head: -Infinity, side: -Infinity, hand: -Infinity, foot: -Infinity, companion: -Infinity };
  let bodyTop = Infinity;
  for (const [slot, box] of parts) {
    // Some rigs park a spare hand, mouth or picture many body lengths
    // away, without turning off its slot. Require both anchors to reject it.
    if (torso && face) {
      const gap = Math.max(2 * (face.bottom - face.top), 2 * (torso.bottom - torso.top),
        Math.abs(face.left - torso.right), Math.abs(face.right - torso.left));
      if (box.right < Math.min(face.left, torso.left) - gap || box.left > Math.max(face.right, torso.right) + gap ||
          box.bottom < Math.min(face.top, torso.top) - gap || box.top > Math.max(face.bottom, torso.bottom) + gap) {
        parts.delete(slot);
        continue;
      }
    }
    left = Math.min(left, box.left);
    right = Math.max(right, box.right);
    top = Math.min(top, box.top);
    bottom = Math.max(bottom, box.bottom);
    if (box.role) {
      edges[box.role] = Math.max(edges[box.role], box.edge);
      if (box.role !== 'companion') bodyTop = Math.min(bodyTop, box.top);
    }
  }

  const { trunk, head, side, hand, foot, companion } = edges;
  const end = Math.max(hand, foot);
  const body = Math.max(trunk, side);
  const span = body - bodyTop;
  const upright = torso && face &&
    torso.top + torso.bottom - face.top - face.bottom >
      Math.abs(torso.left + torso.right - face.left - face.right);
  // A seated sleeper with concealed feet or a rider may be supported by
  // a skirt or a mount. Keep the contour when the contact is ambiguous.
  let support = null;
  if (Number.isFinite(body) && (torso || face || Number.isFinite(foot)) &&
      !(upright && !Number.isFinite(foot)) && companion < body + span / 2) {
    // Keep the torso and the nearer shoulder/arm supported. One isolated
    // limb or oversized head may extend a little beyond the contact line.
    const [first, second] = [trunk, side, head, end].sort((a, b) => b - a);
    const guard = Math.min(first - span * .08, first === head ? second + span * .03 : first);
    support = first - second <= span * .02 ? first : Math.max(trunk, second, guard);
    if (upright) support = Math.max(support, foot);
  }
  return { parts, left, right, top, bottom, support };
}

// Measure in skeleton space so the same anchor works with either facing.
// Use the visible attachments: some outfits switch to a separate back view.
function sleepingHead(skeleton, vertices, parts) {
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
    const box = parts ? parts.get(slot) : attachmentBox(slot, part, vertices);
    if (!box) continue;
    const { left, right, top, bottom } = box;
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

if (typeof module !== 'undefined') module.exports = { prepareSleepPose, sleepFrame, sleepingHead };
