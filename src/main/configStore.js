const fs = require('fs');
const routineConfig = require('../renderer/routine');
const { normalizePerformance } = require('../renderer/performanceConfig');
const { desktopSession } = require('./windowCoverage');
const furniture = require('./furnitureConfig');
const path = require('path');
const { DEFAULT_KEY, validKey } = require('./petShortcut');

const { ALERT_SOUND_PRESETS } = require('./audioCache');
const { voiceLanguages } = require('../voiceLanguages');
const { resolveOperatorBaseId } = require('./loreStore');

const TOOL_IDS = ['antigravity', 'codex', 'dsh', 'claude', 'minimax', 'kimi', 'mimo'];
const DEFAULT_CONFIG = {
  audio: {
    defaults: {
      clickSfxEnabled: true, clickVoiceEnabled: true, voiceLang: 'cn',
      clickSfxVolume: 0.65, clickVoiceVolume: 0.65,
    },
    perOperator: {},
    alerts: {
      defaultSound: 'default', defaultCustomPath: '',
      perTool: Object.fromEntries(TOOL_IDS.map(id => [id, { sound: 'inherit', customPath: '' }])),
    },
  },
  chatWindow: { width: 380, height: 480, alwaysOnTop: true },
  operatorId: '002_amiya',
  arkPetsRoot: '',
  assetSource: {
    mirror: 'jsdelivr',
    customBaseUrl: '',
  },
  scale: 0.75,
  opacity: 1.0,
  flipX: false,
  lockPosition: false,
  idleSpecialSeconds: 30,
  routineDefaults: routineConfig.defaults,
  furnitureDefaults: furniture.preferences(null, true),
  furnitureRoom: furniture.room(),
  windowX: null,
  windowY: null,
  soundEnabled: true,
  approvalSpeech: true,
  soundVolume: 0.65,
  dndWhenFocused: true,
  randomWalk: true,
  walk: {
    enabled: true,
    walkWhileWorking: true,
    snapToGround: true,
    groundOffsetPx: 0,
    minXRatio: 0.0,
    maxXRatio: 1.0,
    speedMultiplier: 1.0,
  },
  openSettingsOnStart: true,
  hideOnFullscreen: false,
  includeMaximized: false,
  maximizedMode: 'visible',
  hideScope: 'display',
  restoreDelayMs: 1500,
  performance: normalizePerformance(),
  petShortcutEnabled: false,
  petShortcut: DEFAULT_KEY,
  ignoredUpdateVersion: '',
  chatGuideSeen: false,
  monitors: Object.fromEntries(TOOL_IDS.map(id => [id, true])),
  reminders: {
    pomodoroMinutes: 25,
    waterEnabled: false,
    waterMinutes: 45,
  },
  ai: {
    enabled: false,
    chatEnabled: true,
    doubleClickChat: true,
    shortcutEnabled: true,
    provider: 'deepseek',
    apiBase: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-flash',
    persona: 'arknights',
    loreEnabled: true,
    userNickname: '博士',
    companionNote: '',
    memoryScope: 'hybrid',
    policyVersion: 2,
    replyStyle: 'natural',
    maxReplyTokens: null,
    temperature: 0.7,
    streaming: true,
    localTimeoutSeconds: 600,
    loreBudget: 'full',
    worldbookEnabled: true,
    context: { time: true, pomodoro: true, interaction: true, toolActivity: false },
    autoMemory: true,
  },
};

function deepMerge(target, source) {
  const out = { ...target };
  if (!source || typeof source !== 'object') return out;
  for (const [k, v] of Object.entries(source)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object' && out[k] !== null) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function localTimeoutSeconds(value) {
  return Number.isFinite(value) ? Math.max(10, Math.min(3600, Math.round(value)))
    : DEFAULT_CONFIG.ai.localTimeoutSeconds;
}

function resolveModel(apiBase, model) {
  let official = false;
  try {
    const url = new URL(apiBase);
    official = ['http:', 'https:'].includes(url.protocol) && url.hostname === 'api.deepseek.com';
  } catch {
    return { official, model };
  }
  const name = typeof model === 'string' ? model.trim() : '';
  if (official && (!name || ['deepseek-chat', 'deepseek-reasoner'].includes(name))) {
    return { official, model: DEFAULT_CONFIG.ai.model };
  }
  return { official, model: name };
}

function normalizeAudio(audio) {
  function click(value, fallback) {
    const result = { ...fallback };
    for (const key of ['clickSfxEnabled', 'clickVoiceEnabled']) {
      if (typeof value?.[key] === 'boolean') result[key] = value[key];
    }
    for (const key of ['clickSfxVolume', 'clickVoiceVolume']) {
      if (Number.isFinite(value?.[key])) result[key] = Math.max(0, Math.min(1, value[key]));
    }
    const lang = value?.voiceLang;
    if (lang === 'random' || (typeof lang === 'string' && lang !== 'original' && Object.hasOwn(voiceLanguages, lang))) {
      result.voiceLang = lang;
    }
    return result;
  }
  const defaults = click(audio?.defaults, DEFAULT_CONFIG.audio.defaults);
  const perOperator = {};
  for (const [id, value] of Object.entries(audio?.perOperator || {})) {
    // A null patch removes a previously saved override after deepMerge.
    const base = resolveOperatorBaseId(id);
    if (!/^[0-9]+_[a-z0-9_]+$/i.test(base) || !value || Array.isArray(value)) continue;
    const override = click(value);
    if (Object.keys(override).length) perOperator[base] = override;
  }
  const alerts = audio?.alerts;
  const preset = (sound, fallback) => typeof sound === 'string' && Object.hasOwn(ALERT_SOUND_PRESETS, sound)
    ? sound : fallback;
  const file = value => typeof value === 'string' ? value : '';
  const perTool = {};
  for (const id of TOOL_IDS) {
    const tool = alerts?.perTool?.[id];
    perTool[id] = { sound: preset(tool?.sound, 'inherit'), customPath: file(tool?.customPath) };
  }
  return {
    defaults, perOperator,
    alerts: {
      defaultSound: preset(alerts?.defaultSound, 'default'),
      defaultCustomPath: file(alerts?.defaultCustomPath), perTool,
    },
  };
}


const petFields = ['operatorId','scale','opacity','flipX','lockPosition','idleSpecialSeconds','windowX','windowY','randomWalk','walk'];
const aiFields = ['chatEnabled','doubleClickChat','userNickname','companionNote','memoryScope'];
const pick = (obj, keys) => Object.fromEntries(keys.filter(k => obj?.[k] !== undefined).map(k => [k, obj[k]]));

function normalizePet(raw, defaults, savedFurnitureDefaults) {
  const base = pick(DEFAULT_CONFIG, petFields);
  const pet = deepMerge(base, pick(raw, petFields));
  for (const key of petFields) {
    if (key === 'walk') continue;
    const valid = key.startsWith('window') || typeof base[key] === 'number'
      ? Number.isFinite(pet[key]) : typeof pet[key] === typeof base[key];
    if (!valid) pet[key] = base[key];
  }
  pet.idleSpecialSeconds = Math.min(3600, Math.max(1, Math.round(pet.idleSpecialSeconds)));
  const walk = { ...base.walk };
  for (const key of Object.keys(walk)) {
    const v = raw.walk?.[key];
    if (typeof v === 'boolean' && typeof walk[key] === 'boolean' ||
        Number.isFinite(v) && typeof walk[key] === 'number') walk[key] = v;
  }
  if (raw.walk?.enabled === undefined) walk.enabled = pet.randomWalk;
  const ai = pick(DEFAULT_CONFIG.ai, aiFields);
  for (const key of aiFields) if (typeof raw.ai?.[key] === typeof ai[key]) ai[key] = raw.ai[key];
  if (!['hybrid','global','per-operator'].includes(ai.memoryScope)) ai.memoryScope = 'hybrid';
  const followGlobal = raw.audio?.followGlobal !== false;
  const audio = followGlobal ? defaults : normalizeAudio({ defaults: { ...defaults, ...raw.audio } }).defaults;
  return { ...pet, walk, routine: routineConfig.clean(raw.routine), id: raw.id, name: typeof raw.name === 'string' ? raw.name : '',
    furniture: furniture.preferences(raw.furniture, false, savedFurnitureDefaults),
    visible: raw.visible !== false, audio: { ...audio, followGlobal }, ai,
    monitors: { receiveAlerts: raw.monitors?.receiveAlerts !== false, walkWhileWorking: raw.monitors?.walkWhileWorking !== false },
    reminders: { receiveReminders: raw.reminders?.receiveReminders !== false } };
}

function normalizeConfig(input) {
  const config = deepMerge(DEFAULT_CONFIG, input);
  config.routineDefaults = routineConfig.clean(input?.routineDefaults, DEFAULT_CONFIG.routineDefaults);
  config.furnitureDefaults = furniture.preferences(input?.furnitureDefaults, true);
  config.furnitureRoom = furniture.room(input?.furnitureRoom);
  delete config.furniture;
  if (typeof config.arkPetsRoot !== 'string' || !config.arkPetsRoot.trim() || config.arkPetsRoot.includes('\0')) {
    config.arkPetsRoot = '';
  }
  config.includeMaximized = config.includeMaximized === true;
  config.hideOnFullscreen = config.hideOnFullscreen === true;
  if (!['visible', 'foreground'].includes(config.maximizedMode)) config.maximizedMode = DEFAULT_CONFIG.maximizedMode;
  if (!['display', 'all'].includes(config.hideScope)) config.hideScope = DEFAULT_CONFIG.hideScope;
  if (![0, 800, 1500, 3000].includes(config.restoreDelayMs)) config.restoreDelayMs = DEFAULT_CONFIG.restoreDelayMs;
  config.performance = normalizePerformance(input?.performance);
  delete config.fullscreenPlatform;
  delete config.onBatteryPower;
  config.petShortcutEnabled = config.petShortcutEnabled === true && validKey(config.petShortcut);
  if (!validKey(config.petShortcut)) config.petShortcut = DEFAULT_KEY;
  if (input?.walk?.enabled === undefined && typeof input?.randomWalk === 'boolean') {
    config.walk = { ...config.walk, enabled: input.randomWalk };
  }
  const ai = { ...DEFAULT_CONFIG.ai, ...config.ai };
  for (const key of ['chatEnabled', 'doubleClickChat', 'shortcutEnabled']) {
    if (typeof ai[key] !== 'boolean') ai[key] = DEFAULT_CONFIG.ai[key];
  }
  for (const [key, values] of Object.entries({
    memoryScope: ['hybrid', 'global', 'per-operator'], replyStyle: ['concise', 'natural', 'detailed'],
    loreBudget: ['compact', 'balanced', 'full'],
  })) if (!values.includes(ai[key])) ai[key] = DEFAULT_CONFIG.ai[key];
  ai.maxReplyTokens = Number.isInteger(ai.maxReplyTokens) ? Math.max(64, Math.min(16384, ai.maxReplyTokens)) : null;
  ai.temperature = Number.isFinite(ai.temperature) ? Math.min(2, Math.max(0, ai.temperature)) : 0.7;
  ai.localTimeoutSeconds = localTimeoutSeconds(ai.localTimeoutSeconds);
  ai.context = { ...DEFAULT_CONFIG.ai.context, ...ai.context, toolActivity: ai.context?.toolActivity === true };
  ai.model = resolveModel(ai.apiBase, ai.model).model;
  if (ai.persona === 'companion') ai.persona = 'arknights';
  const chat = config.chatWindow || {};
  const size = (value, min, fallback) => Number.isFinite(value)
    ? Math.max(min, Math.min(8192, Math.round(value))) : fallback;
  const chatWindow = {
    width: size(chat.width, 320, DEFAULT_CONFIG.chatWindow.width),
    height: size(chat.height, 300, DEFAULT_CONFIG.chatWindow.height),
    alwaysOnTop: chat.alwaysOnTop !== false,
  };
  delete config.onboarding;

  const audio = normalizeAudio(config.audio);
  const ids = new Set();
  const pets = [];
  for (const raw of Array.isArray(config.pets) ? config.pets : []) {
    if (typeof raw?.id !== 'string' || !raw.id || ids.has(raw.id)) continue;
    ids.add(raw.id);
    pets.push(normalizePet(raw, audio.defaults, input?.furnitureDefaults ?? {}));
  }
  if (!pets.length) {
    const override = audio.perOperator[resolveOperatorBaseId(config.operatorId)];
    pets.push(normalizePet({ ...config, ai, id: 'pet_default', audio: { ...override, followGlobal: !override } }, audio.defaults));
  }
  for (const key of petFields) delete config[key];
  for (const key of aiFields) delete ai[key];
  const activePetId = ids.has(config.activePetId) ? config.activePetId : pets[0].id;
  return { ...config, pets, activePetId, ai, chatWindow, chatGuideSeen: config.chatGuideSeen === true, audio };
}

class ConfigStore {
  /**
   * Manages persistent JSON user settings without requiring manual file editing.
   * @param {string} configPath
   */
  constructor(configPath) {
    this.configPath = configPath;
    this.data = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = fs.readFileSync(this.configPath, 'utf8');
        const saved = JSON.parse(raw);
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return normalizeConfig({});
        if (saved.ai?.memoryScope === 'global' && !saved.ai.policyVersion) saved.ai.memoryScope = 'hybrid';
        // Migrate only a saved profile. A fresh install gets the balanced
        // preset instead of inheriting the old unrestricted render loop.
        if (!Object.hasOwn(saved, 'performance')) saved.performance = { mode: 'custom' };
        if (!Object.hasOwn(saved, 'hideScope')) saved.hideScope = 'all';
        if (!Object.hasOwn(saved, 'restoreDelayMs')) saved.restoreDelayMs = 800;
        return normalizeConfig(saved);
      }
    } catch {
      // Fall back to defaults when config file is corrupted or unreadable.
    }
    return normalizeConfig({});
  }

  getAll(id = this.data.activePetId) {
    const cfg = structuredClone(this.data);
    const pet = cfg.pets.find(p => p.id === id) || cfg.pets[0];
    return { ...cfg, ...pick(pet, petFields), routine: pet.routine, furniture: pet.furniture, ai: { ...cfg.ai, ...pet.ai },
      fullscreenPlatform: desktopSession(), onBatteryPower: this.onBatteryPower === true };
  }

  updatePet(id, patch) {
    if (!this.data.pets.some(p => p.id === id)) throw new Error('桌宠不存在');
    const changes = { ...patch, id };
    if (patch.audio && patch.audio.followGlobal === undefined) changes.audio = { ...patch.audio, followGlobal: false };
    return this.update({ pets: this.data.pets.map(p => p.id === id ? deepMerge(p, changes) : p) });
  }

  update(patch, id = this.data.activePetId) {
    const global = structuredClone(patch);
    const local = pick(global, petFields);
    for (const key of petFields) delete global[key];
    if (global.ai) {
      local.ai = pick(global.ai, aiFields);
      for (const key of aiFields) delete global.ai[key];
    }
    const merged = deepMerge(this.data, global);
    if (Object.keys(local).length) merged.pets = merged.pets.map(p => p.id === id ? deepMerge(p, local) : p);
    const next = normalizeConfig(merged);
    const dir = path.dirname(this.configPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2), 'utf8');
    this.data = next;
    return this.getAll();
  }
}

module.exports = { normalizeConfig, ConfigStore, DEFAULT_CONFIG, resolveModel, localTimeoutSeconds };
