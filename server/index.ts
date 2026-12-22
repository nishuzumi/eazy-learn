import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { allConcepts, type Course, type Session } from '../shared/course.ts';
import { Ask, coach } from '../shared/coach.ts';
import { createTutor, importCopy, newCourse } from '../shared/tutor.ts';
import { generateObject } from './agent.ts';
import { deeptutorConfigured, draftOutline } from './deeptutor.ts';
import { appendChat, list, listExamples, load, loadChat, loadLevels, loadProgress, remove, save, saveLevels, saveProgress } from './store.ts';

const { thinking, isBuilding, startTurn, startBuild, view, level, levelProgress } = createTutor({
  generate: generateObject,
  load,
  save,
  loadChat,
  appendChat,
  loadLevels,
  saveLevels,
  draftOutline: deeptutorConfigured ? draftOutline : undefined,
  concurrency: Number(process.env.BUILD_CONCURRENCY ?? 3),
});

const PORT = Number(process.env.PORT ?? 8787);
// 默认只有本机能访问。设 HOST=0.0.0.0 后，同一网络的人可以打开链接学习。
const HOST = process.env.HOST ?? '127.0.0.1';

const app = new Hono();

/** 生成课程会消耗你本机 agent 的额度，所以访客只能学习，不能触发生成或写入。 */
const isOwner = (c: Context) => {
  const ip = getConnInfo(c).remote.address ?? '';
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
};

app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET') {
    if (!isOwner(c)) return c.json({ error: '只有课程主人能创建或导入课程' }, 403);
    // 强制 JSON 会触发浏览器的跨域预检，挡住其他网站替你发起生成。
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: '需要 JSON' }, 415);
  }
  await next();
});

const session = async (c: Context, course: Course): Promise<Session> => ({
  course: view(course),
  mine: isOwner(c),
  chat: isOwner(c) ? await loadChat(course.id) : [],
  thinking: thinking(course.id),
});
const MISSING = { error: '没有找到这门课' };

app.get('/api/status', c => c.json({ canCreate: isOwner(c), canAsk: isOwner(c), canPublish: false, planner: deeptutorConfigured ? 'DeepTutor' : '本机 agent' }));

/** 主人的学习进度存在本机文件里；访客的只留在他们自己的浏览器。 */
app.get('/api/progress', async c => c.json({ progress: isOwner(c) ? await loadProgress() : null }));

const Progress = z.object({
  marks: z.record(z.string(), z.record(z.string(), z.object({
    state: z.enum(['done', 'skipped']),
    accuracy: z.number().optional(),
    levels: z.array(z.number()).optional(),
    pass: z.boolean().optional(),
  }))),
  xp: z.number(),
  days: z.array(z.string()),
});
app.put('/api/progress', async c => {
  const p = Progress.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: '进度格式不对' }, 400);
  await saveProgress(p.data);
  return c.json({ ok: true });
});

app.get('/api/courses', async c => c.json((await list()).map(k => ({ ...view(k), mine: isOwner(c) }))));

app.get('/api/courses/:id', async c => {
  const course = await load(c.req.param('id'));
  return course ? c.json(await session(c, course)) : c.json(MISSING, 404);
});

const Say = z.object({ text: z.string().trim().min(1).max(4000), focus: z.string().max(80).optional() });

app.post('/api/courses', async c => {
  const said = Say.safeParse(await c.req.json().catch(() => null));
  if (!said.success) return c.json({ error: '先写点什么（最多 4000 字）' }, 400);
  const course = newCourse(said.data.text);
  await save(course);
  startTurn(course.id, { role: 'user', text: said.data.text });
  return c.json({ id: course.id }, 201);
});

app.post('/api/courses/:id/chat', async c => {
  const id = c.req.param('id');
  const said = Say.safeParse(await c.req.json().catch(() => null));
  if (!said.success) return c.json({ error: '先写点什么（最多 4000 字）' }, 400);
  if (!(await load(id))) return c.json(MISSING, 404);
  if (thinking(id)) return c.json({ error: '等 agent 说完再发' }, 409);
  startTurn(id, { role: 'user', ...said.data });
  return c.json({ id });
});

app.get('/api/courses/:id/making', c => c.json({ making: levelProgress(c.req.param('id'), c.req.query('concept') ?? '', Number(c.req.query('level'))) }));

/** 取第 n 级的题，没有就现出。 */
app.post('/api/courses/:id/levels', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(MISSING, 404);
  const q = z.object({ concept: z.string().max(80), level: z.number().int().min(1).max(3) }).safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: '没有这一级' }, 400);
  try {
    return c.json({ steps: await level(course, q.data.concept, q.data.level) });
  } catch (e) {
    console.error(e);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/** 上课时问助教。不存对话。 */
app.post('/api/courses/:id/ask', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(MISSING, 404);
  const q = Ask.safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: '先写点什么（最多 4000 字）' }, 400);
  try {
    return c.json({ reply: await coach(generateObject, course, q.data, q.data.level > 1 ? await level(course, q.data.concept, q.data.level) : undefined) });
  } catch (e) {
    console.error(e);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/** 学习者确认知识图后才出题；中断后再次调用会接着做。 */
app.post('/api/courses/:id/build', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(MISSING, 404);
  if (!course.modules.length) return c.json({ error: '还没有知识图' }, 409);
  if (thinking(course.id)) return c.json({ error: '等 agent 改完知识图再开始' }, 409);
  if (allConcepts(course).some(k => !k.lesson)) await startBuild(course);
  return c.json({ id: course.id });
});

app.delete('/api/courses/:id', async c => {
  const id = c.req.param('id');
  if (!(await load(id))) return c.json(MISSING, 404);
  if (thinking(id) || isBuilding(id)) return c.json({ error: 'agent 正在处理这门课，稍后再删' }, 409);
  await remove(id);
  return c.json({ id });
});

app.get('/api/examples', async c => c.json((await listExamples()).map(({ id, title, audience }) => ({ id, title, audience }))));

app.post('/api/examples/:id', async c => {
  const example = (await listExamples()).find(e => e.id === c.req.param('id'));
  if (!example) return c.json(MISSING, 404);
  if (!(await load(example.id))) await save({ ...example, createdAt: new Date().toISOString() });
  return c.json({ id: example.id }, 201);
});

app.post('/api/import', async c => {
  const raw = await c.req.json().catch(() => null);
  try {
    const copy = importCopy(raw);
    await save(copy);
    return c.json({ id: copy.id }, 201);
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: '服务器出错了，看一下终端日志' }, 500);
});

if (existsSync('dist')) app.use('*', serveStatic({ root: './dist' }));

/** 用默认浏览器打开；打不开也没关系，地址已经印在终端里。 */
function openBrowser(url: string) {
  if (!process.argv.includes('--open')) return;
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

/** 这个端口上是不是已经开着一个柿学。 */
const alreadyOpen = (port: number) =>
  fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(1500) })
    .then(r => r.json())
    .then(s => typeof s?.planner === 'string' && 'canPublish' in s, () => false);

function listen(port: number, tries: number) {
  const server = serve({ fetch: app.fetch, port, hostname: HOST }, () => {
    console.log(`柿学已启动：http://localhost:${port}\n大纲：${deeptutorConfigured ? 'DeepTutor' : '本机 agent'}，按 Ctrl+C 退出`);
    openBrowser(`http://localhost:${port}`);
  });
  server.on('error', async (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') throw e;
    if (await alreadyOpen(port)) {
      console.log(`柿学已经在运行：http://localhost:${port}`);
      openBrowser(`http://localhost:${port}`);
      process.exit(0);
    }
    if (tries > 0) return listen(port + 1, tries - 1);
    console.error(`端口 ${port} 被别的程序占用了，换一个再试，比如 PORT=9000`);
    process.exit(1);
  });
}
// 指定了 PORT 就只用它；没指定时，端口被占就往后找。
listen(PORT, process.env.PORT ? 0 : 10);
