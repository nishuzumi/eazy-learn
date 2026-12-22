import type { Course } from '../shared/course.ts';

/** demo 构建没有后端，只能学习内置课程。 */
export const DEMO = import.meta.env.MODE === 'demo';

export type Status = { canCreate: boolean; deeptutor: boolean };

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error('连不上本地服务，确认 npm run dev 还在运行');
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `请求失败（${res.status}）`);
  return data;
}

const demoCourses = async (): Promise<Course[]> => (DEMO ? (await import('./demo.ts')).courses : []);

export const getStatus = async (): Promise<Status> =>
  DEMO ? { canCreate: false, deeptutor: false } : call('/status');
export const listCourses = async (): Promise<Course[]> => (DEMO ? demoCourses() : call('/courses'));
export const getCourse = async (id: string): Promise<Course> => {
  if (!DEMO) return call(`/courses/${encodeURIComponent(id)}`);
  const found = (await demoCourses()).find(c => c.id === id);
  if (!found) throw new Error('没有找到这门课');
  return found;
};
export const createCourse = (topic: string, audience: string) => call<Course>('/courses', { topic, audience });
export const resumeBuild = (id: string) => call<Course>(`/courses/${id}/resume`, {});
export const importCourse = (course: unknown) => call<Course>('/import', course);
