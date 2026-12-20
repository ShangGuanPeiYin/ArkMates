const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { ConfigStore } = require('../src/main/configStore');
const { AssetCatalog } = require('../src/main/assetCatalog');
const { CodexMonitor } = require('../src/main/monitors/codexMonitor');
const { AntigravityMonitor } = require('../src/main/monitors/antigravityMonitor');
const { DshMonitor } = require('../src/main/monitors/dshMonitor');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ark-ai-pet-test-'));
}

test('ConfigStore persists updates and preserves nested defaults', () => {
  const dir = makeTempDir();
  const cfgPath = path.join(dir, 'config.json');
  const store = new ConfigStore(cfgPath);

  assert.equal(store.getAll().operatorId, '002_amiya');
  assert.equal(store.getAll().monitors.codex, true);

  const updated = store.update({
    operatorId: '003_kalts',
    monitors: { dsh: false },
  });

  assert.equal(updated.operatorId, '003_kalts');
  assert.equal(updated.monitors.codex, true);
  assert.equal(updated.monitors.dsh, false);

  const reloaded = new ConfigStore(cfgPath);
  assert.equal(reloaded.getAll().operatorId, '003_kalts');
  assert.equal(reloaded.getAll().monitors.dsh, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

const localModels = process.env.ARK_TEST_MODELS || 'E:\\Software4\\ArkPets';
test(
  'AssetCatalog loads local ArkPets operators and searches by CN/EN name',
  { skip: !process.env.ARK_TEST_MODELS && !fs.existsSync(path.join(localModels, 'models_data.json')) },
  () => {
  const catalog = new AssetCatalog(localModels);
  assert.ok(catalog.items.length > 500, `Expected >500 operators, got ${catalog.items.length}`);

  const amiyaList = catalog.search('阿米娅');
  assert.ok(amiyaList.some((x) => x.id === '002_amiya'));
  assert.ok(catalog.search('Amiya').some((x) => x.id === '002_amiya'));

  const sixStar = catalog.search('', 50, 'Rarity_6');
  assert.ok(sixStar.length > 0 && sixStar.every((x) => x.sortTags.includes('Rarity_6')));

  const assets = catalog.getOperatorAssets('002_amiya');
  assert.ok(assets);
  assert.ok(fs.existsSync(assets.skelPath));
  assert.ok(fs.existsSync(assets.atlasPath));
  assert.ok(fs.existsSync(assets.pngPath));
});

test('CodexMonitor detects task_started -> working and task_complete -> completed', async () => {
  const dir = makeTempDir();
  const dayDir = path.join(dir, '2026', '12', '12');
  fs.mkdirSync(dayDir, { recursive: true });
  const file = path.join(dayDir, 'rollout-test.jsonl');
  fs.writeFileSync(
    file,
    JSON.stringify({ timestamp: '2026-12-12T08:00:00Z', type: 'event_msg', payload: { type: 'task_complete' } }) + '\n',
  );

  const mon = new CodexMonitor(dir);
  const events = [];
  mon.on('status', (e) => events.push(e));

  // Initial baseline poll
  await mon.poll();
  mon.initialized = true;

  // Task starts
  fs.appendFileSync(
    file,
    JSON.stringify({ timestamp: '2026-12-12T08:01:00Z', type: 'event_msg', payload: { type: 'task_started' } }) + '\n',
  );
  await mon.poll();
  assert.equal(events.at(-1).state, 'working');

  // Task completes
  fs.appendFileSync(
    file,
    JSON.stringify({ timestamp: '2026-12-12T08:01:10Z', type: 'event_msg', payload: { type: 'task_complete' } }) + '\n',
  );
  await mon.poll();
  assert.equal(events.at(-1).state, 'completed');

  // Polling again without new events must not duplicate completion
  const countBefore = events.length;
  await mon.poll();
  assert.equal(events.length, countBefore);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('AntigravityMonitor detects active tool turn and final PLANNER_RESPONSE completion', async () => {
  const dir = makeTempDir();
  const logsDir = path.join(dir, 'conv-1', '.system_generated', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const file = path.join(logsDir, 'transcript.jsonl');
  fs.writeFileSync(
    file,
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [], created_at: 't1' }) + '\n',
  );

  const mon = new AntigravityMonitor(dir);
  const events = [];
  mon.on('status', (e) => events.push(e));

  await mon.poll();
  mon.initialized = true;

  fs.appendFileSync(
    file,
    JSON.stringify({ step_index: 2, type: 'USER_INPUT', status: 'DONE', tool_calls: [], created_at: 't2' }) + '\n',
  );
  await mon.poll();
  assert.equal(events.at(-1).state, 'working');

  fs.appendFileSync(
    file,
    JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'run' }], created_at: 't3' }) + '\n',
  );
  await mon.poll();
  assert.equal(events.at(-1).state, 'working');

  fs.appendFileSync(
    file,
    JSON.stringify({ step_index: 4, type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [], created_at: 't4' }) + '\n',
  );
  await mon.poll();
  assert.equal(events.at(-1).state, 'completed');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('DshMonitor detects log activity followed by quiescence completion', async () => {
  const dir = makeTempDir();
  const logsDir = path.join(dir, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const logFile = path.join(logsDir, 'desktop-next.log');
  fs.writeFileSync(logFile, 'init\n');

  const mon = new DshMonitor(dir);
  mon.quiesceMs = 50;
  const events = [];
  mon.on('status', (e) => events.push(e));

  await mon.poll();
  mon.initialized = true;

  // Simulate active log write
  fs.appendFileSync(logFile, '2026-12-12 [info] plugin running task\n');
  await mon.poll();
  assert.equal(events.at(-1).state, 'working');

  // Force activeSince old enough + quiescence elapsed
  mon.activeSince = Date.now() - 2500;
  mon.lastChangeAt = Date.now() - 100;
  await mon.poll();
  assert.equal(events.at(-1).state, 'completed');

  fs.rmSync(dir, { recursive: true, force: true });
});
