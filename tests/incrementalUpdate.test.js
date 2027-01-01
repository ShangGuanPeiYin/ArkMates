const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { packTarGz, unpackTarGz, sanitizeEntryPath } = require('../src/main/tarGz');
const {
  BOOTSTRAP_SCHEMA,
  UPDATE_MANIFEST_FILE,
  computeRuntimeHash,
  computeAppHash,
  computeFileEntriesHash,
  computeAssetsHash,
  verifyAppTree,
  verifyAssetsTree,
  buildRuntimeManifest,
  readRuntimeManifest,
  writeRuntimeManifest,
} = require('../src/main/runtimeManifest');
const {
  GLOBAL_KEY,
  readActiveRecord,
  activateStagedUpdate,
  resolveBootstrap,
  getEffectiveVersion,
  getBuiltinAssetsDir,
  getLocalRuntime,
  markBootHealthy,
} = require('../src/main/appRuntime');
const {
  appArchiveName,
  assetsArchiveName,
  validateUpdateManifest,
  planIncrementalUpdate,
  hasCachedAssets,
  stageIncrementalUpdate,
  verifyStagedUpdate,
} = require('../src/main/incrementalUpdate');
const { createUpdateDownload, latestRelease } = require('../src/main/updates');
const { createUpdateManager } = require('../src/main/updateManager');
const { updateText } = require('../src/renderer/updateUI');

const settle = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

function makeTempDir(t, prefix = 'arkmates-inc-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFakeAppArchive(dir, version, extraFiles = []) {
  const archivePath = path.join(dir, appArchiveName(version));
  const entries = [
    { relPath: 'package.json', content: JSON.stringify({ name: 'ark-ai-pet', version }) },
    { relPath: 'src/main/index.js', content: `module.exports = { booted: '${version}' };` },
    { relPath: 'CHANGELOG.md', content: `## v${version}\n### 优化\n- 增量测试\n` },
    ...extraFiles,
  ];
  const info = packTarGz(entries, archivePath);
  return { archivePath, ...info, bytes: fs.readFileSync(archivePath) };
}

function makeFakeAssetsArchive(dir, version, assetsMap) {
  const staging = path.join(dir, 'src-assets-' + version);
  const entries = [];
  for (const [relPath, content] of Object.entries(assetsMap)) {
    const filePath = path.join(staging, relPath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
    entries.push({ relPath, filePath });
  }
  const assetsHash = computeAssetsHash(staging);
  const archivePath = path.join(dir, assetsArchiveName(version));
  const info = packTarGz(entries, archivePath);
  return { archivePath, assetsHash, ...info, bytes: fs.readFileSync(archivePath) };
}

function mockFetchMap(map, hits = []) {
  return async (url, options = {}) => {
    hits.push(url);
    if (options.signal?.aborted) {
      throw options.signal.reason || new DOMException('Aborted', 'AbortError');
    }
    const entry = map.get(url);
    if (!entry) return { ok: false, status: 404 };
    if (typeof entry === 'function') return entry(url, options);
    if (Buffer.isBuffer(entry)) {
      return {
        ok: true,
        status: 200,
        body: new ReadableStream({
          start(controller) {
            const half = Math.max(1, Math.floor(entry.length / 2));
            controller.enqueue(entry.subarray(0, half));
            if (half < entry.length) controller.enqueue(entry.subarray(half));
            controller.close();
          },
        }),
      };
    }
    return { ok: true, status: 200, json: async () => entry };
  };
}

test('tarGz packs deterministically, supports long paths, and blocks path traversal', async t => {
  const dir = makeTempDir(t);
  const longRel = 'deep/' + 'segment_'.repeat(16) + 'file.bin';
  const binary = Buffer.from([0, 1, 2, 255, 128, 64, 32, 16]);
  const a1 = path.join(dir, 'a1.tar.gz');
  const a2 = path.join(dir, 'a2.tar.gz');
  const entries = [
    { relPath: 'b/hello.txt', content: 'hello world' },
    { relPath: longRel, content: binary },
  ];
  const p1 = packTarGz(entries, a1);
  const p2 = packTarGz([...entries].reverse(), a2);
  assert.equal(p1.sha256, p2.sha256);
  assert.equal(p1.size, p2.size);

  const out = path.join(dir, 'out');
  const extracted = await unpackTarGz(a1, out);
  assert.equal(extracted.files, 2);
  assert.equal(fs.readFileSync(path.join(out, 'b/hello.txt'), 'utf8'), 'hello world');
  assert.ok(fs.readFileSync(path.join(out, longRel)).equals(binary));

  for (const bad of ['../escape.txt', '/etc/passwd', 'C:\\evil.exe', 'a/../../b', 'a\0b']) {
    assert.throws(() => sanitizeEntryPath(bad));
  }
});

test('runtimeManifest computes stable cross-platform runtimeHash and detects dependency/asset changes', t => {
  const dir = makeTempDir(t);
  const assetsDir = path.join(dir, 'assets');
  fs.mkdirSync(path.join(assetsDir, 'furniture'), { recursive: true });
  fs.mkdirSync(path.join(assetsDir, 'animation-patches'), { recursive: true });
  fs.writeFileSync(path.join(assetsDir, 'icon.png'), 'icon-v1');
  fs.writeFileSync(path.join(assetsDir, 'furniture', 'manifest.json'), '{}');
  fs.writeFileSync(path.join(assetsDir, 'furniture', 'furni_test_01.back.webp'), 'webp-1');
  fs.writeFileSync(path.join(assetsDir, 'ignored.txt'), 'not-packaged');

  const pkg = { version: '2.0.5', dependencies: { koffi: '3.5.0', semver: '7.7.4' }, devDependencies: { electron: '36.9.5' } };
  const lock = { packages: { 'node_modules/electron': { version: '36.9.5' }, 'node_modules/koffi': { version: '3.5.0' }, 'node_modules/semver': { version: '7.7.4' } } };

  const m1 = buildRuntimeManifest({ pkg, lock, assetsDir });
  const m2 = buildRuntimeManifest({ pkg: { ...pkg, version: '2.0.6' }, lock, assetsDir });
  assert.equal(m1.runtimeHash, m2.runtimeHash);
  assert.equal(m1.assetsHash, m2.assetsHash);

  // Changing an ignored asset does not change assetsHash; changing a packaged asset does.
  fs.writeFileSync(path.join(assetsDir, 'ignored.txt'), 'changed');
  assert.equal(computeAssetsHash(assetsDir), m1.assetsHash);
  fs.writeFileSync(path.join(assetsDir, 'furniture', 'furni_test_01.back.webp'), 'webp-2');
  assert.notEqual(computeAssetsHash(assetsDir), m1.assetsHash);

  // Changing Electron or koffi version changes runtimeHash.
  const hElectron = computeRuntimeHash({ electronVersion: '37.0.0', dependencies: { koffi: '3.5.0', semver: '7.7.4' } });
  const hKoffi = computeRuntimeHash({ electronVersion: '36.9.5', dependencies: { koffi: '3.6.0', semver: '7.7.4' } });
  assert.notEqual(hElectron, m1.runtimeHash);
  assert.notEqual(hKoffi, m1.runtimeHash);

  const resDir = path.join(dir, 'resources');
  writeRuntimeManifest(resDir, m1);
  assert.deepEqual(readRuntimeManifest(resDir), m1);
});

test('runtime fingerprint includes installed startup code and the complete production lock graph', t => {
  const mainDir = makeTempDir(t);
  const files = ['bootstrap.js', 'appRuntime.js', 'runtimeManifest.js', 'relaunchApp.js'];
  for (const name of files) fs.writeFileSync(path.join(mainDir, name), 'line 1\nline 2\n');
  const packages = {
    '': { version: '2.1.1' },
    'node_modules/a': { version: '1.0.0' },
    'node_modules/a/node_modules/b': { version: '1.1.0', integrity: 'old' },
    'node_modules/c': { version: '1.0.0', optional: true, os: ['win32'] },
    'node_modules/d': { version: '1.0.0', dev: true },
  };
  const hash = (graph = packages) => computeRuntimeHash({
    mainDir, lock: { packages: graph }, electronVersion: '36.9.5', dependencies: { a: '1.0.0' },
  });
  const baseline = hash();
  packages[''].version = '2.1.2';
  packages['node_modules/d'].version = '2.0.0';
  assert.equal(hash(Object.fromEntries(Object.entries(packages).reverse())), baseline);
  const nested = packages['node_modules/a/node_modules/b'];
  nested.version = '1.1.1';
  assert.notEqual(hash(), baseline);
  nested.version = '1.1.0';
  nested.integrity = 'new';
  assert.notEqual(hash(), baseline);
  nested.integrity = 'old';
  packages['node_modules/c'].version = '1.0.1';
  assert.notEqual(hash(), baseline);
  packages['node_modules/c'].version = '1.0.0';
  for (const name of files) {
    const file = path.join(mainDir, name);
    fs.writeFileSync(file, 'line 1\r\nline 2\r\n');
    assert.equal(hash(), baseline);
    fs.writeFileSync(file, 'changed');
    assert.notEqual(hash(), baseline, name);
    fs.writeFileSync(file, 'line 1\nline 2\n');
  }
});

test('boot-time tree checks distinguish missing files from temporarily unreadable ones', t => {
  const dir = makeTempDir(t);
  const digest = 'a'.repeat(64);
  const lstat = fs.lstatSync;
  let code;
  t.mock.method(fs, 'lstatSync', (target, ...args) => {
    if (target === dir) throw Object.assign(new Error(code), { code });
    return lstat(target, ...args);
  });
  for (const verify of [verifyAppTree, verifyAssetsTree]) {
    for (code of ['EIO', 'EPERM', 'EACCES']) {
      assert.equal(verify(dir, digest), false);
      assert.throws(() => verify(dir, digest, { strictIO: true }), { code });
    }
    for (code of ['ENOENT', 'ENOTDIR']) {
      assert.equal(verify(dir, digest, { strictIO: true }), false);
    }
  }
});

test('bootstrap loads staged overlay, clears bootAttempts on healthy boot, and rolls back on crashes or full upgrades', t => {
  const dir = makeTempDir(t);
  const userDataDir = path.join(dir, 'userData');
  const resourcesDir = path.join(dir, 'resources');
  const baseAppDir = path.join(dir, 'base-app');
  t.after(() => { delete globalThis[GLOBAL_KEY]; });

  const runtimeHash = crypto.createHash('sha256').update('rt-1').digest('hex');
  const assetsHash1 = crypto.createHash('sha256').update('assets-1').digest('hex');
  const assetsHash2 = computeFileEntriesHash([{ relPath: 'icon.png', content: Buffer.from('new-icon') }]);
  const builtin = { schema: BOOTSTRAP_SCHEMA, version: '2.0.5', runtimeHash, assetsHash: assetsHash1 };
  writeRuntimeManifest(resourcesDir, builtin);

  // Prepare v2.0.6 overlay (with updated assets) and v2.0.7 overlay (which crashes).
  const app206 = path.join(userDataDir, 'incremental', 'versions', 'v2.0.6', 'app');
  fs.mkdirSync(path.join(app206, 'src', 'main'), { recursive: true });
  fs.writeFileSync(path.join(app206, 'src', 'main', 'index.js'), '');
  fs.writeFileSync(path.join(app206, 'package.json'), '{"version":"2.0.6"}');
  const assets206 = path.join(userDataDir, 'incremental', 'assets', assetsHash2, 'assets');
  fs.mkdirSync(assets206, { recursive: true });
  fs.writeFileSync(path.join(assets206, 'icon.png'), 'new-icon');
  fs.writeFileSync(path.join(assets206, '..', '.complete'), assetsHash2 + '\n');

  activateStagedUpdate({
    userDataDir,
    version: '2.0.6',
    runtimeHash,
    assetsHash: assetsHash2,
    appHash: computeAppHash(app206),
    appRel: 'versions/v2.0.6/app',
    assetsRel: 'assets/' + assetsHash2,
  });

  const loaded = [];
  const registered = [];
  const boot = (opts = {}) => resolveBootstrap({
    packaged: true,
    userDataDir,
    resourcesDir,
    baseAppDir,
    baseVersion: builtin.version,
    loadEntry: entry => loaded.push(entry),
    registerBaseNodeModules: dirPath => registered.push(dirPath),
    ...opts,
  });

  // 1. Healthy boot into v2.0.6 overlay.
  const state1 = boot();
  assert.equal(state1.isOverlay, true);
  assert.equal(getEffectiveVersion(), '2.0.6');
  assert.equal(getBuiltinAssetsDir(), assets206);
  assert.equal(getLocalRuntime().assetsHash, assetsHash2);
  assert.equal(registered.at(-1), path.join(baseAppDir, 'node_modules'));
  assert.equal(readActiveRecord(userDataDir).bootAttempts, 1);
  markBootHealthy(userDataDir);
  assert.equal(readActiveRecord(userDataDir).bootAttempts, 0);

  // 2. Stage v2.0.7 which throws synchronously on boot -> immediate rollback to v2.0.6.
  const app207 = path.join(userDataDir, 'incremental', 'versions', 'v2.0.7', 'app');
  fs.mkdirSync(path.join(app207, 'src', 'main'), { recursive: true });
  fs.writeFileSync(path.join(app207, 'src', 'main', 'index.js'), '');
  fs.writeFileSync(path.join(app207, 'package.json'), '{"version":"2.0.7"}');
  activateStagedUpdate({
    userDataDir,
    version: '2.0.7',
    runtimeHash,
    assetsHash: assetsHash2,
    appHash: computeAppHash(app207),
    appRel: 'versions/v2.0.7/app',
    assetsRel: 'assets/' + assetsHash2,
  });

  const stateThrow = boot({
    loadEntry: entry => {
      loaded.push(entry);
      if (entry.includes('v2.0.7')) throw new Error('broken overlay');
    },
  });
  assert.equal(stateThrow.isOverlay, true);
  assert.equal(stateThrow.version, '2.0.6');
  assert.equal(loaded.at(-1), path.join(app206, 'src', 'main', 'index.js'));
  assert.equal(readActiveRecord(userDataDir).version, '2.0.6');

  // 3. Consecutive silent crashes before markBootHealthy() trigger rollback on 3rd launch.
  activateStagedUpdate({
    userDataDir,
    version: '2.0.7',
    runtimeHash,
    assetsHash: assetsHash2,
    appHash: computeAppHash(app207),
    appRel: 'versions/v2.0.7/app',
    assetsRel: 'assets/' + assetsHash2,
  });
  boot(); // bootAttempts -> 1 (no markBootHealthy)
  boot(); // bootAttempts -> 2 (no markBootHealthy)
  const stateRecovered = boot(); // >= 2 -> rolls back to previous v2.0.6
  assert.equal(stateRecovered.version, '2.0.6');
  assert.equal(readActiveRecord(userDataDir).version, '2.0.6');

  // 4. Installing a newer full package (v2.1.0) automatically retires the older v2.0.6 overlay.
  const newerBuiltin = { ...builtin, version: '2.1.0' };
  writeRuntimeManifest(resourcesDir, newerBuiltin);
  const stateUpgraded = boot({ baseVersion: '2.1.0', builtinManifest: newerBuiltin });
  assert.equal(stateUpgraded.isOverlay, false);
  assert.equal(stateUpgraded.version, '2.1.0');
  assert.equal(readActiveRecord(userDataDir), null);
});

test('cross-platform incremental update downloads only app.tar.gz when assets are unchanged (macOS, Linux, Windows)', async t => {
  const dir = makeTempDir(t);
  const version = '2.0.6';
  const runtimeHash = crypto.createHash('sha256').update('rt-shared').digest('hex');
  const appPack = makeFakeAppArchive(dir, version);
  const assetsPack = makeFakeAssetsArchive(dir, version, { 'icon.png': 'same-icon' });
  const manifest = {
    schema: BOOTSTRAP_SCHEMA,
    version,
    runtimeHash,
    app: { file: appArchiveName(version), size: appPack.size, sha256: appPack.sha256 },
    assets: { hash: assetsPack.assetsHash, file: assetsArchiveName(version), size: assetsPack.size, sha256: assetsPack.sha256 },
  };
  assert.deepEqual(validateUpdateManifest(manifest, version), manifest);

  const base = `https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v${version}/`;
  const api = 'https://api.github.com/repos/ShangGuanPeiYin/ArkMates/releases/latest';

  for (const platformCase of [
    { platform: 'win32', arch: 'x64', installed: false, portable: true, fullPkg: `ArkMates-${version}-win-x64.zip` },
    { platform: 'darwin', arch: 'arm64', installed: false, portable: true, fullPkg: `ArkMates-${version}-mac-arm64.dmg` },
    { platform: 'linux', arch: 'x64', installed: false, portable: true, fullPkg: `ArkMates-${version}-linux-amd64.deb` },
  ]) {
    const userDataDir = path.join(dir, `ud-${platformCase.platform}`);
    const localRuntime = { version: '2.0.5', runtimeHash, assetsHash: assetsPack.assetsHash };
    const hits = [];
    const responses = new Map([
      [api, {
        tag_name: 'v' + version,
        published_at: '2026-12-31T12:00:00Z',
        body: '## 本次更新\n### 优化\n- 跨平台增量更新\n',
        assets: [
          { name: platformCase.fullPkg, state: 'uploaded', size: 113_000_000 },
          { name: UPDATE_MANIFEST_FILE, state: 'uploaded', size: 512 },
          { name: appArchiveName(version), state: 'uploaded', size: appPack.size },
          { name: assetsArchiveName(version), state: 'uploaded', size: assetsPack.size },
        ],
      }],
      [base + UPDATE_MANIFEST_FILE, manifest],
      [base + appArchiveName(version), appPack.bytes],
      [base + assetsArchiveName(version), assetsPack.bytes],
    ]);
    const fetchFile = mockFetchMap(responses, hits);

    let relaunched = 0;
    let saved = null;
    const manager = createUpdateManager({
      current: '2.0.5',
      installed: platformCase.installed,
      portable: platformCase.portable,
      platform: platformCase.platform,
      arch: platformCase.arch,
      runtime: localRuntime,
      userDataDir,
      relaunch: () => { relaunched++; },
      store: { read: () => saved, write: data => { saved = structuredClone(data); } },
      fetchRelease: fetchFile,
      show() {}, hide() {}, changed() {}, open() { throw new Error('should not open browser for incremental'); },
      confirm: async () => true,
      getUpdater() { throw new Error('should not load electron-updater for incremental'); },
    });
    t.after(() => manager.stop());

    await manager.action('check');
    await settle();
    assert.equal(manager.state().phase, 'available');
    assert.equal(manager.state().release.incremental, true);
    assert.equal(manager.state().release.size, appPack.size);
    assert.equal(updateText(manager.state()).download, '增量更新');

    await manager.action('download');
    await waitFor(() => manager.state().phase !== 'downloading');
    assert.equal(manager.state().phase, 'ready');
    // Crucial: assets archive was NOT fetched because assetsHash matched!
    assert.ok(hits.includes(base + appArchiveName(version)));
    assert.ok(!hits.includes(base + assetsArchiveName(version)));

    // Opt-in install on quit commits active.json cleanly.
    await manager.action('onQuit');
    assert.equal(manager.state().installOnQuit, true);
    assert.equal(manager.commitOnQuit(), true);
    const active = readActiveRecord(userDataDir);
    assert.equal(active.version, version);
    assert.equal(active.assetsRel, null);

    // Explicit install commits and triggers relaunch.
    await manager.action('install');
    assert.equal(relaunched, 1);
  }
});

test('incremental update downloads and verifies assets.tar.gz only when assetsHash changes', async t => {
  const dir = makeTempDir(t);
  const version = '2.0.7';
  const runtimeHash = crypto.createHash('sha256').update('rt-shared').digest('hex');
  const oldAssetsHash = crypto.createHash('sha256').update('old-assets').digest('hex');
  const appPack = makeFakeAppArchive(dir, version);
  const assetsPack = makeFakeAssetsArchive(dir, version, {
    'icon.png': 'new-icon',
    'furniture/manifest.json': '{"items":[]}',
  });
  const manifest = {
    schema: BOOTSTRAP_SCHEMA,
    version,
    runtimeHash,
    app: { file: appArchiveName(version), size: appPack.size, sha256: appPack.sha256 },
    assets: { hash: assetsPack.assetsHash, file: assetsArchiveName(version), size: assetsPack.size, sha256: assetsPack.sha256 },
  };
  const base = `https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v${version}/`;
  const hits = [];
  const fetchFile = mockFetchMap(new Map([
    [base + UPDATE_MANIFEST_FILE, manifest],
    [base + appArchiveName(version), appPack.bytes],
    [base + assetsArchiveName(version), assetsPack.bytes],
  ]), hits);

  const userDataDir = path.join(dir, 'ud-assets');
  const progressEvents = [];
  let relaunched = 0;
  const dl = createUpdateDownload({
    fetchFile,
    userDataDir,
    localRuntime: { version: '2.0.6', runtimeHash, assetsHash: oldAssetsHash },
    canFullInstall: false,
    relaunch: () => { relaunched++; },
    onProgress: evt => progressEvents.push(evt),
  });

  assert.equal(await dl.start(version), true);
  assert.ok(hits.includes(base + appArchiveName(version)));
  assert.ok(hits.includes(base + assetsArchiveName(version)));
  assert.equal(progressEvents.at(-1).percent, 100);
  assert.equal(progressEvents.at(-1).total, appPack.size + assetsPack.size);

  dl.install();
  assert.equal(relaunched, 1);
  const active = readActiveRecord(userDataDir);
  assert.equal(active.assetsRel, 'assets/' + assetsPack.assetsHash);
  assert.equal(
    fs.readFileSync(path.join(userDataDir, 'incremental', active.assetsRel, 'assets', 'icon.png'), 'utf8'),
    'new-icon',
  );
});

test('runtimeHash mismatch falls back to electron-updater on Windows NSIS and to release URL on macOS/Linux', async t => {
  const dir = makeTempDir(t);
  const version = '2.1.0';
  const localHash = crypto.createHash('sha256').update('electron-36').digest('hex');
  const remoteHash = crypto.createHash('sha256').update('electron-37').digest('hex');
  const appPack = makeFakeAppArchive(dir, version);
  const assetsPack = makeFakeAssetsArchive(dir, version, { 'icon.png': 'x' });
  const manifest = {
    schema: BOOTSTRAP_SCHEMA,
    version,
    runtimeHash: remoteHash,
    app: { file: appArchiveName(version), size: appPack.size, sha256: appPack.sha256 },
    assets: { hash: assetsPack.assetsHash, file: assetsArchiveName(version), size: assetsPack.size, sha256: assetsPack.sha256 },
  };
  assert.equal(planIncrementalUpdate({ manifest, localRuntime: { runtimeHash: localHash, assetsHash: assetsPack.assetsHash } }), null);

  const base = `https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v${version}/`;
  const exeName = `ArkMates-Setup-${version}.exe`;
  const fetchFile = mockFetchMap(new Map([[base + UPDATE_MANIFEST_FILE, manifest]]));

  // Windows NSIS falls back transparently to electron-updater.
  const calls = [];
  const updater = Object.assign(new EventEmitter(), {
    setFeedURL: feed => calls.push(feed.url),
    checkForUpdates: async () => ({
      isUpdateAvailable: true,
      updateInfo: { version, files: [{ url: exeName, sha512: Buffer.alloc(64).toString('base64') }] },
      cancellationToken: { cancel() {} },
    }),
    downloadUpdate: async () => { calls.push('full-download'); return [exeName]; },
    quitAndInstall: () => calls.push('full-install'),
  });
  const winDl = createUpdateDownload({
    getUpdater: () => updater,
    fetchFile,
    userDataDir: path.join(dir, 'ud-win'),
    localRuntime: { version: '2.0.5', runtimeHash: localHash, assetsHash: assetsPack.assetsHash },
    canFullInstall: true,
  });
  assert.equal(await winDl.start(version), true);
  assert.deepEqual(calls, [base, 'full-download']);

  // macOS (canFullInstall: false) reports FULL_UPDATE_REQUIRED instead of using electron-updater.
  const macDl = createUpdateDownload({
    fetchFile,
    userDataDir: path.join(dir, 'ud-mac'),
    localRuntime: { version: '2.0.5', runtimeHash: localHash, assetsHash: assetsPack.assetsHash },
    canFullInstall: false,
  });
  await assert.rejects(macDl.start(version), err => err.code === 'FULL_UPDATE_REQUIRED');
});

test('incremental download rejects tampered SHA-256 and detects deleted staging cache before install', async t => {
  const dir = makeTempDir(t);
  const version = '2.0.8';
  const runtimeHash = crypto.createHash('sha256').update('rt-shared').digest('hex');
  const appPack = makeFakeAppArchive(dir, version);
  const assetsPack = makeFakeAssetsArchive(dir, version, { 'icon.png': 'x' });
  const base = `https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v${version}/`;
  const manifest = {
    schema: BOOTSTRAP_SCHEMA,
    version,
    runtimeHash,
    app: { file: appArchiveName(version), size: appPack.size, sha256: appPack.sha256 },
    assets: { hash: assetsPack.assetsHash, file: assetsArchiveName(version), size: assetsPack.size, sha256: assetsPack.sha256 },
  };

  // Tampered bytes fail SHA-256 check.
  const corrupted = Buffer.from(appPack.bytes);
  corrupted[0] ^= 0xff;
  const userDataDir = path.join(dir, 'ud-tamper');
  const badDl = createUpdateDownload({
    fetchFile: mockFetchMap(new Map([
      [base + UPDATE_MANIFEST_FILE, manifest],
      [base + appArchiveName(version), corrupted],
    ])),
    userDataDir,
    localRuntime: { version: '2.0.5', runtimeHash, assetsHash: assetsPack.assetsHash },
    canFullInstall: false,
  });
  await assert.rejects(badDl.start(version), /SHA-256/);
  assert.equal(readActiveRecord(userDataDir), null);

  // Deleted staging directory before install refuses to activate or relaunch.
  const goodDl = createUpdateDownload({
    fetchFile: mockFetchMap(new Map([
      [base + UPDATE_MANIFEST_FILE, manifest],
      [base + appArchiveName(version), appPack.bytes],
    ])),
    userDataDir,
    localRuntime: { version: '2.0.5', runtimeHash, assetsHash: assetsPack.assetsHash },
    canFullInstall: false,
    relaunch() { throw new Error('must not relaunch when cache is missing'); },
  });
  assert.equal(await goodDl.start(version), true);
  fs.rmSync(path.join(userDataDir, 'incremental', 'versions', 'v' + version), { recursive: true, force: true });
  assert.throws(() => goodDl.install(), /重新下载/);
});

test('recheck extracted code, resource contents and completion markers before cache reuse or activation', async t => {
  const dir = makeTempDir(t);
  const userDataDir = path.join(dir, 'user');
  const version = '2.2.0';
  const runtimeHash = 'f'.repeat(64);
  const appPack = makeFakeAppArchive(dir, version, [{ relPath: 'src/renderer/pet.html', content: 'page' }]);
  const assetsPack = makeFakeAssetsArchive(dir, version, { 'icon.png': 'icon' });
  const manifest = {
    schema: BOOTSTRAP_SCHEMA, version, runtimeHash,
    app: { file: appArchiveName(version), size: appPack.size, sha256: appPack.sha256 },
    assets: { hash: assetsPack.assetsHash, file: assetsArchiveName(version), size: assetsPack.size, sha256: assetsPack.sha256 },
  };
  const localRuntime = { runtimeHash, assetsHash: '1'.repeat(64) };
  const plan = () => planIncrementalUpdate({ manifest: validateUpdateManifest(manifest, version), localRuntime, userDataDir });
  const hits = [];
  const fetchFile = mockFetchMap(new Map([
    [manifest.app.file, appPack.bytes],
    [manifest.assets.file, assetsPack.bytes],
  ]), hits);
  const stage = (p = plan()) => stageIncrementalUpdate({ plan: p, downloadBaseUrl: '', userDataDir, fetchFile });
  const first = await stage(); // legacy manifest without app.hash
  const app = path.join(userDataDir, 'incremental', first.appRel);
  const resources = path.join(userDataDir, 'incremental', first.assetsRel);
  const assets = path.join(resources, 'assets');
  const marker = path.join(resources, '.complete');
  const cached = () => hasCachedAssets(userDataDir, assetsPack.assetsHash);
  assert.equal(first.appHash, computeAppHash(app));
  assert.equal(verifyStagedUpdate(first), true);
  assert.equal(cached(), true);
  manifest.app.hash = 'invalid';
  assert.throws(plan, /代码包清单/);
  manifest.app.hash = '0'.repeat(64);
  await assert.rejects(stage(), /代码包内容/);
  assert.equal(verifyStagedUpdate(first), true);
  manifest.app.hash = first.appHash;
  const page = path.join(app, 'src/renderer/pet.html');
  fs.writeFileSync(page, 'PAGE');
  assert.equal(verifyStagedUpdate(first), false);
  fs.writeFileSync(page, 'page');
  fs.writeFileSync(path.join(app, 'extra.js'), 'unexpected');
  assert.equal(verifyAppTree(app, first.appHash), false);
  fs.unlinkSync(path.join(app, 'extra.js'));
  assert.equal(verifyStagedUpdate(first), true);
  const cachedPlan = plan();
  assert.equal(cachedPlan.downloadAssets, false);
  fs.writeFileSync(marker, '0'.repeat(64));
  assert.equal(cached(), false);
  fs.writeFileSync(marker, first.assetsHash + '\n');
  fs.writeFileSync(path.join(assets, 'icon.png'), 'ICON');
  assert.equal(cached(), false);
  assert.equal(verifyStagedUpdate(first), false);
  await assert.rejects(stage(cachedPlan), /缓存已失效/);
  assert.equal(plan().downloadAssets, true);
  const repaired = await stage();
  assert.equal(verifyStagedUpdate(repaired), true);
  assert.equal(hits.filter(file => file === manifest.assets.file).length, 2);
  fs.writeFileSync(path.join(assets, 'extra.dat'), '');
  assert.equal(verifyAssetsTree(assets, first.assetsHash), false);
  fs.unlinkSync(path.join(assets, 'extra.dat'));
  assert.equal(verifyStagedUpdate(repaired), true);
  const source = path.join(app, 'src');
  const elsewhere = path.join(dir, 'other-src');
  fs.renameSync(source, elsewhere);
  fs.symlinkSync(elsewhere, source, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(verifyStagedUpdate(repaired), false);

  const tmp = path.join(userDataDir, 'incremental', 'tmp');
  fs.rmdirSync(tmp);
  fs.symlinkSync(elsewhere, tmp, process.platform === 'win32' ? 'junction' : 'dir');
  const before = hits.length;
  await assert.rejects(stage(), /临时目录/);
  assert.equal(hits.length, before);
});

test('multi-hop overlay upgrades H1 -> H2 -> H2 and H1 -> H2 -> H1 preserve assets without re-downloading cached assets', async t => {
  const dir = makeTempDir(t);
  const userDataDir = path.join(dir, 'ud-multihop');
  const resourcesDir = path.join(dir, 'resources');
  const baseAppDir = path.join(dir, 'base-app');
  t.after(() => { delete globalThis[GLOBAL_KEY]; });

  const runtimeHash = crypto.createHash('sha256').update('rt-multihop').digest('hex');
  const h1Assets = makeFakeAssetsArchive(dir, '2.1.0', { 'icon.png': 'v1', 'furniture/NOTICE.md': 'line1\nline2\n' });
  const h2Assets = makeFakeAssetsArchive(dir, '2.1.1', { 'icon.png': 'v2', 'furniture/NOTICE.md': 'line1\r\nline2\r\n' });
  // Also verify CRLF vs LF text normalization produces identical hash for same text content.
  const lfDir = path.join(dir, 'lf-check');
  const crlfDir = path.join(dir, 'crlf-check');
  fs.mkdirSync(path.join(lfDir, 'furniture'), { recursive: true });
  fs.mkdirSync(path.join(crlfDir, 'furniture'), { recursive: true });
  fs.writeFileSync(path.join(lfDir, 'furniture', 'NOTICE.md'), 'a\nb\n');
  fs.writeFileSync(path.join(crlfDir, 'furniture', 'NOTICE.md'), 'a\r\nb\r\n');
  assert.equal(computeAssetsHash(lfDir), computeAssetsHash(crlfDir));

  const builtin = { schema: BOOTSTRAP_SCHEMA, version: '2.1.0', runtimeHash, assetsHash: h1Assets.assetsHash };
  writeRuntimeManifest(resourcesDir, builtin);

  fs.mkdirSync(path.join(resourcesDir, 'assets/furniture'), { recursive: true });
  fs.writeFileSync(path.join(resourcesDir, 'assets/icon.png'), 'v1');
  fs.writeFileSync(path.join(resourcesDir, 'assets/furniture/NOTICE.md'), 'line1\nline2\n');

  // Hop 1: 2.1.0 (H1) -> 2.1.1 (H2) downloads app + assets.
  const app211 = makeFakeAppArchive(dir, '2.1.1');
  const base211 = 'https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v2.1.1/';
  const manifest211 = {
    schema: BOOTSTRAP_SCHEMA, version: '2.1.1', runtimeHash,
    app: { file: appArchiveName('2.1.1'), size: app211.size, sha256: app211.sha256 },
    assets: { hash: h2Assets.assetsHash, file: assetsArchiveName('2.1.1'), size: h2Assets.size, sha256: h2Assets.sha256 },
  };
  const dl1 = createUpdateDownload({
    fetchFile: mockFetchMap(new Map([
      [base211 + UPDATE_MANIFEST_FILE, manifest211],
      [base211 + appArchiveName('2.1.1'), app211.bytes],
      [base211 + assetsArchiveName('2.1.1'), h2Assets.bytes],
    ])),
    userDataDir,
    localRuntime: { version: '2.1.0', baseAssetsHash: h1Assets.assetsHash, assetsHash: h1Assets.assetsHash, runtimeHash },
    canFullInstall: false,
    relaunch() {},
  });
  assert.equal(await dl1.start('2.1.1'), true);
  dl1.install();

  // Simulate reboot into v2.1.1 overlay.
  const boot211 = resolveBootstrap({
    packaged: true, userDataDir, resourcesDir, baseAppDir, baseVersion: '2.1.0',
    loadEntry() {}, registerBaseNodeModules() {},
  });
  assert.equal(boot211.isOverlay, true);
  assert.equal(boot211.version, '2.1.1');
  markBootHealthy(userDataDir);

  // Hop 2: 2.1.1 (H2) -> 2.1.2 (still H2) MUST reuse cached assets (no assets download) AND keep assetsRel!
  const app212 = makeFakeAppArchive(dir, '2.1.2');
  const base212 = 'https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v2.1.2/';
  const manifest212 = {
    schema: BOOTSTRAP_SCHEMA, version: '2.1.2', runtimeHash,
    app: { file: appArchiveName('2.1.2'), size: app212.size, sha256: app212.sha256 },
    assets: { hash: h2Assets.assetsHash, file: assetsArchiveName('2.1.2'), size: h2Assets.size, sha256: h2Assets.sha256 },
  };
  const hits212 = [];
  const dl2 = createUpdateDownload({
    fetchFile: mockFetchMap(new Map([
      [base212 + UPDATE_MANIFEST_FILE, manifest212],
      [base212 + appArchiveName('2.1.2'), app212.bytes],
      [base212 + assetsArchiveName('2.1.2'), h2Assets.bytes],
    ]), hits212),
    userDataDir,
    localRuntime: getLocalRuntime(),
    canFullInstall: false,
    relaunch() {},
  });
  assert.equal(await dl2.start('2.1.2'), true);
  assert.ok(!hits212.includes(base212 + assetsArchiveName('2.1.2')));
  dl2.install();

  const boot212 = resolveBootstrap({
    packaged: true, userDataDir, resourcesDir, baseAppDir, baseVersion: '2.1.0',
    loadEntry() {}, registerBaseNodeModules() {},
  });
  assert.equal(boot212.isOverlay, true);
  assert.equal(boot212.version, '2.1.2');
  assert.equal(readActiveRecord(userDataDir).assetsRel, 'assets/' + h2Assets.assetsHash);
  markBootHealthy(userDataDir);

  // Hop 3: 2.1.2 (H2) -> 2.1.3 (reverted to built-in H1) sets assetsRel to null and boots built-in assets.
  const app213 = makeFakeAppArchive(dir, '2.1.3');
  const base213 = 'https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v2.1.3/';
  const manifest213 = {
    schema: BOOTSTRAP_SCHEMA, version: '2.1.3', runtimeHash,
    app: { file: appArchiveName('2.1.3'), size: app213.size, sha256: app213.sha256 },
    assets: { hash: h1Assets.assetsHash, file: assetsArchiveName('2.1.3'), size: h1Assets.size, sha256: h1Assets.sha256 },
  };
  const dl3 = createUpdateDownload({
    fetchFile: mockFetchMap(new Map([
      [base213 + UPDATE_MANIFEST_FILE, manifest213],
      [base213 + appArchiveName('2.1.3'), app213.bytes],
    ])),
    userDataDir,
    localRuntime: getLocalRuntime(),
    canFullInstall: false,
    relaunch() {},
  });
  assert.equal(await dl3.start('2.1.3'), true);
  dl3.install();
  const boot213 = resolveBootstrap({
    packaged: true, userDataDir, resourcesDir, baseAppDir, baseVersion: '2.1.0',
    loadEntry() {}, registerBaseNodeModules() {},
  });
  assert.equal(boot213.isOverlay, true);
  assert.equal(boot213.version, '2.1.3');
  assert.equal(readActiveRecord(userDataDir).assetsRel, null);
});

test('deferred quit cancels cleanly when before-quit is prevented and skips manifest fetch when already current', async t => {
  const dir = makeTempDir(t);
  const version = '2.1.1';
  const runtimeHash = crypto.createHash('sha256').update('rt-quit').digest('hex');
  const appPack = makeFakeAppArchive(dir, version);
  const assetsPack = makeFakeAssetsArchive(dir, version, { 'icon.png': 'x' });
  const manifest = {
    schema: BOOTSTRAP_SCHEMA, version, runtimeHash,
    app: { file: appArchiveName(version), size: appPack.size, sha256: appPack.sha256 },
    assets: { hash: assetsPack.assetsHash, file: assetsArchiveName(version), size: assetsPack.size, sha256: assetsPack.sha256 },
  };
  const api = 'https://api.github.com/repos/ShangGuanPeiYin/ArkMates/releases/latest';
  const base = `https://github.com/ShangGuanPeiYin/ArkMates/releases/download/v${version}/`;
  const hits = [];
  const fetchFile = mockFetchMap(new Map([
    [api, {
      tag_name: 'v' + version,
      assets: [
        { name: `ArkMates-${version}-mac-arm64.dmg`, state: 'uploaded', size: 1000 },
        { name: UPDATE_MANIFEST_FILE, state: 'uploaded', size: 512 },
        { name: appArchiveName(version), state: 'uploaded', size: appPack.size },
        { name: assetsArchiveName(version), state: 'uploaded', size: assetsPack.size },
      ],
    }],
    [base + UPDATE_MANIFEST_FILE, manifest],
    [base + appArchiveName(version), appPack.bytes],
  ]), hits);

  // Already on v2.1.1 -> must not fetch update-manifest.json.
  const currentCheck = await latestRelease(fetchFile, {
    platform: 'darwin', arch: 'arm64', current: version,
    runtime: { runtimeHash, assetsHash: assetsPack.assetsHash },
  });
  assert.equal(currentCheck.incremental, undefined);
  assert.ok(!hits.includes(base + UPDATE_MANIFEST_FILE));

  // Prevented before-quit cancels pending install without mutating active.json or relaunching.
  const userDataDir = path.join(dir, 'ud-prevent');
  let quitRequests = 0;
  let relaunches = 0;
  const manager = createUpdateManager({
    current: '2.1.0', installed: false, portable: true, platform: 'darwin', arch: 'arm64',
    runtime: { version: '2.1.0', runtimeHash, baseAssetsHash: assetsPack.assetsHash, assetsHash: assetsPack.assetsHash },
    userDataDir,
    requestQuit: () => { quitRequests++; },
    relaunch: () => { relaunches++; },
    store: { read: () => null, write() {} },
    fetchRelease: fetchFile,
    show() {}, hide() {}, changed() {}, open() {}, confirm: async () => true,
  });
  t.after(() => manager.stop());

  await manager.action('check');
  await waitFor(() => manager.state().phase === 'available');
  await manager.action('download');
  await waitFor(() => manager.state().phase !== 'downloading');
  assert.equal(manager.state().phase, 'ready');

  await manager.action('install');
  assert.equal(quitRequests, 1);
  assert.equal(manager.state().installing, true);
  assert.equal(readActiveRecord(userDataDir), null);
  assert.equal(relaunches, 0);

  // Simulate before-quit prevented by unsaved note window.
  assert.equal(manager.cancelPendingInstall(), true);
  assert.equal(manager.state().installing, false);
  assert.equal(manager.commitOnQuit(), false);
  assert.equal(readActiveRecord(userDataDir), null);

  // Second install succeeds and commits in will-quit.
  await manager.action('install');
  assert.equal(quitRequests, 2);
  assert.equal(manager.commitOnQuit(), true);
  assert.equal(readActiveRecord(userDataDir).version, version);
  assert.equal(relaunches, 1);
});

test('NODE_PATH + Module._initPaths resolves bare dependencies from an external overlay directory', t => {
  const Module = require('node:module');
  const dir = makeTempDir(t);
  const overlayEntry = path.join(dir, 'overlay-entry.js');
  fs.writeFileSync(overlayEntry, "module.exports = require('semver').valid('2.1.0');\n");
  const prevNodePath = process.env.NODE_PATH;
  t.after(() => {
    if (prevNodePath === undefined) delete process.env.NODE_PATH;
    else process.env.NODE_PATH = prevNodePath;
    Module._initPaths();
  });
  const baseNodeModules = path.resolve(__dirname, '../node_modules');
  process.env.NODE_PATH = [prevNodePath, baseNodeModules].filter(Boolean).join(path.delimiter);
  Module._initPaths();
  assert.equal(require(overlayEntry), '2.1.0');
});
