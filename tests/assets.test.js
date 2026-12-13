const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const {
  AssetCatalog,
  rewriteAtlasTextureUrls,
  detectSkeletonFormat,
  resolveVirtualSkeletonFile,
  resolveAssetFilePath,
} = require('../src/main/assetCatalog');
const {
  resolveBaseUrl,
  assertSafeRelativeFile,
  downloadCatalogIndex,
  downloadOperatorAssets,
  downloadOperatorBatch,
} = require('../src/main/assetDownloader');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const MOCK_INDEX = {
  storageDirectory: {
    Operator: 'models',
    Enemy: 'models_enemies',
  },
  gameDataVersionDescription: 'Test Mock v1',
  data: {
    '002_amiya': {
      assetId: 'build_char_002_amiya',
      type: 'Operator',
      name: '阿米娅',
      appellation: 'Amiya',
      skinGroupName: '默认服装',
      sortTags: ['Operator', 'Rarity_5'],
      assetList: {
        '.atlas': 'build_char_002_amiya.atlas',
        '.skel': 'build_char_002_amiya.skel',
        '.png': 'build_char_002_amiya.png',
      },
    },
    '003_kalts': {
      assetId: 'build_char_003_kalts',
      type: 'Operator',
      name: '凯尔希',
      appellation: 'Kaltsit',
      skinGroupName: '默认服装',
      sortTags: ['Operator', 'Rarity_6'],
      assetList: {
        '.atlas': 'build_char_003_kalts.atlas',
        '.skel': 'build_char_003_kalts.skel',
        '.png': ['build_char_003_kalts.png', 'build_char_003_kalts_2.png'],
      },
    },
  },
};

test('detectSkeletonFormat and resolveAssetFilePath handle extensionless Spine JSON and block traversal', () => {
  const dir = makeTempDir('arkmates-skel-');
  const modelDir = path.join(dir, 'models', '1028_texas2_epoque#36');
  fs.mkdirSync(modelDir, { recursive: true });
  const bareSkelPath = path.join(modelDir, 'build_char_1028_texas2_epoque#36');
  const binSkelPath = path.join(modelDir, 'build_char_1028_texas2.skel');
  fs.writeFileSync(bareSkelPath, '{"skeleton":{"spine":"3.8.99"}}', 'utf8');
  fs.writeFileSync(binSkelPath, Buffer.from([0x1c, 0x31, 0x50, 0x39, 0x36]));

  assert.equal(detectSkeletonFormat(bareSkelPath), 'json');
  assert.equal(detectSkeletonFormat(binSkelPath), 'skel');

  const virtualJson = resolveVirtualSkeletonFile('build_char_1028_texas2_epoque#36', bareSkelPath);
  assert.equal(virtualJson, 'build_char_1028_texas2_epoque#36.json');
  assert.equal(resolveVirtualSkeletonFile('build_char_1028_texas2.skel', binSkelPath), 'build_char_1028_texas2.skel');

  const assets = {
    modelDir,
    skelFile: 'build_char_1028_texas2_epoque#36',
    atlasFile: 'build_char_1028_texas2_epoque#36.atlas',
    skelPath: bareSkelPath,
  };
  const resolved = resolveAssetFilePath(assets, virtualJson);
  assert.equal(resolved.targetPath, path.resolve(bareSkelPath));
  assert.match(resolved.contentType, /application\/json/);

  const traversal = resolveAssetFilePath(assets, '../secret.json');
  assert.equal(traversal.forbidden, true);
});

test('rewriteAtlasTextureUrls encodes # and ? on Spine atlas image lines without touching region data', () => {
  const raw = '\nbuild_char_4064_mlynar_epoque#28.png\nsize: 892,892\nformat: RGBA8888\nB_L_Fins\n  rotate: false\n';
  const out = rewriteAtlasTextureUrls(raw);
  assert.ok(out.includes('\nbuild_char_4064_mlynar_epoque%2328.png\n'));
  assert.ok(out.includes('size: 892,892'));
  assert.ok(out.includes('B_L_Fins'));
});

test('resolveBaseUrl defaults to jsDelivr and supports github and custom', () => {
  assert.match(resolveBaseUrl(), /cdn\.jsdelivr\.net/);
  assert.match(resolveBaseUrl('jsdelivr'), /cdn\.jsdelivr\.net/);
  assert.match(resolveBaseUrl('github'), /raw\.githubusercontent\.com/);
  assert.equal(resolveBaseUrl('custom', 'https://mirror.example.com/Ark-Models/main///'), 'https://mirror.example.com/Ark-Models/main');
  assert.throws(() => assertSafeRelativeFile('../secret.txt'));
  assert.throws(() => assertSafeRelativeFile('sub/file.png'));
});

test('AssetCatalog indexes cloud-only and partial-local operators accurately', () => {
  const dir = makeTempDir('arkmates-cat-');
  fs.writeFileSync(path.join(dir, 'models_data.json'), JSON.stringify(MOCK_INDEX), 'utf8');

  const catalog = new AssetCatalog(dir);
  const meta0 = catalog.getCatalogMeta();
  assert.equal(meta0.hasIndex, true);
  assert.equal(meta0.totalCount, 2);
  assert.equal(meta0.downloadedCount, 0);
  assert.equal(catalog.getOperatorAssets('002_amiya'), null);

  // Materialize files for 002_amiya only
  const amiyaDir = path.join(dir, 'models', '002_amiya');
  fs.mkdirSync(amiyaDir, { recursive: true });
  fs.writeFileSync(path.join(amiyaDir, 'build_char_002_amiya.atlas'), 'atlas-data');
  fs.writeFileSync(path.join(amiyaDir, 'build_char_002_amiya.skel'), 'skel-data');
  fs.writeFileSync(path.join(amiyaDir, 'build_char_002_amiya.png'), 'png-data');

  assert.equal(catalog.refreshEntryStatus('002_amiya'), true);
  assert.equal(catalog.getCatalogMeta().downloadedCount, 1);

  const downloadedOnly = catalog.search('', 50, 'Downloaded');
  assert.equal(downloadedOnly.length, 1);
  assert.equal(downloadedOnly[0].id, '002_amiya');
  assert.equal(downloadedOnly[0].downloaded, true);

  const all = catalog.search('', 50, 'ALL');
  assert.equal(all.length, 2);
  assert.equal(all[0].id, '002_amiya');
  assert.equal(all[1].downloaded, false);
});

test('AssetDownloader syncs index, downloads single & batch operators, and skips cached files', async () => {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/models_data.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(MOCK_INDEX));
      return;
    }
    if (req.url.startsWith('/models/')) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(`MOCK_BINARY:${req.url}`);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const dir = makeTempDir('arkmates-dl-');
    const idxRes = await downloadCatalogIndex(dir, { mirror: 'custom', customBaseUrl: baseUrl });
    assert.equal(idxRes.count, 2);
    assert.equal(fs.existsSync(path.join(dir, 'models_data.json')), true);

    const catalog = new AssetCatalog(dir);
    assert.equal(catalog.getCatalogMeta().totalCount, 2);

    // Download one operator (with 2 png files)
    const kalts = catalog.getEntry('003_kalts');
    await downloadOperatorAssets(kalts, dir, { mirror: 'custom', customBaseUrl: baseUrl });
    assert.equal(catalog.refreshEntryStatus('003_kalts'), true);
    assert.equal(fs.existsSync(path.join(dir, 'models', '003_kalts', 'build_char_003_kalts_2.png')), true);

    // Batch download all: should skip 003_kalts and download 002_amiya
    const events = [];
    const batchRes = await downloadOperatorBatch(catalog.getAllEntries(), dir, {
      mirror: 'custom',
      customBaseUrl: baseUrl,
      onProgress: (p) => events.push(p),
    });
    assert.equal(batchRes.total, 2);
    assert.equal(batchRes.skipped, 1);
    assert.equal(batchRes.failed, 0);
    assert.equal(batchRes.cancelled, false);
    assert.equal(events.at(-1).phase, 'done');

    catalog.load();
    assert.equal(catalog.getCatalogMeta().downloadedCount, 2);
  } finally {
    server.close();
  }
});

test('single downloads report file progress and support cancellation and resume', async t => {
  const dir = makeTempDir('arkmates-single-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'models_data.json'), JSON.stringify(MOCK_INDEX));
  const catalog = new AssetCatalog(dir);
  const entry = catalog.getEntry('002_amiya');
  const controller = new AbortController();
  const events = [];
  const fetch = t.mock.method(global, 'fetch', async () => new Response('fixture'));

  await assert.rejects(downloadOperatorAssets(entry, dir, {
    signal: controller.signal,
    onProgress: p => {
      events.push(p);
      if (p.completed === 1) controller.abort();
    },
  }), /cancelled|abort/i);
  assert.deepEqual(events.map(p => p.completed), [0, 1]);
  assert.ok(events.every(p => p.total === 3 && p.currentName === entry.name));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(catalog.refreshEntryStatus(entry.id), false);

  await downloadOperatorAssets(entry, dir);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(catalog.refreshEntryStatus(entry.id), true);
});
