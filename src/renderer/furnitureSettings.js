// The settings window receives catalog rows and local image URLs from the main
// process. Only IDs, preferences and numeric corrections go back into config.
function matchingFurniture(items, { query, kind, theme, filter }, favorites) {
  const words = query.toLowerCase().trim().split(/\s+/);
  return items.filter(row => {
    if ((kind && row.kind !== kind) || (theme && row.theme !== theme)) return false;
    if (filter === 'favorites' && !favorites.includes(row.id)) return false;
    if ((filter === 'imported' && !row.back) || (filter === 'missing' && row.back)) return false;
    const text = [row.id, row.name, row.theme].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

function furnitureChoices(items, posture, value, fixed) {
  const choices = fixed ? [['random', '就近入座']] : [['random', '随机已导入'], ['favorites', '随机收藏']];
  choices.push(['none', '不使用']);
  if (!fixed) {
    for (const row of items) {
      if (row.back && row[posture]) choices.push([row.id, row.name]);
      else if (row.id === value) choices.push([row.id, row.name + (row.back ? ' · 未适配' : ' · 待导入')]);
    }
  }
  return choices;
}

function furniturePosition(x, width, screenWidth, delta = 0) {
  const edge = Math.min(0.5, width / screenWidth / 2);
  const clamp = value => Math.max(edge, Math.min(1 - edge, value));
  // A saved ratio may predate a resize. Nudge from the displayed center.
  return clamp(clamp(x) + delta);
}

function furnitureRange(width, screenWidth) {
  const min = Math.round(100 * furniturePosition(0, width, screenWidth));
  return { min, max: 100 - min };
}

// Space a new instance in the largest available gap on this screen.
function furnitureGap(occupied) {
  const points = [0, ...occupied.map(p => p.x), 1].sort((a, b) => a - b);
  let best = 0, x = 0.5;
  for (let i = 1; i < points.length; i++) {
    const gap = points[i] - points[i - 1];
    if (gap > best) {
      best = gap;
      x = points[i - 1] + gap / 2;
    }
  }
  return x;
}

function setupFurnitureSettings(petLabel) {
  const api = window.arkPet;
  const el = id => document.getElementById('furniture-' + id);
  const panel = el('panel');
  const kindNames = { chair: '靠背椅', sofa: '沙发', bed: '卧类' };
  const local = () => el('scope').value === 'pet';
  let cfg, signature, current, placement;
  let catalog = [], items = [], displays = [];
  let queue = Promise.resolve();
  const room = () => cfg.furnitureRoom;
  const preferences = () => local() ? Furniture.preferences(cfg) : cfg.furnitureDefaults;

  function write(message, failed = false) {
    el('status').textContent = message;
    el('status').classList.toggle('f-error', failed);
  }

  // Resolve array edits against the last committed config, even for fast key
  // repeats. Capture IDs at input time so a squad change cannot redirect a save.
  function commit(operation) {
    queue = queue.then(async () => {
      const saved = await operation();
      render(saved);
      write('已保存');
    }).catch(err => {
      write(err.message, true);
      render(cfg, true);
    });
  }

  function save(patch) {
    const pet = local() && cfg.activePetId;
    commit(() => pet ? api.updatePet(pet, { furniture: patch }) : api.updateConfig({ furnitureDefaults: patch }));
  }

  function editRoom(key, change) {
    commit(() => api.updateConfig({ furnitureRoom: { [key]: change(room()[key]) } }));
  }

  async function library(action, ...args) {
    if (panel.getAttribute('aria-busy') === 'true') return;
    panel.setAttribute('aria-busy', 'true');
    write(action === 'list' ? '正在读取目录…' : '正在处理原图…');
    try {
      const result = await api.furniture(action, ...args);
      catalog = result.items;
      displays = result.displays;
      const theme = el('theme');
      const previous = theme.value;
      const themes = [...new Set(catalog.map(row => row.theme).filter(Boolean))];
      theme.replaceChildren(new Option('全部主题', ''), ...themes.map(t => new Option(t, t)));
      if (themes.includes(previous)) theme.value = previous;
      render(cfg, true);
      write(result.message || '');
    } catch (err) {
      write(err.message, true);
    } finally {
      panel.removeAttribute('aria-busy');
    }
  }

  function node(tag, text, className) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (className) n.className = className;
    return n;
  }

  // A field accepts a boolean, a menu of pairs or a range in display units.
  function field(group, key, label, value, spec, change, input) {
    const row = node('div', null, 'f-field');
    const menu = Array.isArray(spec);
    const control = node(menu ? 'select' : 'input');
    control.id = 'furniture-' + group + '-' + key;
    const caption = node('label', label);
    caption.htmlFor = control.id;
    row.append(caption, control);
    let read;
    if (menu) {
      for (const [id, title] of spec) control.add(new Option(title, id));
      control.value = String(value);
      read = () => typeof value === 'number' ? Number(control.value) : control.value;
    } else if (spec) {
      const factor = spec.px ? 1 : 100;
      Object.assign(control, { type: 'range', min: spec.min, max: spec.max, value: Math.round(value * factor) });
      const output = node('output');
      output.htmlFor.add(control.id);
      row.append(output);
      read = () => control.valueAsNumber / factor;
      const show = () => { output.value = control.value + (spec.px ? ' px' : '%'); };
      control.oninput = () => { show(); input?.(read()); };
      show();
    } else {
      Object.assign(control, { type: 'checkbox', checked: value });
      read = () => control.checked;
    }
    control.onchange = () => change(key, read());
    if (group === 'fields' && local()) {
      const own = cfg.furniture?.[key] != null;
      const follow = node('button', own ? '恢复' : '跟随', 'chip-btn');
      follow.type = 'button';
      follow.disabled = !own;
      follow.title = own ? '恢复跟随全局设置' : '已跟随全局设置';
      follow.setAttribute('aria-label', label + ' · ' + follow.title);
      follow.onclick = () => save({ [key]: null });
      row.append(follow);
    }
    el(group).append(row);
  }

  function renderPreferences() {
    const prefs = preferences();
    const fixed = prefs.mode === 'fixed';
    el('fields').replaceChildren();
    el('reset').textContent = local() ? '全部跟随全局' : '恢复默认';
    const pref = (key, label, spec, value = prefs[key]) =>
      field('fields', key, label, value, spec, (k, v) => save({ [k]:v }));
    pref('enabled', '启用家具');
    pref('mode', '使用方式', [['follow', '随休息出现'], ['fixed', '固定摆放']]);
    for (const state of ['sit', 'sleep']) {
      pref(state, state === 'sit' ? '坐下' : '睡觉', furnitureChoices(items, state, prefs[state], fixed),
        fixed && prefs[state] !== 'none' ? 'random' : prefs[state]);
    }
    if (!fixed) {
      pref('mirror', '跟随朝向');
      pref('scale', '家具缩放', { min:50, max:150 });
    }
    if (!fixed || !local()) pref('opacity', '不透明度', { min:25, max:100 });
    el('room').hidden = !fixed;
    el('use').hidden = fixed;
    el('hint').textContent = (prefs.enabled ? '' : '家具已关闭，仍可整理目录。') + (fixed
      ? '同屏有可见桌宠启用固定摆放时才显示，使用全局不透明度。锁定位置和巡逻范围会影响入座。'
      : '起身后自动收起家具。没有可用原图或缺少动作时，保留原有休息方式。');
    const active = Furniture.preferences(cfg);
    el('preview-hint').textContent = active.enabled
      ? '按当前桌宠已保存的设置试用，点击桌宠可唤醒。'
      : '当前桌宠未启用家具。请先启用，或检查当前桌宠的单独设置。';
    for (const action of ['sit', 'sleep']) el('preview-' + action).disabled = !active.enabled || active[action] === 'none';
  }

  function browse(resetScroll = false) {
    const visible = matchingFurniture(items, {
      query: el('search').value, theme: el('theme').value, kind: el('kind').value, filter: el('filter').value,
    }, room().favorites);
    const list = el('list');
    const scroll = resetScroll ? 0 : list.scrollTop;
    current = visible.find(item => item.id === current?.id) || visible[0];
    el('count').textContent = visible.length + ' / ' + items.length + ' 件 · 已导入 ' + items.filter(i => i.back).length;
    list.replaceChildren(...visible.map(item => {
      const button = node('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(current === item));
      button.title = item.name + ' · ' + item.theme;
      button.append(node('span', (room().favorites.includes(item.id) ? '★ ' : '') + item.name),
        node('small', item.back ? '已导入' : '待导入', item.back ? 'f-ready' : ''));
      button.onclick = () => {
        list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
        button.setAttribute('aria-pressed', 'true');
        current = item;
        renderDetail();
        renderRoom();
      };
      return button;
    }));
    list.scrollTop = scroll;
    if (resetScroll && current) list.querySelector('[aria-pressed="true"]').scrollIntoView({ block:'nearest' });
    renderDetail();
  }

  function layers(host, row) {
    for (const src of [row.back, row.front]) {
      if (!src) continue;
      const img = node('img');
      Object.assign(img, { alt: '', draggable: false, src });
      img.onerror = () => { if (host.isConnected) write('图片读取失败，请重新导入原图', true); };
      host.append(img);
    }
  }

  function markers(host, row) {
    host.querySelectorAll('i').forEach(i => i.remove());
    const mark = (type, x, y) => {
      const dot = node('i', null, type);
      dot.style.left = x * 100 + '%';
      dot.style.top = y * 100 + '%';
      host.append(dot);
    };
    if (row.sit) for (const x of Furniture.slots(row)) mark('f-seat', x, row.seat);
    if (row.sleep) mark('f-bed', row.pillow, row.bed);
  }

  function renderDetail() {
    el('empty').hidden = !!current;
    el('detail').hidden = !current;
    el('calibration').hidden = !current?.back;
    if (!current) return;
    const item = current;
    const favorite = room().favorites.includes(item.id);
    el('name').textContent = item.name;
    el('star').textContent = favorite ? '★ 已收藏' : '☆ 收藏';
    el('star').setAttribute('aria-pressed', String(favorite));
    el('meta').textContent = [item.theme, kindNames[item.kind], [item.cols, item.depth, item.rows].join(' × ') + ' 格'].join(' · ');
    el('id').textContent = item.id;
    el('back').textContent = item.back ? '更换原图' : '导入原图';
    el('front').textContent = item.front ? '更换前层' : '导入前层';
    el('front').disabled = !item.back;
    el('clear-front').hidden = !item.front;
    el('clear-back').hidden = !item.back;
    for (const k of ['sit', 'sleep']) {
      const button = el('use-' + k);
      button.disabled = !(item.back && item[k]);
      button.setAttribute('aria-pressed', String(preferences()[k] === item.id));
    }
    const stage = el('stage');
    stage.replaceChildren();
    if (!item.back) {
      stage.append(node('strong', '尚未导入原图'), node('span', '导入后可预览并校准坐卧位置'));
      return;
    }
    const picture = node('div', null, 'f-picture');
    const dimensions = node('span');
    function resize(width) {
      const size = Furniture.dimensions({ ...item, width });
      dimensions.textContent = size.width + ' × ' + size.height + ' px';
      picture.style.aspectRatio = String(item.ratio);
      picture.style.width = Math.min(size.width, 136 * item.ratio) + 'px';
    }
    resize(item.width);
    layers(picture, item);
    markers(picture, item);
    stage.append(picture);
    const legend = node('div', null, 'f-legend');
    if (item.sit) legend.append(node('span', '● 座面', 'f-seat'));
    if (item.sleep) legend.append(node('span', '◆ 枕位', 'f-bed'));
    legend.append(node('span', item.front ? '双层' : '单层'), dimensions);
    stage.append(legend);
    const tune = (key, value) => editRoom('tuning', entries => [
      ...entries.filter(e => e.id !== item.id),
      { ...entries.find(e => e.id === item.id), id:item.id, [key]:value },
    ]);
    const adjust = (key, title, spec) => field('tuning', key, title, item[key], spec, tune,
      value => key === 'width' ? resize(value) : markers(picture, { ...item, [key]:value }));
    el('tuning').replaceChildren();
    adjust('sit', '允许坐下');
    adjust('sleep', '允许躺下');
    adjust('width', '基准宽度', { min:80, max:380, px:true });
    if (item.sit) {
      adjust('seats', '座位数量', [[1, '单座'], [2, '双座']]);
      adjust('seat', '座面高度', { min:0, max:100 });
    }
    if (item.sleep) {
      adjust('bed', '床垫高度', { min:0, max:100 });
      adjust('pillow', '枕心位置', { min:10, max:90 });
    }
  }

  function editPlacement(key, patch) {
    editRoom('placements', rows => rows.map(p => p.key === key ? { ...p, ...patch } : p));
  }

  function onDisplay(id) {
    const primary = displays.find(d => d.primary)?.id;
    return room().placements.filter(p => (p.display === 'primary' ? primary : p.display) === id);
  }

  function updateAddButton() {
    const connected = displays.some(d => d.id === el('display').value);
    const full = room().placements.length >= 24;
    el('add').disabled = !current?.back || !connected || full;
    el('add').textContent = full ? '已摆满 24 件' : '＋ 摆放所选家具';
  }

  function renderRoom() {
    if (el('room').hidden) return;
    const screen = el('display');
    const previous = screen.value;
    const paths = displays.map(d => new Option(
      (d.primary ? '主屏 · ' : '') + d.name + ' · ' + d.width + ' × ' + d.height, d.id,
    ));
    // Allow stale placements to be withdrawn even after unplugging a monitor.
    for (const id of new Set(room().placements.map(p => p.display))) {
      if (id !== 'primary' && !displays.some(d => d.id === id)) paths.push(new Option('未连接 · ' + id, id));
    }
    screen.replaceChildren(...paths);
    screen.value = paths.some(o => o.value === previous) ? previous : (displays.find(d => d.primary) || displays[0])?.id;
    const display = displays.find(d => d.id === screen.value);
    const rows = onDisplay(screen.value);
    const selected = rows.find(p => p.key === placement) || rows[0];
    placement = selected?.key;
    updateAddButton();
    const board = el('board');
    const position = el('position');
    board.replaceChildren();
    position.replaceChildren();
    el('key').replaceChildren();
    el('instance').hidden = !selected;
    if (!selected) {
      board.append(node('span', current?.back ? '点击「摆放所选家具」添加' + current.name : '先在目录中选一件有原图的家具'));
      return;
    }
    const area = display?.width || 1920;
    for (const [index, p] of rows.entries()) {
      const item = items.find(i => i.id === p.id);
      if (!item) continue;
      const label = (index + 1) + ' · ' + item.name + (item.back ? '' : '（待导入）');
      el('key').add(new Option(label, p.key));
      const button = node('button');
      button.type = 'button';
      button.id = 'furniture-piece-' + p.key;
      button.title = label;
      button.setAttribute('aria-label', label + '，左右方向键调整位置');
      button.setAttribute('aria-pressed', String(p === selected));
      const size = scale => Furniture.dimensions(item, Math.min(scale, area / item.width));
      const update = (x, scale) => {
        const { width, height } = size(scale);
        button.style.left = furniturePosition(x, width, area) * 100 + '%';
        button.style.width = width / area * 100 + '%';
        button.style.aspectRatio = width + '/' + height;
      };
      update(p.x, p.scale);
      layers(button, item);
      if (p.flip) button.className = 'f-flipped';
      button.append(node('span', String(index + 1)));
      board.append(button);

      const choose = () => {
        placement = p.key;
        renderRoom();
        el('piece-' + p.key)?.focus({ preventScroll:true });
      };
      button.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        placement = p.key;
        const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? .05 : .01);
        editRoom('placements', entries => entries.map(row => row.key !== p.key ? row :
          { ...row, x:furniturePosition(row.x, size(row.scale).width, area, delta) }));
      };
      button.onclick = event => { if (event.detail === 0) choose(); };
      button.onpointerdown = event => {
        if (event.button !== 0 || !event.isPrimary) return;
        const edge = size(p.scale).width;
        const start = event.clientX;
        const center = furniturePosition(p.x, edge, area);
        let next = center;
        button.setPointerCapture(event.pointerId);
        button.classList.add('f-drag');
        button.onpointermove = move => {
          next = furniturePosition(center + (move.clientX - start) / board.clientWidth, edge, area);
          update(next, p.scale);
        };
        button.onlostpointercapture = () => {
          button.onpointermove = button.onlostpointercapture = null;
          button.classList.remove('f-drag');
          placement = p.key;
          if (next !== center) editPlacement(p.key, { x:next });
          else choose();
        };
        button.onpointercancel = () => { next = center; };
      };

      if (p !== selected) continue;
      el('flip').checked = p.flip;
      const width = size(p.scale).width;
      const center = furniturePosition(p.x, width, area);
      const move = (key, value) => {
        const scale = key === 'scale' ? value : p.scale;
        const x = furniturePosition(key === 'x' ? value : center, size(scale).width, area);
        editPlacement(p.key, { x, scale });
      };
      field('position', 'x', '水平位置', center, furnitureRange(width, area), move, x => update(x, p.scale));
      field('position', 'scale', '摆件缩放', p.scale, { min:50, max:150 }, move, scale => update(center, scale));
    }
    el('key').value = placement;
  }

  function render(next, force = false) {
    if (cfg?.activePetId !== next?.activePetId) el('result').textContent = '';
    cfg = next;
    panel.hidden = !cfg?.furnitureDefaults || !api.furniture;
    if (panel.hidden) return;
    const pref = Furniture.preferences(cfg);
    const pet = cfg.pets.find(p => p.id === cfg.activePetId);
    const name = petLabel(pet);
    el('state').textContent = pref.enabled ? (pref.mode === 'fixed' ? '固定摆放' : '随休息出现') : '已关闭 · 导入、收藏与摆放';
    el('scope').options[1].textContent = name;
    if (!panel.open) return;
    const key = JSON.stringify([cfg.activePetId, cfg.furnitureDefaults, cfg.furniture, room(), local()]);
    if (signature === key && !force) return;
    signature = key;
    const focus = document.activeElement?.id;
    items = catalog.map(raw => Furniture.item(raw, room()));
    renderPreferences();
    browse();
    renderRoom();
    if (focus?.startsWith('furniture-')) document.getElementById(focus)?.focus({ preventScroll:true });
  }

  panel.ontoggle = () => {
    if (panel.open) {
      render(cfg, true);
      library('list');
    }
  };
  el('scope').onchange = () => { write(''); render(cfg, true); };
  el('reset').onclick = () => save(local()
    ? Object.fromEntries(Object.keys(Furniture.defaults).map(k => [k, null]))
    : Furniture.defaults);
  el('refresh').onclick = () => library('list');
  el('folder').onclick = () => library('folder');
  for (const layer of ['back', 'front']) {
    el(layer).onclick = () => library('import', current.id, layer);
    el('clear-' + layer).onclick = () => library('remove', current.id, layer);
  }
  const filter = () => { browse(true); renderRoom(); };
  el('search').oninput = filter;
  for (const key of ['theme', 'kind', 'filter']) el(key).onchange = filter;
  el('clear').onclick = () => {
    for (const key of ['search', 'theme', 'kind', 'filter']) el(key).value = '';
    filter();
  };
  el('star').onclick = () => {
    const id = current.id;
    editRoom('favorites', list => list.includes(id) ? list.filter(i => i !== id) : [...list, id]);
  };
  el('untune').onclick = () => {
    const id = current.id;
    editRoom('tuning', entries => entries.filter(t => t.id !== id));
  };
  for (const posture of ['sit', 'sleep']) {
    el('use-' + posture).onclick = () => save({ [posture]:current.id });
  }
  el('display').onchange = renderRoom;
  el('key').onchange = () => { placement = el('key').value; renderRoom(); };
  el('add').onclick = () => {
    const display = el('display').value;
    const area = displays.find(d => d.id === display)?.width;
    if (!area || !current?.back) return;
    const id = current.id;
    const width = Furniture.dimensions(current, Math.min(1, area / current.width)).width;
    const key = crypto.getRandomValues(new Uint32Array(4)).join('-');
    editRoom('placements', entries => {
      if (entries.length >= 24) return entries;
      placement = key;
      const x = furniturePosition(furnitureGap(onDisplay(display)), width, area);
      return [...entries, { key, id, display, x, scale:1, flip:false }];
    });
  };
  el('flip').onchange = () => editPlacement(placement, { flip:el('flip').checked });
  el('remove').onclick = () => {
    const key = placement;
    editRoom('placements', entries => entries.filter(p => p.key !== key));
  };
  for (const action of ['sit', 'sleep', 'auto']) {
    el('preview-' + action).onclick = async () => {
      const petId = cfg.activePetId;
      try {
        await queue;
        const result = await api.furniture('preview', petId, action);
        if (cfg.activePetId === petId) el('result').textContent = result.message;
      } catch (err) {
        el('result').textContent = err.message;
      }
    };
  }
  return render;
}

if (typeof module !== 'undefined') module.exports = {
  matchingFurniture, furnitureChoices, furniturePosition, furnitureRange, furnitureGap,
};
