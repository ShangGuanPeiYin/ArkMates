const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createLoginStartup } = require('../src/main/loginStartup');

test('both startup controls belong only to the fifth software settings tab', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/settings.html'), 'utf8');
  const tabs = [...html.matchAll(/<button [^>]*role="tab"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.equal(tabs.length, 5);
  assert.match(tabs[4][0], /aria-controls="tab-software"/);
  assert.match(tabs[4][0], /data-tab="software"/);
  assert.match(tabs[4][1], />05<[\s\S]*>软件设置</);
  const panel = html.match(/<section id="tab-software"[^>]*>([\s\S]*?)<\/section>/)[1];
  for (const id of ['cfg-login-startup', 'cfg-open-settings']) {
    const selector = 'id="' + id + '"';
    assert.equal(html.split(selector).length, 2);
    assert.ok(panel.includes(selector));
  }
  assert.doesNotMatch(panel, /全局共享|pet-scope|cfg-flipx/);
});

function directory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ArkMates test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('native startup keeps a separate Windows key and bypasses the original launcher', t => {
  const dir = directory(t);
  fs.writeFileSync(path.join(dir,'ArkMates.exe'),'');
  for (const isPackaged of [false,true]) {
    const executable=path.join(dir,isPackaged?'ArkMates Native Experimental.exe':'electron.exe');
    const writes=[];
    const app={isPackaged,getAppPath:()=>dir,
      getLoginItemSettings:()=>({launchItems:[{name:'ArkMates',scope:'user',enabled:true,path:executable,args:[]}]}),
      setLoginItemSettings:opts=>writes.push(opts)};
    const startup=createLoginStartup(app,'win32',{},executable,true);
    assert.equal(startup.enabled(),false);
    startup.set(true);
    startup.set(false);
    assert.deepEqual(writes,[true,false].map(enabled=>({
      name:'ArkMates-Native-Experimental',path:executable,
      args:isPackaged?['--native-engine']:['"'+dir+'"','--native-engine'],openAtLogin:enabled,enabled,
    })));
  }
});

test('Windows uses the source launcher and reads its actual per-user enablement', t => {
  const dir = directory(t);
  const launcher = path.join(dir, 'ArkMates.exe');
  fs.writeFileSync(launcher, '');
  const item = { name: 'ArkMates', scope: 'user', enabled: true, path: launcher, args: [] };
  const writes = [];
  const app = {
    getAppPath: () => dir,
    getLoginItemSettings: () => ({ openAtLogin: false, launchItems: [item] }),
    setLoginItemSettings: options => writes.push(options),
  };
  const startup = createLoginStartup(app, 'win32');
  assert.equal(startup.enabled(), true);
  item.enabled = false;
  assert.equal(startup.enabled(), false);
  item.enabled = true;
  item.name = 'Other';
  assert.equal(startup.enabled(), false);
  assert.equal(writes.length, 0);
  startup.set(true);
  startup.set(false);
  assert.deepEqual(writes, [true, false].map(enabled => ({
    name: 'ArkMates', path: launcher, args: [], openAtLogin: enabled, enabled,
  })));
});

test('Windows uses absolute project path without a launcher and the installed EXE when packaged', t => {
  const dir = directory(t);
  let options;
  const app = { getAppPath: () => dir, setLoginItemSettings: value => { options = value; } };
  createLoginStartup(app, 'win32', {}, 'electron.exe').set(true);
  assert.deepEqual(options.args, ['"' + dir + '"']);
  app.isPackaged = true;
  createLoginStartup(app, 'win32', {}, 'installed.exe').set(true);
  assert.equal(options.path, 'installed.exe');
  assert.deepEqual(options.args, []);
});

test('Linux uses the persistent AppImage location and respects disabled desktop entries', t => {
  const dir = directory(t);
  const startup = createLoginStartup({ isPackaged: true }, 'linux',
    { XDG_CONFIG_HOME: dir, APPIMAGE: '/opt/Ark Mates 100%.AppImage' }, '/tmp/mount/run');
  const file = path.join(dir, 'autostart', 'ArkMates.desktop');
  assert.equal(startup.enabled(), false);
  startup.set(true);
  assert.equal(startup.enabled(), true);
  assert.match(fs.readFileSync(file, 'utf8'), /Exec="\/opt\/Ark Mates 100%%\.AppImage"/);
  fs.appendFileSync(file, 'Hidden=true\n');
  assert.equal(startup.enabled(), false);
  startup.set(false);
  assert.equal(fs.existsSync(file), false);
});

test('macOS uses native login items for packaged apps only', () => {
  let enabled = false;
  const app = { setLoginItemSettings: opts => { enabled = opts.openAtLogin; },
    getLoginItemSettings: () => ({ openAtLogin: enabled }) };
  assert.equal(createLoginStartup(app, 'darwin'), null);
  app.isPackaged = true;
  const startup = createLoginStartup(app, 'darwin');
  startup.set(true);
  assert.equal(startup.enabled(), true);
  startup.set(false);
  assert.equal(startup.enabled(), false);
});
