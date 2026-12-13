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

test('ConfigStore merges companion defaults and migrates retired deepseek-chat / legacy companion persona', (t) => {
  const { dir } = fixture(t);
  const file = path.join(dir, 'config.json');
  assert.equal(DEFAULT_CONFIG.ai.persona, 'arknights');
  assert.equal(DEFAULT_CONFIG.ai.model, 'deepseek-flash');
  fs.writeFileSync(file, JSON.stringify({ ai: { persona: 'companion', apiKey: 'old', model: 'deepseek-chat' } }));
  const { ai } = new ConfigStore(file).getAll();
  assert.deepEqual(ai, { ...DEFAULT_CONFIG.ai, persona: 'arknights', apiKey: 'old', model: 'deepseek-flash' });
  assert.equal(ai.memoryScope, 'hybrid');
  assert.equal(ai.autoMemory, true);
  assert.equal(ai.userNickname, '博士');
});

test('DeepSeek official endpoint disables default thinking mode and remaps retired deepseek-chat', async () => {
  let capturedBody = null;
  await chatWithPet({
    apiBase: 'https://api.deepseek.com/v1',
    apiKey: 'sk-test',
    model: 'deepseek-chat',
    prompt: '你好',
    fetchImpl: async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return response('你好，博士。');
    },
  });
  assert.equal(capturedBody.model, 'deepseek-flash');
  assert.deepEqual(capturedBody.thinking, { type: 'disabled' });
});

test('old settings normalize on save and only the official host migrates models', (t) => {
  const file = path.join(fixture(t).dir, 'config.json');
  const config = new ConfigStore(file);
  config.update({ ai: { apiBase: 'https://API.DEEPSEEK.COM:443/v1/', model: ' deepseek-reasoner ', persona: 'companion' } });
  const { ai } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(ai.model, 'deepseek-flash');
  assert.equal(ai.persona, 'arknights');
  for (const apiBase of ['https://api.deepseek.com.example/v1', 'https://example.org/api.deepseek.com', 'http://localhost:11434/v1']) {
    config.update({ ai: { apiBase, model: 'deepseek-chat', persona: 'concise' } });
    const loaded = new ConfigStore(file).getAll().ai;
    assert.equal(loaded.model, 'deepseek-chat');
    assert.equal(loaded.persona, 'concise');
  }
});

test('official chat and digest handle Flash, Pro, blank and legacy models', async () => {
  for (const model of ['deepseek-flash', 'deepseek-v4-pro', '', ' deepseek-reasoner ']) {
    const bodies = [];
    const options = {
      ...api, apiBase: 'https://API.DEEPSEEK.COM:443/v1/chat/completions/', model,
      fetchImpl: async (url, opts) => {
        bodies.push(JSON.parse(opts.body));
        return response(JSON.stringify({ summary: '摘要', facts: [] }));
      },
    };
    await chatWithPet({ ...options, prompt: '你好' });
    assert.equal((await consolidateMemory({ ...options, messagesToDigest: [] })).ok, true);
    assert.deepEqual(bodies.map(body => body.max_tokens), [2000, 1600]);
    for (const body of bodies) {
      assert.equal(body.model, model === 'deepseek-v4-pro' ? model : 'deepseek-flash');
      assert.deepEqual(body.thinking, { type: 'disabled' });
    }
  }
});

test('settings list six presets and two styles; other endpoints receive no DeepSeek overrides', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/settings.html'), 'utf8');
  const presets = Array.from(html.matchAll(/data-base="([^"]+)" data-model="([^"]+)">([^<]+)/g), match => match.slice(1));
  assert.deepEqual(presets.map(([, model, label]) => [label, model]), [
    ['DeepSeek Flash', 'deepseek-flash'], ['DeepSeek Pro', 'deepseek-v4-pro'], ['Gemini', 'gemini-2.5-flash'],
    ['通义千问', 'qwen-plus'], ['OpenAI', 'gpt-4o-mini'], ['本地 Ollama', 'qwen2.5:7b'],
  ]);
  assert.equal(presets[2][0], 'https://generativelanguage.googleapis.com/v1beta/openai');
  const styles = html.match(/<select id="ai-persona"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual(Array.from(styles.matchAll(/value="([^"]+)">([^<]+)/g), match => match.slice(1)), [
    ['arknights', '明日方舟干员口吻'], ['concise', '简洁专业助手'],
  ]);
  const others = presets.slice(2).concat([['https://api.deepseek.com.example/v1', 'deepseek-reasoner']]);
  for (const [apiBase, model] of others) {
    await chatWithPet({ ...api, apiBase, model, prompt: '你好', fetchImpl: async (url, opts) => {
      assert.equal(url, apiBase + '/chat/completions');
      const body = JSON.parse(opts.body);
      assert.equal(body.model, model);
      assert.ok(!('thinking' in body));
      return response('收到');
    } });
  }
});

test('opening memory creates valid JSON once and never rewrites an existing file', (t) => {
  const { dir, file, store, append } = fixture(t);
  assert.equal(fs.existsSync(file), false);
  assert.equal(store.ensureFileExists(), file);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).global.conversations[0].messages, []);
  append(1, 'op:a');
  const before = fs.readFileSync(file);
  t.mock.method(fs, 'writeFileSync', () => assert.fail('unexpected write'));
  assert.equal(store.ensureFileExists(), file);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readdirSync(dir), ['companion-memory.json']);
});

test('failed first creation leaves no incomplete memory file and can be retried', (t) => {
  const { store, file, dir } = fixture(t);
  t.mock.method(fs, 'renameSync', () => { throw new Error('install failed'); }, { times: 1 });
  assert.throws(() => store.ensureFileExists(), /install failed/);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(store.ensureFileExists(), file);
  assert.equal(JSON.parse(fs.readFileSync(file)).version, 2);
});

test('MemoryStore installs complete JSON, isolates snapshots and recovers after corruption', (t) => {
  const { file, append, store } = fixture(t);
  const first = append(0);
  const snapshot = store.getThread('global');
  snapshot.messages[0].content = 'changed';
  assert.deepEqual(store.getThread('global').messages, [first]);
  assert.deepEqual(new MemoryStore(file).getThread('global'), store.getThread('global'));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 2);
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
      assert.equal(JSON.parse(fs.readFileSync(src)).global.conversations[0].messages.length, 2);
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

test('all conversation messages beyond 200 are preserved in a single file with stable cursor', (t) => {
  const { append, store, file } = fixture(t);
  append(0);
  const id = append(1).id;
  store.applyConsolidation('global', { rollingSummary: '摘要', consolidatedUpToId: id });
  for (let i = 2; i <= 230; i++) append(i);
  store.addFact('global', '喜欢热茶');
  const loaded = new MemoryStore(file);
  const thread = loaded.getThread('global');
  assert.equal(thread.rollingSummary, '摘要');
  assert.equal(thread.facts[0].text, '喜欢热茶');
  for (const limit of [0, 16, 200]) {
    const snapshot = loaded.getThread('global', limit);
    assert.deepEqual(snapshot.stats, thread.stats);
    assert.deepEqual(snapshot.messages, thread.messages.slice(231 - limit));
  }
  assert.equal(loaded.hasMessage('global', id), true);
  const batch = loaded.getPendingForConsolidation('global', { maxBatch: 100 });
  assert.deepEqual(batch, thread.messages.slice(2, 102));
  batch[0].content = 'changed';
  assert.equal(loaded.getThread('global').messages[2].content, '2');
  loaded.clearMessages('global');
  assert.equal(loaded.hasMessage('global', id), false);
  assert.equal(thread.messages.length, 231);
  assert.equal(thread.messages[0].content, '0');
  assert.equal(thread.messages.at(-1).content, '230');
  assert.equal(thread.lastConsolidatedMessageId, id);
  assert.equal(thread.stats.pendingConsolidationCount, 229);
});

test('bounded manual consolidation leaves a final pair rather than a stranded message', (t) => {
  const { store, append } = fixture(t);
  const messages = Array.from({ length: 5 }, (_, index) => append(index));
  const pending = () => store.getPendingForConsolidation('global', { force: true, maxBatch: 4 });
  assert.deepEqual(pending(), messages.slice(0, 3));
  store.applyConsolidation('global', { rollingSummary: '摘要', consolidatedUpToId: pending().at(-1).id });
  assert.deepEqual(pending(), messages.slice(3));
});

test('facts normalize punctuation, case and spaces, prioritize manual entries and cap at 100', (t) => {
  const { store, append, file } = fixture(t);
  assert.throws(() => store.addFact('global', '  '));
  const fact = store.addFact('global', '喜欢 Tea！', 'profile', 'auto');
  const manual = store.addFact('global', '喜欢tea', 'profile');
  assert.equal(manual.id, fact.id);
  const added = store.applyConsolidation('global', {
    consolidatedUpToId: append(0).id, rollingSummary: '长'.repeat(600),
    newFacts: ['喜欢 TEA。', ...Array.from({ length: 110 }, (_, i) => '事实' + i), '事实109！'],
  });
  assert.equal(added, 99);
  const thread = new MemoryStore(file).getThread('global');
  assert.equal(thread.rollingSummary.length, 600);
  assert.ok(thread.lastConsolidatedAt);
  assert.equal(thread.facts.length, 100);
  assert.deepEqual(thread.facts[0], manual);
  assert.equal(thread.facts.filter((f) => f.text.includes('49')).length, 1);
  assert.equal(store.deleteFact('global', manual.id), true);
  assert.equal(store.deleteFact('global', manual.id), false);
  assert.equal(store.getThread('global').stats.factCount, 99);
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

test('both personas include nickname, time, summary, notes and facts', () => {
  for (const [persona, style] of [['arknights', '罗德岛'], ['concise', '简洁专业']]) {
    const text = buildCompanionSystemPrompt({ ...profile, persona, timeContext: '清晨' });
    for (const part of [style, '清晨', '小林', '多鼓励', '项目冲刺', '喜欢热茶']) assert.ok(text.includes(part));
  }
  assert.match(buildCompanionSystemPrompt({}), /博士/);
  assert.equal(buildCompanionSystemPrompt({ ...profile, persona: 'companion' }), buildCompanionSystemPrompt(profile));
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
  const result = await digest(JSON.stringify({ summary: '长'.repeat(1400), facts: ['长'.repeat(80)] }));
  assert.equal(result.summary.length, 1200);
  assert.equal(result.facts[0].length, 60);
});

test('invalid consolidation output fails safely', async () => {
  for (const raw of ['not json', '{bad}', '{}', '{"summary":" ","facts":[]}', '{"summary":"有效","facts":42}']) {
    const result = await digest(raw);
    assert.equal(result.ok, false);
    assert.match(result.error, /JSON/);
  }
});

test('skin and promotion history migrates chronologically without losing notes or duplicating on reload', t => {
  const { file, store, append } = fixture(t);
  const key = id => resolveThreadKey('per-operator', id);
  assert.equal(key('010_chen_epoque#3'), 'op:010_chen');
  assert.equal(key('1001_amiya2_casc#1'), 'op:002_amiya');
  assert.equal(key('1037_amiya3'), 'op:002_amiya');
  const legacy = 'op:010_chen_epoque#3';
  const old = (i, facts = []) => ({ messages: [{ id: String(i), role: 'user', content: String(i), timestamp: i }], facts, rollingSummary: '' });
  fs.writeFileSync(file, JSON.stringify({ version: 1, threads: {
    [legacy]: old(2, [{ id: 'fact', text: '旧记忆' }]), 'op:010_chen': old(1), 'op:1001_amiya2_casc#1': old(3),
  } }));
  const migrated = new MemoryStore(file);
  const chen = migrated.getThread(key('010_chen'));
  assert.deepEqual(chen.messages.map(m => m.content), ['1', '2']);
  assert.equal(chen.facts[0].text, '旧记忆');
  assert.equal(migrated.getThread(key('002_amiya')).messages[0].content, '3');
  migrated.addFact('op:010_chen', '新记忆');
  assert.equal(new MemoryStore(file).getThread('op:010_chen').messages.length, 2);
  assert.ok(!JSON.parse(fs.readFileSync(file)).operators['010_chen_epoque#3']);
});

test('legacy global scope migrates once, explicit global survives restart', t => {
  const file = path.join(fixture(t).dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ ai: { memoryScope: 'global' } }));
  const cfg = new ConfigStore(file);
  assert.equal(cfg.getAll().ai.memoryScope, 'hybrid');
  cfg.update({ ai: { memoryScope: 'global' } });
  assert.equal(new ConfigStore(file).getAll().ai.memoryScope, 'global');
});

test('v1 exact global archive, unique name attribution and private facts stay isolated', t => {
  const { file, dir } = fixture(t);
  const messages = ['甲','乙','甲','未知'].map((operatorName,i) => ({
    id: 'm'+i, timestamp:i, role:'user', operatorName, operatorId:['010_chen_a#2','002_amiya','',''][i],content:'内容'+i,
  }));
  const legacy = { messages, facts: [{ id:'x',text:'旧约定' }], rollingSummary: '旧摘要' };
  const bytes = JSON.stringify({ version:1,threads:{global:legacy} });
  fs.writeFileSync(file, bytes);
  const store = new MemoryStore(file);
  assert.equal(fs.readFileSync(path.join(dir,'companion-memory.v1.bak.json'),'utf8'),bytes);
  assert.deepEqual(store.getThread('global').messages,messages);
  assert.deepEqual(store.getThread('global').facts,legacy.facts);
  assert.deepEqual(store.getThread('op:010_chen').messages,[messages[0],messages[2]]);
  assert.deepEqual(store.getThread('op:002_amiya').messages,[messages[1]]);
  assert.deepEqual(store.data.doctorProfile.facts,[]);
  assert.deepEqual(new MemoryStore(file).data,store.data);
});

test('sessions persist, share facts but not summaries, restore and delete safely', t => {
  const { store,file,append } = fixture(t);
  const args = ['hybrid','010_chen_epoque#3'];
  const key = resolveThreadKey(...args);
  const first = append(0,key);
  store.applyConsolidation(key,{rollingSummary:'第一话',consolidatedUpToId:first.id,share:true,newFacts:[
    {scope:'doctor',key:'drink',text:'咖啡'},'约定',
  ]});
  const old = store.getThread(key);
  const next = store.createConversation(...args);
  assert.equal(next.facts[0].text,'约定');
  assert.equal(next.rollingSummary,'');
  assert.equal(next.messages.length,0);
  store.applyConsolidation(key,{rollingSummary:'新',share:true,consolidatedUpToId:append(1,key).id,
    newFacts:[{scope:'doctor',key:'drink',text:'红茶'}]});
  const reopened = new MemoryStore(file);
  assert.equal(reopened.getThread(key).id,next.id);
  assert.deepEqual(reopened.data.doctorProfile.facts.map(f=>f.text),['红茶']);
  assert.equal(reopened.listConversations(...args).length,2);
  assert.equal(reopened.switchConversation(...args,old.id).rollingSummary,'第一话');
  assert.equal(reopened.deleteConversation(...args,old.id).id,next.id);
  assert.equal(reopened.deleteConversation(...args,next.id).messages.length,0);
  assert.equal(reopened.getThread(key).facts.length,1);
  assert.equal(reopened.getThread('op:002_amiya').facts.length,0);
});

test('old and private messages never become shared facts after changing scope', t => {
  const { store } = fixture(t);
  const shared = { memoryScope: 'hybrid' };
  assert.equal(store.canShareBatch('hybrid', [shared, {}]), false);
  assert.equal(store.canShareBatch('hybrid', [shared, { memoryScope: 'per-operator' }]), false);
  assert.equal(store.canShareBatch('per-operator', [shared]), false);
  assert.equal(store.canShareBatch('hybrid', [shared]), true);
});

test('cleared or switched sessions reject stale digests and delayed commits', t => {
  const { store, append } = fixture(t);
  const key = 'op:010_chen';
  const old = append(1, key);
  const original = store.getThread(key).id;
  const digest = () => store.applyConsolidation(key, { consolidatedUpToId: old.id,
    rollingSummary: '无效', share: true, newFacts: [{ scope: 'doctor', text: '无效' }] });
  store.createConversation('hybrid', '010_chen');
  assert.throws(() => store.commitTurn(key, original, [old]), /切换/);
  assert.throws(digest, /变更/);
  store.switchConversation('hybrid', '010_chen', original);
  store.clearMessages(key);
  assert.throws(digest, /变更/);
  assert.equal(store.getThread(key).rollingSummary, '');
  assert.deepEqual(store.data.doctorProfile.facts, []);
});
