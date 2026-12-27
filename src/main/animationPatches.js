const fs = require('node:fs/promises');
const path = require('node:path');

function validClip(clip) {
  const map = v => v && typeof v === 'object' && !Array.isArray(v);
  if (!map(clip)) return false;
  const { rotationOffsets = {}, attachments = {}, fit } = clip;
  if (!map(rotationOffsets) || !Object.values(rotationOffsets).every(Number.isFinite)) return false;
  if (!map(attachments) || !Object.values(attachments).every(v => v === null || (typeof v === 'string' && v.length))) return false;
  return fit === undefined || (map(fit) &&
    [fit.rootShiftX, fit.maxScale, fit.lift, fit.swing, fit.ramp].every(Number.isFinite) &&
    fit.rootShiftX !== 0 && fit.maxScale > 0 && fit.ramp > 0);
}

// Look up the resolved catalog entry, never a path supplied by a renderer.
async function readAnimationPatch(id, resources = path.resolve(__dirname, '../..')) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_#-]+$/.test(id)) return null;
  const file = path.join(resources, 'assets', 'animation-patches', id + '.json');
  try {
    const patch = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    const clips = patch?.animations;
    if (patch?.version !== 1 || patch.operatorId !== id ||
        typeof patch.skeletonHash !== 'string' || !patch.skeletonHash ||
        !clips || typeof clips !== 'object' || Array.isArray(clips) ||
        !Object.entries(clips).every(([name, clip]) => validClip(clip) && (!clip.fit || name === 'Sleep'))) {
      console.warn('Invalid animation patch:', id);
      return null;
    }
    return patch;
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Cannot load animation patch:', id, err.message);
    return null;
  }
}

module.exports = { readAnimationPatch };
