const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { validateWebP } = require('../src/main/furnitureWebP');

class Port extends EventEmitter {
  start() { this.started = true; }
  close() { this.closed = true; }
}

class Channel {
  port1 = new Port();
  port2 = { postMessage: data => this.port1.emit('message', { data }), close() {} };
}

function bridge(createImageBitmap) {
  const ipc = new EventEmitter();
  const preload = fs.readFileSync(path.join(__dirname, '../src/main/preload.js'), 'utf8');
  const api = {};
  vm.runInNewContext(preload, { require: () => ({
    ipcRenderer: ipc, contextBridge: { exposeInMainWorld: (name, methods) => { api[name] = methods; } },
  }), Blob, createImageBitmap });
  assert.equal(api.arkPet.decodeWebP, undefined);
  return { isDestroyed: () => false, webContents: {
    isDestroyed: () => false,
    postMessage: (name, data, ports) => ipc.emit(name, { ports }, data),
  } };
}

test('only a full decode of the expected size is accepted and all bitmaps close', async () => {
  let closed = 0;
  const win = bridge(async blob => {
    assert.equal(blob.type, 'image/webp');
    const id = (await blob.bytes())[0];
    if (id === 0) throw new Error('decode failed');
    return { width: id, height: 1, close: () => closed++ };
  });
  const checks = await Promise.all([2, 0, 3].map(id =>
    validateWebP(win, Channel, Buffer.from([id]), { w: 2, h: 1 })));
  assert.deepEqual(checks, [true, false, false]);
  assert.equal(closed, 2);
});

test('closed settings windows, detached ports and interrupted sends fail closed', async () => {
  const win = bridge(() => { throw new Error('unexpected decode'); });
  const check = window => validateWebP(window, Channel, Buffer.alloc(2), { w: 1, h: 1 });
  assert.equal(await check(null), false);
  assert.equal(await check({ isDestroyed: () => true }), false);
  win.webContents.postMessage = () => { throw new Error('window closed'); };
  assert.equal(await check(win), false);
  class Gone extends Channel {
    constructor() {
      super();
      this.port1.start = () => queueMicrotask(() => this.port1.emit('close'));
    }
  }
  win.webContents.postMessage = () => {};
  assert.equal(await validateWebP(win, Gone, Buffer.alloc(2), { w: 1, h: 1 }), false);
});
