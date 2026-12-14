const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { MonitorManager } = require('../src/main/monitors/monitorManager');
const { CodexMonitor } = require('../src/main/monitors/codexMonitor');
const { DshMonitor } = require('../src/main/monitors/dshMonitor');
const { AntigravityMonitor } = require('../src/main/monitors/antigravityMonitor');

function fixture(t, Monitor) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-monitor-'));
  const mon = new Monitor(root);
  const events = [];
  mon.on('status', e => events.push(e));
  t.after(() => { mon.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, mon, events, states: () => events.map(e => e.state) };
}

function append(file, ...rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, rows.map(row => JSON.stringify(row) + '\n').join(''));
}
const msg = (type, turn_id = 'task', time = Date.now()) => ({
  timestamp: new Date(time).toISOString(), type: 'event_msg', payload: { type, turn_id },
});
const old = new Date(Date.now() - 7200000);

test('Codex restores a long running turn with frozen Windows mtime, skips past completions and reads split lines', async t => {
  const { mon, root, events, states } = fixture(t, CodexMonitor);
  const file = path.join(root, '2026', '12', '14', 'rollout-one.jsonl');
  append(file, msg('task_started'), { value: 'x'.repeat(400000) }, msg('item_completed'));
  fs.utimesSync(file, old, old);
  append(path.join(root, 'rollout-two.jsonl'), msg('task_started'), msg('task_complete'));
  append(path.join(root, 'rollout-stale.jsonl'), msg('task_started', 'old', old));
  await mon.poll();
  assert.deepEqual(states(), ['working']);
  assert.equal(mon.active.size, 1);
  append(file, { value: 'private'.repeat(16000) }, msg('task_complete', 'unrelated'));
  fs.utimesSync(file, old, old);
  await mon.poll();
  await mon.poll();
  assert.equal(mon.state, 'working');
  const line = JSON.stringify(msg('task_complete'));
  fs.appendFileSync(file, line.slice(0, 32));
  await mon.poll();
  assert.equal(mon.state, 'working');
  fs.appendFileSync(file, line.slice(32) + '\n');
  await Promise.all([mon.poll(), mon.poll()]);
  await mon.poll();
  assert.deepEqual(states(), ['working', 'completed']);
  assert.doesNotMatch(JSON.stringify(events), /rollout|private/);
});

test('Codex observes non-newest sessions, short tasks, cancellation and simultaneous work', async t => {
  const { mon, root, states, events } = fixture(t, CodexMonitor);
  const a = path.join(root, 'rollout-a.jsonl'), b = path.join(root, 'rollout-b.jsonl');
  append(a, msg('task_complete'));
  append(b, msg('task_complete'));
  await mon.poll();
  append(a, msg('task_started'));
  fs.utimesSync(a, old, old);
  await mon.poll();
  append(b, msg('task_started'));
  await mon.poll();
  append(a, msg('task_complete'));
  await mon.poll();
  assert.equal(events.at(-1).stillWorking, true);
  assert.equal(mon.state, 'working');
  append(b, msg('turn_aborted'));
  await mon.poll();
  append(a, msg('task_started'), msg('task_complete'), msg('task_complete'));
  await mon.poll();
  assert.deepEqual(states(), ['working', 'completed', 'idle', 'working', 'completed']);
  append(path.join(root, 'rollout-fork.jsonl'), msg('task_started', 'old', old), msg('task_complete', 'old', old));
  await mon.poll();
  assert.equal(events.length, 5);
});

test('initial working state reaches listeners after manager start and disabling cancels pending work', async t => {
  const { root } = fixture(t, CodexMonitor);
  const cfg = { antigravity: false, dsh: false, claude: false, codex: true };
  const manager = new MonitorManager(cfg);
  t.after(() => manager.stopAll());
  const mon = manager.monitors.codex;
  assert.equal(mon.timer, null);
  mon.sessionsDir = root;
  append(path.join(root, 'rollout-start.jsonl'), msg('task_started'));
  const first = once(manager, 'status', { signal: AbortSignal.timeout(5000) });
  manager.startAll();
  assert.deepEqual((await first)[0].activeTools, ['Codex']);
  manager.applyConfig({ ...cfg, codex: false });
  assert.deepEqual(manager.getActiveTools(), []);
  assert.equal(mon.active.size, 0);
});

function snapshot(root, id, open, turns, seq = 100) {
  const file = path.join(root, 'storages', 'session_projcache', 'sessions', 'session-' + id + '.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const rows = {
    turnBoundary: { seq, val: { openTurnStartSeq: open ? 764 : null, lastTurn: turns } },
    approvalState: { val: { turnOpen: open } },
    turnOutline: { val: { draft: 'private' } },
  };
  fs.writeFileSync(file, JSON.stringify({ version: 7, record: { rows } }));
  return file;
}

test('DSH NEXT reads openTurnStartSeq, ignores launch noise and silence and tolerates partial snapshots', async t => {
  const { root, mon, events, states } = fixture(t, DshMonitor);
  const log = path.join(root, 'logs', 'desktop-next.log');
  const file = snapshot(root, 'one', false, 10);
  await mon.poll();
  append(log, { status: 'host startup', type: 'streaming' });
  await mon.poll();
  assert.deepEqual(states(), []);
  snapshot(root, 'one', true, 10, 823);
  await mon.poll();
  mon.quiesceMs = 0;
  await mon.poll();
  fs.writeFileSync(file, '{"record":');
  await mon.poll();
  assert.deepEqual(states(), ['working']);
  snapshot(root, 'one', false, 11, 845);
  await mon.poll();
  await mon.poll();
  assert.deepEqual(states(), ['working', 'completed']);
  assert.doesNotMatch(JSON.stringify(events), /private|session-/);
});

test('DSH NEXT restores open tasks, keeps other sessions running and detects short rounds only once', async t => {
  const { root, mon, events, states } = fixture(t, DshMonitor);
  snapshot(root, 'a', true, 1);
  const b = snapshot(root, 'b', true, 10);
  const stale = snapshot(root, 'stale', true, 1);
  fs.utimesSync(stale, old, old);
  await mon.poll();
  assert.equal(mon.active.size, 2);
  snapshot(root, 'a', false, 2);
  await mon.poll();
  assert.equal(events.at(-1).stillWorking, true);
  fs.unlinkSync(b);
  await mon.poll();
  snapshot(root, 'a', false, 3, 10000);
  await mon.poll();
  await mon.poll();
  assert.deepEqual(states(), ['working', 'completed', 'idle', 'working', 'completed']);
});

test('Antigravity keeps separate turns and ignores generic messages after the final response', async t => {
  const { root, mon, states, events } = fixture(t, AntigravityMonitor);
  const file = id => path.join(root, id, '.system_generated', 'logs', 'transcript.jsonl');
  const start = { type: 'USER_INPUT', status: 'DONE' };
  const done = { type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [] };
  append(file('a'), start);
  append(file('b'), start);
  await mon.poll();
  append(file('a'), done, { type: 'SYSTEM_MESSAGE', status: 'DONE' });
  await mon.poll();
  assert.equal(events.at(-1).stillWorking, true);
  append(file('b'), { type: 'PLANNER_RESPONSE', status: 'CANCELLED' });
  await mon.poll();
  assert.deepEqual(states(), ['working', 'completed', 'idle']);
});

test('DSH journal detects turns before projections, handles split frames and never replays delayed cache or abort', async t => {
  const { zstdCompressSync } = require('node:zlib');
  const { root, mon, states } = fixture(t, DshMonitor);
  const file = path.join(root, 'sessions', 'workspace', 'session-a', 'session.v4.jsonl.zstd');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const frame = (seq, turn, kind) => zstdCompressSync(Buffer.from(JSON.stringify({
    type: kind ? 'turn/end' : 'turn/start', time: Date.now(), seq,
    data: { turn, reason: kind ? { kind } : undefined },
  }) + '\n'));
  snapshot(root, 'a', false, 5, 80);
  fs.writeFileSync(file, Buffer.concat([frame(65, 5), frame(80, 5, 'completed')]));
  await mon.poll();
  assert.deepEqual(states(), []);
  const start = frame(82, 6);
  fs.appendFileSync(file, start.subarray(0, 8));
  await mon.poll();
  assert.deepEqual(states(), []);
  fs.appendFileSync(file, start.subarray(8, -1));
  await mon.poll();
  assert.deepEqual(states(), []);
  fs.appendFileSync(file, start.subarray(-1));
  await mon.poll();
  assert.deepEqual(states(), ['working']);
  fs.appendFileSync(file, frame(109, 6, 'aborted'));
  await mon.poll();
  snapshot(root, 'a', true, 6, 91);
  await mon.poll();
  snapshot(root, 'a', false, 6, 109);
  await mon.poll();
  assert.deepEqual(states(), ['working', 'idle']);
  fs.appendFileSync(file, Buffer.concat([frame(111, 7), frame(124, 7, 'completed')]));
  await mon.poll();
  snapshot(root, 'a', false, 7, 124);
  await mon.poll();
  assert.deepEqual(states(), ['working', 'idle', 'working', 'completed']);
});

test('DSH journal restores only the current turn when no projection has been written', async t => {
  const { zstdCompressSync } = require('node:zlib');
  const { root, mon, states } = fixture(t, DshMonitor);
  const file = path.join(root, 'sessions', 'workspace', 'session-b', 'session.v4.jsonl.zstd');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lines = ['turn/start', 'turn/end', 'turn/start', 'step/end'].map((type, seq) =>
    JSON.stringify({ type, seq, time: Date.now(), data: { turn: 1 + Math.floor(seq / 2) } }));
  fs.writeFileSync(file, zstdCompressSync(Buffer.from(lines.join('\n') + '\n')));
  await mon.poll();
  await mon.poll();
  assert.deepEqual(states(), ['working']);
  mon.stop();
  assert.equal(mon.active.size, 0);
});
