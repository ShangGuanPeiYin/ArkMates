// Each pet / preview window owns one loader. A skeleton pulls its atlas and
// textures into the Pixi loader under the same encoded operator directory.
function createModelCache(assets, { idleMs = 45000, keep = 2, maximum = 32 } = {}) {
  // ImageBitmap can premultiply before Spine reads the page's PMA flag.
  // Let WebGL apply the page's selected alpha mode at upload instead.
  assets.setPreferences?.({ preferCreateImageBitmap: false });
  const entries = new Map();
  const evicting = new Map();
  let timer;

  async function unload(url, dir, failed) {
    const shared = [...entries.keys()].some(key => key.startsWith(dir));
    const children = shared ? [] : Object.keys(assets.loader.promiseCache)
      .filter(key => key.startsWith(dir) && key !== url);
    // Loader removes a rejected parent from its cache, but any atlas or
    // image loaded before the parser failed still needs to be unloaded.
    if (!failed || assets.loader.promiseCache[url]) await assets.unload(url);
    await assets.loader.unload(children);
  }

  function retire(url, failed = false) {
    entries.delete(url);
    const dir = url.slice(0, url.lastIndexOf('/') + 1);
    const task = unload(url, dir, failed).catch(error => {
      console.warn('释放旧模型失败', error.message);
    }).finally(() => {
      if (evicting.get(dir) === task) evicting.delete(dir);
    });
    evicting.set(dir, task);
  }

  function trim(limit) {
    for (const [url, entry] of entries) {
      if (entries.size <= limit) break;
      if (entry.users) continue;
      retire(url);
    }
  }

  function schedule() {
    clearTimeout(timer);
    trim(maximum);
    if (entries.size > keep) timer = setTimeout(() => trim(keep), idleMs);
  }

  return async function acquire(url) {
    const dir = url.slice(0, url.lastIndexOf('/') + 1);
    if (evicting.has(dir)) await evicting.get(dir);
    let entry = entries.get(url);
    if (!entry) entry = { users: 0, resource: assets.load(url) };
    entries.delete(url);
    entries.set(url, entry);
    entry.users++;
    let released = false;
    try {
      const resource = await entry.resource;
      if (!resource?.spineData) throw new Error('SpineData empty');
      schedule();
      return { url, resource, release() {
        if (released) return;
        released = true;
        entry.users--;
        // Avoid reloading textures while browsing outfits back and forth.
        schedule();
      } };
    } catch (error) {
      if (entries.get(url) === entry) retire(url, true);
      throw error;
    }
  };
}

if (typeof module !== 'undefined') module.exports = { createModelCache };
