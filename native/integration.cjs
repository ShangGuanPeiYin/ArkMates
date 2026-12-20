// Run the real app with fresh data, hidden windows and no external services.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {fixtures}=require('./smoke.cjs');
const [root,mode='native',count='1',scenario='features']=process.argv.slice(2);
if(!['native','original'].includes(mode) || !['1','4','12'].includes(count) ||
   !['features','chat','idle','move','travel','deploy','recover'].includes(scenario)) throw Error('Invalid integration case');
const audio=process.env.ARK_TEST_AUDIO==='1';
const packaged=require('./package-test.cjs')();
const dir=fs.mkdtempSync(path.resolve('out/integration-'));
const models=fixtures(root,'distinct').slice(0,+count);
const pets=models.map((file,i)=>({id:'test_'+i,operatorId:path.basename(path.dirname(file)),
  visible:true,scale:.75,windowX:25+(i%6)*255,windowY:80+Math.floor(i/6)*440,
  walk:{enabled:false,snapToGround:false}}));
let assets=path.resolve(root);
if(audio || scenario==='features' || scenario==='chat' || scenario==='deploy' || scenario==='recover') {
  assets=path.join(dir,'ark-models');
  fs.mkdirSync(assets);
  fs.copyFileSync(path.join(root,'models_data.json'),path.join(assets,'models_data.json'));
  const cases=[...fixtures(root,'distinct'),path.join(root,'models_enemies','1011_wizard','enemy_1011_wizard.atlas')];
  for(const model of cases) {
    const from=path.dirname(model);
    fs.cpSync(from,path.join(assets,path.relative(root,from)),{recursive:true});
  }
}
const cfg={pets,activePetId:pets[0].id,arkPetsRoot:assets,
  soundEnabled:audio,approvalSpeech:false,openSettingsOnStart:false,hideOnFullscreen:false,reminders:{waterEnabled:false},
  ai:{chatEnabled:['features','chat'].includes(scenario),doubleClickChat:true,loreEnabled:false,autoMemory:false},dndWhenFocused:false};
fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify(cfg));
fs.writeFileSync(path.join(dir,'.arkmates-integration-test'),'');
const args=['--user-data-dir='+dir,'--disable-background-networking','--disable-component-update',
  '--disable-sync','--mute-audio',...(packaged?[]:['.']), '--integration-test'];
if(packaged && mode==='original') args.push('--integration-reference');
if(!packaged && mode==='native') args.push('--native-engine');
console.log(dir);
fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify({mode,scenario,args,cfg,packaged},null,2));
const result=spawnSync(packaged?.exe || require('electron'),args,{encoding:'utf8',windowsHide:true,timeout:100000,
  env:{...process.env,...(packaged?{ARK_TEST_PACKAGE:packaged.exe}:{}),ARK_TEST_PROFILE:dir,ARK_TEST_CASE:scenario}});
fs.writeFileSync(path.join(dir,'app.log'),result.stdout+'\n'+result.stderr);
console.log(result.stdout.slice(-1200),result.stderr.slice(-1800));
if(result.status!==0||!fs.existsSync(path.join(dir,'integration.json'))) throw Error(result.error||'Integration failed');
