const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { createUpdateManager } = require('../src/main/updateManager');
const { readActiveRecord } = require('../src/main/appRuntime');
const { appArchiveName, assetsArchiveName, UPDATE_MANIFEST_FILE } = require('../src/main/incrementalUpdate');
const { packTarGz } = require('../src/main/tarGz');

const version = '2.1.2';
const exe = 'ArkMates-Setup-' + version + '.exe';
const dmg = 'ArkMates-' + version + '-mac-arm64.dmg';
const fullSize = 110 * 1024 ** 2;
const hash = 'a'.repeat(64);
const other = 'b'.repeat(64);

function fixture(t, installed = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-fallback-'));
  const app = appArchiveName(version);
  const archive = path.join(dir, app);
  const { size, sha256 } = packTarGz([
    { relPath: 'package.json', content: JSON.stringify({ version }) },
    { relPath: 'src/main/index.js', content: '// regression test' },
  ], archive);
  const assets = [exe, dmg, 'latest.yml', UPDATE_MANIFEST_FILE, app, assetsArchiveName(version)]
    .map(name => ({ name, state: 'uploaded', size: name === app ? size : fullSize }));
  const f = {
    dir, size, saved: null, shown: [], opened: [], fullDownloads: 0, manifestHits: 0, appHits: 0,
    quits: 0, restarts: 0, failures: [],
    file: { url: exe, sha512: Buffer.alloc(64).toString('base64'), size: fullSize },
    manifest: {
      schema: 1, version, runtimeHash: hash, app: { file: app, size, sha256 },
      assets: { file: assetsArchiveName(version), size: 500, hash, sha256: hash },
    },
    state: () => f.manager.state(),
    async settle() {
      const deadline = Date.now() + 5000;
      while (f.state().phase === 'downloading') {
        assert.ok(Date.now() < deadline, 'transfer should finish');
        await wait(5);
      }
    },
    async act(name, value) {
      await f.manager.action(name, value);
      await f.settle();
    },
    restart() {
      f.manager?.stop();
      f.manager = createUpdateManager(options);
    },
  };
  const updater = Object.assign(new EventEmitter(), {
    setFeedURL() {},
    checkForUpdates: async () => ({
      isUpdateAvailable: true, cancellationToken: { cancel() {} },
      updateInfo: { version, files: [f.file] },
    }),
    downloadUpdate: async () => { f.fullDownloads++; return [exe]; },
  });
  const options = {
    current: '2.1.1', installed, portable: !installed,
    platform: installed ? 'win32' : 'darwin', arch: installed ? 'x64' : 'arm64',
    runtime: { runtimeHash: hash, assetsHash: hash }, userDataDir: dir,
    store: { read: () => f.saved, write: data => { f.saved = structuredClone(data); } },
    fetchRelease: async url => {
      if (url.endsWith('/latest')) return Response.json({ tag_name: 'v' + version, assets });
      if (url.endsWith(UPDATE_MANIFEST_FILE)) {
        f.manifestHits++;
        if (f.changeRuntime && f.manifestHits > 1) return Response.json({ ...f.manifest, runtimeHash: other });
        if (f.manifest) return Response.json(f.manifest);
      }
      if (url.endsWith(app)) {
        f.appHits++;
        if (!f.archiveMissing) return new Response(fs.readFileSync(archive));
      }
      return new Response(null, { status: 404 });
    },
    getUpdater: () => updater, show: manual => f.shown.push(manual), hide() {}, changed() {},
    isQuiet: async () => true, open: async url => { f.opened.push(url); }, confirm: async () => true,
    requestQuit: () => f.quits++, relaunch: () => f.restarts++,
    onCommitError: restarting => f.failures.push(restarting),
  };
  f.restart();
  t.after(() => { f.manager.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  return f;
}

test('a missing second manifest preserves the selected incremental offer until explicit full fallback', async t => {
  const f = fixture(t);
  await f.manager.check(true);
  assert.equal(f.state().release.size, f.size);
  f.restart();
  assert.equal(f.state().release.fullSize, fullSize);
  const manifest = f.manifest;
  f.manifest = null;
  await f.act('download');
  assert.equal(f.state().phase, 'error');
  assert.equal(f.state().canRetryDownload, true);
  assert.equal(f.fullDownloads, 0);
  f.manifest = manifest;
  f.archiveMissing = true;
  await f.act('retry');
  assert.equal(f.appHits, 1);
  assert.equal(f.state().phase, 'error');
  assert.equal(f.state().release.incremental, true);
  assert.equal(f.fullDownloads, 0);
  await f.act('full');
  assert.equal(f.manifestHits, 3);
  assert.equal(f.fullDownloads, 1);
  assert.equal(f.state().phase, 'ready');
  assert.equal(f.state().release.incremental, undefined);
  assert.equal(f.state().release.size, fullSize);
});

test('automatic checks and a changed runtime never silently start a full installer or a browser', async t => {
  for (const installed of [true, false]) {
    const f = fixture(t, installed);
    f.changeRuntime = true;
    await f.act('preferences', { autoDownload: true });
    await f.manager.check(false);
    await f.settle();
    assert.equal(f.manifestHits, 2);
    assert.equal(f.state().phase, 'available');
    assert.equal(f.state().release.incremental, undefined);
    assert.equal(f.state().release.size, fullSize);
    assert.equal(f.fullDownloads, 0);
    assert.deepEqual(f.opened, []);
    assert.deepEqual(f.shown, []);
    await f.act('download');
    assert.equal(f.manifestHits, 2);
    if (installed) assert.equal(f.fullDownloads, 1);
    else assert.ok(f.opened[0].endsWith('/' + dmg));
  }
});

test('a full offer stays full when the manifest returns, and a changed installer size requires confirmation', async t => {
  const f = fixture(t);
  await f.act('preferences', { autoDownload: true });
  const manifest = f.manifest;
  f.manifest = null;
  await f.manager.check(false);
  await f.settle();
  assert.equal(f.state().phase, 'available');
  assert.equal(f.fullDownloads, 0);
  f.manifest = manifest;
  f.file.size++;
  await f.act('download');
  assert.equal(f.state().phase, 'error');
  assert.equal(f.state().release.size, fullSize + 1);
  assert.equal(f.fullDownloads, 0);
  await f.act('retry');
  assert.equal(f.fullDownloads, 1);
  assert.equal(f.manifestHits, 1);
  assert.equal(f.state().phase, 'ready');
});

test('a changed resource plan requires confirmation and portable fallback opens the exact target only on click', async t => {
  const f = fixture(t, false);
  await f.manager.check(true);
  f.manifest.assets.hash = other;
  await f.act('download');
  assert.equal(f.state().phase, 'error');
  assert.equal(f.state().release.size, f.size + 500);
  assert.equal(f.appHits, 0);
  assert.deepEqual(f.opened, []);
  await f.act('full');
  assert.equal(f.state().phase, 'available');
  assert.equal(f.state().release.size, fullSize);
  assert.equal(f.state().release.incremental, undefined);
  assert.equal(f.opened.length, 1);
  assert.ok(f.opened[0].endsWith('/' + dmg));
  assert.equal(f.fullDownloads, 0);
});

test('cancelled restart preserves previous install-on-quit consent in the manager and downloader', async t => {
  const f = fixture(t);
  await f.manager.check(true);
  await f.act('download');
  await f.act('onQuit');
  await f.act('install');
  assert.equal(f.manager.cancelPendingInstall(), true);
  assert.equal(f.state().installing, false);
  assert.equal(f.state().installOnQuit, true);
  assert.equal(f.manager.commitOnQuit(), true);
  assert.equal(readActiveRecord(f.dir).version, version);
  assert.equal(f.restarts, 0);
});

test('failed activation reports the failure and relaunches only after an explicit restart request', async t => {
  for (const restart of [true, false]) {
    const f = fixture(t);
    await f.manager.check(true);
    await f.act('download');
    await f.act(restart ? 'install' : 'onQuit');
    assert.equal(f.quits, restart ? 1 : 0);
    if (restart) {
      const rename = fs.renameSync;
      t.mock.method(fs, 'renameSync', (from, to) => {
        if (to === path.join(f.dir, 'incremental', 'active.json')) throw new Error('write failed');
        return rename(from, to);
      });
    } else {
      fs.rmSync(path.join(f.dir, 'incremental', 'versions'), { recursive: true });
    }
    f.manager.stop();
    assert.equal(f.manager.commitOnQuit(), false);
    assert.equal(f.manager.commitOnQuit(), false);
    assert.deepEqual(f.failures, [restart]);
    assert.equal(readActiveRecord(f.dir), null);
    assert.equal(f.restarts, restart ? 1 : 0);
  }
});

test('losing runtime metadata discards an incremental offer instead of showing its size for a full installer', () => {
  const { loadState } = require('../src/main/updateState');
  const target = 'win32-x64';
  const saved = { target, release: { version, size: 700, incremental: true, fullSize } };
  const options = { current: '2.1.1', installed: true, target };
  assert.equal(loadState(saved, options).release, null);
  assert.equal(loadState(saved, { ...options, canIncremental: true }).release.fullSize, fullSize);
});
