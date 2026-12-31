// Work in fractions of the work area. Round only when displaying percentages.
const FurnitureLayout = (() => {
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

  function furniturePosition(x, width, screenWidth, delta = 0) {
    const edge = Math.min(.5, width / screenWidth / 2);
    return clamp(clamp(x, edge, 1 - edge) + delta, edge, 1 - edge);
  }

  function furnitureRange(width, screenWidth) {
    const min = Math.round(100 * furniturePosition(0, width, screenWidth));
    return { min, max: 100 - min };
  }

  function intervals(rows) {
    return rows.map(({ x, fraction = 0 }) => {
      const center = furniturePosition(x, fraction, 1);
      return { left: center - fraction / 2, right: center + fraction / 2 };
    }).sort((a, b) => a.left - b.left);
  }

  function furnitureGap(rows) {
    let end = 0, best = 0, x = .5;
    for (const { left, right } of [...intervals(rows), { left: 1, right: 1 }]) {
      if (left - end > best) {
        best = left - end;
        x = end + best / 2;
      }
      end = Math.max(end, right);
    }
    return x;
  }

  function overlaps(rows) {
    return intervals(rows).some(({ left }, i, sorted) => i && left < sorted[i - 1].right - 1e-8);
  }

  function create({ el, node, tag, menu, field, layers, editRoom, items, room, displays, status, find }) {
    let key, displayId;
    const screen = el('display'), board = el('board');
    const dimensions = (item, scale, width) => Furniture.dimensions(item, Math.min(scale, width / item.width));
    const screenOf = p => p.display === 'primary' ? displays().find(d => d.primary)?.id : p.display;
    // The catalog and display list arrive after the first settings snapshot.
    const onScreen = (id, rows = room().placements) => rows.filter(p => screenOf(p) === id && find(p.id));
    const measure = (rows, width) => rows.map(p => ({
      x:p.x, fraction: dimensions(find(p.id), p.scale, width).width / width,
    }));
    const label = display => (display.primary ? '主屏 · ' : '') + display.name;
    const edit = (id, change) => editRoom('placements', rows => rows.map(row =>
      row.key === id ? { ...row, ...change(row) } : row));

    function moveOrAdd(id, target, existing = null) {
      const item = find(id);
      const display = displays().find(d => d.id === target);
      if (!display || !item || (!existing && !item.back)) return;
      editRoom('placements', rows => {
        if (!existing && rows.length >= 24) return rows;
        const instance = existing ? rows.find(p => p.key === existing.key) :
          { id, key:crypto.getRandomValues(new Uint32Array(4)).join('-'), scale:1, flip:false };
        if (!instance) return rows;
        const gap = furnitureGap(measure(onScreen(target, rows), display.width));
        const { width } = dimensions(item, instance.scale, display.width);
        key = instance.key;
        displayId = target;
        return [...rows.filter(p => p.key !== key), {
          ...instance, display:target, x:furniturePosition(gap, width, display.width),
        }];
      });
    }

    function live() {
      const info = status();
      const track = board.querySelector('.f-track');
      const here = info?.display === displayId;
      if (track) {
        track.hidden = !here || !info?.track;
        if (!track.hidden) {
          track.style.left = info.track.min * 100 + '%';
          track.style.width = (info.track.max - info.track.min) * 100 + '%';
        }
      }
      const selection = room().placements.find(p => p.key === key);
      if (!selection) return;
      const item = find(selection.id);
      const slot = here && info.slots.find(s => s.key === key);
      const tags = el('occupancy');
      tags.replaceChildren();
      if (item.sit) tags.append(tag(item.seats + ' 座'));
      if (item.sleep) tags.append(tag('可躺'));
      if (!item.back) tags.append(tag('缺底图', 'warn'));
      else if (slot) {
        if (slot.reserved) tags.append(tag('已预约 ' + slot.reserved));
        if (slot.occupied) tags.append(tag(slot.sleeping ? '躺卧独占' : '已占 ' + slot.occupied));
        if (slot.reachable) tags.append(tag(info.key === key ? '使用中' : '可达', 'good'));
        else if (!slot.sleeping) tags.append(tag('不可达', 'warn'));
      }
      el('reason').textContent = !item.back ? '重新导入底图后可继续使用。'
        : !displays().some(d => d.id === displayId) ? '屏幕未连接，摆件可以迁移或撤下。'
        : !here ? '当前桌宠不在此屏。' : slot?.reason || (info.track ? '青色线段表示当前桌宠的巡逻范围。' : '');
    }

    function piece(p, index, item, width) {
      const button = node('button');
      button.id = 'furniture-piece-' + p.key;
      button.title = (index + 1) + ' · ' + item.name;
      button.setAttribute('aria-label', button.title + '，左右方向键调整位置');
      button.setAttribute('aria-pressed', String(p.key === key));
      const size = scale => dimensions(item, scale, width);
      const edge = size(p.scale).width;
      const center = furniturePosition(p.x, edge, width);
      const badge = node('span');
      const update = (x, scale) => {
        const dim = size(scale);
        x = furniturePosition(x, dim.width, width);
        button.style.left = x * 100 + '%';
        button.style.width = dim.width / width * 100 + '%';
        button.style.aspectRatio = dim.width + '/' + dim.height;
        badge.textContent = (index + 1) + ' · ' + Math.round(x * 100) + '%';
      };
      update(center, p.scale);
      layers(button, item);
      if (p.flip) button.className = 'f-flipped';
      if (!item.back) button.classList.add('f-missing');
      button.append(badge);
      board.append(button);
      const choose = () => {
        key = p.key;
        render();
        document.getElementById(button.id)?.focus({ preventScroll:true });
      };
      button.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        key = p.key;
        const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? .05 : .01);
        edit(p.key, row => ({ x:furniturePosition(row.x, size(row.scale).width, width, delta) }));
      };
      button.onclick = event => { if (event.detail === 0) choose(); };
      button.onpointerdown = event => {
        if (event.button !== 0 || !event.isPrimary) return;
        const start = event.clientX;
        let next = center;
        button.setPointerCapture(event.pointerId);
        button.classList.add('f-drag');
        button.onpointermove = move => {
          next = furniturePosition(center + (move.clientX - start) / board.clientWidth, edge, width);
          update(next, p.scale);
        };
        button.onlostpointercapture = () => {
          button.onpointermove = button.onlostpointercapture = null;
          key = p.key;
          if (next !== center) edit(key, () => ({ x:next }));
          else choose();
        };
        button.onpointercancel = () => { next = center; };
      };
      if (p.key !== key) return;
      const adjust = (name, value) => edit(p.key, row => {
        const scale = name === 'scale' ? value : row.scale;
        const x = name === 'x' ? value : furniturePosition(row.x, size(row.scale).width, width);
        return { x:furniturePosition(x, size(scale).width, width), scale };
      });
      field('position', 'x', '水平位置', center, furnitureRange(edge, width), adjust, x => update(x, p.scale));
      field('position', 'scale', '摆件大小', p.scale, { min:50, max:150 }, adjust, scale => update(center, scale));
    }

    function render(preselect) {
      const screens = displays();
      const paths = screens.map(d => [d.id, label(d) + '　' + d.width + ' × ' + d.height]);
      for (const id of new Set(room().placements.map(screenOf))) {
        if (id && !screens.some(d => d.id === id)) paths.push([id, '未连接 · ' + id]);
      }
      if (!paths.some(([id]) => id === displayId)) {
        displayId = status()?.display || screens.find(d => d.primary)?.id || screens[0]?.id;
      }
      menu(screen, paths, displayId);
      const display = screens.find(d => d.id === displayId);
      const area = display?.width || 1920;
      const rows = onScreen(displayId);
      const selected = rows.find(p => p.key === key) || rows[0];
      key = selected?.key;
      const total = room().placements.length;
      el('total').textContent = '共 ' + total + ' / 24 件';
      const ready = items().filter(item => item.back);
      menu(el('new'), ready.length ? ready.map(i => [i.id, i.name]) : [['', '请先导入原图']], preselect || el('new').value);
      el('new').disabled = !ready.length;
      el('add').disabled = !ready.length || !display || total >= 24;
      el('add').textContent = total >= 24 ? '已摆满 24 件' : '＋ 加到此屏';
      el('screen-name').textContent = (display ? label(display) : '未连接') + '　·　' + rows.length + ' 件';
      el('screen-size').textContent = display ? display.width + ' × ' + display.height : 'OFFLINE';
      const overlap = overlaps(measure(rows, area));
      el('warning').textContent = overlap ? '摆件可能重叠。可在「当前摆件」中选择被遮挡的家具。' :
        '底边刻度间距为 5%。在此处添加、迁移或调整摆件不会改变桌宠偏好。';
      el('warning').classList.toggle('f-warn', overlap);
      board.replaceChildren(node('i', null, 'f-track'));
      el('position').replaceChildren();
      el('instance').hidden = !selected;
      if (!selected) {
        board.append(node('p', ready.length ? '在下方选择家具，添加到此屏' : '导入原图后，即可布置桌面'));
        return;
      }
      menu(el('key'), rows.map((p, index) => {
        const item = find(p.id);
        return [p.key, (index + 1) + ' · ' + item.name + (item.back ? '' : '（待导入）')];
      }), key);
      rows.forEach((p, i) => piece(p, i, find(p.id), area));
      el('flip').setAttribute('aria-pressed', String(selected.flip));
      const targets = screens.filter(d => d.id !== displayId).map(d => [d.id, label(d)]);
      el('transfer').hidden = !targets.length;
      menu(el('destination'), targets, el('destination').value);
      el('move').onclick = () => moveOrAdd(selected.id, el('destination').value, selected);
      live();
    }

    el('add').onclick = () => moveOrAdd(el('new').value, displayId);
    el('flip').onclick = () => edit(key, p => ({ flip:!p.flip }));
    el('remove').onclick = () => {
      const selected = key;
      editRoom('placements', rows => rows.filter(p => p.key !== selected));
    };
    screen.onchange = () => { displayId = screen.value; render(); };
    el('key').onchange = () => { key = el('key').value; render(); };
    return { render, live };
  }

  return { create, furniturePosition, furnitureRange, furnitureGap, overlaps };
})();
if (typeof module !== 'undefined') module.exports = FurnitureLayout;
