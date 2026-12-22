import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { allConcepts, cleanPrereqs, Course, stepProblem, type Session } from '../shared/course.ts';
import { isBuilding, startBuild } from './build.ts';
import { deeptutorConfigured } from './deeptutor.ts';
import { list, listExamples, load, loadChat, remove, save } from './store.ts';
import { startTurn, thinking } from './tutor.ts';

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

/** 进程重启后，没跑完的课程不会自己继续，如实告诉前端。 */
const view = (course: Course): Course =>
  course.build.phase === 'lessons' && !isBuilding(course.id)
    ? { ...course, build: { phase: 'paused', message: '出题中断了' } }
    : course;

const session = async (c: Context, course: Course): Promise<Session> => ({
  course: view(course),
  chat: isOwner(c) ? await loadChat(course.id) : [],
  thinking: thinking(course.id),
});
const MISSING = { error: '没有找到这门课' };

app.get('/api/status', c => c.json({ canCreate: isOwner(c), deeptutor: deeptutorConfigured }));

app.get('/api/courses', async c => c.json((await list()).map(view)));

app.get('/api/courses/:id', async c => {
  const course = await load(c.req.param('id'));
  return course ? c.json(await session(c, course)) : c.json(MISSING, 404);
});

const Say = z.object({ text: z.string().trim().min(1).max(4000), focus: z.string().max(80).optional() });

/** 第一句话就开始一次新的学习。 */
app.post('/api/courses', async c => {
  const said = Say.safeParse(await c.req.json().catch(() => null));
  if (!said.success) return c.json({ error: '先写点什么（最多 4000 字）' }, 400);
  const course: Course = {
    format: 'shixue-course@1',
    id: randomUUID().slice(0, 8),
    title: said.data.text.slice(0, 24),
    subtitle: '',
    topic: said.data.text.slice(0, 120),
    audience: '',
    createdAt: new Date().toISOString(),
    outlineBy: 'agent',
    modules: [],
    build: { phase: 'empty', message: '' },
  };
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

/** 学习者确认知识树后才出题；中断后再次调用会接着做。 */
app.post('/api/courses/:id/build', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(MISSING, 404);
  if (!course.modules.length) return c.json({ error: '还没有知识树' }, 409);
  if (thinking(course.id)) return c.json({ error: '等 agent 改完知识树再开始' }, 409);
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
  const parsed = Course.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '这不是有效的课程文件' }, 400);
  const course = parsed.data;
  if (!allConcepts(course).length) return c.json({ error: '课程文件里没有知识点' }, 400);
  const bad = course.modules.flatMap(m => m.concepts).flatMap(k => k.lesson ?? []).find(stepProblem);
  if (bad) return c.json({ error: `课程里有一道无法作答的题：${stepProblem(bad)}` }, 400);
  // 换新 id，避免覆盖已有课程。
  const done = allConcepts(course).every(k => k.lesson);
  const copy: Course = {
    ...course,
    id: randomUUID().slice(0, 8),
    modules: cleanPrereqs(course.modules),
    build: { phase: done ? 'ready' : 'draft', message: '' },
  };
  await save(copy);
  return c.json({ id: copy.id }, 201);
});

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: '服务器出错了，看一下终端日志' }, 500);
});

if (existsSync('dist')) app.use('*', serveStatic({ root: './dist' }));

serve({ fetch: app.fetch, port: PORT, hostname: HOST }, () => {
  console.log(`API http://${HOST}:${PORT} · 大纲：${deeptutorConfigured ? 'DeepTutor' : '本机 agent'}`);
});
