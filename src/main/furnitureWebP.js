// NativeImage cannot reliably decode WebP on all desktops. Send the bounded,
// header-checked bytes to Chromium, not a path or a script. One private port
// per decode keeps stale replies from validating a different replacement.
function validateWebP(win, Channel, bytes, { w, h }) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return Promise.resolve(false);
  const { port1, port2 } = new Channel();
  return new Promise(resolve => {
    const timer = setTimeout(fail, 10000);
    function finish(valid) {
      clearTimeout(timer);
      port1.off('close', fail);
      port1.off('message', result);
      port1.close();
      resolve(valid);
    }
    function fail() { finish(false); }
    function result({ data }) { finish(data?.width === w && data?.height === h); }

    port1.once('message', result);
    port1.once('close', fail);
    port1.start();
    try {
      win.webContents.postMessage('furniture:decode-webp', bytes, [port2]);
    } catch {
      port2.close();
      fail();
    }
  });
}

module.exports = { validateWebP };
