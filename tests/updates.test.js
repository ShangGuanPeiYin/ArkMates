const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createUpdateDownload, isWindowsInstall, latestRelease, downloadUrl, releasePage,
} = require('../src/main/updates');

const releaseBase = 'https://github.com/ShangGuanPeiYin/ArkMates/releases';
const version = '1.10.0';
const url = `${releaseBase}/download/v${version}/`;
const windows = { platform: 'win32', arch: 'x64', installed: true };
const exeName = 'ArkMates-Setup-1.10.0.exe';

function releaseFixture(name = exeName) {
  const file = { name, state: 'uploaded', size: 345, browser_download_url: 'https://example.org/untrusted' };
  const manifest = { name: 'latest.yml', state: 'uploaded', size: 75 };
  const release = {
    tag_name: 'v' + version, published_at: '2026-12-10T12:00:00Z', assets: [file, manifest],
    body: '## 本次更新\n### 优化\n- 渲染优化\n## 下载与安装\n- 安装步骤',
  };
  const fetch = async () => ({ ok: true, json: async () => release });
  return { release, fetch, file, manifest };
}

test('only installed Windows copies can self-update', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const exe = path.join(dir, 'ArkMates.exe');
  assert.equal(isWindowsInstall(true, 'win32', exe), false);
  fs.writeFileSync(path.join(dir, 'Uninstall ArkMates.exe'), '');
  assert.equal(isWindowsInstall(true, 'win32', exe), true);
  assert.equal(isWindowsInstall(false, 'win32', exe), false);
  assert.equal(isWindowsInstall(true, 'linux', exe), false);
  assert.equal(isWindowsInstall(true, 'darwin', exe), false);
});

test('each platform gets its published file, never a server-supplied link or another architecture', async () => {
  const targets = [
    [windows, exeName],
    [{ ...windows, installed: false }, 'ArkMates-1.10.0-win-x64.zip'],
    [{ platform: 'linux', arch: 'x64', appImage: false }, 'ArkMates-1.10.0-linux-amd64.deb'],
    [{ platform: 'linux', arch: 'x64', appImage: true }, 'ArkMates-1.10.0-linux-x86_64.AppImage'],
    [{ platform: 'darwin', arch: 'arm64' }, 'ArkMates-1.10.0-mac-arm64.dmg'],
    [{ platform: 'darwin', arch: 'x64' }, 'ArkMates-1.10.0-mac-x64.dmg'],
  ];
  for (const [options, filename] of targets) {
    const { release, fetch } = releaseFixture(filename);
    if (!options.installed) release.assets.pop();
    assert.deepEqual(await latestRelease(fetch, options), {
      version, changes: '【优化】渲染优化', size: 345, publishedAt: '2026-12-10T12:00:00.000Z',
    });
    assert.equal(downloadUrl(version, options), url + filename);
    release.assets[0].name = 'ArkMates-other-version.zip';
    await assert.rejects(latestRelease(fetch, options), /尚未上传/);
  }
  assert.equal(releasePage(), releaseBase);
  assert.equal(releasePage(version), releaseBase + '/tag/v1.10.0');
  assert.equal(downloadUrl(version, { platform: 'linux', arch: 'arm64' }), releasePage(version));
});

test('reject invalid versions, draft and prerelease metadata, failed requests and incomplete assets', async () => {
  for (const tag of ['1.10.0', 'v1.10.0-beta.1', 'v1.10.0+build', 'v1.10.0/other', null, '../latest']) {
    const { release, fetch } = releaseFixture();
    release.tag_name = tag;
    await assert.rejects(latestRelease(fetch, windows));
  }
  for (const unsafe of ['v1.10.0', '1.10.0-beta.1', '1.10.0/other', '../latest']) {
    assert.throws(() => releasePage(unsafe));
    assert.throws(() => downloadUrl(unsafe, windows));
  }
  for (const fields of [{ draft: true }, { prerelease: true }, { assets: [] }, { assets: null }]) {
    const { release, fetch } = releaseFixture();
    Object.assign(release, fields);
    await assert.rejects(latestRelease(fetch, windows));
  }
  for (const key of ['file', 'manifest']) {
    for (const fields of [{ state: 'new' }, { size: 0 }, { size: -1 }, { name: 'other' }]) {
      const fixture = releaseFixture();
      Object.assign(fixture[key], fields);
      await assert.rejects(latestRelease(fixture.fetch, windows), /尚未上传/);
    }
  }
  await assert.rejects(latestRelease(async () => ({ ok: false, status: 403 }), windows), /403/);
});

test('check requests only the official feed and honors shutdown cancellation', async () => {
  const controller = new AbortController();
  await assert.rejects(latestRelease(async (api, options) => {
    assert.equal(api, 'https://api.github.com/repos/ShangGuanPeiYin/ArkMates/releases/latest');
    assert.equal(options.credentials, 'omit');
    controller.abort();
    options.signal.throwIfAborted();
  }, { ...windows, signal: controller.signal }), { name: 'AbortError' });
});

function downloadFixture() {
  const calls = [], progress = [], errors = [], quit = [];
  const file = { url: exeName, sha512: Buffer.alloc(64).toString('base64') };
  const info = { version, files: [file] };
  const token = { cancel: () => calls.push('cancel') };
  const result = { isUpdateAvailable: true, cancellationToken: token, updateInfo: info };
  const updater = Object.assign(new EventEmitter(), {
    setFeedURL: feed => { assert.equal(feed.useMultipleRangeRequest, false); calls.push(feed.url); },
    checkForUpdates: async () => result,
    downloadUpdate: async arg => {
      assert.equal(arg, token);
      calls.push('download');
      return [exeName];
    },
    quitAndInstall: (...flags) => calls.push(flags),
    // Exercise the actual installed updater's quit logic without launching Electron.
    addQuitHandler: require('electron-updater/out/BaseUpdater').BaseUpdater.prototype.addQuitHandler,
    app: { onQuit: handler => quit.push(handler) },
    _logger: { info() {} },
    install: (...flags) => calls.push(flags),
  });
  const download = createUpdateDownload({
    getUpdater: () => { calls.push('load'); return updater; },
    onProgress: data => progress.push(data),
    onInstallError: error => errors.push(error),
  });
  return { calls, progress, errors, quit, file, info, result, updater, download };
}

test('lazy download checks a pinned feed, deduplicates and waits for installation approval', async () => {
  const { calls, quit, updater, download } = downloadFixture();
  assert.throws(() => download.install(), /尚未准备好/);
  assert.throws(() => download.setInstallOnQuit(true), /尚未准备好/);
  assert.deepEqual(calls, []);
  const task = download.start(version);
  assert.equal(download.start(version), task);
  await assert.rejects(download.start('1.11.0'), /正在下载/);
  assert.equal(await task, true);
  assert.deepEqual(calls, ['load', url, 'download']);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.disableWebInstaller, true);
  assert.equal(updater.disableDifferentialDownload, false);
  assert.equal(updater.listenerCount('download-progress'), 0);
  assert.deepEqual(quit, []);
  download.install();
  assert.deepEqual(calls.at(-1), [true, true]);
  assert.throws(() => download.install());
});

test('opt-in after download registers one real quit handler, honors revocation and skips failed exits', async () => {
  for (const [enable, code, install] of [[true, 0, true], [false, 0, false], [true, 1, false]]) {
    const { calls, quit, download } = downloadFixture();
    await download.start(version);
    download.setInstallOnQuit(true);
    download.setInstallOnQuit(enable);
    assert.equal(quit.length, 1);
    quit[0](code);
    assert.deepEqual(calls.at(-1), install ? [true, false] : 'download');
  }
});

test('a new download or explicit install invalidates the prior install-on-quit selection', async () => {
  for (const repeat of [false, true]) {
    const { calls, quit, download } = downloadFixture();
    await download.start(version);
    download.setInstallOnQuit(true);
    if (repeat) await download.start(version);
    else download.install();
    quit[0](0);
    assert.deepEqual(calls.at(-1), repeat ? 'download' : [true, true]);
  }
});

test('progress is bounded, throttled and detached after success', async t => {
  const { progress, updater, download } = downloadFixture();
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const emit = percent => updater.emit('download-progress', {
    percent, transferred: 20, total: 80, bytesPerSecond: 42, extra: 'discarded',
  });
  updater.downloadUpdate = async () => {
    emit(0);
    time = 30;
    emit(1);
    time = 260;
    emit(25);
    emit(100);
    return [exeName];
  };
  await download.start(version);
  emit(50);
  assert.deepEqual(progress.map(p => p.percent), [0, 25, 100]);
  assert.deepEqual(progress[1], { percent: 25, transferred: 20, total: 80, bytesPerSecond: 42 });
});

test('cancellation before the manifest arrives never starts the installer download', async () => {
  const { download, calls } = downloadFixture();
  const task = download.start(version);
  download.cancel();
  assert.equal(await task, false);
  assert.deepEqual(calls, ['load', url]);
  assert.throws(() => download.install());
  assert.equal(await download.start(version), true);
});

test('cancel once during transfer, suppress late notifications and support retry', async () => {
  for (const reject of [false, true]) {
    const { updater, download, progress, calls } = downloadFixture();
    const initial = updater.downloadUpdate;
    updater.downloadUpdate = async () => {
      download.cancel();
      download.cancel();
      updater.emit('download-progress', { percent: 100 });
      if (reject) throw new Error('cancelled');
      return [exeName];
    };
    assert.equal(await download.start(version), false);
    assert.equal(calls.filter(call => call === 'cancel').length, 1);
    assert.deepEqual(progress, []);
    assert.equal(updater.listenerCount('download-progress'), 0);
    assert.throws(() => download.install());
    updater.downloadUpdate = initial;
    assert.equal(await download.start(version), true);
  }
});

test('reject wrong feeds, unexpected installer paths, unavailable, malformed or corrupt packages', async () => {
  for (const change of [
    ({ info }) => { info.version = '1.9.0'; },
    ({ file }) => { file.url = 'https://example.org/app.exe'; },
    ({ file }) => { delete file.sha512; },
    ({ info }) => { info.files.push({}); },
    ({ info }) => { info.packages = { x64: {} }; },
    ({ result }) => { result.isUpdateAvailable = false; },
    ({ updater }) => { updater.downloadUpdate = async () => ['other.exe']; },
    ({ updater }) => { updater.downloadUpdate = async () => { throw new Error('SHA512'); }; },
  ]) {
    const fixture = downloadFixture();
    change(fixture);
    await assert.rejects(fixture.download.start(version));
    assert.deepEqual(fixture.calls, ['load', url]);
    assert.equal(fixture.updater.listenerCount('download-progress'), 0);
    assert.throws(() => fixture.download.install());
    assert.throws(() => fixture.download.setInstallOnQuit(true));
  }
});

test('install failures reported synchronously or by a later event permit retry', async () => {
  for (const sync of [true, false]) {
    const { updater, download, errors } = downloadFixture();
    await download.start(version);
    const error = new Error('installation failed');
    updater.quitAndInstall = () => {
      if (sync) updater.emit('error', error);
      else setImmediate(() => updater.emit('error', error));
    };
    if (sync) assert.throws(() => download.install(), error);
    else download.install();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(errors, sync ? [] : [error]);
    assert.equal(updater.listenerCount('error'), 0);
    assert.equal(await download.start(version), true);
  }
});

test('a cleaned update cache does not quit the application or retain install consent', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-stale-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { calls, updater, download } = downloadFixture();
  await download.start(version);
  updater.installerPath = path.join(dir, exeName);
  download.setInstallOnQuit(true);
  assert.throws(() => download.install(), /重新下载/);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(calls.at(-1), 'download');
  assert.throws(() => download.install(), /尚未准备好/);
});
