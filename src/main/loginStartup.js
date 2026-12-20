const fs = require('node:fs');
const path = require('node:path');

// Query the OS instead of keeping a second, possibly stale, enabled flag in config.json.
function createLoginStartup(app, platform = process.platform, env = process.env, executable = process.execPath, experimental = false) {
  if (experimental && platform !== 'win32') return null;
  if (platform === 'linux') {
    const dir = path.join(env.XDG_CONFIG_HOME || app.getPath('appData'), 'autostart');
    const file = path.join(dir, 'ArkMates.desktop');
    const command = app.isPackaged ? [env.APPIMAGE || executable] : [executable, app.getAppPath()];
    const quote = value => {
      if (/[\r\n]/.test(value)) throw new Error('启动路径不能包含换行符');
      const escaped = value.replaceAll('%', '%%').replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\');
      return '"' + escaped + '"';
    };
    const entry = '[Desktop Entry]\nType=Application\nName=ArkMates\nExec=' + command.map(quote).join(' ') + '\n';
    return {
      enabled() {
        if (!fs.existsSync(file)) return false;
        const text = fs.readFileSync(file, 'utf8');
        return text.includes(entry.trim()) && !/^(Hidden=true|X-GNOME-Autostart-enabled=false)\s*$/mi.test(text);
      },
      set(enabled) {
        if (enabled) {
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(file, entry, 'utf8');
        } else {
          fs.rmSync(file, { force: true });
        }
      },
    };
  }

  const options = {};
  if (platform === 'win32') {
    // The source launcher sets the working directory before starting Electron.
    const launcher = path.join(app.getAppPath(), 'ArkMates.exe');
    const useLauncher = !experimental && !app.isPackaged && fs.existsSync(launcher);
    options.name = experimental ? 'ArkMates-Native-Experimental' : 'ArkMates';
    options.path = useLauncher ? launcher : executable;
    options.args = app.isPackaged || useLauncher ? [] : ['"' + app.getAppPath() + '"'];
    if (experimental) options.args.push('--native-engine');
  } else if (platform !== 'darwin' || !app.isPackaged) {
    return null;
  }
  return {
    enabled() {
      const state = app.getLoginItemSettings(options);
      if (platform !== 'win32') return state.openAtLogin;
      // With a custom Run value name Electron can report openAtLogin=false
      // even when the named entry is enabled. Match this user's specific app.
      return state.launchItems.some(item => item.name === options.name && item.scope === 'user' &&
        item.enabled && item.path.toLowerCase() === options.path.toLowerCase() &&
        item.args.length === options.args.length &&
        item.args.every((arg, i) => arg === options.args[i].replace(/^"|"$/g, '')));
    },
    set(enabled) {
      app.setLoginItemSettings({ ...options, openAtLogin: enabled, enabled });
    },
  };
}

module.exports = { createLoginStartup };
