const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { streamChatCompletion } = require('../src/main/llmClient');
const { ConversationService } = require('../src/main/conversationService');
const { MemoryStore } = require('../src/main/memoryStore');
const { ConfigStore, normalizeConfig } = require('../src/main/configStore');

const ai = { apiKey:'mock', enabled:true, apiBase:'https://api.deepseek.com/v1', model:'deepseek-flash' };
const sse = data => ({ok:true, body:(async function*() {
  for (const byte of Buffer.from(data)) yield Uint8Array.of(byte);
})()});
const delta = 'data: {"choices":[\r\ndata: {"delta":{"content":"中文🌟"}}]}\r\n\r\n';
test('local timeouts persist, clamp and default for existing configurations', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-timeout-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const store = new ConfigStore(file);
  assert.equal(store.getAll().ai.localTimeoutSeconds, 600);
  store.update({ ai: { localTimeoutSeconds: 900 } });
  assert.equal(new ConfigStore(file).getAll().ai.localTimeoutSeconds, 900);
  for (const [value, expected] of [[null, 600], [-5, 10], [5000, 3600], [12.6, 13]]) {
    assert.equal(normalizeConfig({ ai: { localTimeoutSeconds: value } }).ai.localTimeoutSeconds, expected);
  }
});

test('local prompt processing and slow tokens can outlast the old first, idle and total deadlines', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', () => assert.fail('unexpected fixed deadline'));
  for (const host of ['localhost', '127.0.0.1', '[::1]', '192.168.1.8', '172.16.1.1', '10.2.0.1', 'model.local']) {
    const result = await streamChatCompletion({ ...ai, apiBase: 'http://' + host + ':1234/v1',
      fetchImpl: async (_, { signal }) => {
        t.mock.timers.tick(350000);
        signal.throwIfAborted();
        return { ok: true, body: (async function* () {
          yield Buffer.from(delta);
          t.mock.timers.tick(350000);
          yield Buffer.from('data: [DONE]\n\n');
        })() };
      } }, []);
    assert.equal(result.text, '中文🌟');
  }
});

test('local timeout covers stalled SSE, JSON and non-stream fallback without hiding manual stops', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const local = { ...ai, apiBase: 'http://localhost:11434/v1', localTimeoutSeconds: 55 };
  for (const mode of ['sse', 'json', 'fallback', 'off']) {
    const fetchImpl = async (_, { body }) => {
      if (mode === 'fallback' && JSON.parse(body).stream) {
        return { ok: false, status: 400, text: async () => 'stream not supported' };
      }
      if (mode === 'sse') return { ok: true, body: (async function* () {
        yield Buffer.from(delta);
        t.mock.timers.tick(55001);
        yield Buffer.from('data: [DONE]\n\n');
      })() };
      return { ok: true, json: async () => {
        t.mock.timers.tick(55001);
        return { choices: [{ message: { content: 'late' } }] };
      } };
    };
    await assert.rejects(streamChatCompletion({ ...local, streaming: mode !== 'off', fetchImpl }, []), /55 秒.*高级对话/);
  }
  const controller = new AbortController();
  await assert.rejects(streamChatCompletion({ ...local, signal: controller.signal, fetchImpl: async (_, { signal }) => {
    controller.abort(new Error('manual stop'));
    signal.throwIfAborted();
  } }, []), /manual stop/);
});

test('public models retain the 40 second first-text deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const apiBase of [ai.apiBase, 'https://localhost.example.org', 'https://172.32.0.1']) {
    await assert.rejects(streamChatCompletion({ ...ai, apiBase, localTimeoutSeconds: 600, fetchImpl: async (_, { signal }) => {
      t.mock.timers.tick(40001);
      signal.throwIfAborted();
    } }, []), /模型请求超时/);
  }
});

test('SSE split on every byte, multiline data, usage-only chunk, length and DONE', async () => {
  const chunks = [];
  const result = await streamChatCompletion({ ...ai, fetchImpl: async (_,options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.stream,true);
    assert.deepEqual(payload.thinking,{type:'disabled'});
    return sse(': keepalive\n\n'+delta+'data: {"choices":[{"finish_reason":"length"}]}\n\ndata: {"usage":{"total_tokens":42}}\n\ndata: [DONE]\n\n');
  } }, [], {onDelta:d=>chunks.push(d)});
  assert.deepEqual(chunks,['中文🌟']);
  assert.equal(result.finishReason,'length');
  assert.equal(result.usage.total_tokens,42);
});

test('unsupported stream falls back exactly once, direct JSON never double bills', async () => {
  for (const unsupported of [true,false]) {
    const calls = [];
    const result = await streamChatCompletion({...ai,fetchImpl:async (_,options)=>{
      calls.push(JSON.parse(options.body).stream);
      if (unsupported && calls.length===1) return {ok:false,status:400,text:async()=>'stream not supported'};
      return Response.json({choices:[{message:{content:'ok'}}]});
    }},[]);
    assert.equal(result.text,'ok');
    assert.deepEqual(calls,unsupported?[true,undefined]:[true]);
  }
});

test('no replay for auth, quota, transport failure, partial text or explicit abort', async () => {
  for (const status of [401,403,429,500,200]) {
    let calls=0;
    await assert.rejects(streamChatCompletion({...ai,fetchImpl:async()=>{
      calls++;
      return status===200?sse(delta):{ok:false,status,text:async()=>'stream unsupported'};
    }},[]));
    assert.equal(calls,1);
  }
  let called=false;
  await assert.rejects(streamChatCompletion({...ai,signal:AbortSignal.abort(),fetchImpl:async()=>{called=true;}},[]));
  assert.equal(called,false);
});

function setup(t,stream) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ark-conversation-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const memory=new MemoryStore(path.join(dir,'memory.json'));
  const events=[];
  const cfg={ai:{...ai,memoryScope:'hybrid'},operatorId:'010_chen'};
  const service=new ConversationService({memory,config:()=>cfg,entry:()=>({name:'陈'}),
    describe:()=>'',emit:(event,data)=>events.push({event,data}),react:()=>events.push({event:'react'}),
    updated:()=>{},consolidate:()=>events.push({event:'digest'}),stream});
  return {service,events,memory,cfg,thread:()=>memory.getThread('op:010_chen')};
}

test('one atomic commit per response, regenerate replaces only last reply and skips digest',async t=>{
  let n=0;
  const {service,events,memory,thread}=setup(t,async(_,messages,cb)=>{
    assert.equal(messages.filter(m=>m.role==='user').length,1);
    cb.onDelta('回');cb.onDelta('答');
    return {text:'回答'+(++n),finishReason:'stop'};
  });
  const save=t.mock.method(memory,'_install');
  await service.sendMessage({message:'你好'});
  assert.equal(save.mock.callCount(),1);
  const original=thread().messages[0];
  await service.regenerateLast({});
  assert.equal(thread().messages.length,2);
  assert.deepEqual(thread().messages[0],original);
  assert.equal(thread().messages[1].content,'回答2');
  assert.equal(events.filter(e=>e.event==='digest').length,1);
  assert.equal(events.filter(e=>e.event==='react').length,2);
  assert.equal(events.filter(e=>e.event==='chat:stream-delta').length,2);
});

test('stop saves partial once; invalidation drops late chunks and writes nothing to either session',async t=>{
  for (const preserve of [true,false]) {
    let release;
    const {service,events,memory,thread}=setup(t,async(o,_,cb)=>{
      cb.onDelta('半句');
      await new Promise(r=>{release=r;});
      assert.ok(o.signal.aborted);
      cb.onDelta('幽灵');
      return {text:'幽灵'};
    });
    const original=thread().id;
    const done=service.sendMessage({message:'你好',requestId:'one'});
    assert.equal(service.cancelRequest('wrong'),false);
    service.cancelRequest('one',preserve);
    memory.createConversation('hybrid','010_chen');
    release();await done;
    assert.equal(thread().messages.length,0);
    memory.switchConversation('hybrid','010_chen',original);
    assert.deepEqual(thread().messages.map(m=>m.content),preserve?['你好','半句']:[]);
    assert.ok(!JSON.stringify(events).includes('幽灵'));
    assert.ok(!events.some(e=>e.event==='react'));
  }
});

test('broken stream keeps partial for UI retry, never commits a failed turn',async t=>{
  const {service,events,thread}=setup(t,async(_,__,cb)=>{cb.onDelta('片段');throw Error('断开');});
  await service.sendMessage({message:'问题'});
  assert.equal(events.at(-1).data.partial,'片段');
  assert.equal(thread().messages.length,0);
});

test('disabled chat refuses new and regenerated turns before contacting the model', t => {
  const { service, cfg, thread } = setup(t, assert.fail);
  cfg.ai.chatEnabled = false;
  assert.throws(() => service.sendMessage({ message: '你好' }), /快捷对话已关闭/);
  assert.throws(() => service.regenerateLast(), /快捷对话已关闭/);
  assert.deepEqual(thread().messages, []);
});

test('optional speech runs after text is committed and never holds up the reply', async t => {
  const { service, thread } = setup(t, async () => ({ text: '（点头）你好。', finishReason: 'stop' }));
  const calls = [];
  service.completed = payload => {
    assert.equal(thread().messages.at(-1).content, payload.text);
    calls.push(payload);
    return new Promise(() => {});
  };
  await service.sendMessage({ message: '你好' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].messageId, thread().messages.at(-1).id);
  assert.equal(thread().messages.at(-1).content, '（点头）你好。');
  assert.equal(service.active, null);
});
