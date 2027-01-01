import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { packTarGz } = require('../src/main/tarGz');
const {
  BOOTSTRAP_SCHEMA,
  UPDATE_MANIFEST_FILE,
  buildRuntimeManifest,
  collectBuiltinAssetFiles,
  computeFileEntriesHash,
  walkFiles,
} = require('../src/main/runtimeManifest');

const rootDir = path.resolve(import.meta.dirname, '..');
const outDir = path.resolve(process.argv[2] || path.join(rootDir, 'dist'));

function collectAppEntries(repoRoot) {
  const entries = [];
  for (const rel of [
    'package.json',
    'CHANGELOG.md',
    'scripts/releaseNotes.js',
    'node_modules/pixi.js/dist/pixi.min.js',
    'node_modules/pixi.js/LICENSE',
    'node_modules/pixi-spine/dist/pixi-spine.js',
    'node_modules/pixi-spine/SPINE-LICENSE',
  ]) {
    const filePath = path.join(repoRoot, rel);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing required incremental app file: ${rel}`);
    }
    entries.push({ relPath: rel, filePath });
  }
  const srcRoot = path.join(repoRoot, 'src');
  for (const file of walkFiles(srcRoot)) {
    entries.push({ relPath: 'src/' + file.relPath, filePath: file.filePath });
  }
  return entries;
}

export function buildIncrementalArtifacts({ repoRoot = rootDir, outputDir = outDir } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8'));
  const assetsDir = path.join(repoRoot, 'assets');
  const runtime = buildRuntimeManifest({ pkg, lock, assetsDir, mainDir: path.join(repoRoot, 'src', 'main') });

  const appFile = `ArkMates-app-${pkg.version}.tar.gz`;
  const assetsFile = `ArkMates-assets-${pkg.version}.tar.gz`;

  fs.mkdirSync(outputDir, { recursive: true });
  const appEntries = collectAppEntries(repoRoot);
  const appPack = packTarGz(appEntries, path.join(outputDir, appFile));
  const assetsPack = packTarGz(collectBuiltinAssetFiles(assetsDir), path.join(outputDir, assetsFile));

  const manifest = {
    schema: BOOTSTRAP_SCHEMA,
    version: pkg.version,
    runtimeHash: runtime.runtimeHash,
    app: {
      hash: computeFileEntriesHash(appEntries, { normalizeText: false }),
      file: appFile,
      size: appPack.size,
      sha256: appPack.sha256,
    },
    assets: {
      hash: runtime.assetsHash,
      file: assetsFile,
      size: assetsPack.size,
      sha256: assetsPack.sha256,
    },
  };

  fs.writeFileSync(
    path.join(outputDir, UPDATE_MANIFEST_FILE),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );
  return manifest;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
    path.resolve(process.argv[1] || '') === path.resolve(import.meta.filename)) {
  const manifest = buildIncrementalArtifacts();
  console.log(
    `Built incremental update artifacts for v${manifest.version}: ` +
    `${manifest.app.file} (${(manifest.app.size / 1024).toFixed(1)} KiB), ` +
    `${manifest.assets.file} (${(manifest.assets.size / 1024 / 1024).toFixed(2)} MiB)`
  );
}
