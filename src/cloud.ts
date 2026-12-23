/**
 * 云端版（claude.ai 的 artifact）：和 api.ts 导出同样的函数，但没有后端。
 * agent 用打开网页的人自己的 Claude 额度，数据存在网页自带的数据库里。其余见 browser.ts。
 */
import { z } from 'zod';
import { StopError } from '../shared/tutor.ts';
import type { Found } from '../shared/detect.ts';
import type { Endpoint, SettingsInput, SettingsView } from '../shared/settings.ts';
import type { Status } from './api.ts';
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
  not_granted: '你还没有允许这个网页使用 Claude。刷新页面后可以重新允许',
  sampling_disabled: '你的账号现在不能在网页里使用 Claude',
  session_expired: '登录过期了，重新登录 Claude 后再试',
  rate_limited: 'Claude 用得太频繁，或者额度到了上限，过一会儿再继续',
  refused: 'Claude 拒绝了这个请求，换个说法试试',
  prompt_too_large: '内容太长了',
  quota_exceeded: '存储空间满了，删掉一些课程再试',
  revoked: '和数据库的连接断开了，刷新页面再试',
};
const STOP = ['not_granted', 'sampling_disabled', 'session_expired', 'rate_limited', 'not_declared', 'capability_disabled'];

/** 平台抛出的是 {code, message}，不是 Error。换成能给人看的话。 */
function explain(e: unknown): Error {
  if (e instanceof Error) return e;
  const code = (e as { code?: string })?.code ?? '';
  const message = WHY[code] ?? '连接出了点问题，稍后再试';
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
  needLogin: '登录 Claude 后才能保存课程',
  async generate({ schema, instructions, prompt, onText }) {
    const { sample } = await env;
    if (!sample) throw new StopError('这里用不了 Claude，登录后再试');
    const format = JSON.stringify(z.toJSONSchema(schema));
    const raw = await told(sample.json(
      `${instructions}\n\n---\n${prompt}\n\n---\n只回复一个 JSON 对象，不要任何其他文字。它必须符合这个 JSON Schema：\n${format}`,
      { cache: false, effort: 'low', ...(onText && { onText: ({ text }: { text: string }) => onText(text) }) },
    ));
    const parsed = schema.safeParse(mendTex(raw));
    if (!parsed.success) {
      console.warn('Claude 的回复不合格式:', parsed.error.message, raw);
      throw new Error('Claude 的回复格式不对');
    }
    return parsed.data;
  },
});
export const { getStatus, listCourses, listExamples, getSession, startSession, say, ask, getLevel, getExam, getMaking, build, removeCourse, openExample, importCourse, publish } = core;

export async function saveFile(filename: string, data: string) {
  const downloads = await use<Downloads>('downloads');
  if (!downloads) throw new Error('这里不能保存文件');
  await downloads.save({ filename, data }).catch(e => {
    throw new Error(e?.code === 'declined' ? '没有保存' : '文件没有保存成功');
  });
}

/** 云端只能用打开网页的人自己的 Claude，没有可选的；status 里没有 engine，界面也不会显示设置。 */
const fixed = async (): Promise<never> => { throw new Error('云端版不能换 agent'); };
export const getSettings = (): Promise<SettingsView> => fixed();
export const saveSettings = (_: SettingsInput): Promise<SettingsView> => fixed();
export const detectModels = (_: Endpoint): Promise<Found> => fixed();
export const testSettings = (_: SettingsInput): Promise<{ ms: number }> => fixed();

export const signOut = async (): Promise<void> => {};
export const login = () => {};
export const backup = async (): Promise<string> => fixed();

/** 网页更新会重新加载：把没发出去的话放回输入框。 */
export function boot(start: () => void) {
  const hot = window.claude?.hot;
  hot?.snapshot(() => ({ draft: draft.text }));
  const go = (d: { draft?: string } = {}) => { draft.text = d.draft ?? ''; start(); };
  if (hot?.ready) hot.ready(go);
  else go(hot?.data);
}
