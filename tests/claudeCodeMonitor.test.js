const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ClaudeCodeMonitor } = require('../src/main/monitors/claudeCodeMonitor');
const { MonitorManager } = require('../src/main/monitors/monitorManager');
const { ConfigStore } = require('../src/main/configStore');
const { AudioCache } = require('../src/main/audioCache');

const user = { type: 'user', message: { content: 'private prompt' } };
const assistant = (type, stop_reason = 'end_turn') => ({
  type: 'assistant', message: { stop_reason, content: [{ type, text: 'private reply' }] },
});
const done = assistant('text');
const duration = { type: 'system', subtype: 'turn_duration' };
const result = { type: 'user', message: { content: [{ type: 'tool_result' }] } };
const append = (file, ...rows) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, rows.map(row => JSON.stringify(row) + '\n').join(''));
};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-claude-'));
  const projects = path.join(root, 'projects');
  const file = path.join(projects, 'demo', 'session.jsonl');
  const mon = new ClaudeCodeMonitor(projects);
  const events = [];
  mon.on('status', e => events.push(e));
  t.after(() => { mon.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, projects, file, mon, events, states: () => events.map(e => e.state) };
}

test('missing Claude, custom home, first new session and duplicate end markers', async t => {
  const { root, projects, file, mon, events, states } = fixture(t);
  const before = process.env.CLAUDE_CONFIG_DIR;
  try {
    process.env.CLAUDE_CONFIG_DIR = root;
    assert.equal(new ClaudeCodeMonitor().projectsDir, projects);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
  await mon.poll();
  assert.equal(fs.existsSync(projects), false);
  append(file, { ...user, entrypoint: 'cli', uuid: 'u1' }, assistant('text', 'tool_use'),
    assistant('tool_use', 'tool_use'), result, assistant('thinking'));
  await mon.poll();
  assert.deepEqual(states(), ['working']);
  append(file, done, duration, done, { ...user, uuid: 'u1' }, duration);
  await Promise.all([mon.poll(), mon.poll()]);
  await mon.poll();
  assert.deepEqual(states(), ['working', 'completed']);
  assert.equal(events[1].tool, 'claude');
  assert.doesNotMatch(JSON.stringify(events), /private|session\.jsonl/);
});

test('startup and re-enable skip history, system prompts, forked history and subagents', async t => {
  const { projects, file, mon, states } = fixture(t);
  append(file, user, done);
  await mon.poll();
  append(file, duration, result, { ...user, isMeta: true }, { ...user, promptSource: 'system' },
    { ...user, isSidechain: true }, done);
  append(path.join(projects, 'demo', 'agent-123.jsonl'), user, done);
  append(path.join(projects, 'demo', 'session', 'subagents', 'task.jsonl'), user, done);
  append(path.join(projects, 'fork', 'session.jsonl'), { ...user, timestamp: '2020-01-01T00:00:00Z' }, done);
  await mon.poll();
  assert.deepEqual(states(), []);
  mon.setEnabled(false);
  append(file, user, done);
  mon.enabled = true;
  await mon.poll();
  assert.deepEqual(states(), []);
  append(file, { ...user, entrypoint: 'vscode', message: { content: [{ type: 'text', text: 'hi' }] } }, duration);
  await mon.poll();
  assert.deepEqual(states(), ['working', 'completed']);
});

test('split UTF-8 records, malformed lines, cancelled requests, API errors and removed logs', async t => {
  const { file, mon, states } = fixture(t);
  append(file, duration);
  await mon.poll();
  const bytes = Buffer.from(JSON.stringify({ type: 'user', message: { content: '测试' } }) + '\n');
  const split = bytes.indexOf('测') + 1;
  fs.appendFileSync(file, 'not-json\n');
  fs.appendFileSync(file, bytes.subarray(0, split));
  await mon.poll();
  assert.deepEqual(states(), []);
  fs.appendFileSync(file, bytes.subarray(split));
  await mon.poll();
  append(file, { type: 'user', message: { content: '[Request interrupted by user for tool use]' } },
    duration, user, { ...done, isApiErrorMessage: true }, duration, user);
  await mon.poll();
  fs.unlinkSync(file);
  await mon.poll();
  assert.deepEqual(states(), ['working', 'idle', 'working', 'idle', 'working', 'idle']);
});

test('a truncated log and a stalled partial write clear busy status without false completion', async t => {
  const { file, mon, states } = fixture(t);
  await mon.poll();
  append(file, user);
  await mon.poll();
  fs.truncateSync(file);
  await mon.poll();
  append(file, user);
  fs.appendFileSync(file, '{"type":');
  await mon.poll();
  await mon.poll();
  const old = new Date(Date.now() - 31 * 60000);
  fs.utimesSync(file, old, old);
  await mon.poll();
  assert.deepEqual(states(), ['working', 'idle', 'working', 'idle']);
});

test('two projects share one pill and completing one keeps the other plus three tools active', async t => {
  const { projects, file } = fixture(t);
  const manager = new MonitorManager({ codex: false, dsh: false, antigravity: false, claude: false });
  t.after(() => manager.stopAll());
  const mon = manager.monitors.claude;
  mon.projectsDir = projects;
  mon.enabled = true;
  await mon.poll();
  for (const key of ['codex', 'dsh', 'antigravity']) manager.monitors[key]._emitState('working');
  const events = [];
  manager.on('status', e => events.push(e));
  const second = path.join(projects, 'other', 'session.jsonl');
  append(file, user);
  append(second, user);
  await mon.poll();
  assert.deepEqual(manager.getActiveTools(), ['Antigravity', 'Codex', 'DSH 客户端', 'Claude Code']);
  append(file, done, duration);
  await mon.poll();
  assert.equal(events.at(-1).activeTools.length, 4);
  append(second, duration);
  await mon.poll();
  assert.deepEqual(manager.getActiveTools(), ['Antigravity', 'Codex', 'DSH 客户端']);
  assert.deepEqual(events.map(e => e.state), ['working', 'completed', 'completed']);
});

test('existing settings retain their choices and Claude alerts inherit, override or mute independently', async t => {
  const { root } = fixture(t);
  const file = path.join(root, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ monitors: { codex: false }, audio: { alerts: { defaultSound: 'none' } } }));
  const store = new ConfigStore(file);
  const cache = new AudioCache(root, async () => new Response(Buffer.from('ID3 mp3')));
  const alert = audio => cache.alert(audio, { toolId: 'claude' });
  assert.equal(store.getAll().monitors.claude, true);
  assert.equal((await alert(store.getAll().audio)).kind, 'none');
  const setSound = sound => store.update({ audio: { alerts: { perTool: { claude: { sound } } } } }).audio;
  assert.equal((await alert(setSound('c_ui_harvest'))).kind, 'url');
  assert.equal((await alert(setSound('default'))).kind, 'chime');
  const customPath = path.join(root, 'custom.wav');
  fs.writeFileSync(customPath, 'sound');
  const custom = store.update({ audio: { alerts: { perTool: { claude: { sound: 'custom', customPath } } } } });
  assert.equal(new URL((await alert(custom.audio)).url).searchParams.get('path'), fs.realpathSync(customPath));
  store.update({ monitors: { claude: false } });
  setSound('none');
  const cfg = new ConfigStore(file).getAll();
  assert.equal(cfg.monitors.codex, false);
  assert.equal(cfg.monitors.claude, false);
  assert.equal(cfg.audio.alerts.perTool.claude.sound, 'none');
});
