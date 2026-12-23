import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import { readJson } from '../shared/json.ts';
import { settingsProblem } from '../shared/settings.ts';
import { createRelay } from '../server/relay.ts';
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

test('设置：密钥不给界面，不填沿用，换了服务器就不带过去', async () => {
  const s = await loadSettings();
  assert.equal(s.engine, 'claude');
  const custom = { protocol: 'openai-completions' as const, baseUrl: 'http://a.test/v1' };
  await saveSettings({ ...s, engine: 'custom', models: { ...s.models, custom: 'm' }, custom, apiKey: 'secret' });
  assert.equal((await stat(join(dir, 'settings.json'))).mode & 0o777, process.platform === 'win32' ? 0o666 : 0o600);
  const { apiKey: _, ...input } = await loadSettings();
  assert.ok(!JSON.stringify(viewSettings(await loadSettings())).includes('secret'));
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
  // 故意和官方模型同名：不能因此发去官方地址
  models: { claude: '', codex: '', opencode: '', pi: '', custom: 'claude-opus-5-5' },
};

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

  fail(401);
  await assert.rejects(generateWith(openai, ask), /接口不认这个密钥/);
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
