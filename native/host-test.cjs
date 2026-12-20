const { native, fixtures } = require('./smoke.cjs');
console.log(native(['--check-host', ...fixtures(process.argv[2]).flatMap(f=>['--atlas',f])]));
