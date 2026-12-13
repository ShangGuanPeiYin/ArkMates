const fs = require('fs');
const path = require('path');
const semver = require('semver');

const repo = 'ShangGuanPeiYin/ArkMates';
const api = `https://api.github.com/repos/${repo}/releases/latest`;
const releases = `https://github.com/${repo}/releases`;

function isWindowsInstall(packaged, platform, exe) {
  // The portable ZIP has the same app.asar but no NSIS uninstaller.
  return packaged && platform === 'win32' &&
    fs.existsSync(path.join(path.dirname(exe), 'Uninstall ArkMates.exe'));
}

// Use only the changelog section. Installation instructions and links belong on GitHub.
function summarizeChanges(body) {
  if (typeof body !== 'string') return '';
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex(line => line.trim() === '## 本次更新');
  if (start < 0) return '';
  const items = [];
  let category = '';
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    if (line.startsWith('### ')) {
      category = line.match(/(新增|优化|修复|移除)\s*$/)?.[1] || '';
      continue;
    }
    if (!line.startsWith('- ')) continue;
    const text = line.slice(2).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\*\*|`|[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    if (!text) continue;
    items.push((category ? '【' + category + '】' : '• ') + text);
    if (items.length > 5) break;
  }
  const summary = items.slice(0, 5).join('\n');
  const chars = Array.from(summary);
  return chars.length > 240 || items.length > 5
    ? chars.slice(0, 240).join('') + '…\n完整日志请查看发布页。'
    : summary;
}

async function latestRelease(fetchRelease) {
  const res = await fetchRelease(api, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  const release = await res.json();
  const version = semver.valid(release.tag_name);
  if (!version || release.tag_name !== `v${version}` || semver.prerelease(version) ||
      release.draft || release.prerelease) {
    throw new Error('Invalid stable release');
  }
  return { version, changes: summarizeChanges(release.body) };
}

async function installUpdate(version, { getUpdater, show, status }) {
  const updater = getUpdater();
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.disableWebInstaller = true;
  updater.disableDifferentialDownload = true;
  // Pin both the manifest and the installer to the version the user approved.
  updater.setFeedURL({ provider: 'generic', url: `${releases}/download/v${version}/` });
  const controller = new AbortController();
  let token;
  const progress = ({ percent }) => status(`ArkMates · 正在下载 v${version} (${Math.floor(percent)}%)`);
  updater.on('download-progress', progress);
  let cancelled = false;
  const prompt = show({
    title: 'ArkMates 更新', message: `正在下载 ArkMates v${version}…`,
    detail: '可在托盘图标上查看下载进度。校验通过后将自动重启安装。',
    buttons: ['取消更新'], cancelId: 0, signal: controller.signal,
  }).then(() => {
    if (!controller.signal.aborted) {
      cancelled = true;
      token?.cancel();
    }
  });
  try {
    const result = await updater.checkForUpdates();
    if (cancelled) return;
    const info = result?.updateInfo;
    const file = info?.files?.[0];
    if (!result?.isUpdateAvailable || info.version !== version || info.files.length !== 1 ||
        file?.url !== `ArkMates-Setup-${version}.exe` || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)) {
      throw new Error('Unexpected update manifest');
    }
    token = result.cancellationToken;
    await updater.downloadUpdate(token);
    if (!cancelled) updater.quitAndInstall(true, true);
  } catch (error) {
    if (!cancelled) throw error;
  } finally {
    controller.abort();
    updater.off('download-progress', progress);
    status('ArkMates');
    await prompt;
  }
}

function createUpdateChecker(options) {
  const { current, configStore, installed, fetchRelease, show, open } = options;
  const message = opts => show({ title: 'ArkMates 更新', type: 'info', ...opts });
  let busy = false;
  return async function checkUpdates(manual = false) {
    if (busy) return;
    busy = true;
    try {
      let release;
      try {
        release = await latestRelease(fetchRelease);
      } catch {
        if (manual) await message({
          type: 'warning', message: '暂时无法检查更新',
          detail: '请检查网络连接，稍后再试。', buttons: ['知道了'],
        });
        return;
      }
      const { version, changes } = release;
      const page = `${releases}/tag/v${version}`;
      if (!semver.gt(version, current)) {
        if (!manual) return;
        const detail = current === version && changes ? `本次更新\n${changes}` : '';
        const result = await message({
          message: `当前已是最新版本 v${current}`, detail,
          buttons: detail ? ['知道了', '查看发布页'] : ['知道了'], cancelId: 0,
        });
        if (detail && result.response === 1) await open(page);
        return;
      }
      if (!manual && configStore.getAll().ignoredUpdateVersion === version) return;
      const buttons = [installed ? '自动更新' : '前往发布页', '下次启动提醒', '忽略此版本'];
      if (installed && changes) buttons.push('查看发布页');
      const { response } = await message({
        message: `发现新版本 ArkMates v${version}`,
        detail: [
          `当前版本 v${current}`,
          changes && `本次更新\n${changes}`,
          installed ? '自动更新会从 GitHub 下载安装包，校验后重启桌宠。请先保存正在编辑的内容。'
            : '请前往 GitHub 发布页下载适合你系统的版本。',
        ].filter(Boolean).join('\n\n'),
        buttons,
        defaultId: 1, cancelId: 1,
      });
      if (response === 3) return await open(page);
      if (response === 2) configStore.update({ ignoredUpdateVersion: version });
      if (response === 1 && configStore.getAll().ignoredUpdateVersion === version) {
        configStore.update({ ignoredUpdateVersion: '' });
      }
      if (response !== 0) return;
      if (!installed) return await open(page);
      try {
        await installUpdate(version, options);
      } catch {
        const fallback = await message({
          type: 'warning', message: '自动更新未完成',
          detail: '无法获取或校验更新包。可稍后重试，也可以前往 GitHub 手动下载。',
          buttons: ['前往发布页', '稍后再试'], cancelId: 1,
        });
        if (fallback.response === 0) await open(page);
      }
    } catch (error) {
      console.warn('Update action failed:', error.message);
    } finally {
      busy = false;
    }
  };
}

module.exports = { createUpdateChecker, isWindowsInstall, latestRelease, summarizeChanges };
