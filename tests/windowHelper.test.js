const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function desktop(platform, run, env = { DISPLAY: ':0' }) {
  const source = fs.readFileSync(require.resolve('../src/main/windowHelper'), 'utf8');
  const module = {};
  const execFile = (cmd, args, options, done) => {
    const result = run(cmd, args);
    done(result == null ? new Error('unavailable') : null, result);
  };
  vm.runInNewContext(source, { module, process: { platform, env }, require: () => ({ execFile }) });
  return module.exports;
}

test('macOS reads app and title, activates by argument', async () => {
  const api = desktop('darwin', (cmd, args) =>
    cmd === 'osascript' && args.at(-1) === 'Codex' ? 'OK' : 'Terminal\nCodex project');
  const info = await api.getForegroundWindowInfo();
  assert.equal(info.processName, 'Terminal');
  assert.equal(info.title, 'Codex project');
  assert.equal(await api.isToolFocused('codex'), true);
  assert.equal(await api.focusToolWindow('codex'), true);
  assert.equal(await api.focusToolWindow('constructor'), false);
});

test('X11 resolves process and falls back from wmctrl to xdotool', async () => {
  const responses = {
    'xdotool getactivewindow': '123',
    'xdotool getwindowname 123': 'workspace',
    'xdotool getwindowpid 123': '42',
    'ps -p 42 -o comm=': 'Antigravity',
    'xdotool search --onlyvisible --class Antigravity': '123\n456',
    'xdotool windowactivate 123': '',
  };
  const api = desktop('linux', (cmd, args) => responses[[cmd, ...args].join(' ')]);
  assert.equal(await api.isToolFocused('antigravity'), true);
  assert.equal(await api.focusToolWindow('antigravity'), true);
  const wm = desktop('linux', cmd => cmd === 'wmctrl' ? '' : null);
  assert.equal(await wm.focusToolWindow('dsh'), true);
});

test('Wayland and headless sessions never invoke X11 commands', async () => {
  let calls = 0;
  for (const env of [{}, { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' },
    { DISPLAY: ':1', XDG_SESSION_TYPE: 'wayland' }]) {
    const api = desktop('linux', () => calls++, env);
    assert.equal(await api.getForegroundWindowInfo(), null);
    assert.equal(await api.focusToolWindow('dsh'), false);
  }
  assert.equal(calls, 0);
});

test('missing utilities and permission failures degrade safely', async () => {
  for (const platform of ['darwin', 'linux']) {
    for (const run of [() => null, () => { throw new Error('spawn failed'); }]) {
      const api = desktop(platform, run);
      assert.equal(await api.getForegroundWindowInfo(), null);
      assert.equal(await api.isToolFocused('codex'), false);
      assert.equal(await api.focusToolWindow('codex'), false);
    }
  }
});
