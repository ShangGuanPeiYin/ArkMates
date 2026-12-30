const { randomUUID } = require('node:crypto');
const { streamChatCompletion } = require('./llmClient');
const { buildMessages } = require('./companionPrompt');
const { resolveOperatorBaseId } = require('./loreStore');
const { resolveThreadKey } = require('./memoryStore');

class ConversationService {
  constructor({ memory, memoryId, config, entry, prepare, describe, emit, updated, react, consolidate, completed, stream = streamChatCompletion }) {
    Object.assign(this, { memory, memoryId, config, entry, prepare, describe, emit, updated, react, consolidate, completed, stream });
  }

  sendMessage(payload) { return this.startMessage(payload, false); }
  regenerateLast(payload) { return this.startMessage(payload, true); }

  startMessage({ message, requestId = randomUUID(), conversationId, operatorBaseId } = {}, regenerate = false) {
    if (this.active) throw new Error('上一条回复仍在生成。');
    const cfg = this.config();
    const { operatorId, ai } = cfg;
    if (ai.chatEnabled === false) throw new Error('AI 快捷对话已关闭。');
    if (!ai.enabled || !ai.apiBase?.trim() || !ai.apiKey?.trim()) throw new Error('请在设置的「番茄钟与对话」配置模型。');
    const entry = this.entry(operatorId);
    const base = resolveOperatorBaseId(operatorId, entry?.type);
    const key = resolveThreadKey(ai.memoryScope, this.memoryId?.(cfg) || operatorId, entry?.type);
    const thread = this.memory.getThread(key, 18);
    if ((conversationId && conversationId !== thread.id) || (operatorBaseId && operatorBaseId !== base)) {
      throw new Error('干员或会话已变更。');
    }
    const history = thread.messages;
    const previous = regenerate && history.pop();
    if (regenerate && (previous?.role !== 'assistant' || history.at(-1)?.role !== 'user' ||
        (previous.operatorId && resolveOperatorBaseId(previous.operatorId) !== base))) throw new Error('只能重生成当前干员最近的回复。');
    const prompt = regenerate ? history.pop().content : message?.trim();
    if (!prompt) throw new Error('请输入消息。');
    const identity = { operatorId, operatorName: entry?.name || operatorId, policyVersion: 2, memoryScope: ai.memoryScope };
    const token = { requestId, conversationId: thread.id, operatorBaseId: base };
    const task = this.active = { token, identity, cfg, key, previous, controller: new AbortController(),
      prompt, time: Date.now(), text: '', pending: '' };
    return this.run(task, thread, entry);
  }

  flush(task) {
    clearTimeout(task.timer);
    task.timer = null;
    if (task.pending && this.active === task) {
      this.emit('chat:stream-delta', { ...task.token, delta: task.pending });
      task.pending = '';
    }
  }

  finish(task, text, reason) {
    if (this.active !== task) return;
    this.flush(task);
    const messages = [];
    const make = (role, content, timestamp) => ({ ...task.identity, id: randomUUID(), role, content, timestamp });
    if (text) {
      if (!task.previous) messages.push(make('user', task.prompt, task.time));
      messages.push({ ...make('assistant', text, Date.now()), finishReason: reason });
      this.memory.commitTurn(task.key, task.token.conversationId, messages, task.previous?.id);
    }
    this.active = null;
    this.emit('chat:stream-end', { ...task.token, finishReason: reason, committed: !!text });
    if (!text) return;
    this.updated();
    if (reason !== 'cancelled') {
      this.react();
      // Optional output such as speech must not delay or fail a committed turn.
      Promise.resolve().then(() => this.completed?.({ ...task.token, text,
        messageId: messages.at(-1).id, config: task.cfg })).catch(error => console.warn('对话朗读启动失败', error.message));
      if (!task.previous && task.cfg.ai.autoMemory !== false && this.config().ai.autoMemory !== false) {
        void this.consolidate(task.key, task.cfg);
      }
    }
  }

  cancelRequest(requestId, preserve = true) {
    const task = this.active;
    if (!task || (requestId && task.token.requestId !== requestId)) return false;
    task.controller.abort();
    try {
      this.finish(task, preserve ? task.text.trim() : '', 'cancelled');
    } catch (error) { this.fail(task, error); }
    return true;
  }

  fail(task, error) {
    if (this.active !== task) return;
    this.flush(task);
    this.active = null;
    this.emit('chat:stream-error', { ...task.token, error: error.message, partial: task.text });
  }

  async run(task, thread, entry) {
    try {
      const { ai, operatorId } = task.cfg;
      const operatorLore = ai.persona === 'arknights' && ai.loreEnabled !== false
        ? await this.prepare(operatorId, entry?.type) : null;
      if (this.active !== task) return;
      const options = { ...ai, ...task.identity, operatorLore, prompt: task.prompt, history: thread.messages,
        rollingSummary: thread.rollingSummary, facts: thread.facts, desktopContext: this.describe(ai.context),
        doctorFacts: ai.memoryScope === 'hybrid' ? this.memory.data.doctorProfile.facts : [],
        lastMessageTimestamp: thread.messages.at(-1)?.timestamp, skinLabel: entry?.isDefault ? '' : entry?.skinLabel,
        signal: task.controller.signal };
      const result = await this.stream(options, buildMessages(options), { onDelta: delta => {
        if (this.active !== task) return;
        task.text += delta;
        task.pending += delta;
        task.timer ??= setTimeout(() => this.flush(task), 35);
      } });
      this.finish(task, result.text, result.finishReason || 'stop');
      return result.text;
    } catch (error) { this.fail(task, error); }
  }
}

module.exports = { ConversationService };
