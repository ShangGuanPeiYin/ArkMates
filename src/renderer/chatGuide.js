(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createChatGuide = factory;
})(globalThis, function createChatGuide({ dialog, trigger, markSeen, reducedMotion }) {
  let shown = false;
  let closing = null;

  function show(cfg, manual = false) {
    if (!cfg || dialog.open || (!manual && (shown || cfg.chatGuideSeen))) return;
    const enabled = cfg.ai.chatEnabled !== false;
    const ready = Boolean(cfg.ai.apiKey && cfg.ai.apiBase);
    const status = dialog.querySelector('#chat-guide-status');
    status.textContent = !enabled ? '对话入口已关闭' : ready ? '模型已配置' : '尚未配置模型';
    status.classList.toggle('ready', enabled && ready);
    dialog.querySelector('#chat-guide-disable').hidden = !enabled;
    dialog.querySelector('#chat-guide-config').textContent = !enabled
      ? '开启并配置模型' : ready ? '修改模型配置' : '立即配置模型';
    dialog.showModal();
    trigger.setAttribute('aria-expanded', 'true');
    if (!shown && !cfg.chatGuideSeen) markSeen();
    shown = true;
  }

  async function collapse() {
    if (!reducedMotion()) {
      const from = dialog.getBoundingClientRect();
      const to = trigger.getBoundingClientRect();
      const dx = to.left + to.width / 2 - from.left - from.width / 2;
      const dy = to.top + to.height / 2 - from.top - from.height / 2;
      const scale = Math.min(to.width / from.width, to.height / from.height);
      dialog.classList.add('collapsing');
      const flight = dialog.animate([
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
        { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.25 },
      ], { duration: 300, easing: 'cubic-bezier(.4, 0, .2, 1)' });
      await flight.finished.catch(() => {});
    }
    dialog.close();
    dialog.classList.remove('collapsing');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.focus({ preventScroll: true });
    if (!reducedMotion()) {
      trigger.animate([
        { transform: 'scale(1)' },
        { transform: 'scale(1.18)', boxShadow: '0 0 0 6px var(--rhodes-cyan-soft)' },
        { transform: 'scale(1)' },
      ], { duration: 450, easing: 'ease-out' });
    }
  }

  function close() {
    if (!dialog.open) return Promise.resolve();
    if (!closing) closing = collapse().finally(() => { closing = null; });
    return closing;
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) close();
  });
  dialog.querySelector('#chat-guide-close').addEventListener('click', close);
  return { show, close };
});
