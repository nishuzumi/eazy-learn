import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGliteDialect, sql } from 'kysely';
import { z } from 'zod';
import { createSite } from '../site/app.ts';
import { generateWith, whyUnreachable } from '../src/model.ts';

const links = new Map<string, string>();
const url = 'http://localhost:8788';
const { app, db, migrate } = createSite({
  dialect: new PGliteDialect({ pglite: new PGlite() }), url, secret: 'x'.repeat(40),
  sendLink: async (email, link) => void links.set(email, link),
});
await migrate();
after(() => db.destroy());

const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`${url}/api${path}`, { method, headers: { origin: url, 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) });
let ip = 0;
const tokenOf = (email: string) => new URL(links.get(email)!).hash.replace('#login=', '');
const open = (token: string, from: Record<string, string>) => send('GET', `/auth/magic-link/verify?token=${token}&callbackURL=/&errorCallbackURL=/`, undefined, from);
const cookies = (res: Response) => res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
async function login(email: string) {
  const from = { 'x-forwarded-for': `10.0.0.${++ip}` };
  assert.equal((await send('POST', '/auth/sign-in/magic-link', { email }, from)).status, 200);
  const res = await open(tokenOf(email), from);
  assert.deepEqual([res.status, res.headers.get('location')], [302, `${url}/`]);
  const cookie = cookies(res);
  return (method: string, path: string, body?: unknown) => send(method, path, body, { cookie });
}

test('网站：建表可以重复跑；没登录什么数据都碰不到', async () => {
  await migrate();
  assert.deepEqual(await (await send('GET', '/login')).json(), { github: false, email: true });
  for (const [m, p] of [['GET', '/docs/courses'], ['GET', '/docs/progress/mine'], ['PUT', '/docs/courses/a'], ['DELETE', '/docs/courses/a']])
    assert.equal((await send(m, p, m === 'GET' ? undefined : { data: {} })).status, 401, `${m} ${p}`);
  assert.equal((await send('GET', '/docs/courses', undefined, { cookie: 'better-auth.session_token=fake.fake' })).status, 401);
});

test('网站：每个人只能看到和改动自己的', async () => {
  const [a, b] = [await login('a@test.dev'), await login('b@test.dev')];
  assert.equal((await a('PUT', '/docs/courses/k1', { data: { who: 'a' } })).status, 200);
  assert.deepEqual(await (await b('GET', '/docs/courses')).json(), { docs: [], next: null });
  assert.equal((await (await b('GET', '/docs/courses/k1')).json()).data, null);
  await b('PUT', '/docs/courses/k1', { data: { who: 'b' }, user_id: 'a' });
  await b('DELETE', '/docs/courses/k1');
  assert.deepEqual(await (await a('GET', '/docs/courses')).json(), { docs: [{ id: 'k1', data: { who: 'a' } }], next: null });
  assert.equal((await a('PUT', '/docs/users/x', { data: {} })).status, 404);
  assert.equal((await a('PUT', '/docs/courses/big', { data: { s: 'x'.repeat(2_100_000) } })).status, 413);
  await a('POST', '/auth/sign-out', {});
  assert.equal((await a('GET', '/docs/courses')).status, 401, '退出后旧的登录状态不能再用');
});

test('网站：登录链接只能用一次，编的、过期的没用，不能连着发', async () => {
  const from = { 'x-forwarded-for': '10.1.0.1' };
  await login('d@test.dev');
  assert.match(links.get('d@test.dev')!, /^http:\/\/localhost:8788\/#login=[A-Za-z]{32}$/, '链接先到登录页，不直接用掉');
  const refused = async (token: string) => {
    const res = await open(token, from);
    assert.match(res.headers.get('location')!, /error=INVALID_TOKEN/);
    assert.ok(!cookies(res).includes('session_token'));
  };
  await refused(tokenOf('d@test.dev'));
  await refused('a'.repeat(32));
  await send('POST', '/auth/sign-in/magic-link', { email: 'g@test.dev' }, from);
  const { rows } = await sql<{ identifier: string }>`select identifier from verification`.execute(db);
  assert.ok(rows.length && !rows.some(r => r.identifier.includes(tokenOf('g@test.dev'))), '库里只存哈希');
  await sql`update verification set "expiresAt" = now() - interval '1 minute'`.execute(db);
  await refused(tokenOf('g@test.dev'));
  const evil = await send('GET', `/auth/magic-link/verify?token=x&callbackURL=https://evil.test`, undefined, from);
  assert.equal(evil.status, 403, '不能借登录跳去别的网站');
  const many = [];
  for (let i = 0; i < 5; i++) many.push((await send('POST', '/auth/sign-in/magic-link', { email: 'e@test.dev' }, { 'x-forwarded-for': '10.1.0.2' })).status);
  assert.deepEqual(many, [200, 200, 200, 429, 429]);
});

test('网站：两台设备同时改进度，后写的会拿到最新的；列表分页不漏', async () => {
  const a = await login('f@test.dev');
  const put = async (data: object, rev: number) => { const r = await a('PUT', '/docs/progress/mine', { data, rev }); return [r.status, await r.json()] as const; };
  assert.deepEqual(await put({ xp: 1 }, 0), [200, { rev: 1 }]);
  assert.deepEqual(await put({ xp: 2 }, 1), [200, { rev: 2 }]);
  const [status, now] = await put({ xp: 9 }, 1);
  assert.deepEqual([status, now.data, now.rev], [409, { xp: 2 }, 2]);
  for (const i of [1, 2, 3, 4]) await a('PUT', `/docs/courses/c${i}`, { data: { s: 'y'.repeat(1_000_000) } });
  const seen: string[] = [];
  for (let next: string | null = ''; next !== null;) {
    const page: any = await (await a('GET', `/docs/courses?after=${next}`)).json();
    seen.push(...page.docs.map((d: any) => d.id));
    next = page.next;
  }
  assert.deepEqual(seen.sort(), ['c1', 'c2', 'c3', 'c4']);
});

test('网站版和本地版的数据层接口一致', () => {
  type Local = typeof import('../src/api.ts');
  type Web = typeof import('../src/web.ts');
  const same: Web extends Local ? true : false = true; // 不一致时类型检查会失败
  assert.ok(same);
});

test('浏览器直连模型：两种协议都能流式读，错误说人话', async () => {
  const seen: any[] = [];
  let status = 200;
  let end = 'stop';
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', d => (raw += d)).on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: JSON.parse(raw) });
      if (status !== 200) return void res.writeHead(status).end('{"error":{"message":"bad key"}}');
      const parts = ['好的 {"ok":', 'true,"say":"中文"}'];
      const lines = req.url!.endsWith('/messages')
        ? parts.map(text => ({ type: 'content_block_delta', delta: { type: 'text_delta', text } }))
        : [...parts.map(content => ({ choices: [{ delta: { content } }] })), { choices: [{ delta: {}, finish_reason: end }] }];
      const bytes = Buffer.from(lines.map(l => `data: ${JSON.stringify(l)}\n\n`).join('') + 'data: [DONE]');
      // 故意从汉字中间切开
      const at = bytes.indexOf('中') + 1;
      res.write(bytes.subarray(0, at));
      setTimeout(() => res.end(bytes.subarray(at)), 20);
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const o = { schema: z.object({ ok: z.boolean(), say: z.string() }), instructions: '规则', prompt: '问题' };
  const texts: string[] = [];
  try {
    const openai = { protocol: 'openai-completions' as const, baseUrl: `${baseUrl}/v1/`, model: 'm', apiKey: 'k', effort: 'default' as const };
    assert.deepEqual(await generateWith(openai)({ ...o, onText: t => texts.push(t) }), { ok: true, say: '中文' });
    assert.equal(texts.length, 2);
    assert.deepEqual([seen[0].url, seen[0].headers.authorization, seen[0].body.stream], ['/v1/chat/completions', 'Bearer k', true]);
    await generateWith({ ...openai, protocol: 'anthropic-messages', apiKey: '' })(o);
    assert.equal(seen[1].url, '/v1/messages');
    assert.ok(!('x-api-key' in seen[1].headers) && !('authorization' in seen[1].headers));
    assert.ok(!('reasoning_effort' in seen[0].body) && !('thinking' in seen[1].body));
    await generateWith({ ...openai, effort: 'high' })(o);
    assert.equal(seen[2].body.reasoning_effort, 'high');
    await generateWith({ ...openai, protocol: 'anthropic-messages', model: 'claude-opus-5-6', effort: 'low' })(o);
    assert.deepEqual([seen[3].body.thinking, seen[3].body.output_config], [{ type: 'adaptive' }, { effort: 'low' }]);
    await generateWith({ ...openai, protocol: 'anthropic-messages', effort: 'high' })(o);
    assert.ok(seen[4].body.thinking.budget_tokens < seen[4].body.max_tokens);
    end = 'length';
    await assert.rejects(generateWith(openai)(o), /没写完/);
    status = 401;
    await assert.rejects(generateWith(openai)(o), /检查密钥：bad key/);
  } finally {
    server.close();
  }
  const page = { protocol: 'https:', origin: 'https://x.dev' };
  assert.match(whyUnreachable('http://localhost:11434/v1', page), /允许 https:\/\/x\.dev/);
  assert.match(whyUnreachable('http://192.168.1.5/v1', page), /不让 https/);
  assert.doesNotMatch(whyUnreachable('https://a.dev/v1', page), /不让 https/);
});

test('网站：GitHub 登录跳去 GitHub，回来的地址是自己的', async () => {
  const site = createSite({ dialect: new PGliteDialect({ pglite: new PGlite() }), url, secret: 'x'.repeat(40), github: { clientId: 'id1', clientSecret: 's' } });
  await site.migrate();
  const res = await site.app.request(`${url}/api/auth/sign-in/social`, { method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'github', callbackURL: '/' }) });
  const to = new URL((await res.json()).url);
  assert.deepEqual([to.origin + to.pathname, to.searchParams.get('client_id'), to.searchParams.get('redirect_uri')], ['https://github.com/login/oauth/authorize', 'id1', `${url}/api/auth/callback/github`]);
  assert.deepEqual(await (await site.app.request(`${url}/api/login`)).json(), { github: true, email: false });
  await site.db.destroy();
});

test('网站：没登录时能学示例课，不能生成，进度只在内存里', async () => {
  const g = globalThis as any;
  const old = Object.getOwnPropertyDescriptor(g, 'localStorage');
  const disk = new Map([['shixue:progress:v1', '{"marks":{},"xp":77,"days":[]}'], ['shixue:progress:v1-owner', 'u1']]);
  const before = [...disk];
  Object.defineProperty(g, 'localStorage', { configurable: true, value: { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) } });
  try {
    const p: typeof import('../src/progress.ts') = await import(`../src/progress.ts?${'guest'}`);
    let sent = 0;
    p.connect(undefined, () => void sent++);
    disk.clear();
    for (const [k, v] of before) disk.set(k, v);
    sent = 0;
    p.memoryOnly();
    assert.equal(p.finish('c', 'k', 1, 90, 10), true);
    assert.deepEqual([...disk], before, '浏览器里已存的不动，新的也不写');
    assert.equal(sent, 0, '不往远端发');
  } finally {
    if (old) Object.defineProperty(g, 'localStorage', old); else delete g.localStorage;
  }
  const web = await import('../src/web.ts');
  assert.deepEqual(await web.getStatus(), { canCreate: false, canAsk: false, canPublish: false, guest: true });
  const [sample, ...rest] = await web.listCourses();
  assert.deepEqual([sample.mine, rest.length], [false, 0]);
  assert.equal((await web.getSession(sample.id)).mine, false);
  await assert.rejects(web.startSession('学吉他'), /登录后/);
  await assert.rejects(web.importCourse(sample), /登录后/);
  await assert.rejects(web.getLevel(sample.id, 'vector', 2), /登录后/);
  await assert.rejects(web.getExam(sample.id, ['vector']), /登录后/);
});
