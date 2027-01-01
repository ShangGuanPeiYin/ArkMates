// The executable inside a Linux AppImage lives on a temporary mount.
// Always restart the original image, including after a failed overlay boot.
function relaunchApp(app) {
  if (process.platform === 'linux' && process.env.APPIMAGE) {
    app.relaunch({ execPath: process.env.APPIMAGE, args: process.argv.slice(1) });
  } else {
    app.relaunch();
  }
}

module.exports = { relaunchApp };
