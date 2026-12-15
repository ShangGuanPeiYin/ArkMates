const test = require('node:test');
const assert = require('node:assert/strict');
const { report } = require('../src/main/reportSchema');

test('reports discard arbitrary error payloads and identifiers', () => {
  const safe = { version: '1.8.8', platform: 'win32', arch: 'x64', event: 'pet', reason: 'webgl-lost' };
  assert.deepEqual(report({ ...safe, stack: 'C:/Users/person', apiKey: 'secret',
    messages: ['private'], id: 42, url: 'https://private.invalid', toJSON: () => 'secret' }), safe);
  for (const key of Object.keys(safe)) {
    for (const value of [null, {}, [safe[key]], 'constructor', '__proto__', safe[key] + '\nsecret']) {
      assert.equal(report({ ...safe, [key]: value }), null);
    }
  }
  assert.equal(report({ ...safe, event: 'renderer' }), null);
});
