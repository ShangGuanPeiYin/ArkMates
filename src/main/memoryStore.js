const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const { resolveOperatorBaseId } = require('./loreStore');

function resolveThreadKey(memoryScope, operatorId, type) {
  return memoryScope === 'per-operator' && operatorId ? 'op:' + resolveOperatorBaseId(operatorId, type) : 'global';
}

function emptyThread() {
  return {
    messages: [], rollingSummary: '', facts: [],
    lastConsolidatedMessageId: null, lastConsolidatedAt: null, updatedAt: Date.now(),
  };
}

function pendingStart(thread) {
  if (!thread.lastConsolidatedMessageId) return 0;
  return thread.messages.findLastIndex((message) => message.id === thread.lastConsolidatedMessageId) + 1;
}

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu, '');
}

function mergeFact(thread, text, category, source) {
  const key = typeof text === 'string' && normalize(text);
  if (!key) return null;
  const facts = thread.facts;
  let fact = facts.find((item) => normalize(item.text) === key);
  if (fact?.source === 'manual' && source !== 'manual') return fact;
  if (fact) {
    facts.splice(facts.indexOf(fact), 1);
  } else {
    if (facts.length >= 40) {
      const auto = facts.findIndex((item) => item.source !== 'manual');
      if (auto < 0) {
        if (source === 'manual') throw new Error('已有 40 条手动记忆，请先删除一条。');
        return null;
      }
      facts.splice(auto, 1);
    }
    fact = { id: 'f_' + randomUUID(), createdAt: Date.now() };
  }
  Object.assign(fact, { text: text.trim().slice(0, 500), category, source, updatedAt: Date.now() });
  facts.push(fact);
  return fact;
}

class MemoryStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.threads = Object.create(null);
    const backup = filePath + '.bak';
    if (!fs.existsSync(filePath) && fs.existsSync(backup)) fs.renameSync(backup, filePath);
    try {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (data?.version !== 1) return;
      for (const [key, t] of Object.entries(data.threads || {})) {
        if (!Array.isArray(t?.messages) || !Array.isArray(t.facts) || typeof t.rollingSummary !== 'string') continue;
        if (!t.messages.every((m) => typeof m?.id === 'string' && typeof m.content === 'string'
          && ['user', 'assistant'].includes(m.role) && Number.isFinite(m.timestamp))) continue;
        if (!t.facts.every((f) => typeof f?.id === 'string' && typeof f.text === 'string')) continue;
        const target = key.startsWith('op:') ? resolveThreadKey('per-operator', key.slice(3)) : key;
        const previous = this.threads[target];
        if (!previous) {
          this.threads[target] = { ...emptyThread(), ...t };
          continue;
        }
        // Legacy skin threads can interleave. A single old cursor could skip pending messages.
        previous.messages = previous.messages.concat(t.messages).sort((a, b) => a.timestamp - b.timestamp);
        previous.facts = Array.from(new Map([...previous.facts, ...t.facts].map(f => [f.id, f])).values());
        previous.rollingSummary = [previous.rollingSummary, t.rollingSummary].filter(Boolean).join('\n');
        previous.updatedAt = Math.max(previous.updatedAt, t.updatedAt || 0);
        previous.lastConsolidatedMessageId = previous.lastConsolidatedAt = null;
      }
    } catch (err) {
      if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
    }
  }

  // Publish the new in-memory state only after the complete file is installed.
  _save(key, thread) {
    thread.updatedAt = Date.now();
    const data = { version: 1, threads: { ...this.threads, [key]: thread } };
    const file = this.filePath;
    const tmp = file + '.tmp';
    const backup = file + '.bak';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      fs.writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', flush: true });
      try {
        fs.renameSync(tmp, file);
      } catch (err) {
        if (!['EEXIST', 'EPERM', 'EACCES'].includes(err.code) || !fs.existsSync(file)) throw err;
        fs.renameSync(file, backup);
        try {
          fs.renameSync(tmp, file);
        } catch (installError) {
          fs.renameSync(backup, file);
          throw installError;
        }
        fs.rmSync(backup, { force: true });
      }
      this.threads[key] = thread;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  _copy(key) {
    const thread = this.threads[key] || emptyThread();
    return { ...thread, facts: structuredClone(thread.facts) };
  }

  getThread(threadKey, limit = Infinity) {
    const thread = this.threads[threadKey] || emptyThread();
    const messageCount = thread.messages.length;
    const messages = thread.messages.slice(Math.max(0, messageCount - limit));
    return {
      ...structuredClone({ ...thread, messages }), threadKey,
      stats: { messageCount, factCount: thread.facts.length, pendingConsolidationCount: messageCount - pendingStart(thread) },
    };
  }

  hasMessage(key, id) {
    return this.threads[key]?.messages.findLastIndex((message) => message.id === id) >= 0;
  }

  ensureFileExists() {
    if (!fs.existsSync(this.filePath)) {
      this._save('global', this._copy('global'));
    }
    return this.filePath;
  }

  appendMessage(key, { role, content, timestamp = Date.now(), operatorId = '', operatorName = '' }) {
    if (!['user', 'assistant'].includes(role) || typeof content !== 'string' || !content.trim()
      || !Number.isFinite(timestamp)) throw new Error('消息格式无效。');
    const thread = this._copy(key);
    const message = { id: 'm_' + randomUUID(), role, content, timestamp, operatorId, operatorName };
    thread.messages = thread.messages.concat(message);
    this._save(key, thread);
    return { ...message };
  }

  getPendingForConsolidation(key, { keepRecent = 16, minBatch = 10, maxBatch = Infinity, force = false } = {}) {
    const thread = this.threads[key] || emptyThread();
    const end = Math.max(0, thread.messages.length - (force ? 0 : keepRecent));
    const start = pendingStart(thread);
    if (end - start < (force ? 2 : minBatch)) return [];
    const count = force && end - start === maxBatch + 1 ? maxBatch - 1 : maxBatch;
    return structuredClone(thread.messages.slice(start, Math.min(end, start + count)));
  }

  applyConsolidation(key, { rollingSummary, newFacts = [], consolidatedUpToId }) {
    const thread = this._copy(key);
    const index = thread.messages.findLastIndex((message) => message.id === consolidatedUpToId);
    if (index < pendingStart(thread)) throw new Error('对话记录已变更，本次整理已取消。');
    const previous = new Set(thread.facts.map((f) => f.id));
    thread.rollingSummary = rollingSummary.trim().slice(0, 500);
    for (const f of newFacts) {
      mergeFact(thread, typeof f === 'string' ? f : f?.text, f?.category || 'note', 'auto');
    }
    thread.lastConsolidatedMessageId = consolidatedUpToId;
    thread.lastConsolidatedAt = Date.now();
    this._save(key, thread);
    return thread.facts.filter((f) => !previous.has(f.id)).length;
  }

  addFact(key, text, category = 'note', source = 'manual') {
    const thread = this._copy(key);
    const fact = mergeFact(thread, text, category, source);
    if (!fact) throw new Error('请输入有效的记忆内容。');
    this._save(key, thread);
    return { ...fact };
  }

  deleteFact(key, factId) {
    const thread = this._copy(key);
    const index = thread.facts.findIndex((f) => f.id === factId);
    if (index < 0) return false;
    thread.facts.splice(index, 1);
    this._save(key, thread);
    return true;
  }

  clearMessages(key, { keepFacts = true } = {}) {
    const thread = emptyThread();
    if (keepFacts && this.threads[key]) {
      thread.facts = structuredClone(this.threads[key].facts);
      thread.rollingSummary = this.threads[key].rollingSummary;
    }
    this._save(key, thread);
  }
}

module.exports = { MemoryStore, resolveThreadKey };
