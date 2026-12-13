const ACCELERATOR = 'Alt+Shift+Space';

function chatShortcutEnabled(ai) {
  return ai.chatEnabled !== false && ai.shortcutEnabled !== false;
}

function syncChatShortcut(globalShortcut, enabled, toggleChat) {
  if (!enabled) {
    globalShortcut.unregister(ACCELERATOR);
    return;
  }

  try {
    if (globalShortcut.isRegistered(ACCELERATOR)) return;
    if (!globalShortcut.register(ACCELERATOR, toggleChat)) {
      console.warn(`无法注册快捷对话热键 ${ACCELERATOR}，可能已被占用`);
    }
  } catch (error) {
    console.warn(`无法注册快捷对话热键 ${ACCELERATOR}`, error);
  }
}

function chatMenuLabel(enabled) {
  return enabled ? `💬 打开快捷对话 (${ACCELERATOR})` : '💬 打开快捷对话';
}

module.exports = { chatShortcutEnabled, syncChatShortcut, chatMenuLabel };
