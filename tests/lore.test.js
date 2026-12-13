const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LoreStore, TERRA_WORLDBOOK, resolveOperatorBaseId, resolveLoreCharId, distillLoreIndex } = require('../src/main/loreStore');
const { buildCompanionSystemPrompt } = require('../src/main/llmClient');
const { DEFAULT_CONFIG } = require('../src/main/configStore');

const id = '4064_mlynar';
const charId = 'char_' + id;
const story = (storyTitle, storyText) => ({ storyTitle, stories: [{ storyText }] });
const book = { handbookDict: { [charId]: { storyTextAudio: [
  story('基础档案', '【代号】测试【身高】178cm【性别】男【矿石病感染情况】\n未感染'),
  story('客观履历', '曾任\n  信使'), story('综合体检测试', '体检数值'),
  story('档案资料一', '过去'.repeat(300)), story('升变档案二', '升变经历'.repeat(100)),
] } } };
const voice = (voiceTitle, voiceText, wordKey = charId) => ({ charId, wordKey, voiceTitle, voiceText });
const words = { charWords: [
  voice('问候', '问候语'), voice('任命助理', '就任'), voice('交谈1', '交谈'),
  voice('交谈1', '时装回忆', charId + '_epoque#28'), { ...voice('交谈2', '他人'), charId: 'other' },
] };
const response = url => ({ ok: true, json: async () => url.includes('handbook_info') ? book : words });
function tempFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-lore-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'operator-lore.json');
}

test('base IDs retain alters, normalize Amiya forms and isolate enemies', () => {
  assert.equal(resolveOperatorBaseId(id + '_epoque#28'), id);
  assert.equal(resolveLoreCharId('1028_texas2_epoque#36'), 'char_1028_texas2');
  for (const skin of ['1001_amiya2_casc#1', '1037_amiya3']) assert.equal(resolveLoreCharId(skin), 'char_002_amiya');
  for (const enemy of ['enemy_1', '1000_gopro_2', '10001_trslim']) assert.equal(resolveOperatorBaseId(enemy), enemy);
  assert.equal(resolveLoreCharId('1000_gopro', 'Enemy'), null);
  assert.equal(resolveOperatorBaseId(id + '_epoque#28', 'Enemy'), id + '_epoque#28');
});

test('distillation selects identity, multiple chapters and exact default voice keys', () => {
  const record = distillLoreIndex(book, words)[charId];
  assert.match(record.basicInfo, /测试.*178.*男.*未感染/s);
  assert.doesNotMatch(record.basicInfo, /体检/);
  assert.equal(record.resume, '曾任\n  信使');
  assert.deepEqual(record.stories.map(s => s.text), ['过去'.repeat(300), '升变经历'.repeat(100)]);
  assert.deepEqual(record.voiceLines.map(v => v.text), ['就任', '交谈', '问候语']);
  assert.deepEqual(distillLoreIndex({}, null), {});
});

test('voice priority preserves even long samples and caps at 15 scenes', () => {
  for (const length of [1, 200]) {
    const charWords = ['任命助理', '交谈1', '交谈2', '交谈3', '信赖提升后交谈1', '信赖提升后交谈2',
      '信赖提升后交谈3', '问候', '闲置', '戳一下', '晋升后交谈1', '晋升后交谈2', '信赖触摸', '干员报到', '生日', '作战中1'].map(title => voice(title, title.repeat(length))).reverse();
    const { voiceLines } = distillLoreIndex(book, { charWords })[charId];
    assert.equal(voiceLines.length, 15);
    assert.equal(voiceLines[0].text, '任命助理'.repeat(length));
    assert.equal(new Set(voiceLines.map(v => v.category)).size, 5);
  }
});

test('single flight, CDN fallback, GitHub preference and atomic note retention during refresh', async t => {
  const file = tempFile(t);
  const urls = [];
  const store = new LoreStore(file, async url => {
    urls.push(url);
    return url.includes('jsdelivr') ? { ok: false, status: 503 } : response(url);
  });
  const pending = store.sync();
  assert.equal(store.sync(), pending);
  store.setCustomNote(charId, '专属');
  await pending;
  assert.equal(urls.length, 4);
  assert.ok(urls.every(url => /\/(handbook_info|charword)_table\.json$/.test(url)));
  urls.length = 0;
  await store.sync('github');
  assert.equal(urls.length, 2);
  assert.ok(urls.every(url => url.startsWith('https://raw.githubusercontent.com/')));
  assert.equal(fs.existsSync(file + '.tmp'), false);
  fs.writeFileSync(file, '{');
  const recovered = new LoreStore(file);
  assert.equal(recovered.getOperatorLore(id + '_epoque#28').customNote, '专属');
  assert.equal(recovered.getOperatorLore(id).hasLore, true);
  recovered.setCustomNote(charId, '');
  assert.equal(new LoreStore(file).getOperatorLore(id).customNote, '');
});

test('failed downloads and failed writes never replace good data', async t => {
  const file = tempFile(t);
  const store = new LoreStore(file, async () => { throw new Error('offline'); });
  store.setCustomNote(charId, '原设定');
  await assert.rejects(store.sync(), /下载失败/);
  assert.equal(store.syncPromise, null);
  fs.mkdirSync(store.notesFile + '.tmp');
  assert.throws(() => store.setCustomNote(charId, '新设定'));
  assert.equal(store.getOperatorLore(id).customNote, '原设定');
  assert.equal(new LoreStore(file).getOperatorLore(id).customNote, '原设定');
});

test('first chat times out without cancelling background work, cached and enemy chats skip download', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const store = new LoreStore(tempFile(t), async url => { await gate; return response(url); });
  let calls = 0;
  const start = () => { calls++; return store.sync(); };
  await store.prepareLore(id, 'Enemy', start);
  assert.equal(calls, 0);
  assert.equal((await store.prepareLore(id, 'Operator', start, 5)).hasLore, false);
  assert.ok(store.syncPromise);
  release();
  await store.syncPromise;
  assert.ok((await store.prepareLore(id, 'Operator', start)).hasLore);
  assert.equal(calls, 1);
});

test('worldbook, outfit and operator records only enter enabled roleplay prompts', () => {
  assert.equal(DEFAULT_CONFIG.ai.loreEnabled, true);
  const args = { persona: 'arknights', operatorLore: { ...distillLoreIndex(book, words)[charId], customNote: '专属' },
    skinLabel: '测试时装', rollingSummary: '昨天', companionNote: '偏好', timeContext: '上午' };
  const contents = [TERRA_WORLDBOOK, '信使', '就任', '测试时装', '专属', '升变经历'];
  const enabled = buildCompanionSystemPrompt(args);
  for (const part of contents) assert.ok(enabled.includes(part));
  for (const patch of [{ persona: 'concise' }, { loreEnabled: false }]) {
    const plain = buildCompanionSystemPrompt({ ...args, ...patch });
    for (const part of contents) assert.ok(!plain.includes(part));
    assert.match(plain, /偏好.*昨天.*上午/s);
  }
});

test('v1 notes survive migration, full sync, deletion and reload without rewriting main cache', async t => {
  const file = tempFile(t);
  fs.writeFileSync(file, JSON.stringify({ version: 1, index: { [charId]: { storySummary: '摘要', voiceLines: ['旧'] } },
    updatedAt: 1, customNotes: { [charId]: '旧补充', char_010_chen: '另一条' } }));
  const store = new LoreStore(file, response);
  assert.equal(store.data.version, 1);
  assert.equal(store.getOperatorLore(id).voiceLines[0].text, '旧');
  store.setCustomNote(charId, '');
  assert.equal(new LoreStore(file).getOperatorLore(id).customNote, '');
  await store.sync();
  const before = fs.readFileSync(file);
  assert.equal(JSON.parse(before).version, 2);
  assert.equal(JSON.parse(before).customNotes, undefined);
  store.setCustomNote(charId, '新的');
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(new LoreStore(file).getOperatorLore('010_chen').customNote, '另一条');
});

test('first operator chat upgrades v1 once, keeps cached lore offline or on timeout and allows manual refresh', async t => {
  for (const scenario of ['success', 'offline', 'timeout']) {
    const file = tempFile(t);
    const legacy = { version: 1, updatedAt: 1, customNotes: { [charId]: '旧补充' },
      index: { [charId]: { storySummary: '旧摘要', voiceLines: ['旧台词'] } } };
    fs.writeFileSync(file, JSON.stringify(legacy));
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let offline = scenario === 'offline';
    const store = new LoreStore(file, async url => {
      if (offline) throw new Error('offline');
      if (scenario === 'timeout') await gate;
      return response(url);
    });
    let attempts = 0;
    const start = () => { attempts++; return store.sync(); };
    await store.prepareLore(id, 'Enemy', start);
    assert.equal(attempts, 0);
    const first = await store.prepareLore(id, 'Operator', start, scenario === 'timeout' ? 5 : 6000);
    assert.equal(first.customNote, '旧补充');
    if (scenario !== 'success') {
      assert.equal(first.stories[0].text, '旧摘要');
      assert.deepEqual(JSON.parse(fs.readFileSync(file)), legacy);
      assert.equal((await store.prepareLore(id, 'Operator', start)).voiceLines[0].text, '旧台词');
      assert.equal(attempts, 1);
      if (offline) {
        offline = false;
        await store.sync();
      } else {
        release();
        await store.syncPromise;
      }
    }
    assert.equal(store.data.version, 2);
    assert.equal((await store.prepareLore(id, 'Operator', start)).stories[0].text, '过去'.repeat(300));
    assert.equal(new LoreStore(file).getOperatorLore(id).customNote, '旧补充');
    assert.equal(attempts, 1);
  }
});

test('full three chapters, clinical analysis, promotion and offline operator prompts', () => {
  const chapters = [412, 527, 431].map((n,i) => story('档案资料' + '一二三'[i], '文'.repeat(n)));
  const record = distillLoreIndex({ handbookDict: { char_128_plosis: { storyTextAudio: [
    ...chapters, story('客观履历','莱茵生命'), story('临床诊断分析','分析'), story('晋升记录','晋升'),
  ] } } }, {})['char_128_plosis'];
  assert.deepEqual(record.stories.map(s => s.text.length), [412,527,431]);
  assert.equal(record.clinicalAnalysis, '分析');
  assert.equal(record.promotionRecords[0].text, '晋升');
  assert.equal(record.starterPrompts.length, 3);
  assert.match(record.starterPrompts[0], /莱茵生命/);
});
