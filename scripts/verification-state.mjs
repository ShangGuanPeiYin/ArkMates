import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:16*1024*1024});
const pathspec=['src','tests','scripts','assets/furniture','package.json','package-lock.json','README.md','.github/workflows'];
const file=()=>git('rev-parse','--git-path','arkmates-verified.sha256').trim();
export function digest(){
  const paths=git('ls-files','-z','--cached','--others','--exclude-standard','--',...pathspec).split('\0').filter(Boolean).sort();
  const hash=createHash('sha256');
  for(const name of paths){
    hash.update(name+'\0');
    hash.update(existsSync(name)?createHash('sha256').update(readFileSync(name)).digest('hex'):'deleted');
  }
  return hash.digest('hex');
}
export function record(initial){
  if(initial!==digest())throw Error('Files changed during verification; rerun');
  writeFileSync(file(),initial);
}
if(process.argv.includes('--stop')){
  const event=JSON.parse(readFileSync(0,'utf8'));
  if(event.stop_hook_active || event.hook_event_name!=='Stop')process.exit(0);
  process.chdir(git('rev-parse','--show-toplevel').trim());
  const modified=git('diff','--name-only','HEAD','--',...pathspec) || git('ls-files','--others','--exclude-standard','--',...pathspec);
  if(modified && (!existsSync(file()) || readFileSync(file(),'utf8')!==digest())){
    console.log(JSON.stringify({decision:'block',reason:'当前工作树存在未匹配通过记录的变更。仅在本轮确实修改且有授权时运行 node scripts/verify.mjs --full。只读任务、他人修改或环境受限时不执行，说明未验证范围即可。'}));
  }
}
