import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { cleanPrereqs, Course, stepProblem } from '../shared/course.ts';
import { isBuilding, startBuild } from './build.ts';
import { deeptutorConfigured } from './deeptutor.ts';
import { list, load, save } from './store.ts';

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
  ['outline', 'lessons'].includes(course.build.phase) && !isBuilding(course.id)
    ? { ...course, build: { phase: 'paused', message: '生成中断了' } }
    : course;

app.get('/api/status', c => c.json({ canCreate: isOwner(c), deeptutor: deeptutorConfigured }));

app.get('/api/courses', async c => c.json((await list()).map(view)));

app.get('/api/courses/:id', async c => {
  const course = await load(c.req.param('id'));
  return course ? c.json(view(course)) : c.json({ error: '没有找到这门课' }, 404);
});

const NewCourse = z.object({ topic: z.string().trim().min(2).max(120), audience: z.string().trim().max(500) });

app.post('/api/courses', async c => {
  const input = NewCourse.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: '请写下想学的主题（2-120 字）' }, 400);
  const course: Course = {
    format: 'shixue-course@1',
    id: randomUUID().slice(0, 8),
    title: input.data.topic,
    subtitle: '',
    topic: input.data.topic,
    audience: input.data.audience || '零基础的好奇学习者',
    createdAt: new Date().toISOString(),
    outlineBy: 'agent',
    modules: [],
    build: { phase: 'outline', message: '准备中' },
  };
  await save(course);
  startBuild(course);
  return c.json(course, 201);
});

app.post('/api/courses/:id/resume', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json({ error: '没有找到这门课' }, 404);
  if (course.build.phase !== 'ready') startBuild(course);
  return c.json(course);
});

app.post('/api/import', async c => {
  const parsed = Course.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '这不是有效的课程文件' }, 400);
  const course = parsed.data;
  const bad = course.modules.flatMap(m => m.concepts).flatMap(k => k.lesson ?? []).find(stepProblem);
  if (bad) return c.json({ error: `课程里有一道无法作答的题：${stepProblem(bad)}` }, 400);
  // 换新 id，避免覆盖已有课程。
  const copy = { ...course, id: randomUUID().slice(0, 8), modules: cleanPrereqs(course.modules) };
  await save(copy);
  return c.json(copy, 201);
});

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: '服务器出错了，看一下终端日志' }, 500);
});

if (existsSync('dist')) app.use('*', serveStatic({ root: './dist' }));

serve({ fetch: app.fetch, port: PORT, hostname: HOST }, () => {
  console.log(`API http://${HOST}:${PORT} · 大纲：${deeptutorConfigured ? 'DeepTutor' : '本机 agent'}`);
});
