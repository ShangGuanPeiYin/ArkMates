const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG = {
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
    provider: 'deepseek',
    apiBase: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    persona: 'companion',
    userNickname: '博士',
    companionNote: '',
    memoryScope: 'global',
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
        return deepMerge(DEFAULT_CONFIG, JSON.parse(raw));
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
    this.data = deepMerge(this.data, patch);
    const dir = path.dirname(this.configPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.configPath, JSON.stringify(this.data, null, 2), 'utf8');
    return this.getAll();
  }
}

module.exports = { ConfigStore, DEFAULT_CONFIG };
