// Files stay in the main process. The settings window only submits keys scoped
// to this review token. A front can depend on a newly selected replacement.
const FurnitureImport = (() => {
  function select(rows, keys, row, checked) {
    if (checked && !row.error) {
      for (const other of rows) {
        if (other.id === row.id && other.layer === row.layer) keys.delete(other.key);
      }
      keys.add(row.key);
    } else keys.delete(row.key);
  }

  // Stable keys outlive a retry token. Keep the user's earlier decisions for
  // unchanged valid rows, including deliberately skipped replacements.
  function selection(rows, previous, checked) {
    const old = new Map(previous?.rows.map(r => [r.key, r]));
    return new Set(rows.filter(row => {
      if (row.error) return false;
      const before = old.get(row.key);
      if (!before || before.error) return row.selected;
      if (!before.duplicate && row.duplicate || !before.removeFront && row.removeFront) return false;
      return checked.has(row.key);
    }).map(row => row.key));
  }

  function conflicts(rows, keys) {
    const backs = new Map(rows.filter(r => r.layer === 'back' && keys.has(r.key) && !r.error).map(r => [r.id, r]));
    const errors = new Map();
    for (const row of rows) {
      if (row.error) errors.set(row.key, row.error);
      else if (row.layer === 'front') {
        const back = backs.get(row.id) || row.back;
        if (!back) errors.set(row.key, '请先选择对应底图');
        else if (row.w !== back.w || row.h !== back.h) errors.set(row.key, '与选中底图的尺寸不符');
      }
    }
    return errors;
  }

  function create({ el, node, tag, menu, items, find, library, choice }) {
    const modal = el('modal');
    const size = row => row.w + ' × ' + row.h;
    const layerName = layer => layer === 'front' ? '前层' : '底图';
    let review, retrySource, checked;

    function button(label, click, className) {
      const b = node('button', label, className);
      b.onclick = click;
      return b;
    }

    function show(title) {
      const heading = node('h2', '导入检查');
      heading.id = 'furniture-modal-title';
      const header = node('div', null, 'f-line');
      header.append(heading, tag(title));
      modal.replaceChildren(header);
      modal.scrollTop = 0;
      if (!modal.open) modal.showModal();
    }

    async function cancel() {
      if (modal.getAttribute('aria-busy') === 'true') return;
      if (review) await library('cancel', review.token);
      // An expired main-process session must not trap the user in this dialog.
      review = checked = null;
      if (modal.open) modal.close();
    }

    modal.oncancel = event => { event.preventDefault(); cancel(); };

    function pick(action, ...args) {
      retrySource = [action, ...args];
      library(action, ...args);
    }

    function chooser() {
      show('本地图库');
      const item = choice();
      const actions = node('div', null, 'f-actions');
      actions.append(button('取消', cancel), button('批量导入文件夹', () => pick('folder'), 'f-main'));
      modal.append(node('p', '请导入有权使用的静态 PNG 或 WebP。单张最多 8 MiB，宽高各不超过 4,096 像素，总像素不超过 8,388,608。'));
      if (item) {
        const single = node('div', null, 'f-actions');
        const builtin = item.source === 'builtin';
        single.append(button(builtin ? '自定义底图' : '选择底图', () => pick('import', item.id, 'back')));
        if (!builtin) {
          const front = button('选择前层', () => pick('import', item.id, 'front'));
          front.disabled = !item.back;
          single.append(front);
        }
        modal.append(node('strong', '单件 · ' + item.name), node('p', builtin ?
          '文件名不限。自定义底图只搭配同尺寸的自定义前层，内置图随时可以恢复。' :
          '文件名不限。前层用于遮挡扶手或床沿，尺寸须与底图完全相同。'), single);
      }
      modal.append(node('strong', '批量 · 只匹配文件夹第一层'),
        node('p', '按游戏 ID 命名，底图用 ID.png 或 ID.back.png，前层用 ID.front.png。也支持 .webp。', 'f-callout'), actions);
    }

    function manual(row, target) {
      const form = node('div', null, 'f-bind');
      const id = node('select'), layer = node('select');
      id.setAttribute('aria-label', '手动绑定家具');
      layer.setAttribute('aria-label', '手动选择图层');
      menu(id, items().map(i => [i.id, i.name + ' · ' + i.id]), choice()?.id);
      menu(layer, [['back', '底图'], ['front', '前层']], row.layer);
      form.append(id, layer, button('绑定并复查', () => library('bind', review.token, {
        key:row.key, id:id.value, layer:layer.value,
      })));
      target.append(form);
      id.focus();
    }

    function result(next, message, action) {
      const keys = next && selection(next.rows, ['bind', 'retry'].includes(action) && review || null, checked);
      checked = keys;
      review = next;
      if (!review) {
        if (modal.open) modal.close();
        return;
      }
      const { token, rows } = review;
      show(rows.length + ' 个文件');
      const controls = new Map();
      const list = node('div', null, 'f-report');
      const confirm = button('', () => library('confirm', token, [...keys]), 'f-main');
      const actions = node('div', null, 'f-actions');
      const retry = button('重试失败项', () => library('retry', token));
      const again = button('重新选择', async () => {
        await cancel();
        if (!modal.open && retrySource) pick(...retrySource);
      });
      actions.append(button('取消', cancel), again, retry, confirm);
      const note = node('p', null, 'f-callout');
      const update = () => {
        const errors = conflicts(rows, keys);
        for (const row of rows) {
          const { input, detail, builtin } = controls.get(row.key);
          input.disabled = errors.has(row.key);
          if (input.disabled) keys.delete(row.key);
          input.checked = keys.has(row.key);
          detail.textContent = [errors.get(row.key),
            builtin && row.layer === 'back' && !row.error && '此件将改用自定义图层，可随时恢复内置图',
            builtin && row.layer === 'front' && errors.has(row.key) && '前层须搭配自定义底图',
            row.duplicate && '同层重名，请选一项',
            row.removeFront && '勾选将移除原前层副本（' + size(row.removeFront) + '）',
            row.warning].filter(Boolean).join(' · ');
        }
        confirm.textContent = '确认导入 ' + keys.size + ' 张';
        confirm.disabled = !keys.size;
        retry.hidden = !errors.size;
        note.textContent = '已选 ' + keys.size + ' 张，跳过 ' + (rows.length - keys.size) +
          ' 张。仅更新本地副本，替换后请复核坐卧点。';
      };
      for (const row of rows) {
        const entry = node('div', null, 'f-import-row');
        const input = node('input');
        input.type = 'checkbox';
        input.onchange = () => { select(rows, keys, row, input.checked); update(); };
        const label = node('label');
        const item = find(row.id);
        const builtin = item?.source === 'builtin';
        const actionLabel = builtin && row.layer === 'back' ? '自定义底图' : (row.old ? '替换' : '新增') + layerName(row.layer);
        label.append(input, node('code', row.file),
          row.error ? tag('跳过', 'warn') : tag(actionLabel, row.old ? '' : 'good'));
        const text = [item?.name, row.w && ((row.old ? size(row.old) + ' → ' : '') + size(row) + ' px')].filter(Boolean);
        const detail = node('p', '', 'f-warn');
        entry.append(label, node('p', text.join('　')), detail);
        if (!row.id && /\.(png|webp)$/i.test(row.file)) {
          const bind = button('手动绑定', () => { bind.remove(); manual(row, entry); }, 'f-link');
          entry.append(bind);
        }
        controls.set(row.key, { input, detail, builtin });
        list.append(entry);
      }
      update();
      if (message) modal.append(node('p', message));
      modal.append(list, note, actions);
      actions.firstChild.focus({ preventScroll:true });
    }

    function busy(value) {
      modal.setAttribute('aria-busy', String(value));
      for (const child of modal.children) child.inert = value;
    }
    function error(message) {
      if (!modal.open) return;
      modal.querySelector('[role=alert]')?.remove();
      const p = node('p', message, 'f-warn');
      p.setAttribute('role', 'alert');
      modal.append(p);
    }
    return { chooser, pick, result, busy, error };
  }
  return { create, conflicts, select, selection };
})();

if (typeof module !== 'undefined') module.exports = FurnitureImport;
