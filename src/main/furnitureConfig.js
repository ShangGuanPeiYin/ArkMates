const catalog = require('./furnitureCatalog.json');
const { defaults } = require('../furniture');
const ids = new Set(catalog.map(row => row.id));
const choices = new Set([...ids, 'random', 'none', 'favorites']);
const bounded = (v, min, max, fallback) => Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;

// Null overrides mean "follow global" and are intentionally omitted.
function preferences(value, global = false) {
  const clean = global ? { ...defaults } : {};
  if (!value) return clean;
  for (const key of ['enabled', 'mirror']) if (typeof value[key] === 'boolean') clean[key] = value[key];
  for (const key of ['sit', 'sleep']) if (choices.has(value[key])) clean[key] = value[key];
  if (['fixed', 'follow'].includes(value.mode)) clean.mode = value.mode;
  if (Number.isFinite(value.scale)) clean.scale = bounded(value.scale, 0.5, 1.5);
  if (Number.isFinite(value.opacity)) clean.opacity = bounded(value.opacity, 0.25, 1);
  return clean;
}

function room(raw) {
  const array = a => Array.isArray(a) ? a : [];
  const favorites = [...new Set(array(raw?.favorites).filter(id => ids.has(id)))];
  const tuning = [];
  const seen = new Set();
  for (const entry of array(raw?.tuning)) {
    if (!ids.has(entry?.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const tune = { id: entry.id };
    for (const key of ['sit', 'sleep']) if (typeof entry[key] === 'boolean') tune[key] = entry[key];
    if (entry.seats === 1 || entry.seats === 2) tune.seats = entry.seats;
    for (const [key, min, max] of [['seat', 0, 1], ['bed', 0, 1], ['pillow', .1, .9], ['width', 80, 380]]) {
      if (Number.isFinite(entry[key])) tune[key] = bounded(entry[key], min, max);
    }
    tuning.push(tune);
  }
  const placements = [];
  const keys = new Set();
  for (const p of array(raw?.placements)) {
    if (!ids.has(p?.id) || typeof p.key !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(p.key) || keys.has(p.key)) continue;
    keys.add(p.key);
    placements.push({
      key: p.key, id: p.id,
      display: typeof p.display === 'string' && /^-?\d{1,20}$/.test(p.display) ? p.display : 'primary',
      x: bounded(p.x, 0, 1, .5), scale: bounded(p.scale, .5, 1.5, 1), flip: p.flip === true,
    });
    if (placements.length >= 24) break;
  }
  return { favorites, tuning, placements };
}

module.exports = { preferences, room };
