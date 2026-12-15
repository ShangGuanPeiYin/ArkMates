'use strict';

const path = require('node:path');

// The renderer may approve the in-memory report once. It cannot edit its
// payload, choose a destination or read anything else from the application.
async function openReportWindow({ BrowserWindow, screen, icon }, data, localCode, send) {
  let win;
  try {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(608, area.width), height = Math.min(localCode ? 472 : 436, area.height);
    win = new BrowserWindow({
      width, height, x: area.x + Math.floor((area.width - width) / 2),
      y: area.y + Math.floor((area.height - height) / 2),
      title: 'ArkMates · 错误反馈', icon: icon(), show: false, frame: false,
      resizable: false, maximizable: false, fullscreenable: false, backgroundColor: '#edf0f4',
      webPreferences: {
        preload: path.join(__dirname, 'reportPreload.js'),
        sandbox: true, nodeIntegration: false, contextIsolation: true
      }
    });
    win.removeMenu();
    const contents = win.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    return await new Promise(resolve => {
      let ready = false, painted = false, previewed = false, shown = false, done = false, sending = false;
      function finish(handled) {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        if (!win.isDestroyed()) win.destroy();
        resolve(handled);
      }
      const failed = () => finish(shown);
      const timeout = setTimeout(failed, 5000);
      function show() {
        if (!painted || !previewed || shown || done) return;
        clearTimeout(timeout);
        win.showInactive();
        shown = true;
      }
      win.once('ready-to-show', () => { painted = true; show(); });
      win.once('closed', () => finish(true));
      contents.once('render-process-gone', failed);
      contents.once('preload-error', failed);
      contents.ipc.on('report:action', async (event, action) => {
        if (done || event.senderFrame !== contents.mainFrame) return;
        if (action === 'close') return finish(true);
        if (action === 'ready' && !ready) {
          ready = true;
          contents.send('report:preview', { data, localCode });
        } else if (action === 'display' && ready && !shown) {
          previewed = true;
          show();
        } else if (action === 'send' && shown && !sending) {
          sending = true;
          const received = await send();
          if (!done && !win.isDestroyed()) contents.send('report:result', received);
        }
      });
      win.loadFile(path.join(__dirname, '../renderer/report.html')).catch(failed);
    });
  } catch {
    if (win && !win.isDestroyed()) win.destroy();
    return false;
  }
}

module.exports = { openReportWindow };
