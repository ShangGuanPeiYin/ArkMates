const test = require('node:test');
const assert = require('node:assert/strict');
const { installReporter } = require('../src/main/reporter');

function setup(response, status = 202, url = 'https://arkmates-reports.test.workers.dev/v1/report') {
  const events = {}, dialogs = [], requests = [];
  const app = { on: (name, cb) => { events[name] = cb; }, getVersion: () => '1.8.8' };
  const dialog = { async showMessageBox(opts) {
    dialogs.push(opts);
    if (response === 'throw') throw Error('dialog unavailable');
    return { response };
  } };
  installReporter({ app, ipcMain: app, dialog }, url, async (dest, opts) => {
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
