// Stage only explicit runtime files and build inputs. Never package models,
// runtime profiles, worktree logs or the original application's user data.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const stage=fs.mkdtempSync(path.resolve('out/portable-'));
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sum=[];
function put(name,data) {
  const dest=path.join(stage,name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,data);
  sum.push(sha(dest)+'  '+name);
}
function copy(src,name) {put(name,fs.readFileSync(src));}
copy(require('./smoke.cjs').binary,'ArkMatesNative.exe');
copy('LICENSE','LICENSE');
copy('node_modules/pixi-spine/SPINE-LICENSE','SPINE-LICENSE');
copy('native/PORTABLE.txt','README.txt');
const source=execFileSync('git',['ls-files','native'],{encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/);
for (const src of [...source,'src/renderer/resolveAnimations.js','package.json','package-lock.json','assets/icon.ico']) copy(src,'source/'+src);
put('THIRD-PARTY.txt',require('./notices.cjs').text);
put('SHA256SUMS.txt',sum.join('\n')+'\n');
const dest=path.resolve('dist/native-experiment');
fs.mkdirSync(dest,{recursive:true});
const archive=path.join(dest,'ArkMates-Native-Experimental-win-x64-'+sha(path.join(stage,'SHA256SUMS.txt')).slice(0,12)+'.zip');
const verified=fs.mkdtempSync(path.resolve('out/verify-'));
const ps=[
  'Add-Type -AssemblyName System.IO.Compression.FileSystem',
  '$ErrorActionPreference="Stop"',
  'if (!(Test-Path -LiteralPath $env:ARK_ZIP)) { [IO.Compression.ZipFile]::CreateFromDirectory($env:ARK_STAGE,$env:ARK_ZIP) }',
  '[IO.Compression.ZipFile]::ExtractToDirectory($env:ARK_ZIP,$env:ARK_VERIFY)',
].join(';');
execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{
  windowsHide:true,env:{...process.env,ARK_ZIP:archive,ARK_STAGE:stage,ARK_VERIFY:verified}});
const files=f=>fs.readdirSync(f,{recursive:true}).filter(p=>fs.statSync(path.join(f,p)).isFile()).sort();
assert.deepEqual(files(verified),files(stage));
for(const name of files(stage)) assert.equal(sha(path.join(verified,name)),sha(path.join(stage,name)),name);
fs.writeFileSync(archive+'.sha256',sha(archive)+'  '+path.basename(archive)+'\n');
console.log(JSON.stringify({archive,bytes:fs.statSync(archive).size,sha256:sha(archive),verified,
  files:files(stage).length,packages:require('./notices.cjs').count},null,2));
