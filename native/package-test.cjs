// Restrict the test runner to this checkout's freshly extracted experiment.
// In particular never spawn a normal ArkMates.exe or a directory from PATH.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const sha=file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
module.exports=function testPackage() {
  if (!process.env.ARK_TEST_PACKAGE) return null;
  const exe=fs.realpathSync.native(process.env.ARK_TEST_PACKAGE);
  const dir=path.dirname(exe);
  const build=path.dirname(dir);
  assert.equal(path.dirname(build),fs.realpathSync.native(path.resolve(__dirname,'../out')));
  assert.match(path.basename(build),/^experiment-[\w-]+$/);
  assert.equal(path.basename(dir),'verified');
  assert.equal(path.basename(exe),'ArkMates Native Experimental.exe');
  const meta=JSON.parse(fs.readFileSync(path.join(build,'manifest.json'),'utf8'));
  assert.equal(meta.exe,exe);
  const archive=path.join(dir,'resources/app.asar');
  const binary=path.join(dir,'resources/ArkMatesNative.exe');
  for (const file of [exe,binary,archive]) assert.equal(sha(file),meta.hashes[path.relative(dir,file)],file);
  assert.equal(sha(binary),meta.native);
  const asar=require('@electron/asar');
  assert.equal(JSON.parse(asar.extractFile(archive,'package.json')).main,'native/experimental.cjs');
  assert(asar.extractFile(archive,path.join('native','experimental.cjs')).equals(fs.readFileSync('native/experimental.cjs')));
  return {exe,binary,zip:meta.sha256,profile:'isolated'};
};
