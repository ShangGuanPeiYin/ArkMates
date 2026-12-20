const fs=require('node:fs');
const output=JSON.parse(fs.readFileSync('out/native-inputs.json'));
const names=new Set(Object.keys(output.inputs).map(f=>f.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean));
const mit=fs.readFileSync('node_modules/@pixi/core/LICENSE','utf8').split('Permission is hereby granted')[1];
const notices=[];
for(const name of [...names].sort()){
  const dir='node_modules/'+name;
  const pkg=JSON.parse(fs.readFileSync(dir+'/package.json','utf8'));
  const file=fs.readdirSync(dir).find(f=>/^license(?:$|[-.])/i.test(f));
  let notice;
  if(file) notice=fs.readFileSync(dir+'/'+file,'utf8');
  else if(name.startsWith('@pixi-spine/runtime-')) notice='See SPINE-LICENSE (Esoteric Software LLC).';
  else if(name.startsWith('@pixi-spine/')) notice='MIT\nCopyright 2025, Ivan Igorevich Popelyshev <ivan.popelyshev@gmail.com>, All Rights Reserved\nPermission is hereby granted'+mit;
  else if(name==='@pixi/colord' && pkg.license==='MIT') notice='MIT\nCopyright (c) '+pkg.author+'\nPermission is hereby granted'+mit;
  else throw Error('No license text for '+name);
  notices.push(name+' '+pkg.version+'\n'+notice.trim());
}
module.exports={text:notices.join('\n\n----------------------------------------\n\n')+'\n',count:names.size};
