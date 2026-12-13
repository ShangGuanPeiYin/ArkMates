const fs = require('fs');
const path = require('path');

const { ALERT_SOUND_PRESETS } = require('./audioCache');
const { resolveOperatorBaseId } = require('./loreStore');

const TOOL_IDS = ['antigravity', 'codex', 'dsh'];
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
  windowX: null,
  windowY: null,
  soundEnabled: true,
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
  ignoredUpdateVersion: '',
  onboarding: {
    completed: false,
    version: 1,
  },
  monitors: {
    antigravity: true,
    codex: true,
    dsh: true,
  },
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
    if (['cn', 'jp'].includes(value?.voiceLang)) result.voiceLang = value.voiceLang;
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

function normalizeConfig(config) {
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
  const onboarding = {
    completed: config.onboarding?.completed === true,
    version: Number.isInteger(config.onboarding?.version) && config.onboarding.version > 0
      ? config.onboarding.version : DEFAULT_CONFIG.onboarding.version,
  };
  return { ...config, ai, chatWindow, onboarding, audio: normalizeAudio(config.audio) };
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
        if (saved.ai?.memoryScope === 'global' && !saved.ai.policyVersion) saved.ai.memoryScope = 'hybrid';
        if (saved.onboarding === undefined && (saved.arkPetsRoot || saved.ai?.apiKey || saved.ai?.enabled)) {
          saved.onboarding = { completed: true, version: DEFAULT_CONFIG.onboarding.version };
        }
        return normalizeConfig(deepMerge(DEFAULT_CONFIG, saved));
      }
    } catch {
      // Fall back to defaults when config file is corrupted or unreadable.
    }
    return deepMerge(DEFAULT_CONFIG, {});
  }

  getAll() {
    return deepMerge(DEFAULT_CONFIG, this.data);
  }

  update(patch) {
    this.data = normalizeConfig(deepMerge(this.data, patch));
    const dir = path.dirname(this.configPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.configPath, JSON.stringify(this.data, null, 2), 'utf8');
    return this.getAll();
  }
}

module.exports = { ConfigStore, DEFAULT_CONFIG, resolveModel };
