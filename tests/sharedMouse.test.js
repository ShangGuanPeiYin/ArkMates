const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPetMouse } = require('../src/main/petMouse');

test('one sample for eight stationary pets and no queries after hide or close', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let reads = 0,
    hits = 0;
  const screen = {
    getCursorScreenPoint() {
      reads++;
      return { x: 15, y: 15 };
    },
  };
  const windows = Array.from({ length: 8 }, () => {
    const wc = Object.assign(new EventEmitter(), { getZoomFactor: () => 1 });
    const win = Object.assign(new EventEmitter(), {
      webContents: wc,
      isVisible: () => true,
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }),
      setIgnoreMouseEvents() {},
    });
    createPetMouse(win, screen, () => hits++).update([[0, 0, 40, 40]]);
    return win;
  });
  assert.equal(hits, 8);
  reads = hits = 0;
  t.mock.timers.tick(40);
  assert.equal(reads, 2);
  assert.equal(hits, 16);
  windows.forEach(win => win.emit('hide'));
  t.mock.timers.tick(100);
  assert.equal(reads, 2);
  windows.forEach(win => {
    win.emit('show');
    win.emit('show');
  });
  t.mock.timers.tick(20);
  assert.equal(reads, 3);
  assert.equal(hits, 24);
  windows.forEach(win => win.emit('closed'));
  t.mock.timers.tick(100);
  assert.equal(reads, 3);
});
