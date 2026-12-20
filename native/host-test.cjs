const { native, fixtures } = require('./smoke.cjs');
const args=fixtures(process.argv[2]).flatMap(f=>['--atlas',f]);
console.log(native(['--check-host',...args.slice(0,2),...args.slice(0,2)]));
for(const mode of ['--check-poses','--check-host']) console.log(native([mode,...args]));
