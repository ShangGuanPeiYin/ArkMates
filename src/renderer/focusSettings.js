function setupFocusSettings(beforeOpen) {
  const root = document.getElementById('focus-guard');
  if (!root || !window.arkPet?.focusGuard) return;
  const api = window.arkPet;
  let state = null;

  root.innerHTML = `
    <h2 class="panel-title">
      <span>🎯 专注督导与干员信赖养成</span>
      <span class="focus-head-badge" data-part="trust-badge">🧡 信赖 0%</span>
    </h2>
    <label class="toggle-row">
      <span class="toggle-copy">
        <span class="toggle-title">启用分心网站 / 程序抓包督导</span>
        <span class="toggle-sub">默认关闭（按需开启）。命中拦截关键词或程序进程时，桌面干员立即跳出并以原版语音提醒</span>
      </span>
      <span class="switch">
        <input type="checkbox" data-key="enabled" />
        <span class="slider" aria-hidden="true"></span>
      </span>
    </label>

    <div class="focus-body" data-part="body">
      <div class="focus-trust-card">
        <div class="focus-trust-top">
          <strong data-part="op-title">当前助理干员</strong>
          <span class="focus-trust-val" data-part="trust-text">0% / 200%</span>
        </div>
        <div class="focus-bar-track" aria-hidden="true">
          <div class="focus-bar-fill" data-part="trust-bar" style="width:0%"></div>
        </div>
        <div class="focus-stats-row">
          <span data-part="stat-today">今日克制 0 次 · 专注 0 分钟</span>
          <span data-part="stat-total">累计克制 0 次 · 累计番茄钟 0 轮</span>
        </div>
      </div>

      <div class="focus-pass-banner focus-break-banner" data-part="break-banner" hidden>
        <span data-part="break-text">☕ 自动休息倒计时中…</span>
        <button type="button" class="btn-ghost btn-sm" data-act="cancel-break">提前结束休息</button>
      </div>

      <div class="focus-pass-banner" data-part="pass-banner" hidden>
        <span data-part="pass-text">限时放行倒计时中…</span>
        <button type="button" class="btn-ghost btn-sm" data-act="cancel-pass">立即结束放行</button>
      </div>

      <div class="focus-todo-section">
        <div class="focus-todo-head">
          <span class="toggle-title">📋 今日正事待办（完成一条 <span data-part="todo-gain-label">+3%</span> 信赖，抓包时自动点名第一条未完成项）</span>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer">
            <input type="checkbox" data-key="showTodosOnPet" />
            <span>挂在桌面干员头顶</span>
          </label>
        </div>
        <div class="focus-kw-add">
          <input class="field-input" data-part="todo-input" maxlength="60" placeholder="输入今日正事待办，例如：准备答辩、背 50 个单词…" />
          <button type="button" class="btn-primary btn-sm" data-act="add-todo">＋ 添加待办</button>
          <button type="button" class="btn-ghost btn-sm" data-act="clear-done-todos" data-part="todo-clear-btn" hidden>清理已完成</button>
        </div>
        <ul class="focus-todo-items" data-part="todo-settings-list"></ul>
      </div>

      <div class="focus-subbox">
        <div class="focus-subbox-title">🛡️ 分心拦截规则（窗口标题 + 程序进程）</div>
        <div>
          <div class="toggle-title">窗口标题关键词匹配（浏览器网页与桌面软件窗口标题均适用，点击标签移除）</div>
          <div class="focus-kw-list" data-part="kw-list"></div>
          <div class="focus-presets" data-part="kw-presets" aria-label="常见网页预设"></div>
          <div class="focus-kw-add" style="margin-top:6px">
            <input class="field-input" data-part="kw-input" maxlength="40" placeholder="输入窗口标题关键词，如：终末地、微博、抖音…" />
            <button type="button" class="btn-ghost btn-sm" data-act="add-kw">＋ 添加关键词</button>
          </div>
        </div>

        <div>
          <div class="toggle-title">程序 / 进程名拦截（如本地游戏、客户端、模拟器，忽略大小写与 .exe）</div>
          <div class="focus-kw-list" data-part="proc-list"></div>
          <div class="focus-presets" data-part="proc-presets" aria-label="常见程序预设"></div>
          <div class="focus-kw-add" style="margin-top:6px">
            <input class="field-input" data-part="proc-input" maxlength="64" placeholder="输入进程名，如：Endfield.exe、Arknights.exe…" />
            <button type="button" class="btn-ghost btn-sm" data-act="add-proc">＋ 添加程序</button>
            <button type="button" class="btn-ghost btn-sm" data-act="pick-proc">📋 选择当前运行程序</button>
          </div>
          <div class="focus-app-picker" data-part="app-picker" hidden>
            <div class="focus-app-picker-head">
              <span>当前打开的窗口进程（点击即可添加 / 移除）</span>
              <div>
                <button type="button" class="btn-ghost btn-sm" data-act="refresh-apps">刷新</button>
                <button type="button" class="btn-ghost btn-sm" data-act="close-apps">收起</button>
              </div>
            </div>
            <div class="focus-app-picker-list" data-part="app-picker-list"></div>
          </div>
        </div>

        <div class="toggle-grid">
          <label class="toggle-row">
            <span class="toggle-copy">
              <span class="toggle-title">同时检测后台可见窗口</span>
              <span class="toggle-sub">开启后即使分心网页/程序不在最前台，只要未最小化也会触发提醒</span>
            </span>
            <span class="switch">
              <input type="checkbox" data-key="checkBackground" />
              <span class="slider" aria-hidden="true"></span>
            </span>
          </label>

          <label class="toggle-row">
            <span class="toggle-copy">
              <span class="toggle-title">点击「听你的，不看了」时自动关闭该标签页</span>
              <span class="toggle-sub">对浏览器自动发送 Ctrl+W 关闭当前分心页，对桌面程序自动最小化</span>
            </span>
            <span class="switch">
              <input type="checkbox" data-key="closeOnResist" />
              <span class="slider" aria-hidden="true"></span>
            </span>
          </label>
        </div>

        <div class="focus-grid">
          <label>
            <span>默认限时放行（分钟）</span>
            <input type="number" class="num-input" min="1" max="120" data-key="allowMinutes" />
          </label>
          <label>
            <span>未关闭时再次提醒间隔（秒）</span>
            <input type="number" class="num-input" min="5" max="300" data-key="recheckSec" />
          </label>
        </div>
      </div>

      <div class="toggle-grid">
        <label class="toggle-row">
          <span class="toggle-copy">
            <span class="toggle-title">番茄钟完成后自动进入休息时间</span>
            <span class="toggle-sub">休息期间自动暂停抓包督导，干员头顶显示休息倒计时</span>
          </span>
          <span class="switch">
            <input type="checkbox" data-key="breakEnabled" />
            <span class="slider" aria-hidden="true"></span>
          </span>
        </label>

        <label class="toggle-row">
          <span class="toggle-copy">
            <span class="toggle-title">使用干员自带原版语音提醒与信赖鼓励</span>
            <span class="toggle-sub">实际播哪条音轨就同步显示对应官方台词，确保词音一致</span>
          </span>
          <span class="switch">
            <input type="checkbox" data-key="voiceEnabled" />
            <span class="slider" aria-hidden="true"></span>
          </span>
        </label>
      </div>

      <div class="focus-grid">
        <label>
          <span>番茄钟后自动休息（分钟）</span>
          <input type="number" class="num-input" min="1" max="60" data-key="breakMinutes" />
        </label>
      </div>

      <div>
        <div class="toggle-title">干员原版督导与信赖语音图鉴（40% / 100% / 200% 信赖逐步解锁，点击让桌面干员亲口试听）</div>
        <div class="focus-voices" data-part="voice-list"></div>
      </div>

      <div class="focus-actions-bar">
        <button type="button" class="btn-primary" data-act="test-catch">⚡ 立即测试干员抓包提醒</button>
        <span class="focus-info" role="status" data-part="info"></span>
      </div>
    </div>
  `;

  const find = q => root.querySelector(q);
  const kwInput = find('[data-part="kw-input"]');
  const procInput = find('[data-part="proc-input"]');
  const todoInput = find('[data-part="todo-input"]');
  const todoSettingsList = find('[data-part="todo-settings-list"]');
  const todoClearBtn = find('[data-part="todo-clear-btn"]');
  const todoGainLabel = find('[data-part="todo-gain-label"]');
  const appPicker = find('[data-part="app-picker"]');
  const appPickerList = find('[data-part="app-picker-list"]');
  const infoEl = find('[data-part="info"]');
  let infoTimer = null;
  let runningApps = [];

  function renderAppPicker() {
    if (!appPicker || !appPickerList) return;
    const current = state?.c?.processes || [];
    if (!runningApps.length) {
      const span = document.createElement('span');
      span.className = 'muted';
      span.style.fontSize = '12px';
      span.textContent = '未检测到其他可选择的窗口进程（可先打开目标游戏或软件再点刷新）';
      appPickerList.replaceChildren(span);
      return;
    }
    appPickerList.replaceChildren(
      ...runningApps.map(app => {
        const active = current.some(item => cleanProc(item) === cleanProc(app.processName));
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'focus-app-item' + (active ? ' active' : '');
        btn.dataset.toggleProc = app.processName;

        const nameEl = document.createElement('span');
        nameEl.className = 'focus-app-name';
        nameEl.textContent = (active ? '✓ ' : '+ ') + app.processName;

        const titleEl = document.createElement('span');
        titleEl.className = 'focus-app-title';
        titleEl.textContent = app.title || '（无标题）';
        titleEl.title = app.title || '';

        btn.append(nameEl, titleEl);
        return btn;
      }),
    );
  }

  async function refreshAppPicker() {
    appPicker.hidden = false;
    const res = await run('list-apps');
    if (Array.isArray(res?.runningApps)) {
      runningApps = res.runningApps;
      renderAppPicker();
    }
  }

  function flash(msg) {
    clearTimeout(infoTimer);
    infoEl.textContent = msg || '';
    if (msg) infoTimer = setTimeout(() => { infoEl.textContent = ''; }, 4000);
  }

  function cleanProc(val) {
    return String(val || '').trim().replace(/\.exe$/i, '').toLowerCase();
  }

  function formatCountdown(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function renderChips(container, list, removeAttr, emptyText) {
    if (!list.length) {
      const span = document.createElement('span');
      span.className = 'muted';
      span.style.fontSize = '12px';
      span.textContent = emptyText;
      container.replaceChildren(span);
      return;
    }
    container.replaceChildren(
      ...list.map(item => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'focus-kw-chip';
        btn.dataset[removeAttr] = item;
        btn.title = '点击移除：' + item;
        btn.textContent = item + ' ×';
        return btn;
      }),
    );
  }

  function renderPresets(container, presets, currentList, toggleAttr, matchFn) {
    if (!Array.isArray(presets)) return;
    container.replaceChildren(
      ...presets.map(p => {
        const active = currentList.some(item => matchFn(item, p.key));
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'focus-preset-btn' + (active ? ' active' : '');
        btn.dataset[toggleAttr] = p.key;
        btn.textContent = (active ? '✓ ' : '+ ') + p.label;
        return btn;
      }),
    );
  }

  function render(v) {
    if (!v || !v.c) return;
    const { c, operator, pass, break: brk, presets, daily, totals, voices } = v;
    find('[data-part="trust-badge"]').textContent = `🧡 ${operator.name} · 信赖 ${operator.trust}%`;
    find('[data-part="op-title"]').textContent = `${operator.name} · 专注信赖度`;
    find('[data-part="trust-text"]').textContent = `${operator.trust}% / ${operator.maxTrust}%`;
    find('[data-part="trust-bar"]').style.width = `${Math.min(100, (operator.trust / operator.maxTrust) * 100).toFixed(1)}%`;
    find('[data-part="stat-today"]').textContent =
      `今日成功克制 ${daily.resists} 次 · 今日专注 ${daily.focusMinutes} 分钟（${daily.pomodoros} 轮）`;
    find('[data-part="stat-total"]').textContent =
      `累计克制 ${totals.resists} 次 · 累计专注 ${totals.focusMinutes} 分钟`;

    for (const el of root.querySelectorAll('[data-key]')) {
      const k = el.dataset.key;
      if (el.type === 'checkbox') el.checked = Boolean(c[k]);
      else if (document.activeElement !== el) el.value = c[k];
    }

    const breakBanner = find('[data-part="break-banner"]');
    breakBanner.hidden = !brk?.active;
    if (brk?.active) {
      find('[data-part="break-text"]').textContent =
        `☕ 正在自动休息（暂停抓包）：剩余 ${formatCountdown(brk.remainingSec)}`;
    }

    const passBanner = find('[data-part="pass-banner"]');
    passBanner.hidden = !pass?.active;
    if (pass?.active) {
      find('[data-part="pass-text"]').textContent =
        `⏳ 正在限时放行「${pass.keyword || '网页'}」：剩余 ${formatCountdown(pass.remainingSec)}`;
    }

    const kwList = c.keywords || [];
    if (!state || JSON.stringify(state.c.keywords) !== JSON.stringify(kwList)) {
      renderChips(find('[data-part="kw-list"]'), kwList, 'removeKw', '暂未设置关键词（可点下方预设一键添加）');
      renderPresets(find('[data-part="kw-presets"]'), presets?.keywords, kwList, 'toggleKw',
        (a, b) => a.toLowerCase() === b.toLowerCase());
    }

    const procList = c.processes || [];
    if (!state || JSON.stringify(state.c.processes) !== JSON.stringify(procList)) {
      renderChips(find('[data-part="proc-list"]'), procList, 'removeProc', '暂未设置拦截程序（可点下方预设或选择当前运行程序）');
      renderPresets(find('[data-part="proc-presets"]'), presets?.processes, procList, 'toggleProc',
        (a, b) => cleanProc(a) === cleanProc(b));
      if (!appPicker.hidden) renderAppPicker();
    }

    const todos = Array.isArray(v.todos) ? v.todos : [];
    if (todoGainLabel) todoGainLabel.textContent = `+${c.todoTrustGain || 3}%`;
    if (todoClearBtn) todoClearBtn.hidden = !todos.some(item => item.done);
    if (todoSettingsList && (!state || JSON.stringify(state.todos) !== JSON.stringify(todos))) {
      if (!todos.length) {
        const li = document.createElement('li');
        li.className = 'muted';
        li.style.fontSize = '12px';
        li.textContent = '暂无待办任务（添加后会自动挂在桌面干员头顶，随时勾选加信赖）';
        todoSettingsList.replaceChildren(li);
      } else {
        todoSettingsList.replaceChildren(
          ...todos.map(item => {
            const li = document.createElement('li');
            li.className = 'focus-todo-row';
            const checkBtn = document.createElement('button');
            checkBtn.type = 'button';
            checkBtn.className = 'focus-todo-check' + (item.done ? ' done' : '');
            checkBtn.dataset.toggleTodo = item.id;
            const box = document.createElement('span');
            box.textContent = item.done ? '☑' : '☐';
            const text = document.createElement('span');
            text.className = 'focus-todo-text';
            text.textContent = item.text;
            text.title = item.text;
            checkBtn.append(box, text);

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn-ghost btn-sm';
            delBtn.dataset.removeTodo = item.id;
            delBtn.title = '删除此待办';
            delBtn.textContent = '删除';

            li.append(checkBtn, delBtn);
            return li;
          }),
        );
      }
    }

    if (!state || state.operator.baseId !== operator.baseId || state.operator.trust !== operator.trust) {
      find('[data-part="voice-list"]').replaceChildren(
        ...(voices || []).map(item => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'focus-voice-btn' + (item.unlocked ? '' : ' locked');
          btn.dataset.voiceKey = item.key;
          btn.title = item.text;
          btn.textContent = (item.unlocked ? '🔊 ' : '🔒 ') + item.label;
          return btn;
        }),
      );
    }
    state = v;
  }

  async function run(action, value) {
    try {
      const v = await api.focusGuard(action, value);
      if (v) render(v);
      if (v?.error) flash(v.error);
      return v;
    } catch (err) {
      flash('操作失败：' + (err.message || err));
      return null;
    }
  }

  root.addEventListener('change', e => {
    const el = e.target;
    const k = el.dataset.key;
    if (!k) return;
    if (el.type === 'number') {
      const num = Number(el.value);
      if (!Number.isFinite(num) || num < 1) {
        el.value = state?.c?.[k] ?? 5;
        return;
      }
      run('config', { [k]: Math.round(num) });
    } else if (el.type === 'checkbox') {
      run('config', { [k]: el.checked });
    }
  });

  function addKeyword() {
    const kw = kwInput.value.trim();
    if (!kw || !state) return;
    if (state.c.keywords.some(x => x.toLowerCase() === kw.toLowerCase())) {
      flash('该关键词已在拦截列表中');
      return;
    }
    kwInput.value = '';
    run('config', { keywords: [...state.c.keywords, kw] }).then(() => flash('已添加拦截词：' + kw));
  }

  function addProcess() {
    const proc = procInput.value.trim();
    if (!proc || !state) return;
    if ((state.c.processes || []).some(x => cleanProc(x) === cleanProc(proc))) {
      flash('该程序已在拦截列表中');
      return;
    }
    procInput.value = '';
    run('config', { processes: [...(state.c.processes || []), proc] }).then(() => flash('已添加拦截程序：' + proc));
  }

  function addTodo() {
    const text = todoInput?.value.trim() || '';
    if (!text) return;
    todoInput.value = '';
    run('add-todo', text).then(v => { if (v && !v.error) flash('已添加今日待办并同步到干员头顶'); });
  }

  todoInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addTodo(); }
  });
  kwInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addKeyword(); }
  });
  procInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addProcess(); }
  });

  root.addEventListener('click', e => {
    const target = e.target.closest('button');
    if (!target) return;
    const { act, removeKw, toggleKw, removeProc, toggleProc, toggleTodo, removeTodo, voiceKey } = target.dataset;
    if (toggleTodo) {
      run('toggle-todo', toggleTodo);
    } else if (removeTodo) {
      run('remove-todo', removeTodo);
    } else if (removeKw && state) {
      run('config', { keywords: state.c.keywords.filter(x => x !== removeKw) });
    } else if (toggleKw && state) {
      const exists = state.c.keywords.some(x => x.toLowerCase() === toggleKw.toLowerCase());
      const next = exists
        ? state.c.keywords.filter(x => x.toLowerCase() !== toggleKw.toLowerCase())
        : [...state.c.keywords, toggleKw];
      run('config', { keywords: next });
    } else if (removeProc && state) {
      run('config', { processes: (state.c.processes || []).filter(x => x !== removeProc) });
    } else if (toggleProc && state) {
      const list = state.c.processes || [];
      const exists = list.some(x => cleanProc(x) === cleanProc(toggleProc));
      const next = exists
        ? list.filter(x => cleanProc(x) !== cleanProc(toggleProc))
        : [...list, toggleProc];
      run('config', { processes: next });
    } else if (voiceKey) {
      run('preview-voice', voiceKey);
    } else if (act === 'add-kw') {
      addKeyword();
    } else if (act === 'add-todo') {
      addTodo();
    } else if (act === 'clear-done-todos') {
      run('clear-done-todos').then(() => flash('已清理完成的待办'));
    } else if (act === 'add-proc') {
      addProcess();
    } else if (act === 'pick-proc') {
      if (appPicker.hidden) refreshAppPicker();
      else appPicker.hidden = true;
    } else if (act === 'refresh-apps') {
      refreshAppPicker();
    } else if (act === 'close-apps') {
      appPicker.hidden = true;
    } else if (act === 'test-catch') {
      run('test-catch').then(v => { if (v && !v.error) flash('已向桌面干员发送抓包提醒，快看看桌面上的干员！'); });
    } else if (act === 'cancel-pass') {
      run('cancel-pass').then(() => flash('已结束限时放行，恢复专注督导'));
    } else if (act === 'cancel-break') {
      run('cancel-break').then(() => flash('已提前结束休息，恢复专注督导'));
    }
  });

  async function open() {
    if (beforeOpen && !await beforeOpen()) return;
    document.querySelector('[data-tab=assistant]')?.click();
    root.scrollIntoView({ block: 'start' });
  }

  api.onFocusOpen?.(open);
  api.onFocusState?.(render);
  api.onConfigChanged?.(() => { run('read'); });
  api.onLoreUpdated?.(() => { run('read'); });
  run('read').then(() => {
    if (location.hash === '#focus') open();
  });
  setInterval(() => {
    if (root.offsetWidth && !document.hidden && (state?.pass?.active || state?.break?.active)) run('read');
  }, 1000);
}
