(() => {
  const api = window.arkPet;
  const byId = id => document.getElementById(id);
  const pin = byId('pin');
  const timer = byId('timer');
  let config, lore, pending, failure;
  let speechState = null, speechError = '';
  const speechPlayer = createSpeechPlayer(api, state => {
    speechState = ['queued', 'synthesizing', 'playing'].includes(state.state) ? state : null;
    speechError = state.error || '';
    updateSend();
  });
  const chatMessages = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');
  const chatMemory = document.getElementById('chat-memory');
  const chatSend = document.getElementById('chat-send');
  let memory = null;
  function timeLabel(date) {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const pad = (n) => String(n).padStart(2, '0');
    let day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    if (date.toDateString() === today.toDateString()) day = '今天';
    if (date.toDateString() === yesterday.toDateString()) day = '昨天';
    return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  let followLatest = true;
  function scroll() {
    if (followLatest) chatMessages.scrollTop = chatMessages.scrollHeight;
    byId('bottom').hidden = followLatest;
  }
  byId('bottom').onclick = () => { followLatest = true; scroll(); };
  chatMessages.addEventListener('scroll', () => {
    followLatest = chatMessages.scrollHeight - chatMessages.clientHeight - chatMessages.scrollTop <= 24;
    byId('bottom').hidden = followLatest;
  });
  new ResizeObserver(scroll).observe(chatMessages);

  function node(parent, tag, text, cls) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }
  function button(parent, label, action) {
    const b = node(parent, 'button', label);
    b.type = 'button';
    b.onclick = action;
    return b;
  }

  function updateSend() {
    chatSend.disabled = !memory || !!pending || !chatInput.value.trim();
    const speaking = { queued: '语音等待中…', synthesizing: '正在合成语音…', playing: '正在朗读…' };
    byId('status').textContent = pending ? byId('name').textContent + ' 正在回复…'
      : speechState ? speaking[speechState.state] : speechError;
    byId('speech-stop').hidden = !speechState;
    byId('action').textContent = pending ? '■ 停止' : '＋ 新对话';
    byId('action').classList.toggle('busy', !!pending);
  }

  function welcome() {
    const box = node(chatMessages, 'div', '', 'msg welcome');
    const ready = config?.ai?.enabled && config.ai.apiBase && config.ai.apiKey;
    const op = lore?.currentOperator;
    const role = config?.ai?.persona !== 'concise';
    node(box, 'strong', role ? (op?.name || '干员') + ' · ' + (config?.ai?.userNickname || '博士') + '，想聊点什么？' : '今天需要什么帮助？');
    if (!ready) {
      node(box, 'small', 'AI 对话需要连接你自己的大模型 API（DeepSeek / 通义千问 / Gemini / OpenAI 或本地 Ollama），不会内置收费账号。');
      button(box, '立即前往配置对话模型 →', () => api.openSettings('ai-setup'));
    }
    const topics = role && config?.ai?.loreEnabled !== false && op?.starterPrompts?.length
      ? op.starterPrompts : ['一起规划今天的任务', '帮我整理一个想法', '陪我聊一会儿吧'];
    for (const topic of topics) button(box, topic, () => {
      chatInput.value = topic;
      updateSend();
      chatInput.focus();
    });
  }

  function bubble(m, last) {
    const box = node(chatMessages, 'div', '', 'msg ' + (m.role === 'user' ? 'user' : 'pet'));
    node(box, 'span', m.content);
    if (m.finishReason === 'length') node(box, 'small', '已到输出上限，可以请我继续。');
    if (m.finishReason === 'cancelled') node(box, 'small', '已停止');
    const tools = node(box, 'div', '', 'tools');
    if (m.role === 'assistant' && config?.tts?.enabled) {
      button(tools, '朗读', async () => {
        speechError = '';
        const result = await api.readMessage({ messageId: m.id, conversationId: memory.conversationId,
          operatorBaseId: memory.operatorBaseId }).catch(() => ({ ok: false, error: '朗读启动失败，请重试。' }));
        if (result.error) { speechError = result.error; updateSend(); }
      });
    }
    const copy = button(tools, '复制', async () => {
      try { await navigator.clipboard.writeText(m.content); copy.textContent = '已复制'; }
      catch { copy.textContent = '请选中复制'; }
      setTimeout(() => { copy.textContent = '复制'; }, 1400);
    });
    if (last && m.role === 'assistant' && !pending && !failure &&
        memory.messages.at(-2)?.role === 'user' && (!m.operatorName || m.operatorName === memory.operatorName)) {
      button(tools, '重新生成', () => start('', true));
    }
  }

  function renderChat(reset = false) {
    if (!memory) return;
    if (reset) followLatest = true;
    const { messages, stats } = memory;
    chatMemory.textContent = '记忆 ' + (stats.factCount + (memory.doctorFacts?.length || 0));
    chatMemory.title = memory.operatorName + ' · 当前会话 ' + stats.messageCount + ' 条消息';
    const offset = chatMessages.scrollTop;
    chatMessages.replaceChildren();
    if (!messages.length && !pending && !failure) welcome();
    let previous;
    for (const m of messages.slice(-200)) {
      if (pending?.regenerate && m === messages.at(-1)) continue;
      const date = new Date(m.timestamp);
      if (!previous || date - previous > 1800000 || date.toDateString() !== previous.toDateString()) {
        node(chatMessages, 'div', timeLabel(date), 'chat-time');
      }
      if (memory.memoryScope === 'global' && m.role === 'assistant' && m.operatorName) {
        node(chatMessages, 'div', m.operatorName, 'chat-time');
      }
      bubble(m, m === messages.at(-1));
      previous = date;
    }
    const draft = pending || failure;
    if (draft && !draft.regenerate) node(chatMessages, 'div', draft.message, 'msg user');
    if (pending) {
      pending.row = node(chatMessages, 'div', pending.text || '…', 'msg pet');
      pending.row.setAttribute('aria-live', 'off');
    }
    if (failure) {
      if (failure.text) node(chatMessages, 'div', failure.text, 'msg pet');
      const error = node(chatMessages, 'div', failure.error, 'msg error');
      button(node(error, 'div', '', 'tools'), '重试', () => start(failure.message, failure.regenerate));
    }
    if (!followLatest) chatMessages.scrollTop = offset;
    updateSend();
    scroll();
  }

  function syncMemory(snapshot) {
    const changed = snapshot.conversationId !== memory?.conversationId || snapshot.operatorBaseId !== memory?.operatorBaseId;
    if (changed || !snapshot.messages.length) { failure = null; speechError = ''; }
    if (changed) {
      pending = null;
      chatInput.value = '';
      byId('sessions').hidePopover();
    }
    memory = snapshot;
    renderChat(changed);
  }

  function matches(event) {
    return pending && ['requestId', 'operatorBaseId', 'conversationId'].every(k => pending[k] === event[k]);
  }

  function start(message, regenerate = false) {
    if (!memory || pending || (!message && !regenerate)) return;
    speechError = '';
    const payload = { requestId: crypto.randomUUID(), conversationId: memory.conversationId,
      operatorBaseId: memory.operatorBaseId, message };
    pending = { ...payload, text: '', regenerate };
    failure = null;
    renderChat(true);
    chatInput.focus();
    (regenerate ? api.regenerateLast(payload) : api.sendMessage(payload)).catch(err =>
      fail({ ...payload, error: err.message.replace(/^Error invoking remote method .*?: Error: /, '') }));
  }
  function fail(event) {
    if (!matches(event)) return;
    failure = { ...pending, row: null, error: event.error, text: event.partial || pending.text };
    pending = null;
    renderChat();
  }
  api.onStreamError(fail);
  api.onDelta(event => {
    if (!matches(event)) return;
    pending.text += event.delta;
    if (!pending.frame) pending.frame = requestAnimationFrame(() => {
      if (!matches(event)) return;
      pending.frame = 0;
      pending.row.textContent = pending.text;
      scroll();
    });
  });
  api.onEnd(event => {
    if (!matches(event)) return;
    if (event.finishReason === 'cancelled' && !pending.text && !chatInput.value) chatInput.value = pending.message;
    pending = null;
    // Keep the final frame until the committed snapshot replaces it.
    if (event.committed) updateSend();
    else renderChat();
  });

  function session(action) {
    byId('sessions').hidePopover();
    action().catch(err => { byId('status').textContent = err.message; });
  }
  byId('sessions').addEventListener('toggle', async e => {
    if (e.newState !== 'open') return;
    const list = byId('list');
    list.replaceChildren();
    const sessions = await api.listSessions();
    for (const item of sessions) {
      const row = node(list, 'div', '', 'session');
      row.setAttribute('aria-current', String(item.active));
      const open = button(row, '', () => session(() => item.active ? Promise.resolve() : api.switchSession(item.id)));
      node(open, 'span', item.title);
      node(open, 'small', (item.active ? '当前 · ' : '') + item.messageCount + ' 条 · ' + timeLabel(new Date(item.updatedAt)));
      const del = button(row, '删除', () => {
        if (del.textContent === '确认删除') return session(() => api.deleteSession(item.id));
        del.textContent = '确认删除';
        setTimeout(() => { del.textContent = '删除'; }, 4000);
      });
      del.title = '删除「' + item.title + '」';
    }
  });
  byId('create').onclick = () => session(api.newSession);
  byId('speech-stop').onclick = () => api.stopSpeech();
  byId('action').onclick = () => pending ? api.cancelRequest(pending.requestId) : session(api.newSession);
  byId('style').onchange = e => api.updateConfig({ ai: { replyStyle: e.target.value } });
  byId('archive').onclick = () => api.openSettings('lore');
  api.onMemoryUpdated(syncMemory);
  chatMemory.onclick = () => api.openSettings('memory');

  function header() {
    const op = lore?.currentOperator;
    const name = byId('name');
    const detail = byId('detail');
    name.title = name.textContent = op?.name || '干员对话';
    const status = lore?.syncing ? '同步档案中' : op?.hasLore ? '档案已就绪' : '';
    detail.textContent = op?.skinLabel || status || '罗德岛';
    detail.title = [op?.skinLabel, status].filter(Boolean).join(' · ') || '罗德岛';
  }

  function setTimer(state) {
    timer.setAttribute('aria-pressed', String(state.active));
    timer.title = state.active ? '停止番茄钟（剩余 ' + Math.ceil(state.remainingSec / 60) + ' 分钟）' : '开始番茄钟';
    timer.setAttribute('aria-label', timer.title);
    timer.textContent = timer.title;
  }
  function setPin(state) {
    pin.setAttribute('aria-pressed', String(state.alwaysOnTop));
    pin.title = state.alwaysOnTop ? '取消置顶' : '窗口置顶';
  }
  function setConfig(next) {
    if (config && (config.activePetId !== next.activePetId || config.operatorId !== next.operatorId)) speechError = '';
    config = next;
    byId('style').value = config.ai.replyStyle || 'natural';
    renderChat();
  }
  function setLore(status) {
    lore = status;
    header();
    if (!memory?.messages.length) renderChat();
  }

  pin.onclick = () => api.setChatAlwaysOnTop(pin.getAttribute('aria-pressed') !== 'true');
  byId('redock').onclick = () => api.redockChat();
  byId('settings').onclick = () => api.openSettings();
  byId('close').onclick = () => api.closeChat();
  timer.onclick = async () => {
    const state = await api.getPomodoroState();
    if (state.active) await api.stopPomodoro();
    else await api.startPomodoro();
  };

  chatInput.addEventListener('input', updateSend);
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && !document.querySelector(':popover-open')) api.closeChat();
    if (event.target === chatInput && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) chatForm.requestSubmit();
    }
  });
  chatForm.addEventListener('submit', event => {
    event.preventDefault();
    const text = chatInput.value.trim();
    if (!text || pending || !memory) return;
    chatInput.value = '';
    start(text);
  });

  api.onConfigChanged(setConfig);
  api.onLoreUpdated(setLore);
  api.onPomodoroTick(setTimer);
  api.onChatState(setPin);
  api.onChatFocus(() => chatInput.focus());
  globalThis.addEventListener('pagehide', () => { speechPlayer.dispose(); api.stopSpeech(); }, { once: true });
  Promise.all([
    api.getMemory().then(snapshot => { if (!memory) syncMemory(snapshot); }),
    api.getConfig().then(setConfig), api.getLoreStatus().then(setLore),
    api.getChatState().then(setPin), api.getPomodoroState().then(setTimer),
  ]).catch(() => { byId('status').textContent = '对话加载失败'; });
})();
