import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HarnessAgent } from '@ai-sdk/harness/agent';
import { z } from 'zod';
import { readJson, readReply } from '../shared/json.ts';
import { StopError } from '../shared/tutor.ts';
import { detect, tidyUrl } from '../shared/detect.ts';
import { EFFORT_DEFAULTS, ENGINES, forRole, isAdaptive, NO_MODELS, oneEach, REVIEW_EFFORT_DEFAULTS, settingsProblem, type Engine } from '../shared/settings.ts';
import { createRelay } from '../server/relay.ts';
import { explain } from '../server/engines.ts';
import type { Saved } from '../server/settings.ts';

const dir = await mkdtemp(join(tmpdir(), 'shixue-'));
process.env.DATA_DIR = dir;
process.env.AGENT_WORKSPACE = join(dir, 'work');
const { loadSettings, saveSettings, viewSettings, withKey } = await import('../server/settings.ts');
const { generateObject, generateWith } = await import('../server/agent.ts');
const ask = { schema: z.object({ ok: z.boolean(), say: z.string() }), instructions: '规则', prompt: '问题' };

test('读 JSON：围栏、前后的话、没转义的公式', () => {
  assert.deepEqual(readJson('好的：\n```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(readJson(String.raw`{"a":"$\sqrt{2}$ \"x\" \\alpha 换行\n"}`), { a: '$\\sqrt{2}$ "x" \\alpha 换行\n' });
  assert.throws(() => readJson('没有'));
});

test('读分段的回复：以最后一段为准，草稿不算；拆开写的接起来', () => {
  const read = (...parts: string[]) => readReply(parts, x => z.object({ a: z.string() }).parse(x));
  assert.deepEqual(read('{"a":"好"}'), { a: '好' });
  assert.deepEqual(read('{"a":"换一段更专', '{"a":"新"}'), { a: '新' }, '没写完就重写');
  assert.deepEqual(read('{"a":"占位"}', '上面那份是草稿，以下面为准：{"a":"新"}'), { a: '新' }, '写完又作废');
  assert.deepEqual(read('{"a":"前', '后"}'), { a: '前后' });
  assert.deepEqual(read('{"a":"好"}', '写完了。'), { a: '好' });
  assert.throws(() => read('{"a":"坏', '{"b":1}'));
  assert.throws(() => read());
});

test('设置：密钥不给界面，不填沿用，换了服务器就不带过去', async () => {
  const s = await loadSettings();
  assert.deepEqual([s.engine, s.models.claude, s.reviewers.claude, s.efforts.claude, s.reviewEfforts.claude], ['claude', 'claude-opus-5-6', 'claude-sonnet-5-6', 'low', 'medium']);
  const custom = { protocol: 'openai-completions' as const, baseUrl: 'http://a.test/v1' };
  await saveSettings({ ...s, engine: 'custom', models: { ...s.models, custom: 'm' }, custom, apiKey: 'secret' });
  assert.equal((await stat(join(dir, 'settings.json'))).mode & 0o777, process.platform === 'win32' ? 0o666 : 0o600);
  const { apiKey: _, ...input } = await loadSettings();
  assert.deepEqual(viewSettings(await loadSettings()), { ...input, hasKey: true });
  assert.equal((await withKey(input)).apiKey, 'secret');
  assert.equal((await withKey({ ...input, apiKey: '' })).apiKey, '');
  assert.equal((await withKey({ ...input, custom: { ...custom, baseUrl: 'http://b.test/v1' } })).apiKey, '');
  assert.equal(settingsProblem(input), null);
  assert.ok(settingsProblem({ ...input, custom: { ...custom, baseUrl: 'a.test' } }));
  await writeFile(join(dir, 'settings.json'), '{坏了');
  await assert.rejects(generateObject(ask), /设置文件/);
});

const base: Saved = {
  engine: 'custom', apiKey: 'k', custom: { protocol: 'openai-completions', baseUrl: '' },
  efforts: { ...EFFORT_DEFAULTS }, reviewEfforts: { ...REVIEW_EFFORT_DEFAULTS },
  // 故意和官方模型同名：不能因此发去官方地址
  models: { claude: '', codex: '', opencode: '', pi: '', custom: 'claude-opus-5-5' },
  reviewers: NO_MODELS,
};

const interrupted = [
  { type: 'text-start' }, { type: 'text-delta', text: '{"ok":true,' },
  { type: 'finish-step', finishReason: 'content-filter' },
];
const stop = { type: 'finish', finishReason: 'stop' };

test('回复被拦截后又补了说明，仍提示安全检查，不暂停整门课', async t => {
  const fullStream = [...interrupted, { type: 'text-start' }, { type: 'text-delta', text: '这一节没有生成完。' }, stop];
  const stream = t.mock.method(HarnessAgent.prototype, 'stream', async () => ({ fullStream }));
  await assert.rejects(generateWith(base, ask), e => {
    assert.ok(e instanceof Error && !(e instanceof StopError));
    assert.match(e.message, /安全检查.*拦截.*误判.*设置.*更换模型.*其他内容/);
    return true;
  });
  assert.equal(stream.mock.callCount(), 1);
});

test('回复被拦截后从头写完，用新的一段，进度也从头算', async t => {
  let fullStream: unknown[] = [...interrupted, { type: 'text-start' }, { type: 'text-delta', text: '{"ok":false,' }, { type: 'text-delta', text: '"say":"新"}' }, { type: 'finish-step', finishReason: 'stop' }, stop];
  t.mock.method(HarnessAgent.prototype, 'stream', async () => ({ fullStream }));
  const progress: string[] = [];
  assert.deepEqual(await generateWith(base, { ...ask, onText: s => progress.push(s) }), { ok: false, say: '新' });
  assert.deepEqual(progress, ['{"ok":true,', '{"ok":false,', '{"ok":false,"say":"新"}']);

  // 拦截后重写完又跟了说明或空白段，或重写本身分成两段，不应被前面截断的草稿破坏
  for (const tail of [
    [{ type: 'text-start' }, { type: 'text-delta', text: '{"ok":false,"say":"新"}' }, { type: 'text-start' }, { type: 'text-delta', text: '写完了。' }],
    [{ type: 'text-start' }, { type: 'text-delta', text: '{"ok":false,"say":"新"}' }, { type: 'text-start' }],
    [{ type: 'text-start' }, { type: 'text-delta', text: '{"ok":false,' }, { type: 'text-start' }, { type: 'text-delta', text: '"say":"新"}' }],
  ]) {
    fullStream = [...interrupted, ...tail, { type: 'finish-step', finishReason: 'stop' }, stop];
    assert.deepEqual(await generateWith(base, ask), { ok: false, say: '新' });
  }
});

test('只有最终结束原因时也能识别拦截，不凭回复里的文字猜', async t => {
  let fullStream: unknown[] = [{ type: 'text-start' }, { type: 'text-delta', text: '无法继续' }, { type: 'finish', finishReason: 'content-filter' }];
  t.mock.method(HarnessAgent.prototype, 'stream', async () => ({ fullStream }));
  await assert.rejects(generateWith(base, ask), /内容被模型的安全检查拦截/);
  fullStream = [{ type: 'text-start' }, { type: 'text-delta', text: '被安全检查拦截' }, stop];
  await assert.rejects(generateWith(base, ask), /模型返回格式错误/);
  // 流里同时有鉴权错误时仍按原错误中断，不被安全检查提示吞掉
  fullStream = [...interrupted, { type: 'error', error: new Error('401 Unauthorized') }, stop];
  await assert.rejects(generateWith(base, ask), e => e instanceof StopError && /密钥无效/.test(e.message));
});

test('自定义接口报错即使回显了密钥，也不把它传给界面', () => {
  const apiKey = 'sk-test-only-secret';
  const saved = { ...base, apiKey };
  assert.equal(explain(saved, new Error(`401 Unauthorized: ${apiKey}`)).message, '密钥无效，请在「设置」中检查');
  assert.equal(explain(saved, `Bearer ${apiKey} failed: ${apiKey}`).message, 'Bearer *** failed: ***');
});

test('出题和审核各用各的模型和思考等级，没填审核模型就用出题的', () => {
  const of = (s: Saved) => ([undefined, 'write', 'draw', 'proof', 'check'] as const).map(r => { const x = forRole(s, r); return `${x.models[s.engine]} ${x.efforts[s.engine]}`; });
  for (const engine of Object.keys(ENGINES) as Engine[]) {
    const s: Saved = { ...base, engine, models: { ...NO_MODELS, [engine]: 'm' }, efforts: { ...EFFORT_DEFAULTS, [engine]: 'low' }, reviewEfforts: { ...EFFORT_DEFAULTS, [engine]: 'low' } };
    assert.deepEqual([of(s), oneEach(s)], [Array(5).fill('m low'), ['write']]);
    const two = { ...s, reviewers: { ...NO_MODELS, [engine]: 'r' } };
    assert.deepEqual([of(two), oneEach(two)], [['m low', 'm low', 'm low', 'r low', 'r low'], ['write', 'proof']]);
    const slow = { ...s, reviewEfforts: { ...s.reviewEfforts, [engine]: 'high' as const } };
    assert.deepEqual([of(slow), oneEach(slow)], [['m low', 'm low', 'm low', 'm high', 'm high'], ['write', 'proof']]);
  }
});

/** 假的模型服务。 */
async function fakeModel(run: (url: string, seen: { url: string; headers: Record<string, unknown>; body: any }[], fail: (status: number) => void) => Promise<void>) {
  const seen: { url: string; headers: Record<string, unknown>; body: any }[] = [];
  let status = 200;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', d => (raw += d)).on('end', () => {
      seen.push({ url: req.url!, headers: req.headers, body: JSON.parse(raw || '{}') });
      if (status !== 200) return void res.writeHead(status, { 'content-type': 'application/json' }).end('{"error":{"message":"Unauthorized"}}');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const parts = ['{"ok":true,', '"say":"hi"}'];
      if (req.url!.endsWith('/chat/completions')) {
        const chunk = (delta: object, finish_reason: string | null = null) => res.write(`data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
        for (const content of parts) chunk({ role: 'assistant', content });
        chunk({}, 'stop');
        res.end('data: [DONE]\n\n');
      } else {
        const send = (e: { type: string; [k: string]: unknown }) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
        send({ type: 'message_start', message: { id: '1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
        send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
        for (const text of parts) send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
        send({ type: 'content_block_stop', index: 0 });
        send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
        send({ type: 'message_stop' });
        res.end();
      }
    });
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, s => { status = s; });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

test('自定义接口：两种协议都走 harness，发到填的地址，不带任何工具', () => fakeModel(async (url, seen, fail) => {
  let last = '';
  const openai: Saved = { ...base, custom: { protocol: 'openai-completions', baseUrl: `${url}/v1/` } };
  assert.deepEqual(await generateWith(openai, { ...ask, onText: t => { last = t; } }), { ok: true, say: 'hi' });
  assert.equal(last, '{"ok":true,"say":"hi"}');
  const anthropic: Saved = { ...base, custom: { protocol: 'anthropic-messages', baseUrl: `${url}/v1` } };
  assert.deepEqual(await generateWith(anthropic, ask), { ok: true, say: 'hi' });

  assert.deepEqual(seen.map(r => r.url.split('?')[0]), ['/v1/chat/completions', '/v1/messages']);
  assert.ok(seen.every(r => r.headers.authorization === 'Bearer k' && r.body.model === 'claude-opus-5-5'));
  assert.ok(seen.every(r => !r.body.tools?.length), '不该给模型任何工具');
  assert.ok(seen.every(r => JSON.stringify(r.body).includes('规则')));

  // 没填密钥就什么密钥都不带
  seen.length = 0;
  for (const s of [openai, anthropic]) assert.deepEqual(await generateWith({ ...s, apiKey: '' }, ask), { ok: true, say: 'hi' });
  assert.equal(seen.length, 2);
  assert.ok(seen.every(r => !('authorization' in r.headers) && !('x-api-key' in r.headers)));

  fail(401);
  await assert.rejects(generateWith(openai, ask), /密钥无效/);
}));

test('OpenCode 和 Pi：在本机跑通，不给模型任何工具', () => fakeModel(async (url, seen) => {
  // 换掉主目录，免得读到你自己的登录
  const before = { ...process.env };
  Object.assign(process.env, { HOME: dir, USERPROFILE: dir, XDG_DATA_HOME: join(dir, 'xdg'), ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: url });
  for (const k of ['AI_GATEWAY_API_KEY', 'VERCEL_OIDC_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY']) delete process.env[k];
  try {
    for (const engine of ['opencode', 'pi'] as const) {
      seen.length = 0;
      assert.deepEqual(await generateWith({ ...base, engine }, ask), { ok: true, say: 'hi' }, engine);
      assert.ok(seen.length && seen.every(r => !r.body.tools?.length), engine);
    }
  } finally {
    process.env = before;
  }
}));

test('OpenCode 的核心包只能有一份，否则它绕过沙箱会话直接看本机文件', async () => {
  const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
  assert.deepEqual(Object.keys(lock.packages).filter(k => k.endsWith('@opencode/core')), ['node_modules/@opencode/core']);
});

test('本机转发：只认占位密钥，只转到规则里的地址', () => fakeModel(async (url, seen) => {
  const relay = createRelay();
  const rule = { match: { host: '127.0.0.1', path: { startsWith: '/api' }, headers: [{ key: { exact: 'Authorization' }, value: { exact: 'Bearer fake' } }] }, transform: { headers: { Authorization: 'Bearer real', 'X-Account': 'me' } } };
  const command = await relay.rewrite(`run --url="${url}/api"`, [rule]);
  const at = /http:[^"]+/.exec(command)![0];
  assert.ok(!command.includes(url) && !command.includes('real'));
  const post = (path: string, key: string) => fetch(at + path, { method: 'POST', body: '{}', headers: { authorization: `Bearer ${key}` } });
  assert.equal((await post('/messages', 'wrong')).status, 403);
  assert.equal(seen.length, 0);
  const got = await post('/messages?a=1', 'fake');
  assert.match(await got.text(), /message_stop/);
  assert.deepEqual([seen[0].url, seen[0].headers.authorization, seen[0].headers['x-account']], ['/api/messages?a=1', 'Bearer real', 'me']);
  relay.close();
}));

test('整理接口地址', () => {
  assert.equal(tidyUrl(' api.a.com/v1/chat/completions '), 'https://api.a.com/v1');
  assert.equal(tidyUrl('localhost:11434/'), 'http://localhost:11434');
  assert.equal(tidyUrl('192.168.1.5:8000/v1/models?x=1'), 'http://192.168.1.5:8000/v1');
  assert.equal(tidyUrl('https://a.com/anthropic/v1/messages'), 'https://a.com/anthropic/v1');
  assert.equal(tidyUrl(''), '');
});

/** 按「方法 路径」回答的假接口；没列出的都是 404。 */
async function fakeApi(routes: Record<string, (h: Record<string, unknown>) => [number, unknown]>, run: (url: string) => Promise<void>) {
  const server = createServer((req, res) => {
    const [status, body] = routes[`${req.method} ${req.url!.split('?')[0]}`]?.(req.headers) ?? [404, { error: 'not found' }];
    res.writeHead(status, status === 302 ? { location: String(body) } : { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally { server.close(); server.closeAllConnections(); }
}
const find = (url: string, key = '') => detect(url, key, () => '连不上');
const openaiList = { object: 'list', data: [{ id: 'b', object: 'model' }, { id: 'a', object: 'model' }] };
const claudeList = { data: [{ type: 'model', id: 'claude' }], has_more: false };
const claudeError = { type: 'error', error: { type: 'invalid_request_error', message: 'x' } };
const bad = (): [number, unknown] => [400, { error: { message: 'model is required' } }];

test('识别接口：OpenAI，无密钥，自动补 /v1', () => fakeApi({ 'GET /v1/models': () => [200, openaiList], 'POST /v1/chat/completions': bad, 'POST /v1/messages': bad }, async url => {
  const want = { protocol: 'openai-completions', baseUrl: `${url}/v1`, models: ['a', 'b'], denied: false };
  assert.deepEqual(await find(url), want);
  assert.deepEqual(await find(`${url}/v1/`), want);
}));

test('识别接口：版本号不是 v1、没有版本号', async () => {
  await fakeApi({ 'GET /api/v4/models': () => [200, openaiList], 'POST /api/v4/chat/completions': bad }, async url => assert.equal((await find(`${url}/api/v4`)).baseUrl, `${url}/api/v4`));
  await fakeApi({ 'GET /models': () => [200, openaiList], 'POST /chat/completions': bad }, async url => assert.equal((await find(url)).baseUrl, url));
});

test('识别接口：Anthropic，密钥对错都能认出来', () => fakeApi({
  'GET /v1/models': h => (h['x-api-key'] === 'k' ? [200, claudeList] : [401, claudeError]),
  'POST /v1/messages': h => (h['x-api-key'] === 'k' ? [400, claudeError] : [401, claudeError]),
  'POST /v1/chat/completions': () => [401, claudeError],
}, async url => {
  assert.deepEqual(await find(`${url}/v1`, 'k'), { protocol: 'anthropic-messages', baseUrl: url, models: ['claude'], denied: false });
  assert.deepEqual(await find(url), { protocol: 'anthropic-messages', baseUrl: url, models: [], denied: true });
}));

test('识别接口：没有模型列表的 Anthropic 兼容接口；空的 Ollama', async () => {
  await fakeApi({ 'POST /anthropic/v1/messages': bad }, async url => assert.deepEqual(await find(`${url}/anthropic`), { protocol: 'anthropic-messages', baseUrl: `${url}/anthropic`, models: [], denied: false }));
  await fakeApi({ 'GET /v1/models': () => [200, { object: 'list', data: null }], 'POST /v1/chat/completions': bad, 'POST /v1/messages': bad }, async url => assert.deepEqual(await find(url), { protocol: 'openai-completions', baseUrl: `${url}/v1`, models: [], denied: false }));
});

test('识别接口：普通网站认不出来，连不上要说，不跟着跳转', async () => {
  await fakeApi({ 'GET /v1/models': () => [200, { hello: 1 }], 'POST /v1/chat/completions': () => [200, {}] }, url => assert.rejects(find(url), /未识别/));
  await assert.rejects(find('http://127.0.0.1:1'), /连不上/);
  let leaked = 0;
  await fakeApi({ 'GET /v1/models': () => { leaked++; return [200, openaiList]; } }, other => fakeApi({ 'GET /v1/models': () => [302, `${other}/v1/models`] }, url => assert.rejects(find(url, 'k'), /未识别/)));
  assert.equal(leaked, 0);
});

test('思考等级：哪些 Claude 用 adaptive', () => {
  for (const m of ['claude-opus-5-6', 'claude-sonnet-5', 'claude-opus-4-6', 'claude-sonnet-4-6', 'claude-opus-4-8', 'claude-haiku-5-5', 'claude-fable-5-2', 'anthropic/claude-opus-4.7']) assert.ok(isAdaptive(m), m);
  for (const m of ['claude-3-5-sonnet-20241022', 'claude-3-haiku', 'claude-opus-4-20250514', 'claude-sonnet-4', 'claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-opus-4-1-20250805', 'claude-opus-4-5@20251101', 'anthropic/claude-sonnet-4.5', 'deepseek-chat', 'glm-5']) assert.ok(!isAdaptive(m), m);
});

test('思考等级：自定义接口按协议传，没选就不传', () => fakeModel(async (url, seen) => {
  const send = async (protocol: Saved['custom']['protocol'], model: string, effort: Saved['efforts']['custom']) => {
    seen.length = 0;
    await generateWith({ ...base, custom: { protocol, baseUrl: `${url}/v1` }, models: { ...base.models, custom: model }, efforts: { ...base.efforts, custom: effort } }, ask);
    return seen[0].body;
  };
  for (const p of ['openai-completions', 'anthropic-messages'] as const) {
    const b = await send(p, 'm', 'default');
    assert.ok(!('reasoning_effort' in b) && !('thinking' in b) && !('output_config' in b), p);
  }
  for (const e of ['low', 'medium', 'high'] as const) assert.equal((await send('openai-completions', 'm', e)).reasoning_effort, e);
  const now = await send('anthropic-messages', 'claude-opus-5-6', 'medium');
  assert.deepEqual([now.thinking.type, now.output_config.effort], ['adaptive', 'medium']);
  const old = await send('anthropic-messages', 'glm-5', 'high');
  assert.equal(old.thinking.type, 'enabled');
  assert.ok(old.max_tokens - old.thinking.budget_tokens >= 8000, '要给回答留够长度');
}));
