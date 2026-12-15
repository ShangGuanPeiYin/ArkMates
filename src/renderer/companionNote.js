(async () => {
  const api = window.companionNote;
  const field = document.getElementById('note-text');
  const badge = document.getElementById('note-pet');
  const count = document.getElementById('note-count');
  const changed = document.getElementById('note-changed');
  const error = document.getElementById('note-error');
  const save = document.getElementById('note-save');
  const clear = document.getElementById('note-clear');
  const cancel = document.getElementById('note-cancel');
  if (navigator.platform.startsWith('Mac')) save.querySelector('kbd').textContent = '⌘S';

  let pending = false;
  api.onClose(() => finish(false));
  const { name, text } = await api.load();
  document.title = '对话设定补充 · ' + name;
  badge.textContent = badge.title = '当前桌宠 · ' + name;
  field.value = text;
  field.disabled = save.disabled = false;
  field.focus();
  field.setSelectionRange(0, 0);

  function refresh() {
    count.textContent = noteLength(field.value).toLocaleString('zh-CN') + ' 字';
    changed.hidden = field.value === text;
    clear.disabled = pending || !field.value;
  }
  function finish(shouldSave) {
    if (pending) return;
    pending = true;
    error.hidden = true;
    field.readOnly = save.disabled = cancel.disabled = clear.disabled = true;
    api.finish(shouldSave, field.value);
  }
  api.onResume(message => {
    pending = false;
    field.readOnly = save.disabled = cancel.disabled = false;
    error.textContent = message || '';
    error.hidden = !message;
    refresh();
    field.focus();
  });
  save.onclick = () => finish(true);
  cancel.onclick = () => finish(false);
  clear.onclick = () => {
    // Clear the draft only. Use the native edit command to preserve Ctrl+Z.
    field.focus();
    field.select();
    document.execCommand('delete');
  };
  field.addEventListener('input', refresh);
  window.addEventListener('keydown', event => {
    if (event.isComposing || event.repeat) return;
    const shortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's';
    if (!shortcut && event.key !== 'Escape') return;
    event.preventDefault();
    finish(shortcut);
  });
  refresh();
})();
