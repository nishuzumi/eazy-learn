/** 动效用完整的还是简化的：默认跟随系统的「减弱动态效果」，也能在设置里固定用完整的。结果写在 <html data-motion> 上，样式按它来。 */
const KEY = 'shixue:motion';
const system = matchMedia('(prefers-reduced-motion: reduce)');

export const always = () => { try { return localStorage.getItem(KEY) === 'full'; } catch { return false; } };
export const less = () => system.matches && !always();
const apply = () => { document.documentElement.dataset.motion = less() ? 'less' : 'full'; };
export function setAlways(on: boolean) {
  try { if (on) localStorage.setItem(KEY, 'full'); else localStorage.removeItem(KEY); } catch { /* 存不了就只跟随系统 */ }
  apply();
}
apply();
system.addEventListener('change', apply);
