import type { Ask } from '../shared/coach.ts';
import type { Making } from '../shared/tutor.ts';
import type { Step, Course, Listed, Session } from '../shared/course.ts';

export type Status = { canCreate: boolean; canAsk: boolean; canPublish: boolean; planner?: string };
export type Example = Pick<Course, 'id' | 'title' | 'audience'>;
type Ref = { id: string };

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, method === 'GET' ? {} : {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  }).catch(() => {
    throw new Error('连不上本地服务，确认 npm run dev 还在运行');
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `请求失败（${res.status}）`);
  return data;
}

export const getStatus = () => call<Status>('GET', '/status');
export const listCourses = () => call<Listed[]>('GET', '/courses');
export const listExamples = () => call<Example[]>('GET', '/examples');
export const getSession = (id: string) => call<Session>('GET', `/courses/${id}`);
export const startSession = (text: string) => call<Ref>('POST', '/courses', { text });
export const say = (id: string, text: string, focus?: string) => call<Ref>('POST', `/courses/${id}/chat`, { text, focus });
export const build = (id: string) => call<Ref>('POST', `/courses/${id}/build`);
/** 取第 n 级的题；第 2、3 级没出过的话现出。 */
export const getLevel = (id: string, concept: string, level: number) => call<{ steps: Step[] }>('POST', `/courses/${id}/levels`, { concept, level }).then(r => r.steps);
/** 某一级的题出到哪了；没在出就是 null。 */
export const getMaking = (id: string, concept: string, level: number) => call<{ making: Making | null }>('GET', `/courses/${id}/making?concept=${encodeURIComponent(concept)}&level=${level}`).then(r => r.making);
/** 上课时问助教。 */
export const ask = (id: string, q: Ask) => call<{ reply: string }>('POST', `/courses/${id}/ask`, q).then(r => r.reply);
export const removeCourse = (id: string) => call<Ref>('DELETE', `/courses/${id}`);
export const openExample = (id: string) => call<Ref>('POST', `/examples/${id}`);
export const importCourse = (course: unknown) => call<Ref>('POST', '/import', course);

export const boot = (start: () => void) => start();

export async function saveFile(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 只有云端版有课程库；本地版用文件或局域网链接分享。 */
export const publish = async (_id: string, _on: boolean): Promise<void> => {
  throw new Error('本地版没有课程库');
};
