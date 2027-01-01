'use strict';

const { report } = require('./reportSchema');
const { getEffectiveVersion } = require('./appRuntime');
const endpoint = require('./reportEndpoint.json');
const { openReportWindow } = require('./reportWindow');

// Never display a remote response body, including error pages from proxies.
function reportResult(status) {
  if (status === 202) return {
    received: true, title: '博士，报告已送达。',
    message: '云端已接收这份报告，感谢你帮助我们排查问题。'
  };
  if (status === 400) return {
    received: false, title: '博士，服务端未接收报告。',
    message: '版本或内容未通过校验（HTTP 400），不会自动重发。'
  };
  if (status === 429) return {
    received: false, title: '博士，报告服务暂时繁忙。',
    message: '提交次数达到上限（HTTP 429），本次未接收，不会自动重发。'
  };
  return {
    received: false, title: '博士，暂时无法确认送达。',
    message: '本次发送未收到确认，系统不会自动重发。'
  };
}

function installReporter(host, url = endpoint.url, post = fetch) {
  if (!/^https:\/\/arkmates-reports\.[a-z0-9-]+\.workers\.dev\/v1\/report$/.test(url)) return;
  const { app, ipcMain, dialog } = host;
  let busy = false, quitting = false;
  const seen = new Set();
  app.on('before-quit', event => { quitting = !event?.defaultPrevented; });

  async function offer(event, reason, exitCode) {
    const data = report({ version: getEffectiveVersion(app), platform: process.platform, arch: process.arch, event, reason });
    const key = event + '/' + reason;
    if (!data || busy || quitting || seen.has(key)) return;
    seen.add(key);
    busy = true;
    const localCode = Number.isInteger(exitCode) && exitCode >= -2147483648 && exitCode <= 4294967295
      ? (process.platform === 'win32' ? '0x' + (exitCode >>> 0).toString(16).toUpperCase().padStart(8, '0') : String(exitCode))
      : '';
    let submitted = false;
    async function send() {
      if (submitted || quitting) return reportResult();
      submitted = true;
      try {
        const res = await post(url, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(data), redirect: 'error', credentials: 'omit',
          signal: AbortSignal.timeout(8000)
        });
        return reportResult(res.status);
      } catch { return reportResult(); }
    }
    try {
      // A failing GPU can also stop the feedback window from painting.
      // Only fall back if the user never saw a functioning prompt.
      if (host.BrowserWindow && await openReportWindow(host, data, localCode, send)) return;
      if (quitting || submitted) return;
      const { response } = await dialog.showMessageBox({
        type: 'question', title: 'ArkMates · 错误反馈',
        message: '博士，遇到了一点问题……是否发送本次报告？',
        detail: [
          '版本 ' + data.version + '    系统 ' + data.platform + '    架构 ' + data.arch,
          '模块 ' + data.event + '    错误码 ' + data.reason,
          '', '仅发送以上五项，不包含聊天、密钥、文件路径或日志。',
          'Cloudflare 会接收网络连接（含 IP），在 D1 汇总次数，再同步至开发者的 GitHub 私有仓库。',
          '取消不会上传，退出后不保留待发报告。',
          ...(localCode ? ['', '退出码 ' + localCode + '（仅本机显示，不上传）'] : [])
        ].join('\n'),
        buttons: ['不发送', '发送本次报告'], defaultId: 0, cancelId: 0, noLink: true
      });
      if (response !== 1 || quitting) return;
      const result = await send();
      if (!quitting) await dialog.showMessageBox({
        type: 'info', title: 'ArkMates · 错误反馈', message: result.title + '\n' + result.message
      });
    } catch { /* Failure to show a dialog never grants consent. */ }
    finally { busy = false; }
  }

  app.on('render-process-gone', (_, contents, details) => offer('renderer', details.reason, details.exitCode));
  app.on('child-process-gone', (_, details) => {
    if (details.type === 'GPU') return offer('gpu', details.reason, details.exitCode);
  });
  ipcMain.on('report:pet', (_, reason) => offer('pet', reason));
}

module.exports = { installReporter };
