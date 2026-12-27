import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>(ok => srv.listen(0, '127.0.0.1', ok));
  const { port } = srv.address() as AddressInfo;
  await new Promise<void>(ok => srv.close(() => ok()));
  return port;
}

function req(port: number, method: string, path: string, body?: unknown, host = `localhost:${port}`, extraHeaders: Record<string, string> = {}): Promise<{ status: number; json: any; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { host, ...extraHeaders };
    if (method !== 'GET') headers['content-type'] = 'application/json';
    if (payload !== undefined) headers['content-length'] = String(Buffer.byteLength(payload));
    const r = httpRequest({ hostname: '127.0.0.1', port, method, path, headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json: any = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        resolve({ status: res.statusCode ?? 0, json, headers: res.headers });
      });
    });
    r.on('error', reject);
    if (payload !== undefined) r.write(payload);
    r.end();
  });
}

async function withServer(run: (port: number) => Promise<void>, extraEnv: Record<string, string> = {}, readyHost?: (port: number) => string) {
  const port = await freePort();
  const dir = await mkdtemp(join(tmpdir(), 'shixue-srv-'));
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, ...extraEnv },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 60; i++) {
      const ok = await req(port, 'GET', '/api/status', undefined, readyHost?.(port)).then(r => r.status === 200, () => false);
      if (ok) break;
      await new Promise(r => setTimeout(r, 100));
    }
    await run(port);
  } finally {
    child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
  }
}

test('本地服务：拦截 DNS rebinding，拒绝重复 id 导入，并检测进度版本冲突', async () => {
  await withServer(async port => {
    const evil = `evil.example:${port}`;
    // 1. DNS rebinding：回环来源但伪造 Host 时，连只读接口也一律 403 拒绝
    assert.equal((await req(port, 'GET', '/api/status', undefined, evil)).status, 403);
    assert.equal((await req(port, 'GET', '/api/courses', undefined, evil)).status, 403);
    assert.equal((await req(port, 'POST', '/api/examples/quantum-101', {}, evil)).status, 403);
    assert.equal((await req(port, 'GET', '/api/backup', undefined, evil)).status, 403);
    assert.equal((await req(port, 'GET', '/api/progress', undefined, evil)).status, 403);

    // 合法 localhost（含大写）和 127.0.0.1 正常，伪造 Host 既读不到也删不掉刚建的课
    assert.equal((await req(port, 'POST', '/api/examples/quantum-101', {}, `LOCALHOST:${port}`)).status, 201);
    assert.equal((await req(port, 'GET', '/api/courses/quantum-101', undefined, evil)).status, 403);
    assert.equal((await req(port, 'DELETE', '/api/courses/quantum-101', {}, evil)).status, 403);
    assert.equal((await req(port, 'GET', '/api/courses/quantum-101', undefined, `127.0.0.1:${port}`)).status, 200);
    assert.equal((await req(port, 'DELETE', '/api/courses/quantum-101', {}, `127.0.0.1:${port}`)).status, 200);

    // 1b. 防嵌入响应头：默认 DENY，仅 /python.html 放行 SAMEORIGIN
    const statusRes = await req(port, 'GET', '/api/status');
    assert.equal(statusRes.headers['x-frame-options'], 'DENY');
    assert.equal(statusRes.headers['content-security-policy'], "frame-ancestors 'none'");
    const pyRes = await req(port, 'GET', '/python.html');
    assert.equal(pyRes.headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(pyRes.headers['content-security-policy'], "frame-ancestors 'self'");

    // 2. 重复 id 课程不能通过 /api/import 导入
    const dup = JSON.parse(readFileSync('examples/quantum-101.json', 'utf8'));
    dup.modules[1].concepts[0].id = dup.modules[0].concepts[0].id;
    assert.equal((await req(port, 'POST', '/api/import', dup)).status, 400);

    // 3. 本地进度接口要求必须带 rev，并检测 409 版本冲突
    const g0 = await req(port, 'GET', '/api/progress');
    assert.deepEqual(g0.json, { progress: {}, rev: 0 });
    const p1 = { marks: { c: { one: { state: 'done', levels: [100], accuracy: 100 } } }, xp: 10, days: ['2026-1-1'] };
    const r1 = await req(port, 'PUT', '/api/progress', { progress: p1, rev: 0 });
    assert.deepEqual([r1.status, r1.json], [200, { ok: true, rev: 1 }]);
    const p2 = { marks: { c: { two: { state: 'done', levels: [90], accuracy: 90 } } }, xp: 10, days: ['2026-1-1'] };
    // 不带 rev 的裸进度或缺少 rev 字段的请求会被拒绝，不会覆盖已有进度
    assert.equal((await req(port, 'PUT', '/api/progress', p2)).status, 400);
    assert.equal((await req(port, 'PUT', '/api/progress', { progress: p2 })).status, 400);
    assert.deepEqual((await req(port, 'GET', '/api/progress')).json.progress.marks, p1.marks);
    const r2 = await req(port, 'PUT', '/api/progress', { progress: p2, rev: 0 });
    assert.equal(r2.status, 409);
    assert.equal(r2.json.rev, 1);
    assert.deepEqual(r2.json.progress.marks, p1.marks);
  });
});

test('多标签页同步进度：A 学完 one，B 再学完 two，服务端和本地存储同时保留两条记录', async () => {
  await withServer(async port => {
    const runTab = (label: string, delayMs: number, concept: string, storageFile: string) =>
      new Promise<string>((resolve, reject) => {
        const script = `
          import { readFileSync, writeFileSync, existsSync } from 'node:fs';
          const file = ${JSON.stringify(storageFile)};
          const readMap = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
          globalThis.localStorage = {
            getItem: k => (k in readMap() ? readMap()[k] : null),
            setItem: (k, v) => { const m = readMap(); m[k] = String(v); writeFileSync(file, JSON.stringify(m)); },
            removeItem: k => { const m = readMap(); delete m[k]; writeFileSync(file, JSON.stringify(m)); },
          };
          const origFetch = globalThis.fetch;
          globalThis.fetch = (input, init) => origFetch(typeof input === 'string' && input.startsWith('/') ? 'http://localhost:${port}' + input : input, init);
          const api = await import('./src/api.ts');
          const prog = await import('./src/progress.ts');
          await new Promise(ok => api.boot(ok));
          await new Promise(r => setTimeout(r, ${delayMs}));
          prog.finish('c', ${JSON.stringify(concept)}, 1, 100, 10);
          await new Promise(r => setTimeout(r, 400));
          process.stdout.write(localStorage.getItem('shixue:progress:v1') ?? '');
        `;
        const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '';
        child.stdout.on('data', d => (out += d));
        child.stderr.on('data', d => (err += d));
        child.on('exit', code => (code === 0 ? resolve(out) : reject(new Error(label + ': ' + err))));
      });

    // 场景 A：共享同一份 localStorage（模拟同浏览器双标签页，甚至不依赖 storage 事件）
    const dir = await mkdtemp(join(tmpdir(), 'shixue-tabs-'));
    const sharedStorage = join(dir, 'ls-shared.json');
    const [outA, outB] = await Promise.all([
      runTab('tabA', 50, 'one', sharedStorage),
      runTab('tabB', 250, 'two', sharedStorage),
    ]);
    assert.ok(outA.includes('one'));
    const localShared = JSON.parse(outB);
    assert.deepEqual(Object.keys(localShared.marks.c).sort(), ['one', 'two']);
    const srv1 = await req(port, 'GET', '/api/progress');
    assert.deepEqual(Object.keys(srv1.json.progress.marks.c).sort(), ['one', 'two']);

    // 场景 B：各自独立 localStorage（模拟两个浏览器/无 storage 共享，全靠服务端 409 合并）
    const [outC, outD] = await Promise.all([
      runTab('tabC', 50, 'three', join(dir, 'ls-c.json')),
      runTab('tabD', 250, 'four', join(dir, 'ls-d.json')),
    ]);
    assert.ok(outC.includes('three'));
    const localD = JSON.parse(outD);
    assert.deepEqual(Object.keys(localD.marks.c).sort(), ['four', 'one', 'three', 'two']);
    const srv2 = await req(port, 'GET', '/api/progress');
    assert.deepEqual(Object.keys(srv2.json.progress.marks.c).sort(), ['four', 'one', 'three', 'two']);
  });
});

test('本地服务：配置 OWNER_HOSTS 和 OWNER_SUBNETS 时按网段和白名单主机放行并校验 Origin', async () => {
  await withServer(async port => {
    const okHost = `boxnas.lan:${port}`;
    const s1 = await req(port, 'GET', '/api/status', undefined, okHost);
    assert.equal(s1.status, 200);
    assert.equal(s1.json.canCreate, true);
    assert.equal(s1.json.canAttach, true);
    assert.equal(s1.headers['x-frame-options'], 'DENY');
    assert.equal((await req(port, 'GET', '/python.html', undefined, okHost)).headers['x-frame-options'], 'SAMEORIGIN');
    // 未在白名单内的 Host 或跨站 Origin 均 403 拒绝
    assert.equal((await req(port, 'GET', '/api/status', undefined, `localhost:${port}`)).status, 403);
    assert.equal((await req(port, 'GET', '/api/status', undefined, okHost, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await req(port, 'GET', '/api/status', undefined, okHost, { origin: `http://${okHost}` })).status, 200);
    assert.equal((await req(port, 'GET', '/api/settings', undefined, okHost)).status, 200);
  }, { OWNER_HOSTS: 'boxnas.lan,127.0.0.1', OWNER_SUBNETS: '127.0.0.' }, port => `boxnas.lan:${port}`);
});
