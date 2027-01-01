const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore } = require('../src/main/configStore');
const { createCompanionNoteWindows } = require('../src/main/companionNoteWindow');
const { buildMessages } = require('../src/main/companionPrompt');
const { noteLength } = require('../src/renderer/noteLength');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companion-note-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new ConfigStore(path.join(dir, 'config.json'));
  store.update({ pets: [
    { id: 'a', name: '小兔子', ai: { companionNote: '旧设定', userNickname: '博士' } },
    { id: 'b', operatorId: '002_amiya' },
  ], activePetId: 'a' });
  const windows = [], prompts = [], choices = [], events = [];
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      const ipc = new EventEmitter();
      ipc.handle = (name, fn) => { ipc[name] = fn; };
      this.webContents = Object.assign(new EventEmitter(), {
        ipc, setWindowOpenHandler() {}, send: (...args) => events.push(args),
      });
      windows.push(this);
    }
    loadFile() { this.initial = this.webContents.ipc['note:load'](); }
    isMinimized() { return false; }
    isDestroyed() { return !!this.dead; }
    show() {}
    focus() { this.focused = true; }
    removeMenu() {}
    close() { this.emit('close', { preventDefault() {} }); }
    destroy() { this.dead = true; this.emit('closed'); }
    async finish(save, text) {
      this.webContents.ipc.emit('note:finish', {}, save, text);
      await new Promise(resolve => setImmediate(resolve));
    }
  }
  const editor = createCompanionNoteWindows({
    BrowserWindow: Window, operatorName: () => '阿米娅', icon: () => null,
    manager: { pet: id => store.data.pets.find(p => p.id === id), updatePet: store.updatePet.bind(store) },
    dialog: { showMessageBox: async (_, options) => { prompts.push(options); return { response: choices.shift() }; } },
  });
  return { editor, windows, choices, prompts, store, events };
}

test('settings only has an entry, while the separate editor has no text limit', () => {
  const html = name => fs.readFileSync(path.join(__dirname, '../src/renderer', name + '.html'), 'utf8');
  assert.match(html('settings'), /<button [^>]*id="companion-note-open"/);
  assert.doesNotMatch(html('settings'), /ai-companion-note|name="companionNote"|companionNote\.js/);
  const field = html('companionNote').match(/<textarea [^>]*id="note-text"[^>]*>/)[0];
  assert.doesNotMatch(field, /maxlength/i);
  assert.equal(noteLength('博\r\n士🙂\n'), 3);
});

test('one editor per pet, long multiline drafts round-trip across pet switches and reach both prompt styles', async t => {
  const { editor, windows, store } = fixture(t);
  await editor.open('a');
  await editor.open('a');
  assert.equal(windows.length, 1);
  assert.equal(windows[0].focused, true);
  assert.deepEqual(windows[0].initial, { name: '小兔子', text: '旧设定' });
  assert.equal(windows[0].options.webPreferences.sandbox, true);
  store.update({ activePetId: 'b' });
  await editor.open('b');
  assert.deepEqual(windows[1].initial, { name: '阿米娅', text: '' });
  const note = '你好，博士🙂\n\n'.repeat(2000) + '最后一行';
  await windows[0].finish(true, note);
  assert.ok(windows[0].isDestroyed());
  assert.ok(!windows[1].isDestroyed());
  const saved = new ConfigStore(store.configPath);
  assert.equal(saved.getAll().ai.companionNote, '');
  const { ai } = saved.getAll('a');
  assert.equal(ai.userNickname, '博士');
  assert.equal(ai.companionNote, note);
  for (const persona of ['arknights', 'concise']) {
    assert.ok(buildMessages({ ...ai, persona, prompt: '你好' })[0].content.includes(note));
  }
});

test('cancel, discard, explicit clear and save on quit use the same draft', async t => {
  const { editor, windows, choices, prompts, store, events } = fixture(t);
  let quit = false;
  await editor.open('a');
  assert.equal(editor.guardQuit(() => { quit = true; }), true);
  assert.equal(events.pop()[0], 'note:request-close');
  choices.push(2, 1, 0);
  await windows[0].finish(false, '');
  assert.equal(events.pop()[0], 'note:resume');
  assert.equal(quit, false);
  assert.ok(!windows[0].isDestroyed());
  await windows[0].finish(false, '');
  assert.equal(store.getAll().ai.companionNote, '旧设定');
  assert.equal(quit, false);
  await editor.open('a');
  await windows[1].finish(true, '');
  assert.equal(store.getAll().ai.companionNote, '');
  await editor.open('a');
  editor.guardQuit(() => { quit = true; });
  await windows[2].finish(false, '新内容');
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(quit);
  assert.equal(store.getAll().ai.companionNote, '新内容');
  assert.equal(prompts.length, 3);
  assert.equal(editor.guardQuit(() => {}), false);
});

test('removed pets do not redirect a failed save to another pet or close the draft', async t => {
  const { editor, windows, store, events } = fixture(t);
  await editor.open('a');
  store.update({ pets: [store.data.pets[1]] });
  await windows[0].finish(true, '保留草稿');
  assert.match(events.pop()[1], /保存失败/);
  assert.equal(windows[0].isDestroyed(), false);
  assert.equal(store.getAll().ai.companionNote, '');
});

test('restart stays pending across editors and is cancelled only on continued editing or failed save', async t => {
  const { editor, windows, choices, store } = fixture(t);
  await editor.open('a');
  await editor.open('b');
  let commits = 0, cancellations = 0;
  const quit = () => {
    if (!editor.guardQuit(quit, () => cancellations++)) commits++;
  };
  quit();
  await windows[0].finish(true, '保存后继续');
  assert.equal(store.data.pets[0].ai.companionNote, '保存后继续');
  assert.equal(commits, 0);
  assert.equal(cancellations, 0);
  choices.push(2);
  await windows[1].finish(false, '草稿');
  assert.equal(cancellations, 1);
  assert.equal(commits, 0);
  quit();
  await windows[1].finish(false, '');
  assert.equal(commits, 1);
  assert.equal(cancellations, 1);

  await editor.open('a');
  store.update({ pets: [store.data.pets[1]], activePetId: 'b' });
  quit();
  await windows[2].finish(true, '已移除的干员');
  assert.equal(cancellations, 2);
  assert.equal(commits, 1);
  assert.equal(windows[2].isDestroyed(), false);
});
