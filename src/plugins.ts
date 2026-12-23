import { createContext, useSyncExternalStore } from 'react';
import { setPlugin, type Status } from './api.ts';
import { stop } from './python/kernel.ts';

/** 装了哪些插件由服务器说了算，对所有人生效；只有管理员（本地版是主人）能改。 */
type Now = { installed: string[]; canInstall: boolean };
let now: Now = { installed: [], canInstall: false };
const listeners = new Set<() => void>();
function update(next: Now) {
  const gone = now.installed.some(id => !next.installed.includes(id));
  now = next;
  listeners.forEach(f => f());
  // 已经载入的库卸不掉，整个环境重开
  if (gone) stop();
}
export const applyPlugins = (s: Status) => update({ installed: s.plugins ?? [], canInstall: !!s.canInstall });

export const installed = () => now.installed;
export const canInstall = () => now.canInstall;
export const usePlugins = () => useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => now);

export async function install(ids: string[]) {
  for (const id of ids) update({ ...now, installed: await setPlugin(id, true) });
}
export const uninstall = async (id: string) => update({ ...now, installed: await setPlugin(id, false) });

/** 管理员在哪门课里选过暂不安装，不再弹窗。只是个人偏好，记在浏览器里。 */
const KEY = 'shixue:plugins';
let skipped: Record<string, string[]> = (() => {
  try {
    const { declined } = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return declined && typeof declined === 'object' ? declined : {};
  } catch {
    return {};
  }
})();
export function decline(course: string, ids: string[]) {
  skipped = { ...skipped, [course]: [...new Set([...(skipped[course] ?? []), ...ids])] };
  try { localStorage.setItem(KEY, JSON.stringify({ declined: skipped })); } catch { /* 隐私模式下只在这次打开期间有效 */ }
}
export const declined = (course: string) => skipped[course] ?? [];

/** 正在看哪门课，代码块用它记住选择。 */
export const CourseId = createContext('');
