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

const PNG = fs.readFileSync(path.join(__dirname, '../assets/icon.png'));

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

test('Ark-Models PMA fallback respects explicit page flags, unknown sources and reloads', t => {
  const dir = makeTempDir('ark-pma-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const catalog = new AssetCatalog(dir);
  const load = (date, producer = 'ArkUnpacker') => {
    fs.writeFileSync(path.join(dir, 'models_data.json'), JSON.stringify({
      ...MOCK_INDEX, arkPetsCompatibility: [2, 2, 0],
      gameDataVersionDescription: 'Producer: ' + producer + ' 5\nDate: ' + date,
    }));
    catalog.load();
    return catalog.defaultPma;
  };
  const raw = '\r\na#1.png\r\nsize: 16,16\r\nface\r\n  xy: 0,0\r\n\r\nb.png\r\nsize: 8,8\r\npma: false\r\nbody\r\n\r\nc.png\r\npma: true\r\nhat';
  assert.equal(rewriteAtlasTextureUrls(raw, load('2026-12-04')),
    raw.replace('a#1.png', 'a%231.png\r\npma: true'));
  assert.equal(load('2024-01-01'), false);
  assert.equal(load('2026-12-04', 'Other'), false);
  assert.equal(rewriteAtlasTextureUrls(raw), raw.replace('#', '%23'));
  assert.equal(rewriteAtlasTextureUrls('a.png\nsize: 1,1\n\nb.png\nsize: 2,2', true),
    'a.png\npma: true\nsize: 1,1\n\nb.png\npma: true\nsize: 2,2');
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
  fs.writeFileSync(path.join(amiyaDir, 'build_char_002_amiya.png'), PNG);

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
      res.end(req.url.endsWith('.png') ? PNG : `MOCK_BINARY:${req.url}`);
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
  const fetch = t.mock.method(global, 'fetch', async url => new Response(url.endsWith('.png') ? PNG : 'fixture'));

  await assert.rejects(downloadOperatorAssets(entry, dir, {
    signal: controller.signal,
    onProgress: p => {
      events.push(p);
      if (p.completed === 1) controller.abort();
    },
  }), /cancelled|abort/i);
  assert.deepEqual(events.filter(p => !p.receivedBytes).map(p => p.completed), [0, 1]);
  assert.ok(events.every(p => p.total === 3 && p.currentName === entry.name));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(catalog.refreshEntryStatus(entry.id), false);

  await downloadOperatorAssets(entry, dir);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(catalog.refreshEntryStatus(entry.id), true);
});

function tempAssets(t) {
  const dir = makeTempDir('arkmates-素材-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const custom = { mirror: 'custom', customBaseUrl: 'https://mirror.example.com' };

test('slow third file keeps its connection while bytes arrive and reports partial progress', async t => {
  const root = tempAssets(t);
  const events = [];
  const entry = { id: 'slow', allFiles: ['a.atlas', 'a.skel', 'a.png'] };
  let requests = 0;
  await downloadOperatorAssets(entry, root, {
    timeoutMs: 300,
    onProgress: p => events.push(p),
    fetchImpl: async url => {
      requests++;
      if (!url.endsWith('.png')) return new Response('decoded', { headers: {
        'content-length': '3', 'content-encoding': 'br',
      } });
      let offset = 0;
      return new Response(new ReadableStream({
        async pull(controller) {
          await new Promise(resolve => setTimeout(resolve, 60));
          controller.enqueue(PNG.subarray(offset, offset += 4096));
          if (offset >= PNG.length) controller.close();
        },
      }), { headers: { 'content-length': String(PNG.length) } });
    },
  });
  assert.equal(requests, 3);
  assert.ok(events.some(p => p.completed === 2 && p.total === 3 && p.fileName === 'a.png' &&
    p.receivedBytes > 0 && p.receivedBytes < p.totalBytes));
  assert.deepEqual(fs.readFileSync(path.join(root, 'models/slow/a.png')), PNG);
});

test('stalled reader, bad length and truncated PNG rotate routes and repair only the broken file in a batch', async t => {
  const root = tempAssets(t);
  const dir = path.join(root, 'models_enemies', 'unit#2');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.png'), PNG);
  fs.writeFileSync(path.join(dir, 'b.png'), PNG.subarray(0, -1));
  const hosts = [];
  const events = [];
  let cancelled = false;
  const result = await downloadOperatorBatch([{ id: 'unit#2', type: 'Enemy', allFiles: ['a.png', 'b.png'] }], root, {
    timeoutMs: 80,
    onProgress: p => events.push(p),
    fetchImpl: async url => {
      assert.match(url, /models_enemies\/unit%232\/b\.png$/);
      hosts.push(new URL(url).host);
      if (hosts.length === 1) return new Response(new ReadableStream({
        start(c) { c.enqueue(PNG.subarray(0, 8)); },
        cancel() { cancelled = true; },
      }));
      if (hosts.length === 2) return new Response(PNG, { headers: { 'content-length': String(PNG.length + 1) } });
      if (hosts.length === 3) return new Response(PNG.subarray(0, -12));
      return new Response(PNG);
    },
  });
  assert.ok(cancelled);
  assert.deepEqual(hosts, ['cdn.jsdelivr.net', 'raw.githubusercontent.com', 'fastly.jsdelivr.net', 'gcore.jsdelivr.net']);
  assert.ok(events.some(p => p.switched && p.fileName === 'b.png' && p.completed === 0 && p.total === 1));
  assert.equal(result.succeeded, 1);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'b.png')), PNG);
});

test('cancel during a partial body stops the reader without another request or partial file', async t => {
  const root = tempAssets(t);
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(downloadOperatorAssets({ id: 'cancel', allFiles: ['a.png'] }, root, {
    signal: controller.signal,
    fetchImpl: async () => {
      calls++;
      return new Response(new ReadableStream({ start(c) { c.enqueue(PNG.subarray(0, 8)); } }));
    },
    onProgress: p => { if (p.receivedBytes) controller.abort(); },
  }), /abort/i);
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(path.join(root, 'models/cancel/a.png')), false);
});

test('unresponsive fetch cannot block fallback and custom mirror errors identify the file', async t => {
  const root = tempAssets(t);
  const entry = { id: 'stall', allFiles: ['a #1.png'] };
  let calls = 0;
  await downloadOperatorAssets(entry, root, {
    timeoutMs: 50,
    fetchImpl: () => ++calls === 1 ? new Promise(() => {}) : Promise.resolve(new Response(PNG)),
  });
  assert.equal(calls, 2);
  await assert.rejects(downloadOperatorAssets(entry, root, {
    ...custom, force: true, fetchImpl: async () => new Response(PNG.subarray(0, 8)),
  }), /a #1\.png 下载失败：mirror.example.com.*不完整/);
  assert.deepEqual(fs.readFileSync(path.join(root, 'models/stall/a #1.png')), PNG);
});

test('injected fetch retries 503 then falls back in either direction', async t => {
  const root = tempAssets(t);
  for (const [mirror, alternate] of [['jsdelivr', 'github'], ['github', 'jsdelivr']]) {
    const urls = [];
    const result = await downloadCatalogIndex(root, {
      mirror,
      fetchImpl: async (url, opts) => {
        urls.push(url);
        assert.ok(opts.signal);
        if (url.startsWith(resolveBaseUrl(mirror))) return new Response(null, { status: 503 });
        return Response.json(MOCK_INDEX);
      },
    });
    assert.equal(result.baseUrl, resolveBaseUrl(alternate));
    assert.deepEqual(urls, [mirror, mirror, alternate].map(m => resolveBaseUrl(m) + '/models_data.json'));
  }
});

test('invalid custom mirrors never send a request', async t => {
  const root = tempAssets(t);
  let calls = 0;
  for (const customBaseUrl of ['', '  ', 'not a URL', 'ftp://mirror.example.com', 'file:///tmp']) {
    await assert.rejects(downloadCatalogIndex(root, {
      mirror: 'custom', customBaseUrl, fetchImpl: async () => { calls++; },
    }), /自定义镜像/);
  }
  assert.equal(calls, 0);
});

test('invalid indexes do not overwrite the last usable catalog', async t => {
  const root = tempAssets(t);
  const dest = path.join(root, 'models_data.json');
  fs.writeFileSync(dest, JSON.stringify(MOCK_INDEX));
  for (const data of [{}, [], null, { fake: {} }, { '../bad': MOCK_INDEX.data['002_amiya'] }]) {
    await assert.rejects(downloadCatalogIndex(root, { ...custom, fetchImpl: async () => Response.json({ data }) }));
    assert.deepEqual(JSON.parse(fs.readFileSync(dest)), MOCK_INDEX);
  }
});

test('empty, HTML, invalid PNG and blank atlas responses cannot replace cached assets', async t => {
  const root = tempAssets(t);
  const dir = path.join(root, 'models', 'test');
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, body, type, reason] of [
    ['a.skel', '', '', /为空/],
    ['a.skel', 'error', 'text/html; charset=utf-8', /HTML/],
    ['a.skel', ' \n<!DOCTYPE html>', '', /HTML/],
    ['a.atlas', '\uFEFF<HTML lang="zh">', '', /HTML/],
    ['a.png', 'not a PNG', '', /PNG/],
    ['a.atlas', ' \n\t', '', /图集/],
  ]) {
    const dest = path.join(dir, file);
    fs.writeFileSync(dest, 'original');
    await assert.rejects(downloadOperatorAssets({ id: 'test', allFiles: [file] }, root, {
      ...custom, force: true, fetchImpl: async () => new Response(body, { headers: { 'Content-Type': type } }),
    }), reason);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'original');
  }
});

test('cached zero bytes, HTML and bad PNG are repaired even with a stale downloaded flag', async t => {
  const root = tempAssets(t);
  fs.writeFileSync(path.join(root, 'models_data.json'), JSON.stringify(MOCK_INDEX));
  const catalog = new AssetCatalog(root);
  const entry = catalog.getEntry('002_amiya');
  fs.mkdirSync(entry.modelDir, { recursive: true });
  fs.writeFileSync(entry.pngPath, PNG);
  fs.writeFileSync(entry.atlasPath, 'atlas');
  fs.writeFileSync(entry.skelPath, '');
  assert.equal(catalog.refreshEntryStatus(entry.id), false);
  fs.writeFileSync(entry.atlasPath, '<html>');
  fs.writeFileSync(entry.pngPath, 'bad');
  entry.downloaded = true;
  let calls = 0;
  const result = await downloadOperatorBatch([entry], root, {
    ...custom, fetchImpl: async url => {
      calls++;
      return new Response(url.endsWith('.png') ? PNG : 'fixture');
    },
  });
  assert.equal(calls, 3);
  assert.equal(result.succeeded, 1);
  assert.equal(catalog.refreshEntryStatus(entry.id), true);
});

test('all failed batches report HTTP error, partial success retains counts and reason', async t => {
  const root = tempAssets(t);
  const entries = ['one', 'two'].map(id => ({ id, allFiles: ['a.skel'] }));
  for (const partial of [false, true]) {
    const events = [];
    const result = await downloadOperatorBatch(entries, root, {
      ...custom,
      fetchImpl: async url => partial && url.includes('/one/') ?
        new Response('ok') : new Response(null, { status: 403 }),
      onProgress: event => events.push(event),
    });
    assert.equal(result.phase, partial ? 'done' : 'failed');
    assert.equal(result.succeeded, partial ? 1 : 0);
    assert.equal(result.failed, partial ? 1 : 2);
    assert.equal(result.completed, 2);
    assert.match(result.errorSummary, /HTTP 403/);
    assert.equal(events.at(-1).errorSummary, result.errorSummary);
    assert.equal(events.at(-1).phase, result.phase);
  }
});

test('timeout retries once, user cancellation interrupts backoff without switching source', async t => {
  const root = tempAssets(t);
  let calls = 0;
  await assert.rejects(downloadCatalogIndex(root, {
    ...custom, timeoutMs: 10,
    fetchImpl: (_, { signal }) => new Promise((resolve, reject) => {
      calls++;
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  }), /超时/);
  assert.equal(calls, 2);
  const controller = new AbortController();
  calls = 0;
  await assert.rejects(downloadCatalogIndex(root, {
    signal: controller.signal,
    fetchImpl: async () => {
      calls++;
      setImmediate(() => controller.abort());
      throw new Error('connection reset');
    },
  }), /abort/i);
  assert.equal(calls, 1);
});

test('sibling with shared path prefix is rejected and failed rename leaves no temp file', async t => {
  const root = tempAssets(t);
  const options = { ...custom, fetchImpl: async () => new Response('data') };
  await assert.rejects(downloadOperatorAssets({
    id: 'x', subDir: '../cache-other', allFiles: ['a.skel'],
  }, path.join(root, 'cache'), options), /escapes/);
  const modelDir = path.join(root, 'models', 'x');
  fs.mkdirSync(path.join(modelDir, 'a.skel'), { recursive: true });
  await assert.rejects(downloadOperatorAssets({ id: 'x', allFiles: ['a.skel'] }, root, options));
  assert.deepEqual(fs.readdirSync(modelDir), ['a.skel']);
});

test('permission failure is reported without retrying the network or leaving staging files', async t => {
  const root = tempAssets(t);
  let requests = 0;
  const rename = t.mock.method(fs, 'renameSync', () => {
    throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
  });
  const result = await downloadOperatorBatch([{ id: 'x', allFiles: ['a.skel'] }], root, {
    fetchImpl: async () => { requests++; return new Response('fixture'); },
  });
  rename.mock.restore();
  assert.equal(result.phase, 'failed');
  assert.match(result.errorSummary, /EACCES/);
  assert.equal(requests, 1);
  assert.deepEqual(fs.readdirSync(path.join(root, 'models', 'x')), []);
});

test('an HTML page on the primary mirror triggers asset fallback and reuses the working mirror', async t => {
  const root = tempAssets(t);
  const urls = [];
  await downloadOperatorAssets({ id: 'skin #1', allFiles: ['a.atlas', 'a.skel'] }, root, {
    fetchImpl: async url => {
      urls.push(url);
      return new Response(urls.length === 1 ? '<html>' : 'fixture');
    },
  });
  assert.deepEqual(urls, [
    resolveBaseUrl('jsdelivr') + '/models/skin%20%231/a.atlas',
    resolveBaseUrl('github') + '/models/skin%20%231/a.atlas',
    resolveBaseUrl('github') + '/models/skin%20%231/a.skel',
  ]);
});

test('model 404 retries lowercase basename on same mirror, keeps indexed names and skips on resume', async t => {
  const root = tempAssets(t);
  const entry = { id: 'Skin#2', allFiles: ['Build_Char#2.atlas', 'Build_Char#2.skel', 'Build_Char#2.png'] };
  const calls = [];
  const options = { ...custom, fetchImpl: async url => {
    calls.push(url);
    if (url.includes('Build_')) return new Response('', { status: 404 });
    return new Response(url.endsWith('.png') ? PNG : 'model');
  } };
  const result = await downloadOperatorBatch([entry], root, options);
  assert.equal(result.succeeded, 1);
  const dir = path.join(root, 'models', entry.id);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...entry.allFiles].sort());
  assert.equal((await downloadOperatorBatch([entry], root, options)).skipped, 1);
  assert.deepEqual(calls, entry.allFiles.flatMap(f => [f, f.toLowerCase()])
    .map(f => custom.customBaseUrl + '/models/Skin%232/' + encodeURIComponent(f)));
});

test('case fallback is limited to 404 and validates content before replacing cache', async t => {
  const root = tempAssets(t);
  const entry = { id: 'test', allFiles: ['Build.png'] };
  const calls = [];
  const request = status => downloadOperatorAssets(entry, root, { ...custom, force: true, fetchImpl: async url => {
    calls.push(url);
    return url.endsWith('Build.png') ? new Response(PNG, { status }) : new Response('bad');
  } });
  await request(200);
  await assert.rejects(request(403), /HTTP 403/);
  await assert.rejects(request(404), /PNG/);
  assert.deepEqual(calls.map(url => path.basename(url)), ['Build.png','Build.png','Build.png','build.png']);
  assert.deepEqual(fs.readFileSync(path.join(root, 'models/test/Build.png')), PNG);
});

test('offline lowercase model files are recognized and resolved, exact spelling wins', async t => {
  const root = tempAssets(t);
  const { localAssetPath } = require('../src/main/assetValidation');
  const dir = path.join(root, 'models', 'test');
  const lower = path.join(dir, 'build.png');
  assert.equal(localAssetPath(dir, 'Build.png', file => file === lower), lower);
  assert.equal(localAssetPath(dir, 'Build.png', () => true), path.join(dir, 'Build.png'));
  const assetList = { '.atlas': 'Build.atlas', '.png': 'Build.png', '.skel': 'Build.skel' };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(root, 'models_data.json'), JSON.stringify({ data: { test: { assetList } } }));
  for (const name of Object.values(assetList)) {
    fs.writeFileSync(path.join(dir, name.toLowerCase()), name.endsWith('.png') ? PNG : 'model');
  }
  const catalog = new AssetCatalog(root);
  const entry = catalog.getEntry('test');
  assert.ok(entry.downloaded);
  for (const name of entry.allFiles) assert.ok(fs.existsSync(resolveAssetFilePath(entry, name).targetPath));
  assert.ok((await downloadOperatorAssets(entry, root, { fetchImpl: async () => assert.fail() })).skipped);
});
