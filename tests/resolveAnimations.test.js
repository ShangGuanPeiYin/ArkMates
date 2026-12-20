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

test('prefixed and suffixed movement selects the cycle, never a transition', () => {
  assert.equal(select('B_Move_End', 'B_Move_Loop', 'B_Move_Start').move, 'B_Move_Loop');
  assert.equal(select('Move_A_Begin', 'Move_A_End', 'Move_A_Loop').move, 'Move_A_Loop');
  assert.equal(select('Run_Start', 'Run_Loop').move, 'Run_Loop');
  assert.equal(select('Move_A', 'Move_B_Loop').move, 'Move_A');
});

test('without movement, avoid combat, death and single-use clips', () => {
  assert.equal(select('Attack', 'Die', 'Move_End', 'Idle').move, 'Idle');
  assert.equal(select('C1_Die', 'C1_Idle').move, 'C1_Idle');
  assert.equal(select('Skill_Move', 'Attack', 'Idle').move, 'Idle');
  assert.equal(select('Attack', 'Die').move, null);
});

test('empty cycles use animated rest before static poses', () => {
  function move(...clips) {
    const animations = clips.map(([name, duration]) => ({ name, duration }));
    return resolve({ skeleton: { data: { animations } } }).move;
  }
  assert.equal(move(['A_Idle', 6], ['B_Move_End', 1.4], ['B_Move_Loop', 0]), 'A_Idle');
  assert.equal(move(['Default', 0], ['C1_Idle', 12], ['Die', 1]), 'C1_Idle');
  assert.equal(move(['Move', 0], ['Idle', 0], ['Attack', 1]), 'Idle');
  assert.equal(move(['Move', 0], ['Move_Loop', 2], ['Idle', 1]), 'Move_Loop');
});

test('rest fallback cannot reintroduce a transition or attack', () => {
  assert.equal(select('Idle_End', 'Attack').move, null);
  assert.equal(select('Attack_Idle', 'Die').move, null);
  assert.equal(select('Attack_Idle', 'A_Idle').move, 'A_Idle');
});
