import {digest,record} from './verification-state.mjs';
import {execFileSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
const [mode='--full',tag] = process.argv.slice(2);
if (!['--full','--changed','--release'].includes(mode) || (mode==='--release' && !tag)) throw Error('Expected --full, --changed or --release vX.Y.Z');
const run = (...args) => execFileSync(process.execPath,args,{stdio:'inherit'});
const initial=digest();
run('scripts/check-release-contract.mjs', ...(tag?[tag]:[]));
const tests = readdirSync('tests').filter(n => n.endsWith('.test.js')).map(n=>'tests/'+n);
if (!tests.length) throw Error('No test files');
run('--test',...tests);

if (!process.env.CI) record(initial);
