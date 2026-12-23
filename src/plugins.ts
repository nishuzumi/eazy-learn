import { createContext, useSyncExternalStore } from 'react';
import { stop } from './python/kernel.ts';

/** 装了哪些插件，只记在这个浏览器里，因为代码就在这里运行。declined：在哪门课里选过暂不安装，不再弹窗。 */
type Saved = { installed: string[]; declined: Record<string, string[]> };
const KEY = 'shixue:plugins';

function read(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { installed: Array.isArray(s.installed) ? s.installed : [], declined: s.declined && typeof s.declined === 'object' ? s.declined : {} };
  } catch {
    return { installed: [], declined: {} };
  }
}
let saved = read();
const listeners = new Set<() => void>();
function update(next: Saved) {
  saved = next;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* 隐私模式下只在这次打开期间有效 */ }
  listeners.forEach(f => f());
}
// 别的标签页里装了或卸了，这里也跟着变
addEventListener('storage', e => { if (e.key === KEY) { saved = read(); listeners.forEach(f => f()); } });

export const installed = () => saved.installed;
export const useInstalled = () => useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, installed);
export const install = (ids: string[]) => update({ ...saved, installed: [...new Set([...saved.installed, ...ids])] });
export function uninstall(id: string) {
  update({ ...saved, installed: saved.installed.filter(x => x !== id) });
  // 已经载入的库卸不掉，整个环境重开
  stop();
}
export const decline = (course: string, ids: string[]) => update({ ...saved, declined: { ...saved.declined, [course]: [...new Set([...(saved.declined[course] ?? []), ...ids])] } });
export const declined = (course: string) => saved.declined[course] ?? [];

/** 正在看哪门课，代码块用它记住选择。 */
export const CourseId = createContext('');
