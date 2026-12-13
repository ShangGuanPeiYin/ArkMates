const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG = {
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

function normalizeConfig(config) {
  const ai = { ...DEFAULT_CONFIG.ai, ...config.ai };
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
  return { ...config, ai, chatWindow };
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
