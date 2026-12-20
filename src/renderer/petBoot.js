(() => {
  // Hidden-window integration checks only. An unmodified hidden Chromium
  // window produces about one callback per second on Windows.
  if (window.arkNextFrame) {
    const callbacks=new Map();
    let index=0, pending=false;
    window.requestAnimationFrame=callback=>{
      const id=++index;
      callbacks.set(id,callback);
      if (!pending) {
        pending=true;
        window.arkNextFrame().then(()=>{
          pending=false;
          const batch=[...callbacks.keys()];
          const time=performance.now();
          for(const key of batch) {
            const fn=callbacks.get(key);
            callbacks.delete(key);
            fn?.(time);
          }
        });
      }
      return id;
    };
    window.cancelAnimationFrame=id=>callbacks.delete(id);
    // Same renderer wakeup and timer IPC on both sides even when native
    // animation itself requires no DOM updates.
    window.__arkTestTicks=0;
    requestAnimationFrame(function keepClock() {
      ++window.__arkTestTicks;
      requestAnimationFrame(keepClock);
    });
  }
  if (!window.nativePet) {
    // Keep parser-blocking order for the legacy scene before petHost boots.
    document.write('<script src="../../node_modules/pixi.js/dist/pixi.min.js"></script>');
    document.write('<script src="../../node_modules/pixi-spine/dist/pixi-spine.js"></script>');
  }
})();
