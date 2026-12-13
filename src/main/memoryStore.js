const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const { resolveOperatorBaseId } = require('./loreStore');

function resolveThreadKey(memoryScope, operatorId, type) {
  return ['hybrid', 'per-operator'].includes(memoryScope) && operatorId ? 'op:' + resolveOperatorBaseId(operatorId, type) : 'global';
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

function mergeFact(thread, text, category, source, field = '') {
  const key = typeof text === 'string' && normalize(text);
  if (!key) return null;
  const facts = thread.facts;
  let fact = facts.find(item => field && item.key === field) || facts.find(item => normalize(item.text) === key);
  if (fact?.source === 'manual' && source !== 'manual') return fact;
  if (fact) {
    facts.splice(facts.indexOf(fact), 1);
  } else {
    if (facts.length >= 100) {
      const auto = facts.findIndex((item) => item.source !== 'manual');
      if (auto < 0) {
        if (source === 'manual') throw new Error('已有 100 条手动记忆，请先删除一条。');
        return null;
      }
      facts.splice(auto, 1);
    }
    fact = { id: 'f_' + randomUUID(), createdAt: Date.now() };
  }
  Object.assign(fact, { text: text.trim().slice(0, 500), category, source, updatedAt: Date.now() });
  if (field) fact.key = field;
  facts.push(fact);
  return fact;
}

function conversation() {
  const { facts, ...session } = emptyThread();
  return { ...session, id: randomUUID(), title: '新对话', createdAt: Date.now() };
}

function profile() {
  const session = conversation();
  return { facts: [], rollingSummary: '', activeConversationId: session.id, conversations: [session] };
}

function active(owner) {
  return owner.conversations.find(c => c.id === owner.activeConversationId);
}

function canonical(key) {
  return key.startsWith('op:') ? resolveThreadKey('hybrid', key.slice(3)) : key;
}

function ownerOf(data, key) {
  if (key === 'global') return data.global;
  if (key === 'doctor') return data.doctorProfile;
  const id = canonical(key).slice(3);
  if (!Object.hasOwn(data.operators, id)) {
    Object.defineProperty(data.operators, id, { value: profile(), enumerable: true, writable: true });
  }
  return data.operators[id];
}

function titleFor(messages) {
  return messages.find(m => m.role === 'user')?.content.trim().replace(/\s+/g, ' ').slice(0, 32) || '历史对话';
}

function migrate(data, threads, lookup) {
  // Global facts and summaries lack attribution. Keep them in the original channel.
  const names = new Map();
  for (const thread of Object.values(threads)) {
    for (const { operatorId, operatorName } of thread.messages) {
      if (!operatorId || !operatorName) continue;
      const base = resolveOperatorBaseId(operatorId);
      if (!names.has(operatorName)) names.set(operatorName, base);
      if (names.get(operatorName) !== base) names.set(operatorName, null);
    }
  }
  // A merged thread has no single valid digest cursor. Its legacy messages
  // may be summarized within this operator, never into the doctor profile.
  for (const [key, thread] of Object.entries(threads)) {
    const owner = ownerOf(data, key);
    const session = active(owner);
    owner.facts.push(...thread.facts);
    session.rollingSummary = [session.rollingSummary, thread.rollingSummary].filter(Boolean).join('\n');
    session.messages = session.messages.concat(thread.messages);
    if (key === 'global') {
      session.lastConsolidatedMessageId = thread.lastConsolidatedMessageId || null;
      session.lastConsolidatedAt = thread.lastConsolidatedAt || null;
      for (const m of thread.messages) {
        const id = m.operatorId || (names.has(m.operatorName) ? names.get(m.operatorName) : lookup(m.operatorName));
        if (id) active(ownerOf(data, 'op:' + id)).messages.push(m);
      }
    }
  }
  for (const owner of [data.global, ...Object.values(data.operators)]) {
    const c = active(owner);
    c.messages.sort((a, b) => a.timestamp - b.timestamp);
    c.createdAt = c.messages[0]?.timestamp ?? c.createdAt;
    c.updatedAt = c.messages.at(-1)?.timestamp ?? c.createdAt;
    c.title = titleFor(c.messages);
    owner.rollingSummary = c.rollingSummary;
  }
}

class MemoryStore {
  constructor(filePath, lookup = () => null) {
    this.filePath = filePath;
    this.data = { version: 2, operators: {}, global: profile(), doctorProfile: { facts: [] } };
    const backup = filePath + '.bak';
    if (!fs.existsSync(filePath) && fs.existsSync(backup)) fs.renameSync(backup, filePath);
    if (!fs.existsSync(filePath)) return;
    const bytes = fs.readFileSync(filePath);
    let data;
    try { data = JSON.parse(bytes); } catch { this.invalid = true; return; }
    if (data?.version === 2 && data.operators && Array.isArray(data.doctorProfile?.facts)
        && [data.global, ...Object.values(data.operators)].every(o => Array.isArray(o?.conversations) && active(o))) {
      this.data = data;
      return;
    }
    if (data?.version !== 1 || !data.threads || !Object.values(data.threads).every(t =>
      Array.isArray(t?.messages) && Array.isArray(t.facts) && t.messages.every(m => m?.id && typeof m.content === 'string'))) {
      this.invalid = true;
      return;
    }
    const archive = path.join(path.dirname(filePath), path.parse(filePath).name + '.v1.bak.json');
    if (!fs.existsSync(archive)) {
      fs.writeFileSync(archive + '.tmp', bytes, { flush: true });
      fs.renameSync(archive + '.tmp', archive);
    } else if (!fs.readFileSync(archive).equals(bytes)) {
      const extra = archive + '.' + randomUUID();
      fs.writeFileSync(extra + '.tmp', bytes, { flush: true });
      fs.renameSync(extra + '.tmp', extra);
    }
    migrate(this.data, data.threads, lookup);
    this._install(this.data);
  }

  _install(data) {
    if (this.invalid) throw new Error('记忆文件无法解析，已保护原文件，请先检查备份。');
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
      this.data = data;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  _copy(key) {
    const owner = ownerOf(this.data, key);
    return structuredClone({ ...(key === 'doctor' ? emptyThread() : active(owner)), facts: owner.facts });
  }

  _save(key, thread, doctorFacts) {
    const data = structuredClone(this.data);
    const owner = ownerOf(data, key);
    const { facts, ...session } = thread;
    owner.facts = facts;
    if (doctorFacts) data.doctorProfile.facts = doctorFacts;
    if (key !== 'doctor') {
      const prev = active(owner);
      Object.assign(prev, session, { updatedAt: Date.now() });
      if (prev.messages.length) prev.title = titleFor(prev.messages);
      owner.rollingSummary = prev.rollingSummary;
    }
    this._install(data);
  }

  listConversations(scope, id) {
    const owner = ownerOf(this.data, resolveThreadKey(scope, id));
    return owner.conversations.map(c => ({
      id: c.id, title: c.title, updatedAt: c.updatedAt, createdAt: c.createdAt,
      active: c.id === owner.activeConversationId, messageCount: c.messages.length,
    })).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  _sessions(scope, id, change) {
    const key = resolveThreadKey(scope, id);
    const data = structuredClone(this.data);
    const owner = ownerOf(data, key);
    change(owner);
    if (!active(owner)) throw new Error('会话已不存在');
    owner.rollingSummary = active(owner).rollingSummary;
    this._install(data);
    return this.getThread(key, 200);
  }

  createConversation(scope, id) {
    return this._sessions(scope, id, owner => {
      const c = conversation();
      owner.conversations.push(c);
      owner.activeConversationId = c.id;
    });
  }

  switchConversation(scope, id, target) {
    return this._sessions(scope, id, owner => { owner.activeConversationId = target; });
  }

  deleteConversation(scope, id, target) {
    return this._sessions(scope, id, owner => {
      owner.conversations = owner.conversations.filter(c => c.id !== target);
      if (!owner.conversations.length) owner.conversations.push(conversation());
      if (!active(owner)) owner.activeConversationId = owner.conversations.at(-1).id;
    });
  }

  commitTurn(key, conversationId, messages, replaceId) {
    const thread = this._copy(key);
    if (thread.id !== conversationId) throw new Error('会话已切换');
    if (replaceId) {
      if (thread.messages.at(-1)?.id !== replaceId) throw new Error('回复已变更');
      thread.messages.pop();
      if (thread.lastConsolidatedMessageId === replaceId) thread.lastConsolidatedMessageId = messages.at(-1).id;
    }
    thread.messages.push(...messages);
    this._save(key, thread);
  }

  getThread(threadKey, limit = Infinity) {
    const owner = ownerOf(this.data, threadKey);
    const thread = { ...active(owner), facts: owner.facts };
    const messageCount = thread.messages.length;
    const messages = thread.messages.slice(Math.max(0, messageCount - limit));
    return {
      ...structuredClone({ ...thread, messages }), threadKey, conversationId: thread.id,
      stats: { messageCount, factCount: thread.facts.length, pendingConsolidationCount: messageCount - pendingStart(thread) },
    };
  }

  hasMessage(key, id) {
    return active(ownerOf(this.data, key))?.messages.some(message => message.id === id);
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
    const thread = active(ownerOf(this.data, key));
    const end = Math.max(0, thread.messages.length - (force ? 0 : keepRecent));
    const start = pendingStart(thread);
    if (end - start < (force ? 2 : minBatch)) return [];
    const count = force && end - start === maxBatch + 1 ? maxBatch - 1 : maxBatch;
    return structuredClone(thread.messages.slice(start, Math.min(end, start + count)));
  }

  canShareBatch(scope, batch) {
    return scope === 'hybrid' && batch.length > 0 && batch.every(m => m.memoryScope === 'hybrid');
  }

  applyConsolidation(key, { rollingSummary, newFacts = [], consolidatedUpToId, share = false }) {
    const thread = this._copy(key);
    const index = thread.messages.findLastIndex((message) => message.id === consolidatedUpToId);
    if (index < pendingStart(thread)) throw new Error('对话记录已变更，本次整理已取消。');
    const doctor = structuredClone(this.data.doctorProfile);
    const previous = new Set([...thread.facts, ...doctor.facts].map(f => f.id));
    thread.rollingSummary = rollingSummary.trim().slice(0, 1200);
    for (const f of newFacts) {
      const target = share && f?.scope === 'doctor' ? doctor : thread;
      mergeFact(target, typeof f === 'string' ? f : f?.text, f?.category || 'note', 'auto', f?.key);
    }
    thread.lastConsolidatedMessageId = consolidatedUpToId;
    thread.lastConsolidatedAt = Date.now();
    this._save(key, thread, doctor.facts);
    return [...thread.facts, ...doctor.facts].filter(f => !previous.has(f.id)).length;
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
    const thread = this._copy(key);
    Object.assign(thread, { messages: [], title: '新对话', lastConsolidatedAt: null, lastConsolidatedMessageId: null });
    if (!keepFacts) {
      thread.facts = [];
      thread.rollingSummary = '';
    }
    this._save(key, thread);
  }
}

module.exports = { MemoryStore, resolveThreadKey };
