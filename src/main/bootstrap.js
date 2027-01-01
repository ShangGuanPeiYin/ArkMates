const Module = require('node:module');
const path = require('node:path');
const { app } = require('electron');
const { resolveBootstrap } = require('./appRuntime');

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
const userDataDir = packaged ? app.getPath('userData') : '';
const resourcesDir = packaged ? process.resourcesPath : baseAppDir;

resolveBootstrap({
  packaged,
  userDataDir,
  resourcesDir,
  baseAppDir,
  baseVersion: app?.getVersion?.() || require('../../package.json').version,
  loadEntry: entryPath => require(entryPath),
  registerBaseNodeModules: nodeModulesDir => {
    const existing = process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter).filter(Boolean) : [];
    if (!existing.includes(nodeModulesDir)) {
      existing.unshift(nodeModulesDir);
      process.env.NODE_PATH = existing.join(path.delimiter);
      Module._initPaths();
    }
  },
});
