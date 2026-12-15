const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { zstdCompressSync } = require('node:zlib');
const { execSync } = require('node:child_process');
const { MonitorManager } = require('../src/main/monitors/monitorManager');
const { DshMonitor } = require('../src/main/monitors/dshMonitor');
const { AntigravityMonitor } = require('../src/main/monitors/antigravityMonitor');
const { CodexMonitor } = require('../src/main/monitors/codexMonitor');
const { ClaudeCodeMonitor } = require('../src/main/monitors/claudeCodeMonitor');
const { approvalHook } = require('../src/main/monitors/approvalHooks');
const { markerName } = require('../src/main/monitors/notifyApproval.cjs');
const { statusPills, APPROVAL_LINE } = require('../src/renderer/pet');
const { createAudioPlayer } = require('../src/renderer/audioPlayer');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark approvals '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function append(file, row) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(row) + '\n');
}

function observe(mon) {
  const events = [];
  mon.on('status', e => events.push(e));
  return { events, states: () => events.map(e => e.state) };
}

function journal(root, session = 'one') {
  const file = path.join(root, 'sessions', 'group', 'session-' + session, 'session.v4.jsonl.zstd');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let seq = 0;
  return (type, id = 'private', time = Date.now()) => {
    const row = { type, seq: ++seq, time, data: { id, reason: { text: 'secret' } } };
    fs.appendFileSync(file, zstdCompressSync(Buffer.from(JSON.stringify(row) + '\n')));
  };
}

test('DSH alerts only for unresolved requests and preserves parallel sessions across decisions', async t => {
  const root = fixture(t);
  const mon = new DshMonitor(root);
  const { events, states } = observe(mon);
  const a = journal(root), b = journal(root, 'two');
  a('turn/start');
  a('approval/policy');
  b('turn/start');
  await mon.poll();
  a('approval/asked');
  a('approval/decided');
  await mon.poll();
  assert.deepEqual(states(), ['working']);
  a('approval/asked', 'private-1');
  await mon.poll();
  await mon.poll();
  assert.deepEqual(states(), ['working', 'approval']);
  a('approval/asked', 'private-2');
  a('approval/decided', 'private-1');
  await mon.poll();
  a('approval/decided', 'unknown');
  b('turn/end');
  await mon.poll();
  assert.equal(mon.approvals.size, 1);
  assert.equal(events.at(-1).stillWorking, true);
  a('approval/decided', 'private-2');
  await mon.poll();
  assert.equal(mon.approvals.size, 0);
  a('turn/end');
  await mon.poll();
  assert.deepEqual(states(), ['working', 'approval', 'approval', 'completed', 'working', 'completed']);
  assert.doesNotMatch(JSON.stringify(events), /private|secret|session-/);
});

test('DSH baseline restores pending but ignores historical, stale and already decided approvals', async t => {
  const root = fixture(t);
  const mon = new DshMonitor(root);
  const { states } = observe(mon);
  const a = journal(root), b = journal(root, 'two');
  a('turn/start');
  a('approval/asked');
  a('approval/decided');
  a('turn/end');
  b('approval/asked', 'old', Date.now() - 3600000);
  await mon.poll();
  assert.deepEqual(states(), []);
  mon.stop();
  a('turn/start');
  a('approval/asked');
  await mon.poll();
  assert.deepEqual(states(), ['working', 'approval']);
  a('turn/end');
  await mon.poll();
  assert.equal(mon.approvals.size, 0);
});

test('Antigravity reads waiting steps from the live WAL, excludes questions and ignores old steps', async t => {
  let db;
  t.after(() => db?.close());
  const root = fixture(t);
  const mon = new AntigravityMonitor(path.join(root, 'brain'));
  const { states } = observe(mon);
  const file = path.join(mon.brainDir, 'demo', '.system_generated', 'logs', 'transcript.jsonl');
  fs.mkdirSync(path.join(root, 'conversations'));
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(path.join(root, 'conversations', 'demo.db'));
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE steps (idx INTEGER PRIMARY KEY, status INTEGER, step_type INTEGER)');
  db.exec('INSERT INTO steps VALUES (1,9,21),(3,9,138),(4,9,82),(5,2,132),(6,1,132)');
  append(file, { step_index: 2, type: 'USER_INPUT', status: 'DONE' });
  await mon.poll();
  assert.deepEqual(states(), ['working']);
  db.exec('UPDATE steps SET status=9 WHERE idx=5');
  await mon.poll();
  await mon.poll();
  db.exec('UPDATE steps SET status=2 WHERE idx=5');
  await mon.poll();
  append(file, { type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [] });
  await mon.poll();
  assert.deepEqual(states(), ['working', 'approval', 'working', 'completed']);
});

test('Antigravity transcript alone identifies waiting tools and clears on resume or cancellation', async t => {
  const root = fixture(t);
  const mon = new AntigravityMonitor(path.join(root, 'brain'));
  const { states } = observe(mon);
  const file = path.join(mon.brainDir, 'demo', '.system_generated', 'logs', 'transcript.jsonl');
  for (const status of ['RUNNING', 'PENDING', 'WAITING', 'RUNNING', 'WAITING', 'CANCELED']) {
    append(file, { type: 'GENERIC', step_index: 3, status });
    await mon.poll();
  }
  assert.deepEqual(states(), ['working', 'approval', 'working', 'approval', 'idle']);
  assert.equal(mon.approvals.size, 0);
});

for (const tool of ['codex', 'claude']) {
  test(tool + ' opt-in hook preserves other handlers, stores no input, and resolves after tool output', async t => {
    const root = fixture(t);
    const codex = tool === 'codex';
    const mon = codex ? new CodexMonitor(path.join(root, 'sessions')) : new ClaudeCodeMonitor(path.join(root, 'projects'));
    const { states, events } = observe(mon);
    const file = codex ? path.join(mon.sessionsDir, 'rollout-private.jsonl') : path.join(mon.projectsDir, 'demo', 'private.jsonl');
    const config = approvalHook(tool, root);
    assert.equal(config.enabled, false);
    assert.equal(fs.existsSync(config.file), false);
    const initial = { unrelated: true, hooks: { PermissionRequest: [{ hooks: [{ type: 'command', command: 'original' }] }] } };
    fs.writeFileSync(config.file, JSON.stringify(initial));
    for (let i = 0; i < 2; i++) assert.equal(approvalHook(tool, root, true).enabled, true);
    const groups = JSON.parse(fs.readFileSync(config.file)).hooks.PermissionRequest;
    assert.equal(groups.length, 2);
    const input = { transcript_path: file, tool_input: { command: 'secret' } };
    const run = name => execSync(groups[1].hooks[0].command, {
      cwd: root, windowsHide: true, encoding: 'utf8', input: JSON.stringify({ ...input, hook_event_name: name }),
    });
    const timestamp = new Date(Date.now() - 5000).toISOString();
    append(file, codex ? { timestamp, type: 'event_msg', payload: { type: 'task_started' } }
      : { timestamp, type: 'user', message: { content: 'private' } });
    await mon.poll();
    assert.equal(run('PreToolUse'), '');
    await mon.poll();
    assert.deepEqual(states(), ['working']);
    assert.equal(run('PermissionRequest'), '');
    const marker = path.join(root, 'arkmates-approvals', markerName(file));
    assert.equal(fs.statSync(marker).size, 0);
    await mon.poll();
    await mon.poll();
    assert.deepEqual(states(), ['working', 'approval']);
    const after = new Date(Date.now() + 100).toISOString();
    append(file, codex ? { timestamp: after, type: 'response_item', payload: { type: 'custom_tool_call_output' } }
      : { timestamp: after, type: 'user', message: { content: [{ type: 'tool_result' }] } });
    await mon.poll();
    assert.deepEqual(states(), ['working', 'approval', 'working']);
    assert.doesNotMatch(JSON.stringify(events), /private|secret/);
    assert.equal(approvalHook(tool, root, false).enabled, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(config.file)), initial);
  });
}

test('invalid existing hook settings remain untouched', t => {
  const root = fixture(t);
  const file = path.join(root, 'hooks.json');
  for (const raw of ['{"unfinished"', '[]', '{"hooks":{"PermissionRequest":"bad"}}']) {
    fs.writeFileSync(file, raw);
    assert.throws(() => approvalHook('codex', root, true));
    assert.equal(fs.readFileSync(file, 'utf8'), raw);
  }
});

test('approval badges survive another session finishing and clear when disabling monitoring', t => {
  const manager = new MonitorManager();
  t.after(() => manager.stopAll());
  const mon = manager.monitors.dsh;
  mon.update('one', 'start');
  mon.update('two', 'start');
  mon.setApprovals('one', new Set(['key']));
  manager.monitors.codex.update('three', 'start');
  mon.update('two', 'done');
  const { activeTools, approvalTools } = manager.statusLists();
  assert.deepEqual(statusPills(activeTools, approvalTools).map(p => p.text), ['DSH 客户端 等待审批', 'Codex 运行中…']);
  mon.setEnabled(false);
  assert.deepEqual(manager.statusLists(), { activeTools: ['Codex'], approvalTools: [] });
});

test('only local Mandarin voices speak the fixed prompt and mute preferences are respected', async t => {
  const spoken = [];
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.speechSynthesis = {
    getVoices: () => [{ lang: 'zh-CN', localService: false }, { lang: 'zh-CN', localService: true }],
    cancel() {}, speak(line) { spoken.push(line); },
  };
  t.after(() => { delete globalThis.SpeechSynthesisUtterance; delete globalThis.speechSynthesis; });
  const cfg = { soundEnabled: true, soundVolume: 0.4, audio: { alerts: { perTool: {}, defaultSound: 'default' } } };
  let fallback = 0;
  const player = createAudioPlayer({ resolveAlertAudio() { fallback++; return { kind: 'none' }; } }, () => cfg);
  const speak = () => player.alert('dsh', false, APPROVAL_LINE);
  await speak();
  assert.equal(spoken[0].text, '博士，这里有个权限需要你审批。');
  assert.equal(spoken[0].voice.localService, true);
  assert.equal(spoken[0].volume, 0.4);
  cfg.approvalSpeech = false;
  await speak();
  assert.equal(fallback, 1);
  cfg.approvalSpeech = true;
  cfg.audio.alerts.perTool.dsh = { sound: 'none' };
  await speak();
  cfg.soundEnabled = false;
  await speak();
  assert.equal(spoken.length, 1);
  player.dispose();
});
