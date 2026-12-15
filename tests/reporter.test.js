const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { installReporter } = require('../src/main/reporter');

function setup(response, status = 202, url = 'https://arkmates-reports.test.workers.dev/v1/report', host = {}) {
  const events = {}, dialogs = [], requests = [];
  const app = { on: (name, cb) => { events[name] = cb; }, getVersion: () => '1.8.8' };
  const dialog = { async showMessageBox(opts) {
    dialogs.push(opts);
    if (response === 'throw') throw Error('dialog unavailable');
    return { response };
  } };
  installReporter({ app, ipcMain: app, dialog, ...host }, url, async (dest, opts) => {
    requests.push({ dest, ...opts });
    if (!status) throw Error('offline');
    return { status };
  });
  return { events, dialogs, requests };
}

test('reporting fails closed without deployment or affirmative consent', async () => {
  for (const url of ['', 'http://example.org', 'https://arkmates-reports.test.workers.dev/v1/report?leak']) {
    assert.deepEqual(setup(1, 202, url).events, {});
  }
  for (const result of [0, undefined, -1, 'throw']) {
    const { events, dialogs, requests } = setup(result);
    await events['report:pet']({}, 'webgl-lost');
    assert.equal(dialogs[0].defaultId, 0);
    assert.equal(dialogs[0].cancelId, 0);
    assert.equal(requests.length, 0);
  }
});

function preview(response, status) {
  let win;
  const messages = [];
  class Window extends EventEmitter {
    constructor(options) {
      super();
      win = this;
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {}, ipc: new EventEmitter(), setWindowOpenHandler() {},
        send: (channel, data) => messages.push({ channel, data })
      });
    }
    removeMenu() {}
    showInactive() { this.shown = true; }
    isDestroyed() { return !!this.dead; }
    destroy() { this.dead = true; this.emit('closed'); }
    async loadFile(file) { this.file = file; }
    action(name, senderFrame = this.webContents.mainFrame) {
      this.webContents.ipc.emit('report:action', { senderFrame }, name);
    }
  }
  const state = setup(response, status, undefined, {
    BrowserWindow: Window, icon: () => null,
    screen: { getCursorScreenPoint() {}, getDisplayNearestPoint() {
      return { workArea: { width: 400, height: 410, x: -400, y: 0 } };
    } }
  });
  const done = state.events['child-process-gone']({}, {
    type: 'GPU', reason: 'crashed', exitCode: -1073741515, serviceName: 'private'
  });
  return { ...state, done, win, messages };
}

test('the isolated report preview separates local diagnostics and only approves the original five fields once', async () => {
  for (const status of [202, 400, 429, 500, 0]) {
    const { done, win, messages, requests, dialogs } = preview(1, status);
    assert.equal(win.options.webPreferences.sandbox, true);
    assert.equal(win.options.webPreferences.nodeIntegration, false);
    assert.equal(win.options.webPreferences.contextIsolation, true);
    assert.equal(win.options.x, -400);
    assert.equal(win.options.height, 410);
    assert.match(win.file, /report\.html$/);
    win.action('ready', {});
    assert.equal(messages.length, 0);
    win.action('ready');
    const { data, localCode } = messages[0].data;
    assert.equal(localCode, process.platform === 'win32' ? '0xC0000135' : '-1073741515');
    assert.deepEqual(Object.keys(data), ['version', 'platform', 'arch', 'event', 'reason']);
    win.action('display');
    win.action('send');
    assert.equal(requests.length, 0);
    win.emit('ready-to-show');
    assert.ok(win.shown);
    win.action('send', {});
    win.action({ action: 'send', body: 'private' });
    assert.equal(requests.length, 0);
    win.action('send');
    win.action('send');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 1);
    assert.deepEqual(JSON.parse(requests[0].body), data);
    const result = messages.at(-1);
    assert.equal(result.channel, 'report:result');
    assert.equal(result.data.received, status === 202);
    assert.match(result.data.message, { 202: /已接收/, 400: /HTTP 400/, 429: /HTTP 429/ }[status] || /未收到确认/);
    win.action('close');
    await done;
    assert.equal(dialogs.length, 0);
  }
});

test('feedback dismissal, quit, renderer loss and failure to paint do not grant consent', async () => {
  for (const cause of ['close', 'quit', 'crash', 'unavailable']) {
    const { done, win, events, dialogs, requests } = preview(0);
    if (cause === 'unavailable') {
      win.webContents.emit('preload-error');
    } else {
      win.emit('ready-to-show');
      win.action('ready');
      win.action('display');
      if (cause === 'quit') { events['before-quit'](); win.action('send'); }
      if (cause === 'crash') win.webContents.emit('render-process-gone');
      else win.action('close');
    }
    await done;
    assert.equal(requests.length, 0);
    assert.equal(dialogs.length, cause === 'unavailable' ? 1 : 0);
    if (dialogs.length) assert.match(dialogs[0].detail, /仅本机显示，不上传/);
  }
});

test('only approved fields leave the app, even on failure or duplicate callbacks', async () => {
  for (const status of [202, 500, 0]) {
    const { events, dialogs, requests } = setup(1, status);
    const details = { reason: 'crashed', stack: 'private', url: 'private', type: 'GPU' };
    await events['report:pet']({}, 'private');
    await events['render-process-gone']({}, {}, { reason: 'clean-exit' });
    await events['child-process-gone']({}, details);
    await events['child-process-gone']({}, details);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].credentials, 'omit');
    assert.equal(requests[0].redirect, 'error');
    const data = JSON.parse(requests[0].body);
    assert.deepEqual(data, { version: '1.8.8', platform: process.platform, arch: process.arch,
      event: 'gpu', reason: 'crashed' });
    for (const value of Object.values(data)) assert.ok(dialogs[0].detail.includes(value));
    assert.equal(dialogs[1].message.includes('已接收'), status === 202);
  }
});
