import type { Course, Session } from '../shared/course.ts';

export type Status = { canCreate: boolean; deeptutor: boolean };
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
export const listCourses = () => call<Course[]>('GET', '/courses');
export const listExamples = () => call<Example[]>('GET', '/examples');
export const getSession = (id: string) => call<Session>('GET', `/courses/${id}`);
export const startSession = (text: string) => call<Ref>('POST', '/courses', { text });
export const say = (id: string, text: string, focus?: string) => call<Ref>('POST', `/courses/${id}/chat`, { text, focus });
export const build = (id: string) => call<Ref>('POST', `/courses/${id}/build`);
export const removeCourse = (id: string) => call<Ref>('DELETE', `/courses/${id}`);
export const openExample = (id: string) => call<Ref>('POST', `/examples/${id}`);
export const importCourse = (course: unknown) => call<Ref>('POST', '/import', course);
