const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { latestRelease, downloadUrl } = require('../src/main/updates');
const { validateUpdateManifest, stageIncrementalUpdate, planIncrementalUpdate,
  verifyStagedUpdate } = require('../src/main/incrementalUpdate');
const { incrementalRoot } = require('../src/main/appRuntime');

// Exercise the actual publisher and client together, including files that do
// not participate in the minimal synthetic tar fixtures.
test('published layers require a fresh bootstrap on 2.1.0 and detect partial cache loss', async t => {
  const { buildIncrementalArtifacts } = await import('../scripts/buildIncrementalUpdate.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const published = buildIncrementalArtifacts({ outputDir: dir });
  const { version } = published;
  const manifest = validateUpdateManifest(published, version);
  const oldRuntime = {
    version: '2.1.0',
    runtimeHash: '1e4c08a600e37d2f31aa288e3f5f0225c18e26ceefa6dc966fce50ead50638dd',
    assetsHash: manifest.assets.hash,
  };
  assert.notEqual(manifest.runtimeHash, oldRuntime.runtimeHash);
  const localRuntime = { ...oldRuntime, runtimeHash: manifest.runtimeHash };
  for (const [platform, arch, installed, appImage] of [
    ['win32', 'x64', true], ['win32', 'x64', false],
    ['darwin', 'arm64'], ['darwin', 'x64'],
    ['linux', 'x64', false, true], ['linux', 'x64', false, false],
  ]) {
    const options = { platform, arch, installed, appImage, userDataDir: dir };
    const file = path.basename(downloadUrl(version, options));
    const assets = [file, 'latest.yml', 'update-manifest.json', manifest.app.file, manifest.assets.file]
      .map(name => ({ name, state: 'uploaded', size: 120000000 }));
    const fetch = async url => Response.json(url.endsWith('/latest')
      ? { tag_name: 'v' + version, assets } : published);
    const full = await latestRelease(fetch, { ...options, runtime: oldRuntime });
    assert.equal(Boolean(full.incremental), false, file);
    assert.equal(full.size, 120000000, file);
    const small = await latestRelease(fetch, { ...options, runtime: localRuntime });
    assert.equal(small.incremental, true, file);
    assert.equal(small.size, manifest.app.size, file);
  }

  const fromInstall = baseAssetsDir => planIncrementalUpdate({ manifest, userDataDir: dir,
    localRuntime: { ...localRuntime, baseAssetsDir } });
  assert.equal(fromInstall(path.join(__dirname, '../assets')).downloadAssets, false);
  const missing = path.join(dir, 'missing');
  assert.equal(fromInstall(missing).downloadAssets, true);
  const plan = () => planIncrementalUpdate({ manifest, userDataDir: dir,
    localRuntime: { ...localRuntime, assetsHash: '0'.repeat(64) } });
  const staged = await stageIncrementalUpdate({
    plan: fromInstall(missing), userDataDir: dir, downloadBaseUrl: 'https://example.invalid/',
    fetchFile: async url => new Response(fs.readFileSync(path.join(dir, path.basename(url)))),
    signal: new AbortController().signal,
  });
  assert.equal(verifyStagedUpdate(staged), true);
  assert.equal(plan().downloadAssets, false);
  assert.equal(fromInstall(missing).assetsCached, true);
  const root = incrementalRoot(dir);
  const page = path.join(root, staged.appRel, 'src/renderer/pet.html');
  const original = fs.readFileSync(page);
  fs.unlinkSync(page);
  assert.equal(verifyStagedUpdate(staged), false);
  fs.writeFileSync(page, original);
  assert.equal(verifyStagedUpdate(staged), true);
  fs.unlinkSync(path.join(root, staged.assetsRel, 'assets/furniture/furni_s1_bed_01.back.webp'));
  assert.equal(verifyStagedUpdate(staged), false);
  assert.equal(plan().downloadAssets, true);
});
