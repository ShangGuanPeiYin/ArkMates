const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ConfigStore } = require('../src/main/configStore');
const createChatGuide = require('../src/renderer/chatGuide');

function setup(reduce = false) {
  const nodes = {};
  const events = {};
  const animations = [];
  let seen = 0;
  const trigger = {
    setAttribute: (_, value) => { trigger.expanded = value; },
    getBoundingClientRect: () => ({ left: 474, top: 48, width: 26, height: 26 }),
    animate: () => animations.push('pulse'),
    focus: () => { trigger.focused = true; },
  };
  const dialog = {
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
    classList: { add() {}, remove() {} },
    querySelector(id) {
      return nodes[id] ||= { classList: { toggle() {} }, addEventListener() {} };
    },
    addEventListener: (type, cb) => { events[type] = cb; },
    getBoundingClientRect: () => ({ left: 120, top: 50, width: 600, height: 500 }),
    animate(frames) { animations.push(frames.at(-1).transform); return { finished: Promise.resolve() }; },
  };
  const guide = createChatGuide({
    dialog, trigger, markSeen: () => seen++, reducedMotion: () => reduce,
  });
  return { guide, dialog, trigger, events, animations, nodes, seen: () => seen };
}

test('the first 04 visit is tracked independently from the removed startup tour', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-chat-guide-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ onboarding: { completed: true }, ai: { chatEnabled: false } }));
  const store = new ConfigStore(file);
  assert.equal(store.getAll().chatGuideSeen, false);
  assert.equal(store.getAll().onboarding, undefined);
  store.update({ chatGuideSeen: true });
  const cfg = new ConfigStore(file).getAll();
  assert.equal(cfg.chatGuideSeen, true);
  assert.equal(cfg.ai.chatEnabled, false);
  const { guide, dialog, nodes } = setup();
  guide.show(cfg);
  assert.equal(dialog.open, false);
  guide.show(cfg, true);
  assert.equal(dialog.open, true);
  assert.equal(nodes['#chat-guide-disable'].hidden, true);
});

test('first visit shows once even with a stale config, question mark replays it', async () => {
  const { guide, dialog, trigger, seen } = setup();
  const cfg = { ai: {} };
  guide.show(cfg);
  assert.equal(dialog.open, true);
  assert.equal(trigger.expanded, 'true');
  await guide.close();
  guide.show(cfg);
  assert.equal(dialog.open, false);
  guide.show(cfg, true);
  assert.equal(dialog.open, true);
  assert.equal(seen(), 1);
});

test('Escape collapses to the actual help button center and focuses it once', async () => {
  const { guide, trigger, events, animations } = setup();
  guide.show({ ai: {} });
  let prevented = false;
  events.cancel({ preventDefault() { prevented = true; } });
  await guide.close();
  assert.equal(prevented, true);
  assert.deepEqual(animations, [`translate(67px, -239px) scale(${26 / 600})`, 'pulse']);
  assert.equal(trigger.focused, true);
  assert.equal(trigger.expanded, 'false');
});

test('reduced motion skips both animations, only backdrop clicks dismiss', async () => {
  const { guide, dialog, trigger, events, animations } = setup(true);
  guide.show({ ai: {} });
  events.click({ target: trigger });
  assert.equal(dialog.open, true);
  events.click({ target: dialog });
  assert.equal(dialog.open, false);
  assert.equal(trigger.focused, true);
  assert.deepEqual(animations, []);
});

test('settings puts the replay trigger beside the 04 title and removes the old tour', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/settings.html'), 'utf8');
  assert.match(html, /专注提醒与快捷对话<\/h1>\s*<button[^>]*id="chat-help"/);
  assert.match(html, /aria-controls="chat-guide"/);
  assert.doesNotMatch(html, /btn-open-onboarding|onboarding-dialog|data-onboard-step/);
});
