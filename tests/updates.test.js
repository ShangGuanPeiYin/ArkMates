const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore } = require('../src/main/configStore');
const { createUpdateChecker, isWindowsInstall } = require('../src/main/updates');

function setup(t, choices = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = path.join(dir, 'config.json');
  const messages = [], opened = [], calls = [];
  const release = { tag_name: 'v1.10.0' };
  const file = { url: 'ArkMates-Setup-1.10.0.exe', sha512: Buffer.alloc(64).toString('base64') };
  const token = { cancel: () => calls.push('cancel') };
  const updater = Object.assign(new EventEmitter(), {
    setFeedURL: feed => calls.push(feed.url),
    checkForUpdates: async () => ({
      isUpdateAvailable: true, cancellationToken: token, updateInfo: { version: '1.10.0', files: [file] },
    }),
    downloadUpdate: async () => calls.push('download'),
    quitAndInstall: (...flags) => calls.push(flags),
  });
  const options = {
    current: '1.9.9', configStore: new ConfigStore(config), installed: true,
    fetchRelease: async () => ({ ok: true, json: async () => release }),
    open: async url => opened.push(url),
    getUpdater: () => updater, status: () => {},
    show: async opts => {
      messages.push(opts);
      if (opts.signal) await new Promise(resolve => opts.signal.addEventListener('abort', resolve));
      return { response: opts.signal ? 0 : choices.shift() };
    },
  };
  return { options, messages, opened, calls, release, file, updater, config, dir };
}

test('only installed Windows copies can self-update', t => {
  const { dir } = setup(t);
  const exe = path.join(dir, 'ArkMates.exe');
  assert.equal(isWindowsInstall(true, 'win32', exe), false);
  fs.writeFileSync(path.join(dir, 'Uninstall ArkMates.exe'), '');
  assert.equal(isWindowsInstall(true, 'win32', exe), true);
  assert.equal(isWindowsInstall(false, 'win32', exe), false);
  assert.equal(isWindowsInstall(true, 'linux', exe), false);
  assert.equal(isWindowsInstall(true, 'darwin', exe), false);
});

test('startup is quiet for invalid, draft, prerelease, same, older or unreachable releases', async t => {
  const { options, messages, release } = setup(t);
  const check = createUpdateChecker(options);
  for (const tag of ['v1.10.0-beta.1', 'v1.9.9', 'v1.7.3', '../latest', null]) {
    release.tag_name = tag;
    await check();
  }
  release.tag_name = 'v1.10.0';
  release.draft = true;
  await check();
  release.draft = false;
  release.prerelease = true;
  await check();
  options.fetchRelease = async () => { throw new Error('offline'); };
  const offline = createUpdateChecker(options);
  await offline();
  assert.equal(messages.length, 0);
  await offline(true);
  assert.equal(messages[0].type, 'warning');
});

test('ignore persists for one version, manual check bypasses it, later release prompts again', async t => {
  const { options, messages, release, calls, config } = setup(t, [2, 2, 1, 1]);
  await createUpdateChecker(options)();
  options.configStore = new ConfigStore(config);
  const check = createUpdateChecker(options);
  await check();
  assert.equal(messages.length, 1);
  await check(true);
  assert.equal(messages.length, 2);
  release.tag_name = 'v1.10.1';
  await check();
  await check();
  assert.equal(messages.length, 4);
  assert.deepEqual(calls, []);
});

test('portable builds open only the official release page, duplicate checks are suppressed', async t => {
  const { options, messages, opened, calls, release } = setup(t, [0]);
  options.installed = false;
  release.html_url = 'https://example.org';
  const check = createUpdateChecker(options);
  await Promise.all([check(), check()]);
  assert.equal(messages.length, 1);
  assert.deepEqual(opened, ['https://github.com/ShangGuanPeiYin/ArkMates/releases/tag/v1.10.0']);
  assert.deepEqual(calls, []);
});

test('explicit approval pins the feed, downloads, installs silently and restarts', async t => {
  const { options, calls, updater, messages } = setup(t, [0]);
  await createUpdateChecker(options)();
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.deepEqual(calls, [
    'https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v1.10.0/', 'download', [true, true],
  ]);
  assert.equal(updater.listenerCount('download-progress'), 0);
  assert.ok(messages[1].signal.aborted);
});

test('cancel during download never triggers install or a failure prompt', async t => {
  const { options, calls, updater, messages } = setup(t, [0]);
  const show = options.show;
  let cancel;
  options.show = opts => opts.signal ? new Promise(resolve => { cancel = resolve; }) : show(opts);
  updater.downloadUpdate = async () => {
    cancel();
    await new Promise(resolve => setImmediate(resolve));
    throw new Error('cancelled');
  };
  await createUpdateChecker(options)();
  assert.equal(calls.at(-1), 'cancel');
  assert.equal(messages.length, 1);
});

test('reject unexpected installer paths, missing checksums and failed verification', async t => {
  for (const failure of ['path', 'checksum', 'corrupt']) {
    const { options, file, calls, opened, updater } = setup(t, [0, 0]);
    if (failure === 'path') file.url = 'https://example.org/app.exe';
    if (failure === 'checksum') delete file.sha512;
    if (failure === 'corrupt') updater.downloadUpdate = async () => { throw new Error('SHA512'); };
    await createUpdateChecker(options)();
    assert.equal(calls.length, 1);
    assert.equal(opened.length, 1);
  }
});
