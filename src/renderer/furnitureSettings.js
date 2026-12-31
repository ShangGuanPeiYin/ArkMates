// The settings window receives catalog rows and local image URLs from the main
// process. Only IDs, preferences and numeric corrections go back into config.
function completeThemes(items) {
  const kinds = new Map();
  for (const { theme, kind } of items) {
    if (!theme || theme === '未分主题') continue;
    if (!kinds.has(theme)) kinds.set(theme, new Set());
    kinds.get(theme).add(kind);
  }
  return new Set([...kinds.keys()].filter(theme => kinds.get(theme).size === 3));
}

function sourceLabel(item) {
  if (!item.back) return '缺底图';
  return item.source === 'builtin' ? '内置' : '自定义';
}

function calibrationStatus(item) {
  if (!item.back) return '';
  if (item.verified) return '已校准';
  return item.source === 'builtin' && !item.tuned ? '建议值' : '待复核';
}

function matchingFurniture(items, { query, kind, theme, filter, ability }, favorites) {
  const complete = theme === 'complete' && completeThemes(items);
  const words = query.toLowerCase().trim().split(/\s+/);
  return items.filter(row => {
    if (kind && row.kind !== kind) return false;
    if (complete ? !complete.has(row.theme) : theme && (row.theme || '未分主题') !== theme) return false;
    if (ability === 'double' ? !row.sit || row.seats !== 2 : ability && !row[ability]) return false;
    if (filter === 'verified' && calibrationStatus(row) !== '已校准') return false;
    if (filter === 'review' && calibrationStatus(row) !== '待复核') return false;
    if ((filter === 'builtin' || filter === 'custom') && row.source !== filter) return false;
    if (filter === 'favorites' && !favorites.includes(row.id)) return false;
    if ((filter === 'imported' && !row.back) || (filter === 'missing' && row.back)) return false;
    const text = [row.id, row.name, row.theme].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

function furnitureChoices(items, posture, value, fixed) {
  const choices = fixed ? [['random', '就近入座']] : [['random', '随机可用家具'], ['favorites', '随机收藏']];
  choices.push(['none', '不使用']);
  if (!fixed) {
    for (const row of items) {
      if (row.back && row[posture]) choices.push([row.id, row.name]);
      else if (row.id === value) choices.push([row.id, row.name + (row.back ? ' · 未适配' : ' · 待导入')]);
    }
  }
  return choices;
}

function setupFurnitureSettings(petLabel, acquire, onVisibility) {
  const api = window.arkPet;
  const el = id => document.getElementById('furniture-' + id);
  const shell = document.querySelector('.shell');
  const desk = el('desk');
  const kindNames = { chair:'靠背椅', sofa:'沙发', bed:'卧类' };
  const tabs = {
    prefs:'为桌宠安排坐下与入睡时使用的家具。',
    gallery:'查找家具，管理内置图、自定义图片和收藏。',
    room:'沿显示器工作区底边布置家具，所有桌宠共用。',
    calibration:'调整家具与姿势的接触点，保存后所有桌宠共用。',
  };
  const scene = FurniturePreview.create(acquire);
  const room = () => cfg.furnitureRoom;
  const local = () => el('scope').value === 'pet';
  const preferences = () => local() ? Furniture.preferences(cfg) : cfg.furnitureDefaults;
  const activePet = () => cfg.pets.find(p => p.id === cfg.activePetId);
  const find = id => items.find(i => i.id === id);
  let cfg, signature, current, live, trial, statusTimer, savedScroll;
  let catalog = [], items = [], displays = [];
  let page = 'prefs', kind = '', queue = Promise.resolve(true), busy = false;
  let trialVersion = 0, statusVersion = 0;

  function node(tag, text, className) {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (className) n.className = className;
    return n;
  }

  function tag(text, style = '') {
    return node('small', text, 'f-tag f-' + style);
  }

  function menu(target, options, value) {
    target.replaceChildren(...options.map(([id, title]) => new Option(title, id)));
    if (options.some(([id]) => String(id) === String(value))) target.value = value;
  }

  function write(message, failed = false) {
    const status = el('status');
    status.textContent = status.title = message;
    status.classList.toggle('f-error', failed);
  }

  function question(title, detail, confirm) {
    const modal = el('question');
    if (modal.open) return false;
    el('question-title').textContent = title;
    el('question-detail').textContent = detail;
    el('confirm').textContent = confirm;
    modal.returnValue = '';
    modal.showModal();
    return new Promise(resolve => { modal.onclose = () => resolve(modal.returnValue === 'yes'); });
  }

  // Capture the target pet immediately, but resolve array edits against the
  // newest committed room. A failed write never masquerades as a saved preview.
  function commit(operation) {
    queue = queue.then(async () => {
      const saved = await operation();
      render(saved);
      write('已保存');
      return true;
    }).catch(err => {
      write('保存失败 · ' + err.message, true);
      render(cfg, true);
      return false;
    });
    return queue;
  }

  function save(patch, pet = local() && cfg.activePetId) {
    return commit(() => pet ? api.updatePet(pet, { furniture:patch }) :
      api.updateConfig({ furnitureDefaults:patch }));
  }

  function editRoom(key, change) {
    return commit(() => api.updateConfig({ furnitureRoom:{ [key]:change(room()[key]) } }));
  }

  function follow(key, label) {
    if (!local()) return [];
    const own = cfg.furniture?.[key] != null;
    const button = node('button', own ? '恢复跟随' : '跟随全局', 'f-link');
    button.id = 'furniture-inherit-' + key;
    button.disabled = !own;
    button.setAttribute('aria-label', label + ' · ' + button.textContent);
    button.onclick = () => save({ [key]:null });
    return [button];
  }

  // One control renderer keeps keyboard, labels and units consistent across
  // preference overrides, the fixed layout and the separate calibration draft.
  function field(group, key, label, value, spec, change, input) {
    const row = node('div', null, 'f-field');
    const control = node(Array.isArray(spec) ? 'select' : 'input');
    control.id = 'furniture-' + group + '-' + key;
    const caption = node('label', label);
    caption.htmlFor = control.id;
    const head = node('div', null, 'f-line');
    head.append(caption);
    row.append(head);
    let read;
    if (Array.isArray(spec)) {
      menu(control, spec, value);
      row.append(control);
      read = () => typeof value === 'number' ? Number(control.value) : control.value;
    } else if (spec) {
      const factor = spec.px ? 1 : 100;
      Object.assign(control, { type:'range', min:spec.min, max:spec.max, value:Math.round(value * factor) });
      const output = node('output');
      output.htmlFor.add(control.id);
      head.append(output);
      row.append(control);
      read = () => control.valueAsNumber / factor;
      const show = () => { output.value = control.value + (spec.px ? ' px' : '%'); };
      control.oninput = () => { show(); input?.(read()); };
      show();
    } else {
      Object.assign(control, { type:'checkbox', checked:value });
      caption.prepend(control);
      read = () => control.checked;
    }
    if (group === 'fields') head.append(...follow(key, label));
    control.onchange = () => {
      change(key, read());
      document.getElementById(control.id)?.focus({ preventScroll:true });
    };
    el(group).append(row);
  }

  function layers(host, row, lazy = false) {
    for (const src of [row.back, row.front]) {
      if (!src) continue;
      const img = node('img');
      Object.assign(img, { alt:'', draggable:false, loading:lazy ? 'lazy' : 'eager', src });
      img.onerror = () => {
        if (!host.isConnected) return;
        img.remove();
        if (lazy) return;
        const label = row.name + (src === row.back ? '的底图' : '的前层') + '读取失败，请重新导入';
        write(label, true);
        if (host === el('stage')) host.append(node('strong', label, 'f-warn'));
      };
      host.append(img);
    }
  }

  const ctx = {
    el, node, tag, menu, field, layers, find, room, editRoom, write, question, scene, library, calibrationStatus,
    choice:() => page === 'calibration' ? calibration.current() : find(current?.id),
    config:() => cfg, displays:() => displays, status:() => live, items:() => items,
    gallery(id) {
      clearFilters();
      current = find(id);
      navigate('gallery');
    },
  };
  const imports = FurnitureImport.create(ctx);
  const layout = FurnitureLayout.create(ctx);
  const calibration = FurnitureCalibration.create(ctx);

  async function library(action, ...args) {
    if (busy) return;
    busy = true;
    imports.busy(true);
    write(action === 'list' ? '正在读取目录…' : '正在处理图库…');
    try {
      if (action !== 'list') await queue;
      const result = await api.furniture(action, ...args);
      catalog = result.items;
      displays = result.displays;
      const themes = [...new Set(catalog.map(row => row.theme).filter(Boolean))];
      menu(el('theme'), [['', '全部主题'], ['complete', '三件齐全'],
        ...themes.map(t => [t, t])], el('theme').value);
      render(cfg, true);
      if (action !== 'list') imports.result(result.review, result.message, action);
      write(result.message || '');
    } catch (err) {
      imports.error(err.message);
      write(err.message, true);
    } finally {
      busy = false;
      imports.busy(false);
    }
  }

  async function refreshStatus() {
    if (desk.hidden || page === 'calibration') return;
    const version = ++statusVersion;
    try {
      const next = await api.furniture('status');
      if (version !== statusVersion || desk.hidden || !next) return;
      if (JSON.stringify(live) === JSON.stringify(next)) return;
      live = next;
      if (page === 'room') layout.live();
      if (page === 'prefs') showPreference();
      if (page === 'gallery') showTags();
    } catch (err) {
      if (version === statusVersion) write(err.message, true);
    }
  }

  function renderPreferences() {
    const prefs = preferences();
    const fixed = prefs.mode === 'fixed';
    el('fields').replaceChildren();
    el('reset').textContent = local() ? '全部跟随全局' : '恢复默认';
    for (const mode of ['follow', 'fixed']) el(mode).setAttribute('aria-pressed', String(prefs.mode === mode));
    el('fields').append(...follow('mode', '使用方式'));
    const pref = (key, label, spec, value = prefs[key]) => field('fields', key, label, value, spec,
      (k, v) => save({ [k]:v }), v => showPreference({ ...prefs, [key]:v }));
    if (fixed) {
      pref('fixedSit', '坐下时寻找空位', null, Furniture.fixedEnabled(prefs, 'sit'));
      pref('fixedSleep', '睡觉时寻找可躺家具', null, Furniture.fixedEnabled(prefs, 'sleep'));
    } else {
      pref('sit', '坐下时', furnitureChoices(items, 'sit', prefs.sit));
      pref('sleep', '睡觉时', furnitureChoices(items, 'sleep', prefs.sleep));
      pref('mirror', '跟随朝向');
      pref('scale', '家具相对大小', { min:50, max:150 });
    }
    if (!fixed || !local()) pref('opacity', '家具不透明度', { min:25, max:100 });
    el('hint').textContent = (prefs.enabled ? '' : '家具已关闭，仍可整理图鉴。') + (fixed
      ? '大小和方向由摆件决定，使用全局不透明度。两只桌宠可分坐双座，躺下须独占整件。'
      : '家具随休息出现，起身后收起。桌面试用按当前桌宠已保存的偏好执行，单件试用请前往图鉴。');
    el('manage').textContent = fixed ? '前往桌面布置 →' : '管理家具图鉴 →';
    const active = Furniture.preferences(cfg);
    for (const phase of ['sit', 'sleep']) {
      el('preview-' + phase).disabled = !active.enabled ||
        (active.mode === 'fixed' ? !Furniture.fixedEnabled(active, phase) : active[phase] === 'none');
    }
    const r = PetRoutine.clean(cfg.routine, cfg.routineDefaults);
    const time = (title, main, text) => {
      const part = node('div');
      part.append(node('small', title), node('strong', main), node('span', text));
      return part;
    };
    el('times').replaceChildren(
      time('日间循环', r.sit ? '活动 ' + r.active.join('–') + ' 分钟' : '已关闭自动坐下',
        r.sit ? '坐下休息 ' + r.seated.join('–') + ' 分钟' : ''),
      time('夜间　' + r.start + ' – ' + r.end, r.sleep ? '无互动 ' + r.before + ' 分钟后坐下' : '已关闭自动入睡',
        r.sleep ? '再等 ' + r.settle + ' 分钟入睡' : ''));
    showPreference();
  }

  function showPreference(prefs = preferences()) {
    const actual = live?.id && find(live.id)?.back;
    const fixed = (actual ? Furniture.preferences(cfg) : prefs).mode === 'fixed';
    const slots = live?.slots || [];
    const display = displays.find(d => d.id === live?.display);
    const status = display ? display.name + ' · ' + slots.filter(s => s.reachable).length + ' 件可达' : '正在读取屏幕';
    const available = (i, phase) => i?.back && i[phase] && (prefs[phase] === 'random' ||
      prefs[phase] === i.id || prefs[phase] === 'favorites' && room().favorites.includes(i.id));
    let item, placement, phase = trial?.phase === 'sleep' ? 'sleep' : 'sit';
    if (actual) {
      item = find(live.id);
      phase = live.phase;
      placement = room().placements.find(p => p.key === live.key);
    } else if (prefs.enabled) {
      for (const state of [phase, phase === 'sit' ? 'sleep' : 'sit']) {
        if (fixed) {
          if (!Furniture.fixedEnabled(prefs, state)) continue;
          const slot = slots.find(s => state === 'sit' ? s.sittable : s.sleepable);
          placement = room().placements.find(p => p.key === slot?.key);
          item = find(placement?.id);
        } else item = items.find(i => available(i, state));
        if (item?.back) { phase = state; break; }
      }
    }
    const host = el('view');
    el('view-mode').textContent = (fixed ? 'FIXED' : 'FOLLOW') + (actual ? '　/　使用中' : '　/　预览');
    el('view-name').textContent = item?.name || '原地休息';
    el('view-status').textContent = fixed ? status : !Furniture.preferences(cfg).enabled
      ? '当前桌宠未启用家具，检查全局或单宠设置。'
      : actual ? (phase === 'sleep' ? '躺卧' : '坐下') + ' · 起身后收起家具'
      : '预览按所选范围展示，桌面试用以当前桌宠为准。';
    if (!item?.back) {
      scene.clear();
      host.textContent = !prefs.enabled ? '家具已关闭' :
        !items.some(i => i.back) ? '请前往图鉴导入有权使用的原图' :
        fixed ? '当前屏幕没有合适的空位' : '没有匹配偏好的可用家具，请检查收藏和坐卧设置';
      return;
    }
    const effective = actual ? Furniture.preferences(cfg) : prefs;
    scene.show(host, {
      cfg, item, phase, fixed, front:true,
      scale:fixed ? placement?.scale : cfg.scale * effective.scale,
      slot:actual ? live.slot : undefined,
      flip:actual ? live.flip : fixed ? !!placement?.flip : effective.mirror && !!cfg.flipX,
      opacity:fixed ? (local() ? cfg.furnitureDefaults.opacity : prefs.opacity) : effective.opacity,
      pair:slots.some(s => s.key === placement?.key && s.occupied > 1),
    });
  }

  async function preview(action) {
    const petId = cfg.activePetId;
    const version = ++trialVersion;
    const result = el('result');
    if (action !== 'auto' && !await queue) {
      result.textContent = '设置未保存，请重新调整后再试。';
      return;
    }
    if (version !== trialVersion) return;
    result.textContent = action === 'auto' ? '正在恢复自动作息…' : '正在按当前桌宠的偏好试用…';
    try {
      const next = await api.furniture('preview', petId, action);
      if (version !== trialVersion || cfg.activePetId !== petId) return;
      trial = next;
      result.textContent = next.message;
      refreshStatus();
    } catch (err) {
      if (version === trialVersion) result.textContent = err.message;
    }
  }

  function clearFilters() {
    kind = '';
    for (const key of ['search', 'theme', 'filter', 'ability']) el(key).value = '';
  }

  function browse(reset = false) {
    const visible = matchingFurniture(items, {
      kind, query:el('search').value, theme:el('theme').value,
      filter:el('filter').value, ability:el('ability').value,
    }, room().favorites);
    current = visible.find(i => i.id === current?.id) || visible[0];
    const list = el('list');
    const scroll = reset ? 0 : list.scrollTop;
    el('count').textContent = visible.length + ' / ' + items.length + ' 件';
    for (const btn of el('kind').children) btn.setAttribute('aria-pressed', String(btn.value === kind));
    list.replaceChildren(...visible.map(item => {
      const button = node('button');
      button.id = 'furniture-card-' + item.id;
      button.setAttribute('aria-pressed', String(item === current));
      button.tabIndex = item === current ? 0 : -1;
      button.title = item.name + ' · ' + (item.theme || '未分主题');
      const art = node('span', null, 'f-art');
      if (item.back) layers(art, item, true);
      else art.textContent = kindNames[item.kind] + '　·　' + item.cols + ' 格';
      if (room().favorites.includes(item.id)) art.append(node('b', '★'));
      button.append(art, node('strong', item.name), node('small',
        kindNames[item.kind] + '　/　' + sourceLabel(item)));
      button.onclick = () => {
        const previous = list.querySelector('[aria-pressed=true]');
        if (previous) {
          previous.setAttribute('aria-pressed', 'false');
          previous.tabIndex = -1;
        }
        current = item;
        button.setAttribute('aria-pressed', 'true');
        button.tabIndex = 0;
        detail();
      };
      return button;
    }));
    list.scrollTop = scroll;
    if (reset) list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block:'nearest' });
    el('empty').hidden = !!current;
    el('detail').hidden = !current;
    if (current) detail();
  }

  function showTags() {
    if (!current) return;
    const { kind, cols, rows, depth, sit, sleep, seats, back, verified } = current;
    const tags = el('tags');
    tags.replaceChildren(tag(sourceLabel(current)), tag(kindNames[kind]), tag([cols, depth, rows].join(' × ') + ' 格'));
    if (sit) tags.append(tag('可坐 · ' + seats + ' 座', 'good'));
    if (sleep) tags.append(tag('建议试躺', 'good'));
    const status = calibrationStatus(current);
    if (back) tags.append(tag(status, verified ? 'good' : status === '待复核' ? 'warn' : ''));
    const clips = live?.available;
    if (clips) {
      if (sit && !clips.includes('sit')) tags.append(tag('当前造型缺坐姿', 'warn'));
      if (sleep && !clips.includes('sleep')) tags.append(tag('当前造型缺睡姿', 'warn'));
    }
  }

  function scopeName() {
    return local() ? petLabel(activePet()) : '全局默认';
  }

  function detail() {
    const item = current;
    const favorite = room().favorites.includes(item.id);
    const prefs = preferences();
    el('star').textContent = favorite ? '★ 已收藏' : '☆ 收藏';
    el('star').setAttribute('aria-pressed', String(favorite));
    el('name').textContent = item.name;
    el('meta').textContent = item.theme || '未分主题';
    el('id').textContent = item.id;
    const builtin = item.source === 'builtin';
    el('back').textContent = builtin ? '自定义底图' : item.back ? '更换底图' : '导入底图';
    el('back').classList.toggle('f-main', !item.back);
    el('front').textContent = item.front ? '更换前层' : '导入前层';
    el('front').hidden = builtin;
    el('front').disabled = el('removal').hidden = !item.back || builtin;
    el('clear-back').textContent = item.hasBuiltin ? '恢复内置图' : '移除整图';
    el('clear-front').hidden = !item.front;
    el('place').disabled = el('try').disabled = !item.back;
    const stage = el('stage');
    stage.replaceChildren();
    if (item.back) layers(stage, item);
    else stage.textContent = '尚未导入底图';
    showTags();
    for (const phase of ['sit', 'sleep']) {
      const button = el('use-' + phase);
      button.disabled = !item.back || !item[phase];
      button.setAttribute('aria-pressed', String(prefs[phase] === item.id));
    }
    el('use-hint').textContent = !item.back ?
      '此件缺少底图，请导入有权使用的图片。前层可遮住扶手、床沿后方的身体。' :
      '选用范围 · ' + scopeName() + (prefs.mode === 'fixed' ? '。设为坐具或睡具将切回随休息出现。' : '。共享布局可在桌面布置中调整。') +
      (builtin ? '导入自定义底图后只使用自定义图层，随时可恢复内置图。' : '');
  }

  function render(next, force = false, selectedId) {
    if (cfg?.activePetId !== next?.activePetId || cfg?.operatorId !== next?.operatorId) {
      trialVersion++;
      trial = live = null;
      el('result').textContent = '';
    }
    cfg = next;
    el('panel').hidden = !cfg?.furnitureDefaults || !api.furniture;
    if (el('panel').hidden) return;
    const active = Furniture.preferences(cfg);
    el('state').textContent = active.enabled ? '已启用' : '已关闭';
    el('state').classList.toggle('f-on', active.enabled);
    el('summary').textContent = petLabel(activePet()) + ' · ' +
      (active.mode === 'fixed' ? '固定在桌面' : '随休息出现') +
      ' · 内置 ' + catalog.filter(i => i.source === 'builtin').length + ' 件' +
      ' · 自定义 ' + catalog.filter(i => i.source === 'custom').length + ' 件 · 摆件 ' + room().placements.length + ' 件';
    if (desk.hidden) return;
    const key = JSON.stringify([cfg.activePetId, cfg.operatorId, cfg.scale, cfg.flipX, cfg.routineDefaults, cfg.routine,
      cfg.furnitureDefaults, cfg.furniture, room(), local(), cfg.pets.map(p => [p.id, p.name, p.operatorId])]);
    if (key === signature && !force) return;
    signature = key;
    const focus = document.activeElement?.id;
    const tuned = new Set(room().tuning.map(entry => entry.id));
    items = catalog.map(raw => ({ ...Furniture.item(raw, room()), tuned: tuned.has(raw.id) }));
    menu(el('pet'), cfg.pets.map((p, i) => [p.id, (i + 1) + ' · ' + petLabel(p).replace(/^当前桌宠 · /, '')]), cfg.activePetId);
    el('scope').options[1].textContent = petLabel(activePet());
    el('fields-enabled').checked = preferences().enabled;
    el('enable-follow').replaceChildren(...follow('enabled', '启用家具'));
    if (page === 'prefs') renderPreferences();
    if (page === 'gallery') browse();
    if (page === 'room') layout.render(selectedId);
    if (page === 'calibration') calibration.render(selectedId);
    if (focus?.startsWith('furniture-')) document.getElementById(focus)?.focus({ preventScroll:true });
    refreshStatus();
  }

  async function navigate(target, item = page === 'gallery' ? current : null) {
    if (page === 'calibration' && target !== page && !await calibration.leave()) return;
    if (target !== page) scene.clear();
    page = target;
    for (const key of Object.keys(tabs)) {
      el(key).hidden = key !== page;
      el('tab-' + key).setAttribute('aria-selected', String(key === page));
      el('tab-' + key).tabIndex = key === page ? 0 : -1;
    }
    el('description').textContent = tabs[page];
    render(cfg, true, item?.back ? item.id : undefined);
    desk.scrollTop = 0;
    el('tab-' + page).focus({ preventScroll:true });
    if (page === 'gallery') el('list').querySelector('[aria-pressed=true]')?.scrollIntoView({ block:'nearest' });
  }

  async function open(pet = false) {
    if (!cfg || el('panel').hidden || el('modal').open) return;
    if (desk.hidden) {
      savedScroll = document.getElementById('main-content').scrollTop;
      shell.hidden = true;
      desk.hidden = false;
      onVisibility(true);
      statusTimer = setInterval(refreshStatus, 2000);
    }
    if (pet) el('scope').value = 'pet';
    await navigate('prefs');
    library('list');
  }

  async function close() {
    if (desk.hidden) return true;
    if (busy || desk.inert || el('modal').open || el('question').open ||
        page === 'calibration' && !await calibration.leave()) return false;
    await queue;
    clearInterval(statusTimer);
    trialVersion++;
    statusVersion++;
    scene.clear();
    desk.hidden = true;
    shell.hidden = false;
    onVisibility(false);
    const main = document.getElementById('main-content');
    main.scrollTop = savedScroll;
    el('open').focus({ preventScroll:true });
    return true;
  }

  el('open').onclick = () => open();
  el('return').onclick = close;
  desk.onkeydown = event => {
    if (event.key !== 'Escape' || el('modal').open || el('question').open) return;
    if (event.target === el('search') && event.target.value) return;
    event.preventDefault();
    close();
  };
  for (const [index, key] of Object.keys(tabs).entries()) {
    const button = el('tab-' + key);
    button.onclick = () => navigate(key);
    button.onkeydown = event => {
      const names = Object.keys(tabs);
      const dest = { ArrowLeft:index - 1, ArrowRight:index + 1, Home:0, End:names.length - 1 }[event.key];
      if (dest == null) return;
      event.preventDefault();
      navigate(names[(dest + names.length) % names.length]);
    };
  }
  el('pet').onchange = async event => {
    const id = event.target.value;
    desk.inert = true;
    try {
      await queue;
      render(await api.selectPet(id));
    } catch (err) {
      write(err.message, true);
      render(cfg, true);
    } finally {
      desk.inert = false;
      el('pet').focus({ preventScroll:true });
    }
  };
  el('scope').onchange = () => { write(''); render(cfg, true); };
  el('fields-enabled').onchange = event => save({ enabled:event.target.checked });
  el('reset').onclick = () => save(local()
    ? Object.fromEntries(Object.keys(Furniture.defaults).map(k => [k, null]))
    : Furniture.defaults);
  for (const mode of ['follow', 'fixed']) el(mode).onclick = () => save({ mode });
  el('manage').onclick = () => navigate(preferences().mode === 'fixed' ? 'room' : 'gallery');
  el('to-fixed').onclick = () => navigate('prefs');
  for (const action of ['sit', 'sleep', 'auto']) el('preview-' + action).onclick = () => preview(action);
  el('refresh').onclick = el('reload').onclick = () => library('list');
  el('folder').onclick = () => {
    if (calibration.dirty()) return write('请先保存或取消本件校准。', true);
    imports.chooser();
  };
  for (const layer of ['back', 'front']) {
    el(layer).onclick = () => imports.pick('import', current.id, layer);
    el('clear-' + layer).onclick = () => library('remove', current.id, layer);
  }
  el('search').oninput = () => browse(true);
  for (const key of ['theme', 'filter', 'ability']) el(key).onchange = () => browse(true);
  for (const btn of el('kind').children) btn.onclick = () => { kind = btn.value; browse(true); };
  el('clear').onclick = el('empty-clear').onclick = () => { clearFilters(); browse(true); };
  el('list').onkeydown = event => {
    const list = event.currentTarget;
    const cards = [...list.children];
    const index = cards.indexOf(event.target);
    if (index < 0) return;
    const row = getComputedStyle(list).gridTemplateColumns.split(' ').length;
    const target = { ArrowRight:index + 1, ArrowLeft:index - 1, ArrowDown:index + row, ArrowUp:index - row,
      Home:0, End:cards.length - 1 }[event.key];
    if (target == null) return;
    event.preventDefault();
    const next = cards[Math.min(cards.length - 1, Math.max(0, target))];
    next.focus();
    next.click();
  };
  el('star').onclick = () => {
    const id = current.id;
    editRoom('favorites', list => list.includes(id) ? list.filter(i => i !== id) : [...list, id]);
  };
  for (const phase of ['sit', 'sleep']) {
    el('use-' + phase).onclick = async () => {
      const { id, name } = current;
      const target = local() && cfg.activePetId;
      const patch = { [phase]:id };
      if (preferences().mode === 'fixed') {
        if (!await question('切回随休息出现？', '选用「' + name + '」将更改' + scopeName() + '的使用方式。保留原桌面布局。', '切换并选用')) return;
        patch.mode = 'follow';
      }
      await save(patch, target);
    };
  }
  el('try').onclick = () => navigate('calibration', current);
  el('place').onclick = () => navigate('room', current);

  window.addEventListener('beforeunload', event => {
    if (!desk.hidden && calibration.dirty()) event.preventDefault();
  });
  window.addEventListener('pagehide', () => {
    clearInterval(statusTimer);
    scene.destroy();
  }, { once:true });
  return Object.assign(render, { open, close, refresh:() => library('list') });
}

if (typeof module !== 'undefined') {
  const { furniturePosition, furnitureRange, furnitureGap } = require('./furnitureLayout');
  module.exports = { matchingFurniture, completeThemes, furnitureChoices, furniturePosition, furnitureRange, furnitureGap,
    sourceLabel, calibrationStatus };
}
