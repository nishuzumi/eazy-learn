/** 网站版：和 api.ts 导出同样的函数。不登录能学现成的课；登录后数据存在网站的数据库，出题由浏览器直接连用户自己的模型。 */
import { lang, t } from '../shared/i18n/index.ts';
import type { Doc as Material } from '../shared/source.ts';
import { isBackup } from '../shared/backup.ts';
import { detect, tidyUrl, type Found } from '../shared/detect.ts';
import { EFFORT_DEFAULTS, ENGINES, oneEach, PING, REVIEW_EFFORT_DEFAULTS, settingsProblem, urlProblem, type Endpoint, type SettingsInput, type SettingsView, NO_MODELS } from '../shared/settings.ts';
import { StopError } from '../shared/tutor.ts';
import { z } from 'zod';
import type { Listed } from '../shared/course.ts';
import type { UpdateState } from '../shared/update.ts';
import type { ShareState, Status } from './api.ts';
import { codeOf } from '../shared/share.ts';
import { createBrowser, type Db, type Doc, type Snap } from './browser.ts';
import { generateWith, whyUnreachable, type Model } from './model.ts';
import { absorb, belongTo, memoryOnly, merge, type Store } from './progress.ts';

export { saveFile } from './save.ts';

type User = { id: string; email: string };
let user: User | null = null;

async function call<T>(method: string, path: string, body?: unknown, ok: number[] = []): Promise<T> {
  const headers: Record<string, string> = {
    'x-lang': lang(),
    ...(user && { 'x-user': user.id }),
    ...(method !== 'GET' && { 'content-type': 'application/json' }),
  };
  const res = await fetch(`/api${path}`, method === 'GET' ? { headers } : { method, headers, body: JSON.stringify(body ?? {}) })
    .catch(() => { throw new Error(t`网络连接失败，请检查网络`); });
  const data = await res.json().catch(() => null);
  if (!res.ok && !ok.includes(res.status)) throw new Error(data?.error ?? t`请求失败（${res.status}）`);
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

const fetchShared = (code: string) => call<{ course: Record<string, unknown> }>('GET', `/shared/${code}`);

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
        throw new Error(t`进度同步冲突，稍后自动重试`);
      },
      delete: () => call('DELETE', url),
    };
  },
  collection(path) {
    const { kind } = place(path);
    return {
      async get() {
        const docs: Snap[] = [];
        // 别人的课就是我凭分享码打开过的。对方停用了的不列出来，别的错只少这一门
        if (path === 'library') {
          const { docs: joined } = await db.collection(`data/users/${user!.id}/home/joined`).get();
          const got = await Promise.allSettled(joined.map(async ({ id }) => {
            const { course } = await fetchShared(codeOf(id) ?? '');
            return snap(id, { course: { ...course, id } });
          }));
          for (const g of got) if (g.status === 'fulfilled') docs.push(g.value); else console.warn('有一门分享的课没有取到:', g.reason.message);
          return { docs };
        }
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
const SavedModel = z.object({ protocol: z.enum(['openai-completions', 'anthropic-messages']), baseUrl: z.string(), model: z.string(), reviewer: z.string().default(''), apiKey: z.string(), effort: z.enum(['default', 'low', 'medium', 'high']).default('default'), reviewEffort: z.enum(['default', 'low', 'medium', 'high']).optional() });
function loadModel(): Model | null {
  try { return SavedModel.parse(JSON.parse(localStorage.getItem(MODEL) ?? 'null')); } catch { return null; }
}
const origin = (url: string) => (URL.canParse(url) ? new URL(url).origin : '');
function toModel(s: SettingsInput): Model {
  const problem = settingsProblem(s);
  if (problem) throw new Error(problem);
  return { ...s.custom, model: s.models.custom, reviewer: s.reviewers.custom, effort: s.efforts.custom, reviewEffort: s.reviewEfforts.custom, apiKey: keyFor({ baseUrl: s.custom.baseUrl, apiKey: s.apiKey }) };
}
/** 换了服务器就不带上原来的密钥，免得发错地方。 */
function keyFor({ baseUrl, apiKey }: Endpoint): string {
  const old = loadModel();
  return apiKey ?? (old && origin(old.baseUrl) === origin(baseUrl) ? old.apiKey : '');
}
const view = (m: Model | null): SettingsView => ({
  engine: 'custom',
  models: { ...NO_MODELS, custom: m?.model ?? '' },
  reviewers: { ...NO_MODELS, custom: m?.reviewer ?? '' },
  efforts: { ...EFFORT_DEFAULTS, custom: m?.effort ?? 'default' },
  reviewEfforts: { ...REVIEW_EFFORT_DEFAULTS, custom: m?.reviewEffort ?? m?.effort ?? 'default' },
  custom: { protocol: m?.protocol ?? 'openai-completions', baseUrl: m?.baseUrl ?? '' },
  hasKey: !!m?.apiKey,
  web: { email: user?.email ?? '' },
});
export const getSettings = async (): Promise<SettingsView> => view(loadModel());
export async function saveSettings(s: SettingsInput): Promise<SettingsView> {
  const m = toModel(s);
  try { localStorage.setItem(MODEL, JSON.stringify(m)); } catch { throw new Error(t`浏览器禁止保存数据，请检查是否为无痕模式`); }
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
  const generate = generateWith(toModel(s));
  await Promise.all(oneEach(s).map(role => generate({ ...PING, role })));
  return { ms: Date.now() - since };
}

/* 插件由管理员统一安装，对所有人生效。 */
let plugins: { installed: string[]; admin: boolean } = { installed: [], admin: false };
export const setPlugin = async (id: string, on: boolean) => {
  plugins.installed = (await call<{ installed: string[] }>('PUT', `/plugins/${id}`, { on })).installed;
  return plugins.installed;
};

const NEED_MODEL = t`未配置模型，请先在「设置」中填写`;

const core = createBrowser({
  async env() {
    const model = user && loadModel();
    const status: Status = user
      // 模型只存在这个浏览器里：换了设备没填，已经出好的各级题仍要能学，所以 canAsk 不跟着关
      ? { canCreate: !!model, canAsk: true, canPublish: false, codes: true, engine: model?.model || ENGINES.custom.name, ...(!model && { needModel: true }) }
      : { canCreate: false, canAsk: false, canPublish: false, codes: true, guest: true };
    return { db: user && db, uid: user?.id ?? null, status: { ...status, plugins: plugins.installed, canInstall: plugins.admin } };
  },
  generate(o) {
    if (!user) throw new StopError(t`登录后可生成课程和提问`);
    const m = loadModel();
    if (!m) throw new StopError(NEED_MODEL);
    return generateWith(m)(o);
  },
  explain: e => (e instanceof Error ? e : new Error(String(e))),
  needLogin: t`登录后可保存课程`,
  fetchShared,
  installedPlugins: () => plugins.installed,
});
/** 取不到插件列表时按上次的来，不影响学习。 */
export async function getStatus(): Promise<Status> {
  plugins = await call<typeof plugins>('GET', '/plugins').catch(() => plugins);
  return core.getStatus();
}
export const { listExamples, getSession, say, ask, getLead, adjust, getLevel, getExam, getMaking, choosePlugins, unlearn, build, openExample, exportCourse, publish, openCode } = core;

/** 网站只作展示，不提供模型：没填自己的就不建课，免得留下一门空课。 */
const withModel = <A extends unknown[], R>(make: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
  if (user && !loadModel()) throw new StopError(NEED_MODEL);
  return make(...a);
};
export const startSession = withModel(core.startSession);
export const adapt = withModel(core.adapt);

/** 附资料只有本地版支持；status 里没有 canAttach，界面也不显示入口。 */
const localOnly = async (): Promise<never> => { throw new Error(t`仅本地版支持添加资料`); };
export const attachFile = (_: File): Promise<Material> => localOnly();
export const attachUrl = (_: string): Promise<Material> => localOnly();
const noUpdate = async (): Promise<UpdateState> => ({ enabled: false, repo: '', branch: '', current: '', latest: '', hasUpdate: false, checkedAt: null, phase: 'idle', canRollback: false });
export const getUpdate = noUpdate;
export const checkUpdate = noUpdate;
export const applyUpdate = noUpdate;
export const rollbackUpdate = noUpdate;

/* 分享码 */
/** 自己的课标上是否在分享。读不到就不标，不影响列表。 */
export async function listCourses(): Promise<Listed[]> {
  const [courses, shared] = await Promise.all([
    core.listCourses(),
    user ? call<{ ids: string[] }>('GET', '/share').then(r => new Set(r.ids), () => null) : null,
  ]);
  return shared ? courses.map(c => (c.mine && shared.has(c.id) ? { ...c, shared: true } : c)) : courses;
}
export const getShare = (id: string) => call<ShareState>('GET', `/share/${id}`);
export const share = async (id: string) => { await core.flush(); return call<ShareState>('POST', `/share/${id}`); };
export const stopShare = (id: string) => call<ShareState>('DELETE', `/share/${id}`);
export async function removeCourse(id: string) {
  if (!codeOf(id) && (await getShare(id)).code) throw new Error(t`课程正在分享，请先停用分享码`);
  return core.removeCourse(id);
}

/** 单门课程，或本地版导出的全部数据。 */
export const importCourse = (raw: unknown) => (isBackup(raw) ? core.restore(raw) : core.importCourse(raw));
export const backup = async (): Promise<string> => { throw new Error(t`网站版暂不支持导出全部数据`); };

/* 登录 */
export const loginWays = () => call<{ google: boolean; github: boolean; email: boolean }>('GET', '/login');
/** 登录后回到正在看的课：# 后面的部分经不起跳转，换成参数带着。 */
function back() {
  const open = /^#((?:c|read)-[a-z0-9-]+)$/.exec(location.hash)?.[1];
  return open ? `/?open=${open}` : '/';
}
export async function loginWith(provider: 'google' | 'github') {
  const { url } = await auth<{ url: string }>('/sign-in/social', { provider, callbackURL: back(), errorCallbackURL: back() });
  location.href = url;
}
export const sendLink = (email: string) => auth('/sign-in/magic-link', { email, callbackURL: back() });
/** 用掉邮件里的登录链接：服务器登录好后跳回首页，或登录前在看的课。 */
export const useLink = (token: string) => { location.href = `/api/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL: back(), errorCallbackURL: back() })}`; };
export const loggedIn = () => fetch('/api/auth/get-session').then(r => r.json()).then(s => !!s, () => false);

async function auth<T>(path: string, body: object): Promise<T> {
  const res = await fetch(`/api/auth${path}`, { method: 'POST', headers: { 'x-lang': lang(), 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .catch(() => { throw new Error(t`网络连接失败，请检查网络`); });
  const data = await res.json().catch(() => null);
  if (res.status === 429) throw new Error(t`操作过于频繁，请 1 分钟后再试`);
  if (!res.ok) throw new Error(data?.code === 'INVALID_EMAIL' || res.status === 400 ? t`邮箱地址无效` : t`操作失败，请稍后再试`);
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

/** 注销账号：服务器上的全部删掉，这个浏览器里存的也清空。 */
export async function deleteAccount() {
  await call('DELETE', '/account');
  belongTo(null);
  localStorage.clear();
  location.href = '/';
}

/** 地址里的登录链接。看过就从地址栏拿掉，换成要打开的课。 */
function takeLink() {
  const m = /^#login=([A-Za-z]+)(?:&open=((?:c|read)-[a-z0-9-]+))?$/.exec(location.hash);
  if (m) location.replace(`#${m[2] ?? ''}`);
  return m?.[1];
}
/** 打开登录窗口。token 是从邮件里的链接带来的。 */
export const login = (problem = '', token?: string) => void import('./Login.tsx').then(l => l.showLogin({ problem, token }));

/** 不登录也直接进去学；登录过的才接上数据库。 */
export function boot(start: () => void) {
  void (async () => {
    const session = await fetch('/api/auth/get-session').then(r => (r.ok ? r.json() : undefined)).catch(() => undefined) as { user: User } | null | undefined;
    const token = takeLink();
    const query = new URLSearchParams(location.search);
    const error = query.get('error');
    const open = /^(c|read)-[a-z0-9-]+$/.exec(query.get('open') ?? '')?.[0];
    if (error || open) history.replaceState(null, '', location.pathname + (open ? `#${open}` : location.hash));
    if (session) {
      user = { id: session.user.id, email: session.user.email };
      belongTo(user.id);
      return start();
    }
    memoryOnly();
    start();
    // 登录链接贴进已经开着的页面时，只有 # 后面变，页面不会自己重新加载
    addEventListener('hashchange', () => {
      const link = takeLink();
      if (link) login('', link);
    });
    const problem = session === undefined ? t`网络连接失败，请刷新页面重试`
      : error === 'INVALID_TOKEN' ? t`登录链接已失效，请重新获取` : error ? t`登录失败，请重试` : '';
    if (token || problem) login(problem, token);
  })();
}
