const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { FocusGuard, matchDistractionWindow } = require('../src/main/focusGuard');
const { isBrowserProcess, isIgnoredHost, summarizeRunningApps } = require('../src/main/focusWin32');
const { AudioCache, cachePath, focusVoiceCachePath } = require('../src/main/audioCache');
const { DEFAULT_CONFIG } = require('../src/main/configStore');
const { createAudioPlayer } = require('../src/renderer/audioPlayer');

function tempFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-focus-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'focus-guard.json');
}

const amiyaLore = {
  voiceLines: [
    { title: '闲置', text: '博士，您还有许多事情需要处理。现在还不能休息哦。' },
    { title: '任命助理', text: '博士，您工作辛苦了。' },
    { title: '戳一下', text: '欸？博士？' },
    { title: '信赖触摸', text: '欸嘿嘿……' },
    { title: '信赖提升后交谈1', text: '有时候，我会想起寒冷的家乡。' },
    { title: '信赖提升后交谈2', text: '嘿嘿，{@nickname}，悄悄告诉你一件事——我重新开始练小提琴了。' },
    { title: '信赖提升后交谈3', text: '博士，我们的脚下，是一条漫长的道路……' },
  ],
};

test('opt-in defaults leave focus guard disabled with empty target lists', async t => {
  const file = tempFile(t);
  const events = [];
  const guard = new FocusGuard({
    file,
    probe: async () => ({ hwnd: 1, pid: 999, processName: 'chrome', title: '哔哩哔哩 - Google Chrome' }),
    deliver: evt => { events.push(evt); return true; },
  });
  const view = guard.view();
  assert.equal(view.c.enabled, false);
  assert.deepEqual(view.c.keywords, []);
  assert.deepEqual(view.c.processes, []);
  assert.equal(view.c.checkBackground, false);
  assert.equal(view.c.breakEnabled, true);
  assert.equal(view.c.breakMinutes, 5);
  assert.equal(view.c.showTodosOnPet, false);
  assert.ok(view.presets.keywords.length > 0);
  assert.ok(view.presets.processes.length > 0);
  await guard.tick();
  assert.equal(events.length, 0);
});

test('browser and IDE process classification prevents false triggers in editors', () => {
  for (const b of ['chrome.exe', 'msedge', 'firefox.exe', 'Brave', 'quark']) {
    assert.equal(isBrowserProcess(b), true);
    assert.equal(isIgnoredHost(b, 9999, 1234), false);
  }
  for (const editor of ['Antigravity', 'Code.exe', 'Cursor', 'powershell', 'WindowsTerminal']) {
    assert.equal(isIgnoredHost(editor, 9999, 1234), true);
  }
  assert.equal(isIgnoredHost('chrome', 1234, 1234), true);
});

test('catches Bilibili and Zhihu across any browser, respects recheck cooldown, and ignores editors', async t => {
  const file = tempFile(t);
  let clock = new Date('2027-01-02T10:00:00+08:00').getTime();
  let fg = null;
  const events = [];

  const guard = new FocusGuard({
    file,
    selfPid: 1111,
    now: () => clock,
    probe: async () => fg,
    deliver: evt => { events.push(evt); return true; },
    getOperatorContext: () => ({
      operatorId: '002_amiya',
      operatorName: '阿米娅',
      nickname: '刘博士',
      lore: amiyaLore,
    }),
  });

  await guard.act('config', {
    enabled: true,
    keywords: ['哔哩哔哩', 'bilibili', '知乎', 'zhihu'],
    goal: '投递简历与作品集',
  });

  // Editor talking about 哔哩哔哩 must NEVER trigger
  fg = { hwnd: 10, pid: 2222, processName: 'Antigravity', title: '拦截哔哩哔哩方案 - Antigravity' };
  await guard.tick();
  assert.equal(events.length, 0);

  // Chrome opening Bilibili triggers immediately with official CN_010 idle line
  fg = { hwnd: 20, pid: 3333, processName: 'chrome', title: '何同学新视频_哔哩哔哩_bilibili - Google Chrome' };
  await guard.tick();
  assert.equal(events.length, 1);
  assert.equal(events[0].mode, 'catch');
  assert.equal(events[0].keyword, '哔哩哔哩');
  assert.equal(events[0].voice, 'cn_010');
  assert.equal(events[0].subtitles.cn_010, '博士，您还有许多事情需要处理。现在还不能休息哦。');
  assert.equal(events[0].subtitles.cn_034, '欸？博士？');
  assert.match(events[0].title, /现在还不能休息哦/);
  assert.match(events[0].detail, /投递简历与作品集/);

  // 5 seconds later still on Bilibili -> no spam during recheck cooldown
  clock += 5000;
  await guard.tick();
  assert.equal(events.length, 1);

  // 26 seconds later still lingering on Bilibili -> reminds again!
  clock += 21000;
  await guard.tick();
  assert.equal(events.length, 2);

  // User switches to VS Code, then opens Zhihu in Edge -> immediate catch without waiting 25s!
  fg = { hwnd: 30, pid: 4444, processName: 'Code', title: 'index.js - Visual Studio Code' };
  clock += 1000;
  await guard.tick();

  fg = { hwnd: 40, pid: 5555, processName: 'msedge', title: '如何提高专注力 - 知乎 - Microsoft Edge' };
  clock += 1000;
  await guard.tick();
  assert.equal(events.length, 3);
  assert.equal(events[2].keyword, '知乎');
});

test('matches process names case-insensitively and scans visible background windows when enabled', async t => {
  const file = tempFile(t);
  let clock = 100000;
  const events = [];
  const fg = { hwnd: 1, pid: 2222, processName: 'WINWORD', title: '论文初稿.docx - Word' };
  const visible = [
    fg,
    { hwnd: 99, pid: 5555, processName: 'yuanshen', title: '原神' },
  ];

  assert.equal(matchDistractionWindow(visible[1], { processes: ['YuanShen.exe'], keywords: [] }, 1)?.kind, 'process');

  const guard = new FocusGuard({
    file,
    selfPid: 1111,
    now: () => clock,
    probe: async () => fg,
    probeVisible: async () => visible,
    deliver: evt => { events.push(evt); return true; },
    getOperatorContext: () => ({ operatorId: '002_amiya', operatorName: '阿米娅', lore: amiyaLore }),
  });

  await guard.act('config', {
    enabled: true,
    processes: ['YuanShen.exe'],
    checkBackground: false,
  });

  // With checkBackground off, background game window does not trigger
  await guard.tick();
  assert.equal(events.length, 0);

  // With checkBackground on, visible background game window is caught
  await guard.act('config', { checkBackground: true });
  await guard.tick();
  assert.equal(events.length, 1);
  assert.equal(events[0].mode, 'catch');
  assert.equal(events[0].keyword, '原神');
  assert.match(events[0].tag, /程序 · 原神/);
});

test('resist closes distracting tab, persists trust across skins, and unlocks 40/100/200% trust voices', async t => {
  const file = tempFile(t);
  let clock = new Date('2027-01-02T14:00:00+08:00').getTime();
  let dismissed = 0;
  const events = [];
  let currentSkin = '002_amiya';

  const guard = new FocusGuard({
    file,
    selfPid: 1111,
    now: () => clock,
    random: () => 0,
    probe: async () => ({ hwnd: 88, pid: 3333, processName: 'firefox', title: '首页 - 知乎 — Mozilla Firefox' }),
    dismiss: async (target, verify) => {
      assert.equal(target.hwnd, 88);
      assert.equal(verify('首页 - 知乎 — Mozilla Firefox', 'firefox'), true);
      assert.equal(verify('GitHub - Mozilla Firefox', 'firefox'), false);
      dismissed++;
      return { closed: true, method: 'close-tab' };
    },
    deliver: evt => { events.push(evt); return true; },
    getOperatorContext: () => ({
      operatorId: currentSkin,
      operatorName: '阿米娅',
      nickname: '刘博士',
      lore: amiyaLore,
    }),
  });

  await guard.act('config', { enabled: true, keywords: ['知乎'], breakEnabled: false });

  // Locked before 40% trust
  const lockedRes = await guard.act('preview-voice', 'trust1');
  assert.match(lockedRes.error, /40%/);

  await guard.tick();
  await guard.act('resist');
  assert.equal(dismissed, 1);
  assert.equal(guard.getTrust(), 2);
  assert.equal(events.at(-1).mode, 'reward');
  assert.equal(events.at(-1).sfx, 'c_ui_intimacy');
  assert.equal(events.at(-1).closedTab, true);

  // Switch Amiya to outfit/alter -> shares same base trust!
  currentSkin = '002_amiya_epoque#4';
  assert.equal(guard.view().operator.trust, 2);

  // Boost trust across 40% and 100% via Pomodoro and resists
  await guard.act('config', { pomodoroTrustGain: 38 });
  guard.onPomodoroFinish(25);
  assert.equal(guard.getTrust(), 40);
  assert.equal(events.at(-1).milestone, 40);
  assert.equal(events.at(-1).voice, 'cn_007');
  assert.match(events.at(-1).title, /寒冷的家乡/);

  // Unlocked preview works now
  const unlockedRes = await guard.act('preview-voice', 'trust1');
  assert.equal(unlockedRes.error, undefined);
  assert.equal(events.at(-1).mode, 'voice-line');
  assert.equal(events.at(-1).voice, 'cn_007');

  await guard.act('config', { pomodoroTrustGain: 50 });
  guard.onPomodoroFinish(25); // 90%
  guard.onPomodoroFinish(25); // 140% -> crosses 100%!
  assert.equal(events.at(-1).milestone, 100);
  assert.equal(events.at(-1).voice, 'cn_008');
  assert.match(events.at(-1).title, /刘博士.*小提琴/);

  // Reload from disk preserves trust and daily stats
  const reloaded = new FocusGuard({
    file,
    now: () => clock,
    deliver: () => true,
    getOperatorContext: () => ({ operatorId: '1037_amiya3', operatorName: '阿米娅' }),
  });
  assert.equal(reloaded.view().operator.trust, 140);
  assert.equal(reloaded.view().daily.pomodoros, 3);
  assert.equal(reloaded.view().daily.resists, 1);
});

test('pomodoro finish triggers automatic break pausing catches, supports early cancel and expiry alert', async t => {
  const file = tempFile(t);
  let clock = 2000000;
  const events = [];
  const pills = [];
  const fg = { hwnd: 55, pid: 7777, processName: 'chrome', title: '哔哩哔哩 - Google Chrome' };

  const guard = new FocusGuard({
    file,
    selfPid: 1,
    now: () => clock,
    probe: async () => fg,
    deliver: evt => { events.push(evt); return true; },
    onPassChange: st => pills.push(st),
    getOperatorContext: () => ({ operatorId: '002_amiya', operatorName: '阿米娅', lore: amiyaLore }),
  });

  await guard.act('config', { enabled: true, keywords: ['哔哩哔哩'], breakEnabled: true, breakMinutes: 5 });

  guard.onPomodoroFinish(25);
  assert.equal(guard.breakState().active, true);
  assert.equal(guard.hudPillState().mode, 'break');
  assert.equal(guard.hudPillState().remainingSec, 300);

  // During break, browsing Bilibili does NOT trigger catch
  clock += 2 * 60000;
  const countBefore = events.length;
  await guard.tick();
  assert.equal(events.length, countBefore);
  assert.equal(guard.breakState().remainingSec, 180);

  // Break expires -> break-end reminder fires
  clock += 3 * 60000;
  await guard.tick();
  assert.equal(guard.breakState().active, false);
  assert.equal(events.at(-1).mode, 'break-end');
  assert.equal(events.at(-1).voice, 'cn_010');

  // Early cancel clears break state and emits clear
  guard.onPomodoroFinish(25);
  assert.equal(guard.breakState().active, true);
  await guard.act('cancel-break');
  assert.equal(guard.breakState().active, false);
  assert.equal(events.at(-1).mode, 'clear');
});

test('time-boxed allow pass suppresses catches until expiry, then fires reminder', async t => {
  const file = tempFile(t);
  let clock = 1000000;
  const events = [];
  const passChanges = [];
  const fg = { hwnd: 55, pid: 7777, processName: 'chrome', title: '学习资料_哔哩哔哩_bilibili' };

  const guard = new FocusGuard({
    file,
    selfPid: 1,
    now: () => clock,
    probe: async () => fg,
    deliver: evt => { events.push(evt); return true; },
    onPassChange: st => passChanges.push(st),
    getOperatorContext: () => ({ operatorId: '002_amiya', operatorName: '阿米娅', lore: amiyaLore }),
  });

  await guard.act('config', { enabled: true, keywords: ['哔哩哔哩'] });
  await guard.tick();
  assert.equal(events.length, 1);

  await guard.act('allow', 10);
  assert.equal(events.at(-1).mode, 'allow-ack');
  assert.equal(guard.passState().active, true);
  assert.equal(guard.passState().remainingSec, 600);

  // During 10-min pass, browsing Bilibili does not pop catch bubble
  clock += 5 * 60000;
  await guard.tick();
  assert.equal(events.length, 2);
  assert.equal(guard.passState().remainingSec, 300);

  // At 10 minutes, pass expires and operator immediately reminds Doctor!
  clock += 5 * 60000;
  await guard.tick();
  assert.equal(guard.passState().active, false);
  assert.equal(events.at(-1).mode, 'catch');
  assert.equal(events.at(-1).expired, true);
  assert.equal(events.at(-1).voice, 'cn_010');
});

test('extended AudioCache returns matched fallback line when includeLine is true and syncs focusCue subtitle', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-focus-audio-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const code of ['cn_001', 'cn_007', 'cn_008', 'cn_009', 'cn_010', 'cn_019', 'cn_029', 'cn_031', 'cn_034', 'cn_036', 'cn_042']) {
    assert.ok(focusVoiceCachePath(dir, `voice_cn/char_002_amiya/${code}.mp3`), `should allow ${code}`);
  }
  assert.equal(focusVoiceCachePath(dir, 'voice_cn/char_002_amiya/evil.mp3'), null);
  assert.equal(cachePath(dir, 'voice_custom/char_4247_oxi/cn_001.mp3'), null);

  const mp3 = () => new Response(Buffer.from('ID3 focus voice'));
  const missing = () => new Response(null, { status: 404 });
  const cache = new AudioCache(dir, async url => (url.endsWith('cn_010.mp3') ? missing() : mp3()));

  // Default call preserves upstream shape (no line property)
  const plain = await cache.alert(DEFAULT_CONFIG.audio, {
    operatorId: '002_amiya',
    soundOverride: 'operator_cn_010',
    fallbackVoices: ['cn_034'],
  });
  assert.equal(plain.kind, 'url');
  assert.equal('line' in plain, false);

  // includeLine returns the actual fallback clip that resolved
  const res = await cache.alert(DEFAULT_CONFIG.audio, {
    operatorId: '002_amiya',
    soundOverride: 'operator_cn_010',
    fallbackVoices: ['cn_034'],
    includeLine: true,
  });
  assert.equal(res.kind, 'url');
  assert.equal(res.line, 'cn_034');
  assert.match(res.url, /cn_034\.mp3$/);

  // Dual-track focusCue reports resolved fallback line via onVoiceResolved
  const played = [];
  const resolvedLines = [];
  const origAudio = global.Audio;
  t.after(() => { if (origAudio) global.Audio = origAudio; else delete global.Audio; });
  global.Audio = class {
    constructor(url) { this.url = url; }
    play() { played.push(this.url); return Promise.resolve(); }
    pause() {}
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const player = createAudioPlayer({
    resolveAlertAudio: opts => cache.alert(DEFAULT_CONFIG.audio, opts),
  }, () => ({ ...DEFAULT_CONFIG, soundEnabled: true, soundVolume: 0.7 }));
  t.after(() => player.dispose());

  const cuePromise = player.focusCue({
    sfx: 'c_ui_intimacy',
    voice: 'cn_010',
    fallbackVoices: ['cn_034'],
    onVoiceResolved: line => resolvedLines.push(line),
  });
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.deepEqual(resolvedLines, ['cn_034']);
  assert.equal(played.length, 1);
  assert.match(played[0], /c_ui_intimacy\.mp3$/);
  t.mock.timers.tick(400);
  await cuePromise;
  assert.equal(played.length, 2);
  assert.match(played[1], /cn_034\.mp3$/);
});

test('summarizeRunningApps deduplicates, filters shell/IDE hosts, and act(list-apps) returns selectable apps', async t => {
  const raw = [
    { pid: 100, processName: 'explorer', title: 'Program Manager' },
    { pid: 200, processName: 'Antigravity', title: 'ArkMates' },
    { pid: 300, processName: 'Endfield', title: '' },
    { pid: 301, processName: 'endfield.exe', title: '明日方舟：终末地' },
    { pid: 400, processName: 'chrome', title: 'Google Chrome' },
    { pid: 999, processName: 'MyGame', title: 'self' },
  ];
  const apps = summarizeRunningApps(raw, 999);
  assert.deepEqual(apps, [
    { processName: 'chrome.exe', title: 'Google Chrome' },
    { processName: 'Endfield.exe', title: '明日方舟：终末地' },
  ]);

  const file = tempFile(t);
  const guard = new FocusGuard({
    file,
    listApps: async () => apps,
    deliver: () => true,
  });
  const res = await guard.act('list-apps');
  assert.deepEqual(res.runningApps, apps);
});

test('todos add, toggle awards trust once with reward cue, clear-done and persist', async t => {
  const file = tempFile(t);
  let clock = 3000000;
  const events = [];

  const guard = new FocusGuard({
    file,
    now: () => clock,
    random: () => 0,
    deliver: evt => { events.push(evt); return true; },
    getOperatorContext: () => ({ operatorId: '002_amiya', operatorName: '阿米娅', lore: amiyaLore }),
  });

  // Add two todos
  await guard.act('add-todo', '写完论文第三章');
  clock += 1000;
  await guard.act('add-todo', '背 50 个单词');
  assert.equal(guard.view().todos.length, 2);
  assert.equal(guard.activeGoal(), '写完论文第三章');

  const firstId = guard.view().todos[0].id;
  // Toggle done -> rewards +3% trust and plays reward cue
  await guard.act('toggle-todo', firstId);
  assert.equal(guard.getTrust(), 3);
  assert.equal(guard.view().daily.todosDone, 1);
  assert.equal(events.at(-1).mode, 'reward');
  assert.equal(events.at(-1).isTodo, true);
  assert.equal(events.at(-1).sfx, 'c_ui_intimacy');
  assert.match(events.at(-1).tag, /待办完成/);
  assert.equal(guard.activeGoal(), '背 50 个单词');

  // Uncheck and re-check -> must NOT double-award trust
  await guard.act('toggle-todo', firstId);
  await guard.act('toggle-todo', firstId);
  assert.equal(guard.getTrust(), 3);
  assert.equal(guard.view().daily.todosDone, 1);

  // Reload from disk preserves todos and trust
  const reloaded = new FocusGuard({
    file,
    now: () => clock,
    deliver: () => true,
    getOperatorContext: () => ({ operatorId: '002_amiya', operatorName: '阿米娅' }),
  });
  assert.equal(reloaded.getTrust(), 3);
  assert.equal(reloaded.view().todos.length, 2);
  assert.equal(reloaded.view().todos[0].done, true);

  // Clear done removes only completed todo
  await reloaded.act('clear-done-todos');
  assert.equal(reloaded.view().todos.length, 1);
  assert.equal(reloaded.view().todos[0].text, '背 50 个单词');
});

test('legacy c.goal migrates seamlessly into first todo and clears c.goal', async t => {
  const file = tempFile(t);
  fs.writeFileSync(file, JSON.stringify({
    c: { enabled: true, keywords: ['哔哩哔哩'], goal: '准备答辩' },
    s: { trust: {}, milestones: {}, totals: {}, daily: { date: '2027-01-02' }, todos: [] },
  }), 'utf8');

  const events = [];
  const guard = new FocusGuard({
    file,
    selfPid: 1,
    probe: async () => ({ hwnd: 10, pid: 2222, processName: 'chrome', title: '哔哩哔哩 - Google Chrome' }),
    deliver: evt => { events.push(evt); return true; },
    getOperatorContext: () => ({ operatorId: '002_amiya', operatorName: '阿米娅', lore: amiyaLore }),
  });

  assert.equal(guard.view().c.goal, '');
  assert.equal(guard.view().todos[0].id, 'todo_goal_migrated');
  assert.equal(guard.view().todos[0].text, '准备答辩');
  assert.equal(guard.view().todos[0].done, false);

  await guard.tick();
  assert.match(events[0].detail, /准备答辩/);
});
