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

test('Claude Code DND requires a recognized host and explicit title, never generic VS Code or browser', async () => {
  for (const [processName, title, expected] of [
    ['WindowsTerminal', 'Claude Code — project', true], ['Code', 'Claude Code - Visual Studio Code', true],
    ['Code', 'ordinary project', false], ['chrome', 'Claude Code', false], ['Claude', 'Claude', false],
  ]) {
    const api = desktop('win32', () => JSON.stringify({ processName, title }));
    assert.equal(await api.isToolFocused('claude'), expected);
  }
  const api = desktop('win32', (_, args) => {
    const script = args.at(-1);
    assert.match(script, /candidates\.Count -ne 1/);
    assert.match(script, /-and \$_\.MainWindowTitle -match '\\bClaude Code\\b'/);
    assert.doesNotMatch(script, /Select-Object -First/);
    return 'OK';
  });
  assert.equal(await api.focusToolWindow('claude'), true);
});

test('Claude Code activation skips ambiguous X11 hosts and degrades safely on macOS and Wayland', async () => {
  let candidates = '123\n456';
  const activated = [];
  const api = desktop('linux', (cmd, args) => {
    if (cmd === 'ps') return 'code';
    if (args[0] === 'search') return candidates;
    if (args[0] === 'getwindowpid') return '42';
    if (args[0] === 'getwindowname') return 'Claude Code';
    if (args[0] === 'windowactivate') { activated.push(args[1]); return ''; }
  });
  assert.equal(await api.focusToolWindow('claude'), false);
  candidates = '123';
  assert.equal(await api.focusToolWindow('claude'), true);
  assert.deepEqual(activated, ['123']);
  assert.equal(await desktop('darwin', () => null).focusToolWindow('claude'), false);
  assert.equal(await desktop('linux', () => assert.fail(), {}).focusToolWindow('claude'), false);
});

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

test('new coding tools recognize named terminals and dedicated clients, never browser tabs', async () => {
  for (const [tool, label] of [['minimax', 'MiniMax Code'], ['kimi', 'Kimi Code'], ['mimo', 'MiMo Code']]) {
    for (const [processName, title, expected] of [
      ['WindowsTerminal', label, true], [label, 'project', true],
      ['chrome', label, false], ['Code', 'project', false],
    ]) {
      const api = desktop('win32', () => JSON.stringify({ processName, title }));
      assert.equal(await api.isToolFocused(tool), expected);
    }
    const api = desktop('win32', (_, args) => {
      assert.match(args.at(-1), /candidates\.Count -ne 1/);
      return 'OK';
    });
    assert.equal(await api.focusToolWindow(tool), true);
  }
});
