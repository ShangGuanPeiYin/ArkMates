const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ConfigStore, DEFAULT_CONFIG } = require('../src/main/configStore');
const {
  ONBOARDING_VERSION,
  ONBOARDING_STEPS,
  shouldAutoOpenOnboarding,
  getOnboardingStatus,
  createOnboardingController,
} = require('../src/renderer/onboarding');

function makeTempConfig(t, initial) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-onboard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  if (initial !== undefined) fs.writeFileSync(file, JSON.stringify(initial), 'utf8');
  return file;
}

test('fresh install defaults onboarding to incomplete and persists completion', (t) => {
  const file = makeTempConfig(t);
  const store = new ConfigStore(file);
  assert.deepEqual(store.getAll().onboarding, { completed: false, version: ONBOARDING_VERSION });

  store.update({ onboarding: { completed: true, version: ONBOARDING_VERSION } });
  const reloaded = new ConfigStore(file);
  assert.deepEqual(reloaded.getAll().onboarding, { completed: true, version: ONBOARDING_VERSION });

  const invalid = reloaded.update({ onboarding: { completed: 'yes', version: -3 } });
  assert.deepEqual(invalid.onboarding, { completed: false, version: DEFAULT_CONFIG.onboarding.version });
});

test('legacy config with existing assets or AI credentials skips first-run onboarding automatically', (t) => {
  const veteranAssets = new ConfigStore(makeTempConfig(t, { arkPetsRoot: '/opt/ark-models' }));
  assert.equal(veteranAssets.getAll().onboarding.completed, true);

  const veteranAi = new ConfigStore(makeTempConfig(t, { ai: { enabled: true, apiKey: 'sk-test' } }));
  assert.equal(veteranAi.getAll().onboarding.completed, true);

  const unconfigured = new ConfigStore(makeTempConfig(t, { scale: 0.9 }));
  assert.equal(unconfigured.getAll().onboarding.completed, false);

  const explicitReplay = new ConfigStore(makeTempConfig(t, {
    arkPetsRoot: '/opt/ark-models',
    onboarding: { completed: false, version: 1 },
  }));
  assert.equal(explicitReplay.getAll().onboarding.completed, false);
});

test('shouldAutoOpenOnboarding respects completion state and settings deep-link hashes', () => {
  const freshCfg = { onboarding: { completed: false, version: 1 } };
  const doneCfg = { onboarding: { completed: true, version: 1 } };

  assert.equal(shouldAutoOpenOnboarding(freshCfg, ''), true);
  assert.equal(shouldAutoOpenOnboarding(freshCfg, '#operators'), true);
  assert.equal(shouldAutoOpenOnboarding(doneCfg, ''), false);
  assert.equal(shouldAutoOpenOnboarding(null, ''), false);

  for (const hash of ['#memory', '#lore', '#ai-setup']) {
    assert.equal(shouldAutoOpenOnboarding(freshCfg, hash), false, hash);
  }
});

test('getOnboardingStatus reflects live asset and AI chat configuration states', () => {
  const missing = getOnboardingStatus(
    { ai: { chatEnabled: true, enabled: false, apiBase: 'https://api.deepseek.com/v1', apiKey: '' } },
    { hasIndex: false, downloadedCount: 0, totalCount: 0 },
  );
  assert.equal(missing.assets.state, 'missing');
  assert.equal(missing.ai.state, 'needs-setup');

  const partialAndDisabled = getOnboardingStatus(
    { ai: { chatEnabled: false, enabled: false, apiBase: '', apiKey: '' } },
    { hasIndex: true, downloadedCount: 0, totalCount: 3114 },
  );
  assert.equal(partialAndDisabled.assets.state, 'partial');
  assert.match(partialAndDisabled.assets.label, /3114/);
  assert.equal(partialAndDisabled.ai.state, 'disabled');

  const ready = getOnboardingStatus(
    { ai: { chatEnabled: true, enabled: true, apiBase: 'https://api.deepseek.com/v1', apiKey: 'sk-123', model: 'deepseek-flash' } },
    { hasIndex: true, downloadedCount: 5, totalCount: 3114 },
  );
  assert.equal(ready.assets.state, 'ready');
  assert.match(ready.assets.label, /5/);
  assert.equal(ready.ai.state, 'ready');
  assert.match(ready.ai.label, /deepseek-flash/);
});

test('onboarding controller navigates and clamps across all 4 steps', () => {
  assert.equal(ONBOARDING_STEPS.length, 4);
  assert.equal(ONBOARDING_STEPS[3].id, 'ai-chat');

  const ctrl = createOnboardingController();
  assert.equal(ctrl.step, 0);
  assert.equal(ctrl.isFirst, true);
  assert.equal(ctrl.isLast, false);

  assert.equal(ctrl.prev(), 0);
  assert.equal(ctrl.next(), 1);
  assert.equal(ctrl.next(), 2);
  assert.equal(ctrl.next(), 3);
  assert.equal(ctrl.isLast, true);
  assert.equal(ctrl.next(), 3);

  assert.equal(ctrl.goTo(-10), 0);
  assert.equal(ctrl.goTo(99), 3);
  ctrl.reset();
  assert.equal(ctrl.step, 0);
});

test('settings.html wires all onboarding panes, replay trigger, and AI setup action', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'settings.html'), 'utf8');
  assert.match(html, /id="onboarding-dialog"/);
  assert.match(html, /id="btn-open-onboarding"/);
  assert.match(html, /id="onboard-act-config-ai"/);
  assert.match(html, /id="onboard-act-disable-ai"/);
  for (let i = 0; i < 4; i++) {
    assert.match(html, new RegExp(`data-onboard-pane="${i}"`));
    assert.match(html, new RegExp(`data-onboard-step="${i}"`));
  }
});
