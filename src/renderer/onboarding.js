(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.arkOnboarding = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, () => {
  const ONBOARDING_VERSION = 1;
  const DEEP_LINK_HASHES = new Set(['#memory', '#lore', '#ai-setup']);

  const ONBOARDING_STEPS = [
    {
      id: 'assets',
      code: '01',
      shortLabel: '干员素材',
      title: '欢迎登舰：准备干员素材库',
      subtitle: '只需 4 步即可完成初始设置。先获取干员目录，再点击任意干员即可部署到桌面。',
    },
    {
      id: 'interaction',
      code: '02',
      shortLabel: '桌面互动',
      title: '桌面互动、巡逻与托盘入口',
      subtitle: '关闭设置窗后桌宠仍会在桌面陪伴，所有常用操作都可直接在干员身上完成。',
    },
    {
      id: 'monitors',
      code: '03',
      shortLabel: '工具提醒',
      title: 'AI 工具任务监测（免配置即用）',
      subtitle: '无需 API Key。切到其他窗口时，干员头顶会自动提示 Antigravity、Codex、DSH NEXT 的任务进度。',
    },
    {
      id: 'ai-chat',
      code: '04',
      shortLabel: 'AI 对话',
      title: '配置干员 AI 对话（可选，需填写 API）',
      subtitle: '与干员聊天需要连接你自己的大模型 API 或本地 Ollama；如果只需要桌宠与提醒，可直接跳过或关闭。',
    },
  ];

  function shouldAutoOpenOnboarding(cfg, hash = '') {
    if (!cfg || cfg.onboarding?.completed === true) return false;
    if (DEEP_LINK_HASHES.has(String(hash || ''))) return false;
    return true;
  }

  function getOnboardingStatus(cfg, catalogMeta) {
    const hasIndex = Boolean(catalogMeta?.hasIndex);
    const downloadedCount = Number(catalogMeta?.downloadedCount) || 0;
    const totalCount = Number(catalogMeta?.totalCount) || 0;

    let assets;
    if (hasIndex && downloadedCount > 0) {
      assets = {
        state: 'ready',
        label: `素材库已就绪（本地已下载 ${downloadedCount} 个模型）`,
      };
    } else if (hasIndex) {
      assets = {
        state: 'partial',
        label: `目录已同步（共 ${totalCount} 个模型，点击卡片即可按需下载）`,
      };
    } else {
      assets = {
        state: 'missing',
        label: '尚未配置素材库（点击下方按钮在线获取或选择本地目录）',
      };
    }

    const aiCfg = cfg?.ai || {};
    const chatEnabled = aiCfg.chatEnabled !== false;
    const hasCredentials = Boolean(
      aiCfg.enabled && String(aiCfg.apiBase || '').trim() && String(aiCfg.apiKey || '').trim(),
    );

    let ai;
    if (!chatEnabled) {
      ai = {
        state: 'disabled',
        label: 'AI 快捷对话已关闭（纯桌宠与提醒模式，随时可在 04 页重新开启）',
      };
    } else if (hasCredentials) {
      ai = {
        state: 'ready',
        label: `模型已就绪（${aiCfg.model || '自定义模型'}）`,
      };
    } else {
      ai = {
        state: 'needs-setup',
        label: '尚未配置对话模型（聊天前需填写 API Key 或连接本地 Ollama）',
      };
    }

    return { assets, ai };
  }

  function createOnboardingController(totalSteps = ONBOARDING_STEPS.length) {
    const count = Math.max(1, Number(totalSteps) || ONBOARDING_STEPS.length);
    let step = 0;

    const clamp = (index) => Math.max(0, Math.min(count - 1, Math.trunc(Number(index) || 0)));

    return {
      get step() { return step; },
      get total() { return count; },
      get isFirst() { return step === 0; },
      get isLast() { return step === count - 1; },
      goTo(index) {
        step = clamp(index);
        return step;
      },
      next() {
        step = clamp(step + 1);
        return step;
      },
      prev() {
        step = clamp(step - 1);
        return step;
      },
      reset() {
        step = 0;
        return step;
      },
    };
  }

  return {
    ONBOARDING_VERSION,
    ONBOARDING_STEPS,
    shouldAutoOpenOnboarding,
    getOnboardingStatus,
    createOnboardingController,
  };
});
