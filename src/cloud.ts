/**
 * 云端版（claude.ai 的 artifact）：和 api.ts 导出同样的函数，但没有后端。
 * agent 用打开网页的人自己的 Claude 额度，数据存在网页自带的数据库里。其余见 browser.ts。
 */
import { t } from '../shared/i18n/index.ts';
import { jsonOnly } from '../shared/json.ts';
import { StopError } from '../shared/tutor.ts';
import type { Doc } from '../shared/source.ts';
import type { Found } from '../shared/detect.ts';
import type { Endpoint, SettingsInput, SettingsView } from '../shared/settings.ts';
import type { UpdateState } from '../shared/update.ts';
import type { ShareState, Status } from './api.ts';
import { createBrowser, type Db } from './browser.ts';
import { draft } from './Chat.tsx';
import { mendTex } from './math.ts';

type User = { id(): Promise<string | null>; canEdit(): Promise<boolean | null>; can(what: string): Promise<boolean | null> };
type Sample = { json(input: string, o: object): Promise<unknown> };
type Downloads = { save(f: { filename: string; data: string }): Promise<unknown> };
type Hot = { snapshot(f: () => object): void; ready?(f: (d: { draft?: string }) => void): void; data?: { draft?: string } };
declare global {
  interface Window { claude?: { use(name: string): Promise<unknown>; hot?: Hot } }
}

const use = async <T>(name: string) => ((await window.claude?.use(name).catch(() => null)) ?? null) as T | null;

const WHY: Record<string, string> = {
  not_granted: t`未授权使用 Claude，请刷新页面后重新授权`,
  sampling_disabled: t`当前账号无法在网页中使用 Claude`,
  session_expired: t`登录已过期，请重新登录 Claude`,
  rate_limited: t`请求过于频繁或额度已用尽，请稍后再试`,
  refused: t`请求被拒绝，请修改内容后重试`,
  prompt_too_large: t`内容过长`,
  quota_exceeded: t`存储空间不足，请删除部分课程`,
  revoked: t`数据库连接已断开，请刷新页面`,
};
const STOP = ['not_granted', 'sampling_disabled', 'session_expired', 'rate_limited', 'not_declared', 'capability_disabled'];

/** 平台抛出的是 {code, message}，不是 Error。换成能给人看的话。 */
function explain(e: unknown): Error {
  if (e instanceof Error) return e;
  const code = (e as { code?: string })?.code ?? '';
  const message = WHY[code] ?? t`连接异常，请稍后再试`;
  return STOP.includes(code) ? new StopError(message) : new Error(message);
}
const told = <T>(job: Promise<T>) => job.catch(e => { throw explain(e); });

type Env = { db: Db | null; uid: string | null; sample: Sample | null; status: Status };
const env: Promise<Env> = (async () => {
  const [db, user, sample] = await Promise.all([use<Db>('db'), use<User>('user'), use<Sample>('sample')]);
  const [uid, writes, edits] = user ? await Promise.all([user.id(), user.can('data.write'), user.canEdit()]) : [null, null, null];
  const canCreate = !!(db && uid && sample) && writes !== false;
  return { db, uid, sample, status: { canCreate, canAsk: !!sample, canPublish: canCreate && edits === true } };
})();

const core = createBrowser({
  env: () => env,
  explain,
  needLogin: t`登录 Claude 后可保存课程`,
  async generate({ schema, instructions, prompt, onText }) {
    const { sample } = await env;
    if (!sample) throw new StopError(t`登录 Claude 后可使用此功能`);
    const raw = await told(sample.json(
      `${instructions}\n\n---\n${prompt}\n\n---\n${jsonOnly(schema)}`,
      { cache: false, effort: 'low', ...(onText && { onText: ({ text }: { text: string }) => onText(text) }) },
    ));
    const parsed = schema.safeParse(mendTex(raw));
    if (!parsed.success) {
      console.warn('Claude 的回复不合格式:', parsed.error.message, raw);
      throw new Error(t`模型返回格式错误，请重试`);
    }
    return parsed.data;
  },
});
export const { getStatus, listCourses, listExamples, getSession, startSession, say, ask, getLead, adjust, getLevel, getExam, getMaking, choosePlugins, unlearn, build, removeCourse, openExample, importCourse, exportCourse, adapt, publish } = core;

export async function saveFile(filename: string, data: string) {
  const downloads = await use<Downloads>('downloads');
  if (!downloads) throw new Error(t`当前环境不支持保存文件`);
  await downloads.save({ filename, data }).catch(e => {
    throw new Error(e?.code === 'declined' ? t`已取消保存` : t`文件保存失败`);
  });
}

/** 云端只能用打开网页的人自己的 Claude，没有可选的；status 里没有 engine，界面也不会显示设置。 */
const fixed = async (): Promise<never> => { throw new Error(t`云端版不支持此设置`); };
export const setPlugin = (_id: string, _on: boolean): Promise<string[]> => fixed();
export const getSettings = (): Promise<SettingsView> => fixed();
export const saveSettings = (_: SettingsInput): Promise<SettingsView> => fixed();
export const detectModels = (_: Endpoint): Promise<Found> => fixed();
export const testSettings = (_: SettingsInput): Promise<{ ms: number }> => fixed();

/** 附资料只有本地版支持；status 里没有 canAttach，界面也不显示入口。 */
export const attachFile = (_: File): Promise<Doc> => fixed();
export const attachUrl = (_: string): Promise<Doc> => fixed();
export const getUpdate = (): Promise<UpdateState> => fixed();
export const checkUpdate = (): Promise<UpdateState> => fixed();
export const applyUpdate = (): Promise<UpdateState> => fixed();
export const rollbackUpdate = (): Promise<UpdateState> => fixed();

export const signOut = async (): Promise<void> => {};
export const deleteAccount = async (): Promise<void> => {};
export const login = () => {};

const webOnly = async (): Promise<never> => { throw new Error(t`仅网站版支持分享码`); };
export const getShare = (_id: string): Promise<ShareState> => webOnly();
export const share = (_id: string): Promise<ShareState> => webOnly();
export const stopShare = (_id: string): Promise<ShareState> => webOnly();
export const openCode = (_text: string): Promise<{ id: string }> => webOnly();
export const backup = async (): Promise<string> => fixed();

/** 网页更新会重新加载：把没发出去的话放回输入框。 */
export function boot(start: () => void) {
  const hot = window.claude?.hot;
  hot?.snapshot(() => ({ draft: draft.text }));
  const go = (d: { draft?: string } = {}) => { draft.text = d.draft ?? ''; start(); };
  if (hot?.ready) hot.ready(go);
  else go(hot?.data);
}
