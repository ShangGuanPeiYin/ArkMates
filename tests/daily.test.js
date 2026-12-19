const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Daily, normalize, clock } = require('../src/main/daily');
const at = (time, date = 18) => Date.parse('2026-12-' + date + 'T' + time + ':00+08:00');
function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-daily-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'daily.json'),
    calls = [];
  const deliver = (mode) => {
    calls.push(mode);
    return true;
  };
  const d = new Daily(file, deliver, at('09:00'));
  d.act('config', { enabled: true, ...options }, d.s.start, null, at('09:00'));
  calls.length = 0;
  return { d, calls, restart: (n) => new Daily(file, deliver, n) };
}
test('daily voice defaults on but keeps an explicit mute after restart', t => {
  const { d, restart } = setup(t);
  assert.equal(d.c.sound, true);
  d.act('config', { sound: false }, d.s.start, null, at('09:00'));
  assert.equal(restart(at('09:01')).c.sound, false);
});

test('daily startup delay, once per game day and every-launch mode', (t) => {
  const { d, calls, restart } = setup(t);
  d.tick(at('09:00') + 29000);
  d.tick(at('09:00') + 30000);
  restart(at('10:00')).tick(at('10:01'));
  assert.deepEqual(calls, ['prompt']);
  d.act('config', { startup: 'always' }, d.s.start, null, at('11:00'));
  restart(at('12:00')).tick(at('12:01'));
  assert.equal(calls.at(-1), 'prompt');
});
test('done persists until 04:00, rejects yesterday’s action', (t) => {
  const { d, restart } = setup(t);
  const start = d.s.start;
  d.act('done', null, start, null, at('18:00'));
  const other = restart(at('03:59', 19));
  assert.equal(other.view(at('03:59', 19)).status, 'done');
  assert.equal(other.plan(at('03:59', 19)), null);
  assert.ok(other.act('skip', null, start, null, at('04:00', 19)).error);
  assert.equal(other.view(at('04:00', 19)).status, undefined);
});
test('snooze suppresses timed and startup reminders across restarts', (t) => {
  const { d, restart } = setup(t);
  d.act('later', 60, d.s.start, null, at('18:40'));
  const r = restart(at('19:10'));
  assert.equal(r.plan(at('19:15')), at('19:40'));
  r.tick(at('19:40'));
  assert.equal(r.plan(at('19:41')), at('22:00'));
  assert.ok(r.act('later', '04:00', r.s.start, null, at('20:00')).error);
});
test('overnight quiet period and missed reminders merge after wake', (t) => {
  const { d, calls } = setup(t, { startup: 'off' });
  assert.equal(d.plan(at('23:10')), null);
  d.tick(at('22:30'));
  d.tick(at('22:31'));
  assert.deepEqual(calls, ['prompt']);
  const { restart } = setup(t);
  assert.equal(restart(at('06:00', 19)).plan(at('06:00', 19)), at('08:00', 19));
});
test('blocked delivery retries, repeat limit and undo', (t) => {
  const { d } = setup(t, { repeat: true, limit: 1, timed: false });
  d.deliver = () => false;
  d.tick(at('10:00'));
  assert.equal(d.s.last, 0);
  d.deliver = () => true;
  d.tick(at('10:02'));
  assert.equal(d.plan(at('10:03')), at('11:02'));
  d.tick(at('11:02'));
  assert.equal(d.plan(at('12:02')), null);
  d.act('skip', null, d.s.start, null, at('13:00'));
  assert.equal(d.s.status, 'skip');
  d.act('undo', null, d.s.start, null, at('13:01'));
  assert.equal(d.s.status, null);
});
test('test reminder is read-only and missed schedules can be ignored', (t) => {
  const { d } = setup(t, { startup: 'off', catchUp: false });
  const saved = JSON.stringify(d.s);
  d.act('test', null, d.s.start, null, at('10:00'));
  assert.equal(JSON.stringify(d.s), saved);
  assert.equal(d.plan(at('19:05')), at('22:00'));
  const c = normalize({ times: ['25:61', '19:00', '19:00'], zone: 9 });
  assert.deepEqual(c.times, ['19:00']);
  assert.equal(clock(c, at('12:00')).time(at('12:00')), '13:00');
});

test('preview uses real action rules without saving or changing today', (t) => {
  const { d, calls } = setup(t);
  const now = at('12:00');
  d.act('done', null, d.s.start, null, now);
  const saved = fs.readFileSync(d.file, 'utf8');
  calls.length = 0;
  assert.deepEqual(d.act('test', null, d.s.start, null, now), {});
  for (const action of ['done', 'skip', 'undo']) {
    assert.ok(!d.preview(action, null, d.s.start, now).error);
  }
  assert.equal(d.preview('later', 30, d.s.start, now).next, '12:30');
  assert.ok(d.preview('later', '10:00', d.s.start, now).error);
  assert.deepEqual(calls, ['test']);
  assert.equal(d.s.status, 'done');
  assert.equal(fs.readFileSync(d.file, 'utf8'), saved);
});
