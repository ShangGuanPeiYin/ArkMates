const { native, fixtures } = require('./smoke.cjs');
const args=fixtures(process.argv[2]).flatMap(f=>['--atlas',f]);
for(const mode of ['--check-poses','--check-host']) console.log(native([mode,...args]));
