import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { allConcepts, EXAM_MAX, type Course, type Session } from '../shared/course.ts';
import { Ask, coach, Hurdle, toMessages } from '../shared/coach.ts';
import { createTutor, importCopy, importNote, newCourse } from '../shared/tutor.ts';
import { Doc, docsProblem, originsOf, toSource } from '../shared/source.ts';
import { withLang } from './lang.ts';
import { ownLangFirst, t } from '../shared/i18n/index.ts';
import { fetchPage } from './web.ts';
import { detect, tidyUrl } from '../shared/detect.ts';
import { Endpoint, oneEach, ENGINES, PING, SettingsInput, settingsProblem, urlProblem } from '../shared/settings.ts';
import { generateObject, generateWith } from './agent.ts';
import { BadSettings, keyFor, loadSettings, saveSettings, viewSettings, withKey } from './settings.ts';
import { PLUGINS } from '../shared/plugins.ts';
import { deeptutorConfigured, draftOutline } from './deeptutor.ts';
import { allLevels, appendChat, installedPlugins, list, listExamples, load, loadChat, loadLevels, loadProgress, loadProgressRev, loadSource, remove, save, saveLevels, saveProgress, saveSource, setPlugin } from './store.ts';
import { createUpdater } from './updater.ts';

let activeServer: ReturnType<typeof serve> | null = null;
const updater = createUpdater({
  onRestart: () => {
    activeServer?.close();
    setTimeout(() => process.exit(0), 200).unref();
  },
});

const { originalOf, thinking, isBuilding, startTurn, startBuild, choosePlugins, unlearn, view, level, exam, levelProgress, adjust, lead, adapt, forOthers } = createTutor({
  generate: generateObject,
  load,
  save,
  loadChat,
  appendChat,
  loadLevels,
  saveLevels,
  loadSource,
  saveSource,
  draftOutline: deeptutorConfigured ? draftOutline : undefined,
  installedPlugins,
  shelf: async () => ({ courses: await list(), marks: await marks() }),
  concurrency: Number(process.env.BUILD_CONCURRENCY ?? 3),
});

const PORT = Number(process.env.PORT ?? 8787);
// 默认只有本机能访问。设 HOST=0.0.0.0 后，同一网络的人可以打开链接学习。
const HOST = process.env.HOST ?? '127.0.0.1';

const app = new Hono();
app.use('*', withLang);

const isLoopback = (c: Context) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(getConnInfo(c).remote.address ?? '');

const splitEnv = (name: string) => (process.env[name] ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const ownerHosts = splitEnv('OWNER_HOSTS');
const ownerSubnets = splitEnv('OWNER_SUBNETS');
const lanOwner = ownerHosts.length > 0 && ownerSubnets.length > 0;
const lanAddresses = new Set(ownerHosts.map(name => (name.includes(':') ? name : `${name}:${PORT}`)));

/** 地址栏也是本机：挡住别的网站把域名指到 127.0.0.1 来冒充主人（DNS rebinding）。 */
const isLocalhost = (c: Context) => {
  const host = (c.req.header('host') ?? '').toLowerCase();
  return lanOwner ? lanAddresses.has(host) : ['localhost', '127.0.0.1', '[::1]'].includes(host.replace(/:\d+$/, ''));
};

/** 生成课程会消耗你本机 agent 的额度，所以访客只能学习，不能触发生成或写入。除了来自本机，地址栏也必须是本机。 */
const isOwner = (c: Context) => {
  if (!lanOwner) return isLoopback(c) && isLocalhost(c);
  const ip = (getConnInfo(c).remote.address ?? '').replace(/^::ffff:/, '').toLowerCase();
  return ownerSubnets.some(prefix => ip.startsWith(prefix)) && isLocalhost(c);
};

/** 回环来源但地址栏不是本机（DNS rebinding）：连只读接口和页面都直接拒绝，不按访客放行；同时给所有响应加上防嵌入头。 */
app.use('*', async (c, next) => {
  if (lanOwner) {
    const origin = c.req.header('origin')?.toLowerCase();
    const host = (c.req.header('host') ?? '').toLowerCase();
    if (!isOwner(c) || (origin && origin !== `http://${host}`)) return c.text('Forbidden', 403);
  } else if (isLoopback(c) && !isLocalhost(c)) {
    return c.json({ error: t`仅支持通过 localhost 访问` }, 403);
  }
  await next();
  // 运行课程代码的隔离页需要嵌在自己的页面里，见 src/python/kernel.ts。
  const same = c.req.path === '/python.html';
  c.header('x-frame-options', same ? 'SAMEORIGIN' : 'DENY');
  c.header('content-security-policy', `frame-ancestors ${same ? "'self'" : "'none'"}`);
});

app.use('/api/*', async (c, next) => {
  if (c.req.method !== 'GET') {
    if (!isOwner(c)) return c.json({ error: t`无权创建或导入课程` }, 403);
    // 强制 JSON 会触发浏览器的跨域预检，挡住其他网站替你发起生成。
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: t`需要 JSON` }, 415);
  }
  await next();
});

/** 访客看到的和分享出去的一样：主人全部学完之前只有大纲。 */
const marks = async () => ((await loadProgress()) as { marks?: Record<string, Parameters<typeof forOthers>[1]> }).marks ?? {};
const seen = async (c: Context, course: Course) => (isOwner(c) ? view(course) : forOthers(course, (await marks())[course.id]));

const session = async (c: Context, course: Course): Promise<Session> => ({
  course: await seen(c, course),
  mine: isOwner(c),
  chat: isOwner(c) ? await loadChat(course.id) : [],
  thinking: thinking(course.id),
});
const missing = () => ({ error: t`课程不存在` });

app.get('/api/status', async c => {
  const engine = await loadSettings().then(s => (s.engine === 'custom' ? s.models.custom : ENGINES[s.engine].name), () => t`设置无效`);
  return c.json({ canCreate: isOwner(c), canAsk: isOwner(c), canPublish: false, planner: deeptutorConfigured ? 'DeepTutor' : engine, plugins: await installedPlugins(), canInstall: isOwner(c), canAttach: isOwner(c) && isLocalhost(c), ...(isOwner(c) && { engine, ...updater.summary() }) });
});

/**
 * 设置里能填要执行的命令，所以比别的接口更严：除了来自本机，地址栏也必须是本机。
 * 否则别的网站可以把自己的域名指到 127.0.0.1，冒充主人改命令。
 */
app.use('/api/settings/*', async (c, next) => {
  if (!isOwner(c) || !isLocalhost(c)) return c.json({ error: t`仅支持通过 localhost 修改设置` }, 403);
  await next();
});
/** 安装或卸载插件，对打开这个页面的所有人生效。 */
app.put('/api/settings/plugins/:id', async c => {
  const id = c.req.param('id');
  const q = z.object({ on: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!q.success || !PLUGINS.some(p => p.id === id)) return c.json({ error: t`插件不存在` }, 400);
  return c.json({ installed: await setPlugin(id, q.data.on) });
});
app.get('/api/settings', async c => c.json(viewSettings(await loadSettings())));

const readSettings = async (c: Context) => {
  const s = SettingsInput.safeParse(await c.req.json().catch(() => null));
  if (!s.success) return { error: t`设置格式错误` };
  const error = settingsProblem(s.data);
  return error ? { error } : { settings: await withKey(s.data) };
};
app.put('/api/settings', async c => {
  const { settings, error } = await readSettings(c);
  if (!settings) return c.json({ error }, 400);
  await saveSettings(settings);
  return c.json(viewSettings(settings));
});
app.get('/api/settings/update', c => c.json(updater.state()));
app.post('/api/settings/update/check', async c => c.json(await updater.check()));
app.post('/api/settings/update/apply', c => {
  const r = updater.apply();
  return c.json(r.state, r.started ? 202 : 409);
});
app.post('/api/settings/update/rollback', async c => {
  const r = await updater.rollback();
  return c.json(r.state, r.started ? 202 : 409);
});

/** 认出接口的协议，取回模型列表。 */
app.post('/api/settings/detect', async c => {
  const q = Endpoint.safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: t`设置的格式不对` }, 400);
  const baseUrl = tidyUrl(q.data.baseUrl);
  const error = urlProblem(baseUrl);
  if (error) return c.json({ error }, 400);
  try {
    const key = await keyFor({ ...q.data, baseUrl });
    const found = await detect(baseUrl, key, url => t`无法连接 ${new URL(url).host}，请检查地址和服务状态`);
    // 模型列表来自上游，不能把它回显的密钥带回界面。
    if (key) found.models = found.models.filter(id => !id.includes(key));
    return c.json(found);
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/** 用还没保存的设置真问一句，看能不能用。 */
app.post('/api/settings/test', async c => {
  const { settings, error } = await readSettings(c);
  if (!settings) return c.json({ error }, 400);
  const since = Date.now();
  try {
    await Promise.all(oneEach(settings).map(role => generateWith(settings, { ...PING, role })));
    return c.json({ ms: Date.now() - since });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/** 主人的学习进度存在本机；访客的只留在他们自己的浏览器。 */
app.get('/api/progress', async c => c.json(isOwner(c) ? await loadProgressRev() : { progress: null, rev: 0 }));

const Progress = z.object({
  marks: z.record(z.string(), z.record(z.string(), z.object({
    state: z.enum(['done', 'skipped']),
    accuracy: z.number().optional(),
    levels: z.array(z.number()).optional(),
    pass: z.boolean().optional(),
  }))),
  again: z.record(z.string(), z.record(z.string(), z.object({ level: z.number(), n: z.number(), missed: z.array(z.number()) }))).optional(),
  memory: z.record(z.string(), z.record(z.string(), z.object({ at: z.number(), h: z.number() }))).optional(),
  xp: z.number(),
  days: z.array(z.string()),
});
const ProgressBody = z.object({ progress: Progress, rev: z.number().int().min(0) });
app.put('/api/progress', async c => {
  const p = ProgressBody.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: t`进度格式错误` }, 400);
  const rev = await saveProgress(p.data.progress, p.data.rev);
  if (rev) return c.json({ ok: true, rev });
  return c.json({ error: t`数据已被更新`, ...(await loadProgressRev()) }, 409);
});

/** 全部数据，给网站版导入。 */
app.get('/api/backup', async c => {
  if (!isOwner(c)) return c.json({ error: t`无权导出` }, 403);
  const courses = await list();
  const each = async <T>(get: (course: Course) => Promise<T>) => Object.fromEntries(await Promise.all(courses.map(async k => [k.id, await get(k)] as const)));
  return c.json({ shixue: 'backup', courses, chats: await each(k => loadChat(k.id)), levels: await each(allLevels), progress: await loadProgress() });
});

app.get('/api/courses', async c => c.json(await Promise.all((await list()).map(async k => ({ ...(await seen(c, k)), mine: isOwner(c) })))));

app.get('/api/courses/:id', async c => {
  const course = await load(c.req.param('id'));
  return course ? c.json(await session(c, course)) : c.json(missing(), 404);
});

const Say = z.object({ text: z.string().trim().min(1).max(4000), focus: z.string().max(80).optional() });

/** 抓学习者给的网址。会替他访问外面的网站，所以和设置一样严。 */
app.post('/api/fetch', async c => {
  if (!isLocalhost(c)) return c.json({ error: t`仅支持通过 localhost 添加网址` }, 403);
  const q = z.object({ url: z.string().trim().min(1).max(2000) }).safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: t`网址格式不正确` }, 400);
  try {
    return c.json(await fetchPage(q.data.url));
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});
/** 浏览器读 PDF 要用的字体编码表和解码器。 */
app.use('/api/pdfjs/*', serveStatic({ root: './node_modules/pdfjs-dist', rewriteRequestPath: p => p.replace('/api/pdfjs', '') }));

const tooBig = bodyLimit({ maxSize: 64 * 1024 * 1024, onError: c => c.json({ error: t`资料过大，请拆分后添加` }, 413) });
app.post('/api/courses', tooBig, async c => {
  const said = Say.extend({ docs: z.array(Doc).default([]) }).safeParse(await c.req.json().catch(() => null));
  if (!said.success) return c.json({ error: t`请输入内容，最多 4000 字` }, 400);
  const { docs } = said.data;
  const problem = docs.length ? docsProblem(docs) : null;
  if (problem) return c.json({ error: problem }, 400);
  const course = newCourse(said.data.text);
  if (docs.length) {
    course.source = originsOf(docs);
    await saveSource(course.id, toSource(docs));
  }
  await save(course);
  startTurn(course.id, { role: 'user', text: said.data.text });
  return c.json({ id: course.id }, 201);
});

app.post('/api/courses/:id/chat', async c => {
  const id = c.req.param('id');
  const said = Say.safeParse(await c.req.json().catch(() => null));
  if (!said.success) return c.json({ error: t`请输入内容，最多 4000 字` }, 400);
  if (!(await load(id))) return c.json(missing(), 404);
  if (thinking(id)) return c.json({ error: t`请等待回复完成后再发送` }, 409);
  startTurn(id, { role: 'user', ...said.data });
  return c.json({ id });
});

app.get('/api/courses/:id/making', c => c.json({ making: levelProgress(c.req.param('id'), c.req.query('concept') ?? '', Number(c.req.query('level')), Number(c.req.query('again') ?? 0)) }));

/** 取第 n 级的题，没有就现出。 */
app.post('/api/courses/:id/levels', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(missing(), 404);
  const q = z.object({ concept: z.string().max(80), level: z.number().int().min(1).max(3), again: z.object({ n: z.number().int().min(1).max(99), missed: z.array(z.number().int().min(0)).max(30) }).optional(), renew: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: t`等级不存在` }, 400);
  if (q.data.level === 1 && !q.data.again && thinking(course.id) && (q.data.renew || !allConcepts(course).find(k => k.id === q.data.concept)?.lesson)) {
    return c.json({ error: t`知识图修改中，请稍后再试` }, 409);
  }
  try {
    return c.json({ steps: await level(course, q.data.concept, q.data.level, q.data.again, q.data.renew) });
  } catch (e) {
    console.error(e);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/** 跳关测试或复习：现出一份。 */
app.post('/api/courses/:id/exam', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(missing(), 404);
  const q = z.object({ concepts: z.array(z.string().max(80)).min(1).max(EXAM_MAX), review: z.array(z.number().int().min(1).max(3)).max(EXAM_MAX).optional() }).safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: t`每次最多测试 ${EXAM_MAX} 关` }, 400);
  try {
    return c.json(await exam(course, q.data.concepts, q.data.review));
  } catch (e) {
    console.error(e);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/** 上课时问助教。问答记进这门课的对话；没记上也照样把回复给他，由界面说明。 */
app.post('/api/courses/:id/ask', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(missing(), 404);
  const q = Ask.safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: t`请输入内容，最多 4000 字` }, 400);
  try {
    const { concept, level: n, again, visit } = q.data;
    const steps = n > 1 || again ? await level(course, concept, n, again ? { n: again, missed: [] } : undefined) : undefined;
    const answer = await coach(generateObject, course, q.data, steps, await loadChat(course.id), await originalOf(course, allConcepts(course).filter(k => k.id === concept)));
    // 等回复的时候课程可能已经删了，别再留下一份对话
    const saved = !!visit && !!(await load(course.id)) && await appendChat(course.id, ...toMessages(course, q.data, answer.reply, steps, answer.figure)).then(() => true, e => { console.error('对话没有存上:', e); return false; });
    return c.json({ ...answer, saved });
  } catch (e) {
    console.error(e);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

app.post('/api/courses/:id/export', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(missing(), 404);
  const q = z.object({ prompt: z.string().max(4000) }).safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: t`创建提示词最多 4000 字` }, 400);
  return c.json(await forOthers(course, (await marks())[course.id], q.data.prompt));
});

/** 改编成新课，原课不动。 */
app.post('/api/courses/:id/adapt', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(missing(), 404);
  const q = z.object({ text: z.string().trim().min(1).max(1000) }).safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: t`请输入改编要求，最多 1000 字` }, 400);
  if (!allConcepts(course).length) return c.json({ error: t`知识图未生成` }, 409);
  return c.json({ id: (await adapt(course, q.data.text)).child.id }, 201);
});

/** 学习者觉得太难：lead 给这道题出铺垫题，adjust 调整后面的题。 */
app.post('/api/courses/:id/:act{lead|adjust}', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(missing(), 404);
  const q = Hurdle.safeParse(await c.req.json().catch(() => null));
  if (!q.success) return c.json({ error: t`难点格式错误` }, 400);
  try {
    if (c.req.param('act') === 'lead') return c.json({ steps: await lead(course, q.data) });
    await adjust(course, q.data);
    return c.json({ id: course.id });
  } catch (e) {
    console.error(e);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/** 学习者选了用不用课程建议的插件。 */
app.post('/api/courses/:id/plugins', async c => {
  const id = c.req.param('id');
  if (!(await load(id))) return c.json(missing(), 404);
  const picks = z.record(z.string().max(40), z.boolean()).safeParse(await c.req.json().catch(() => null));
  if (!picks.success) return c.json({ error: t`插件格式错误` }, 400);
  if (thinking(id)) return c.json({ error: t`知识图修改中，请稍后再试` }, 409);
  await choosePlugins(id, picks.data);
  return c.json({ id });
});

/** 不再当成学过的知识点。 */
app.post('/api/courses/:id/unlearn', async c => {
  const id = c.req.param('id');
  const course = await load(id);
  if (!course) return c.json(missing(), 404);
  const q = z.object({ concept: z.string().max(80), off: z.enum(['no', 'forgot']) }).safeParse(await c.req.json().catch(() => null));
  if (!q.success || !allConcepts(course).find(k => k.id === q.data.concept)?.learned) return c.json({ error: t`知识点不存在` }, 400);
  if (thinking(id)) return c.json({ error: t`知识图修改中，请稍后再试` }, 409);
  await unlearn(id, q.data.concept, q.data.off);
  return c.json({ id });
});

/** 学习者确认知识图后才出题；中断后再次调用会接着做。 */
app.post('/api/courses/:id/build', async c => {
  const course = await load(c.req.param('id'));
  if (!course) return c.json(missing(), 404);
  if (!course.modules.length) return c.json({ error: t`知识图未生成` }, 409);
  if (thinking(course.id)) return c.json({ error: t`知识图修改中，请稍后再试` }, 409);
  const skip = z.object({ skip: z.array(z.string().max(80)).max(200).optional() }).safeParse(await c.req.json().catch(() => null));
  if (allConcepts(course).some(k => !k.lesson)) await startBuild(course, skip.data?.skip);
  return c.json({ id: course.id });
});

app.delete('/api/courses/:id', async c => {
  const id = c.req.param('id');
  if (!(await load(id))) return c.json(missing(), 404);
  if (thinking(id) || isBuilding(id)) return c.json({ error: t`课程处理中，请稍后再删除` }, 409);
  await remove(id);
  return c.json({ id });
});

app.get('/api/examples', async c => c.json(ownLangFirst(await listExamples()).map(({ id, title, audience }) => ({ id, title, audience }))));

app.post('/api/examples/:id', async c => {
  const example = (await listExamples()).find(e => e.id === c.req.param('id'));
  if (!example) return c.json(missing(), 404);
  if (!(await load(example.id))) await save({ ...example, createdAt: new Date().toISOString() });
  return c.json({ id: example.id }, 201);
});

app.post('/api/import', async c => {
  const raw = await c.req.json().catch(() => null);
  try {
    const copy = importCopy(raw);
    await save(copy);
    const note = importNote(copy);
    if (note) await appendChat(copy.id, note);
    return c.json({ id: copy.id }, 201);
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 400);
  }
});

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: e instanceof BadSettings ? e.message : t`服务器错误，请查看终端日志` }, 500);
});

if (existsSync('dist')) app.use('*', serveStatic({ root: './dist' }));

/** 用默认浏览器打开；打不开也没关系，地址已经印在终端里。 */
function openBrowser(url: string) {
  if (!process.argv.includes('--open')) return;
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

/** 这个端口上是不是已经开着一个轻松学。 */
const alreadyOpen = (port: number) =>
  fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(1500) })
    .then(r => r.json())
    .then(s => typeof s?.planner === 'string' && 'canPublish' in s, () => false);

function listen(port: number, tries: number) {
  const server = serve({ fetch: app.fetch, port, hostname: HOST }, () => {
    activeServer = server;
    updater.markHealthy();
    updater.startAutoCheck();
    console.log(`轻松学已启动：http://localhost:${port}\n${deeptutorConfigured ? '大纲：DeepTutor，' : ''}AI 引擎可在「设置」中更改，按 Ctrl+C 退出`);
    openBrowser(`http://localhost:${port}`);
  });
  server.on('error', async (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') throw e;
    if (await alreadyOpen(port)) {
      console.log(`轻松学已经在运行：http://localhost:${port}`);
      openBrowser(`http://localhost:${port}`);
      process.exit(0);
    }
    if (tries > 0) return listen(port + 1, tries - 1);
    console.error(`端口 ${port} 已被占用，请更换端口，例如 PORT=9000`);
    process.exit(1);
  });
}
// 指定了 PORT 就只用它；没指定时，端口被占就往后找。
listen(PORT, process.env.PORT ? 0 : 10);
