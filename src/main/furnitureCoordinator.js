const Furniture = require('../furniture');
const { computeTrackBounds, computeWalkKinematics, FOOT_PADDING_PX } = require('./walkController');

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const anchor = (slot, flip) => flip ? 1 - slot : slot;
const displayOf = pet => String(pet.getDisplayId() ?? 'primary');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function sizeFor(item, scale, area) {
  return Furniture.dimensions(item, Math.min(scale, area.width / item.width));
}

function allowed(item, kind, pref, room) {
  const choice = pref[kind];
  return item?.[kind] && (choice === 'random' || choice === item.id ||
    (choice === 'favorites' && room?.favorites?.includes(item.id)));
}

function followPlan(pet, payload, pref, items, cfg, previous) {
  const { phase } = payload;
  let pool = [...items.values()].filter(item => allowed(item, phase, pref, cfg.furnitureRoom));
  if (phase === 'sit' && payload.night === true && payload.sleep === true) {
    const convertible = pool.filter(item => allowed(item, 'sleep', pref, cfg.furnitureRoom));
    if (convertible.length) pool = convertible;
  }
  if (!pool.length) return null;
  const item = pool.find(row => row.id === previous?.item.id) || pool[Math.floor(Math.random() * pool.length)];
  const { x, y, area } = pet.coordinates();
  const foot = x + pet.walkController.winW / 2 - area.x;
  const dy = Math.min(0, area.y + area.height - (y + pet.walkController.winH - FOOT_PADDING_PX));
  const { width, height } = sizeFor(item, cfg.scale * pref.scale, area);
  const flip = pref.mirror && payload.facing === -1;
  // Choose the nearer seat at screen edges so clamping moves the actor as little as possible.
  const slots = phase === 'sit' ? Furniture.slots(item) : [0.5];
  const offset = slot => foot - width * anchor(slot, flip);
  const shift = slot => Math.abs(clamp(offset(slot), 0, area.width - width) - offset(slot));
  const slot = slots.sort((a, b) => shift(a) - shift(b))[0];
  const left = clamp(offset(slot), 0, area.width - width);
  return { key: 'follow-' + pet.id, item, phase, fixed: false, slot,
    width, height, flip, opacity: pref.opacity, dx: left + width / 2 - foot, dy };
}

// All windows share one reservation table. Keep it independent of persisted
// settings, including when two pets use the same operator or skin.
class FurnitureCoordinator {
  constructor(manager, furnitureItems) {
    this.manager = manager;
    this.furnitureItems = furnitureItems;
    this.bookings = new Map();
    this.ready = new Set();
    this.layouts = new Map();
  }

  attach(pet) {
    if (!this.furnitureItems || !pet.layer) return;
    const reset = () => {
      this.ready.delete(pet);
      this.layouts.delete(pet);
      this.release(pet);
      this.publish();
    };
    pet.layer.on('ready', () => {
      this.ready.add(pet);
      this.publish(pet);
    });
    for (const event of ['did-start-loading', 'render-process-gone', 'closed']) pet.layer.on(event, reset);
    pet.layer.on('hide', () => {
      this.release(pet);
      this.publish();
    });
    pet.layer.on('show', () => this.publish());
  }

  catalog() {
    if (!this.items) {
      this.items = new Map();
      const room = this.manager.store.data.furnitureRoom;
      for (const raw of this.furnitureItems()) {
        if (raw.back) this.items.set(raw.id, Furniture.item(raw, room));
      }
    }
    return this.items;
  }

  refresh() {
    this.items = null;
    this.reconcile();
    this.publish();
  }

  sync(prev, next) {
    if (!this.furnitureItems) return;
    if (!same(prev.furnitureRoom, next.furnitureRoom)) this.items = null;
    this.reconcile(prev);
    this.publish();
  }

  reconcile(prev) {
    const cfg = this.manager.store.data;
    for (const entry of this.bookings.values()) {
      const { pet, plan } = entry;
      const before = prev?.pets.find(row => row.id === pet.id);
      const after = cfg.pets.find(row => row.id === pet.id);
      const pref = Furniture.preferences(cfg, pet.id);
      const changed = before && (before.operatorId !== after?.operatorId || (plan.fixed &&
        (before.lockPosition !== after?.lockPosition || !same(before.walk, after?.walk))));
      if (!after?.visible || !pref.enabled || changed) this.release(pet);
      else if (plan.fixed) {
        if (pref.mode !== 'fixed' || pref[plan.phase] === 'none' || !this.retainSeat(entry)) this.release(pet);
      } else if (pref.mode !== 'follow' || !allowed(this.catalog().get(plan.item.id), plan.phase, pref, cfg.furnitureRoom)) {
        this.release(pet);
      }
    }
  }

  // Renderers re-request poses independently. Dropping every reservation on
  // a library edit would let the first sleeper evict a seated neighbour.
  retainSeat({ pet, plan, target }) {
    const row = this.placements(pet).find(p => p.key === plan.key);
    if (!row || row.item.id !== plan.item.id || !row.item[plan.phase] ||
        row.width !== plan.width || row.height !== plan.height || row.flip !== plan.flip ||
        (plan.phase === 'sit' && !Furniture.slots(row.item).includes(plan.slot))) return false;
    const { x, area } = pet.coordinates();
    const center = (target ?? x) + pet.walkController.winW / 2 + plan.dx;
    if (Math.abs(area.x + row.left + row.width / 2 - center) > .01) return false;
    // A sleeping pet that stays seated reuses this plan directly.
    plan.item = row.item;
    plan.opacity = row.opacity;
    return true;
  }

  displayChanged(pet) {
    if (!this.furnitureItems) return;
    if (pet) this.release(pet);
    else for (const entry of this.bookings.values()) this.release(entry.pet);
    this.publish();
    for (const current of this.ready) {
      if ((!pet || current === pet) && current.layer.visible &&
          Furniture.preferences(this.manager.store.data, current.id).enabled) current.send('furniture:reload');
    }
  }

  placements(pet) {
    const cfg = this.manager.store.data;
    const { area, y } = pet.coordinates();
    const screen = this.manager.screen;
    const display = displayOf(pet);
    const primary = String(screen.getPrimaryDisplay().id ?? 'primary');
    const bounds = screen.getDisplayNearestPoint({
      x: Math.round(area.x + area.width / 2), y: Math.round(area.y + area.height / 2),
    }).bounds;
    const rows = [];
    for (const placement of cfg.furnitureRoom?.placements || []) {
      if ((placement.display === 'primary' ? primary : placement.display) !== display) continue;
      const item = this.catalog().get(placement.id);
      if (!item) continue;
      const { width, height } = sizeFor(item, placement.scale, area);
      const left = clamp(Math.round(area.width * placement.x - width / 2), 0, area.width - width);
      const top = area.y + area.height - height;
      rows.push({ key: placement.key, item, flip: placement.flip, width, height,
        opacity: cfg.furnitureDefaults?.opacity ?? 1, left, top: top - y, docTop: top - bounds.y });
    }
    return rows;
  }

  // Each occupied seat must share a native window with its back and front
  // layers. A sofa shared across two windows is split at its centre, in
  // image coordinates before mirroring. Empty items use the first surface.
  layoutsForDisplay(pets) {
    const [first] = pets;
    const owners = new Map(pets.slice().reverse().map(p => [p.surface, p]));
    const result = new Map([...owners.values()].map(owner => [owner, []]));
    for (const row of this.placements(first)) {
      const occupants = new Map();
      for (const pet of pets) {
        const entry = this.bookings.get(pet.id);
        if (entry?.plan.fixed && !entry.resolve && entry.plan.key === row.key) {
          occupants.set(owners.get(pet.surface), entry.plan.slot);
        }
      }
      if (!occupants.size) occupants.set(first, null);
      for (const [owner, slot] of occupants) {
        const half = occupants.size === 1 ? undefined : slot < .5 ? 'left' : 'right';
        result.get(owner).push(half ? { ...row, half } : row);
      }
    }
    return result;
  }

  publish(force) {
    if (!this.furnitureItems || this.manager.suspended) return;
    const displays = new Map(), next = new Map();
    for (const pet of this.manager.instances.values()) {
      if (!this.ready.has(pet) || pet.layer.isDestroyed()) continue;
      next.set(pet, []);
      const pref = Furniture.preferences(this.manager.store.data, pet.id);
      if (pet.layer.visible && pref.enabled && pref.mode === 'fixed') {
        const id = displayOf(pet);
        if (!displays.has(id)) displays.set(id, []);
        displays.get(id).push(pet);
      }
    }
    for (const pets of displays.values()) {
      for (const [pet, rows] of this.layoutsForDisplay(pets)) next.set(pet, rows);
    }
    for (const [pet, rows] of next) {
      const last = this.layouts.get(pet);
      if (!rows.length && !last) {
        // A remounted window can inherit a full-height band while its props
        // were switched off on the settings page during suspension.
        if (pet.layer.fixedFurniture) pet.layer.setFixedFurniture(false);
        continue;
      }
      if (pet !== force && same(last, rows)) continue;
      pet.layer.setFixedFurniture(rows.length > 0);
      pet.send('furniture:layout', rows);
      if (rows.length) this.layouts.set(pet, rows);
      else this.layouts.delete(pet);
    }
  }

  release(pet) {
    const entry = this.bookings.get(pet.id);
    if (!entry || entry.pet !== pet) return;
    this.bookings.delete(pet.id);
    clearTimeout(entry.timer);
    if (entry.resolve) {
      pet.walkController.cancelFurnitureWalk();
      entry.resolve(null);
    }
    pet.walkController.setPauseReason('furniture', false);
    // A posture change can rebook the same seat in this turn.
    if (entry.plan.fixed && !entry.resolve) queueMicrotask(() => this.publish());
  }

  available(key, phase, slot) {
    for (const { plan } of this.bookings.values()) {
      if (!plan.fixed || plan.key !== key) continue;
      if (phase === 'sleep' || plan.phase === 'sleep' || plan.slot === slot) return false;
    }
    return true;
  }

  chooseFixed(pet, payload, pref, previous) {
    const walk = pet.walkController;
    const { x, y, area } = pet.coordinates();
    const track = computeTrackBounds(area, walk.walkCfg, walk.winW, walk.winH);
    const drop = payload.phase === 'drop';
    if (drop && walk.lockPosition) return null;
    // Respect raised patrol lines: a pet on a shelf must not teleport to a
    // floor-level chair. A deliberate drop can interrupt its ordinary fall.
    if (drop && walk.walkCfg.snapToGround && track.baseGroundWinY !== track.groundWinY) return null;
    if (!drop && Math.abs(y - track.baseGroundWinY) > 2) return null;
    const reachable = payload.move === true && walk.walkCfg.enabled && !walk.lockPosition;
    const choices = [];
    for (const row of this.placements(pet)) {
      const { key, item, left, width, height, flip, opacity } = row;
      const phases = drop ? (item.kind === 'bed' ? ['sleep', 'sit'] : ['sit', 'sleep']) : [payload.phase];
      const phase = phases.find(p => payload[p] === true && pref[p] !== 'none' && item[p]);
      if (!phase) continue;
      const center = area.x + left + width / 2;
      const slots = phase === 'sit' ? Furniture.slots(item) : [0.5];
      for (const slot of slots) {
        if (!this.available(key, phase, slot)) continue;
        const target = Math.round(area.x + left + width * anchor(slot, flip) - walk.winW / 2);
        if (target < track.minWinX || target > track.maxWinX) continue;
        const distance = Math.abs(target - x);
        if (drop) {
          const dy = track.baseGroundWinY - y;
          if (dy < -48 || dy > height + 30 || distance > clamp(width * 0.4, 42, 92)) continue;
        } else if (!reachable && distance > 1) continue;
        const plan = { key, item, phase, fixed: true, slot, width, height, flip, opacity,
          dx: center - target - walk.winW / 2, dy: 0 };
        const sameItem = previous?.fixed && previous.key === key;
        const convertible = !drop && phase === 'sit' && payload.night === true &&
          payload.sleep === true && pref.sleep !== 'none' && item.sleep;
        choices.push({ plan, target, distance, priority: sameItem ? 0 : convertible ? 1 : 2 });
      }
    }
    choices.sort((a, b) => a.priority - b.priority || a.distance - b.distance);
    return choices[0] || null;
  }

  request(pet, payload) {
    if (!payload || !['active', 'sit', 'sleep', 'drop'].includes(payload.phase)) return null;
    const phase = payload.phase;
    if (phase === 'active' || !this.ready.has(pet) || this.manager.suspended ||
        !pet.layer.visible || pet.layer.isDestroyed()) {
      this.release(pet);
      return null;
    }
    const cfg = this.manager.store.getAll(pet.id);
    const pref = Furniture.preferences(cfg, pet.id);
    const walk = pet.walkController;
    const held = this.bookings.get(pet.id);
    // Library and room notifications can repeat a pending request mid-stride.
    // Facing changes during the walk but cannot change a fixed destination.
    const capabilities = [payload.sit, payload.sleep, payload.move, payload.night].map(value => value === true);
    if (held?.promise && held.pet === pet && held.plan.phase === phase && walk.trip?.target === held.target &&
        same(held.capabilities, capabilities) && same(held.pref, pref) && this.retainSeat(held)) {
      return held.promise;
    }
    const previous = held?.resolve ? null : held?.plan;
    this.release(pet);
    if (!pref.enabled || walk.pauseReasons.has('drag') || walk.pauseReasons.has('track-edit') ||
        (phase !== 'drop' && (payload[phase] !== true || pref[phase] === 'none'))) return null;
    const settle = plan => {
      walk.setPauseReason('furniture', true);
      this.bookings.set(pet.id, { pet, plan });
      if (plan.fixed) this.publish();
      return plan;
    };
    if (pref.mode === 'follow') {
      if (phase === 'drop') return null;
      const plan = followPlan(pet, payload, pref, this.catalog(), cfg, previous);
      return plan ? settle(plan) : null;
    }
    const choice = this.chooseFixed(pet, payload, pref, previous);
    if (!choice) {
      // A neighbour on the other cushion prevents lying down. A seated
      // sleeper keeps the original cushion instead of overlapping them.
      if (phase === 'sleep' && payload.sit === true && previous?.fixed && previous.phase === 'sit' &&
          !this.available(previous.key, 'sleep', .5) && this.available(previous.key, 'sit', previous.slot)) {
        return settle(previous);
      }
      return null;
    }
    const { plan, target, distance } = choice;
    const finish = () => {
      const { x, y, area } = pet.coordinates();
      if (Math.abs(x - target) > 1) return null;
      plan.dx += target - x;
      plan.dy = area.y + area.height - (y + walk.winH - FOOT_PADDING_PX);
      return settle(plan);
    };
    if (phase === 'drop') {
      const { area } = pet.coordinates();
      return walk.dropOnFurniture(target, area.y + area.height - walk.winH + FOOT_PADDING_PX) ? finish() : null;
    }
    if (distance <= 1) return finish();

    // Reserve synchronously, before any other IPC request can inspect the seat.
    // The controller owns movement. Alerts and chat suspend it, never the clock.
    const { promise, resolve } = Promise.withResolvers();
    const entry = { pet, plan, promise, resolve, target, pref, capabilities };
    this.bookings.set(pet.id, entry);
    const done = arrived => {
      if (this.bookings.get(pet.id) !== entry) return;
      clearTimeout(entry.timer);
      this.bookings.delete(pet.id);
      resolve(arrived ? finish() : null);
    };
    if (walk.walkToFurniture(target, done)) {
      const { speedPxPerSec } = computeWalkKinematics(walk.scale, walk.walkCfg.speedMultiplier);
      entry.timer = setTimeout(() => {
        if (this.bookings.get(pet.id) === entry) this.release(pet);
      }, 20000 + Math.ceil(distance * 1250 / speedPxPerSec));
      entry.timer.unref?.();
    } else done(false);
    return promise;
  }
}

module.exports = { FurnitureCoordinator };
