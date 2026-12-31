const { randomUUID } = require('node:crypto');
const { splitSpeechText } = require('./speechText');

const MAX_AUDIO_BYTES = 32 * 1024 * 1024;
let transport;
function speechFetch(url, options) {
  const { Agent, fetch } = require('undici');
  transport ??= new Agent({ headersTimeout: 0, bodyTimeout: 0 });
  return fetch(url, { ...options, dispatcher: transport });
}

function resolveTtsSettings(config) {
  const defaults = config.tts || {};
  const override = config.pets?.find(pet => pet.id === config.activePetId)?.ttsOverride || {};
  return { ...defaults, voice: override.voice?.trim() || defaults.voice,
    autoRead: typeof override.autoRead === 'boolean' ? override.autoRead : defaults.autoRead !== false };
}

function speechEndpoint(base) {
  let url;
  try { url = new URL(typeof base === 'string' ? base.trim() : ''); } catch {}
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw new Error('请填写有效的语音合成 HTTP 或 HTTPS 接口地址。');
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (!url.pathname.endsWith('/audio/speech')) url.pathname += '/audio/speech';
  url.hash = '';
  return url.href;
}

async function requestSpeech(settings, text, { fetchImpl = speechFetch, signal } = {}) {
  const url = speechEndpoint(settings.apiBase);
  const model = typeof settings.model === 'string' ? settings.model.trim() : '';
  const voice = typeof settings.voice === 'string' ? settings.voice.trim() : '';
  if (!model || !voice) throw new Error('请填写语音合成的模型名称和声线 ID。');
  const headers = { 'Content-Type': 'application/json' };
  if (typeof settings.apiKey === 'string' && settings.apiKey.trim()) headers.Authorization = 'Bearer ' + settings.apiKey.trim();
  const response = await fetchImpl(url, { method: 'POST', headers, signal,
    body: JSON.stringify({ model, voice, input: text, response_format: 'wav' }) });
  if (!response.ok) {
    const hint = { 400: '请检查模型名称、声线和请求参数。', 401: '请检查语音合成 API Key。',
      403: '语音合成接口拒绝访问。', 404: '请检查语音合成接口地址。',
      429: '语音合成接口繁忙或请求受限，请稍后重试。', 503: '语音合成后端尚未就绪。' };
    throw new Error('语音合成失败 (' + response.status + ')，' + (hint[response.status] || '请检查后端状态或稍后重试。'));
  }
  if (Number(response.headers?.get('content-length')) > MAX_AUDIO_BYTES) throw new Error('语音合成返回的音频过大。');
  const parts = [];
  let size = 0;
  if (!response.body) throw new Error('语音合成接口未返回音频。');
  for await (const part of response.body) {
    signal?.throwIfAborted();
    size += part.byteLength;
    if (size > MAX_AUDIO_BYTES) throw new Error('语音合成返回的音频过大。');
    parts.push(Buffer.from(part));
  }
  signal?.throwIfAborted();
  const data = Buffer.concat(parts);
  if (data.length < 12 || data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('语音合成接口未返回有效的 WAV 音频。');
  }
  return new Uint8Array(data);
}

class TtsService {
  constructor({ emit, fetchImpl, playbackTimeoutMs = 600000 }) {
    Object.assign(this, { emit, fetchImpl, playbackTimeoutMs });
    this.tails = new Map();
    this.inflight = new Set();
  }

  state(task, state, error) {
    try {
      this.emit(task.owner, 'tts:state', { ...task.metadata, id: task.id, state, ...(error ? { error } : {}) });
      return true;
    } catch { return false; }
  }

  read({ text, settings, owner, metadata = {} }) {
    this.cancel();
    if (!settings.enabled) return Promise.resolve({ ok: false, error: '请先在设置中启用对话朗读。' });
    const chunks = splitSpeechText(text);
    if (!chunks.length) return Promise.resolve({ ok: false, error: '这条消息没有可朗读的正文。' });
    let resolve;
    const done = new Promise(finish => { resolve = finish; });
    const task = this.active = { id: randomUUID(), settings, chunks, owner, metadata, resolve };
    task.onDestroyed = () => this.cancel(owner);
    owner?.once?.('destroyed', task.onDestroyed);
    if (!this.state(task, 'queued')) {
      this.finish(task, { ok: false, error: '朗读窗口已关闭。' }, 'error');
      return done;
    }
    // A stopped request may still be executing on a local inference backend.
    // Drain that HTTP response before starting the next one, without playing it.
    let endpoint;
    try { endpoint = speechEndpoint(settings.apiBase); } catch (error) {
      this.finish(task, { ok: false, error: error.message }, 'error');
      return done;
    }
    const tail = (this.tails.get(endpoint) || Promise.resolve()).catch(() => {}).then(() => this.run(task));
    this.tails.set(endpoint, tail);
    tail.finally(() => { if (this.tails.get(endpoint) === tail) this.tails.delete(endpoint); });
    return done;
  }

  finish(task, result, state = 'idle') {
    task.owner?.removeListener?.('destroyed', task.onDestroyed);
    task.resolve(result);
    if (this.active !== task) return;
    this.active = null;
    this.state(task, state, result.error);
  }

  cancel(owner) {
    const task = this.active;
    if (!task || (owner && owner !== task.owner)) return false;
    task.cancelled = true;
    task.playback?.resolve();
    this.finish(task, { ok: false, cancelled: true });
    return true;
  }

  acknowledge(owner, payload = {}) {
    if (!payload || typeof payload !== 'object') return false;
    const { id, index, error } = payload;
    const task = this.active;
    if (!task || task.owner !== owner || task.id !== id || !task.playback ||
        !Number.isInteger(index) || task.playback.index !== index) return false;
    if (error) task.playback.reject(new Error('语音播放失败，请检查音频输出设备。'));
    else task.playback.resolve();
    return true;
  }

  async run(task) {
    if (task.cancelled) return;
    try {
      for (let index = 0; index < task.chunks.length; index++) {
        if (task.cancelled) return;
        this.state(task, 'synthesizing');
        const controller = new AbortController();
        this.inflight.add(controller);
        const seconds = Number.isFinite(task.settings.timeoutSeconds)
          ? Math.max(10, Math.min(3600, task.settings.timeoutSeconds)) : 600;
        const timer = setTimeout(() => controller.abort(), seconds * 1000);
        let data;
        try {
          data = await requestSpeech(task.settings, task.chunks[index], { fetchImpl: this.fetchImpl, signal: controller.signal });
        } catch (error) {
          if (controller.signal.aborted) throw new Error('语音合成超时，可在设置中延长等待时间。');
          if (error instanceof TypeError) throw new Error('无法连接语音合成接口，请检查地址与后端是否启动。');
          throw error;
        } finally {
          clearTimeout(timer);
          this.inflight.delete(controller);
        }
        if (task.cancelled) return;
        this.state(task, 'playing');
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('语音播放超时，请重试。')), this.playbackTimeoutMs);
          task.playback = { index, resolve: () => { clearTimeout(timeout); resolve(); },
            reject: error => { clearTimeout(timeout); reject(error); } };
          try {
            this.emit(task.owner, 'tts:audio', { id: task.id, index, data, mime: 'audio/wav',
              volume: Math.max(0, Math.min(1, task.settings.volume ?? 0.65)) });
          } catch (error) { task.playback.reject(error); }
        });
        task.playback = null;
      }
      this.finish(task, { ok: true });
    } catch (error) {
      if (!task.cancelled) this.finish(task, { ok: false, error: error.message }, 'error');
    }
  }

  dispose() {
    this.cancel();
    for (const controller of this.inflight) controller.abort();
  }
}

module.exports = { TtsService, resolveTtsSettings, speechEndpoint, requestSpeech };
