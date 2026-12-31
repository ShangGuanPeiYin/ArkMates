function setupDailySettings(beforeOpen) {
  const root = document.getElementById('daily');
  const api = window.arkPet;
  let state;
  root.innerHTML = `
    <label class="toggle-row"><span class="toggle-title">明日方舟日常提醒</span>
      <span class="switch"><input type="checkbox" data-key="enabled"><span class="slider"></span></span>
    </label>
    <div class="daily-body" hidden>
      <div class="daily-card"><strong role="status"></strong>
        <button type="button" data-act="done" class="btn-primary">我今天已经做啦 ✓</button>
        <button type="button" data-act="skip">今天跳过</button>
        <button type="button" data-act="undo">恢复今日提醒</button>
      </div>
      <div class="daily-later"><input type="time" aria-label="稍后提醒时间">
        <button type="button" data-act="later">延后至此时间</button>
      </div>
      <label>软件启动时提醒<select data-key="startup">
        <option value="once">每天首次启动</option><option value="always">每次启动</option>
        <option value="after">指定时间后首次启动</option><option value="off">关闭</option>
      </select></label>
      <label data-if="after">最早启动时间<input type="time" data-key="after"></label>
      <label>每日定时提醒<input type="checkbox" data-key="timed"></label>
      <div data-if="timed"><div class="daily-times"></div>
        <input type="time" aria-label="新提醒时间" value="12:30"><button type="button" data-act="add">＋ 添加时间</button>
      </div>
      <label>未完成时重复提醒<input type="checkbox" data-key="repeat"></label>
      <div data-if="repeat">
        <label>重复间隔（分钟）<input type="number" min="5" max="720" data-key="interval"></label>
        <label>每日重复次数（0 为不限）<input type="number" min="0" max="10" data-key="limit"></label>
      </div>
      <label>免打扰时段<input type="checkbox" data-key="quiet"></label>
      <div data-if="quiet"><input type="time" aria-label="免打扰开始" data-key="from"> 至
        <input type="time" aria-label="免打扰结束" data-key="until"></div>
      <label title="跟随提醒干员的配音语种和全局通知音量，无语音时播放提示音">播放提醒干员的「戳一下」语音<input type="checkbox" data-key="sound"></label>
      <details><summary>更多设置</summary>
        <label>游戏日刷新时间<input type="time" data-key="reset"></label>
        <label>所有时间使用 UTC 偏移（北京 +8）<input type="number" min="-12" max="14" data-key="zone"></label>
        <label>启动延迟（秒）<input type="number" min="0" max="600" data-key="delay"></label>
        <label>气泡显示（秒）<input type="number" min="5" max="180" data-key="duration"></label>
        <label>提醒干员<select data-key="speaker"></select></label>
        <label>播放干员动作<input type="checkbox" data-key="motion"></label>
        <label>错过定时后合并补提醒<input type="checkbox" data-key="catchUp"></label>
        <label>自定义台词<input data-key="message" maxlength="100" placeholder="留空使用随机台词"></label>
        <button type="button" data-act="reset">恢复默认提醒设置</button>
      </details>
      <button type="button" data-act="test">测试提醒</button>
      <span role="status" class="daily-info"></span>
    </div>`;
  const find = (q) => root.querySelector(q);
  function render(v) {
    const c = v.c;
    if (!state || JSON.stringify(state.pets) !== JSON.stringify(v.pets)) {
      find('[data-key=speaker]').replaceChildren(
        new Option('随机可见干员', ''),
        ...v.pets.map((p) => new Option(p.name, p.id)),
      );
    }
    for (const el of root.querySelectorAll('[data-key]')) {
      const val = c[el.dataset.key];
      if (el.type === 'checkbox') el.checked = val;
      else if (el !== document.activeElement || !state || state.c[el.dataset.key] !== val) el.value = val;
    }
    find('.daily-body').hidden = !c.enabled;
    for (const el of root.querySelectorAll('[data-if]')) {
      el.hidden = el.dataset.if === 'after' ? c.startup !== 'after' : !c[el.dataset.if];
    }
    find('strong').textContent = v.label + (v.next ? ' · 下次 ' + v.next : '');
    find('[data-act=done]').hidden = find('[data-act=skip]').hidden = !!v.status;
    find('.daily-later').hidden = !!v.status;
    const undo = find('[data-act=undo]');
    undo.hidden = !v.status && !v.snooze;
    undo.textContent = v.snooze ? '取消暂缓' : v.status === 'done' ? '撤销完成' : '恢复提醒';
    if (!state || String(c.times) !== String(state.c.times)) {
      find('.daily-times').replaceChildren(
        ...c.times.map((time) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.remove = time;
          b.textContent = time + ' ×';
          b.title = '删除 ' + time;
          return b;
        }),
      );
    }
    state = v;
  }
  async function run(action, value) {
    try {
      const v = await api.daily(action, value, state?.start);
      render(v);
      if (action !== 'read') find('.daily-info').textContent = v.error || '';
    } catch {
      find('.daily-info').textContent = '保存失败，请检查配置目录';
    }
  }
  root.onchange = (e) => {
    const el = e.target,
      k = el.dataset.key;
    if (!k) return;
    if (!el.checkValidity() || (!el.value && ['number', 'time'].includes(el.type))) {
      el.value = state.c[k];
      return;
    }
    run('config', {
      [k]: el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value,
    });
  };
  root.onclick = (e) => {
    const { act, remove } = e.target.dataset;
    if (remove) run('config', { times: state.c.times.filter((t) => t !== remove) });
    else if (act === 'add') {
      const t = find('[data-if=timed] input').value;
      if (t && !state.c.times.includes(t)) run('config', { times: [...state.c.times, t] });
      else find('.daily-info').textContent = '请选择一个未添加的时间';
    } else if (act === 'later') run(act, find('.daily-later input').value);
    else if (act === 'reset') run('config', null);
    else if (act) run(act);
  };
  async function open() {
    if (!await beforeOpen()) return;
    document.querySelector('[data-tab=assistant]').click();
    root.scrollIntoView({ block: 'center' });
  }
  api.onDailyOpen(open);
  run('read').then(() => {
    if (location.hash === '#daily') open();
  });
  setInterval(() => {
    if (root.offsetWidth && !document.hidden) run('read');
  }, 3000);
}
