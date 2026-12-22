function setupRoutineSettings() {
  const scope = document.getElementById('routine-scope');
  const fields = document.getElementById('routine-fields');
  const reset = document.getElementById('routine-reset');
  const note = document.getElementById('routine-note');
  const labels = { sit:'白天自动坐下', active:'自由活动（分钟）', seated:'坐下休息（分钟）',
    sleep:'夜间自动睡觉', start:'夜间开始', end:'起床时间', before:'睡前活动（分钟）', settle:'睡前坐下（分钟）' };
  let cfg, signature;
  const local = () => scope.value === 'pet';
  async function save(patch) {
    const global = local() ? cfg.routineDefaults : {...cfg.routineDefaults,...patch};
    const affected = local() ? [{routine:{...cfg.routine,...patch}}] : cfg.pets;
    if (global.start === global.end || affected.some(({routine:r}) =>
      (r?.start ?? global.start) === (r?.end ?? global.end))) {
      note.textContent = '请检查全局和单独设置，起床与入睡时间不能相同';
      return render(cfg,true);
    }
    try {
      const saved = local() ? await window.arkPet.updatePet(cfg.activePetId,{routine:patch})
        : await window.arkPet.updateConfig({routineDefaults:patch});
      render(saved);
      note.textContent = '已保存';
    } catch (err) {
      note.textContent = err.message;
      render(cfg,true);
    }
  }
  function render(next, force = false) {
    cfg = next;
    const key = JSON.stringify([scope.value,cfg.activePetId,cfg.routineDefaults,cfg.routine]);
    if (!force && key === signature) return;
    signature = key;
    fields.replaceChildren();
    reset.textContent = local() ? '全部跟随全局' : '恢复自然型';
    for (const [name,label] of Object.entries(labels)) {
      const own = local() && cfg.routine?.[name] != null;
      const value = own ? cfg.routine[name] : cfg.routineDefaults[name];
      const row = document.createElement('div');
      const title = document.createElement('span');
      title.textContent = label;
      row.append(title);
      const range = Array.isArray(value);
      const inputs = [value].flat().map((v,index) => {
        const el = document.createElement('input');
        el.setAttribute('aria-label',label+(range ? (index ? '最大值':'最小值') : ''));
        el.type = typeof v === 'boolean' ? 'checkbox' : typeof v === 'string' ? 'time' : 'number';
        if (el.type === 'checkbox') el.checked = v;
        else {
          if (el.type === 'number') Object.assign(el,{min:1,max:1440,step:1});
          el.required = true;
          el.value = v;
        }
        if (index) row.append('至');
        row.append(el);
        return el;
      });
      for (const el of inputs) el.onchange = () => {
        const vals = inputs.map(i => i.type === 'checkbox' ? i.checked : i.type === 'time' ? i.value : i.valueAsNumber);
        if (!el.checkValidity() || (range && vals[0] > vals[1])) {
          note.textContent = '请填写有效时间，分钟范围为 1～1440，最小值不能超过最大值';
          return render(cfg,true);
        }
        save({[name]:range ? vals : vals[0]});
      };
      if (range) {
        const sliders = document.createElement('div');
        sliders.className = 'routine-range';
        inputs.forEach((field,index) => {
          const slider = document.createElement('input');
          Object.assign(slider,{type:'range',min:1,max:Math.max(30,...value),value:value[index]});
          slider.setAttribute('aria-label',field.getAttribute('aria-label')+'滑块');
          slider.oninput = () => {
            const other = inputs[1-index].valueAsNumber;
            slider.value = (index ? Math.max : Math.min)(slider.valueAsNumber,other);
            field.value = slider.value;
          };
          slider.onchange = field.onchange;
          sliders.append(slider);
        });
        row.append(sliders);
      }
      if (local()) {
        const follow = document.createElement('button');
        follow.type = 'button';
        follow.className = 'chip-btn';
        follow.textContent = own ? '恢复跟随' : '跟随全局';
        follow.disabled = !own;
        follow.onclick = () => save({[name]:null});
        row.append(follow);
      }
      fields.append(row);
    }
  }
  scope.onchange = () => { note.textContent = ''; render(cfg,true); };
  reset.onclick = () => save(local() ? Object.fromEntries(Object.keys(labels).map(k=>[k,null])) : PetRoutine.defaults);
  return render;
}
