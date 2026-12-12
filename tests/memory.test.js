const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { MemoryStore, resolveThreadKey } = require('../src/main/memoryStore');
const { ConfigStore, DEFAULT_CONFIG } = require('../src/main/configStore');
const { formatTimeContext, buildCompanionSystemPrompt, chatWithPet, consolidateMemory } = require('../src/main/llmClient');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-memory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'companion-memory.json');
  const store = new MemoryStore(file);
  const append = (i, key = 'global') => store.appendMessage(key, {
    role: i % 2 ? 'assistant' : 'user', content: String(i), timestamp: 1000 + i,
    operatorId: '128_plosis', operatorName: '白面鸮',
  });
  return { dir, file, store, append };
}

test('ConfigStore merges companion defaults into existing AI profiles', (t) => {
  const { dir } = fixture(t);
  const file = path.join(dir, 'config.json');
  assert.equal(DEFAULT_CONFIG.ai.persona, 'companion');
  fs.writeFileSync(file, JSON.stringify({ ai: { persona: 'arknights', apiKey: 'old' } }));
  const { ai } = new ConfigStore(file).getAll();
  assert.deepEqual(ai, { ...DEFAULT_CONFIG.ai, persona: 'arknights', apiKey: 'old' });
  assert.equal(ai.memoryScope, 'global');
  assert.equal(ai.autoMemory, true);
  assert.equal(ai.userNickname, '博士');
});

test('MemoryStore installs complete JSON, isolates snapshots and recovers after corruption', (t) => {
  const { file, append, store } = fixture(t);
  const first = append(0);
  const snapshot = store.getThread('global');
  snapshot.messages[0].content = 'changed';
  assert.deepEqual(store.getThread('global').messages, [first]);
  assert.deepEqual(new MemoryStore(file).getThread('global'), store.getThread('global'));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 1);
  assert.equal(fs.existsSync(file + '.tmp'), false);
  fs.renameSync(file, file + '.bak');
  assert.deepEqual(new MemoryStore(file).getThread('global').messages, [first]);
  for (const bad of ['{', '{"version":1,"threads":{"global":{"messages":[null]}}}']) {
    fs.writeFileSync(file, bad);
    assert.deepEqual(new MemoryStore(file).getThread('global').messages, []);
  }
});

test('Windows replacement fallback rolls back disk and memory on failure', (t) => {
  const { file, append, store } = fixture(t);
  append(0);
  const rename = fs.renameSync;
  let failInstall = true;
  t.mock.method(fs, 'renameSync', (src, dest) => {
    if (src === file + '.tmp') {
      assert.equal(dest, file);
      assert.equal(JSON.parse(fs.readFileSync(src)).threads.global.messages.length, 2);
      if (fs.existsSync(dest)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      if (failInstall) throw new Error('install failed');
    }
    rename(src, dest);
  });
  assert.throws(() => append(1), /install failed/);
  assert.equal(store.getThread('global').stats.messageCount, 1);
  assert.deepEqual(new MemoryStore(file).getThread('global'), store.getThread('global'));
  failInstall = false;
  append(1);
  assert.equal(new MemoryStore(file).getThread('global').stats.messageCount, 2);
  assert.equal(fs.existsSync(file + '.bak'), false);
});

test('global and per-operator histories and facts stay separate after restart', (t) => {
  const { file, append, store } = fixture(t);
  const key = resolveThreadKey('per-operator', 'a');
  assert.equal(key, 'op:a');
  assert.equal(resolveThreadKey('per-operator', ''), 'global');
  assert.equal(resolveThreadKey('global', 'a'), 'global');
  append(0);
  append(1, key);
  store.addFact(key, '喜欢热茶');
  const loaded = new MemoryStore(file);
  assert.equal(loaded.getThread(key).messages[0].content, '1');
  assert.equal(loaded.getThread('global').messages[0].content, '0');
  assert.equal(loaded.getThread('global').facts.length, 0);
  assert.equal(loaded.getThread('op:b').messages.length, 0);
});

test('automatic batches leave 16 messages, forced batches include the last pair', (t) => {
  const { append, store } = fixture(t);
  const pending = (force = false) => store.getPendingForConsolidation('global', { force });
  append(0);
  assert.deepEqual(pending(true), []);
  append(1);
  assert.equal(pending(true).length, 2);
  for (let i = 2; i < 25; i++) append(i);
  assert.deepEqual(pending(), []);
  append(25);
  assert.equal(pending().length, 10);
  const id = pending().at(-1).id;
  store.applyConsolidation('global', { rollingSummary: '摘要', consolidatedUpToId: id });
  assert.deepEqual(pending(), []);
  assert.equal(pending(true).length, 16);
  assert.equal(pending(true)[0].content, '10');
  assert.equal(store.getPendingForConsolidation('global', { minBatch: 12, keepRecent: 4 }).length, 12);
  assert.equal(store.getThread('global').stats.pendingConsolidationCount, 16);
  store.applyConsolidation('global', { rollingSummary: '新摘要', consolidatedUpToId: pending(true).at(-1).id });
  assert.deepEqual(pending(true), []);
  assert.throws(() => store.applyConsolidation('global', { rollingSummary: '旧', consolidatedUpToId: id }));
});

test('trimming to 200 messages keeps the cursor until its own message expires', (t) => {
  const { append, store, file } = fixture(t);
  append(0);
  const id = append(1).id;
  store.applyConsolidation('global', { rollingSummary: '摘要', consolidatedUpToId: id });
  for (let i = 2; i <= 200; i++) append(i);
  assert.equal(store.getThread('global').lastConsolidatedMessageId, id);
  assert.equal(store.getThread('global').stats.pendingConsolidationCount, 199);
  append(201);
  const thread = new MemoryStore(file).getThread('global');
  assert.equal(thread.messages.length, 200);
  assert.equal(thread.messages[0].content, '2');
  assert.equal(thread.lastConsolidatedMessageId, null);
  assert.equal(thread.stats.pendingConsolidationCount, 200);
});

test('facts normalize punctuation, case and spaces, prioritize manual entries and cap at 40', (t) => {
  const { store, append, file } = fixture(t);
  assert.throws(() => store.addFact('global', '  '));
  const fact = store.addFact('global', '喜欢 Tea！', 'profile', 'auto');
  const manual = store.addFact('global', '喜欢tea', 'profile');
  assert.equal(manual.id, fact.id);
  const added = store.applyConsolidation('global', {
    consolidatedUpToId: append(0).id, rollingSummary: '长'.repeat(600),
    newFacts: ['喜欢 TEA。', ...Array.from({ length: 50 }, (_, i) => '事实' + i), '事实49！'],
  });
  assert.equal(added, 39);
  const thread = new MemoryStore(file).getThread('global');
  assert.equal(thread.rollingSummary.length, 500);
  assert.ok(thread.lastConsolidatedAt);
  assert.equal(thread.facts.length, 40);
  assert.deepEqual(thread.facts[0], manual);
  assert.equal(thread.facts.filter((f) => f.text.includes('49')).length, 1);
  assert.equal(store.deleteFact('global', manual.id), true);
  assert.equal(store.deleteFact('global', manual.id), false);
  assert.equal(store.getThread('global').stats.factCount, 39);
});

test('clear removes cursor, optionally keeps summary and facts, and rejects late digests', (t) => {
  const { store, append, file } = fixture(t);
  const digest = { consolidatedUpToId: append(0).id, rollingSummary: '摘要', newFacts: ['偏好'] };
  store.applyConsolidation('global', digest);
  store.clearMessages('global', { keepFacts: true });
  const thread = store.getThread('global');
  assert.deepEqual(thread.messages, []);
  assert.equal(thread.lastConsolidatedMessageId, null);
  assert.equal(thread.lastConsolidatedAt, null);
  assert.equal(thread.rollingSummary, '摘要');
  assert.equal(thread.facts.length, 1);
  store.clearMessages('global', { keepFacts: false });
  assert.throws(() => store.applyConsolidation('global', digest));
  const empty = new MemoryStore(file).getThread('global');
  assert.deepEqual(empty.facts, []);
  assert.equal(empty.rollingSummary, '');
});

test('time context uses local clock and elapsed time', () => {
  const periods = ['凌晨', '清晨', '上午', '中午', '下午', '傍晚', '夜晚', '深夜'];
  [2, 6, 9, 12, 15, 18, 20, 23].forEach((hour, i) => {
    assert.ok(formatTimeContext(new Date(2026, 1, 1, hour).getTime()).includes(periods[i]));
  });
  const now = Date.now();
  assert.match(formatTimeContext(now, null), /第一次对话/);
  assert.match(formatTimeContext(now, now - 60000), /连续聊天/);
  assert.match(formatTimeContext(now, now - 10800000), /3 小时/);
  assert.match(formatTimeContext(now, now - 172800000), /2 天/);
});

const profile = {
  operatorName: '白面鸮', userNickname: '小林', companionNote: '多鼓励',
  rollingSummary: '项目冲刺', facts: [{ text: '喜欢热茶' }],
};
const api = { apiBase: 'https://mock.invalid/v1/', apiKey: 'test', model: 'test-model' };
const response = (content) => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });

test('all companion personas include nickname, time, summary, notes and facts', () => {
  for (const [persona, style] of [['companion', '老朋友'], ['arknights', '罗德岛'], ['concise', '简洁专业']]) {
    const text = buildCompanionSystemPrompt({ ...profile, persona, timeContext: '清晨' });
    for (const part of [style, '清晨', '小林', '多鼓励', '项目冲刺', '喜欢热茶']) assert.ok(text.includes(part));
  }
  assert.match(buildCompanionSystemPrompt({}), /博士/);
});

test('chat sends only 16 previous messages and the current prompt, with no storage fields', async () => {
  const history = Array.from({ length: 20 }, (_, i) => ({ role: 'user', content: String(i), id: 'private' }));
  const reply = await chatWithPet({
    ...api, ...profile, history, prompt: '你好', nowMs: 1000, lastMessageTimestamp: 500,
    fetchImpl: async (url, opts) => {
      assert.equal(url, 'https://mock.invalid/v1/chat/completions');
      assert.equal(opts.headers.Authorization, 'Bearer test');
      assert.ok(opts.signal instanceof AbortSignal);
      const { model, messages } = JSON.parse(opts.body);
      assert.equal(model, api.model);
      assert.equal(messages.length, 18);
      for (const word of ['白面鸮', '小林', '项目冲刺', '喜欢热茶', '连续聊天']) assert.ok(messages[0].content.includes(word));
      assert.deepEqual(messages[1], { role: 'user', content: '4' });
      assert.deepEqual(messages.at(-1), { role: 'user', content: '你好' });
      return response('  收到  ');
    },
  });
  assert.equal(reply, '收到');
});

test('chat reports invalid configuration, HTTP, timeout and blank responses', async () => {
  await assert.rejects(chatWithPet({}), /API Key/);
  await assert.rejects(chatWithPet({ ...api, fetchImpl: async () => ({ ok: false, status: 401 }) }), /401/);
  await assert.rejects(chatWithPet({ ...api, fetchImpl: async () => response(' ') }), /有效文本/);
  await assert.rejects(chatWithPet({ ...api, fetchImpl: async () => { throw new DOMException('', 'TimeoutError'); } }), /超时/);
});

function digest(content) {
  return consolidateMemory({
    ...api, ...profile, existingSummary: '旧摘要', existingFacts: profile.facts,
    messagesToDigest: [{ role: 'user', content: '你好' }], fetchImpl: async () => response(content),
  });
}

test('consolidation accepts JSON, fenced and embedded objects and bounds text', async () => {
  const json = JSON.stringify({ summary: '近况}更新', facts: ['  热茶  ', '', 42] });
  for (const raw of [json, '```json\n' + json + '\n```', '结果 ' + json + ' 后续 {}']) {
    assert.deepEqual(await digest(raw), { ok: true, summary: '近况}更新', facts: ['热茶'] });
  }
  const result = await digest(JSON.stringify({ summary: '长'.repeat(400), facts: ['长'.repeat(80)] }));
  assert.equal(result.summary.length, 350);
  assert.equal(result.facts[0].length, 60);
});

test('invalid consolidation output fails safely', async () => {
  for (const raw of ['not json', '{bad}', '{}', '{"summary":" ","facts":[]}', '{"summary":"有效","facts":42}']) {
    const result = await digest(raw);
    assert.equal(result.ok, false);
    assert.match(result.error, /JSON/);
  }
});
