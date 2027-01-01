const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const configPath = path.join(repoRoot, 'installer', 'installer-config.json');
const macScriptPath = path.join(repoRoot, 'installer', 'macos', 'install.sh');
const macCommandPath = path.join(repoRoot, 'installer', 'macos', 'ArkMates-Online-Install.command');
const winBuildScript = path.join(repoRoot, 'installer', 'windows', 'build.ps1');

test('installer-config.json matches schema and uses trusted HTTPS mirror templates', () => {
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  assert.equal(cfg.schema, 1);
  assert.equal(cfg.repo, 'ShangGuanPeiYin/ArkMates');
  assert.match(cfg.website, /^https:\/\//);
  assert.ok(Array.isArray(cfg.mirrors) && cfg.mirrors.length >= 2);
  const ids = new Set();
  for (const m of cfg.mirrors) {
    assert.ok(typeof m.id === 'string' && m.id.length > 0);
    assert.ok(!ids.has(m.id), `duplicate mirror id: ${m.id}`);
    ids.add(m.id);
    assert.ok(typeof m.name === 'string' && m.name.length > 0);
    assert.match(m.releaseBase, /^https:\/\/.+\{version\}\/$/);
  }
  assert.ok(cfg.mirrors.some(m => m.id === 'github'), 'must include direct GitHub fallback mirror');
});

test('macOS unified installer scripts cover arm64 + x64, Bash 3.2 safety, SHA-256 fail-closed and atomic swap', () => {
  const sh = fs.readFileSync(macScriptPath, 'utf8');
  assert.ok(!sh.includes('\r\n'), 'install.sh must use LF line endings');
  assert.match(sh, /arm64\)\s+ARCH="arm64"/);
  assert.match(sh, /x86_64\)\s+ARCH="x64"/);
  assert.match(sh, /codesign --verify --deep --strict/);
  assert.match(sh, /CFBundleIdentifier/);
  assert.match(sh, /com\.shangguanpeiyin\.arkmates/);
  assert.match(sh, /--continue-at -/);
  assert.match(sh, /rc -eq 33/);
  assert.match(sh, /unzip -tq/);
  assert.match(sh, /function run\(argv\)/);
  assert.match(sh, /runtime-manifest\.json/);

  const cmd = fs.readFileSync(macCommandPath, 'utf8');
  assert.ok(!cmd.includes('\r\n'), 'ArkMates-Online-Install.command must use LF line endings');
  assert.match(cmd, /fromfuture\.top\/arkmates\/install\.sh/);
  // Must use Bash 3.2 safe zero-argument expansion under set -u.
  assert.match(cmd, /\$\{1\+"\$@"\}/);
  assert.doesNotMatch(cmd, /-- "\$@"/);
});

test('Windows C# online installer compiles to a small native EXE and passes full security, probe, resume & SHA-512 e2e tests', {
  skip: process.platform !== 'win32',
}, async t => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-online-build-'));
  t.after(() => fs.rmSync(tmpOut, { recursive: true, force: true }));

  execFileSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', winBuildScript, '-OutDir', tmpOut,
  ], { stdio: 'pipe' });

  const exePath = path.join(tmpOut, 'ArkMates-Online-Setup.exe');
  assert.ok(fs.existsSync(exePath), 'ArkMates-Online-Setup.exe was not built');
  const sizeBytes = fs.statSync(exePath).size;
  assert.ok(sizeBytes > 10 * 1024 && sizeBytes < 512 * 1024, `expected lightweight EXE (< 512 KiB), got ${sizeBytes} bytes`);

  const payload = crypto.randomBytes(192 * 1024);
  const sha512 = crypto.createHash('sha512').update(payload).digest('base64');
  const evilSha512 = crypto.createHash('sha512').update('evil-payload').digest('base64');
  const makeYml = hash => [
    'version: 2.1.0',
    'files:',
    '  - url: ArkMates-Setup-2.1.0.exe',
    `    sha512: ${hash}`,
    `    size: ${payload.length}`,
    'path: ArkMates-Setup-2.1.0.exe',
    `sha512: ${hash}`,
  ].join('\n') + '\n';
  const latestYml = makeYml(sha512);
  const evilYml = makeYml(evilSha512);

  let htmlHits = 0;
  let mirror1Hits = 0;
  let mirror2RangeHits = 0;
  let noRangeHits = 0;
  const openStallSockets = new Set();

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/installer-config.json') {
      const addr = server.address();
      const base = `http://127.0.0.1:${addr.port}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        schema: 1,
        repo: 'ShangGuanPeiYin/ArkMates',
        mirrors: [
          { id: 'html', name: 'HTML Error Mirror', releaseBase: `${base}/html/v{version}/` },
          { id: 'stall', name: 'Stalled Mirror', releaseBase: `${base}/stall/v{version}/` },
          { id: 'm1', name: 'Mock Mirror 1', releaseBase: `${base}/m1/v{version}/` },
          { id: 'm2', name: 'Mock Mirror 2', releaseBase: `${base}/m2/v{version}/` },
          { id: 'norange', name: 'No-Range Mirror', releaseBase: `${base}/norange/v{version}/` },
        ],
      }));
      return;
    }
    if (url === '/releases/latest') {
      res.writeHead(302, { Location: 'https://github.com/ShangGuanPeiYin/ArkMates/releases/tag/v2.1.0' });
      res.end();
      return;
    }
    if (url === '/m1/v2.1.0/latest.yml' || url === '/m2/v2.1.0/latest.yml') {
      res.writeHead(200, { 'Content-Type': 'text/yaml' });
      res.end(latestYml);
      return;
    }
    if (url === '/evil/v2.1.0/latest.yml') {
      res.writeHead(200, { 'Content-Type': 'text/yaml' });
      res.end(evilYml);
      return;
    }
    if (url === '/html/v2.1.0/latest.yml' || url === '/html/v2.1.0/ArkMates-Setup-2.1.0.exe') {
      htmlHits++;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body>502 Bad Gateway</body></html>');
      return;
    }
    if (url === '/stall/v2.1.0/latest.yml') {
      res.writeHead(503);
      res.end();
      return;
    }
    if (url === '/stall/v2.1.0/ArkMates-Setup-2.1.0.exe') {
      // Send 206 headers then intentionally stall forever to verify .NET 4.8 read abort works.
      openStallSockets.add(res.socket);
      res.socket.once('close', () => openStallSockets.delete(res.socket));
      res.writeHead(206, {
        'Content-Range': `bytes 0-65535/${payload.length}`,
        'Content-Length': '65536',
      });
      res.flushHeaders();
      return;
    }
    if (url === '/m1/v2.1.0/ArkMates-Setup-2.1.0.exe') {
      const range = req.headers.range;
      if (range === 'bytes=0-65535') {
        const chunk = payload.subarray(0, 65536);
        res.writeHead(206, {
          'Content-Range': `bytes 0-65535/${payload.length}`,
          'Content-Length': String(chunk.length),
        });
        res.end(chunk);
        return;
      }
      mirror1Hits++;
      const half = Math.floor(payload.length / 2);
      res.writeHead(200, { 'Content-Length': String(payload.length) });
      res.write(payload.subarray(0, half), () => {
        setTimeout(() => res.destroy(), 20);
      });
      return;
    }
    if (url === '/m2/v2.1.0/ArkMates-Setup-2.1.0.exe') {
      const range = req.headers.range;
      if (range && /^bytes=(\d+)-(\d*)$/.test(range)) {
        const m = range.match(/^bytes=(\d+)-(\d*)$/);
        const start = Number(m[1]);
        const end = m[2] ? Math.min(payload.length - 1, Number(m[2])) : payload.length - 1;
        if (start > 0) mirror2RangeHits++;
        const slice = payload.subarray(start, end + 1);
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${payload.length}`,
          'Content-Length': String(slice.length),
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, { 'Content-Length': String(payload.length) });
      res.end(payload);
      return;
    }
    if (url === '/norange/v2.1.0/ArkMates-Setup-2.1.0.exe') {
      noRangeHits++;
      // Intentionally ignore Range header and return full 200 OK.
      res.writeHead(200, { 'Content-Length': String(payload.length) });
      res.end(payload);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const sock of openStallSockets) sock.destroy();
    await new Promise(resolve => server.close(resolve));
  });

  const port = server.address().port;
  const output = await new Promise((resolve, reject) => {
    execFile(exePath, ['--self-test', `http://127.0.0.1:${port}`], { encoding: 'utf8', timeout: 25000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${err.message}\n${stderr}`));
      else resolve(stdout);
    });
  });
  assert.match(output, /SELF_TEST_OK/);
  assert.ok(htmlHits >= 1, 'expected HTML mirror to be rejected');
  assert.ok(mirror1Hits >= 1, 'expected mirror 1 to be attempted first');
  assert.ok(mirror2RangeHits >= 1, 'expected mirror 2 to resume via HTTP 206 Range');
  assert.ok(noRangeHits >= 1, 'expected no-range mirror fallback to be exercised');
});
