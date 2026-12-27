// Only copy changed timelines. Cached Spine data and other actors stay untouched.
const PetAnimationPatches = (() => {
  const copy = (source, changes) => Object.assign(Object.create(Object.getPrototypeOf(source)), source, changes);

  function apply(data, id, patch) {
    if (!patch || patch.operatorId !== id || patch.skeletonHash !== data.hash ||
        !data.version?.startsWith('3.8.')) return { data };

    let fit;
    const animations = data.animations.map(animation => {
      if (!Object.hasOwn(patch.animations, animation.name)) return animation;
      const clip = patch.animations[animation.name];
      const { rotationOffsets = {}, attachments = {} } = clip;
      const timelines = animation.timelines.map(t => {
        if (t.attachmentNames) {
          const slot = data.slots[t.slotIndex].name;
          if (Object.hasOwn(attachments, slot)) {
            const name = attachments[slot];
            // Only explicit null should hide a slot. Ignore misspelled names.
            if (name !== null && !data.defaultSkin?.getAttachment(t.slotIndex, name)) return t;
            return copy(t, { attachmentNames: t.attachmentNames.map(() => name) });
          }
        }
        if (t.boneIndex == null) return t;
        const bone = data.bones[t.boneIndex].name;
        // Spine 3.8 stores the timeline type in the upper byte.
        const type = t.getPropertyId() >>> 24;
        if (type === 0 && Object.hasOwn(rotationOffsets, bone)) {
          const frames = t.frames.slice();
          for (let i = 1; i < frames.length; i += 2) frames[i] += rotationOffsets[bone];
          return copy(t, { frames });
        }
        if (clip.fit && type === 1 && t.boneIndex === 0 && t.frames.length === 3) {
          fit = clip.fit;
          const frames = t.frames.slice();
          frames[1] = fit.rootShiftX;
          return copy(t, { frames });
        }
        return t;
      });
      return copy(animation, { timelines });
    });
    if (patch.animations.Sleep?.fit && !fit) return { data };
    if (animations.every((a, i) => a === data.animations[i])) return { data };
    return { data: copy(data, { animations }), fit };
  }

  // Read the blended root translation, including interrupted sleep transitions.
  // Scale the whole actor because some bones ignore their parent's scale.
  function fitPose(fit, rootX, baseScale) {
    const t = Math.max(0, Math.min(1, rootX / fit.rootShiftX));
    const scale = baseScale - Math.max(0, baseScale - fit.maxScale) * t * (2 - t);
    const swing = fit.swing * t * (1 - t) * Math.min(1, fit.ramp * t);
    return { scale, lift: scale * (fit.lift * t + swing) };
  }

  return { apply, fitPose };
})();

if (typeof module !== 'undefined') module.exports = PetAnimationPatches;
