// Sole entry point for the local Windows experiment. Even a relaunch or an
// Explorer double click that passes no arguments must use the native profile.
const {app}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
if(!app.isPackaged || process.platform!=='win32') throw Error('仅供独立 Windows 实验包使用');
app.setName('ArkMates Native Experimental');
app.setAppUserModelId('com.shangguanpeiyin.arkmates.nativeexperimental');
const integration=process.argv.includes('--integration-test');
const reference=process.argv.includes('--integration-reference');
const profile=process.env.ARK_TEST_PROFILE;
if(integration || reference || process.env.ARK_TEST_PACKAGE) {
  if(!integration || !profile || !process.env.ARK_TEST_PACKAGE ||
      path.resolve(process.execPath)!==path.resolve(process.env.ARK_TEST_PACKAGE) ||
      !fs.existsSync(path.join(profile,'.arkmates-integration-test')) ||
      !process.argv.includes('--mute-audio') ||
      path.resolve(app.commandLine.getSwitchValue('user-data-dir'))!==path.resolve(profile))
    app.exit(2);
  else start();
} else start();

function start() {
  // The reference renderer is reachable only inside an isolated hidden test.
  if(!reference && !process.argv.includes('--native-engine')) process.argv.push('--native-engine');
  require('../src/main/index.js');
}
