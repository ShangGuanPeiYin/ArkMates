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
  assert.match(record.basicInfo, /测试.*男.*未感染/);
  assert.doesNotMatch(record.basicInfo, /身高|178|体检/);
  assert.equal(record.resume, '曾任 信使');
  assert.ok(record.storySummary.length <= 320);
  assert.match(record.storySummary, /过去.*升变经历/);
  assert.deepEqual(record.voiceLines, ['就任', '交谈', '问候语']);
  assert.deepEqual(distillLoreIndex({}, null), {});
});

test('voice priority respects both seven samples and 300 characters', () => {
  for (const length of [1, 200]) {
    const charWords = ['任命助理', '交谈1', '交谈2', '交谈3', '信赖提升后交谈1', '信赖提升后交谈2',
      '信赖提升后交谈3', '问候', '闲置'].map(title => voice(title, title.repeat(length))).reverse();
    const { voiceLines } = distillLoreIndex(book, { charWords })[charId];
    assert.ok(voiceLines.length <= 7 && voiceLines.join('').length <= 300);
    if (length === 1) assert.equal(voiceLines.length, 7);
    assert.match(voiceLines[0], /^任命助理/);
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
  fs.mkdirSync(file + '.tmp');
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
    assert.match(plain, /上午.*偏好.*昨天/s);
  }
});
