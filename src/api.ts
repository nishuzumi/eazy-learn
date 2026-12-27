import { lang, t } from '../shared/i18n/index.ts';
import type { Ask, Coached, Hurdle } from '../shared/coach.ts';
import type { Making } from '../shared/tutor.ts';
import { docsProblem, type Doc, type Fetched } from '../shared/source.ts';
import type { Found } from '../shared/detect.ts';
import type { Endpoint, SettingsInput, SettingsView } from '../shared/settings.ts';
import type { UpdateState } from '../shared/update.ts';
import { absorb, connect, merge, type Store } from './progress.ts';
import { retry } from './retry.ts';
import type { Again, Exam, Exercise, Step, Course, Listed, Session } from '../shared/course.ts';

export type Status = { canCreate: boolean; canAsk: boolean; canPublish: boolean; planner?: string; /** 现在用谁来生成；没有就是不能在这里改。 */ engine?: string; /** 网站版没登录：只能看和学，不能生成，进度不保存。 */ guest?: boolean; /** 网站版登录了但没填自己的模型：能学、能导入，不能新建课程。 */ needModel?: boolean; /** 能用分享码。 */ codes?: boolean; /** 已安装的插件。 */ plugins?: string[]; /** 能安装和卸载插件：本地版是主人，网站版是管理员。 */ canInstall?: boolean; /** 建课时能附资料，只有本地版支持。 */ canAttach?: boolean; /** 原生部署支持在设置中检查并更新重启。 */ canUpdate?: boolean; /** 后台巡检发现有新版本。 */ updateAvailable?: boolean };
/** 我的课有没有分享码；stale 表示分享之后课程又改过。 */
export type ShareState = { code: string | null; stale: boolean };
export type Example = Pick<Course, 'id' | 'title' | 'audience'>;
type Ref = { id: string };

async function call<T>(method: string, path: string, body?: unknown, ok: number[] = []): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'x-lang': lang(), ...(method !== 'GET' && { 'content-type': 'application/json' }) },
    ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
  }).catch(() => {
    throw new Error(t`无法连接本地服务，请确认服务正在运行`);
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !ok.includes(res.status)) throw new Error(data.error ?? t`请求失败（${res.status}）`);
  return data;
}

export const getStatus = () => call<Status>('GET', '/status');
export const listCourses = () => call<Listed[]>('GET', '/courses');
export const listExamples = () => call<Example[]>('GET', '/examples');
export const getSession = (id: string) => call<Session>('GET', `/courses/${id}`);
export const startSession = (text: string, docs: Doc[] = []) => call<Ref>('POST', '/courses', { text, ...(docs.length && { docs }) });
/** 读一个 PDF 或图片，内容留在浏览器里，建课时一起发。 */
export async function attachFile(file: File): Promise<Doc> {
  const { readImage, readPdf } = await import('./pdf.ts');
  if (file.size > 100 * 1024 * 1024) throw new Error(t`文件最大 100 MB`);
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  return checked(await (pdf ? readPdf(new Uint8Array(await file.arrayBuffer()), file.name) : readImage(file, file.name)));
}
/** 由本机服务去抓网页；是 PDF 就拿回来在这里读。 */
export async function attachUrl(url: string): Promise<Doc> {
  const got = await call<Fetched>('POST', '/fetch', { url });
  if ('doc' in got) return checked(got.doc);
  const { readPdf } = await import('./pdf.ts');
  return checked(await readPdf(Uint8Array.from(atob(got.pdf), x => x.charCodeAt(0)), got.name, got.url));
}
const checked = (doc: Doc) => {
  const problem = docsProblem([doc]);
  if (problem) throw new Error(problem);
  return doc;
};
export const say = (id: string, text: string, focus?: string) => call<Ref>('POST', `/courses/${id}/chat`, { text, focus });
/** skip 是已经放行的知识点，先不出题。 */
export const build = (id: string, skip: string[] = []) => call<Ref>('POST', `/courses/${id}/build`, { skip });
/** 记下这门课用不用建议的插件。 */
export const choosePlugins = (id: string, picks: Record<string, boolean>) => call<Ref>('POST', `/courses/${id}/plugins`, picks);
/** 不再当成学过的：no 是取消标记，forgot 是复习没通过。 */
export const unlearn = (id: string, concept: string, off: 'no' | 'forgot') => call<Ref>('POST', `/courses/${id}/unlearn`, { concept, off });
/** 取第 n 级的题；第 2、3 级没出过的话现出。带上 again 就是重考，取换过的那套。renew：还没开始做，学习者又提过难点的话换一套。 */
export const getLevel = (id: string, concept: string, level: number, again?: Again, renew?: boolean) => call<{ steps: Step[] }>('POST', `/courses/${id}/levels`, { concept, level, again, renew }).then(r => r.steps);
/** 某一级的题出到哪了；没在出就是 null。 */
export const getMaking = (id: string, concept: string, level: number, again = 0) => call<{ making: Making | null }>('GET', `/courses/${id}/making?concept=${encodeURIComponent(concept)}&level=${level}&again=${again}`).then(r => r.making);
/** 跳关测试，每次都是新题。给了 review（各知识点学到第几级）就是复习。 */
export const getExam = (id: string, concepts: string[], review?: number[]) => call<Exam>('POST', `/courses/${id}/exam`, { concepts, review });
/** saved：问答记进了这门课的对话。 */
export type Answer = Coached & { saved: boolean };
/** 上课时问助教。 */
export const ask = (id: string, q: Ask) => call<Answer>('POST', `/courses/${id}/ask`, q);
/** 给正在做的题出 1-2 道铺垫题。 */
export const getLead = (id: string, q: Hurdle) => call<{ steps: Exercise[] }>('POST', `/courses/${id}/lead`, q).then(r => r.steps);
/** 记下难点，之后出的题都照顾到。 */
export const adjust = (id: string, q: Hurdle) => call<Ref>('POST', `/courses/${id}/adjust`, q);
export const removeCourse = (id: string) => call<Ref>('DELETE', `/courses/${id}`);
export const openExample = (id: string) => call<Ref>('POST', `/examples/${id}`);
export const importCourse = (course: unknown) => call<Ref>('POST', '/import', course);
/** 导出的课程文件：全部学完了是完整的，否则只有大纲。 */
export const exportCourse = (id: string, prompt: string) => call<Course>('POST', `/courses/${id}/export`, { prompt });
/** 按要求改编，另存为新课。 */
export const adapt = (id: string, text: string) => call<Ref>('POST', `/courses/${id}/adapt`, { text });

/** 安装或卸载插件，返回现在装着的。 */
export const setPlugin = (id: string, on: boolean) => call<{ installed: string[] }>('PUT', `/settings/plugins/${id}`, { on }).then(r => r.installed);

export const getSettings = () => call<SettingsView>('GET', '/settings');
export const saveSettings = (s: SettingsInput) => call<SettingsView>('PUT', '/settings', s);
/** 认出接口的协议，取回模型列表。 */
export const detectModels = (q: Endpoint) => call<Found>('POST', '/settings/detect', q);
/** 用还没保存的设置真问一句。 */
export const testSettings = (s: SettingsInput) => call<{ ms: number }>('POST', '/settings/test', s);
export const getUpdate = () => call<UpdateState>('GET', '/settings/update');
export const checkUpdate = () => call<UpdateState>('POST', '/settings/update/check');
export const applyUpdate = () => call<UpdateState>('POST', '/settings/update/apply', {}, [409]);
export const rollbackUpdate = () => call<UpdateState>('POST', '/settings/update/rollback', {}, [409]);

/** 先接上存在本机文件里的进度再显示。读不到就先用浏览器里的，不往回写，免得盖掉文件；后台接着读，读到了再合并。 */
export function boot(start: () => void) {
  let shown = false;
  const show = () => { if (!shown) { shown = true; start(); } };
  retry(() => call<{ progress: Partial<Store> | null; rev?: number }>('GET', '/progress'), r => { syncProgress(r.progress, r.rev ?? 0); show(); }, show);
}

/** 没有就是别人的电脑连过来看，进度只留在他的浏览器里。 */
function syncProgress(saved: Partial<Store> | null, initialRev = 0) {
  if (saved) {
    // 一次只写一份，写的时候又有变化就再写最新的。
    let rev = initialRev;
    let next: Store | null = null;
    let busy = false;
    let absorbing = false;
    connect(saved, async s => {
      if (absorbing) return;
      next = s;
      if (busy) return;
      busy = true;
      try {
        while (next) {
          let mine: Store = next;
          next = null;
          let done = false;
          for (let i = 0; i < 5; i++) {
            if (next) { mine = merge(mine, next); next = null; }
            const r = await call<{ ok?: boolean; error?: string; progress?: Partial<Store>; rev?: number }>('PUT', '/progress', { progress: mine, rev }, [409]);
            if (typeof r.rev === 'number') rev = r.rev;
            if (!r.error) { done = true; break; }
            if (r.progress) {
              mine = merge(mine, { marks: {}, xp: 0, days: [], ...r.progress });
              absorbing = true;
              try { absorb(r.progress); } finally { absorbing = false; }
            }
          }
          if (!done) console.warn('进度没有存到文件:', '冲突重试次数已达上限');
        }
      } catch (e) {
        console.warn('进度没有存到文件:', e instanceof Error ? e.message : e);
      } finally {
        busy = false;
      }
    });
  }
}

export { saveFile } from './save.ts';

/** 导出全部课程、对话、题目和进度，能导入到网站版。不含设置和密钥。 */
export const backup = () => call<unknown>('GET', '/backup').then(b => JSON.stringify(b));
/** 本地版不用登录。 */
export const signOut = async (): Promise<void> => {};
export const deleteAccount = async (): Promise<void> => {};
export const login = () => {};

/** 分享码只有网站版有。 */
const webOnly = async (): Promise<never> => { throw new Error(t`仅网站版支持分享码`); };
export const getShare = (_id: string): Promise<ShareState> => webOnly();
export const share = (_id: string): Promise<ShareState> => webOnly();
export const stopShare = (_id: string): Promise<ShareState> => webOnly();
export const openCode = (_text: string): Promise<Ref> => webOnly();

/** 只有云端版有课程库；本地版用文件或局域网链接分享。 */
export const publish = async (_id: string, _on: boolean): Promise<void> => {
  throw new Error(t`本地版不支持课程库`);
};
