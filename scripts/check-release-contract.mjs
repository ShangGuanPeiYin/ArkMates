import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = file => readFileSync(file, 'utf8');
const {version} = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
assert.match(version, /^2\.\d+\.\d+$/, 'Major version change requires explicit approval and policy migration');
assert.equal(lock.version, version);
assert.equal(lock.packages[''].version, version);
const readme = read('README.md');
assert.equal(readme.match(/\bv(\d+\.\d+\.\d+)\b/)?.[1], version);
assert.doesNotMatch(readme, /github\.com\/[^/]+\/ArkMates\/releases\/(?:download|latest)/i);
if (process.argv[2]) assert.equal(process.argv[2], 'v' + version, 'Tag must match package version');
const expected = [
  'ArkMates-Setup-$version.exe', 'ArkMates-$version-win-x64.zip',
  'ArkMates-app-$version.tar.gz', 'ArkMates-assets-$version.tar.gz', 'update-manifest.json',
  'ArkMates-$version-linux-amd64.deb','ArkMates-$version-linux-x86_64.AppImage',
  ...['arm64','x64'].flatMap(arch => ['dmg','zip'].map(ext => 'ArkMates-$version-mac-'+arch+'.'+ext))
];
const workflow = read('.github/workflows/release.yml');
for (const file of expected) assert.ok(workflow.includes('"'+file+'"'), 'Missing package definition: '+file);
console.log('Version, README, 8 platform packages and 3 incremental update definitions verified:', version);
