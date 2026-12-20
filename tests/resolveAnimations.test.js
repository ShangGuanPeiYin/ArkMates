const test = require('node:test');
const assert = require('node:assert/strict');
const resolve = require('../src/renderer/resolveAnimations');

function select(...names) {
  return resolve({ skeleton: { data: { animations: names.map(name => ({ name })) } } });
}

test('shield defenders loop footsteps without repeating shield raises', () => {
  const map = select('Attack', 'Default', 'Die', 'Idle', 'Move_Begin', 'Move_End', 'Move_Loop');
  assert.equal(map.move, 'Move_Loop');
  assert.equal(map.interact, 'Attack');
  assert.equal(map.idle, 'Idle');
});

test('heavy scouts keep their single Move animation', () => {
  assert.equal(select('Attack', 'Idle', 'Move').move, 'Move');
});
