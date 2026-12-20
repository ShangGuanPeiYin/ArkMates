const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

// The renderer loads browser bundles directly. Check the actual archive on every platform.
module.exports = async ({ appOutDir, packager }) => {
  const archive = path.join(packager.getResourcesDir(appOutDir), 'app.asar');
  for (const page of ['pet', 'settings']) {
    const html = asar.extractFile(archive, path.join('src', 'renderer', page + '.html')).toString();
    for (const [, src] of html.matchAll(/<script[^>]*\bsrc=["']([^"']+)["']/g)) {
      const file = path.join('src/renderer', src);
      assert.ok(asar.statFile(archive, file)?.size, 'Missing renderer script: ' + file);
      if (file.startsWith('node_modules' + path.sep)) {
        assert.ok(asar.extractFile(archive, file).equals(fs.readFileSync(file)), 'Bundle mismatch: ' + file);
      }
    }
  }
};
