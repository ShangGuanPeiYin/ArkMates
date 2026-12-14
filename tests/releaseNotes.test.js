const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { releaseNotes } = require('../scripts/releaseNotes');
const { createUpdateManager } = require('../src/main/updateManager');
const { summarizeChanges } = require('../src/main/updates');
const { version } = require('../package.json');

const sample = [
  '**v2.0.0 更新**', '',
  '- **新增** 支持查看更新。',
  '- **优化** 减少等待时间。',
  '- **新增** 支持[快捷入口](https://example.org)。',
  '- **修复** 解决界面闪烁。',
  '- **移除** 删除旧入口。',
  '', '**v1.9.0 更新** 旧版说明',
].join('\r\n');
const body = releaseNotes(sample, 'v2.0.0') + '\n\n## 下载与安装\n- 安装步骤';

test('release generator uses the matching version, groups changes and retains installation help', () => {
  assert.equal(body.match(/### ✨ 新增/g).length, 1);
  assert.doesNotMatch(body, /旧版说明/);
  assert.equal(summarizeChanges(body), [
    '【新增】支持查看更新。', '【新增】支持快捷入口。', '【优化】减少等待时间。',
    '【修复】解决界面闪烁。', '【移除】删除旧入口。',
  ].join('\n'));
  const actual = execFileSync(process.execPath, [
    require.resolve('../scripts/releaseNotes'), 'v' + version,
  ], { encoding: 'utf8' });
  assert.match(actual, /^## 本次更新[\s\S]+## 检查更新[\s\S]+## 下载与安装/);
  assert.ok(summarizeChanges(actual));
});

test('missing, duplicate, empty and malformed sections cannot publish stale notes', () => {
  assert.throws(() => releaseNotes(sample, 'v2.0.1'));
  assert.throws(() => releaseNotes(sample + '\n' + sample, 'v2.0.0'));
  assert.throws(() => releaseNotes('**v2.0.0 更新**\n\n## 下载', 'v2.0.0'));
  assert.throws(() => releaseNotes('**v2.0.0 更新**\n- 未分类', 'v2.0.0'));
});

test('older releases without notes remain usable, long summaries end cleanly', () => {
  for (const input of [null, undefined, {}, '## 检查更新\n- 下载 EXE']) {
    assert.equal(summarizeChanges(input), '');
  }
  const long = summarizeChanges('## 本次更新\n- ' + '🤖'.repeat(300));
  assert.equal(Array.from(long.split('…')[0]).length, 240);
  assert.match(long, /完整日志/);
  const many = summarizeChanges('## 本次更新\n' + '- 条目\n'.repeat(6));
  assert.equal(many.match(/条目/g).length, 5);
  assert.match(many, /完整日志/);
});

function harness(current, installed = true) {
  const shown = [], opened = [];
  let downloads = 0;
  const name = installed ? 'ArkMates-Setup-2.0.0.exe' : 'ArkMates-2.0.0-win-x64.zip';
  const assets = [name, 'latest.yml'].map(name => ({ name, state: 'uploaded', size: 42 }));
  const manager = createUpdateManager({
    current, installed, platform: 'win32', arch: 'x64',
    store: { read: () => null, write() {} },
    fetchRelease: async () => ({ ok: true, json: async () => ({ tag_name: 'v2.0.0', body, assets }) }),
    show: manual => shown.push(manual), changed() {}, hide() {},
    open: url => opened.push(url),
    getUpdater: () => { downloads++; throw new Error('unexpected download'); },
  });
  return { manager, shown, opened, downloads: () => downloads };
}

test('new version preview is available before choosing an action on all platforms', async t => {
  for (const installed of [true, false]) {
    const h = harness('1.9.0', installed);
    t.after(h.manager.stop);
    await h.manager.check(false);
    const changes = h.manager.state().release.changes;
    assert.deepEqual(h.shown, [false]);
    assert.match(changes, /【新增】支持查看更新/);
    assert.doesNotMatch(changes, /安装步骤|example.org/);
    await h.manager.action('log');
    assert.deepEqual(h.opened, ['https://github.com/ShangGuanPeiYin/ArkMates/releases/tag/v2.0.0']);
    assert.equal(h.downloads(), 0);
  }
});

test('manual check can revisit the current changelog, startup stays quiet and newer builds never show older notes', async t => {
  const h = harness('2.0.0');
  t.after(h.manager.stop);
  await h.manager.check(false);
  assert.equal(h.shown.length, 0);
  await h.manager.check(true);
  assert.deepEqual(h.shown, [true]);
  assert.match(h.manager.state().release.changes, /【修复】解决界面闪烁/);
  await h.manager.action('log');
  assert.equal(h.opened.length, 1);
  const ahead = harness('2.1.0');
  t.after(ahead.manager.stop);
  await ahead.manager.check(true);
  assert.equal(ahead.manager.state().release.changes, '');
});
