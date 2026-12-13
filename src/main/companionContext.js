function formatTimeContext(nowMs = Date.now(), lastMessageTimestamp) {
  const date = new Date(nowMs);
  const index = [5, 8, 11, 13, 17, 19, 22, 24].findIndex((end) => date.getHours() < end);
  const period = ['凌晨', '清晨', '上午', '中午', '下午', '傍晚', '夜晚', '深夜'][index];
  const minutes = Math.floor((nowMs - lastMessageTimestamp) / 60000);
  let gap = '这是本会话的第一次对话，不代表初次相识';
  if (Number.isFinite(lastMessageTimestamp)) {
    if (minutes < 10) gap = '你们正在连续聊天';
    else if (minutes < 60) gap = `距上次对话已过 ${minutes} 分钟`;
    else if (minutes < 1440) gap = `距上次对话已过 ${Math.floor(minutes / 60)} 小时`;
    else gap = `距上次对话已过 ${Math.floor(minutes / 1440)} 天`;
  }
  return `本地时间 ${date.toLocaleString('zh-CN', { hour12: false })}（${period}），${gap}。`;
}

const events = {
  finished: ['pomodoro', 300, '刚结束了一轮番茄钟。'],
  skin: ['interaction', 120, '博士刚为你换了服装。'],
  landed: ['interaction', 20, '你刚被拖动并落地。'],
  touch: ['interaction', 30, '博士刚摸了摸你的头。'],
  task: ['toolActivity', 180, '一项 AI 工具任务刚完成，结果未知。'],
};

class CompanionContext {
  constructor(now = Date.now) {
    this.now = now;
    this.expires = new Map();
  }

  record(event, flags = {}) {
    if (!Object.hasOwn(events, event)) return;
    const [group, seconds] = events[event];
    if (flags[group] === false || (group === 'toolActivity' && flags[group] !== true)) return;
    this.expires.set(event, this.now() + seconds * 1000);
  }

  reset(group) {
    for (const [event, [key]] of Object.entries(events)) if (group === key) this.expires.delete(event);
  }

  describe(flags = {}, active = false) {
    const lines = active && flags.pomodoro !== false ? ['博士正在进行番茄钟专注。'] : [];
    for (const [event, [group, , text]] of Object.entries(events)) {
      if (event === 'finished' && active) continue;
      if (flags[group] === false || (group === 'toolActivity' && flags[group] !== true)) continue;
      if (this.expires.get(event) > this.now()) lines.push(text);
    }
    return lines.join('');
  }
}
module.exports = { CompanionContext, formatTimeContext };
