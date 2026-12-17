const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createFullscreenDisplayProbe } = require('../src/main/fullscreenDisplayProbe');

class FakeWorker extends EventEmitter {
  constructor(path) {
    super();
    this.path = path;
    this.sent = [];
    this.terminated = false;
    this.unrefed = false;
    FakeWorker.instances.push(this);
  }
  unref() { this.unrefed = true; }
  postMessage(message) { this.sent.push(message); }
  terminate() {
    this.terminated = true;
    return Promise.resolve(0);
  }
  respond(message) { this.emit('message', { unknown: [], ...message }); }
}
FakeWorker.instances = [];

test('display-space worker probes reuse one worker and return display ids', async () => {
  FakeWorker.instances = [];
  const probe = createFullscreenDisplayProbe({ WorkerClass: FakeWorker });
  const first = probe.query([1, 2]);
  const worker = FakeWorker.instances[0];
  assert.match(worker.path, /fullscreenDisplayWorker\.js$/);
  assert.equal(worker.unrefed, true);
  assert.deepEqual(worker.sent[0].displayIds, [1, 2]);
  worker.respond({ id: worker.sent[0].id, active: true, displays: [1] });
  assert.deepEqual(await first, { displays: [1], unknown: [] });
  assert.equal(probe.activeSpace(), true);
  const second = probe.query([2]);
  assert.equal(FakeWorker.instances.length, 1);
  worker.respond({ id: worker.sent[1].id, displays: [] });
  assert.deepEqual(await second, { displays: [], unknown: [] });
  assert.equal(probe.activeSpace(), false);
  probe.stop();
  assert.equal(worker.terminated, true);
});

test('display-space probe bounds stalled workers and starts a replacement', async () => {
  FakeWorker.instances = [];
  const probe = createFullscreenDisplayProbe({ WorkerClass: FakeWorker, timeoutMs: 10 });
  await assert.rejects(probe.query([1]), /timed out/);
  const stalled = FakeWorker.instances[0];
  assert.equal(stalled.terminated, true);
  const next = probe.query([1]);
  const replacement = FakeWorker.instances[1];
  assert.notEqual(replacement, stalled);
  replacement.respond({ id: replacement.sent[0].id, displays: [1] });
  assert.deepEqual(await next, { displays: [1], unknown: [] });
  probe.stop();
});

test('display-space worker errors reject pending probes', async () => {
  FakeWorker.instances = [];
  const probe = createFullscreenDisplayProbe({ WorkerClass: FakeWorker });
  const pending = probe.query([1]);
  const worker = FakeWorker.instances[0];
  worker.emit('error', new Error('worker failed'));
  await assert.rejects(pending, /worker failed/);
  assert.equal(worker.terminated, true);
  probe.stop();
});

test('a blocked native worker prevents replacements until termination completes', async t => {
  FakeWorker.instances = [];
  let finish;
  class SlowWorker extends FakeWorker {
    terminate() { return new Promise(resolve => { finish = resolve; }); }
  }
  const probe = createFullscreenDisplayProbe({ WorkerClass: SlowWorker, timeoutMs: 15 });
  const keepAlive = setInterval(() => {}, 1000);
  t.after(() => { clearInterval(keepAlive); probe.stop(); });
  await assert.rejects(probe.query([1]), /timed out/);
  for (let n = 0; n < 3; n++) await assert.rejects(probe.query([1]), /still exiting/);
  assert.equal(FakeWorker.instances.length, 1);
  finish(1);
  await Promise.resolve();
  const pending = probe.query([1]);
  const replacement = FakeWorker.instances[1];
  replacement.respond({ id: replacement.sent[0].id, displays: [], unknown: [1] });
  assert.deepEqual(await pending, { displays: [], unknown: [1] });
  probe.stop();
  finish(1);
  await assert.rejects(probe.query([1]), /stopped/);
});
