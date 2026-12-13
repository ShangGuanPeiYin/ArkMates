(() => {
  const api = window.arkPet;
  const byId = id => document.getElementById(id);
  const pin = byId('pin');
  const timer = byId('timer');
  let config, lore, sendingName;
  const chatMessages = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');
  const chatMemory = document.getElementById('chat-memory');
  const chatSend = document.getElementById('chat-send');
  let memory = null;
  let sendingKey = null;
  let chatError = '';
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

  let chatRows = new Map();
  let followLatest = true;
  chatMessages.addEventListener('scroll', () => {
    followLatest = chatMessages.scrollHeight - chatMessages.clientHeight - chatMessages.scrollTop <= 24;
  });
  new ResizeObserver(() => {
    if (followLatest) chatMessages.scrollTop = chatMessages.scrollHeight;
  }).observe(chatMessages);

  function renderChat(forceBottom = false) {
    if (!memory) return;
    const { messages, threadKey, stats } = memory;
    chatMemory.textContent = `记忆 ${stats.factCount}`;
    chatMemory.setAttribute('aria-label', `管理长期记忆，已有 ${stats.factCount} 条`);
    chatMemory.title = `${threadKey === 'global' ? '全局共享' : memory.operatorName} · 历史消息 ${stats.messageCount} 条 · 点击管理长期记忆`;
    if (forceBottom) followLatest = true;
    const rows = new Map();
    function append(key, className, text) {
      const div = chatRows.get(key) || document.createElement('div');
      if (div.className !== className) div.className = className;
      if (div.textContent !== text) div.textContent = text;
      rows.set(key, div);
    }
    if (!messages.length) {
      const ready = config?.ai?.enabled && config.ai.apiBase && config.ai.apiKey;
      append('welcome', 'msg welcome', ready
        ? (config.ai.userNickname || '博士') + '，今天过得怎么样？'
        : '先打开右上角的设置终端，在「04 番茄钟与对话」配置模型，即可开始对话。');
    }
    let previous;
    const visibleMessages = messages.length > 200 ? messages.slice(-200) : messages;
    for (const message of visibleMessages) {
      const date = new Date(message.timestamp);
      if (!previous || date - previous > 1800000 || date.toDateString() !== previous.toDateString()) {
        append('time:' + message.id, 'chat-time', timeLabel(date));
      }
      append('msg:' + message.id, message.role === 'user' ? 'msg user' : 'msg pet', message.content);
      previous = date;
    }
    if (sendingKey === threadKey) append('thinking', 'msg pet thinking', sendingName + ' 正在回复…');
    if (chatError) append('error', 'msg pet error', chatError);
    for (const [key, row] of chatRows) {
      if (!rows.has(key)) row.remove();
    }
    let cursor = chatMessages.firstElementChild;
    for (const row of rows.values()) {
      if (row !== cursor) chatMessages.insertBefore(row, cursor);
      else cursor = cursor.nextElementSibling;
    }
    chatRows = rows;
    if (followLatest) chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function syncMemory(snapshot) {
    const reset = snapshot.threadKey !== memory?.threadKey || !snapshot.messages.length;
    if (reset) chatError = '';
    memory = snapshot;
    updateSend();
    renderChat(reset);
  }

  async function refreshMemory() {
    const before = memory;
    const snapshot = await window.arkPet.getMemory();
    if (before === memory) syncMemory(snapshot);
  }

  api.onMemoryUpdated(syncMemory);
  chatMemory.addEventListener('click', () => window.arkPet.openSettings('memory'));

  function updateSend() {
    chatSend.disabled = !memory || !!sendingKey || !chatInput.value.trim();
  }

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
  }
  function setPin(state) {
    pin.setAttribute('aria-pressed', String(state.alwaysOnTop));
    pin.title = state.alwaysOnTop ? '取消置顶' : '窗口置顶';
  }
  function setConfig(next) {
    config = next;
    if (!memory?.messages.length) renderChat();
  }
  function setLore(status) {
    lore = status;
    header();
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
    if (event.key === 'Escape') api.closeChat();
    if (event.target === chatInput && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) chatForm.requestSubmit();
    }
  });
  chatForm.addEventListener('submit', async event => {
    event.preventDefault();
    const text = chatInput.value.trim();
    if (!text || sendingKey || !memory) return;
    sendingKey = memory.threadKey;
    sendingName = byId('name').textContent;
    chatError = '';
    chatInput.value = '';
    updateSend();
    chatInput.focus();
    renderChat(true);
    try {
      await api.askPet({ message: text });
    } catch (error) {
      if (memory.threadKey === sendingKey) {
        chatError = String(error.message || error).replace(/^Error invoking remote method .*?: Error: /, '');
        if (!chatInput.value) chatInput.value = text;
      }
    } finally {
      sendingKey = null;
      updateSend();
      renderChat();
    }
  });

  api.onConfigChanged(setConfig);
  api.onLoreUpdated(setLore);
  api.onPomodoroTick(setTimer);
  api.onChatState(setPin);
  api.onChatFocus(() => chatInput.focus());
  Promise.all([
    refreshMemory(), api.getConfig().then(setConfig), api.getLoreStatus().then(setLore),
    api.getChatState().then(setPin), api.getPomodoroState().then(setTimer),
  ]).catch(() => {
    chatError = '对话加载失败，请检查设置后重试。';
    if (memory) renderChat();
    else chatMessages.textContent = chatError;
  });
})();
