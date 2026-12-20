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

function validateVersion(version) {
  if (typeof version !== 'string' || semver.valid(version) !== version || semver.prerelease(version)) {
    throw new Error('版本号无效');
  }
  return version;
}

function releasePage(version) {
  return version === undefined ? releases : `${releases}/tag/v${validateVersion(version)}`;
}

function downloadBase(version) {
  return `${releases}/download/v${validateVersion(version)}/`;
}

function packageName(version, {
  platform = process.platform, arch = process.arch, installed, appImage = Boolean(process.env.APPIMAGE),
} = {}) {
  if (platform === 'win32' && arch === 'x64') {
    return installed ? `ArkMates-Setup-${version}.exe` : `ArkMates-${version}-win-x64.zip`;
  }
  if (platform === 'linux' && arch === 'x64') {
    return `ArkMates-${version}-linux-${appImage ? 'x86_64.AppImage' : 'amd64.deb'}`;
  }
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) {
    return `ArkMates-${version}-mac-${arch}.dmg`;
  }
  return null;
}

// Build links locally rather than opening arbitrary URLs from release metadata.
function downloadUrl(version, options) {
  const name = packageName(validateVersion(version), options);
  return name ? downloadBase(version) + name : releasePage(version);
}

async function latestRelease(fetchRelease, options = {}) {
  const timeout = AbortSignal.timeout(12000);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const res = await fetchRelease(api, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store', credentials: 'omit', signal,
  });
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  const release = await res.json();
  const version = validateVersion(semver.valid(release?.tag_name));
  if (release.tag_name !== `v${version}` || release.draft || release.prerelease) {
    throw new Error('无效的正式版信息');
  }
  const name = packageName(version, options);
  const uploaded = asset => asset?.state === 'uploaded' && Number.isSafeInteger(asset.size) && asset.size > 0;
  const assets = Array.isArray(release.assets) ? release.assets.filter(uploaded) : [];
  const file = assets.find(asset => asset.name === name);
  if (!assets.length || (name && !file) ||
      (options.installed && !assets.some(asset => asset.name === 'latest.yml'))) {
    throw new Error('新版本文件尚未上传完成，请稍后重试');
  }
  const date = Date.parse(release.published_at);
  return {
    version,
    changes: summarizeChanges(release.body),
    publishedAt: Number.isFinite(date) ? new Date(date).toISOString() : '',
    size: file?.size || 0,
  };
}

function checkManifest(result, version) {
  const info = result?.updateInfo;
  const file = info?.files?.[0];
  if (!result?.isUpdateAvailable || info?.version !== version || !Array.isArray(info.files) ||
      info.files.length !== 1 || file?.url !== `ArkMates-Setup-${version}.exe` ||
      typeof file.sha512 !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) ||
      info.packages || typeof result.cancellationToken?.cancel !== 'function') {
    throw new Error('更新清单与目标安装包不符，请前往发布页手动下载');
  }
  return file.url;
}

function createUpdateDownload({ getUpdater, onProgress, onInstallError }) {
  let active = null;
  let ready = null;
  let installing = false;

  async function download(task) {
    const updater = getUpdater();
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.disableWebInstaller = true;
    updater.disableDifferentialDownload = false;
    updater.setFeedURL({ provider: 'generic', url: downloadBase(task.version), useMultipleRangeRequest: false });

    let lastProgress = -Infinity;
    const progress = ({ percent, transferred, total, bytesPerSecond }) => {
      if (task.cancelled || task !== active) return;
      const now = performance.now();
      if (now - lastProgress < 250 && percent < 100) return;
      lastProgress = now;
      const positive = n => Number.isFinite(n) && n > 0 ? n : 0;
      onProgress?.({
        percent: Math.min(100, positive(percent)), transferred: positive(transferred),
        total: positive(total), bytesPerSecond: positive(bytesPerSecond),
      });
    };

    // electron-updater supplies a cancellation token only after reading latest.yml.
    // Keep the task exclusive until its own check/download promise has settled.
    const result = await updater.checkForUpdates();
    if (task.cancelled) return false;
    const file = checkManifest(result, task.version);
    task.token = result.cancellationToken;
    updater.on('download-progress', progress);
    try {
      // downloadUpdate resolves only after the updater's SHA-512 verification.
      const paths = await updater.downloadUpdate(task.token);
      if (task.cancelled) return false;
      if (!Array.isArray(paths) || paths.length !== 1 || path.win32.basename(paths[0]) !== file) {
        throw new Error('下载的安装包与目标版本不符');
      }
      ready = updater;
      return true;
    } finally {
      updater.off('download-progress', progress);
    }
  }

  function start(version) {
    if (active) {
      if (active.version === version) return active.promise;
      return Promise.reject(new Error('已有更新正在下载'));
    }
    if (installing) return Promise.reject(new Error('更新正在安装'));
    if (ready) ready.autoInstallOnAppQuit = false;
    ready = null;
    const task = { version, cancelled: false, token: null };
    active = task;
    task.promise = download(task).catch(error => {
      if (task.cancelled) return false;
      throw error;
    }).finally(() => { active = null; });
    return task.promise;
  }

  function cancel() {
    if (!active || active.cancelled) return;
    active.cancelled = true;
    active.token?.cancel();
  }

  function setInstallOnQuit(enabled) {
    if (!ready || installing) {
      if (enabled) throw new Error('安装包尚未准备好');
      return;
    }
    ready.autoInstallOnAppQuit = enabled === true;
    if (!ready.autoInstallOnAppQuit) return;
    try {
      // BaseUpdater 6.8.11 registers its quit listener at download completion
      // only if already opted in. Register it now, after explicit consent.
      // It rechecks the flag and requires a successful exit before installing.
      ready.addQuitHandler();
    } catch (error) {
      ready.autoInstallOnAppQuit = false;
      throw error;
    }
  }

  function install() {
    if (!ready || installing) throw new Error('安装包尚未准备好');
    const updater = ready;
    updater.autoInstallOnAppQuit = false;
    // A user can postpone a verified download for days. If the cache has
    // been cleaned, keep ArkMates open so they can retry the download.
    if (updater.installerPath && !fs.statSync(updater.installerPath, { throwIfNoEntry: false })?.isFile()) {
      ready = null;
      throw new Error('本地安装包已失效，请重新下载');
    }
    installing = true;
    // quitAndInstall returns void. It can emit an error during the call or
    // later if the Windows installer fails to spawn.
    let immediateError;
    let calling = true;
    const failed = error => {
      installing = false;
      ready = null;
      if (calling) immediateError = error;
      else onInstallError?.(error);
    };
    updater.once('error', failed);
    try {
      updater.quitAndInstall(true, true);
      if (immediateError) throw immediateError;
    } catch (error) {
      updater.off('error', failed);
      installing = false;
      ready = null;
      throw error;
    } finally {
      calling = false;
    }
  }

  return { start, cancel, install, setInstallOnQuit };
}

module.exports = {
  isWindowsInstall, summarizeChanges, latestRelease, releasePage, downloadUrl, createUpdateDownload,
};
