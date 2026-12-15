const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(fs.readFileSync(path.join(__dirname, '../reports/schema.sql'), 'utf8'));
  const config = fs.readFileSync(path.join(__dirname, '../reports/wrangler.toml'), 'utf8');
  const env = {
    VERSIONS: config.match(/^VERSIONS = "([^"]+)"$/m)[1],
    REPORT_LIMIT: { limit: () => ({ success: true }) },
    DB: { prepare(sql) {
      const stmt = db.prepare(sql);
      return { run: () => stmt.run(), all: () => ({ results: stmt.all() }),
        bind: (...args) => ({ run: () => stmt.run(...args), first: () => stmt.get(...args) }) };
    } }
  };
  return { db, env };
}

test('production baseline plus published stable releases, with read-only checks and offline retention', async t => {
  const { receive, syncVersions } = await import('../reports/worker.mjs');
  const { db, env } = fixture(t);
  const url = 'https://example.invalid/v1/report';
  const probe = async version => (await receive(new Request(url + '?version=' + version, { method: 'HEAD' }), env)).status;
  const submit = async version => {
    const body = JSON.stringify({ version, platform: 'win32', arch: 'x64', event: 'gpu', reason: 'crashed' });
    return (await receive(new Request(url, { method: 'POST', body,
      headers: { 'content-type': 'application/json', 'content-length': String(body.length) } }), env)).status;
  };
  for (let patch = 8; patch <= 16; patch++) {
    assert.equal(await probe('1.8.' + patch), 204);
    assert.equal(await submit('1.8.' + patch), 202);
  }
  const stable = tag_name => ({ tag_name, draft: false, prerelease: false });
  assert.equal(await submit('1.8.17'), 400);
  await syncVersions(env.DB, (dest, opts) => {
    assert.equal(dest, 'https://api.github.com/repos/ShangGuanPeiYin/ArkMates/releases?per_page=30');
    assert.equal(opts.redirect, 'manual');
    assert.equal(new Headers(opts.headers).has('authorization'), false);
    return Response.json([stable('v1.8.17'), stable('v1.8.7'), stable('v1.9.0-rc'), stable('v1.09.0'),
      { ...stable('v1.8.18'), draft: true }, { ...stable('v1.8.19'), prerelease: true }, null]);
  });
  await syncVersions(env.DB, () => Response.json([stable('v2.0.0'), stable('v2.0.0')]));
  await assert.rejects(syncVersions(env.DB, () => new Response(null, { status: 403 })));
  for (const bad of ['1.8.7','1.8.18','1.8.19','1.9.0-rc','1.09.0','9.9.9']) {
    assert.equal(await probe(bad), 404);
    assert.equal(await submit(bad), 400);
  }
  assert.equal(await probe('1.8.17'), 204);
  assert.equal(db.prepare('SELECT SUM(hits) AS n FROM reports').get().n, 9);
  assert.equal(await submit('1.8.17'), 202);
  assert.equal(await submit('2.0.0'), 202);
});

test('private report pipeline strips secrets, groups events and rejects public destinations', async t => {
  const { receive, flush } = await import('../reports/worker.mjs');
  const { db, env } = fixture(t);
  let allowed = false;
  env.REPORT_LIMIT.limit = () => ({ success: allowed });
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
  global.fetch = (url, opts) => url.includes('/ArkMates/releases') ? new Response(null, { status: 403 }) : send(url, opts);
  await assert.rejects(worker.scheduled({}, env), /RELEASES 403/);
  assert.match(writes[3].body, /收到 5 次/);
  global.fetch = (url, opts) => url.includes('/releases?') ? Response.json([
    { tag_name: 'v1.9.0', draft: false, prerelease: false }
  ]) : send(url, opts);
  await worker.scheduled({}, env);
  assert.equal(db.prepare('SELECT version FROM report_versions').get().version, '1.9.0');
  assert.equal(db.prepare('SELECT * FROM sync_health').get(), undefined);
  assert.match(writes[3].body, /收到 5 次/);
});

test('a rate-limited GitHub API can only fall back to the exact official latest stable release', async t => {
  const { syncVersions } = await import('../reports/worker.mjs');
  const { env, db } = fixture(t);
  const base = 'https://github.com/ShangGuanPeiYin/ArkMates/releases/';
  function latest(location) {
    return syncVersions(env.DB, (url, opts) => {
      if (url.startsWith('https://api.github.com/')) return new Response(null, { status: 403 });
      assert.equal(url, base + 'latest');
      assert.equal(opts.method, 'HEAD');
      assert.equal(opts.redirect, 'manual');
      assert.equal(new Headers(opts.headers).has('authorization'), false);
      return new Response(null, { status: 302, headers: { location } });
    });
  }
  for (const invalid of ['https://example.org/tag/v9.9.9', base + 'tag/v9.9.9-rc', base + 'tag/v1.8.7',
    base + 'tag/v1.9.2?tag/v1.9.3', base + 'tag/v1.9.9/extra']) await assert.rejects(latest(invalid));
  await latest(base + 'tag/v1.8.17');
  assert.deepEqual(db.prepare('SELECT version FROM report_versions').all().map(row => row.version), ['1.8.17']);
});
