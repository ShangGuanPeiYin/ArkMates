const Module = require('node:module');
const path = require('node:path');
const { app } = require('electron');
const { resolveBootstrap } = require('./appRuntime');
const { relaunchApp } = require('./relaunchApp');

// Acquire single-instance lock BEFORE resolveBootstrap() so a duplicate shortcut
// launch never increments active.json.bootAttempts and causes a false rollback.
const isSmokeTest = process.argv.includes('--smoke-test');
if (!isSmokeTest && app && typeof app.requestSingleInstanceLock === 'function') {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
}

const baseAppDir = path.resolve(__dirname, '../..');
const packaged = Boolean(app?.isPackaged);
// A smoke test has no single-instance lock and must not touch live overlays.
const userDataDir = packaged && !isSmokeTest ? app.getPath('userData') : '';
const resourcesDir = packaged ? process.resourcesPath : baseAppDir;

resolveBootstrap({
  packaged,
  userDataDir,
  resourcesDir,
  baseAppDir,
  baseVersion: app?.getVersion?.() || require('../../package.json').version,
  loadEntry: entryPath => require(entryPath),
  restart() {
    if (!app.isReady()) {
      relaunchApp(app);
      app.exit(1);
      return;
    }
    // A window may already be editing a draft. Honor the normal quit guards.
    app.once('will-quit', () => relaunchApp(app));
    app.quit();
  },
  registerBaseNodeModules: nodeModulesDir => {
    const existing = process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter).filter(Boolean) : [];
    if (!existing.includes(nodeModulesDir)) {
      existing.unshift(nodeModulesDir);
      process.env.NODE_PATH = existing.join(path.delimiter);
      Module._initPaths();
    }
  },
});
