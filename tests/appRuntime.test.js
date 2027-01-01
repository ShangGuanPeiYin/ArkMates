const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { BOOTSTRAP_SCHEMA, computeAppHash, computeAssetsHash } = require('../src/main/runtimeManifest');
const {
  GLOBAL_KEY, activeFilePath, incrementalRoot, resolveContained,
  readActiveRecord, writeActiveRecord, activateStagedUpdate,
  resolveBootstrap, markBootHealthy, markBootFailed,
} = require('../src/main/appRuntime');
const { waitForBootRenderers } = require('../src/main/bootHealth');

function fixture(t) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-boot-'));
  t.after(() => {
    delete globalThis[GLOBAL_KEY];
    fs.rmSync(userDataDir, { recursive: true, force: true });
  });
  const root = incrementalRoot(userDataDir);
  const builtin = { schema: BOOTSTRAP_SCHEMA, version: '2.1.1', runtimeHash: 'a'.repeat(64), assetsHash: 'b'.repeat(64) };
  const loaded = [];
  function boot(options = {}) {
    return resolveBootstrap({
      packaged: true, userDataDir, builtinManifest: builtin, baseVersion: builtin.version,
      baseAppDir: path.join(userDataDir, 'base'), resourcesDir: path.join(userDataDir, 'resources'),
      loadEntry: file => loaded.push(file), ...options,
    });
  }
  function stage(version) {
    const appRel = 'versions/v' + version + '/app';
    const appDir = path.join(root, appRel);
    const file = path.join(appDir, 'src', 'main', 'index.js');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '// ' + version);
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ version }));
    const assets = path.join(userDataDir, 'assets');
    fs.mkdirSync(assets);
    fs.writeFileSync(path.join(assets, 'icon.png'), 'icon ' + version);
    const assetsHash = computeAssetsHash(assets);
    const assetsRel = 'assets/' + assetsHash;
    const dir = path.join(root, assetsRel);
    fs.mkdirSync(dir, { recursive: true });
    fs.renameSync(assets, path.join(dir, 'assets'));
    const staged = { userDataDir, runtimeHash: builtin.runtimeHash, version, appRel, appHash: computeAppHash(appDir),
      assetsHash, assetsRel };
    return { staged, file, icon: path.join(dir, 'assets', 'icon.png') };
  }
  const first = stage('2.1.2'), last = stage('2.1.3');
  activateStagedUpdate(first.staged);
  activateStagedUpdate(last.staged);
  return { root, userDataDir, first, last, boot, loaded, current: () => readActiveRecord(userDataDir) };
}

test('activation and startup verify both trees and retain the last usable version on damaged code or artwork', t => {
  const { root, userDataDir, first, last, boot, loaded, current } = fixture(t);
  const active = current();
  fs.writeFileSync(last.file, 'changed');
  assert.throws(() => activateStagedUpdate(last.staged), /增量更新文件/);
  assert.deepEqual(current(), active);
  assert.equal(boot().version, first.staged.version);
  assert.deepEqual(loaded, [first.file]);
  assert.equal(current().appHash, first.staged.appHash);
  assert.equal(current().previous, undefined);
  fs.writeFileSync(last.file, '// ' + last.staged.version);
  fs.writeFileSync(last.icon, 'changed');
  assert.throws(() => activateStagedUpdate(last.staged), /增量更新文件/);
  writeActiveRecord(userDataDir, active);
  assert.equal(boot().resourcesDir, path.join(root, first.staged.assetsRel));
  assert.equal(markBootHealthy(), true);
  assert.equal(current().bootAttempts, 0);
  assert.ok(fs.existsSync(first.file) && fs.existsSync(first.icon));
  assert.ok(!fs.existsSync(last.file) && !fs.existsSync(last.icon));
  fs.unlinkSync(first.file);
  assert.equal(boot().isOverlay, false);
  assert.equal(current(), null);
});

test('a failed write or temporary read error boots the base without changing either overlay or its boot counter', t => {
  const { userDataDir, root, first, last, boot, current, loaded } = fixture(t);
  t.mock.method(console, 'warn', () => {});
  const initial = current();
  const active = activeFilePath(userDataDir);
  for (const [method, target, code] of [
    ['readFileSync', active, 'EIO'], ['renameSync', active, 'ENOSPC'],
    ['readFileSync', last.file, 'EPERM'], ['readFileSync', last.icon, 'EACCES'],
  ]) {
    const original = fs[method];
    const mock = t.mock.method(fs, method, (...args) => {
      if (args.includes(target)) throw Object.assign(new Error(code), { code });
      return original(...args);
    });
    assert.equal(boot().isOverlay, false);
    mock.mock.restore();
    assert.equal(markBootHealthy(), false);
    assert.deepEqual(current(), initial);
    assert.ok(!fs.readdirSync(root).some(name => name.endsWith('.tmp')));
    assert.ok([first.file, first.icon, last.file, last.icon].every(file => fs.existsSync(file)));
  }
  assert.equal(loaded.length, 4);
  fs.writeFileSync(active, '{');
  assert.equal(boot().isOverlay, false);
  assert.equal(markBootHealthy(), false);
  assert.equal(fs.readFileSync(active, 'utf8'), '{');
  assert.ok(fs.existsSync(last.file));
});

test('a late boot acknowledgment cannot overwrite a new activation or clean another installation', t => {
  const { userDataDir, first, last, boot, current } = fixture(t);
  const active = current();
  boot();
  writeActiveRecord(userDataDir, active.previous);
  assert.equal(markBootHealthy(), false);
  assert.deepEqual(current(), active.previous);
  assert.ok(fs.existsSync(last.file));
  boot({ packaged: false });
  assert.equal(markBootHealthy(userDataDir), false);
  assert.ok(fs.existsSync(first.icon) && fs.existsSync(last.icon));
});

test('incomplete previous metadata does not invalidate a healthy current overlay', t => {
  const { userDataDir, current, last, boot } = fixture(t);
  const active = current();
  delete active.previous.appHash;
  writeActiveRecord(userDataDir, active);
  assert.equal(boot().version, last.staged.version);
  assert.equal(markBootHealthy(), true);
  assert.equal(current().bootAttempts, 0);
  assert.equal(current().previous, undefined);
});

test('failed initialization rolls back once per process, then boots the base after a second failure', t => {
  const { userDataDir, first, last, boot, current } = fixture(t);
  t.mock.method(console, 'error', () => {});
  const restarts = [];
  const restart = () => restarts.push(current()?.version || 'base');
  const entries = [];
  boot({ restart, loadEntry(file) {
    entries.push(file);
    throw new Error('failed after registering IPC');
  } });
  assert.deepEqual(entries, [last.file]);
  assert.deepEqual(restarts, [first.staged.version]);
  assert.equal(current().bootAttempts, 0);
  assert.equal(markBootFailed(new Error('late failure')), false);
  assert.equal(boot({ restart }).version, first.staged.version);
  assert.equal(markBootFailed(new Error('renderer failed')), true);
  assert.deepEqual(restarts, [first.staged.version, 'base']);
  assert.equal(boot({ restart }).isOverlay, false);
  assert.equal(markBootFailed(new Error('base failed')), false);
  assert.equal(fs.existsSync(activeFilePath(userDataDir)), false);
});

test('malformed boot counters cannot prevent rollback, and cleanup errors do not break a successful boot', t => {
  const { root, userDataDir, first, last, current, boot } = fixture(t);
  t.mock.method(console, 'warn', () => {});
  writeActiveRecord(userDataDir, { ...current(), bootAttempts: '0' });
  assert.equal(boot().version, last.staged.version);
  assert.equal(current().bootAttempts, 1);
  boot();
  assert.equal(current().bootAttempts, 2);
  assert.equal(boot().version, first.staged.version);
  const readdir = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (dir, ...args) => {
    if (dir === path.join(root, 'versions')) throw new Error('EACCES');
    return readdir(dir, ...args);
  });
  assert.doesNotThrow(() => markBootHealthy());
  assert.equal(current().bootAttempts, 0);
  assert.ok(fs.existsSync(first.file));
});

test('staging and cleanup never traverse an intermediate directory link or junction', t => {
  const { root, userDataDir, boot } = fixture(t);
  const outside = path.join(userDataDir, 'outside');
  const saved = path.join(outside, 'stage-keep');
  fs.mkdirSync(saved, { recursive: true });
  fs.symlinkSync(outside, path.join(root, 'tmp'), 'junction');
  assert.equal(resolveContained(root, 'tmp/other'), null);
  assert.equal(resolveContained(root, '../outside'), null);
  assert.equal(resolveContained(root, 'versions/v2.1.3/../other'), null);
  assert.equal(boot().isOverlay, true);
  markBootHealthy();
  assert.ok(fs.existsSync(saved));
  fs.renameSync(path.join(root, 'versions'), path.join(outside, 'versions'));
  fs.symlinkSync(path.join(outside, 'versions'), path.join(root, 'versions'), 'junction');
  assert.equal(boot().isOverlay, false);
  markBootHealthy();
  assert.ok(fs.existsSync(path.join(outside, 'versions', 'v2.1.3')));
});

function windowFixture() {
  const win = new EventEmitter();
  const contents = win.webContents = new EventEmitter();
  contents.ipc = new EventEmitter();
  contents.mainFrame = {};
  win.isDestroyed = () => false;
  win.ack = (id, senderFrame = contents.mainFrame) => contents.ipc.emit('runtime:ready', { senderFrame }, id);
  return win;
}

function managerFor(...windows) {
  return { instances: new Map(windows.map((petWindow, i) => ['p' + i, {
    id: 'p' + i, petWindow, layer: Object.assign(new EventEmitter(), { visible: true }),
  }])), suspended: false };
}

test('health requires every distinct renderer main frame to acknowledge application setup', async () => {
  const a = windowFixture(), b = windowFixture(), settings = windowFixture();
  const manager = managerFor(a, a, b);
  let finished = false;
  const pending = waitForBootRenderers(manager, settings).then(() => { finished = true; });
  assert.equal(a.webContents.ipc.listenerCount('runtime:ready'), 1);
  a.ack('p0');
  a.ack('p0');
  b.ack('p2', {});
  b.webContents.emit('did-finish-load');
  settings.ack();
  await Promise.resolve();
  assert.equal(finished, false);
  b.ack('p2');
  await Promise.resolve();
  assert.equal(finished, false);
  a.ack('p1');
  await pending;
  for (const win of [a, b, settings]) {
    assert.equal(win.webContents.ipc.listenerCount('runtime:ready'), 0);
    assert.equal(win.webContents.listenerCount('render-process-gone'), 0);
    assert.equal(win.listenerCount('closed'), 0);
  }
});

test('fullscreen suspension and closing settings intentionally do not fail startup', async () => {
  const pet = windowFixture(), settings = windowFixture();
  const manager = managerFor(pet);
  const pending = waitForBootRenderers(manager, settings);
  settings.emit('closed');
  manager.suspended = true;
  pet.emit('closed');
  await pending;
  await waitForBootRenderers({ ...managerFor(null), suspended: true });
  await assert.rejects(waitForBootRenderers(managerFor(null)), /窗口创建失败/);
});

test('startup skips covered displays before and during launch while still requiring the visible pet', async () => {
  const visible = windowFixture(), covered = windowFixture();
  const manager = managerFor(null, visible, covered);
  manager.instances.get('p0').surface = { suspended: true };
  let finished = false;
  const pending = waitForBootRenderers(manager, null, 100).then(() => { finished = true; });
  const pet = manager.instances.get('p2');
  pet.surface = { suspended: true };
  pet.layer.emit('hide');
  covered.webContents.emit('render-process-gone');
  covered.emit('closed');
  await Promise.resolve();
  assert.equal(finished, false);
  visible.ack('p1');
  await pending;
});

test('a native window closing all registered layers before their first frame is not a successful boot', async () => {
  const win = windowFixture();
  const manager = managerFor(win, win);
  const pending = waitForBootRenderers(manager);
  // The surface closes its layers before the boot observer sees win.closed.
  for (const pet of manager.instances.values()) pet.layer.emit('closed');
  win.emit('closed');
  await assert.rejects(pending, /窗口初始化中断/);
  const retry = waitForBootRenderers(manager);
  const removed = manager.instances.get('p1');
  manager.instances.delete('p1');
  removed.layer.emit('closed');
  win.ack('p0');
  await retry;
});

test('renderer errors and timeouts reject once and release all listeners', async () => {
  for (const [event, ...args] of [
    ['preload-error'], ['render-process-gone'], ['did-fail-load', -6, 'missing', 'file:', true], ['timeout'],
  ]) {
    const pet = windowFixture();
    const pending = waitForBootRenderers(managerFor(pet), null, 20);
    pet.webContents.emit(event, {}, ...args);
    await assert.rejects(pending, /窗口/);
    assert.equal(pet.webContents.ipc.listenerCount('runtime:ready'), 0);
    assert.equal(pet.webContents.listenerCount('preload-error'), 0);
  }
});

test('slow model loading extends the deadline once and hiding a pet cancels the need for its first frame', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pet = windowFixture();
  const loading = () => pet.webContents.ipc.emit('runtime:loading', { senderFrame: pet.webContents.mainFrame }, 'p0');
  const manager = managerFor(pet);
  const first = waitForBootRenderers(manager, null, 10, 90);
  loading();
  t.mock.timers.tick(45);
  const layer = manager.instances.get('p0').layer;
  layer.visible = false;
  layer.emit('hide');
  await first;
  layer.visible = true;
  const second = waitForBootRenderers(manager, null, 10, 90);
  loading();
  t.mock.timers.tick(60);
  loading();
  t.mock.timers.tick(30);
  await assert.rejects(second, /首次绘制超时/);
  layer.visible = false;
  await waitForBootRenderers(manager);
});

test('the first frame handshake survives stop/resume and only fires after a successful scene draw', () => {
  const vm = require('node:vm');
  const calls = [];
  let frame, failed = true;
  class Renderer {
    events = { setTargetElement() {} };
    gl = { MAX_VIEWPORT_DIMS: 1, getParameter: key => key === 1 ? [4096, 4096] : 4096 };
    view = { style: {}, addEventListener() {} };
    context = {};
    resize() {}
    render() {
      if (failed) throw new Error('paint failed');
      calls.push('draw');
    }
  }
  class Container {
    children = [];
    removeChildren() { return []; }
    enableTempParent() {}
    updateTransform() {}
    disableTempParent() {}
  }
  const env = {
    PIXI: { Renderer, Rectangle: class {}, Container }, AbortController,
    window: { addEventListener() {}, devicePixelRatio: 1 },
    renderQuality: { configurePixiClarity() {}, computeRenderResolution: () => 1, snapToPhysicalPixel: x => x },
    requestAnimationFrame: callback => { frame = callback; return 1; },
    clearTimeout, petBufferExtent: () => ({ width: 12, height: 12 }),
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/petScene'), 'utf8'), env);
  const layer = env.createPetLayer({
    root: { style: {} }, stageWrap: { appendChild() {} }, width: 12, height: 12,
    onFirstFrame: () => calls.push('ready'),
  });
  layer.stage.children.push({ skeleton: { slots: [] } });
  layer.start();
  assert.throws(() => frame(1), /paint failed/);
  assert.deepEqual(calls, []);
  failed = false;
  layer.stop();
  layer.start(() => calls.push('resume'));
  frame(2);
  frame(3);
  assert.deepEqual(calls, ['draw', 'ready', 'resume', 'draw']);
});
