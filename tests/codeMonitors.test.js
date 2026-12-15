const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const { ConfigStore } = require('../src/main/configStore');
const { MonitorManager } = require('../src/main/monitors/monitorManager');
const { MiniMaxMonitor } = require('../src/main/monitors/minimaxMonitor');
const { MimoMonitor, mimoPaths } = require('../src/main/monitors/mimoMonitor');
const { KimiMonitor } = require('../src/main/monitors/kimiMonitor');
const { approvalHook } = require('../src/main/monitors/approvalHooks');
const { statusPills } = require('../src/renderer/pet');

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-code-'));
  const dbs = [];
  t.after(() => {
    for (const db of dbs) db.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  function database(file, sql) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    dbs.push(db);
    db.exec('PRAGMA journal_mode = WAL;' + sql);
    return db;
  }
  return { home, database };
}

function listen(mon) {
  const states = [];
  mon.on('status', evt => {
    states.push(evt.state);
    assert.doesNotMatch(JSON.stringify(evt), /private|secret/);
  });
  return states;
}

test('Kimi accepts legacy seconds and current main-agent wire, ignores side agents and cancelled turns', async t => {
  const { home } = fixture(t);
  const mon = new KimiMonitor([home]);
  const states = listen(mon);
  function append(file, ...rows) {
    const full = path.join(home, 'sessions', file, 'wire.jsonl');
    fs.mkdirSync(path.dirname(full), { recursive: true });
    for (const row of rows) fs.appendFileSync(full, JSON.stringify(row) + '\n');
  }
  const old = (type, payload = {}) => ({ timestamp: Date.now() / 1000, message: { type, payload } });
  const main = 'project/session/agents/main';
  const turn = { type: 'turn.prompt', agentId: 'main', turnId: 12, origin: 'user', time: Date.now() };
  const end = { ...turn, type: 'turn.ended', reason: 'completed' };
  append('old/one', old('TurnBegin'), old('TurnEnd'));
  append(main, turn, end);
  append('stale', { type: 'turn.prompt', time: Date.now() - 3600000 });
  await mon.poll();
  append('project/session/agents/helper', turn, end);
  append('fork', { ...turn, time: 1 }, { ...end, time: 2 });
  await mon.poll();
  assert.deepEqual(states, []);
  append('old/one', old('TurnBegin'), old('StepInterrupted'), old('TurnEnd'));
  await mon.poll();
  assert.deepEqual(states, ['working', 'idle']);
  append(main, turn, { type: 'interaction.request', id: 'q', kind: 'question' },
    { type: 'interaction.request', id: 'secret', kind: 'approval' });
  await mon.poll();
  assert.equal(mon.approvals.size, 1);
  append(main, { type: 'interaction.resolved', id: 'secret' }, { ...end, turnId: 11 });
  await mon.poll();
  assert.equal(mon.approvals.size, 0);
  assert.equal(mon.active.size, 1);
  append(main, end, end, turn, { ...end, reason: 'failed' });
  await mon.poll();
  append('old/one', old('TurnBegin'), old('ApprovalRequest', { id: 'p' }));
  await mon.poll();
  append('old/one', old('ApprovalRequestResolved', { request_id: 'p' }), old('TurnEnd'));
  await mon.poll();
  assert.deepEqual(states.slice(2), ['working', 'approval', 'working', 'completed', 'working', 'idle',
    'working', 'approval', 'completed']);
});

test('MiniMax V2 observes concurrent turns in WAL, runtime approvals, aborts and fast completions', async t => {
  const { home, database } = fixture(t);
  const mon = new MiniMaxMonitor(home);
  const states = listen(mon);
  const db = database(mon.paths[0], `
    CREATE TABLE local_runtime_sessions(session_id TEXT PRIMARY KEY, parent_session_id, archived DEFAULT 0,
      visibility DEFAULT 'visible', status DEFAULT 'started');
    CREATE TABLE local_runtime_session_agent_state(session_id TEXT PRIMARY KEY, turn_id, updated_at_ms, terminal_outcome);
    INSERT INTO local_runtime_sessions(session_id, parent_session_id) VALUES ('private', NULL), ('two', NULL), ('sub', 'two');
  `);
  const save = (session, turn, outcome = null) => db.prepare(
    'INSERT OR REPLACE INTO local_runtime_session_agent_state VALUES (?, ?, ?, ?)'
  ).run(session, turn, Date.now(), outcome);
  save('private', '0', 'completed');
  save('sub', '0');
  await mon.poll();
  assert.deepEqual(states, []);
  save('private', '1');
  save('two', '2');
  fs.mkdirSync(mon.logDir, { recursive: true });
  const log = path.join(mon.logDir, 'runtime-2026121512.log');
  const ask = type => fs.appendFileSync(log,
    '[12:00:01.000] INFO: [file.ts:1] permission.' + type + ' {"session_id":"private","request_id":"secret"}\n');
  ask('ask');
  await mon.poll();
  assert.equal(mon.active.size, 2);
  assert.equal(mon.approvals.size, 1);
  ask('resolved');
  await mon.poll();
  save('private', '1', 'aborted');
  await mon.poll();
  assert.equal(mon.active.size, 1);
  save('two', '2', 'completed');
  await mon.poll();
  await mon.poll();
  save('private', '3', 'completed');
  await mon.poll();
  save('two', '4', 'failed');
  await mon.poll();
  assert.deepEqual(states, ['working', 'approval', 'working', 'completed', 'working', 'completed']);
});

test('legacy MiniMax requires an observed start and skips metadata-only updates', async t => {
  const { home, database } = fixture(t);
  const mon = new MiniMaxMonitor(home);
  const states = listen(mon);
  await mon.poll();
  assert.equal(fs.existsSync(mon.paths[0]), false);
  const db = database(mon.paths[0], 'CREATE TABLE local_runtime_sessions(session_id PRIMARY KEY, record_json, updated_at_ms)');
  for (const status of ['idle', 'idle', 'started', 'aborted', 'started', 'idle']) {
    db.prepare('INSERT OR REPLACE INTO local_runtime_sessions VALUES (?, ?, ?)').run(
      'private', JSON.stringify({ status }), Date.now());
    await mon.poll();
  }
  assert.deepEqual(states, ['working', 'idle', 'working', 'completed']);
});

test('MiMo discovers desktop data and respects explicit CLI paths', t => {
  const { home } = fixture(t);
  const dir = path.join(home, '.mimocode_home');
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const db = path.join(dir, 'data', 'mimocode.db');
  fs.writeFileSync(db, '');
  const opts = mimoPaths({}, home, 'win32');
  assert.ok(opts.databases.includes(db));
  assert.equal(opts.config, path.join(dir, 'config'));
  assert.deepEqual(mimoPaths({ MIMOCODE_HOME: home, MIMOCODE_DB: 'personal.db' }).databases,
    [path.join(home, 'data', 'personal.db')]);
});

test('MiMo root sessions skip tool steps, subagents, history, errors and duplicate notifications', async t => {
  const { home, database } = fixture(t);
  const opts = mimoPaths({ MIMOCODE_HOME: home });
  const mon = new MimoMonitor(opts);
  const states = listen(mon);
  const db = database(opts.databases[0], `
    CREATE TABLE session(id TEXT PRIMARY KEY, parent_id, time_archived, time_updated);
    CREATE TABLE message(id TEXT PRIMARY KEY, session_id, agent_id, time_created, data);
    CREATE TABLE part(message_id, data);
    INSERT INTO session VALUES ('private', NULL, NULL, 1), ('sub', 'private', NULL, 2);
  `);
  function record(id, data, agent = 'main', session = 'private') {
    db.prepare('INSERT OR REPLACE INTO message VALUES (?, ?, ?, ?, ?)').run(
      String(id), session, agent, id, JSON.stringify({ time: { created: Date.now() }, ...data }));
  }
  const done = parentID => ({ role: 'assistant', parentID, finish: 'stop', time: { completed: Date.now() } });
  record(2, done('1'));
  record(3, { role: 'user' }, 'main', 'sub');
  record(4, { role: 'user' }, 'background');
  await mon.poll();
  assert.deepEqual(states, []);
  record(5, { role: 'user' });
  await mon.poll();
  record(6, { ...done('5'), finish: 'tool-calls' });
  await mon.poll();
  record(7, done('5'));
  db.exec(`INSERT INTO part VALUES ('7', '{"type":"tool","state":{"status":"running"}}')`);
  await mon.poll();
  assert.deepEqual(states, ['working']);
  db.exec('DELETE FROM part');
  await mon.poll();
  await mon.poll();
  record(8, { role: 'user' });
  await mon.poll();
  record(9, { ...done('8'), error: { name: 'AbortedError' } });
  await mon.poll();
  record(11, done('10'));
  await mon.poll();
  assert.deepEqual(states, ['working', 'completed', 'working', 'idle', 'working', 'completed']);
  record(12, { role: 'user' });
  await mon.poll();
  fs.mkdirSync(opts.config);
  const { file } = approvalHook('mimo', opts.config, true);
  const script = file + '.mjs';
  fs.copyFileSync(file, script);
  const hook = (await import(pathToFileURL(script))).default;
  function signal(type, id) {
    hook.event({ event: { type, properties: { sessionID: 'private', id, requestID: id, command: 'secret' } } });
  }
  signal('permission.asked', 'a');
  signal('permission.asked', 'b');
  await mon.poll();
  assert.equal(mon.approvals.size, 1);
  const dir = path.join(opts.config, 'arkmates-approvals');
  const [name] = fs.readdirSync(dir);
  assert.match(name, /^[0-9a-f]{64}\.pending$/);
  assert.equal(fs.statSync(path.join(dir, name)).size, 0);
  signal('permission.replied', 'a');
  await mon.poll();
  assert.equal(mon.approvals.size, 1);
  signal('permission.replied', 'b');
  await mon.poll();
  assert.equal(mon.approvals.size, 0);
  approvalHook('mimo', opts.config, false);
  assert.ok(!fs.existsSync(file));
  fs.writeFileSync(file, 'unrelated');
  assert.throws(() => approvalHook('mimo', opts.config, true));
  assert.throws(() => approvalHook('mimo', opts.config, false));
  assert.equal(fs.readFileSync(file, 'utf8'), 'unrelated');
});

test('all seven tools can run together with independent mute, settings and badges', t => {
  const { home } = fixture(t);
  const store = new ConfigStore(path.join(home, 'config.json'));
  const manager = new MonitorManager();
  t.after(() => manager.stopAll());
  for (const mon of Object.values(manager.monitors)) mon.update('private', 'start');
  const ids = Object.keys(manager.monitors);
  assert.equal(ids.length, 7);
  assert.deepEqual(statusPills(manager.getActiveTools(), []).map(p => p.tool), ids);
  for (const tool of ['minimax', 'kimi', 'mimo']) {
    assert.equal(store.data.monitors[tool], true);
    assert.equal(store.data.audio.alerts.perTool[tool].sound, 'inherit');
    store.update({ monitors: { [tool]: false }, audio: { alerts: { perTool: { [tool]: { sound: 'none' } } } } });
    const cfg = new ConfigStore(store.configPath).data;
    assert.equal(cfg.monitors[tool], false);
    assert.equal(cfg.audio.alerts.perTool[tool].sound, 'none');
    assert.equal(cfg.monitors.codex, true);
  }
});
