const test = require('node:test');
const assert = require('node:assert/strict');
const { restoreOrder } = require('../src/main/taskbarOrder');

function scenario(order, tray = [0, 1528, 2560, 1600]) {
  const calls = [];
  const api = {
    above: h => order[order.indexOf(h)-1] || 0,
    isTray: h => h === 2,
    rect: h => h === 2 ? tray : [0,934,2562,1603],
    raise: (h, after) => {
      calls.push([h, after]);
      order.splice(order.indexOf(h),1);
      order.splice(order.indexOf(after)+1,0,h);
    },
  };
  return { calls, check: () => restoreOrder(3,api) };
}

test('raise only the pet above Explorer, preserving higher windows and recovering repeat inversions', () => {
  const order = [1,2,4,3];
  const { calls, check } = scenario(order);
  check();
  assert.deepEqual(order,[1,3,2,4]);
  check();
  assert.deepEqual(calls,[[3,1]]);
  order.unshift(order.splice(2,1)[0]);
  check();
  assert.deepEqual(order,[3,2,1,4]);
  assert.deepEqual(calls,[[3,1],[3,0]]);
});

test('no reorder for another monitor, missing taskbar or a pet already above it', () => {
  for (const s of [scenario([1,2,3],[-1280,1528,0,1600]),scenario([1,3]),scenario([3,2])]) {
    s.check();
    assert.deepEqual(s.calls,[]);
  }
});
