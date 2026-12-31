const PetRoutine = (() => {
  const defaults = { sit: true, active: [3,5], seated: [1,3], sleep: true,
    start: '23:30', end: '07:00', before: 2, settle: 1 };
  const duration = n => Number.isInteger(n) && n >= 1 && n <= 1440;
  function clean(input, base = {}) {
    const result = { ...base };
    for (const [key, sample] of Object.entries(defaults)) {
      const v = input?.[key];
      const valid = Array.isArray(sample)
        ? Array.isArray(v) && v.length === 2 && v.every(duration) && v[0] <= v[1]
        : typeof sample === 'string' ? typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
        : typeof sample === 'number' ? duration(v) : typeof v === 'boolean';
      if (valid) result[key] = v;
    }
    if (result.start && result.start === result.end) {
      result.start = defaults.start;
      result.end = defaults.end;
    }
    return result;
  }

  function nightStart(now, cfg) {
    if (!cfg.sleep) return null;
    const at = value => {
      const date = new Date(now);
      const [h,m] = value.split(':').map(Number);
      date.setHours(h,m,0,0);
      return date;
    };
    const start = at(cfg.start), end = at(cfg.end);
    if (start > end) {
      if (now < end) start.setDate(start.getDate()-1);
      else end.setDate(end.getDate()+1);
    }
    return now >= start && now < end ? +start : null;
  }

  function create(random = Math.random) {
    let phase = 'active', since, lastInput, night, range, due, deadline;
    let manual, manualUntil, seatedAt;
    // Starting a long walk is not the same as sitting down. Keep the
    // original wall clock and give a late arrival time to finish its mix.
    function seated(now) {
      if (!manual && phase === 'sit' && night != null) seatedAt ??= now;
    }
    function update(now, cfg, input = false, command) {
      if (command === 'sit' || command === 'sleep') {
        manual = command;
        const [min, max] = cfg.seated;
        manualUntil = command === 'sleep' ? Infinity : now + (min + random() * (max - min)) * 60000;
      } else if (manual && (input || command || now >= manualUntil)) {
        input = true;
        manual = null;
      }
      if (manual) {
        deadline = Math.min(manualUntil, now + 60000);
        return manual;
      }
      const start = nightStart(now, cfg);
      // Local schedule boundaries have minute precision. Recheck the wall clock
      // at the next minute even if a phase extends past midnight.
      deadline = now + 60000 - now % 60000;
      if (lastInput == null || input || now < lastInput) lastInput = now;
      if (input || since == null || now < since || (night != null && start == null)) {
        phase = 'active';
        since = now;
        seatedAt = null;
        range = null;
      }
      if (start != null) {
        if (phase === 'sleep' && night === start && !input) return phase;
        if (seatedAt > now || night !== start) seatedAt = null;
        const sitAt = Math.max(start, lastInput) + cfg.before*60000;
        const sleepAt = Math.max(sitAt + cfg.settle*60000, seatedAt == null ? 0 : seatedAt + 2500);
        if (now >= sleepAt) phase = 'sleep';
        else if (now >= sitAt || phase === 'sit') phase = 'sit';
        else phase = 'active';
        if (phase !== 'sleep') {
          deadline = Math.min(deadline, phase === 'sit' ? sleepAt : sitAt);
        }
        night = start;
        return phase;
      }
      night = null;
      if (!cfg.sit) {
        since = now;
        range = null;
        return phase = 'active';
      }
      function schedule() {
        const [min,max] = phase === 'sit' ? cfg.seated : cfg.active;
        const key = [phase,min,max].join('/');
        if (range !== key) {
          range = key;
          due = since + Math.round((min + random()*(max-min))*60000);
        }
      }
      schedule();
      if (now >= due) {
        phase = phase === 'sit' || now-due >= cfg.seated[1]*60000 ? 'active' : 'sit';
        since = now;
        range = null;
        schedule();
      }
      deadline = Math.min(deadline,due);
      return phase;
    }
    return { update, seated, delay: now => Math.max(1, deadline - now) };
  }
  return { defaults, clean, create, nightStart };
})();
if (typeof module !== 'undefined') module.exports = PetRoutine;
