import { readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGliteDialect, sql } from 'kysely';
import { Hono } from 'hono';
import { z } from 'zod';
import sample from '../examples/quantum-101.json' with { type: 'json' };
import { samples } from '../src/samples.ts';
import { allConcepts, Course, levelId, stampOf } from '../shared/course.ts';
import { codeOf, newCode, readCode, sharedId } from '../shared/share.ts';
import { createSite } from '../site/app.ts';
import { readConfig } from '../site/config.ts';
import { pages } from '../site/pages.ts';
import { generateWith, whyUnreachable } from '../src/model.ts';

const links = new Map<string, string>();
const url = 'http://localhost:8788';
const { app, db, migrate, sweep } = createSite({
  dialect: new PGliteDialect({ pglite: new PGlite() }), url, secret: 'x'.repeat(40),
  sendLink: async (email, link) => void links.set(email, link), admins: ['boss@test.dev'],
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
  return (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => send(method, path, body, { cookie, ...headers });
}

test('网站：建表可以重复跑；没登录什么数据都碰不到', async () => {
  await migrate();
  assert.deepEqual(await (await send('GET', '/login')).json(), { google: false, github: false, email: true });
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
    await generateWith({ ...openai, reviewer: 'r' })({ ...o, role: 'proof' });
    await generateWith({ ...openai, reviewer: 'r' })({ ...o, role: 'write' });
    assert.deepEqual(seen.splice(1).map(r => r.body.model), ['r', 'm']);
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
    const two = { ...openai, effort: 'low' as const, reviewEffort: 'high' as const }, from = seen.length;
    for (const role of ['write', 'check'] as const) await generateWith(two)({ ...o, role });
    assert.deepEqual(seen.slice(from).map(r => r.body.reasoning_effort), ['low', 'high']);
    end = 'length';
    await assert.rejects(generateWith(openai)(o), /被截断/);
    status = 401;
    await assert.rejects(generateWith(openai)(o), /检查密钥：bad key/);
  } finally {
    server.close();
  }
  const page = { protocol: 'https:', origin: 'https://x.dev' };
  assert.match(whyUnreachable('http://localhost:11434/v1', page), /允许 https:\/\/x\.dev/);
  assert.match(whyUnreachable('http://192.168.1.5/v1', page), /禁止 https/);
  assert.doesNotMatch(whyUnreachable('https://a.dev/v1', page), /禁止 https/);
});

test('网站：Google 和 GitHub 登录跳去各自的网站，回来的地址是自己的', async () => {
  const site = createSite({ dialect: new PGliteDialect({ pglite: new PGlite() }), url, secret: 'x'.repeat(40), github: { clientId: 'id1', clientSecret: 's' }, google: { clientId: 'id2', clientSecret: 's' } });
  await site.migrate();
  for (const [provider, page, client] of [['github', 'https://github.com/login/oauth/authorize', 'id1'], ['google', 'https://accounts.google.com/o/oauth2/v2/auth', 'id2']]) {
    const res = await site.app.request(`${url}/api/auth/sign-in/social`, { method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: JSON.stringify({ provider, callbackURL: '/' }) });
    const to = new URL((await res.json()).url);
    assert.deepEqual([to.origin + to.pathname, to.searchParams.get('client_id'), to.searchParams.get('redirect_uri')], [page, client, `${url}/api/auth/callback/${provider}`]);
  }
  assert.deepEqual(await (await site.app.request(`${url}/api/login`)).json(), { google: true, github: true, email: false });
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
  assert.deepEqual(await web.getStatus(), { canCreate: false, canAsk: false, canInstall: false, plugins: [], canPublish: false, codes: true, guest: true });
  const shown = await web.listCourses();
  assert.deepEqual(shown.map(c => [c.id, c.mine]), samples.map(c => [c.id, false]), '示例课都列出来');
  for (const c of shown) assert.equal((await web.getSession(c.id)).mine, false);
  const first = shown.find(c => c.id === 'quantum-101')!;
  await assert.rejects(web.startSession('学吉他'), /登录后/);
  await assert.rejects(web.importCourse(first), /登录后/);
  await assert.rejects(web.getLevel(first.id, 'vector', 2), /登录后/);
  await assert.rejects(web.getExam(first.id, ['vector']), /登录后/);
});

test('示例课：examples 里的每一门网站版都有，不带对话和学习者情况', () => {
  const files = readdirSync('examples').filter(f => f.endsWith('.json')).map(f => f.replace('.json', ''));
  assert.deepEqual(samples.map(c => c.id).sort(), files.sort());
  for (const c of samples) assert.deepEqual([c.build.phase, c.prompt, c.source], ['ready', undefined, undefined], c.id);
});

test('网站：登录了没填模型，能看示例课和导入，不能新建；填了就能建', async () => {
  const g = globalThis as any;
  const old = { localStorage: Object.getOwnPropertyDescriptor(g, 'localStorage'), location: Object.getOwnPropertyDescriptor(g, 'location'), fetch: g.fetch };
  const disk = new Map<string, string>();
  const put = (k: string, value: unknown) => Object.defineProperty(g, k, { configurable: true, writable: true, value });
  put('localStorage', { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) });
  put('location', { hash: '', search: '', pathname: '/' });
  const api = await login('nomodel@test.dev');
  g.fetch = async (path: string, init: RequestInit = {}) => {
    if (path === '/api/auth/get-session') return api('GET', '/auth/get-session');
    if (path.startsWith('/api/')) return api(init.method ?? 'GET', path.slice(4), init.body ? JSON.parse(String(init.body)) : undefined);
    return new Promise(() => {}); // 模型接口：不回答
  };
  try {
    const web: typeof import('../src/web.ts') = await import(`../src/web.ts?${'nomodel'}`);
    await new Promise<void>(done => web.boot(done));
    const before = await web.getStatus();
    assert.deepEqual([before.canCreate, before.canAsk, before.needModel, before.guest], [false, true, true, undefined]);
    const shown = await web.listCourses();
    assert.deepEqual(shown.map(c => [c.id, c.mine]), samples.map(c => [c.id, false]));
    const [sample] = shown;
    await assert.rejects(web.startSession('学吉他'), /未配置模型/);
    await assert.rejects(web.adapt(sample.id, '更简单'), /未配置模型/);
    assert.deepEqual((await (await api('GET', '/docs/courses')).json()).docs, [], '没有留下空课');
    await web.importCourse(sample);
    assert.equal((await (await api('GET', '/docs/courses')).json()).docs.length, 1);
    disk.set('shixue:model', JSON.stringify({ protocol: 'openai-completions', baseUrl: 'https://m.test/v1', model: 'm', apiKey: 'test' }));
    const [copy] = (await web.listCourses()).filter(c => c.mine);
    assert.equal(copy.shared, undefined, '默认只有自己能看');
    const sharing = async () => (await web.listCourses()).filter(c => c.shared).map(c => c.id);
    await web.share(copy.id);
    assert.deepEqual(await sharing(), [copy.id], '分享后列表里标出来');
    await web.stopShare(copy.id);
    assert.deepEqual(await sharing(), []);
    const now = await web.getStatus();
    assert.deepEqual([now.canCreate, now.canAsk, now.needModel], [true, true, undefined]);
    assert.ok((await web.startSession('学吉他')).id);
    await web.getStatus();
  } finally {
    g.fetch = old.fetch;
    for (const k of ['localStorage', 'location'] as const) { if (old[k]) Object.defineProperty(g, k, old[k]!); else delete g[k]; }
  }
});

test('分享码：不登录就能取，没学完只有大纲，学完才带题目；更新不换码，停用就失效，别人动不了，不带出对话里的个人情况', async () => {
  const [a, b] = [await login('s1@test.dev'), await login('s2@test.dev')];
  const anyone = async (code: string, from = '10.2.0.1') => { const r = await send('GET', `/shared/${code}`, undefined, { 'x-forwarded-for': from }); return [r.status, await r.json()] as const; };
  const body = async (r: Response | Promise<Response>) => (await r).json();
  const course = { ...sample, id: 'mine1', topic: '我是张三，想转行', audience: '张三，30 岁' };
  await a('PUT', '/docs/courses/mine1', { data: { course: { ...course, modules: [] } } });
  assert.equal((await a('POST', '/share/mine1', {})).status, 409, '没有大纲不能分享');
  await a('PUT', '/docs/courses/mine1', { data: { course } });
  assert.deepEqual(await body(a('GET', '/share/mine1')), { code: null, stale: false });
  const { code } = await body(a('POST', '/share/mine1', {}));
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.deepEqual([await body(a('GET', '/share')), await body(b('GET', '/share')), (await send('GET', '/share')).status], [{ ids: ['mine1'] }, { ids: [] }, 401], '只列自己的');
  const [status, got] = await anyone(code.toLowerCase());
  assert.equal(status, 200);
  assert.equal(got.course.title, course.title);
  assert.ok(!JSON.stringify(got).includes('张三'));
  assert.ok(!/"(lesson|explain)"/.test(JSON.stringify(got)) && !got.course.master, '没学完只有大纲');

  await a('PUT', '/docs/courses/mine1', { data: { course: { ...course, title: '新名字' } } });
  assert.deepEqual(await body(a('GET', '/share/mine1')), { code, stale: true });
  assert.notEqual((await anyone(code))[1].course.title, '新名字', '没点更新就还是旧的');
  assert.deepEqual(await body(a('POST', '/share/mine1', {})), { code, stale: false });
  assert.equal((await anyone(code))[1].course.title, '新名字');

  // 学没学完看存着的进度：跳过一关不算，全过了才带上三级题目
  const all = allConcepts(Course.parse(course));
  const done = Object.fromEntries(all.map(k => [k.id, { state: 'done', levels: [90, 90, 90] }]));
  const learn = (marks: object) => a('PUT', '/docs/progress/mine', { data: { marks: { mine1: marks }, xp: 0, days: [] } });
  await learn({ ...done, [all[3].id]: { state: 'skipped' } });
  assert.equal((await body(a('GET', '/share/mine1'))).stale, false);
  await a('PUT', `/docs/levels/${levelId('mine1', all[0].id)}`, { data: { of: stampOf(all[0]), steps: { 2: all[1].lesson, '2.1': all[2].lesson, asked: [] } } });
  await learn(done);
  assert.equal((await body(a('GET', '/share/mine1'))).stale, true, '学完了可以换成完整的');
  await a('POST', '/share/mine1', {});
  const { course: whole } = (await anyone(code))[1];
  assert.equal(whole.master, true);
  assert.deepEqual([whole.modules[0].concepts[0].lesson, whole.modules[0].concepts[0].more], [all[0].lesson, { 2: all[1].lesson }]);
  assert.ok(!JSON.stringify(whole).includes('张三'));

  assert.deepEqual(await body(b('GET', '/share/mine1')), { code: null, stale: false });
  assert.equal((await b('POST', '/share/mine1', {})).status, 409);
  await b('DELETE', '/share/mine1');
  assert.equal((await anyone(code))[0], 200, '别人停不掉');
  for (const [m, body] of [['GET'], ['POST', {}], ['DELETE', {}]] as const) assert.equal((await send(m, '/share/mine1', body)).status, 401);

  await a('DELETE', '/share/mine1');
  assert.equal((await anyone(code))[0], 404);
  assert.deepEqual(await body(a('GET', '/share')), { ids: [] });
  const again = (await body(a('POST', '/share/mine1', {}))).code;
  assert.notEqual(again, code, '重新分享是新码');
  await a('DELETE', '/docs/courses/mine1');
  assert.equal((await anyone(again))[0], 404, '课删了分享也停');

  await a('PUT', '/docs/courses/mine1', { data: { course } });
  const live = (await body(a('POST', '/share/mine1', {}))).code;
  for (let i = 0; i < 25; i++) assert.equal((await anyone(live, '10.2.0.2'))[0], 200, '输对的不限次数');
  const tries = [];
  for (let i = 0; i < 21; i++) tries.push((await anyone('AAAAAAAA', '10.2.0.2'))[0]);
  assert.deepEqual([tries.slice(0, 20).every(s => s === 404), tries[20]], [true, 429]);
  assert.equal((await anyone(live, '10.2.0.3'))[0], 200, '不影响别人');
});

test('分享码：手打的、整条链接都认；从哪门课去登录，链接就带着哪门课', async () => {
  for (const t of ['K7QM-4XRP', ' k7qm4xrp ', 'k7qm 4xrp', 'https://x.dev/#read-s-k7qm4xrp']) assert.equal(readCode(t), 'K7QM4XRP');
  for (const t of ['', 'K7QM-4XR', 'K0QM-4XRP', 'https://x.dev/#read-abcdefgh']) assert.equal(readCode(t), null);
  for (let i = 0; i < 50; i++) { const c = newCode(); assert.equal(codeOf(sharedId(c)), c); }
  assert.equal(codeOf('1a2b3c4d'), null);
  const from = { 'x-forwarded-for': '10.2.0.9' };
  await send('POST', '/auth/sign-in/magic-link', { email: 'o@test.dev', callbackURL: '/?open=read-s-k7qm4xrp' }, from);
  const [, token] = /#login=([A-Za-z]{32})&open=read-s-k7qm4xrp$/.exec(links.get('o@test.dev')!)!;
  const res = await send('GET', `/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL: '/?open=read-s-k7qm4xrp' })}`, undefined, from);
  assert.equal(res.headers.get('location'), `${url}/?open=read-s-k7qm4xrp`);
});

test('网站上线：配置缺了或写错就不启动，并说清楚缺什么', () => {
  const good = { DATABASE_URL: 'postgres://x', AUTH_SECRET: 'x'.repeat(40), SITE_URL: 'https://a.dev/', GITHUB_CLIENT_ID: 'i', GITHUB_CLIENT_SECRET: 's' };
  const c = readConfig(good);
  assert.deepEqual([c.url, c.port, c.mail, c.github], ['https://a.dev', 8080, null, { clientId: 'i', clientSecret: 's' }]);
  assert.equal(readConfig({ ...good, SITE_URL: undefined, RAILWAY_PUBLIC_DOMAIN: 'b.up.railway.app' }).url, 'https://b.up.railway.app');
  assert.deepEqual(readConfig({ ...good, GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined, GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' }).google, { clientId: 'g', clientSecret: 's' }, '只配 Google 也能启动');
  for (const [bad, why] of [
    [{ DATABASE_URL: '' }, /DATABASE_URL/], [{ AUTH_SECRET: 'short' }, /32/], [{ SITE_URL: undefined }, /SITE_URL/], [{ SITE_URL: 'http://a.dev' }, /https/],
    [{ GITHUB_CLIENT_SECRET: undefined }, /GITHUB_CLIENT_SECRET/], [{ GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined }, /至少/], [{ RESEND_API_KEY: 'k' }, /MAIL_FROM/], [{ GOOGLE_CLIENT_ID: 'g' }, /GOOGLE_CLIENT_SECRET/],
  ] as const) assert.throws(() => readConfig({ ...good, ...bad }), why);
});

test('网站上线：按平台给的地址限制次数，访客自己写的不算', async () => {
  const live = createSite({ dialect: new PGliteDialect({ pglite: new PGlite() }), url, secret: 'x'.repeat(40), sendLink: async () => {}, ipHeader: 'x-real-ip' });
  await live.migrate();
  const ask = async (n: number, real: string) => (await live.app.request(`${url}/api/auth/sign-in/magic-link`, {
    method: 'POST', headers: { origin: url, 'content-type': 'application/json', 'x-real-ip': real, 'x-forwarded-for': `9.9.9.${n}` }, body: JSON.stringify({ email: `n${n}@test.dev` }),
  })).status;
  assert.deepEqual([await ask(1, '1.1.1.1'), await ask(2, '1.1.1.1'), await ask(3, '1.1.1.1'), await ask(4, '1.1.1.1'), await ask(5, '2.2.2.2')], [200, 200, 200, 429, 200]);
  assert.equal((await live.app.request(`${url}/api/health`)).status, 200);
  await live.db.destroy();
});

test('网站：别的网页不能嵌入，只有运行代码的隔离页能嵌在自己的页面里', async () => {
  const app = new Hono();
  pages(app);
  const frame = async (path: string) => (await app.request(path)).headers.get('x-frame-options');
  assert.deepEqual([await frame('/'), await frame('/python.html')], ['DENY', 'SAMEORIGIN']);
});

test('网站：注销账号会删光自己的数据，各处都退出，不碰别人的', async () => {
  const [gone, other, stay] = [await login('bye@test.dev'), await login('bye@test.dev'), await login('goodbye@test.dev')];
  const course = { ...sample, id: 'bye1' };
  for (const who of [gone, stay]) {
    await who('PUT', '/docs/courses/bye1', { data: { course } });
    await who('PUT', '/docs/progress/mine', { data: { marks: {}, xp: 5, days: [] } });
  }
  const codeFor = async (who: typeof gone) => (await (await who('POST', '/share/bye1', {})).json()).code as string;
  const [mine, theirs] = [await codeFor(gone), await codeFor(stay)];
  for (const email of ['bye@test.dev', 'goodbye@test.dev']) await send('POST', '/auth/sign-in/magic-link', { email }, { 'x-forwarded-for': '10.3.0.1' });
  const uid = (await sql<{ id: string }>`select id from "user" where email = 'bye@test.dev'`.execute(db)).rows[0].id;

  assert.equal((await send('DELETE', '/account', {})).status, 401, '没登录');
  assert.equal((await app.request(`${url}/api/account`, { method: 'DELETE' })).status, 415, '别的网站发不出来');
  assert.equal((await gone('DELETE', '/account', {})).status, 200);

  const left = async (id: string) => (await sql<{ n: number }>`select ((select count(*) from "user" where id = ${id}) + (select count(*) from docs where user_id = ${id})
    + (select count(*) from shares where user_id = ${id}) + (select count(*) from session where "userId" = ${id}) + (select count(*) from account where "userId" = ${id}))::int as n`.execute(db)).rows[0].n;
  assert.equal(await left(uid), 0);
  assert.deepEqual([(await gone('GET', '/docs/courses')).status, (await other('GET', '/docs/courses')).status], [401, 401], '别的设备也退出');
  assert.equal((await send('GET', `/shared/${mine}`)).status, 404);
  assert.match((await open(tokenOf('bye@test.dev'), { 'x-forwarded-for': '10.3.0.2' })).headers.get('location')!, /error=/, '发出去的登录链接也作废');

  assert.equal((await (await stay('GET', '/docs/courses')).json()).docs.length, 1);
  assert.equal((await send('GET', `/shared/${theirs}`)).status, 200);
  assert.equal((await open(tokenOf('goodbye@test.dev'), { 'x-forwarded-for': '10.3.0.3' })).headers.get('location'), `${url}/`, '邮箱相近的不受影响');
  assert.deepEqual((await (await (await login('bye@test.dev'))('GET', '/docs/courses')).json()).docs, [], '再登录是全新的账号');
});

test('网站：过期的访问记录和登录状态会清掉，没过期的留着', async () => {
  const [old, now] = [await login('old@test.dev'), await login('now@test.dev')];
  await sql`update session set "expiresAt" = now() - interval '1 minute' where "userId" = (select id from "user" where email = 'old@test.dev')`.execute(db);
  await sql`insert into "rateLimit" (id, key, count, "lastRequest") values ('t1', 'old-ip', 1, ${Date.now() - 25 * 3600_000}), ('t2', 'new-ip', 1, ${Date.now()})`.execute(db);
  await sql`insert into misses (who, at, n) values ('old-ip', now() - interval '2 hours', 1), ('new-ip', now(), 1)`.execute(db);
  await sweep();
  assert.deepEqual((await sql<{ key: string }>`select key from "rateLimit" where id in ('t1', 't2')`.execute(db)).rows, [{ key: 'new-ip' }]);
  assert.deepEqual((await sql<{ who: string }>`select who from misses where who in ('old-ip', 'new-ip')`.execute(db)).rows, [{ who: 'new-ip' }]);
  assert.deepEqual((await sql`select id from session where "expiresAt" < now()`.execute(db)).rows, []);
  assert.deepEqual([(await old('GET', '/docs/courses')).status, (await now('GET', '/docs/courses')).status], [401, 200]);
});

test('网站：隐私说明不登录、不运行脚本就能看', async () => {
  const app = new Hono();
  pages(app);
  const res = await app.request('/privacy');
  const text = await res.text();
  assert.deepEqual([res.status, res.headers.get('x-frame-options')], [200, 'DENY']);
  assert.match(res.headers.get('content-type')!, /text\/html/);
  assert.ok(text.includes('隐私说明') && text.includes('注销账号') && !text.includes('<script'));
});

test('网站：只有管理员能安装插件，装了对所有人生效', async () => {
  const [boss, user] = [await login('Boss@test.dev'), await login('user@test.dev')];
  const see = async (who: typeof send) => (await who('GET', '/plugins')).json();
  assert.deepEqual([await see(boss), await see(user), await see(send)], [{ installed: [], admin: true }, { installed: [], admin: false }, { installed: [], admin: false }]);
  assert.deepEqual([(await user('PUT', '/plugins/numpy', { on: true })).status, (await send('PUT', '/plugins/numpy', { on: true })).status], [403, 403]);
  assert.equal((await boss('PUT', '/plugins/evil', { on: true })).status, 400);
  for (let i = 0; i < 2; i++) assert.deepEqual(await (await boss('PUT', '/plugins/numpy', { on: true })).json(), { installed: ['numpy'] });
  assert.deepEqual([(await see(user)).installed, (await see(send)).installed], [['numpy'], ['numpy']]);
  // 邮箱没验证过的不算管理员
  await sql`update "user" set "emailVerified" = false where email = 'boss@test.dev'`.execute(db);
  assert.equal((await boss('PUT', '/plugins/numpy', { on: false })).status, 403);
  await sql`update "user" set "emailVerified" = true where email = 'boss@test.dev'`.execute(db);
  assert.deepEqual(await (await boss('PUT', '/plugins/numpy', { on: false })).json(), { installed: [] });
  assert.deepEqual(readConfig({ DATABASE_URL: 'd', AUTH_SECRET: 'x'.repeat(32), SITE_URL: 'https://a.dev', GITHUB_CLIENT_ID: 'i', GITHUB_CLIENT_SECRET: 's', ADMIN_EMAILS: ' A@b.dev, c@d.dev ' }).admins, ['a@b.dev', 'c@d.dev']);
});

test('网站：换账号后旧标签页立即停同步并刷新，在途请求也按 x-user 拦截，不混进新账号', async () => {
  // 1. 服务端一致性校验：带着旧账号 x-user 打到新账号会话时返回 401，不污染新账号数据
  const [u1, u2] = [await login('switch1@test.dev'), await login('switch2@test.dev')];
  const [id1, id2] = await Promise.all(['switch1@test.dev', 'switch2@test.dev'].map(async email =>
    (await sql<{ id: string }>`select id from "user" where email = ${email}`.execute(db)).rows[0].id));
  await u2('PUT', '/docs/progress/mine', { data: { marks: { c: { two: { state: 'done', levels: [100], accuracy: 100 } } }, xp: 20, days: [] }, rev: 0 });
  const stalePut = await u2('PUT', '/docs/progress/mine', { data: { marks: { c: { one: { state: 'done', levels: [90], accuracy: 90 } } }, xp: 10, days: [] }, rev: 1 }, { 'x-user': id1 });
  assert.equal(stalePut.status, 401);
  assert.equal((await u2('GET', '/docs/progress/mine', undefined, { 'x-user': id1 })).status, 401);
  assert.equal((await u2('PUT', '/docs/courses/leak', { data: { course: sample } }, { 'x-user': id1 })).status, 401);
  const okGet = await u2('GET', '/docs/progress/mine', undefined, { 'x-user': id2 });
  assert.equal(okGet.status, 200);
  assert.deepEqual(Object.keys((await okGet.json()).data.marks.c), ['two']);
  assert.equal((await u1('GET', '/docs/courses', undefined, { 'x-user': id1 })).status, 200);

  // 2. 前端 progress.ts：另一标签页换号后，旧页收到 storage 或尝试读写前立即停写停推并刷新，不污染新号存储
  const g = globalThis as any;
  const savedDesc = {
    localStorage: Object.getOwnPropertyDescriptor(g, 'localStorage'),
    location: Object.getOwnPropertyDescriptor(g, 'location'),
    addEventListener: Object.getOwnPropertyDescriptor(g, 'addEventListener'),
  };
  const runCase = async (tag: string, trigger: 'owner-event' | 'key-event' | 'write' | 'private') => {
    const disk = new Map<string, string>();
    const handlers = new Map<string, ((e: any) => void)[]>();
    let reloads = 0;
    let brokenStorage = false;
    const put = (k: string, value: unknown) => Object.defineProperty(g, k, { configurable: true, writable: true, value });
    put('localStorage', {
      getItem: (k: string) => { if (brokenStorage) throw new Error('denied'); return disk.get(k) ?? null; },
      setItem: (k: string, v: string) => { if (brokenStorage) throw new Error('denied'); disk.set(k, String(v)); },
      removeItem: (k: string) => { if (brokenStorage) throw new Error('denied'); disk.delete(k); },
    });
    put('location', { reload: () => { reloads++; } });
    put('addEventListener', (type: string, fn: (e: any) => void) => { (handlers.get(type) ?? (handlers.set(type, []), handlers.get(type)!)).push(fn); });
    const emit = (e: { key: string | null; oldValue?: string | null; newValue?: string | null }) =>
      (handlers.get('storage') ?? []).forEach(fn => fn({ oldValue: null, newValue: null, ...e }));

    const p: typeof import('../src/progress.ts') = await import(`../src/progress.ts?switch-${tag}`);
    const pushed: unknown[] = [];
    p.belongTo('u1');
    p.connect({ marks: { c: { one: { state: 'done', levels: [100], accuracy: 100 } } }, xp: 10, days: [] }, s => pushed.push(s));
    pushed.length = 0;

    if (trigger === 'private') {
      brokenStorage = true;
      p.finish('c', 'extra', 1, 100, 10);
      assert.equal(reloads, 0, '隐私模式读不到 localStorage 时不应循环刷新');
      return;
    }

    // 模拟标签页 B 换号为 u2 并写入自己的进度 two
    const oldRaw = disk.get('shixue:progress:v1') ?? null;
    const u2Raw = JSON.stringify({ marks: { c: { two: { state: 'done', levels: [95], accuracy: 95 } } }, xp: 20, days: [] });
    disk.set('shixue:progress:v1-owner', 'u2');
    disk.set('shixue:progress:v1', u2Raw);

    if (trigger === 'owner-event') emit({ key: 'shixue:progress:v1-owner', oldValue: 'u1', newValue: 'u2' });
    if (trigger === 'key-event') emit({ key: 'shixue:progress:v1', oldValue: oldRaw, newValue: u2Raw });
    // 换号后旧页就算继续答题、吸收或重连，也不得再写回 localStorage 或推送服务端
    p.finish('c', 'stale', 1, 100, 10);
    p.absorb({ marks: { c: { ghost: { state: 'done', levels: [80], accuracy: 80 } } }, xp: 5, days: [] });
    p.connect({ marks: { c: { ghost2: { state: 'done', levels: [80], accuracy: 80 } } }, xp: 5, days: [] }, s => pushed.push(s));

    assert.equal(reloads, 1, `${tag}: 应仅触发一次刷新`);
    assert.equal(pushed.length, 0, `${tag}: 换号后不得再推送旧页进度`);
    assert.equal(disk.get('shixue:progress:v1-owner'), 'u2');
    assert.deepEqual(Object.keys(JSON.parse(disk.get('shixue:progress:v1')!).marks.c), ['two'], `${tag}: 新号存储里不得混入旧号记录`);
  };
  try {
    await runCase('owner', 'owner-event');
    await runCase('key', 'key-event');
    await runCase('write', 'write');
    await runCase('private', 'private');
  } finally {
    for (const [k, d] of Object.entries(savedDesc)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; }
  }
});

test('同浏览器多标签页取消跳过：撤销 skipped 与 done+pass 不会复活，同时保留并发成绩', async () => {
  const g = globalThis as any;
  const savedDesc = {
    localStorage: Object.getOwnPropertyDescriptor(g, 'localStorage'),
    addEventListener: Object.getOwnPropertyDescriptor(g, 'addEventListener'),
  };
  const disk = new Map<string, string>();
  const handlers: ((e: any) => void)[] = [];
  const put = (k: string, value: unknown) => Object.defineProperty(g, k, { configurable: true, writable: true, value });
  put('localStorage', {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => { disk.set(k, String(v)); },
    removeItem: (k: string) => { disk.delete(k); },
  });
  put('addEventListener', (type: string, fn: (e: any) => void) => { if (type === 'storage') handlers.push(fn); });
  try {
    // 初始：k1 为 skipped，k2 为做过 1 级且跳过的 done+pass，k3 为仅 skipped（用于无 storage 事件场景）
    const init = {
      marks: { c: { k1: { state: 'skipped' }, k2: { state: 'done', levels: [90], accuracy: 90, pass: true }, k3: { state: 'skipped' } } },
      xp: 10,
      days: [],
    };
    const initRaw = JSON.stringify(init);
    disk.set('shixue:progress:v1', initRaw);
    const tabB: typeof import('../src/progress.ts') = await import(`../src/progress.ts?${'unskip-tabB'}`);
    const pushed: unknown[] = [];
    tabB.connect(undefined, s => pushed.push(s));
    pushed.length = 0;

    // 标签页 A 取消跳过 k1 和 k2，并派发 storage 事件给 B
    const afterA = {
      marks: { c: { k2: { state: 'done', levels: [90], accuracy: 90 }, k3: { state: 'skipped' } } },
      xp: 10,
      days: [],
    };
    const afterARaw = JSON.stringify(afterA);
    disk.set('shixue:progress:v1', afterARaw);
    handlers.forEach(fn => fn({ key: 'shixue:progress:v1', oldValue: initRaw, newValue: afterARaw }));

    assert.equal(tabB.marksOf('c').k1, undefined, 'B 页内存里的 skipped 应同步撤销');
    assert.deepEqual(tabB.marksOf('c').k2, { state: 'done', levels: [90], accuracy: 90 }, 'B 页应撤销 pass 但保留已有成绩');
    assert.equal(pushed.length, 0, '纯同步对方结果时不重复回写服务端');

    // 再模拟没有 storage 事件时：A 取消跳过 k3，同时 B 完成新关 k4 触发 syncLocal()
    const afterA2 = { marks: { c: { k2: { state: 'done', levels: [90], accuracy: 90 } } }, xp: 10, days: [] };
    disk.set('shixue:progress:v1', JSON.stringify(afterA2));
    tabB.finish('c', 'k4', 1, 100, 10);

    const finalMarks = JSON.parse(disk.get('shixue:progress:v1')!).marks.c;
    assert.equal(finalMarks.k1, undefined, '后续写入不复活 k1 跳过');
    assert.equal(finalMarks.k2.pass, undefined, '后续写入不复活 k2 的 pass');
    assert.deepEqual(finalMarks.k2.levels, [90], 'k2 成绩保留');
    assert.equal(finalMarks.k3, undefined, 'syncLocal 路径也不复活 k3 跳过');
    assert.equal(finalMarks.k4.state, 'done', 'B 新完成的 k4 正常保留');
  } finally {
    for (const [k, d] of Object.entries(savedDesc)) { if (d) Object.defineProperty(g, k, d); else delete g[k]; }
  }
});
