/**
 * Lightweight OpenAI-compatible chat client for optional desktop pet conversation.
 * Uses Node 24 built-in fetch — zero external SDK dependencies.
 */
async function chatWithPet({ apiBase, apiKey, model, persona, operatorName, history, userMessage }) {
  if (!apiKey || !apiBase) {
    throw new Error('请先在设置里填写 AI 模型 API Key 和接口地址。');
  }

  const base = apiBase.replace(/\/+$/, '');
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

  const systemPrompt =
    persona === 'arknights'
      ? `你是《明日方舟》的干员「${operatorName || '阿米娅'}」，正在博士的电脑桌面上担任贴心小助手。请保持简洁、温和、有干员性格特点的中文回复（通常控制在 120 字以内，适合桌面气泡阅读；需要写代码或步骤时再展开）。`
      : `你是一个运行在用户桌面上的精简高效 AI 助手，请用简洁清晰的中文直接回答问题，适合在桌面气泡框中快速阅读。`;

  const messages = [
    { role: 'system', content: systemPrompt },
    ...(Array.isArray(history) ? history.slice(-8) : []),
    { role: 'user', content: userMessage },
  ];

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || 'deepseek-chat',
      messages,
      temperature: 0.7,
      max_tokens: 600,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`接口请求失败 (${resp.status}): ${errText.slice(0, 160)}`);
  }

  const json = await resp.json();
  const reply = json?.choices?.[0]?.message?.content;
  if (!reply) {
    throw new Error('模型未返回有效文本。');
  }
  return reply.trim();
}

module.exports = { chatWithPet };
