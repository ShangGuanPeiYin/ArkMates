// A draft is local to the preview. Sliders, keyboard edits and pointer drags
// converge here, never entering the ordinary auto-save queue until Save.
const FurnitureCalibration = (() => {
  const keys = ['sit', 'sleep', 'width', 'seats', 'seat', 'bed', 'pillow'];
  const values = item => Object.fromEntries(keys.map(key => [key, item[key]]));
  const suggested = (item, profile) => values({ ...profile(item), ...item.suggestions });
  const changed = (source, draft) => !!draft && keys.some(key => draft[key] !== source[key]);

  function create({ el, menu, field, find, items, config, scene, question, editRoom, gallery, write, calibrationStatus }) {
    let source, draft, phase = 'sit', flip = false, operator, saving = false;
    const dirty = () => changed(source, draft);

    function select(item) {
      source = item;
      draft = item && values(item);
      if (item && !item[phase]) phase = item.sit || !item.sleep ? 'sit' : 'sleep';
      el('pair').checked = false;
    }

    async function leave() {
      if (saving) return false;
      if (dirty() && !await question('放弃未保存的校准？', '「' + source.name + '」的修改只保存在当前预览中。', '放弃修改')) {
        return false;
      }
      select(null);
      return true;
    }

    async function outfits(id) {
      operator = id;
      const field = el('outfit');
      menu(field, [[id || '', '当前造型']], id);
      if (!id) return;
      try {
        const group = await window.arkPet.getOperatorGroup(id);
        if (id !== operator || !group?.skins?.length) return;
        const local = group.skins.filter(s => s.id === id || s.downloaded && !s.unavailable);
        if (!local.some(s => s.id === id)) return;
        menu(field, local.map(s => [s.id, group.name + ' · ' + s.skinLabel]), id);
      } catch (err) { write(err.message, true); }
    }

    function draw() {
      const enabled = draft?.[phase];
      const pair = draft?.sit && draft.seats === 2 && phase === 'sit';
      el('fit-name').textContent = source?.name || '尚无可试用的家具';
      el('untune').textContent = source?.source === 'builtin' ? '恢复内置建议值' : '恢复建议值';
      el('fit-sit').disabled = !draft?.sit;
      el('fit-sleep').disabled = !draft?.sleep;
      el('fit-flip').disabled = el('untune').disabled = el('save').disabled = !draft || saving;
      el('discard').disabled = !dirty() || saving;
      el('top').disabled = !source?.front;
      el('debug').disabled = !enabled;
      el('pair').disabled = !pair;
      el('fit-sit').setAttribute('aria-pressed', String(!!enabled && phase === 'sit'));
      el('fit-sleep').setAttribute('aria-pressed', String(!!enabled && phase === 'sleep'));
      el('fit-flip').setAttribute('aria-pressed', String(flip));
      el('draft').textContent = !source ? '请先到家具图鉴导入底图。' :
        (dirty() ? '修改尚未保存' : calibrationStatus(source)) + ' · 保存后所有桌宠共用本件参数。';
      el('fit-status').textContent = !enabled ? '在右侧允许坐下或躺卧后可调整接触点。' :
        !el('debug').checked ? '已隐藏接触点' : phase === 'sleep' ? '拖动黄点调整枕心与床面高度' : '上下拖动黄点调整座面高度';
      const host = el('fit');
      if (!source || !enabled) {
        scene.clear();
        host.textContent = source ? '此家具没有启用坐卧动作' : '导入家具后，可以在这里试坐、试躺';
        return;
      }
      scene.show(host, {
        cfg: { ...config(), operatorId:el('outfit').value || operator },
        item: { ...source, ...draft }, phase, flip,
        pair:pair && el('pair').checked, debug:el('debug').checked, front:el('top').checked,
        onAdjust(patch) {
          Object.assign(draft, patch);
          controls();
        },
      });
    }

    function controls() {
      el('tuning').replaceChildren();
      if (draft) {
        const adjust = (key, value) => {
          draft[key] = value;
          if (!draft[phase]) phase = draft.sleep ? 'sleep' : 'sit';
          controls();
        };
        const add = (key, title, spec) => field('tuning', key, title, draft[key], spec, adjust,
          value => { draft[key] = value; draw(); });
        add('width', '基准宽度', { min:80, max:380, px:true });
        add('sit', '允许坐下');
        if (draft.sit) {
          const center = Math.round((source.center ?? .5) * 1000) / 10;
          add('seats', '座位数', [[1, '单座 · ' + center + '%'], [2, '双座 · 28% / 72%']]);
          if (phase === 'sit') add('seat', '座面距顶部', { min:0, max:100 });
        }
        add('sleep', '允许躺卧');
        if (draft.sleep && phase === 'sleep') {
          add('bed', '床面距顶部', { min:0, max:100 });
          add('pillow', '枕心距左侧', { min:10, max:90 });
        }
      }
      draw();
    }

    function render(id) {
      const ready = items().filter(i => i.back);
      const next = find(id || source?.id);
      const item = next?.back ? next : ready[0];
      if (item?.id !== source?.id) select(item);
      else if (item && !dirty()) { source = item; draft = values(item); }
      const options = ready.map(i => [i.id, i.name + (i.source === 'builtin' ? ' · 内置' : ' · 自定义')]);
      menu(el('fit-item'), options.length ? options : [['', '未导入']], source?.id);
      el('fit-item').disabled = !item;
      if (operator !== config().operatorId) outfits(config().operatorId);
      controls();
    }

    el('fit-item').onchange = async event => {
      const id = event.target.value;
      if (await leave()) render(id);
      else event.target.value = source?.id || '';
    };
    for (const key of ['debug', 'top', 'pair', 'outfit']) el(key).onchange = draw;
    for (const key of ['sit', 'sleep']) el('fit-' + key).onclick = () => { phase = key; controls(); };
    el('fit-flip').onclick = () => { flip = !flip; draw(); };
    el('untune').onclick = () => {
      draft = suggested(source, Furniture.profile);
      if (!draft[phase]) phase = 'sit';
      controls();
    };
    el('discard').onclick = () => { select(source); controls(); };
    el('save').onclick = async () => {
      if (!draft || saving) return;
      const id = source.id;
      const entry = { id, ...draft, verified:true };
      saving = true;
      el('calibration').inert = true;
      el('save').disabled = true;
      const saved = await editRoom('tuning', rows => [...rows.filter(row => row.id !== id), entry]);
      saving = false;
      el('calibration').inert = false;
      if (!saved) return controls();
      select(null);
      gallery(id);
    };
    return { render, leave, dirty, current:() => source };
  }
  return { create, values, changed, suggested };
})();

if (typeof module !== 'undefined') module.exports = FurnitureCalibration;
