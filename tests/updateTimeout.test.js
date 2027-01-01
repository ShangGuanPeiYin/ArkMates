const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { downloadVerifiedFile } = require('../src/main/incrementalUpdate');

test('a stalled increment is cancelled and its partial archive is removed', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-stall-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const destPath = path.join(dir, 'app.tar.gz');
  let stopped = false;
  const response = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([1])); },
    cancel() { stopped = true; },
  }));
  await assert.rejects(downloadVerifiedFile({
    expectedSize: 2, destPath, idleMs: 100, fetchFile: async () => response,
  }), /超时/);
  assert.equal(stopped, true);
  assert.equal(fs.existsSync(destPath), false);
});
