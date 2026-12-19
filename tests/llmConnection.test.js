const test = require('node:test');
const assert = require('node:assert/strict');
const { testConnection } = require('../src/main/llmClient');

const config = { apiBase: 'https://custom.invalid/v1/', apiKey: 'example', model: 'custom-model' };
const success = { ok: true, json: async () => ({ choices: [{ message: { content: 'OK' } }] }) };

test('probe uses only supplied credentials and a minimal prompt, returning model and latency', async () => {
  const result = await testConnection({
    ...config,
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://custom.invalid/v1/chat/completions');
      assert.equal(init.headers.Authorization, 'Bearer example');
      assert.equal(init.method, 'POST');
      assert.ok(init.signal instanceof AbortSignal);
      const body = JSON.parse(init.body);
      assert.equal(body.max_tokens, 16);
      assert.equal(body.model, config.model);
      assert.deepEqual(body.messages, [{ role: 'user', content: 'Reply OK' }]);
      assert.equal(body.thinking, undefined);
      return success;
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.model, config.model);
  assert.ok(Number.isInteger(result.latencyMs) && result.latencyMs >= 0);
});

test('official DeepSeek probe resolves aliases and disables thinking without duplicating suffix', async () => {
  const result = await testConnection({
    ...config, apiBase: 'https://api.deepseek.com/v1/chat/completions///', model: 'deepseek-chat',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.deepseek.com/v1/chat/completions');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'deepseek-flash');
      assert.deepEqual(body.thinking, { type: 'disabled' });
      return success;
    },
  });
  assert.equal(result.model, 'deepseek-flash');
});

test('probe rejects missing credentials or invalid endpoints before network access', async () => {
  const probe = patch => testConnection({ ...config, ...patch, fetchImpl: assert.fail });
  await assert.rejects(probe({ apiKey: ' ' }), /API Key/);
  await assert.rejects(probe({ apiBase: 'file:///example' }), /接口地址/);
  await assert.rejects(probe({ model: ' ' }), /模型名称/);
});

test('local connection test shares the saved prompt timeout instead of the cloud probe deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const local = { ...config, apiBase: 'http://127.0.0.1:1234/v1', localTimeoutSeconds: 90 };
  const probe = ms => testConnection({ ...local, fetchImpl: async (_, { signal }) => {
    t.mock.timers.tick(ms);
    signal.throwIfAborted();
    return success;
  } });
  assert.equal((await probe(89000)).ok, true);
  await assert.rejects(probe(90001), /本地 AI.*90 秒/);
});

test('probe reports HTTP failures without echoing provider response or secrets', async () => {
  for (const status of [401, 403, 404, 429, 503]) {
    const fetchImpl = async () => ({ ok: false, status, text: async () => config.apiKey });
    await assert.rejects(testConnection({ ...config, fetchImpl }), error =>
      error.message.includes(String(status)) && !error.message.includes(config.apiKey));
  }
});

test('probe reports 15-second timeout and malformed success payloads', async () => {
  const timeout = async () => { throw new DOMException('timeout', 'TimeoutError'); };
  await assert.rejects(testConnection({ ...config, fetchImpl: timeout }), /超时（15 秒）/);
  const empty = async () => ({ ok: true, json: async () => ({}) });
  await assert.rejects(testConnection({ ...config, fetchImpl: empty }), /有效文本/);
});
