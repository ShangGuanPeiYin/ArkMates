const path = require('node:path');

// Each editor owns a draft for the pet it was opened for, even if the user
// closes Settings or selects a different squad member before saving.
function createCompanionNoteWindows({ BrowserWindow, dialog, manager, operatorName, icon }) {
  const windows = new Map();
  let pendingQuit;

  async function open(id) {
    const existing = windows.get(id);
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return;
    }

    const pet = manager.pet(id);
    const name = pet.name || operatorName(pet.operatorId) || pet.operatorId;
    const initial = pet.ai.companionNote.replace(/\r\n?/g, '\n');
    const win = new BrowserWindow({
      width: 800, height: 600, minWidth: 440, minHeight: 330,
      title: '对话设定补充 · ' + name, icon: icon(), show: false,
      autoHideMenuBar: true, backgroundColor: '#ffffff',
      webPreferences: {
        preload: path.join(__dirname, 'companionNotePreload.js'),
        sandbox: true, contextIsolation: true, nodeIntegration: false,
      },
    });
    windows.set(id, win);
    win.removeMenu();
    const contents = win.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('before-input-event', (event, key) => {
      if (key.key === 'F5' || ((key.control || key.meta) && key.key.toLowerCase() === 'r')) event.preventDefault();
    });
    let ready = false;
    contents.ipc.handle('note:load', () => {
      ready = true;
      return { name, text: initial };
    });
    function resumeEditing(error) {
      if (pendingQuit?.win === win) {
        const { cancel } = pendingQuit;
        pendingQuit = null;
        cancel?.();
      }
      contents.send('note:resume', error);
    }
    contents.ipc.on('note:finish', async (_, save, text) => {
      if (typeof text !== 'string' || typeof save !== 'boolean') return;
      try {
        if (!save && text !== initial) {
          const { response } = await dialog.showMessageBox(win, {
            type: 'question', title: '对话设定补充', message: '要保存对「' + name + '」的修改吗？',
            buttons: ['保存', '不保存', '继续编辑'], defaultId: 0, cancelId: 2,
          });
          if (win.isDestroyed()) return;
          if (response === 2) return resumeEditing();
          save = response === 0;
        }
        if (save && text !== initial) {
          manager.updatePet(id, { ai: { companionNote: text.trim() ? text : '' } });
        }
      } catch {
        if (!win.isDestroyed()) resumeEditing('保存失败，请确认桌宠仍在队列中且配置文件可写。');
        return;
      }
      win.destroy();
    });
    win.on('close', event => {
      if (!ready) return;
      event.preventDefault();
      contents.send('note:request-close');
    });
    win.once('closed', () => {
      windows.delete(id);
      if (pendingQuit?.win === win) {
        setImmediate(pendingQuit.resume);
        pendingQuit = null;
      }
    });
    contents.once('render-process-gone', () => win.destroy());
    try {
      await win.loadFile(path.join(__dirname, '../renderer/companionNote.html'));
      if (!win.isDestroyed()) win.show();
    } catch (error) {
      if (!win.isDestroyed()) win.destroy();
      throw error;
    }
  }

  // Resolve one draft at a time before stopping other services or scheduling a restart.
  function guardQuit(resume, cancel) {
    const win = windows.values().next().value;
    if (!win) return false;
    if (!pendingQuit) {
      pendingQuit = { win, resume, cancel };
      win.close();
    }
    return true;
  }
  return { open, guardQuit };
}

module.exports = { createCompanionNoteWindows };
