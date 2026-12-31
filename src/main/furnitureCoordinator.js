const Furniture = require('../furniture');
const { randomUUID } = require('node:crypto');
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
    this.actions = new WeakMap();
    this.previews = new Map();
    this.retries = new WeakMap();
    this.hints = new Map();
  }

  attach(pet) {
    if (!this.furnitureItems || !pet.layer) return;
    const reset = () => {
      this.ready.delete(pet);
      this.actions.delete(pet);
      this.abortPreview(pet);
      this.clearHint(pet);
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
      this.abortPreview(pet);
      this.clearHint(pet);
      this.release(pet);
      this.publish();
    });
    pet.layer.on('show', () => this.publish());
  }

  setActions(pet, available) {
    if (!Array.isArray(available)) this.actions.delete(pet);
    else this.actions.set(pet, ['move', 'sit', 'sleep'].filter(kind => available.includes(kind)));
  }

  // A dispatch alone cannot tell the settings window whether the skin
  // actually played a clip. Wait for that actor's acknowledgement after
  // arrival and decode, and use only the main process's own placement data.
  async preview(pet, kind) {
    const requestId = randomUUID();
    if (!pet || pet !== this.manager.active || !this.ready.has(pet) || !pet.layer.isVisible() ||
        !['sit', 'sleep', 'auto'].includes(kind)) {
      return { requestId, message: '请先显示当前桌宠并等待造型加载完成' };
    }
    this.abortPreview(pet);
    const { promise, resolve } = Promise.withResolvers();
    this.previews.set(pet, { requestId, kind, resolve });
    this.previewTimeout(pet, 10000);
    pet.send('pet:behavior', kind, requestId);
    return promise;
  }

  previewTimeout(pet, ms) {
    const current = this.previews.get(pet);
    if (!current) return;
    clearTimeout(current.timer);
    current.timer = setTimeout(() => this.finishPreview(pet, current.requestId, 'timeout'), ms);
    current.timer.unref?.();
  }

  abortPreview(pet) {
    const current = this.previews.get(pet);
    if (current) this.finishPreview(pet, current.requestId, 'cancelled');
  }

  finishPreview(pet, requestId, code) {
    const current = this.previews.get(pet);
    if (!current || current.requestId !== requestId) return;
    this.previews.delete(pet);
    clearTimeout(current.timer);
    const { kind, resolve } = current;
    const entry = this.bookings.get(pet.id);
    const plan = entry?.pet === pet && !entry.resolve ? entry.plan : null;
    const result = { requestId };
    if (code === 'missing') result.message = '当前造型缺少' + (kind === 'sleep' ? '睡眠' : '坐下') + '动作，已保留原姿势';
    else if (code === 'loading') result.message = '造型尚未加载完成，请稍后再试';
    else if (code === 'timeout') result.message = '桌宠试用超时，未能确认动作';
    else if (code === 'invalid') result.message = '家具底图无法读取，已原地休息';
    else if (code === 'auto' && kind === 'auto') {
      result.phase = 'active';
      result.message = '已恢复自动作息';
    } else if (code === 'rest' && kind !== 'auto') {
      const pref = Furniture.preferences(this.manager.store.data, pet.id);
      result.phase = kind;
      let reason = '未找到合适的家具';
      if (!pref.enabled) reason = '家具已关闭';
      else if (pref.mode === 'fixed') {
        if (!Furniture.fixedEnabled(pref, kind)) reason = '该姿势已关闭寻座';
        else {
          const { slots } = this.status(pet);
          if (!slots.length) reason = '当前屏幕没有摆件';
          else reason = slots.length === 1 && slots[0].reason || '未找到可达空位';
        }
      } else if (pref[kind] === 'none') reason = '该姿势已设置为不使用家具';
      else if (pref[kind] === 'favorites') reason = '收藏中没有可用家具';
      result.message = reason + '，已原地休息';
    } else if (code === 'arrived' && plan && (plan.phase === kind || entry.waiting)) {
      const name = plan.item.name;
      const side = plan.item.seats === 2 && plan.phase === 'sit' ?
        (anchor(plan.slot, plan.flip) < .5 ? '左侧' : '右侧') : '';
      result.phase = plan.phase;
      result.id = plan.item.id;
      result.key = plan.key;
      result.message = entry.waiting ? '邻座有人，已在' + name + side + '坐睡'
        : plan.phase === 'sit' ? '已坐在' + name + side
        : (entry.moved ? '邻座有人，已改用' : '已躺在') + name;
    } else result.message = '本次试用已中断';
    resolve(result);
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
        if (pref.mode !== 'fixed' || !Furniture.fixedEnabled(pref, plan.phase) || !this.retainSeat(entry)) this.release(pet);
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

  placements(pet, includeMissing = false) {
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
      if (!item) {
        if (includeMissing) rows.push({ key: placement.key });
        continue;
      }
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
    this.updateHints();
  }

  release(pet) {
    this.retries.delete(pet);
    const entry = this.bookings.get(pet.id);
    if (!entry || entry.pet !== pet) return;
    this.bookings.delete(pet.id);
    clearTimeout(entry.timer);
    if (entry.resolve) {
      pet.walkController.cancelFurnitureWalk();
      entry.resolve(null);
    }
    pet.walkController.setPauseReason('furniture', false);
    if (entry.plan.fixed) this.vacated(entry);
  }

  // A posture change can rebook the same seat in this turn. Recheck the
  // neighbour only after that transaction and only for a seated sleeper.
  vacated(entry) {
    queueMicrotask(() => {
      if (!entry.resolve) this.publish();
      else this.updateHints();
      for (const held of this.bookings.values()) {
        if (!held.waiting || held.retried || held.plan.key !== entry.plan.key ||
            !this.available(held.plan.key, 'sleep', .5, held.pet)) continue;
        // A locked or stationary occupant cannot change cushions. Keep its
        // seated pose until there is a real, reachable sleeping position.
        const pref = Furniture.preferences(this.manager.store.data, held.pet.id);
        const payload = { phase: 'sleep', sleep: true, move: held.canMove };
        if (!this.chooseFixed(held.pet, payload, pref, held.plan)) continue;
        held.retried = true;
        held.pet.send('furniture:retry', held.version);
      }
    });
  }

  resume(pet) {
    const retry = this.retries.get(pet);
    if (!retry) return;
    this.retries.delete(pet);
    if (this.ready.has(pet) && pet.layer.visible) pet.send('furniture:retry', retry.version);
  }

  available(key, phase, slot, self) {
    for (const { plan, pet } of this.bookings.values()) {
      if (self === pet) continue;
      if (!plan.fixed || plan.key !== key) continue;
      if (phase === 'sleep' || plan.phase === 'sleep' || plan.slot === slot) return false;
    }
    return true;
  }

  // The settings inspector, drag indicator and final allocation use the
  // same seat positions and limits. Inspection never takes a reservation.
  inspectSeat(pet, row, phase, payload, pref, track) {
    const walk = pet.walkController;
    const { x, y, area } = pet.coordinates();
    const { key, item, left, width, height, flip, opacity } = row;
    const drop = payload.phase === 'drop';
    if (!item) return { reason: '缺少底图' };
    if (!Furniture.fixedEnabled(pref, phase)) return { reason: '该姿势已关闭寻座' };
    if (!item[phase]) return { reason: phase === 'sit' ? '该件不允许坐下' : '该件不允许躺卧' };
    if (payload[phase] !== true) return { reason: phase === 'sit' ? '造型缺少坐下动作' : '造型缺少睡眠动作' };
    if (drop && walk.lockPosition) return { reason: '位置已锁定' };
    if (drop ? walk.walkCfg.snapToGround && track.baseGroundWinY !== track.groundWinY :
      Math.abs(y - track.baseGroundWinY) > 2) return { reason: '桌宠不在地面，请检查巡逻线高度' };
    const center = area.x + left + width / 2;
    const slots = phase === 'sit' ? Furniture.slots(item) : [0.5];
    let reason = '座位已占用或预约';
    const choices = [];
    for (const slot of slots) {
      if (!this.available(key, phase, slot, pet)) continue;
      const target = Math.round(area.x + left + width * anchor(slot, flip) - walk.winW / 2);
      if (target < track.minWinX || target > track.maxWinX) {
        reason = '座位超出巡逻范围';
        continue;
      }
      const distance = Math.abs(target - x);
      if (drop) {
        const dy = track.baseGroundWinY - y;
        if (dy < -48 || dy > height + 30 || distance > clamp(width * 0.4, 42, 92)) continue;
      } else if (distance > 1 && (walk.lockPosition || !walk.walkCfg.enabled || payload.move !== true)) {
        reason = walk.lockPosition ? '位置已锁定' : !walk.walkCfg.enabled ? '已关闭自主行走' : '造型缺少行走动作';
        continue;
      }
      const plan = { key, item, phase, fixed: true, slot, width, height, flip, opacity,
        dx: center - target - walk.winW / 2, dy: 0 };
      choices.push({ plan, target, distance });
    }
    return choices.length ? { choices } : { reason };
  }

  status(pet) {
    if (!pet || !this.furnitureItems) return { display: '', key: '', phase: 'active', slots: [], track: null };
    const walk = pet.walkController;
    const { area } = pet.coordinates();
    const track = computeTrackBounds(area, walk.walkCfg, walk.winW, walk.winH);
    const ratio = x => clamp((x + walk.winW / 2 - area.x) / area.width, 0, 1);
    const pref = Furniture.preferences(this.manager.store.data, pet.id);
    const available = this.actions.get(pet) ?? null;
    const capabilities = { move: available?.includes('move'), sit: available?.includes('sit'), sleep: available?.includes('sleep') };
    const slots = this.placements(pet, true).map(row => {
      const bookings = [...this.bookings.values()].filter(b => b.plan.fixed && b.plan.key === row.key);
      const reserved = bookings.filter(b => b.resolve).length;
      const sit = this.inspectSeat(pet, row, 'sit', capabilities, pref, track);
      const sleep = this.inspectSeat(pet, row, 'sleep', capabilities, pref, track);
      const blocked = !row.item ? '缺少底图' : !this.ready.has(pet) || !pet.layer.visible ? '桌宠未显示'
        : !available ? '等待造型加载' : '';
      const reachable = !blocked && Boolean(sit.choices || sleep.choices);
      const preferBed = row.item?.sleep && (!row.item.sit || !capabilities.sit || !Furniture.fixedEnabled(pref, 'sit'));
      const reason = blocked || (reachable ? '' : preferBed ? sleep.reason : sit.reason);
      return { key: row.key, reserved, occupied: bookings.length - reserved, reachable, reason,
        sleeping: bookings.some(b => !b.resolve && b.plan.phase === 'sleep'),
        sittable: !blocked && !!sit.choices, sleepable: !blocked && !!sleep.choices };
    });
    const held = this.bookings.get(pet.id);
    const plan = held?.resolve ? null : held?.plan;
    return { display: displayOf(pet), key: plan?.fixed ? plan.key : '', id: plan?.item.id || '',
      slot: plan?.slot, flip: plan?.flip,
      phase: plan?.phase || 'active', slots, available, track: { min: ratio(track.minWinX), max: ratio(track.maxWinX) } };
  }

  chooseFixed(pet, payload, pref, previous) {
    const walk = pet.walkController;
    const track = computeTrackBounds(pet.coordinates().area, walk.walkCfg, walk.winW, walk.winH);
    const drop = payload.phase === 'drop';
    const choices = [];
    for (const row of this.placements(pet)) {
      const { key, item } = row;
      const phases = drop ? (item.kind === 'bed' ? ['sleep', 'sit'] : ['sit', 'sleep']) : [payload.phase];
      for (const phase of phases) {
        const selected = this.inspectSeat(pet, row, phase, payload, pref, track);
        if (!selected.choices) continue;
        const sameItem = previous?.fixed && previous.key === key;
        const convertible = !drop && phase === 'sit' && payload.night === true &&
          this.inspectSeat(pet, row, 'sleep', payload, pref, track).choices;
        for (const choice of selected.choices) choices.push({ ...choice, priority: sameItem ? 0 : convertible ? 1 : 2 });
        break;
      }
    }
    choices.sort((a, b) => a.priority - b.priority || a.distance - b.distance);
    return choices[0] || null;
  }

  clearHint(pet) {
    if (this.hints.get(pet)) {
      pet.send('furniture:hint', null);
      pet.layer.setFurnitureHint();
    }
    this.hints.delete(pet);
  }

  updateHints() {
    for (const pet of this.hints.keys()) this.dragHint(pet);
  }

  dragHint(pet) {
    const available = this.actions.get(pet);
    if (!available || !pet.walkController.pauseReasons.has('drag') || !pet.layer.visible || !this.ready.has(pet)) {
      return this.clearHint(pet);
    }
    const pref = Furniture.preferences(this.manager.store.data, pet.id);
    if (!pref.enabled || pref.mode !== 'fixed') return this.clearHint(pet);
    const choice = this.chooseFixed(pet, { phase: 'drop', sit: available.includes('sit'), sleep: available.includes('sleep') }, pref);
    let hint = null;
    if (choice) {
      const { plan, target } = choice;
      const { area } = pet.coordinates();
      const level = plan.phase === 'sit' ? plan.item.seat : plan.item.bed;
      const y = area.y + area.height - (1 - level) * plan.height;
      const origin = pet.layer.setFurnitureHint(y);
      hint = { key: plan.key, phase: plan.phase, x: target + pet.walkController.winW / 2 - area.x, y: y - origin };
    } else {
      pet.layer.setFurnitureHint();
    }
    if (!same(this.hints.get(pet) ?? null, hint)) pet.send('furniture:hint', hint);
    this.hints.set(pet, hint);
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
    const version = Number.isSafeInteger(payload.version) ? payload.version : 0;
    // Library and room notifications can repeat a pending request mid-stride.
    // Facing changes during the walk but cannot change a fixed destination.
    const capabilities = [payload.sit, payload.sleep, payload.move, payload.night].map(value => value === true);
    if (held?.promise && held.pet === pet && held.plan.phase === phase && walk.trip?.target === held.target &&
        same(held.capabilities, capabilities) && same(held.pref, pref) && this.retainSeat(held)) {
      held.version = version;
      return held.promise;
    }
    const previous = held?.resolve ? null : held?.plan;
    this.release(pet);
    if (!pref.enabled || walk.pauseReasons.has('drag') || walk.pauseReasons.has('track-edit') ||
        (phase !== 'drop' && (payload[phase] !== true ||
          (pref.mode === 'fixed' ? !Furniture.fixedEnabled(pref, phase) : pref[phase] === 'none')))) return null;
    const waiting = phase === 'sleep' && payload.sit === true && previous?.fixed &&
      previous.phase === 'sit' && previous.item.sleep && Furniture.fixedEnabled(pref, 'sit') &&
      !this.available(previous.key, 'sleep', .5) && this.available(previous.key, 'sit', previous.slot);
    const settle = (plan, ticket = version) => {
      walk.setPauseReason('furniture', true);
      this.bookings.set(pet.id, { pet, plan, version: ticket, canMove: payload.move === true, waiting: waiting && plan === previous,
        moved: waiting && previous.key !== plan.key });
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
      if (waiting) return settle(previous);
      return null;
    }
    const { plan, target, distance } = choice;
    const finish = ticket => {
      const { x, y, area } = pet.coordinates();
      if (Math.abs(x - target) > 1) return null;
      plan.dx += target - x;
      plan.dy = area.y + area.height - (y + walk.winH - FOOT_PADDING_PX);
      return settle(plan, ticket);
    };
    if (phase === 'drop') {
      const { area } = pet.coordinates();
      return walk.dropOnFurniture(target, area.y + area.height - walk.winH + FOOT_PADDING_PX) ? finish() : null;
    }
    if (distance <= 1) return finish();
    if (previous?.fixed && previous.key === plan.key && previous.phase !== phase && !walk.conversationOpen()) {
      return walk.dropOnFurniture(target, pet.coordinates().y, true) ? finish() : null;
    }

    // Reserve synchronously, before any other IPC request can inspect the seat.
    // The controller owns movement. Alerts and chat suspend it, never the clock.
    const { promise, resolve } = Promise.withResolvers();
    const entry = { pet, plan, promise, resolve, target, pref, capabilities, version };
    this.bookings.set(pet.id, entry);
    this.updateHints();
    const done = arrived => {
      if (this.bookings.get(pet.id) !== entry) return;
      clearTimeout(entry.timer);
      this.bookings.delete(pet.id);
      const final = arrived ? finish(entry.version) : null;
      if (!final) this.vacated(entry);
      resolve(final);
    };
    if (walk.walkToFurniture(target, done)) {
      const { speedPxPerSec } = computeWalkKinematics(walk.scale, walk.walkCfg.speedMultiplier);
      const timeout = 20000 + Math.ceil(distance * 1250 / speedPxPerSec);
      this.previewTimeout(pet, timeout + 5000);
      entry.timer = setTimeout(() => {
        if (this.bookings.get(pet.id) !== entry) return;
        this.release(pet);
        if (!payload.retry && walk.conversationOpen()) this.retries.set(pet, { version: entry.version });
      }, timeout);
      entry.timer.unref?.();
    } else done(false);
    return promise;
  }
}

module.exports = { FurnitureCoordinator };
