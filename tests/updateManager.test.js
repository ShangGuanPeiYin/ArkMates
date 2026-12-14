const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUpdateManager } = require('../src/main/updateManager');

const HOUR = 3600000;
const settle = () => new Promise(resolve => setImmediate(resolve));
const off = { startup: false, periodic: false };

function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = {
    now: new Date(2026, 0, 15, 12).getTime(), version: '1.1.0',
    saved: null, requests: [], shown: [], opened: [], installs: 0, loads: 0, cancelled: 0,
    async tick(ms) {
      f.now += ms;
      t.mock.timers.tick(ms);
      await settle();
    },
    async act(name, value, popup) {
      await f.manager.action(name, value, popup);
      await settle();
    },
    state: () => f.manager.state(),
    restart(extra) {
      f.manager?.stop();
      f.manager = createUpdateManager({ ...config, ...extra });
      f.manager.start();
    },
    response() {
      const assets = [exe(), 'latest.yml', 'ArkMates-' + f.version + '-win-x64.zip']
        .map(name => ({ name, state: 'uploaded', size: 64 }));
      return { ok: true, json: async () => ({ tag_name: 'v' + f.version, assets }) };
    },
    holdDownload() {
      f.updater.downloadUpdate = () => new Promise(resolve => { f.finish = () => resolve([exe()]); });
    },
  };
  const exe = () => 'ArkMates-Setup-' + f.version + '.exe';
  f.updater = Object.assign(new EventEmitter(), {
    setFeedURL() {},
    checkForUpdates: async () => ({
      isUpdateAvailable: true,
      updateInfo: { version: f.version, files: [{ url: exe(), sha512: Buffer.alloc(64).toString('base64') }] },
      cancellationToken: { cancel() { f.cancelled++; } },
    }),
    downloadUpdate: async () => [exe()],
    addQuitHandler() {},
    quitAndInstall() { f.installs++; },
  });
  const config = {
    current: '1.0.0', installed: true, platform: 'win32', arch: 'x64',
    now: () => f.now,
    store: { read: () => f.saved, write: data => { f.saved = structuredClone(data); } },
    fetchRelease: async (_, { signal }) => {
      f.requests.push(signal);
      return f.fetch ? f.fetch(signal) : f.response();
    },
    show: manual => f.shown.push(manual), hide: () => { f.hidden = true; },
    changed: (_, popup) => { f.popup = popup; },
    isQuiet: async () => f.quiet,
    open: url => f.opened.push(url),
    getUpdater: () => { f.loads++; return f.updater; },
    confirm: async () => f.approved,
    ...options,
  };
  f.restart();
  t.after(() => f.manager.stop());
  return f;
}

test('startup waits 10s, reuses a recent check and runs one periodic check after unlock', async t => {
  const f = setup(t);
  f.version = '1.0.0';
  await f.tick(9999);
  assert.equal(f.requests.length, 0);
  await f.tick(1);
  assert.equal(f.state().lastCheckedAt, f.now);
  f.restart();
  await f.tick(10000);
  assert.equal(f.requests.length, 1);
  f.manager.pause(true);
  await f.tick(48 * HOUR);
  assert.equal(f.requests.length, 1);
  f.manager.pause(false);
  await f.tick(1);
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.shown, []);
  assert.equal(f.loads, 0);
});

test('periodic-only preferences persist, interval changes reschedule and disabling aborts work', async t => {
  const f = setup(t);
  await f.act('preferences', { startup: false, intervalHours: 6 });
  f.restart();
  await f.tick(6 * HOUR - 1);
  assert.equal(f.requests.length, 0);
  f.fetch = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  await f.tick(1);
  assert.equal(f.requests.length, 1);
  await f.act('preferences', off);
  assert.ok(f.requests[0].aborted);
  f.restart();
  await f.tick(168 * HOUR);
  assert.equal(f.requests.length, 1);
  f.fetch = null;
  await f.act('check');
  assert.deepEqual(f.shown, [true]);
  assert.equal(f.state().phase, 'available');
});

test('automatic timeouts retry silently after an hour, manual failures offer retry', async t => {
  const timeout = new AbortController();
  const mock = t.mock.method(AbortSignal, 'timeout', () => timeout.signal);
  const f = setup(t);
  f.fetch = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  await f.tick(10000);
  timeout.abort(new Error('Timeout'));
  mock.mock.restore();
  await settle();
  await f.tick(HOUR - 1);
  assert.deepEqual(f.shown, []);
  assert.equal(f.requests.length, 1);
  f.fetch = async () => ({ ok: false, status: 503 });
  await f.tick(1);
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.shown, []);
  await f.act('check');
  assert.equal(f.state().phase, 'error');
  assert.equal(f.state().canRetryDownload, false);
  f.fetch = null;
  await f.act('retry');
  assert.equal(f.state().phase, 'available');
});

test('manual checks join an ongoing automatic check and shutdown discards a late response', async t => {
  const f = setup(t);
  let finish;
  f.fetch = () => new Promise(resolve => { finish = () => resolve(f.response()); });
  await f.tick(10000);
  await f.act('check');
  await f.act('check');
  assert.equal(f.requests.length, 1);
  assert.equal(f.popup.phase, 'checking');
  finish();
  await settle();
  assert.equal(f.popup.phase, 'available');
  assert.ok(f.shown.every(Boolean));
  await f.act('check');
  f.manager.stop();
  assert.ok(f.requests[1].aborted);
  f.version = '1.2.0';
  finish();
  await settle();
  assert.equal(f.saved.release.version, '1.1.0');
});

test('background manual check notifies only on a new release and never starts a download', async t => {
  const f = setup(t);
  await f.act('preferences', { autoDownload: true });
  let finish;
  f.fetch = () => new Promise(resolve => { finish = () => resolve(f.response()); });
  for (const version of ['1.0.0', '1.1.0']) {
    f.version = version;
    await f.act('check');
    await f.act('background');
    finish();
    await settle();
    assert.equal(f.popup?.phase, version === '1.0.0' ? undefined : 'available');
    assert.equal(f.loads, 0);
  }
});

test('manual checks bypass ignore, restore reopens it and a later release prompts again', async t => {
  const f = setup(t, { legacyIgnored: '1.1.0' });
  await f.tick(10000);
  assert.deepEqual(f.shown, []);
  await f.act('check');
  assert.equal(f.popup.phase, 'available');
  await f.act('ignore');
  f.restart();
  await f.tick(10000);
  assert.deepEqual(f.shown, [true]);
  await f.act('restore');
  assert.equal(f.state().ignoredVersion, '');
  assert.equal(f.popup.release.version, '1.1.0');
  await f.act('ignore');
  f.version = '1.2.0';
  await f.tick(24 * HOUR);
  assert.equal(f.popup.release.version, '1.2.0');
  assert.equal(f.state().ignoredVersion, '');
  assert.equal(f.shown.at(-1), false);
});

for (const [choice, hours] of [['1h', 1], ['6h', 6], ['tomorrow', 21], ['3d', 72], ['7d', 168], ['close', 24]]) {
  test('reminder persists over restart and respects the deadline for ' + choice, async t => {
    const f = setup(t);
    await f.tick(10000);
    await f.act(choice === 'close' ? 'close' : 'snooze', choice);
    const due = choice === 'tomorrow' ? new Date(2026, 0, 16, 9).getTime() : f.now + hours * HOUR;
    assert.equal(f.state().snoozedUntil, due);
    assert.ok(f.hidden);
    f.restart();
    await f.tick(10000);
    await f.tick(due - f.now - 1);
    assert.equal(f.shown.length, 1);
    await f.tick(1);
    assert.deepEqual(f.shown, [false, false]);
    assert.equal(f.state().snoozedUntil, 0);
  });
}

test('next startup suppresses same-session periodic reminders but keeps the cached offer', async t => {
  const f = setup(t);
  await f.tick(10000);
  await f.act('snooze', 'startup');
  await f.tick(24 * HOUR);
  assert.equal(f.shown.length, 1);
  f.restart();
  await f.tick(10000);
  assert.equal(f.shown.length, 2);
  assert.equal(f.requests.length, 2);
});

test('explicit reminders and download completion work even with both automatic checks disabled', async t => {
  const f = setup(t);
  await f.act('preferences', off);
  await f.act('check');
  await f.act('snooze', 'startup');
  f.restart();
  await f.tick(10000);
  assert.equal(f.popup.phase, 'available');
  await f.act('snooze', '1h');
  await f.tick(HOUR);
  assert.deepEqual(f.shown, [true, false, false]);
  assert.equal(f.requests.length, 1);
  f.holdDownload();
  await f.act('download');
  await f.act('background');
  f.finish();
  await settle();
  assert.equal(f.popup.phase, 'ready');
  assert.equal(f.installs, 0);
});

test('a deferred reminder waits through fullscreen and lock, manual checks can override quiet mode', async t => {
  const f = setup(t);
  f.quiet = true;
  await f.tick(10000);
  await f.tick(60000);
  assert.deepEqual(f.shown, []);
  f.manager.pause(true);
  f.quiet = false;
  await f.tick(60000);
  assert.deepEqual(f.shown, []);
  f.manager.pause(false);
  await f.tick(1000);
  assert.deepEqual(f.shown, [false]);
  await f.act('close');
  f.quiet = true;
  await f.act('check');
  assert.equal(f.popup.phase, 'available');
  assert.equal(f.shown.at(-1), true);
});

test('upgrade notes show local changes exactly once, followed by any newer offer', async t => {
  const f = setup(t, { upgrading: true, localChanges: () => 'local notes' });
  await f.tick(10000);
  assert.equal(f.popup.phase, 'updated');
  assert.equal(f.popup.release.changes, 'local notes');
  await f.act('log', null, true);
  assert.match(f.opened[0], /tag\/v1\.0\.0$/);
  await f.act('dismiss', null, true);
  await f.tick(1000);
  assert.equal(f.popup.phase, 'available');
  await f.act('ignore');
  f.restart();
  await f.tick(10000);
  assert.equal(f.popup, null);
});

test('a cached newer version cannot displace the upgrade introduction during fullscreen', async t => {
  const f = setup(t);
  await f.tick(10000);
  f.quiet = true;
  f.restart({ current: '1.0.1' });
  await f.tick(10000);
  assert.equal(f.popup, null);
  f.quiet = false;
  await f.tick(60000);
  assert.equal(f.popup.phase, 'updated');
  await f.act('dismiss', null, true);
  await f.tick(1000);
  assert.equal(f.popup.phase, 'available');
  assert.equal(f.requests.length, 1);
});

test('portable builds suppress auto-download and open the platform package', async t => {
  const f = setup(t, { installed: false, portable: true });
  await f.act('preferences', { autoDownload: true });
  await f.tick(10000);
  assert.equal(f.state().preferences.autoDownload, false);
  await f.act('download');
  assert.match(f.opened[0], /ArkMates-1\.1\.0-win-x64\.zip$/);
  assert.equal(f.loads, 0);
});

test('cancelling an automatic transfer suppresses auto-download of the same version across restarts', async t => {
  const f = setup(t);
  await f.act('preferences', { autoDownload: true });
  f.holdDownload();
  await f.tick(10000);
  assert.equal(f.state().phase, 'downloading');
  assert.deepEqual(f.shown, []);
  f.updater.emit('download-progress', { percent: 25, total: 64, transferred: 16, bytesPerSecond: 4 });
  assert.equal(f.state().progress.percent, 25);
  await f.act('cancel');
  await f.act('cancel');
  assert.equal(f.cancelled, 1);
  f.finish();
  await settle();
  assert.equal(f.state().phase, 'available');
  f.restart();
  await f.tick(10000);
  assert.equal(f.loads, 1);
  assert.equal(f.popup.phase, 'available');
});

test('failed download retries in background, install requires consent and quit opt-in can be revoked', async t => {
  const risks = ['番茄钟'];
  const f = setup(t, { risks: () => risks, confirm: async items => { f.warned = items; return f.approved; } });
  await f.tick(10000);
  f.updater.downloadUpdate = async () => { throw new Error('network'); };
  await f.act('download');
  assert.equal(f.popup.phase, 'error');
  assert.ok(f.popup.canRetryDownload);
  f.holdDownload();
  await f.act('retry');
  await f.act('background');
  assert.equal(f.popup, null);
  f.finish();
  await settle();
  assert.equal(f.popup.phase, 'ready');
  assert.equal(f.updater.autoInstallOnAppQuit, false);
  await f.act('onQuit');
  assert.equal(f.updater.autoInstallOnAppQuit, true);
  await f.act('onQuit');
  assert.equal(f.updater.autoInstallOnAppQuit, false);
  await f.act('install');
  assert.deepEqual(f.warned, risks);
  assert.equal(f.installs, 0);
  f.approved = true;
  await f.act('install');
  await f.act('install');
  assert.equal(f.installs, 1);
});
