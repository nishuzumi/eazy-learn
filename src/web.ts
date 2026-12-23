/** 网站版：和 api.ts 导出同样的函数。不登录能学现成的课；登录后数据存在网站的数据库，出题由浏览器直接连用户自己的模型。 */
import { isBackup } from '../shared/backup.ts';
import { detect, tidyUrl, type Found } from '../shared/detect.ts';
import { EFFORT_DEFAULTS, ENGINES, settingsProblem, urlProblem, type Endpoint, type SettingsInput, type SettingsView } from '../shared/settings.ts';
import { StopError } from '../shared/tutor.ts';
import { z } from 'zod';
import type { Status } from './api.ts';
import { createBrowser, type Db, type Doc, type Snap } from './browser.ts';
import { generateWith, whyUnreachable, type Model } from './model.ts';
import { absorb, belongTo, memoryOnly, merge, type Store } from './progress.ts';

export { saveFile } from './save.ts';

type User = { id: string; email: string };
let user: User | null = null;

async function call<T>(method: string, path: string, body?: unknown, ok: number[] = []): Promise<T> {
  const res = await fetch(`/api${path}`, method === 'GET' ? {} : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
    .catch(() => { throw new Error('连不上网站，检查网络后再试'); });
  const data = await res.json().catch(() => null);
  if (!res.ok && !ok.includes(res.status)) throw new Error(data?.error ?? `请求失败（${res.status}）`);
  return data as T;
}

/* 数据库：browser.ts 用的路径 → 服务器的接口。路径里的用户 id 不发给服务器，那边只认登录状态。 */
type Row = { data: Record<string, unknown> | null; rev: number };
const place = (path: string) => {
  const [kind, id] = path.replace(/^data\/users\/[^/]+\/(home\/)?/, '').split('/');
  return { kind, url: `/docs/${kind}/${encodeURIComponent(id ?? 'mine')}` };
};
const snap = (id: string, data: Record<string, unknown> | null): Snap => ({ id, exists: !!data, data: () => data ?? undefined, metadata: { fromCache: false } });
let progressRev = 0;

const db: Db = {
  doc(path): Doc {
    const { kind, url } = place(path);
    return {
      async get() {
        const { data, rev } = await call<Row>('GET', url);
        if (kind === 'progress') progressRev = rev;
        return snap(url, data);
      },
      async set(value) {
        if (kind !== 'progress') return void await call('PUT', url, { data: value });
        // 别的设备可能也在学：撞上了就合并再写，不盖掉对方的
        let mine = value as Store;
        for (let i = 0; i < 5; i++) {
          const r = await call<Row & { error?: string }>('PUT', url, { data: mine, rev: progressRev }, [409]);
          progressRev = r.rev;
          if (!r.error) return;
          const theirs = r.data as Partial<Store> | null;
          if (theirs) { mine = merge(mine, { marks: {}, xp: 0, days: [], ...theirs }); absorb(theirs); }
        }
        throw new Error('别的设备一直在改进度，稍后会再试');
      },
      delete: () => call('DELETE', url),
    };
  },
  collection(path) {
    const { kind } = place(path);
    return {
      async get() {
        const docs: Snap[] = [];
        // 课程库以后用分享码代替
        if (path === 'library') return { docs };
        for (let after: string | null = ''; after !== null;) {
          const page: { docs: { id: string; data?: Record<string, unknown> }[]; next: string | null } = await call('GET', `/docs/${kind}?after=${encodeURIComponent(after)}`);
          docs.push(...page.docs.map(d => snap(d.id, d.data ?? null)));
          after = page.next;
        }
        return { docs };
      },
    };
  },
};

/* 模型设置只留在这个浏览器里。 */
const MODEL = 'shixue:model';
const SavedModel = z.object({ protocol: z.enum(['openai-completions', 'anthropic-messages']), baseUrl: z.string(), model: z.string(), apiKey: z.string(), effort: z.enum(['default', 'low', 'medium', 'high']).default('default') });
function loadModel(): Model | null {
  try { return SavedModel.parse(JSON.parse(localStorage.getItem(MODEL) ?? 'null')); } catch { return null; }
}
const origin = (url: string) => (URL.canParse(url) ? new URL(url).origin : '');
function toModel(s: SettingsInput): Model {
  const problem = settingsProblem(s);
  if (problem) throw new Error(problem);
  return { ...s.custom, model: s.models.custom, effort: s.efforts.custom, apiKey: keyFor({ baseUrl: s.custom.baseUrl, apiKey: s.apiKey }) };
}
/** 换了服务器就不带上原来的密钥，免得发错地方。 */
function keyFor({ baseUrl, apiKey }: Endpoint): string {
  const old = loadModel();
  return apiKey ?? (old && origin(old.baseUrl) === origin(baseUrl) ? old.apiKey : '');
}
const view = (m: Model | null): SettingsView => ({
  engine: 'custom',
  models: { claude: '', codex: '', opencode: '', pi: '', custom: m?.model ?? '' },
  efforts: { ...EFFORT_DEFAULTS, custom: m?.effort ?? 'default' },
  custom: { protocol: m?.protocol ?? 'openai-completions', baseUrl: m?.baseUrl ?? '' },
  hasKey: !!m?.apiKey,
  web: { email: user?.email ?? '' },
});
export const getSettings = async (): Promise<SettingsView> => view(loadModel());
export async function saveSettings(s: SettingsInput): Promise<SettingsView> {
  const m = toModel(s);
  try { localStorage.setItem(MODEL, JSON.stringify(m)); } catch { throw new Error('浏览器不让保存，检查是不是无痕模式'); }
  return view(m);
}
export async function detectModels(q: Endpoint): Promise<Found> {
  const baseUrl = tidyUrl(q.baseUrl);
  const problem = urlProblem(baseUrl);
  if (problem) throw new Error(problem);
  return detect(baseUrl, keyFor({ ...q, baseUrl }), url => whyUnreachable(url, location));
}
export async function testSettings(s: SettingsInput): Promise<{ ms: number }> {
  const since = Date.now();
  await generateWith(toModel(s))({ schema: z.object({ ok: z.boolean() }), instructions: '你在做连接测试。', prompt: '回复 ok 为 true。' });
  return { ms: Date.now() - since };
}

const core = createBrowser({
  async env() {
    const status: Status = user
      ? { canCreate: true, canAsk: true, canPublish: false, engine: loadModel()?.model || ENGINES.custom.name }
      : { canCreate: false, canAsk: false, canPublish: false, guest: true };
    return { db: user && db, uid: user?.id ?? null, status };
  },
  generate(o) {
    if (!user) throw new StopError('登录后才能生成课程和提问');
    const m = loadModel();
    if (!m) throw new StopError('还没有填模型，先在左下角的「设置」里填好');
    return generateWith(m)(o);
  },
  explain: e => (e instanceof Error ? e : new Error(String(e))),
  needLogin: '登录后才能保存课程',
});
export const { getStatus, listCourses, listExamples, getSession, startSession, say, ask, getLevel, getExam, getMaking, build, removeCourse, openExample, publish } = core;
/** 单门课程，或本地版导出的全部数据。 */
export const importCourse = (raw: unknown) => (isBackup(raw) ? core.restore(raw) : core.importCourse(raw));
export const backup = async (): Promise<string> => { throw new Error('网站版还不能导出全部数据'); };

/* 登录 */
export const loginWays = () => call<{ github: boolean; email: boolean }>('GET', '/login');
export async function loginWithGithub() {
  const { url } = await auth<{ url: string }>('/sign-in/social', { provider: 'github', callbackURL: '/', errorCallbackURL: '/' });
  location.href = url;
}
export const sendLink = (email: string) => auth('/sign-in/magic-link', { email, callbackURL: '/' });
/** 用掉邮件里的登录链接：服务器登录好后跳回首页。 */
export const useLink = (token: string) => { location.href = `/api/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL: '/', errorCallbackURL: '/' })}`; };
export const loggedIn = () => fetch('/api/auth/get-session').then(r => r.json()).then(s => !!s, () => false);

async function auth<T>(path: string, body: object): Promise<T> {
  const res = await fetch(`/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .catch(() => { throw new Error('连不上网站，检查网络后再试'); });
  const data = await res.json().catch(() => null);
  if (res.status === 429) throw new Error('试得太频繁了，过一分钟再试');
  if (!res.ok) throw new Error(data?.code === 'INVALID_EMAIL' || res.status === 400 ? '邮箱地址不对' : '没有成功，稍后再试');
  return data;
}

/** 退出前先把没写完的写完；这个浏览器里的进度和密钥都清掉。 */
export async function signOut() {
  await core.flush();
  await auth('/sign-out', {});
  belongTo(null);
  localStorage.removeItem(MODEL);
  location.href = '/';
}

const linkToken = () => /^#login=([A-Za-z]+)$/.exec(location.hash)?.[1];
/** 打开登录窗口。token 是从邮件里的链接带来的。 */
export const login = (problem = '', token?: string) => void import('./Login.tsx').then(l => l.showLogin({ problem, token }));

/** 不登录也直接进去学；登录过的才接上数据库。 */
export function boot(start: () => void) {
  void (async () => {
    const session = await fetch('/api/auth/get-session').then(r => (r.ok ? r.json() : undefined)).catch(() => undefined) as { user: User } | null | undefined;
    const token = linkToken();
    const error = new URLSearchParams(location.search).get('error');
    if (token || error) history.replaceState(null, '', location.pathname);
    if (session) {
      user = { id: session.user.id, email: session.user.email };
      belongTo(user.id);
      return start();
    }
    memoryOnly();
    start();
    // 登录链接贴进已经开着的页面时，只有 # 后面变，页面不会自己重新加载
    addEventListener('hashchange', () => {
      const t = linkToken();
      if (t) { history.replaceState(null, '', location.pathname); login('', t); }
    });
    const problem = session === undefined ? '连不上网站，刷新页面再试。现在能先学，但进度不会保存'
      : error === 'INVALID_TOKEN' ? '这个登录链接过期了，或者已经用过。重新发一个' : error ? '登录没有成功，再试一次' : '';
    if (token || problem) login(problem, token);
  })();
}
