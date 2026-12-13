const test = require('node:test');
const assert = require('node:assert/strict');
const { entries, matchWorldbook } = require('../src/main/worldbook');

test('named entities only, with explicit topics ranked above operator and recent context', () => {
  assert.ok(entries.length >= 20 && entries.length <= 25);
  assert.ok(entries.every(e => e.text.length >= 200 && e.text.length <= 350));
  assert.deepEqual(matchWorldbook({ userMessage: '今天在公司开会，聊了研究和项目' }), []);
  const request = { userMessage: '聊聊龙门近卫局', operatorLore: { resume: '曾在莱茵生命工作' },
    recentMessages: [{ content: '叙拉古' }] };
  assert.deepEqual(matchWorldbook(request).map(e => e.title), ['龙门', '莱茵生命', '叙拉古']);
  assert.equal(matchWorldbook({ ...request, limit: 1 }).length, 1);
  assert.equal(matchWorldbook({ userMessage: '莱茵生命与莱茵生命' }).length, 1);
  assert.equal(matchWorldbook({ userMessage: '哥伦比亚、炎国、雪祀、感染者' }).length, 3);
});
