'use strict';

const { report } = require('./reportSchema');
const endpoint = require('./reportEndpoint.json');

function installReporter({ app, ipcMain, dialog }, url = endpoint.url, post = fetch) {
  if (!/^https:\/\/arkmates-reports\.[a-z0-9-]+\.workers\.dev\/v1\/report$/.test(url)) return;
  let busy = false, quitting = false;
  const seen = new Set();
  app.on('before-quit', () => { quitting = true; });

  async function offer(event, reason) {
    const data = report({ version: app.getVersion(), platform: process.platform, arch: process.arch, event, reason });
    const key = event + '/' + reason;
    if (!data || busy || quitting || seen.has(key)) return;
    seen.add(key);
    busy = true;
    try {
      const { response } = await dialog.showMessageBox({
        type: 'question', title: 'ArkMates · 错误反馈',
        message: '是否发送这份错误报告？',
        detail: [
          '版本 ' + data.version + '    系统 ' + data.platform + '    架构 ' + data.arch,
          '模块 ' + data.event + '    错误码 ' + data.reason,
          '', '仅发送以上五项，不包含聊天、密钥、文件路径或日志。',
          'Cloudflare 会接收网络连接（含 IP），在 D1 汇总次数，再同步至开发者的 GitHub 私有仓库。',
          '取消不会上传，退出后不保留待发报告。'
        ].join('\n'),
        buttons: ['不发送', '发送本次报告'], defaultId: 0, cancelId: 0, noLink: true
      });
      if (response !== 1 || quitting) return;
      let received = false;
      try {
        const res = await post(url, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(data), redirect: 'error', credentials: 'omit',
          signal: AbortSignal.timeout(8000)
        });
        received = res.status === 202;
      } catch { /* Do not log request data or retry without consent. */ }
      if (!quitting) await dialog.showMessageBox({
        type: 'info', title: 'ArkMates · 错误反馈',
        message: received ? '云端已接收报告，谢谢你的帮助。' : '未能确认报告送达，不会自动重发。'
      });
    } catch { /* Failure to show a dialog never grants consent. */ }
    finally { busy = false; }
  }

  app.on('render-process-gone', (_, contents, details) => offer('renderer', details.reason));
  app.on('child-process-gone', (_, details) => {
    if (details.type === 'GPU') return offer('gpu', details.reason);
  });
  ipcMain.on('report:pet', (_, reason) => offer('pet', reason));
}

module.exports = { installReporter };
