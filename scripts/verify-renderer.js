const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const { buildRuntimeManifest, writeRuntimeManifest } = require('../src/main/runtimeManifest');

// The renderer loads browser bundles directly. Check the actual archive on every platform.
module.exports = async ({ appOutDir, packager }) => {
  const resources = packager.getResourcesDir(appOutDir);
  const archive = path.join(resources, 'app.asar');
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
  // Built-ins live next to the archive so a user override never writes
  // inside the application. Verify the copied files in every OS build.
  const pack = path.join('assets', 'furniture');
  for (const file of fs.readdirSync(pack)) {
    if (!/^(?:NOTICE\.md|manifest\.json|furni_.*\.(?:back|front)\.webp)$/.test(file)) continue;
    const source = path.join(pack, file);
    assert.ok(fs.readFileSync(path.join(resources, source)).equals(fs.readFileSync(source)),
      'Furniture pack mismatch: ' + file);
  }
  // Stamp the base runtime & assets fingerprint so future incremental updates
  // can verify compatibility without modifying the installed application bundle.
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package-lock.json'), 'utf8'));
  const expected = buildRuntimeManifest({ pkg, lock, assetsDir: path.resolve(__dirname, '../assets') });
  const actual = buildRuntimeManifest({ pkg, lock, assetsDir: path.join(resources, 'assets') });
  assert.equal(actual.assetsHash, expected.assetsHash, 'Packaged built-in assets hash mismatch');
  writeRuntimeManifest(resources, actual);
};
