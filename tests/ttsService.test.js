const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { speechText, splitSpeechText } = require('../src/main/speechText');
const { TtsService, resolveTtsSettings, speechEndpoint, requestSpeech } = require('../src/main/ttsService');

const settings = { enabled: true, apiBase: 'http://127.0.0.1:8765/v1', apiKey: '',
  model: 'example-model', voice: 'example-voice', autoRead: true, volume: 0.4, timeoutSeconds: 600 };
const wave = Buffer.from('RIFF0000WAVEdata0000');
const audio = () => new Response(wave, { headers: { 'content-type': 'audio/wav' } });
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

test('speech skips full/half-width nested and multiline directions while preserving the original', () => {
  const original = '（低头（整理文件））博士，(微笑\n点头)早上好。';
  assert.equal(speechText(original), '博士， 早上好。');
  assert.equal(original, '（低头（整理文件））博士，(微笑\n点头)早上好。');
  assert.equal(speechText('Hello (smiles) Doctor.'), 'Hello Doctor.');
  assert.equal(speechText('（安静地看着你）'), '');
  assert.equal(speechText('博士。（尚未闭合的动作'), '博士。');
  assert.deepEqual(splitSpeechText('（动作）……'), []);
});

test('long speech splits at sentence/word boundaries and counts Unicode code points', () => {
  const text = '甲'.repeat(320) + '。' + '乙'.repeat(700) + '🙂'.repeat(20);
  const chunks = splitSpeechText(text);
  assert.equal(chunks[0], '甲'.repeat(320) + '。');
  assert.ok(chunks.every(chunk => Array.from(chunk).length <= 500));
  assert.equal(chunks.join(''), text);
  assert.ok(!chunks.some(chunk => /[\ud800-\udfff]/u.test(chunk.replace(/🙂/gu, ''))));
  assert.equal(splitSpeechText('hello world hello world', 14)[0], 'hello world');
});

test('connection settings stay global while current pet overrides voice and auto-read', () => {
  const cfg = { tts: settings, activePetId: 'b', pets: [
    { id: 'a', ttsOverride: { voice: 'other', autoRead: true } },
    { id: 'b', ttsOverride: { voice: ' chosen ', autoRead: false } },
  ] };
  assert.deepEqual(resolveTtsSettings(cfg), { ...settings, voice: 'chosen', autoRead: false });
  cfg.pets[1].ttsOverride = { voice: '', autoRead: null };
  assert.deepEqual(resolveTtsSettings(cfg), settings);
  assert.equal(cfg.tts.voice, 'example-voice');
});

test('base URLs and full speech endpoints resolve consistently', () => {
  for (const suffix of ['/v1', '/v1/', '/v1/audio/speech', '/v1/audio/speech/']) {
    assert.equal(speechEndpoint('http://localhost:8000' + suffix), 'http://localhost:8000/v1/audio/speech');
  }
  assert.equal(speechEndpoint('https://example.test/v1?region=x'), 'https://example.test/v1/audio/speech?region=x');
  for (const value of ['', 'file:///tmp/audio', 'data:audio/wav,a']) assert.throws(() => speechEndpoint(value), /HTTP/);
});

test('speech transport sends the public schema, allows no key, and accepts binary WAV', async () => {
  const result = await requestSpeech(settings, '博士，早上好。', { fetchImpl: async (url, options) => {
    assert.equal(url, settings.apiBase + '/audio/speech');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(options.body), { model: 'example-model', voice: 'example-voice',
      input: '博士，早上好。', response_format: 'wav' });
    return audio();
  } });
  assert.deepEqual(Buffer.from(result), wave);
  await requestSpeech({ ...settings, apiKey: ' test-secret ' }, 'hello', { fetchImpl: async (_, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-secret');
    return audio();
  } });
});

test('transport reports parameter, authentication, busy and invalid-audio errors', async () => {
  for (const status of [400, 401, 403, 404, 429, 500, 503]) {
    await assert.rejects(requestSpeech(settings, 'hello', { fetchImpl: async () => new Response('', { status }) }), new RegExp(String(status)));
  }
  await assert.rejects(requestSpeech({ ...settings, voice: '' }, 'hello'), /声线/);
  await assert.rejects(requestSpeech(settings, 'hello', { fetchImpl: async () => Response.json({ audio: 'bad' }) }), /WAV/);
  await assert.rejects(requestSpeech(settings, 'hello', { fetchImpl: async () => new Response(wave, {
    headers: { 'content-length': String(40 * 1024 * 1024) },
  }) }), /过大/);
});

function fixture(t, fetchImpl = async () => audio(), autoAck = true) {
  const owner = new EventEmitter();
  const events = [];
  const service = new TtsService({ fetchImpl, playbackTimeoutMs: 1000, emit: (target, event, data) => {
    events.push({ target, event, data });
    if (autoAck && event === 'tts:audio') queueMicrotask(() => service.acknowledge(target, data));
  } });
  t.after(() => service.dispose());
  return { owner, events, service, read: (text, extra = {}) => service.read({ text, settings, owner, ...extra }) };
}

test('service filters only speech, reports state and plays chunks in order', async t => {
  const inputs = [];
  const f = fixture(t, async (_, options) => { inputs.push(JSON.parse(options.body).input); return audio(); });
  const result = await f.read('（微笑）博士，早上好。' + '甲'.repeat(700));
  assert.deepEqual(result, { ok: true });
  assert.equal(inputs.join(''), '博士，早上好。' + '甲'.repeat(700));
  const parts = f.events.filter(e => e.event === 'tts:audio');
  assert.deepEqual(parts.map(e => e.data.index), [0, 1, 2]);
  assert.ok(parts.every(e => e.target === f.owner && e.data.volume === 0.4));
  assert.equal(f.events.at(-1).data.state, 'idle');
});

test('manual stop resolves immediately, drains inference and never overlaps a replacement', async t => {
  const first = deferred();
  let calls = 0;
  const f = fixture(t, async () => ++calls === 1 ? first.promise : audio());
  const old = f.read('旧回复');
  await tick();
  const next = f.read('新回复');
  assert.deepEqual(await old, { ok: false, cancelled: true });
  await tick();
  assert.equal(calls, 1);
  assert.equal(f.events.filter(e => e.event === 'tts:audio').length, 0);
  first.resolve(audio());
  assert.deepEqual(await next, { ok: true });
  assert.equal(calls, 2);
  assert.equal(f.events.filter(e => e.event === 'tts:audio').length, 1);
});

test('only the owner and current chunk can acknowledge playback; stop clears waiting audio', async t => {
  const f = fixture(t, undefined, false);
  const result = f.read('正在朗读');
  await tick();
  const part = f.events.find(e => e.event === 'tts:audio').data;
  assert.equal(f.service.acknowledge({}, part), false);
  assert.equal(f.service.acknowledge(f.owner, { ...part, id: 'old' }), false);
  assert.equal(f.service.acknowledge(f.owner, { ...part, index: 8 }), false);
  assert.equal(f.service.acknowledge(f.owner, null), false);
  assert.equal(f.service.acknowledge(f.owner, { id: part.id }), false);
  assert.equal(f.service.cancel({}), false);
  assert.equal(f.service.cancel(f.owner), true);
  assert.deepEqual(await result, { ok: false, cancelled: true });
  assert.equal(f.service.acknowledge(f.owner, part), false);
});

test('switching backends does not wait for a cancelled request to an unavailable backend', async t => {
  const first = deferred();
  const f = fixture(t, async url => url.includes('8765') ? first.promise : audio());
  const old = f.read('旧后端');
  await tick();
  const next = f.read('新后端', { settings: { ...settings, apiBase: 'http://127.0.0.1:8766/v1' } });
  assert.equal((await old).cancelled, true);
  assert.deepEqual(await next, { ok: true });
  first.resolve(audio());
  await tick();
  assert.equal(f.events.filter(e => e.event === 'tts:audio').length, 1);
});

test('destroyed owners and skipped queued work never receive late audio', async t => {
  const first = deferred();
  let calls = 0;
  const f = fixture(t, async () => { calls++; return first.promise; });
  const old = f.read('第一句');
  await tick();
  const next = f.read('第二句');
  f.owner.emit('destroyed');
  assert.equal((await old).cancelled, true);
  assert.equal((await next).cancelled, true);
  first.resolve(audio());
  await tick();
  assert.equal(calls, 1);
  assert.ok(!f.events.some(e => e.event === 'tts:audio'));
  assert.equal(f.owner.listenerCount('destroyed'), 0);
});

test('backend and player failures finish speech without throwing into chat', async t => {
  const f = fixture(t, async () => new Response('', { status: 503 }));
  assert.match((await f.read('你好')).error, /503/);
  assert.equal(f.events.at(-1).data.state, 'error');
  const other = fixture(t, undefined, false);
  const done = other.read('你好');
  await tick();
  const part = other.events.find(e => e.event === 'tts:audio').data;
  other.service.acknowledge(other.owner, { ...part, error: true });
  assert.match((await done).error, /播放失败/);
});

test('configured synthesis timeout aborts the transport and reports a recoverable error', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t, async (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const result = f.read('慢请求', { settings: { ...settings, timeoutSeconds: 10 } });
  await tick();
  t.mock.timers.tick(10001);
  assert.match((await result).error, /超时/);
});

test('disabled or direction-only messages never contact the backend', async t => {
  const f = fixture(t, assert.fail);
  assert.match((await f.read('hello', { settings: { ...settings, enabled: false } })).error, /启用/);
  assert.match((await f.read('（点头）')).error, /正文/);
});
