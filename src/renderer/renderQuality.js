const renderQuality = (() => {
  const validDpr = value => Number.isFinite(value) && value > 0 ? value : 1;

  function computeRenderResolution(dpr, options) {
    const factor = options?.scale === 1 || options?.scale === 1.5 ? options.scale : 2;
    return Math.min(4, Math.max(1, validDpr(dpr)) * factor);
  }

  function snapToPhysicalPixel(cssPx, dpr) {
    const ratio = validDpr(dpr);
    return Math.round(cssPx * ratio) / ratio;
  }

  function textureOptions(PIXI, preferences) {
    return {
      mipmap: PIXI.MIPMAP_MODES.ON,
      scaleMode: PIXI.SCALE_MODES.LINEAR,
      anisotropicLevel: preferences?.anisotropy ?? 4,
    };
  }

  function configurePixiClarity(PIXI, preferences) {
    // Pixi falls back to WebGL 1 and disables NPOT mipmaps on older hardware.
    if (PIXI.settings && PIXI.ENV) PIXI.settings.PREFER_ENV = PIXI.ENV.WEBGL2;
    Object.assign(PIXI.BaseTexture.defaultOptions, textureOptions(PIXI, preferences));
  }

  function applySpineTextureClarity(resource, PIXI, preferences) {
    // Spine applies atlas-specific filters after the base textures are created.
    const options = textureOptions(PIXI, preferences);
    for (const page of resource?.spineAtlas?.pages || []) {
      const texture = page?.baseTexture;
      if (!texture) continue;
      // The same atlas can be in several WebGL contexts. Re-marking it
      // dirty on every new actor uploads it again in every live context.
      if (texture.mipmap === options.mipmap && texture.scaleMode === options.scaleMode &&
          texture.anisotropicLevel === options.anisotropicLevel) continue;
      // Pixi 7 skips the GL parameter when level is zero. Release the old
      // upload so the new texture starts with the driver's unfiltered default.
      if (!options.anisotropicLevel && texture.anisotropicLevel) texture.dispose?.();
      Object.assign(texture, options);
      texture.update();
    }
  }

  function releaseRendererResources(renderer, PIXI) {
    // In Pixi 7, TextureSystem.destroy() leaves the shared BaseTexture's
    // dispose listeners and GL slots intact. Remove this context only.
    const system = renderer.texture;
    for (const texture of [...system.managedTextures]) system.destroyTexture(texture);
    // Program.from() caches shader programs globally by source.
    for (const program of Object.values(PIXI.utils.ProgramCache)) {
      const local = program.glPrograms[renderer.CONTEXT_UID];
      if (!local) continue;
      local.destroy();
      delete program.glPrograms[renderer.CONTEXT_UID];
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

  return { computeRenderResolution, snapToPhysicalPixel, configurePixiClarity, applySpineTextureClarity, releaseRendererResources, watchDisplayDpr };
})();

if (typeof module !== 'undefined') module.exports = renderQuality;
