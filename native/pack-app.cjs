// Offline, local Windows directory + ZIP. Never run the project's installer,
// sign, publish, inherit a release feed or write to the standard dist folder.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const asar=require('@electron/asar');
const pkg=require('../package.json');
assert.equal(process.platform,'win32');
assert.equal(process.arch,'x64');
assert.equal(process.cwd(),path.resolve(__dirname,'..'));
const output=fs.mkdtempSync(path.resolve('out/experiment-'));
console.log(output);
const temp=path.join(output,'temp');
fs.mkdirSync(temp);
Object.assign(process.env,{TEMP:temp,TMP:temp,npm_config_offline:'true',CSC_IDENTITY_AUTO_DISCOVERY:'false'});
const {build,Platform,Arch}=require('electron-builder');
const productName='ArkMates Native Experimental';
const source=path.resolve('out/native/ArkMatesNative.exe');
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const resourceFiles=[
  ...pkg.build.extraResources,
  {from:source,to:'ArkMatesNative.exe'},
  {from:'LICENSE',to:'licenses/ArkMates.txt'},
  {from:'node_modules/pixi-spine/SPINE-LICENSE',to:'licenses/SPINE-LICENSE'},
  {from:'node_modules/pixi.js/LICENSE',to:'licenses/Pixi.txt'},
  {from:'native/EXPERIMENT.txt',to:'EXPERIMENT.txt'},
];
const write=(name,data)=>fs.writeFileSync(path.join(output,name),data);
const zip=path.join(output,'ArkMates-Native-Experimental-'+pkg.version+'-win-x64.zip');
const extracted=path.join(output,'verified');
async function pack(){
  const native=sha(source);
  write('THIRD-PARTY.txt',require('./notices.cjs').text);
  resourceFiles.push({from:path.join(output,'THIRD-PARTY.txt'),to:'licenses/THIRD-PARTY.txt'});
  await build({publish:'never',targets:Platform.WINDOWS.createTarget(['dir'],Arch.x64),config:{
    extends:null,appId:'com.shangguanpeiyin.arkmates.nativeexperimental',productName,
    directories:{output},publish:null,npmRebuild:false,
    electronVersion:require('electron/package.json').version,electronDist:path.resolve('node_modules/electron/dist'),
    electronLanguages:pkg.build.electronLanguages,
    extraMetadata:{name:'arkmates-native-experimental',productName,main:'native/experimental.cjs'},
    files:[...pkg.build.files,'native/experimental.cjs','native/ticker.cjs'],
    extraResources:resourceFiles,
    asarUnpack:['native/ticker.cjs','node_modules/koffi/**','node_modules/@koromix/**'],
    afterPack:pkg.build.afterPack,
    win:{target:'dir',publish:null,signAndEditExecutable:false,executableName:productName},
  }});
  const stage=path.join(output,'win-unpacked');
  const archive=path.join(stage,'resources/app.asar');
  const meta=JSON.parse(asar.extractFile(archive,'package.json'));
  assert.equal(meta.main,'native/experimental.cjs');
  assert.equal(meta.version,pkg.version);
  assert.equal(meta.productName,productName);
  assert(!fs.existsSync(path.join(stage,'resources/app-update.yml')));
  for(const file of ['pixi.js/dist/pixi.min.js','pixi-spine/dist/pixi-spine.js']){
    const key=path.join('node_modules',file);
    assert(asar.extractFile(archive,key).equals(fs.readFileSync(key)),file);
  }
  fs.copyFileSync('native/EXPERIMENT.txt',path.join(stage,'README.txt'));
  const files=dir=>fs.readdirSync(dir,{recursive:true}).filter(f=>fs.statSync(path.join(dir,f)).isFile()).sort();
  const entries=files(stage);
  const hashes=Object.fromEntries(entries.map(file=>[file,sha(path.join(stage,file))]));
  assert.equal(hashes[path.join('resources','ArkMatesNative.exe')],native);
  assert(hashes[productName+'.exe']);
  assert(hashes[path.join('resources','app.asar.unpacked','native','ticker.cjs')]);
  const ps=[
    '$ErrorActionPreference="Stop"',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '[IO.Compression.ZipFile]::CreateFromDirectory($env:ARK_STAGE,$env:ARK_ZIP)',
    '[IO.Compression.ZipFile]::ExtractToDirectory($env:ARK_ZIP,$env:ARK_VERIFY)',
  ].join(';');
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{windowsHide:true,
    env:{...process.env,ARK_STAGE:stage,ARK_ZIP:zip,ARK_VERIFY:extracted}});
  assert.deepEqual(files(extracted),entries);
  for(const file of entries) assert.equal(sha(path.join(extracted,file)),hashes[file],file);
  const result={exe:path.join(extracted,productName+'.exe'),version:meta.version,zip,
    bytes:fs.statSync(zip).size,unpacked:entries.reduce((n,f)=>n+fs.statSync(path.join(stage,f)).size,0),
    sha256:sha(zip),native,files:entries.length};
  write('manifest.json',JSON.stringify({...result,hashes},null,2));
  write(path.basename(zip)+'.sha256',result.sha256+'  '+path.basename(zip)+'\n');
  console.log(JSON.stringify(result,null,2));
}
pack().catch(err=>{console.error(err);process.exitCode=1;});
