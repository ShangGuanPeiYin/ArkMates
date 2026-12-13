const test = require('node:test');
const assert = require('node:assert/strict');
const { CompanionContext } = require('../src/main/companionContext');
const { buildMessages, maxTokens } = require('../src/main/companionPrompt');
const { entries } = require('../src/main/worldbook');

const args = { persona: 'arknights', operatorName: '测试角色', memoryScope: 'hybrid', prompt: '莱茵生命',
  operatorLore: { basicInfo: '档案字段', stories: [{ title: '经历', text: '长'.repeat(3500) + '末尾' }],
    voiceLines: [{ title: '问候', category: '互动', text: '测试台词' }] },
  doctorFacts: ['通用记忆'], facts: ['独立记忆'], desktopContext: '情境事件' };
test('static role prefix, full stories, dynamic notes, context and three styles', () => {
  const sys = buildMessages(args)[0].content;
  assert.match(sys, /测试角色.*泰拉大陆.*档案字段.*末尾.*测试台词.*通用记忆.*独立记忆.*情境事件.*自然丰富/s);
  assert.doesNotMatch(sys, /2~4/);
  assert.ok(sys.includes(entries[0].text));
  assert.ok(!buildMessages({ ...args, worldbookEnabled: false })[0].content.includes(entries[0].text));
  for (const loreBudget of ['compact','balanced']) assert.doesNotMatch(buildMessages({ ...args, loreBudget })[0].content, /末尾/);
  assert.deepEqual(['concise','natural','detailed'].map(replyStyle => maxTokens({ replyStyle })), [800,2000,3200]);
  assert.equal(maxTokens({ maxReplyTokens: 1300 }), 1300);
  assert.doesNotMatch(buildMessages({ ...args, persona: 'concise' })[0].content, /测试角色|泰拉大陆|档案字段|测试台词|情境事件/);
  assert.doesNotMatch(buildMessages({ ...args, context: { time: false }, memoryScope: 'per-operator' })[0].content, /本地时间|通用记忆/);
});

test('legacy assistant inertia is bounded and global speakers are labeled', () => {
  const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: '旧消息', operatorName: '甲' }));
  const messages = buildMessages({ ...args, history, memoryScope: 'global' });
  assert.deepEqual(messages.filter(m => m.role === 'assistant').map(m => m.content), ['[甲] 旧消息','[甲] 旧消息']);
  assert.equal(buildMessages({ ...args, history: history.map(m => ({ ...m, policyVersion: 2 })) }).length, 14);
});

test('context accepts only known events, expires individually and respects switches', () => {
  let now = 0;
  const ctx = new CompanionContext(() => now);
  ctx.record('task');
  ctx.record('secret-path');
  assert.equal(ctx.describe({ toolActivity: true }), '');
  for (const event of ['skin', 'finished', 'touch', 'task', 'landed']) ctx.record(event, { toolActivity: true });
  assert.doesNotMatch(ctx.describe(), /AI|secret/);
  assert.equal(ctx.describe({ interaction: false, pomodoro: false }), '');
  for (const [seconds, text] of [[20,'落地'],[30,'摸'],[120,'服装'],[180,'AI'],[300,'番茄钟']]) {
    now = seconds * 1000 - 1;
    assert.ok(ctx.describe({ toolActivity: true }).includes(text));
    now++;
    assert.ok(!ctx.describe({ toolActivity: true }).includes(text));
  }
  assert.match(ctx.describe({}, true), /专注/);
});
