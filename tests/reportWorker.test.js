const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

test('private report pipeline strips secrets, groups events and rejects public destinations', async t => {
  const { receive, flush } = await import('../reports/worker.mjs');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(fs.readFileSync(path.join(__dirname, '../reports/schema.sql'), 'utf8'));
  let allowed = false;
  const env = { VERSIONS: '1.8.8', REPORT_LIMIT: { limit: () => ({ success: allowed }) }, DB: { prepare(sql) {
    const stmt = db.prepare(sql);
    return { run: () => stmt.run(), bind: (...args) => ({ run: () => stmt.run(...args) }), all: () => ({ results: stmt.all() }) };
  } } };
  const submit = async reason => {
    const body = JSON.stringify({ version: '1.8.8', platform: 'linux', arch: 'x64', event: 'gpu', reason, chat: 'secret' });
    return (await receive(new Request('https://example.invalid/v1/report', { method: 'POST', body,
      headers: { 'content-type': 'application/json', 'content-length': String(body.length) } }), env)).status;
  };
  assert.equal(await submit('secret'), 400);
  assert.equal(await submit('oom'), 429);
  allowed = true;
  assert.equal(await submit('oom'), 202);
  assert.equal(await submit('oom'), 202);
  assert.doesNotMatch(db.prepare('SELECT signature FROM reports').get().signature, /secret/);
  await assert.rejects(flush(env, () => Response.json({ private: false })), /Private/);
  db.exec('UPDATE reports SET lease=0');
  const writes = [];
  const send = (url, options) => {
    assert.equal(options.redirect, 'manual');
    if (options.method === 'GET') return Response.json({ private: true });
    writes.push(options);
    return Response.json({ number: 3 });
  };
  await flush(env, send);
  await flush(env, send);
  assert.equal(writes.length, 1);
  assert.match(writes[0].body, /收到 2 次/);
  assert.doesNotMatch(writes[0].body, /secret/);
  await submit('oom');
  await flush(env, send);
  assert.equal(writes[1].method, 'PATCH');
  assert.match(writes[1].body, /收到 3 次/);
  await submit('oom');
  await flush(env, (url, opts) => opts.method === 'PATCH' ? new Response(null, { status: 410 }) : send(url, opts));
  await flush(env, send);
  assert.equal(writes[2].method, 'POST');
  assert.match(writes[2].body, /收到 4 次/);
  const worker = (await import('../reports/worker.mjs')).default;
  env.GITHUB_TOKEN = 'github_pat_mock';
  await submit('oom');
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  global.fetch = () => new Response('private details', { status: 401 });
  await assert.rejects(worker.scheduled({}, env), /GET 401/);
  assert.equal(db.prepare('SELECT status FROM sync_health').get().status, 'GET 401');
  db.exec('UPDATE reports SET lease=0');
  global.fetch = send;
  await worker.scheduled({}, env);
  assert.equal(db.prepare('SELECT * FROM sync_health').get(), undefined);
  assert.match(writes[3].body, /收到 5 次/);
});
