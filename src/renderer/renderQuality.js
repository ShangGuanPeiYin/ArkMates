const renderQuality = (() => {
  const validDpr = value => Number.isFinite(value) && value > 0 ? value : 1;

  function computeRenderResolution(dpr) {
    return Math.min(4, Math.max(2, validDpr(dpr) * 2));
  }

  function snapToPhysicalPixel(cssPx, dpr) {
    const ratio = validDpr(dpr);
    return Math.round(cssPx * ratio) / ratio;
  }

  function textureOptions(PIXI) {
    return {
      mipmap: PIXI.MIPMAP_MODES.ON,
      scaleMode: PIXI.SCALE_MODES.LINEAR,
      anisotropicLevel: 4,
    };
  }

  function configurePixiClarity(PIXI) {
    // Pixi falls back to WebGL 1 and disables NPOT mipmaps on older hardware.
    if (PIXI.settings && PIXI.ENV) PIXI.settings.PREFER_ENV = PIXI.ENV.WEBGL2;
    Object.assign(PIXI.BaseTexture.defaultOptions, textureOptions(PIXI));
  }

  function applySpineTextureClarity(resource, PIXI) {
    // Spine applies atlas-specific filters after the base textures are created.
    const options = textureOptions(PIXI);
    for (const page of resource?.spineAtlas?.pages || []) {
      const texture = page?.baseTexture;
      if (!texture) continue;
      Object.assign(texture, options);
      texture.update();
    }
  }

  function watchDisplayDpr(onChange, display = window) {
    let query;
    function bind() {
      const dpr = validDpr(display.devicePixelRatio);
      query = display.matchMedia(`(resolution: ${dpr}dppx)`);
      query.addEventListener('change', changed);
      return dpr;
    }
    function changed() {
      query.removeEventListener('change', changed);
      onChange(bind());
    }
    bind();
    return () => query.removeEventListener('change', changed);
  }

  return { computeRenderResolution, snapToPhysicalPixel, configurePixiClarity, applySpineTextureClarity, watchDisplayDpr };
})();

if (typeof module !== 'undefined') module.exports = renderQuality;
